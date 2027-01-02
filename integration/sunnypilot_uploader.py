#!/usr/bin/env python3
"""Non-invasive SunnyPilot qlog/qcamera segment & trip uploader (/data/sunnypilot-collector).

Reads completed segments from /data/media/0/realdata/ (read-only, never modifies openpilot files):
- Remuxes qcamera.ts -> temporary qcamera.mp4 (ffmpeg -c copy, zero re-encoding) and uploads
- Extracts 20Hz browser HUD overlay JSON (hud.json) + 1Hz trip GPS/telemetry from qlog
- Uploads raw qlog.zst when on Wi-Fi (saves LTE quota; configurable via SP_UPLOAD_QLOG_ON_LTE=1)
- Publishes merged trip summary to HA when a route completes or updates
"""
from __future__ import annotations

import gzip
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

try:
    from mqb_extra import scan_extra
except Exception:
    scan_extra = None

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



# === AUTO HD FCAMERA CLIP HELPER (added 2026-12-30) ===
HD_QUOTA_PATH = Path("/data/sunnypilot-collector/hd_quota.json")
HD_MAX_PER_DAY = int(os.getenv("SP_HD_MAX_PER_DAY", "15"))
V2_DB_PATH = Path("/data/sunnypilot-collector/kr_speedcams_v2.sqlite3")

def _hd_quota_allow() -> bool:
    today = time.strftime("%Y-%m-%d")
    try:
        q = json.loads(HD_QUOTA_PATH.read_text(encoding="utf-8")) if HD_QUOTA_PATH.exists() else {}
    except Exception:
        q = {}
    return int(q.get(today, 0)) < HD_MAX_PER_DAY

def _hd_quota_inc() -> None:
    today = time.strftime("%Y-%m-%d")
    try:
        q = json.loads(HD_QUOTA_PATH.read_text(encoding="utf-8")) if HD_QUOTA_PATH.exists() else {}
    except Exception:
        q = {}
    q = {today: int(q.get(today, 0)) + 1}
    try:
        HD_QUOTA_PATH.write_text(json.dumps(q), encoding="utf-8")
    except Exception:
        pass

def _has_db_cam_near(lat: float, lon: float, radius_m: float = 550.0) -> bool:
    if not V2_DB_PATH.exists() or not lat or not lon:
        return False
    try:
        dlat = radius_m / 111320.0
        dlon = radius_m / (111320.0 * max(0.2, math.cos(math.radians(lat))))
        conn = sqlite3.connect(f"file:{V2_DB_PATH}?mode=ro", uri=True, timeout=3)
        try:
            row = conn.execute(
                "SELECT 1 FROM cams_raw WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? LIMIT 1",
                (lat - dlat, lat + dlat, lon - dlon, lon + dlon),
            ).fetchone()
            return row is not None
        finally:
            conn.close()
    except Exception:
        return False

def _detect_hd_trigger_sec(hud_rows: list, trip_meta: dict) -> tuple[float, float] | None:
    if not hud_rows:
        return None
    # Track A: explicit userBookmark -> exact +-30s (60s total)
    for r in hud_rows:
        e = r[17] if len(r) > 17 and isinstance(r[17], dict) else {}
        if "userBookmark" in str(e.get("alertType") or ""):
            return (float(r[0]) - 30.0, 60.0)
    # Track B: vCruise drop >= 15 kph while driving >= 65 kph -> +-12s (24s total)
    s1 = [(float(r[0]), float(r[1] or 0), float((r[17] if len(r)>17 and isinstance(r[17],dict) else {}).get("vCruise") or 0))
          for r in hud_rows[::20] if r[1] is not None]
    for i in range(5, len(s1)):
        t_cur, spd_cur, vc_cur = s1[i]
        vc_prev = s1[i - 5][2]
        if vc_prev >= 85 and vc_cur > 0 and (vc_prev - vc_cur) >= 15 and spd_cur >= 65:
            pts = (trip_meta or {}).get("points") or (trip_meta or {}).get("route") or []
            if pts:
                mid = pts[min(len(pts) - 1, max(0, int(len(pts) * (t_cur / 60.0))))]
                if _has_db_cam_near(float(mid.get("latitude") or 0), float(mid.get("longitude") or 0)):
                    return None
            return (t_cur - 12.0, 24.0)
    return None

def extract_fcamera_hd(hevc_path: Path, out_mp4: Path, start_s: float, dur_s: float = 60.0) -> bool:
    if not hevc_path.exists():
        return False
    # Support prev/next adjacent segment concat for +-30s windows crossing 0s or 60s boundaries
    seg_dir = hevc_path.parent
    parts = seg_dir.name.split("--")
    files = []
    ss = float(start_s)
    if len(parts) >= 3 and parts[-1].isdigit():
        seg_num = int(parts[-1])
        prefix = "--".join(parts[:-1])
        if ss < 0.0 and seg_num > 0:
            prev_f = seg_dir.parent / f"{prefix}--{seg_num - 1}" / "fcamera.hevc"
            if prev_f.exists():
                files.append(prev_f)
                ss = 60.0 + ss
            else:
                ss = 0.0
        files.append(hevc_path)
        if float(start_s) + dur_s > 60.0:
            next_f = seg_dir.parent / f"{prefix}--{seg_num + 1}" / "fcamera.hevc"
            if next_f.exists():
                files.append(next_f)
    else:
        files = [hevc_path]
    ss = max(0.0, ss)
    inp = str(files[0]) if len(files) == 1 else ("concat:" + "|".join(str(f) for f in files))
    try:
        res = subprocess.run(
            [
                "nice", "-n", "19", "ffmpeg", "-y", "-loglevel", "error",
                "-r", "20", "-i", inp,
                "-ss", f"{ss:.1f}", "-t", f"{dur_s:.1f}",
                "-vf", "scale=1280:-2",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "24",
                "-pix_fmt", "yuv420p", "-threads", "2",
                "-movflags", "+faststart", str(out_mp4),
            ],
            timeout=240,
            check=False,
        )
        return res.returncode == 0 and out_mp4.exists() and out_mp4.stat().st_size > 20_000
    except Exception:
        return False
# === END AUTO HD FCAMERA CLIP HELPER ===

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
            acc = float(getattr(g, "horizontalAccuracy", 0.0) or 0.0)
            if getattr(g, "hasFix", True) and g.latitude and g.longitude and (acc <= 0.0 or acc <= 35.0):
                lat, lon = round(float(g.latitude), 6), round(float(g.longitude), 6)
                if not (-90 <= lat <= 90 and -180 <= lon <= 180) or (abs(lat) < 1.0 and abs(lon) < 1.0):
                    continue
                spd_mps = max(0.0, round(float(getattr(g, "speed", 0.0) or 0.0), 2))
                if prev_latlon is not None:
                    dlat = math.radians(lat - prev_latlon[0])
                    dlon = math.radians(lon - prev_latlon[1])
                    a = math.sin(dlat / 2) ** 2 + math.cos(math.radians(prev_latlon[0])) * math.cos(math.radians(lat)) * math.sin(dlon / 2) ** 2
                    step_m = 6371000.0 * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
                    dt_gps = max(1.0, t_rel - last_gps_t) if last_gps_t >= 0 else 1.0
                    prev_spd = route_pts[-1]["speed_mps"] if route_pts else 0.0
                    vmax = max(spd_mps, prev_spd)
                    max_step = 15.0 if vmax < 0.8 else max(30.0, (vmax * 1.8 + 12.0) * dt_gps)
                    if step_m > max_step:
                        continue
                    dist_m += step_m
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
                prev_latlon = (lat, lon)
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


def parse_rlog_powertrain(rlog_path: Path, hz: int = 5) -> dict | None:
    """Extract compact 5Hz VW MQB powertrain + sensor time-series from rlog.zst."""
    if "/data/openpilot" not in sys.path:
        sys.path.insert(0, "/data/openpilot")
    from bisect import bisect_right
    from openpilot.tools.lib.logreader import LogReader
    from opendbc.can.parser import CANParser

    msgs = [
        ("Motor_04", 1), ("Motor_07", 1), ("Motor_11", 1), ("Motor_12", 1),
        ("Motor_20", 1), ("Getriebe_11", 1), ("Getriebe_14", 1),
        ("ESP_02", 1), ("ESP_05", 1), ("WBA_03", 1), ("OBD_01", 1),
    ]
    target_ids = {167, 168, 173, 257, 262, 263, 289, 913, 916, 968, 1600}
    parser = CANParser("vw_mqb", msgs, 1)
    sigs = {k: [] for k in (
        "rpm", "selector", "tgear", "wgear", "boost", "pedal", "brake", "fuel_lph",
        "coolant_c", "oil_c", "dsg_c", "lat_g", "lon_g", "load_pct", "torque_nm", "intake_c",
    )}
    t0 = t_max = None
    prev_kvs = prev_kvs_t = None
    last_sample_t = -1.0

    for m in LogReader(str(rlog_path)):
        if m.which() != "can":
            continue
        t = m.logMonoTime / 1e9
        frames = [(a.address, a.dat, a.src) for a in m.can if a.src == 1 and len(a.dat) == 8 and a.address in target_ids]
        if not frames:
            continue
        if t0 is None:
            t0 = t
        t_max = t
        parser.update([(m.logMonoTime, frames)])
        if t - last_sample_t < (1.0 / max(1, hz) - 0.02):
            continue
        last_sample_t = t
        vl = parser.vl

        m12 = vl.get("Motor_12") or {}
        if m12.get("MO_QBit_Drehzahl_01", 0) == 0 and m12.get("MO_Drehzahl_01") is not None:
            sigs["rpm"].append((t, round(float(m12["MO_Drehzahl_01"]))))

        g11 = vl.get("Getriebe_11") or {}
        fs = g11.get("GE_Fahrstufe")
        if fs is not None:
            sel = {5: "P", 6: "R", 7: "N", 8: "D", 9: "S", 10: "E", 13: "T", 14: "T"}.get(int(fs))
            if sel:
                sigs["selector"].append((t, sel))
        if g11.get("GE_Zielgang") is not None:
            sigs["tgear"].append((t, int(g11["GE_Zielgang"])))

        w3 = vl.get("WBA_03") or {}
        if w3.get("WBA_eing_Gang_02") is not None:
            sigs["wgear"].append((t, int(w3["WBA_eing_Gang_02"])))

        m4 = vl.get("Motor_04") or {}
        if m4.get("MO_Ladedruck") is not None:
            sigs["boost"].append((t, round(float(m4["MO_Ladedruck"]) - 1.0, 2)))
        kvs = m4.get("MO_KVS")
        if kvs is not None:
            if prev_kvs is not None and prev_kvs_t is not None and (t - prev_kvs_t) >= 0.5:
                dk = kvs - prev_kvs
                if dk < 0:
                    dk += 32768.0
                dt = t - prev_kvs_t
                if 0 <= dk < 5000 and dt > 0:
                    sigs["fuel_lph"].append((t, round((dk / 1e6) / (dt / 3600.0), 2)))
                prev_kvs, prev_kvs_t = kvs, t
            elif prev_kvs is None:
                prev_kvs, prev_kvs_t = kvs, t

        m20 = vl.get("Motor_20") or {}
        if m20.get("MO_Fahrpedalrohwert_01") is not None:
            sigs["pedal"].append((t, round(float(m20["MO_Fahrpedalrohwert_01"]), 1)))

        e5 = vl.get("ESP_05") or {}
        if e5.get("ESP_Bremsdruck") is not None:
            sigs["brake"].append((t, round(float(e5["ESP_Bremsdruck"]), 1)))

        m7 = vl.get("Motor_07") or {}
        if m7.get("MO_QBit_Kuehlmittel_Temp", 0) == 0 and m7.get("MO_Kuehlmittel_Temp") is not None:
            sigs["coolant_c"].append((t, round(float(m7["MO_Kuehlmittel_Temp"]), 1)))
        if m7.get("MO_QBit_Oel_Temp", 0) == 0 and m7.get("MO_Oel_Temp") is not None:
            sigs["oil_c"].append((t, round(float(m7["MO_Oel_Temp"]), 1)))
        if m7.get("MO_QBit_Ansaugluft_Temp", 0) == 0 and m7.get("MO_Ansaugluft_Temp") is not None:
            sigs["intake_c"].append((t, round(float(m7["MO_Ansaugluft_Temp"]), 1)))

        g14 = vl.get("Getriebe_14") or {}
        if g14.get("GE_Sumpftemperatur") is not None:
            sigs["dsg_c"].append((t, round(float(g14["GE_Sumpftemperatur"]), 1)))

        e2 = vl.get("ESP_02") or {}
        if e2.get("ESP_Querbeschleunigung") is not None:
            sigs["lat_g"].append((t, round(float(e2["ESP_Querbeschleunigung"]), 2)))
        if e2.get("ESP_Laengsbeschl") is not None:
            sigs["lon_g"].append((t, round(float(e2["ESP_Laengsbeschl"]) / 9.80665, 2)))

        o1 = vl.get("OBD_01") or {}
        if o1.get("OBD_Calc_Load_Val") is not None:
            sigs["load_pct"].append((t, round(float(o1["OBD_Calc_Load_Val"]), 1)))

        m11 = vl.get("Motor_11") or {}
        if m11.get("MO_Mom_Ist_Summe") is not None:
            sigs["torque_nm"].append((t, round(float(m11["MO_Mom_Ist_Summe"]))))

    if t0 is None or t_max is None or not any(sigs.values()):
        return None
    dur = min(65.0, max(1.0, t_max - t0))
    n = int(round(dur * hz)) + 1

    def at(key: str, qt: float, max_age: float = 1.5):
        arr = sigs[key]
        if not arr:
            return None
        i = bisect_right(arr, qt, key=lambda x: x[0]) - 1
        return arr[i][1] if i >= 0 and (qt - arr[i][0]) <= max_age else None

    rows = []
    for i in range(n):
        rt = round(i / hz, 2)
        qt = t0 + rt
        sel = at("selector", qt)
        wg = at("wgear", qt)
        tg = at("tgear", qt)
        if sel in ("D", "S", "E", "T") and (wg is not None and 1 <= int(wg) <= 7):
            gear_str = f"{sel}{int(wg)}"
        elif sel in ("D", "S", "E", "T") and (tg is not None and 1 <= int(tg) <= 7):
            gear_str = f"{sel}{int(tg)}"
        else:
            gear_str = sel
        rows.append([
            rt, at("rpm", qt), gear_str, at("boost", qt), at("pedal", qt), at("brake", qt), at("fuel_lph", qt),
            at("coolant_c", qt, 5.0), at("oil_c", qt, 5.0), at("dsg_c", qt, 5.0),
            at("lat_g", qt), at("lon_g", qt), at("load_pct", qt), at("torque_nm", qt), at("intake_c", qt, 5.0),
        ])
    return {"hz": hz, "rows": rows}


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
    parsed_dirs = []
    max_seg_by_route: dict[str, int] = {}
    for d in REALDATA_DIR.iterdir():
        if not d.is_dir():
            continue
        m = SEG_RE.match(d.name)
        if not m:
            continue
        rid, s_str = m.group(1), m.group(2)
        s_num = int(s_str)
        parsed_dirs.append((rid, s_num, s_str, d))
        if s_num > max_seg_by_route.get(rid, -1):
            max_seg_by_route[rid] = s_num

    parsed_dirs.sort(key=lambda item: (item[0], item[1]))
    wifi = is_wifi_connected()
    try:
        is_onroad = IS_ONROAD_PARAM.exists() and IS_ONROAD_PARAM.read_text(encoding="utf-8", errors="ignore").strip() == "1"
    except Exception:
        is_onroad = False

    for route_id, seg_num, seg_str, seg_dir in parsed_dirs:
        seg_key = seg_dir.name

        # Check newest file mtime inside seg_dir (dir mtime alone does not update on file appends)
        try:
            newest_mtime = seg_dir.stat().st_mtime
            for child in seg_dir.iterdir():
                try:
                    st_m = child.stat().st_mtime
                    if st_m > newest_mtime:
                        newest_mtime = st_m
                except OSError:
                    pass
        except OSError:
            continue

        is_latest_in_route = (seg_num == max_seg_by_route.get(route_id, -1))
        age_s = now - newest_mtime
        if is_latest_in_route:
            if (is_onroad and age_s < 75.0) or (not is_onroad and age_s < 20.0):
                continue
        elif age_s < 8.0:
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
                hud_bytes = gzip.compress(json.dumps(hud_rows, separators=(",", ":")).encode("utf-8"), compresslevel=6)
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
                    try:
                        fcam = seg_dir / "fcamera.hevc"
                        if fcam.exists() and not is_uploaded(seg_key, "fcamera_hd.mp4") and _hd_quota_allow():
                            hd_trig = _detect_hd_trigger_sec(hud_rows, meta)
                            if hd_trig is not None:
                                hd_start, hd_dur = hd_trig
                                tmp_hd = Path(f"/tmp/sp_hd_{route_id[:8]}_{seg_num}.mp4")
                                if extract_fcamera_hd(fcam, tmp_hd, hd_start, hd_dur):
                                    ok_hd = post_bytes(
                                        upload_url, token,
                                        {"target": "segment", "route": route_id, "seg": seg_str, "file": "fcamera_hd.mp4"},
                                        tmp_hd.read_bytes(), "video/mp4",
                                    )
                                    tmp_hd.unlink(missing_ok=True)
                                    if ok_hd:
                                        mark_uploaded(seg_key, "fcamera_hd.mp4")
                                        _hd_quota_inc()
                    except Exception as hd_err:
                        print(f"[HD_ERR] {seg_key}: {hd_err}", flush=True)
            except Exception as hud_err:
                print(f"[HUD_ERR] {seg_key}: {hud_err}", flush=True)

        rlog = seg_dir / "rlog.zst"
        if rlog.exists() and not is_uploaded(seg_key, "pt.json"):
            try:
                pt_data = parse_rlog_powertrain(rlog)
                if pt_data:
                    pt_bytes = gzip.compress(json.dumps(pt_data, separators=(",", ":")).encode("utf-8"), compresslevel=6)
                    if post_bytes(
                        upload_url,
                        token,
                        {"target": "segment", "route": route_id, "seg": seg_str, "file": "pt.json"},
                        pt_bytes,
                        "application/json",
                    ):
                        mark_uploaded(seg_key, "pt.json")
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
        if scan_extra:
            try:
                scan_extra(sys.modules[__name__])
            except Exception as ext_err:
                print(f"[EXT_ERR] {ext_err}", flush=True)
        time.sleep(SCAN_INTERVAL_S)


if __name__ == "__main__":
    main()
