#!/usr/bin/env python3
"""Non-invasive SunnyPilot qlog/qcamera segment & trip uploader (/data/sunnypilot-collector).

Reads completed segments from /data/media/0/realdata/ (read-only, never modifies openpilot files):
- Remuxes qcamera.ts -> temporary qcamera.mp4 (ffmpeg -c copy, zero re-encoding) and uploads
- Extracts 20Hz browser HUD overlay JSON (hud.json) + 1Hz trip GPS/telemetry from qlog
- Uploads raw qlog.zst when on Wi-Fi (saves LTE quota; configurable via SP_UPLOAD_QLOG_ON_LTE=1)
- Publishes merged trip summary to HA when a route completes or updates
"""
from __future__ import annotations

import json
import math
import os
import re
import sqlite3
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
CONFIG_PATH = Path(os.getenv("SP_COLLECTOR_CONFIG", str(BASE_DIR / "config.json")))
STATE_DB = Path(os.getenv("SP_UPLOADER_DB", str(BASE_DIR / "uploader_state.sqlite3")))
REALDATA_DIR = Path(os.getenv("SP_REALDATA_DIR", "/data/media/0/realdata"))
IS_ONROAD_PARAM = Path("/data/params/d/IsOnroad")
SCAN_INTERVAL_S = float(os.getenv("SP_UPLOADER_SCAN_S", "20.0"))
UPLOAD_QLOG_ON_LTE = os.getenv("SP_UPLOAD_QLOG_ON_LTE", "0") == "1"

SEG_RE = re.compile(r"^(\d{4}-\d{2}-\d{2}--\d{2}-\d{2}-\d{2}|[0-9a-f]{8}--[0-9a-f]+)--(\d+)$")


def init_db() -> None:
    with sqlite3.connect(STATE_DB, timeout=20) as db:
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS uploaded_files (
                seg_key TEXT NOT NULL,
                file_kind TEXT NOT NULL,
                uploaded_at REAL NOT NULL,
                PRIMARY KEY (seg_key, file_kind)
            );
            CREATE TABLE IF NOT EXISTS route_segments (
                route_id TEXT NOT NULL,
                seg_num INTEGER NOT NULL,
                started_at TEXT,
                ended_at TEXT,
                distance_m REAL DEFAULT 0,
                duration_s REAL DEFAULT 0,
                points_json TEXT NOT NULL,
                PRIMARY KEY (route_id, seg_num)
            );
            """
        )


def is_uploaded(seg_key: str, kind: str) -> bool:
    with sqlite3.connect(STATE_DB, timeout=15) as db:
        row = db.execute(
            "SELECT 1 FROM uploaded_files WHERE seg_key=? AND file_kind=?",
            (seg_key, kind),
        ).fetchone()
        return row is not None


def mark_uploaded(seg_key: str, kind: str) -> None:
    with sqlite3.connect(STATE_DB, timeout=15) as db:
        db.execute(
            "INSERT OR REPLACE INTO uploaded_files(seg_key, file_kind, uploaded_at) VALUES (?,?,?)",
            (seg_key, kind, time.time()),
        )


def is_wifi_connected() -> bool:
    try:
        out = subprocess.check_output(["ip", "route", "get", "1.1.1.1"], text=True, timeout=3)
        return "dev wlan0" in out
    except Exception:
        return False


def load_upload_config() -> tuple[str, str, str]:
    cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    device_id = cfg.get("device_id", "arteon-online-test")
    base = cfg.get("lte_url") or cfg.get("wifi_url") or ""
    p = urllib.parse.urlparse(base)
    upload_url = cfg.get("upload_url") or f"{p.scheme}://{p.netloc}/api/sunnypilot_arteon/upload"
    token = cfg.get("terminal_token") or cfg.get("token") or ""
    return device_id, upload_url, token


def post_bytes(upload_url: str, token: str, params: dict, data: bytes, ctype: str = "application/octet-stream") -> bool:
    qs = urllib.parse.urlencode(params)
    req = urllib.request.Request(
        f"{upload_url}?{qs}",
        data=data,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": ctype,
            "User-Agent": "SunnyPilotUploader/1.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            return 200 <= resp.status < 300
    except Exception:
        return False


def remux_qcamera(ts_path: Path, out_mp4: Path) -> bool:
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", str(ts_path), "-c", "copy", "-movflags", "+faststart", str(out_mp4)],
            check=True,
            timeout=30,
        )
        return out_mp4.exists() and out_mp4.stat().st_size > 1024
    except Exception:
        return False


def _downsample_xyz(line_msg, step: int = 2) -> list[int]:
    if line_msg is None or not getattr(line_msg, "x", None):
        return []
    xs, ys, zs = line_msg.x, line_msg.y, line_msg.z
    out: list[int] = []
    for i in range(0, min(len(xs), len(ys), len(zs)), step):
        out.extend([int(round(xs[i] * 100)), int(round(ys[i] * 100)), int(round(zs[i] * 100))])
    return out


def _hud_geometry(model):
    """Centimetres, camera height added by the renderer only to the path."""
    lanes = [_downsample_xyz(l, 2) for l in model.laneLines]
    meta = model.meta
    return (_downsample_xyz(model.position, 2), lanes[1] if len(lanes)>1 else [],
            lanes[2] if len(lanes)>2 else [], {
                "outer": [lanes[0], lanes[3]] if len(lanes)==4 else [],
                "laneLineProbs": [round(x, 3) for x in model.laneLineProbs],
                "edges": [_downsample_xyz(l, 2) for l in model.roadEdges],
                "edgeStd": [round(x, 3) for x in model.roadEdgeStds],
                "accel": [round(x, 3) for x in model.acceleration.x][::2],
                "laneChangeState": str(meta.laneChangeState),
                "laneChangeDirection": str(meta.laneChangeDirection),
            })


def parse_qlog(qlog_path: Path, *, use_rlog=True) -> tuple[list, dict]:
    """Keep the 17 legacy columns. Index 17 contains optional versioned display fields."""
    if "/data/openpilot" not in sys.path:
        sys.path.insert(0, "/data/openpilot")
    from openpilot.tools.lib.logreader import LogReader
    from bisect import bisect_right

    route_pts = []
    t0_wall = t1_wall = prev_latlon = None
    last_gps_t = -1.0
    dist_m = 0.0
    samples, cams, models = {}, {}, {}
    rlog_error = False
    t0_mono = None
    wanted = {"carState", "carControl", "controlsState", "selfdriveState", "selfdriveStateSP",
              "longitudinalPlanSP", "carParams", "carParamsSP", "radarState", "onroadEvents",
              "extrinsicsCalibration", "liveCalibration", "driverStateV2"}
    for msg in LogReader(str(qlog_path)):
        w = msg.which()
        mono = msg.logMonoTime / 1e9
        if t0_mono is None:
            t0_mono = mono
        t_rel = mono - t0_mono
        if w in ("qNarrowRoadEncodeIdx", "qRoadEncodeIdx"):
            idx = getattr(msg, w)
            cams[idx.frameId] = (idx.segmentId, idx.timestampSof / 1e9 or mono)
        elif w == "modelV2":
            models[msg.modelV2.frameId] = (mono, _hud_geometry(msg.modelV2))
        elif w in wanted:
            samples.setdefault(w, []).append((mono, getattr(msg, w)))
        elif w in ("gpsLocationExternal", "gpsLocation") and (t_rel - last_gps_t) >= 0.95:
            g = msg.gpsLocationExternal if w == "gpsLocationExternal" else msg.gpsLocation
            if g.latitude and g.longitude:
                last_gps_t = t_rel
                ts_ms = getattr(g, "unixTimestampMillis", 0) or 0
                iso = (
                    datetime.fromtimestamp(ts_ms / 1000.0, tz=timezone.utc).isoformat()
                    if ts_ms > 1_000_000_000_000
                    else datetime.now(timezone.utc).isoformat()
                )
                if t0_wall is None:
                    t0_wall = iso
                t1_wall = iso
                lat, lon = round(float(g.latitude), 6), round(float(g.longitude), 6)
                if prev_latlon is not None:
                    dlat = math.radians(lat - prev_latlon[0])
                    dlon = math.radians(lon - prev_latlon[1])
                    a = math.sin(dlat / 2) ** 2 + math.cos(math.radians(prev_latlon[0])) * math.cos(math.radians(lat)) * math.sin(dlon / 2) ** 2
                    dist_m += 6371000.0 * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
                prev_latlon = (lat, lon)
                spd_mps = round(float(getattr(g, "speed", 0.0) or 0.0), 2)
                route_pts.append({
                    "latitude": lat,
                    "longitude": lon,
                    "speed_mps": spd_mps,
                    "speed_kph": round(spd_mps * 3.6, 1),
                    "timestamp": iso,
                })

    if use_rlog and not models:
        sibling = next((p for p in (qlog_path.with_name("rlog.zst"), qlog_path.with_name("rlog.bz2")) if p.is_file()), None)
        if sibling:
            try:
                # qlog often excludes modelV2. Match by camera frame, never by row index.
                for e in LogReader(str(sibling)):
                    if e.which() == "modelV2":
                        models[e.modelV2.frameId] = (e.logMonoTime / 1e9, _hud_geometry(e.modelV2))
            except Exception as exc:
                rlog_error = True
                print("HUD model fallback:", type(exc).__name__, file=sys.stderr)
    for values in samples.values():
        values.sort(key=lambda x: x[0])
    def at(key, ts, age=.55):
        a = samples.get(key, ())
        i = bisect_right(a, ts, key=lambda x: x[0]) - 1
        return a[i][1] if i >= 0 and ts - a[i][0] <= age else None

    def lead(obj):
        if obj is not None and getattr(obj,"present",getattr(obj,"status",False)):
            return [round(obj.dRel,2),round(obj.vRel,2),round(obj.yRel,3)]
        return [None,None,None]

    if cams:
        timeline = sorted((i/20, ts, fid) for fid,(i,ts) in cams.items())
    elif models:
        timeline = sorted((max(0,ts-t0_mono),ts,fid) for fid,(ts,_) in models.items())
    else:
        timeline = [(max(0,ts-t0_mono),ts,None) for ts,_ in samples.get("carState",())]
    hud_rows = []
    last_hud_t = -1.0
    last_e2e, e2e_time = "", -10
    last_model, last_ts = None, -1
    seen_cluster = False
    for rel,ts,fid in timeline:
        if rel <= last_hud_t:
            continue
        last_hud_t = rel
        if fid in models:
            last_model, last_ts = models[fid][1], ts
        path,left,right,geometry = last_model if last_model and ts-last_ts < .145 else ([],[],[],{})
        info = {"version":2, **geometry}
        car = at("carState",ts)
        ctrl = at("carControl",ts)
        ss = at("selfdriveState",ts)
        sp = at("selfdriveStateSP",ts)
        radar = at("radarState",ts)
        plan = at("longitudinalPlanSP",ts,1.2)
        cp = samples.get("carParams", [(0,None)])[0][1]
        cps = samples.get("carParamsSP", [(0,None)])[0][1]
        if cp is not None:
            info["hasLong"] = cp.openpilotLongitudinalControl
        if cps is not None:
            info["pcmCruiseSpeed"] = getattr(cps,"pcmCruiseSpeed",True)
        if car is not None:
            seen_cluster |= bool(getattr(car,"vEgoCluster",0))
            info.update(vCruise=getattr(car,"vCruise",None),vCruiseCluster=getattr(car,"vCruiseCluster",None),
                        clusterKph=round(car.vEgoCluster*3.6,1) if seen_cluster else None,
                        pcmKph=round(getattr(car.cruiseState,"speedCluster",0)*3.6,1),
                        leftBlinker=car.leftBlinker,rightBlinker=car.rightBlinker,
                        leftBlindspot=car.leftBlindspot,rightBlindspot=car.rightBlindspot,
                        standstill=car.standstill)
        if ss is not None:
            info.update(enabled=ss.enabled,state=str(ss.state),alertSize=ss.alertSize.raw,
                        alertStatus=ss.alertStatus.raw,alertText1=ss.alertText1,alertText2=ss.alertText2,
                        alertType=ss.alertType,visual=str(ss.alertHudVisual))
        if sp is not None:
            m = sp.mads
            info["mads"] = {"available":m.available,"enabled":m.enabled,"active":m.active,"state":str(m.state)}
        if ctrl is not None:
            info["longOverride"] = ctrl.cruiseControl.override
        if plan is not None:
            if hasattr(plan,"speedLimit"):
                info["sla"] = plan.speedLimit.assist.active
            alerts = getattr(plan,"e2eAlerts",None)
            if alerts and (alerts.greenLightAlert or alerts.leadDepartAlert):
                last_e2e, e2e_time = ("green" if alerts.greenLightAlert else "depart"),rel
        if rel-e2e_time < 3 and at("driverStateV2",ts,2) is not None:
            info["e2e"] = last_e2e
            info["pulse"] = round(rel-e2e_time,3)
        ev = at("onroadEvents",ts)
        if ev is not None:
            info["overrideLongitudinal"] = any(e.overrideLongitudinal for e in ev)
        cal = at("extrinsicsCalibration",ts,3)
        if cal is None:
            cal = at("liveCalibration",ts,3)
        rpy = None
        if cal is not None and len(cal.rpyCalib)==3 and str(getattr(cal,"calStatus","calibrated"))=="calibrated":
            height = getattr(cal,"height",[])
            rpy = [round(x,6) for x in cal.rpyCalib]+[round(height[0],3) if len(height) else 1.22]
        d,v,y = lead(radar.leadOne if radar else None)
        if radar and lead(radar.leadTwo)[0] is not None:
            info["leadTwo"] = lead(radar.leadTwo)
        actuators = getattr(ctrl,"actuators",None)
        hud_rows.append([round(rel,4),round(car.vEgo*3.6,1) if car else None,
                         round(car.steeringAngleDeg,2) if car else None,round(car.aEgo,2) if car else None,
                         int(car.brakePressed) if car else None,int(car.gasPressed) if car else None,
                         int(ctrl.latActive) if ctrl else None,int(ctrl.longActive) if ctrl else None,
                         round(getattr(actuators,"torque",0),3),round(getattr(actuators,"accel",0),2),
                         d,v,rpy,path,left,right,y,info])
    meta = {"started_at":t0_wall,"ended_at":t1_wall,"distance_m":round(dist_m,1),
            "duration_s":round(last_hud_t if last_hud_t>0 else 60.,1),"points":route_pts,
            "hud_version":2,"model_frames":len(models),"rlog_error":rlog_error}
    return hud_rows, meta


def publish_route_trip(device_id: str, upload_url: str, token: str, route_id: str) -> None:
    with sqlite3.connect(STATE_DB, timeout=15) as db:
        rows = db.execute(
            "SELECT seg_num, started_at, ended_at, distance_m, duration_s, points_json "
            "FROM route_segments WHERE route_id=? ORDER BY seg_num ASC",
            (route_id,),
        ).fetchall()
    if not rows:
        return
    all_pts = []
    tot_dist = 0.0
    tot_dur = 0.0
    started_at = None
    ended_at = None
    for _, st, en, dm, ds, pjson in rows:
        if started_at is None and st:
            started_at = st
        if en:
            ended_at = en
        tot_dist += float(dm or 0)
        tot_dur += float(ds or 0)
        all_pts.extend(json.loads(pjson))
    if not started_at:
        started_at = datetime.now(timezone.utc).isoformat()
    if not ended_at:
        ended_at = started_at
    trip_payload = {
        "device_id": device_id,
        "data": {
            "id": route_id,
            "started_at": started_at,
            "ended_at": ended_at,
            "distance_m": round(tot_dist, 1),
            "duration_s": round(tot_dur, 1),
            "route": all_pts,
        },
    }
    post_bytes(
        upload_url,
        token,
        {"target": "trip"},
        json.dumps(trip_payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
        "application/json",
    )


def scan_once() -> None:
    if not REALDATA_DIR.exists():
        return
    device_id, upload_url, token = load_upload_config()
    if not token:
        return
    now = time.time()
    dirs = sorted([d for d in REALDATA_DIR.iterdir() if d.is_dir() and SEG_RE.match(d.name)])
    wifi = is_wifi_connected()

    for idx, seg_dir in enumerate(dirs):
        m = SEG_RE.match(seg_dir.name)
        if not m:
            continue
        route_id, seg_str = m.group(1), m.group(2)
        seg_num = int(seg_str)
        seg_key = seg_dir.name

        # Skip newest directory if recently modified (still actively recording)
        if idx == len(dirs) - 1 and (now - seg_dir.stat().st_mtime) < 25:
            continue

        qcam = seg_dir / "qcamera.ts"
        qlog = seg_dir / "qlog.zst"
        if not qlog.exists():
            qlog = seg_dir / "qlog.bz2"

        t_hhmmss = datetime.fromtimestamp(seg_dir.stat().st_mtime).strftime("%H:%M:%S")
        changed_trip = False

        if qcam.exists() and not is_uploaded(seg_key, "qcamera.mp4"):
            tmp_mp4 = Path(f"/tmp/sp_up_{route_id[:8]}_{seg_num}.mp4")
            if remux_qcamera(qcam, tmp_mp4):
                ok = post_bytes(
                    upload_url,
                    token,
                    {
                        "target": "segment",
                        "route": route_id,
                        "seg": seg_str,
                        "file": "qcamera.mp4",
                        "time": t_hhmmss,
                        "start": t_hhmmss,
                    },
                    tmp_mp4.read_bytes(),
                    "video/mp4",
                )
                tmp_mp4.unlink(missing_ok=True)
                if ok:
                    mark_uploaded(seg_key, "qcamera.mp4")

        if qlog.exists() and not is_uploaded(seg_key, "hud.json"):
            try:
                hud_rows, meta = parse_qlog(qlog)
                hud_bytes = json.dumps(hud_rows, separators=(",", ":")).encode("utf-8")
                if post_bytes(
                    upload_url,
                    token,
                    {"target": "segment", "route": route_id, "seg": seg_str, "file": "hud.json"},
                    hud_bytes,
                    "application/json",
                ):
                    mark_uploaded(seg_key, "hud.json")
                    with sqlite3.connect(STATE_DB, timeout=15) as db:
                        db.execute(
                            "INSERT OR REPLACE INTO route_segments(route_id, seg_num, started_at, ended_at, distance_m, duration_s, points_json) "
                            "VALUES (?,?,?,?,?,?,?)",
                            (
                                route_id,
                                seg_num,
                                meta["started_at"],
                                meta["ended_at"],
                                meta["distance_m"],
                                meta["duration_s"],
                                json.dumps(meta["points"], separators=(",", ":")),
                            ),
                        )
                    changed_trip = True
            except Exception:
                pass

        if qlog.exists() and (wifi or UPLOAD_QLOG_ON_LTE) and not is_uploaded(seg_key, "qlog.zst"):
            if post_bytes(
                upload_url,
                token,
                {"target": "segment", "route": route_id, "seg": seg_str, "file": "qlog.zst"},
                qlog.read_bytes(),
            ):
                mark_uploaded(seg_key, "qlog.zst")

        if changed_trip:
            publish_route_trip(device_id, upload_url, token, route_id)


def main() -> None:
    init_db()
    while True:
        try:
            scan_once()
        except Exception:
            pass
        time.sleep(SCAN_INTERVAL_S)


if __name__ == "__main__":
    main()
