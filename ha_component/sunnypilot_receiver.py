#!/usr/bin/env python3
"""Independent SunnyPilot Arteon telemetry & trip receiver (HA port 8100 + Synology NAS).

Completely isolated from brother's carrot_ha / carrot_receiver (port 8099).
Stores durable history in SQLite on Synology NAS (/share/CarrotJournalBackup/sunnypilot_arteon)
and atomically publishes live JSON snapshots to /config/www/sunnypilot_arteon/live/
for zero-latency HTTPS access from the HA Lovelace card.
"""
from __future__ import annotations

import gzip
import hmac
import http.server
import json
import os
import re
import secrets
import sqlite3
import socketserver
import threading
import time
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path

PORT = int(os.getenv("SP_RECEIVER_PORT", "8100"))
NAS_DIR = Path(os.getenv("SP_NAS_DIR", "/share/CarrotJournalBackup/sunnypilot_arteon"))
LOCAL_DB_DIR = Path(os.getenv("SP_LOCAL_DB_DIR", "/config/sunnypilot_arteon_data"))
LIVE_WWW_DIR = Path(os.getenv("SP_LIVE_WWW_DIR", "/config/sunnypilot_arteon_data/live"))
MEDIA_WWW_DIR = Path(os.getenv("SP_MEDIA_WWW_DIR", "/config/sunnypilot_arteon_data/media"))
ONLINE_TTL_SECONDS = int(os.getenv("SP_ONLINE_TTL_S", "420"))
NAS_BACKUP_INTERVAL_S = 300
SSD_MEDIA_RETENTION_S = 14 * 86400
NAS_MEDIA_RETENTION_S = 180 * 86400
STICKY_KEYS = (
    "fuel_level_pct",
    "fuel_liters",
    "fuel_max_liters",
    "odometer_km",
    "outside_temp_c",
    "oil_level_pct",
    "vehicle_mass_kg",
    "dpf_regen_active",
    "dpf_last_regen_odo_km",
    "dpf_since_regen_km",
    "dpf_avg_interval_km",
    "dpf_remaining_km",
    "dpf_history",
    "latitude",
    "longitude",
    "bearing_deg",
    "gps_accuracy_m",
    "doors_locked",
    "door_driver_open",
    "door_passenger_open",
    "door_rear_driver_open",
    "door_rear_passenger_open",
    "trunk_open",
    "low_beam_on",
)

DB_LOCK = threading.Lock()
MEDIA_IDX_LOCK = threading.Lock()
TRIPS_PUB_LOCK = threading.Lock()
_trips_pub_timer: threading.Timer | None = None
TRIPS_PUBLISH_DEBOUNCE_S = 2.5


def resolve_nas_dir() -> Path | None:
    try:
        NAS_DIR.mkdir(parents=True, exist_ok=True)
        probe = NAS_DIR / ".write_probe"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink(missing_ok=True)
        return NAS_DIR
    except Exception:
        return None


LOCAL_DB_DIR.mkdir(parents=True, exist_ok=True)
NAS_ACTIVE_DIR = resolve_nas_dir()
# Keep active SQLite WAL on fast local SSD (/config/sunnypilot_arteon_data) to avoid NFS lock overhead;
# store bulk segments & periodic SQLite backups on Synology NAS.
DB_PATH = LOCAL_DB_DIR / "sunnypilot_arteon.sqlite3"
SEG_DIR = (NAS_ACTIVE_DIR or LOCAL_DB_DIR) / "segments"
SEG_DIR.mkdir(parents=True, exist_ok=True)
LIVE_WWW_DIR.mkdir(parents=True, exist_ok=True)
MEDIA_WWW_DIR.mkdir(parents=True, exist_ok=True)
DATA_DIR = NAS_ACTIVE_DIR or LOCAL_DB_DIR

TOKEN_FILE = DATA_DIR / "upload_token.txt"
if os.getenv("SP_UPLOAD_TOKEN"):
    UPLOAD_TOKEN = os.getenv("SP_UPLOAD_TOKEN").strip()
elif TOKEN_FILE.exists():
    UPLOAD_TOKEN = TOKEN_FILE.read_text(encoding="utf-8").strip()
else:
    UPLOAD_TOKEN = secrets.token_hex(24)
    TOKEN_FILE.write_text(UPLOAD_TOKEN, encoding="utf-8")
    try:
        os.chmod(TOKEN_FILE, 0o600)
    except Exception:
        pass


def init_db() -> None:
    with DB_LOCK:
        conn = sqlite3.connect(DB_PATH, timeout=30)
        try:
            conn.executescript(
                """
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS latest_state (
                    device_id TEXT PRIMARY KEY,
                    observed_at TEXT NOT NULL,
                    received_epoch REAL NOT NULL,
                    payload_json TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS telemetry_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    device_id TEXT NOT NULL,
                    observed_at TEXT NOT NULL,
                    received_epoch REAL NOT NULL,
                    payload_json TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_telem_dev_time ON telemetry_log(device_id, received_epoch DESC);
                CREATE TABLE IF NOT EXISTS trips (
                    trip_id TEXT PRIMARY KEY,
                    device_id TEXT NOT NULL,
                    started_at TEXT,
                    ended_at TEXT,
                    distance_m REAL DEFAULT 0,
                    duration_s REAL DEFAULT 0,
                    payload_json TEXT NOT NULL,
                    updated_epoch REAL NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_trips_started ON trips(started_at DESC);
                """
            )
            conn.commit()
        finally:
            conn.close()


def atomic_write_json(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    # Request and background threads can publish the same file concurrently.
    tmp = path.with_name(f".{path.name}.{secrets.token_hex(12)}.tmp")
    stream = tmp.open("x", encoding="utf-8")
    try:
        with stream:
            stream.write(encoded)
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def build_live_state_payload(device_id: str = "arteon-online-test") -> dict:
    now_epoch = time.time()
    now_iso = datetime.now(timezone.utc).isoformat()
    with DB_LOCK:
        conn = sqlite3.connect(DB_PATH, timeout=15)
        try:
            row = conn.execute(
                "SELECT observed_at, received_epoch, payload_json FROM latest_state WHERE device_id=?",
                (device_id,),
            ).fetchone()
            trip_count = conn.execute("SELECT COUNT(*) FROM trips WHERE device_id=?", (device_id,)).fetchone()[0]
        finally:
            conn.close()

    if not row:
        return {
            "device_id": device_id,
            "online": False,
            "stale": True,
            "cloud_status": "waiting",
            "live_status": "waiting",
            "vehicle_model": "Volkswagen Arteon",
            "powertrain": "ice",
            "last_seen_epoch": 0,
            "offline_seconds": None,
            "trip_count": trip_count,
            "server_time": now_iso,
            "values": {
                "powertrain": "ice",
                "vehicle_model": "Volkswagen Arteon",
                "online": False,
                "stale": True,
                "onroad": False,
                "driving": False,
                "parked": True,
                "vehicle_state": "offline",
                "cloud_status": "waiting",
                "live_status": "waiting",
                "comma_online": False,
            },
        }

    observed_at, received_epoch, payload_json = row
    values = json.loads(payload_json)
    age_s = max(0.0, now_epoch - float(received_epoch))
    is_online = age_s <= ONLINE_TTL_SECONDS
    is_driving = (bool(values.get("driving") or values.get("onroad")) or (values.get("onroad") is not False and float(values.get("speed_kph") or 0) >= 2.0)) and is_online

    values["online"] = is_online
    values["comma_online"] = is_online
    values["stale"] = not is_online
    values["driving"] = is_driving
    values["parked"] = not is_driving
    values["vehicle_state"] = "driving" if is_driving else ("parked" if is_online else "offline")
    values["cloud_status"] = "ok" if is_online else "offline"
    values["live_status"] = "ok" if is_online else "offline"
    values["last_sync"] = observed_at
    values["live_checked_at"] = now_iso
    values["measured_at"] = values.get("measured_at") or observed_at
    values["last_seen_epoch"] = round(float(received_epoch), 2)
    values["offline_seconds"] = round(age_s, 1)

    return {
        "device_id": device_id,
        "online": is_online,
        "observed_at": observed_at,
        "last_seen_epoch": round(float(received_epoch), 2),
        "offline_seconds": round(age_s, 1),
        "online_ttl_seconds": ONLINE_TTL_SECONDS,
        "trip_count": trip_count,
        "server_time": now_iso,
        "values": values,
    }


def publish_live_state(device_id: str = "arteon-online-test") -> None:
    state_payload = build_live_state_payload(device_id)
    atomic_write_json(LIVE_WWW_DIR / "state.json", state_payload)


def sanitize_trip_route(trip: dict) -> dict:
    """Filter bogus cold-start/multipath GPS points anchored to moving points and recompute distance_m."""
    import math
    rt = trip.get("route")
    if not isinstance(rt, list) or len(rt) < 2:
        return trip
    kr_pts = [p for p in rt if isinstance(p, dict) and isinstance(p.get("latitude"), (int, float)) and isinstance(p.get("longitude"), (int, float)) and 32.0 <= p["latitude"] <= 40.0 and 124.0 <= p["longitude"] <= 132.0]
    if len(kr_pts) < 2:
        return trip

    def _hav(p0, p1):
        r1, r2 = math.radians(p0["latitude"]), math.radians(p1["latitude"])
        dp, dl = math.radians(p1["latitude"] - p0["latitude"]), math.radians(p1["longitude"] - p0["longitude"])
        a = math.sin(dp / 2) ** 2 + math.cos(r1) * math.cos(r2) * math.sin(dl / 2) ** 2
        return 6371000.0 * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))

    def _ts(p):
        try:
            return datetime.fromisoformat(str(p.get("timestamp") or "").replace("Z", "+00:00")).timestamp()
        except Exception:
            return 0.0

    def _valid_step(p0, p1):
        step = _hav(p0, p1)
        dt = max(0.8, abs(_ts(p1) - _ts(p0)))
        vmax_mps = max(float(p0.get("speed_kph") or 0), float(p1.get("speed_kph") or 0)) / 3.6
        max_step = 15.0 if vmax_mps < 0.8 else max(30.0, (vmax_mps * 1.8 + 12.0) * dt)
        return step <= max_step

    # Anchor on first moving point (>=5 km/h) so stationary cold-start spikes at index 0 don't poison the path
    anchor_idx = next((i for i, p in enumerate(kr_pts) if float(p.get("speed_kph") or 0) >= 5.0), 0)
    fwd = [kr_pts[anchor_idx]]
    for p in kr_pts[anchor_idx + 1:]:
        if _valid_step(fwd[-1], p):
            fwd.append(p)
    bwd = []
    cur = kr_pts[anchor_idx]
    for p in reversed(kr_pts[:anchor_idx]):
        if _valid_step(p, cur):
            bwd.append(p)
            cur = p
    cleaned = list(reversed(bwd)) + fwd
    dist_m = sum(_hav(cleaned[i - 1], cleaned[i]) for i in range(1, len(cleaned)))
    if len(cleaned) != len(rt) or abs(float(trip.get("distance_m") or 0) - dist_m) > 100.0:
        trip = dict(trip)
        trip["route"] = cleaned
        trip["distance_m"] = round(dist_m, 1)
    return trip


def publish_live_trips(device_id: str = "arteon-online-test") -> None:
    with TRIPS_PUB_LOCK:
        with DB_LOCK:
            conn = sqlite3.connect(DB_PATH, timeout=15)
            try:
                rows = conn.execute(
                    "SELECT trip_id, started_at, payload_json FROM trips WHERE device_id=? ORDER BY started_at DESC LIMIT 50",
                    (device_id,),
                ).fetchall()
            finally:
                conn.close()

        trips_out = []
        for trip_id, started_at, payload_json in rows:
            data = json.loads(payload_json)
            trips_out.append({"observed_at": started_at, "data": data})
        atomic_write_json(LIVE_WWW_DIR / "trips.json", trips_out)


def schedule_publish_live_trips(device_id: str = "arteon-online-test", delay_s: float = TRIPS_PUBLISH_DEBOUNCE_S) -> None:
    """Coalesce rapid trip updates into a single trips.json write after a short debounce."""
    global _trips_pub_timer

    def _flush() -> None:
        try:
            publish_live_trips(device_id)
        except Exception:
            pass

    with TRIPS_PUB_LOCK:
        if _trips_pub_timer is not None:
            _trips_pub_timer.cancel()
        t = threading.Timer(delay_s, _flush)
        t.daemon = True
        _trips_pub_timer = t
        t.start()


def publish_live_files(device_id: str = "arteon-online-test", *, immediate_trips: bool = False) -> None:
    publish_live_state(device_id)
    if immediate_trips:
        publish_live_trips(device_id)
    else:
        schedule_publish_live_trips(device_id)


def backup_db_to_nas() -> None:
    if not NAS_ACTIVE_DIR:
        return
    nas_db = NAS_ACTIVE_DIR / "sunnypilot_arteon.sqlite3"
    nas_tmp = NAS_ACTIVE_DIR / "sunnypilot_arteon.sqlite3.tmp"
    with DB_LOCK:
        src = sqlite3.connect(DB_PATH, timeout=15)
        dst = sqlite3.connect(nas_tmp, timeout=30)
        try:
            src.backup(dst)
        finally:
            dst.close()
            src.close()
    nas_tmp.replace(nas_db)


def check_auth(headers) -> bool:
    auth = headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        return False
    token = auth[7:].strip()
    return hmac.compare_digest(token, UPLOAD_TOKEN)


class ReceiverHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def _send_json(self, code: int, obj: object):
        raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(parsed.query)
        device_id = qs.get("device_id", ["arteon-online-test"])[0]

        if parsed.path == "/health":
            self._send_json(200, {
                "ok": True,
                "service": "sunnypilot_receiver",
                "port": PORT,
                "data_dir": str(DATA_DIR),
                "online_ttl_s": ONLINE_TTL_SECONDS,
            })
            return

        if parsed.path == "/api/sp/latest-state":
            if not check_auth(self.headers):
                self._send_json(401, {"error": "unauthorized"})
                return
            self._send_json(200, build_live_state_payload(device_id))
            return

        if parsed.path == "/api/sp/trips":
            if not check_auth(self.headers):
                self._send_json(401, {"error": "unauthorized"})
                return
            trips_path = LIVE_WWW_DIR / "trips.json"
            if trips_path.exists():
                self._send_json(200, {"events": json.loads(trips_path.read_text(encoding="utf-8"))})
            else:
                self._send_json(200, {"events": []})
            return

        self._send_json(404, {"error": "not_found"})

    def do_POST(self):
        if not check_auth(self.headers):
            self._send_json(401, {"error": "unauthorized"})
            return

        parsed = urllib.parse.urlparse(self.path)
        try:
            length = int(self.headers.get("Content-Length", "0") or 0)
        except ValueError:
            self._send_json(400, {"error": "invalid_content_length"})
            return
        if length <= 0 or length > 32 * 1024 * 1024:
            self._send_json(400, {"error": "invalid_content_length"})
            return
        raw_body = self.rfile.read(length)
        body = raw_body
        if body[:2] == b"\x1f\x8b":
            try:
                body = gzip.decompress(body)
                if len(body) > 64 * 1024 * 1024:
                    self._send_json(413, {"error": "decompressed_too_large"})
                    return
            except Exception:
                self._send_json(400, {"error": "invalid_gzip"})
                return

        if parsed.path == "/api/sp/telemetry":
            try:
                payload = json.loads(body.decode("utf-8"))
            except Exception:
                self._send_json(400, {"error": "invalid_json"})
                return
            device_id = str(payload.get("device_id") or "arteon-online-test")
            observed_at = str(payload.get("observed_at") or datetime.now(timezone.utc).isoformat())
            values = payload.get("values") if isinstance(payload.get("values"), dict) else payload
            now_epoch = time.time()
            with DB_LOCK:
                conn = sqlite3.connect(DB_PATH, timeout=15)
                try:
                    prev_row = conn.execute(
                        "SELECT payload_json FROM latest_state WHERE device_id=?",
                        (device_id,),
                    ).fetchone()
                    if prev_row and prev_row[0]:
                        try:
                            prev_vals = json.loads(prev_row[0])
                            for sk in STICKY_KEYS:
                                if values.get(sk) is None and prev_vals.get(sk) is not None:
                                    values[sk] = prev_vals[sk]
                            # Track DPF regeneration cycle (True -> False transition with valid odometer)
                            prev_regen = bool(prev_vals.get("dpf_regen_active"))
                            curr_regen = bool(values.get("dpf_regen_active"))
                            odo = values.get("odometer_km")
                            last_regen_odo = values.get("dpf_last_regen_odo_km")
                            hist = list(values.get("dpf_history") or [])
                            if prev_regen and not curr_regen and isinstance(odo, (int, float)) and odo > 0:
                                try:
                                    from datetime import timedelta as _td
                                    kst_d = (datetime.fromisoformat(observed_at.replace("Z", "+00:00")) + _td(hours=9)).strftime("%Y-%m-%d")
                                except Exception:
                                    kst_d = observed_at[:10]
                                if isinstance(last_regen_odo, (int, float)) and 30 <= (odo - last_regen_odo) <= 2000:
                                    hist.insert(0, {"date": kst_d, "odo_km": round(odo), "interval_km": round(odo - last_regen_odo)})
                                    hist = hist[:12]
                                elif last_regen_odo is None:
                                    hist.insert(0, {"date": kst_d, "odo_km": round(odo), "interval_km": None})
                                    hist = hist[:12]
                                values["dpf_last_regen_odo_km"] = round(odo)
                                values["dpf_history"] = hist
                            if isinstance(odo, (int, float)) and isinstance(values.get("dpf_last_regen_odo_km"), (int, float)):
                                since_km = max(0.0, round(odo - values["dpf_last_regen_odo_km"], 1))
                                ivs = [h["interval_km"] for h in (values.get("dpf_history") or []) if isinstance(h, dict) and isinstance(h.get("interval_km"), (int, float)) and h["interval_km"] > 0]
                                avg_km = round(sum(ivs) / len(ivs)) if ivs else 550
                                values["dpf_since_regen_km"] = since_km
                                values["dpf_avg_interval_km"] = avg_km
                                values["dpf_remaining_km"] = max(0.0, round(avg_km - since_km, 1))
                        except Exception:
                            pass
                    encoded_vals = json.dumps(values, ensure_ascii=False)
                    conn.execute(
                        "INSERT INTO latest_state(device_id, observed_at, received_epoch, payload_json) VALUES (?,?,?,?) "
                        "ON CONFLICT(device_id) DO UPDATE SET observed_at=excluded.observed_at, received_epoch=excluded.received_epoch, payload_json=excluded.payload_json",
                        (device_id, observed_at, now_epoch, encoded_vals),
                    )
                    conn.execute(
                        "INSERT INTO telemetry_log(device_id, observed_at, received_epoch, payload_json) VALUES (?,?,?,?)",
                        (device_id, observed_at, now_epoch, encoded_vals),
                    )
                    conn.commit()
                finally:
                    conn.close()
            publish_live_state(device_id)
            self._send_json(200, {"ok": True, "received_epoch": now_epoch})
            return

        if parsed.path == "/api/sp/trip":
            try:
                payload = json.loads(body.decode("utf-8"))
            except Exception:
                self._send_json(400, {"error": "invalid_json"})
                return
            device_id = str(payload.get("device_id") or "arteon-online-test")
            trip = payload.get("data") if isinstance(payload.get("data"), dict) else payload
            trip_id = str(trip.get("id") or "")
            if not trip_id:
                self._send_json(400, {"error": "missing_trip_id"})
                return
            trip = sanitize_trip_route(trip)
            now_epoch = time.time()
            with DB_LOCK:
                conn = sqlite3.connect(DB_PATH, timeout=15)
                try:
                    conn.execute(
                        "INSERT INTO trips(trip_id, device_id, started_at, ended_at, distance_m, duration_s, payload_json, updated_epoch) "
                        "VALUES (?,?,?,?,?,?,?,?) "
                        "ON CONFLICT(trip_id) DO UPDATE SET ended_at=excluded.ended_at, distance_m=excluded.distance_m, "
                        "duration_s=excluded.duration_s, payload_json=excluded.payload_json, updated_epoch=excluded.updated_epoch",
                        (
                            trip_id,
                            device_id,
                            trip.get("started_at"),
                            trip.get("ended_at"),
                            float(trip.get("distance_m") or 0),
                            float(trip.get("duration_s") or 0),
                            json.dumps(trip, ensure_ascii=False),
                            now_epoch,
                        ),
                    )
                    conn.commit()
                finally:
                    conn.close()
            publish_live_files(device_id)
            self._send_json(200, {"ok": True, "trip_id": trip_id})
            return

        if parsed.path == "/api/sp/segment":
            qs = urllib.parse.parse_qs(parsed.query)
            route = qs.get("route", [""])[0].strip()
            seg = qs.get("seg", [""])[0].strip()
            fname = qs.get("file", ["qlog.zst"])[0].strip()
            if not re.fullmatch(r"[A-Za-z0-9_.-]{1,100}", route) or route in (".", ".."):
                self._send_json(400, {"error": "invalid_route"})
                return
            if not re.fullmatch(r"[0-9]{1,8}", seg):
                self._send_json(400, {"error": "invalid_seg"})
                return
            if fname not in ("qlog.zst", "qcamera.ts", "qcamera.mp4", "fcamera_hd.mp4", "hud.json", "pt.json", "ext.json"):
                self._send_json(400, {"error": "unsupported_file"})
                return
            dest = SEG_DIR / route / seg
            dest.mkdir(parents=True, exist_ok=True)
            if fname in ("hud.json", "pt.json", "ext.json"):
                save_bytes = raw_body if raw_body[:2] == b"\x1f\x8b" else gzip.compress(body, compresslevel=6)
                save_name = fname + ".gz"
            else:
                save_bytes = body
                save_name = fname
            tmp = dest / (save_name + ".tmp")
            tmp.write_bytes(save_bytes)
            tmp.replace(dest / save_name)
            if fname in ("qcamera.mp4", "fcamera_hd.mp4", "hud.json", "pt.json", "ext.json"):
                route_short = route[:8]
                ext = ".mp4" if fname == "qcamera.mp4" else ("_hd.mp4" if fname == "fcamera_hd.mp4" else f".{fname}.gz")
                w_dst = MEDIA_WWW_DIR / f"{route_short}_{seg}{ext}"
                w_tmp = MEDIA_WWW_DIR / f"{route_short}_{seg}{ext}.tmp"
                w_tmp.write_bytes(save_bytes)
                w_tmp.replace(w_dst)
                if fname == "qcamera.mp4":
                    idx_path = LIVE_WWW_DIR / "media-index.json"
                    with MEDIA_IDX_LOCK:
                        try:
                            idx = json.loads(idx_path.read_text(encoding="utf-8")) if idx_path.exists() else {}
                        except Exception:
                            idx = {}
                        entry = idx.setdefault(route_short, {"time": qs.get("time", ["00:00:00"])[0], "parts": [], "starts": {}})
                        seg_num = int(seg) if seg.isdigit() else 0
                        if seg_num not in entry["parts"]:
                            entry["parts"].append(seg_num)
                            entry["parts"].sort()
                        if qs.get("start"):
                            entry["starts"][str(seg_num)] = qs["start"][0]
                        atomic_write_json(idx_path, idx)
            self._send_json(200, {"ok": True, "saved": str(dest / save_name), "bytes": len(save_bytes)})
            return

        self._send_json(404, {"error": "not_found"})


def prune_retention_and_archive(now: float) -> None:
    """Prune HA SSD >14d media, NAS >180d videos/hud/qlog (keep pt.json.gz forever), and write monthly gz DB archive."""
    for f in MEDIA_WWW_DIR.glob("*"):
        try:
            if f.is_file() and (now - f.stat().st_mtime) > SSD_MEDIA_RETENTION_S:
                f.unlink(missing_ok=True)
        except Exception:
            pass
    for root_dir in SEG_DIR.glob("*/*"):
        if not root_dir.is_dir():
            continue
        for f in root_dir.glob("*"):
            try:
                if not f.is_file():
                    continue
                if f.name.startswith(("pt.json", "ext.json")):
                    continue  # Keep 5Hz powertrain stats permanently
                if (now - f.stat().st_mtime) > NAS_MEDIA_RETENTION_S:
                    f.unlink(missing_ok=True)
            except Exception:
                pass
    if NAS_ACTIVE_DIR:
        ym = datetime.now(timezone.utc).strftime("%Y-%m")
        arch_dir = NAS_ACTIVE_DIR / "archive"
        arch_dir.mkdir(parents=True, exist_ok=True)
        arch_gz = arch_dir / f"sunnypilot_arteon_{ym}.sqlite3.gz"
        if not arch_gz.exists() and (NAS_ACTIVE_DIR / "sunnypilot_arteon.sqlite3").exists():
            try:
                raw_db = (NAS_ACTIVE_DIR / "sunnypilot_arteon.sqlite3").read_bytes()
                arch_tmp = arch_dir / f"sunnypilot_arteon_{ym}.sqlite3.gz.tmp"
                arch_tmp.write_bytes(gzip.compress(raw_db, compresslevel=6))
                arch_tmp.replace(arch_gz)
            except Exception:
                pass


def background_freshness_loop():
    """Refresh live/state.json every 15s, prune telemetry_log >7d, back up DB to Synology NAS every 5m, and run daily retention."""
    last_nas_backup = 0.0
    last_retention = 0.0
    while True:
        time.sleep(15)
        try:
            publish_live_state("arteon-online-test")
        except Exception:
            pass
        now = time.time()
        if now - last_nas_backup >= NAS_BACKUP_INTERVAL_S:
            last_nas_backup = now
            try:
                cutoff = now - 7 * 86400
                with DB_LOCK:
                    conn = sqlite3.connect(DB_PATH, timeout=15)
                    try:
                        conn.execute("DELETE FROM telemetry_log WHERE received_epoch < ?", (cutoff,))
                        conn.commit()
                    finally:
                        conn.close()
                backup_db_to_nas()
            except Exception:
                pass
        if now - last_retention >= 86400:
            last_retention = now
            try:
                prune_retention_and_archive(now)
            except Exception:
                pass


def main():
    init_db()
    publish_live_files("arteon-online-test", immediate_trips=True)
    t = threading.Thread(target=background_freshness_loop, daemon=True)
    t.start()
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    bind_host = os.getenv("SP_RECEIVER_HOST", "127.0.0.1")
    with socketserver.ThreadingTCPServer((bind_host, PORT), ReceiverHandler) as httpd:
        print(f"sunnypilot_receiver listening on {bind_host}:{PORT} | data={DATA_DIR}", flush=True)
        httpd.serve_forever()


if __name__ == "__main__":
    main()
