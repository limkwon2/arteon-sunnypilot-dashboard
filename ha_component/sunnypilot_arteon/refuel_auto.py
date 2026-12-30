"""Automatic refueling detection, S23 Ultra notification hook, Opinet lookup & vehicle journal recorder."""
from __future__ import annotations

import asyncio
import hashlib
import json
import sqlite3
import logging
import math
import re
import time
import urllib.parse
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import aiohttp
import voluptuous as vol

from homeassistant.core import Event, HomeAssistant, ServiceCall
from homeassistant.helpers.event import async_track_state_change_event

_LOGGER = logging.getLogger(__name__)

KST = timezone(timedelta(hours=9))
PHONE_NOTIFY_ENTITY = "sensor.s23_ultra_last_notification"
CARROT_JOURNAL_ENTRY_ID = "journal-d5ec9e6c-15ca-4521-a153-97504a955997"

BRAND_KEYWORDS: dict[str, tuple[str, ...]] = {
    "SKE": ("sk", "에스케이", "sk에너지", "직영", "엔크린"),
    "GSC": ("gs", "지에스", "칼텍스", "gs칼텍스"),
    "HDO": ("현대", "오일뱅크", "hd현대", "oilbank"),
    "SOL": ("s-oil", "soil", "에쓰오일", "에쓰-오일", "에스오일"),
    "RTE": ("알뜰", "자영알뜰"),
    "RTX": ("알뜰", "ex", "고속도로"),
    "NHO": ("농협", "nh"),
}

CARD_PATTERNS = (
    "삼성카드", "신한카드", "현대카드", "국민카드", "kb국민", "kb카드",
    "우리카드", "하나카드", "롯데카드", "농협카드", "nh카드", "bc카드",
    "씨티카드", "카카오뱅크", "카카오페이", "네이버페이", "삼성페이", "토스",
)


def wgs84_to_katec(lat_deg: float, lon_deg: float) -> tuple[float, float]:
    """Convert WGS84 (lat, lon) to Korean KATEC (Bessel 1841 TM128) coordinates."""
    a_w, f_w = 6378137.0, 1.0 / 298.257223563
    e2_w = 2 * f_w - f_w * f_w
    phi, lam = math.radians(lat_deg), math.radians(lon_deg)
    nu = a_w / math.sqrt(1 - e2_w * math.sin(phi) ** 2)
    X = nu * math.cos(phi) * math.cos(lam)
    Y = nu * math.cos(phi) * math.sin(lam)
    Z = nu * (1 - e2_w) * math.sin(phi)

    X2, Y2, Z2 = X + 146.43, Y - 507.89, Z - 681.46
    a_b, f_b = 6377397.155, 1.0 / 299.1528128
    e2_b = 2 * f_b - f_b * f_b
    p = math.hypot(X2, Y2)
    lam_b = math.atan2(Y2, X2)
    phi_b = math.atan2(Z2, p * (1 - e2_b))
    for _ in range(5):
        nu_b = a_b / math.sqrt(1 - e2_b * math.sin(phi_b) ** 2)
        phi_b = math.atan2(Z2 + e2_b * nu_b * math.sin(phi_b), p)

    lat0, lon0 = math.radians(38.0), math.radians(128.0)
    k0, fe, fn = 0.9999, 400000.0, 600000.0
    ep2 = e2_b / (1 - e2_b)

    def _m(ph: float) -> float:
        return a_b * (
            (1 - e2_b / 4 - 3 * e2_b ** 2 / 64 - 5 * e2_b ** 3 / 256) * ph
            - (3 * e2_b / 8 + 3 * e2_b ** 2 / 32 + 45 * e2_b ** 3 / 1024) * math.sin(2 * ph)
            + (15 * e2_b ** 2 / 256 + 45 * e2_b ** 3 / 1024) * math.sin(4 * ph)
            - (35 * e2_b ** 3 / 3072) * math.sin(6 * ph)
        )

    M0, Mp = _m(lat0), _m(phi_b)
    nu_b = a_b / math.sqrt(1 - e2_b * math.sin(phi_b) ** 2)
    T = math.tan(phi_b) ** 2
    C = ep2 * math.cos(phi_b) ** 2
    A = (lam_b - lon0) * math.cos(phi_b)
    x = fe + k0 * nu_b * (
        A
        + (1 - T + C) * A ** 3 / 6
        + (5 - 18 * T + T ** 2 + 72 * C - 58 * ep2) * A ** 5 / 120
    )
    y = fn + k0 * (
        Mp - M0 + nu_b * math.tan(phi_b) * (
            A ** 2 / 2
            + (5 - T + 9 * C + 4 * C ** 2) * A ** 4 / 24
            + (61 - 58 * T + T ** 2 + 600 * C - 330 * ep2) * A ** 6 / 720
        )
    )
    return round(x, 2), round(y, 2)


def katec_to_wgs84(x: float, y: float) -> tuple[float, float]:
    """Convert Korean KATEC coordinates back to WGS84 (lat, lon)."""
    a_b, f_b = 6377397.155, 1.0 / 299.1528128
    e2_b = 2 * f_b - f_b * f_b
    ep2 = e2_b / (1 - e2_b)
    lat0, lon0 = math.radians(38.0), math.radians(128.0)
    k0, fe, fn = 0.9999, 400000.0, 600000.0

    def _m(ph: float) -> float:
        return a_b * (
            (1 - e2_b / 4 - 3 * e2_b ** 2 / 64 - 5 * e2_b ** 3 / 256) * ph
            - (3 * e2_b / 8 + 3 * e2_b ** 2 / 32 + 45 * e2_b ** 3 / 1024) * math.sin(2 * ph)
            + (15 * e2_b ** 2 / 256 + 45 * e2_b ** 3 / 1024) * math.sin(4 * ph)
            - (35 * e2_b ** 3 / 3072) * math.sin(6 * ph)
        )

    M = _m(lat0) + (y - fn) / k0
    e1 = (1 - math.sqrt(1 - e2_b)) / (1 + math.sqrt(1 - e2_b))
    mu = M / (a_b * (1 - e2_b / 4 - 3 * e2_b ** 2 / 64 - 5 * e2_b ** 3 / 256))
    phi1 = (
        mu
        + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * math.sin(2 * mu)
        + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * math.sin(4 * mu)
        + (151 * e1 ** 3 / 96) * math.sin(6 * mu)
        + (1097 * e1 ** 4 / 512) * math.sin(8 * mu)
    )
    C1 = ep2 * math.cos(phi1) ** 2
    T1 = math.tan(phi1) ** 2
    N1 = a_b / math.sqrt(1 - e2_b * math.sin(phi1) ** 2)
    R1 = a_b * (1 - e2_b) / (1 - e2_b * math.sin(phi1) ** 2) ** 1.5
    D = (x - fe) / (N1 * k0)
    phi_b = phi1 - (N1 * math.tan(phi1) / R1) * (
        D ** 2 / 2
        - (5 + 3 * T1 + 10 * C1 - 4 * C1 ** 2 - 9 * ep2) * D ** 4 / 24
        + (61 + 90 * T1 + 298 * C1 + 45 * T1 ** 2 - 252 * ep2 - 3 * C1 ** 2) * D ** 6 / 720
    )
    lam_b = lon0 + (
        D
        - (1 + 2 * T1 + C1) * D ** 3 / 6
        + (5 - 2 * C1 + 28 * T1 - 3 * C1 ** 2 + 8 * ep2 + 24 * T1 ** 2) * D ** 5 / 120
    ) / math.cos(phi1)

    nu_b = a_b / math.sqrt(1 - e2_b * math.sin(phi_b) ** 2)
    X = nu_b * math.cos(phi_b) * math.cos(lam_b) - 146.43
    Y = nu_b * math.cos(phi_b) * math.sin(lam_b) + 507.89
    Z = nu_b * (1 - e2_b) * math.sin(phi_b) + 681.46

    a_w, f_w = 6378137.0, 1.0 / 298.257223563
    e2_w = 2 * f_w - f_w * f_w
    p = math.hypot(X, Y)
    lam_w = math.atan2(Y, X)
    phi_w = math.atan2(Z, p * (1 - e2_w))
    for _ in range(5):
        nu_w = a_w / math.sqrt(1 - e2_w * math.sin(phi_w) ** 2)
        phi_w = math.atan2(Z + e2_w * nu_w * math.sin(phi_w), p)
    return round(math.degrees(phi_w), 6), round(math.degrees(lam_w), 6)


def parse_payment_notification(raw_text: str) -> dict[str, Any] | None:
    """Parse Korean card/pay notification text into structured payment dict."""
    txt = " ".join(str(raw_text or "")[:500].split()).strip()
    if len(txt) < 6:
        return None
    if re.fullmatch(r"[a-z]+(\.[a-z0-9_]+)+", txt):
        return None
    if "취소" in txt:
        return None

    m_amt = re.search(r"(?:₩\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{4,7})|([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{4,7})\s*원)", txt)
    if not m_amt:
        return None
    try:
        amt_str = m_amt.group(1) or m_amt.group(2)
        amount = int(amt_str.replace(",", ""))
    except ValueError:
        return None
    low = txt.lower()
    has_pay_kw = any(k in low for k in ("승인", "결제", "일시불", "할부", "카드", "페이", "체크"))
    has_wash_kw = any(k in low for k in ("세차", "워시", "wash", "셀프세차", "손세차", "컴인워시", "스팀세차"))
    has_fuel_kw = any(k in low for k in ("주유", "셀프", "sk", "gs", "s-oil", "에쓰오일", "오일뱅크", "현대오일", "알뜰")) and not has_wash_kw
    min_amt = 1000 if has_wash_kw else 5000
    if not (min_amt <= amount <= 500000):
        return None
    if not (has_pay_kw or has_fuel_kw or has_wash_kw):
        return None

    card_name = ""
    for cp in CARD_PATTERNS:
        if cp in low:
            card_name = cp
            break

    merchant = ""
    m_time = re.search(r"\b(\d{2}:\d{2})\s+(.+)$", txt)
    if m_time:
        merchant = m_time.group(2).strip()
    elif m_amt.end() < len(txt):
        merchant = txt[m_amt.end():].strip(" []()-")

    return {
        "amount_krw": amount,
        "card_name": card_name,
        "merchant": merchant[:120],
        "has_fuel_kw": has_fuel_kw,
        "has_wash_kw": has_wash_kw,
        "raw_text": txt[:300],
        "hash": hashlib.sha256(txt.encode("utf-8")).hexdigest()[:16],
    }


class AutoRefuelManager:
    """Coordinates notification hook, fuel-level jump detection, Opinet lookup & journal save."""

    def __init__(self, hass: HomeAssistant, data_dir: Path, live_dir: Path) -> None:
        self.hass = hass
        self.data_dir = data_dir
        self.live_dir = live_dir
        self.db_path = data_dir / "sunnypilot_arteon.sqlite3"
        self.opinet_key_path = data_dir / "opinet_key"
        self.payments_path = data_dir / "recent_payments.json"
        self.state_path = data_dir / "refuel_state.json"
        self.recorded_path = data_dir / "recorded_refuels.json"
        self.quota_path = data_dir / "opinet_quota.json"
        self.lock = asyncio.Lock()
        self.recent_payments: list[dict[str, Any]] = []
        self.pending_refuel: dict[str, Any] | None = None
        self.baseline_fuel_pct: float | None = None
        self.baseline_ts: float = 0.0
        self.last_state_mtime: float = 0.0
        self.last_stationary_ts: float = 0.0
        self.last_stationary_lat: float | None = None
        self.last_stationary_lon: float | None = None
        self.recorded_keys: dict[str, str] = {}

    def _load_persisted_sync(self) -> None:
        try:
            if self.payments_path.exists():
                self.recent_payments = json.loads(self.payments_path.read_text(encoding="utf-8"))[-20:]
        except Exception:
            self.recent_payments = []
        try:
            if self.state_path.exists():
                st = json.loads(self.state_path.read_text(encoding="utf-8"))
                self.baseline_fuel_pct = st.get("baseline_fuel_pct")
                self.baseline_ts = float(st.get("baseline_ts") or 0.0)
                self.pending_refuel = st.get("pending_refuel")
        except Exception:
            pass
        try:
            if self.recorded_path.exists():
                self.recorded_keys = json.loads(self.recorded_path.read_text(encoding="utf-8"))
        except Exception:
            self.recorded_keys = {}

    def _save_persisted_sync(self) -> None:
        try:
            self.payments_path.write_text(json.dumps(self.recent_payments[-20:], ensure_ascii=False), encoding="utf-8")
            self.state_path.write_text(
                json.dumps(
                    {
                        "baseline_fuel_pct": self.baseline_fuel_pct,
                        "baseline_ts": self.baseline_ts,
                        "pending_refuel": self.pending_refuel,
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )
            if len(self.recorded_keys) > 200:
                items = list(self.recorded_keys.items())[-200:]
                self.recorded_keys = dict(items)
            self.recorded_path.write_text(json.dumps(self.recorded_keys, ensure_ascii=False), encoding="utf-8")
        except Exception as exc:
            _LOGGER.warning("Failed to persist refuel state: %s", exc)

    def _check_and_inc_opinet_quota_sync(self) -> bool:
        today = datetime.now(KST).strftime("%Y-%m-%d")
        data = {"date": today, "count": 0}
        try:
            if self.quota_path.exists():
                cur = json.loads(self.quota_path.read_text(encoding="utf-8"))
                if cur.get("date") == today:
                    data = cur
        except Exception:
            pass
        if int(data.get("count", 0)) >= 200:
            return False
        data["count"] = int(data.get("count", 0)) + 1
        self.quota_path.write_text(json.dumps(data), encoding="utf-8")
        return True

    def _read_vehicle_snapshot_sync(self) -> dict[str, Any]:
        vals: dict[str, Any] = {}
        recv_epoch: float = 0.0
        if self.db_path.exists():
            try:
                conn = sqlite3.connect(f"file:{self.db_path}?mode=ro", uri=True, timeout=5.0)
                try:
                    cur = conn.cursor()
                    cur.execute("SELECT received_epoch, payload_json FROM latest_state ORDER BY received_epoch DESC LIMIT 1")
                    row = cur.fetchone()
                    if row:
                        recv_epoch = float(row[0] or 0.0)
                        vals = json.loads(row[1]) if row[1] else {}
                finally:
                    conn.close()
            except Exception:
                pass
        if not vals:
            try:
                st_file = self.live_dir / "state.json"
                if st_file.exists():
                    vals = json.loads(st_file.read_text(encoding="utf-8")).get("values") or {}
                    recv_epoch = st_file.stat().st_mtime
            except Exception:
                pass
        lat = vals.get("latitude")
        lon = vals.get("longitude")
        if (lat is None or lon is None) and self.db_path.exists():
            try:
                conn = sqlite3.connect(f"file:{self.db_path}?mode=ro", uri=True, timeout=5.0)
                try:
                    cur = conn.cursor()
                    cur.execute("SELECT payload_json FROM trips ORDER BY updated_epoch DESC LIMIT 5")
                    for (pj,) in cur.fetchall():
                        t = json.loads(pj) if pj else {}
                        rt = t.get("route") or []
                        if rt:
                            lat = rt[-1].get("latitude")
                            lon = rt[-1].get("longitude")
                            if lat is not None and lon is not None:
                                break
                finally:
                    conn.close()
            except Exception:
                pass
        return {
            "received_epoch": recv_epoch,
            "fuel_pct": vals.get("fuel_level_pct"),
            "odometer_km": vals.get("odometer_km"),
            "speed_kph": vals.get("speed_kph"),
            "driving": vals.get("driving"),
            "lat": float(lat) if isinstance(lat, (int, float)) else None,
            "lon": float(lon) if isinstance(lon, (int, float)) else None,
        }

    async def lookup_nearest_station(self, lat: float, lon: float, hint_text: str = "") -> dict[str, Any] | None:
        if not self.opinet_key_path.exists():
            _LOGGER.warning("Opinet API key file not found at %s", self.opinet_key_path)
            return None
        key = await self.hass.async_add_executor_job(lambda: self.opinet_key_path.read_text(encoding="utf-8").strip())
        if not key:
            return None
        ok = await self.hass.async_add_executor_job(self._check_and_inc_opinet_quota_sync)
        if not ok:
            _LOGGER.warning("Opinet daily safety quota (200) reached")
            return None

        kx, ky = wgs84_to_katec(lat, lon)
        param_name = "code" if key.startswith("F") else "certkey"
        qs = urllib.parse.urlencode({
            param_name: key,
            "x": kx,
            "y": ky,
            "radius": 2500,
            "sort": 2,
            "prodcd": "D047",
            "out": "json",
        })
        url = f"https://www.opinet.co.kr/api/aroundAll.do?{qs}"
        try:
            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=10)) as sess:
                async with sess.get(url) as resp:
                    if resp.status != 200:
                        return None
                    data = await resp.json(content_type=None)
        except Exception as exc:
            _LOGGER.warning("Opinet request failed (%s)", type(exc).__name__)
            return None

        oils = (data.get("RESULT") or {}).get("OIL") or []
        if not isinstance(oils, list) or not oils:
            return None

        hint_low = hint_text.lower()
        candidates = []
        for o in oils:
            try:
                dist = float(o.get("DISTANCE") or 9999)
                price = float(o.get("PRICE") or 0)
            except (TypeError, ValueError):
                continue
            if dist > 1500 or price <= 0:
                continue
            name = str(o.get("OS_NM") or "").strip()
            brand = str(o.get("POLL_DIV_CD") or "").strip()
            score = dist
            if hint_low:
                if name and name.lower().replace("주유소", "") in hint_low:
                    score -= 300
                elif any(kw in hint_low for kw in BRAND_KEYWORDS.get(brand, ())):
                    score -= 150
            candidates.append((score, dist, price, o))

        if not candidates:
            return None
        candidates.sort(key=lambda item: item[0])
        _, dist, price, chosen = candidates[0]
        if dist > 1000 and not hint_low:
            return None

        slat, slon = lat, lon
        try:
            gx, gy = float(chosen["GIS_X_COOR"]), float(chosen["GIS_Y_COOR"])
            slat, slon = katec_to_wgs84(gx, gy)
        except Exception:
            pass

        return {
            "station_id": str(chosen.get("UNI_ID") or "")[:100],
            "name": str(chosen.get("OS_NM") or "주유소")[:200],
            "brand": str(chosen.get("POLL_DIV_CD") or ""),
            "address": str(chosen.get("NEW_ADR") or chosen.get("VAN_ADR") or "")[:300],
            "unit_price_krw": price,
            "distance_m": round(dist, 1),
            "latitude": slat,
            "longitude": slon,
            "observed_at": datetime.now(timezone.utc).isoformat(),
        }

    async def _try_finalize_match(self, trigger_source: str, dry_run: bool = False) -> dict[str, Any] | None:
        """Attempt to match active pending_refuel with recent payment notifications, or save partial after timeout."""
        now_ts = time.time()
        if not self.pending_refuel:
            return None

        det_ts = float(self.pending_refuel.get("detected_at") or now_ts)
        candidates = [
            p for p in self.recent_payments
            if abs(det_ts - float(p.get("ts", 0))) <= 1200
            and p.get("hash") not in self.recorded_keys
            and (dry_run or bool(p.get("has_fuel_kw")))
        ]
        if not candidates:
            if dry_run or (now_ts - det_ts) < 600:
                return None
            # No card payment notification arrived within 10 minutes (e.g. cash / other person's card):
            # save partial refuel record (without actual_krw) and always notify.
            lat = self.pending_refuel.get("lat")
            lon = self.pending_refuel.get("lon")
            station = None
            if isinstance(lat, (int, float)) and isinstance(lon, (int, float)):
                station = await self.lookup_nearest_station(lat, lon, "")
            dt_kst = datetime.fromtimestamp(det_ts, tz=KST)
            date_str = dt_kst.strftime("%Y-%m-%d")
            time_str = dt_kst.strftime("%H:%M")
            odo = self.pending_refuel.get("odometer_km")
            fuel_before = self.pending_refuel.get("fuel_before")
            fuel_after = self.pending_refuel.get("fuel_after")
            unit_price = station["unit_price_krw"] if station else None
            liters = None
            dedup_key = f"partial:{date_str}:{round(float(odo or 0))}:{round(float(fuel_after or 0))}"
            if dedup_key in self.recorded_keys:
                self.pending_refuel = None
                await self.hass.async_add_executor_job(self._save_persisted_sync)
                return None
            memo_parts = [f"자동 주유 기록 (결제 알림 미수신 · 금액 입력 필요 · {trigger_source})"]
            if fuel_before is not None and fuel_after is not None:
                memo_parts.append(f"연료 {round(float(fuel_before))}%→{round(float(fuel_after))}%")
            if station:
                memo_parts.append(f"거리 {station['distance_m']}m")
            payload: dict[str, Any] = {
                "kind": "expense",
                "category": "refueling",
                "date": date_str,
                "time": time_str,
                "fuel_type": "diesel",
                "memo": " · ".join(memo_parts),
            }
            if isinstance(odo, (int, float)) and odo > 0:
                payload["odometer_km"] = round(float(odo))

            if station:
                payload["unit_price_krw"] = unit_price
                payload["unit_price_source"] = "opinet"
                payload["unit_price_observed_at"] = station["observed_at"]
                payload["location"] = {
                    "name": station["name"],
                    "address": station["address"],
                    "latitude": station["latitude"],
                    "longitude": station["longitude"],
                    "provider": "opinet",
                    "station_id": station["station_id"],
                    "station_type": "refueling",
                    "selection_source": "automatic",
                }
            saved = False
            jmgr = self.hass.data.get("carrot_ha_journal_manager")
            carrot_data = self.hass.data.get("carrot_ha") or {}
            arteon_rt = (jmgr.get(CARROT_JOURNAL_ENTRY_ID) if jmgr else None) or carrot_data.get(CARROT_JOURNAL_ENTRY_ID) or {}
            journal = arteon_rt.get("journal")
            if journal is not None:
                try:
                    from . import save_automatic_journal
                    await self.hass.async_add_executor_job(save_automatic_journal, journal, uuid.uuid4().hex, payload, "expense", f"arteon-refuel-partial-{int(det_ts)}")
                    saved = True
                    self.recorded_keys[dedup_key] = datetime.now(KST).isoformat()
                except Exception as exc:
                    _LOGGER.warning("Auto partial refuel journal save failed: %s", exc)
            self.pending_refuel = None
            await self.hass.async_add_executor_job(self._save_persisted_sync)
            if saved:
                st_name = station["name"] if station else "주유소 미확인"
                l_txt = f"약 {liters:.1f}L" if liters else "주유량 미상"
                odo_txt = f" · {round(float(odo)):,} km" if isinstance(odo, (int, float)) else ""
                await self.hass.services.async_call("notify", "mobile_app_s23_ultra", {
                    "title": "아테온 주유 자동 기록 (금액 입력 필요) ⛽",
                    "message": f"{st_name} · {l_txt} ({round(float(fuel_before or 0))}%→{round(float(fuel_after or 0))}%{odo_txt}) · 차계부에서 금액을 입력해 주세요",
                })
            return {"saved": saved, "partial": True, "payload": payload, "station": station}
        candidates.sort(key=lambda p: (1 if p.get("has_fuel_kw") else 0, float(p.get("ts", 0))), reverse=True)
        pay = candidates[0]

        lat = self.pending_refuel.get("lat")
        lon = self.pending_refuel.get("lon")
        station = None
        if isinstance(lat, (int, float)) and isinstance(lon, (int, float)):
            station = await self.lookup_nearest_station(lat, lon, pay.get("raw_text", ""))
        if not dry_run and not station and not pay.get("has_fuel_kw"):
            return None

        dt_kst = datetime.fromtimestamp(float(pay["ts"]), tz=KST)
        date_str = dt_kst.strftime("%Y-%m-%d")
        time_str = dt_kst.strftime("%H:%M")
        actual_krw = int(pay["amount_krw"])
        odo = self.pending_refuel.get("odometer_km")
        fuel_before = self.pending_refuel.get("fuel_before")
        fuel_after = self.pending_refuel.get("fuel_after")

        unit_price = station["unit_price_krw"] if station else None
        liters = round(actual_krw / unit_price, 2) if isinstance(unit_price, (int, float)) and unit_price > 0 else None

        dedup_key = f"{date_str}:{actual_krw}:{station['station_id'] if station else pay['hash']}"
        if not dry_run and (dedup_key in self.recorded_keys or pay["hash"] in self.recorded_keys):
            self.pending_refuel = None
            await self.hass.async_add_executor_job(self._save_persisted_sync)
            return None

        memo_parts = [f"자동 주유 기록 ({trigger_source})"]
        if pay.get("card_name"):
            memo_parts.append(pay["card_name"])
        if fuel_before is not None and fuel_after is not None:
            memo_parts.append(f"연료 {round(float(fuel_before))}%→{round(float(fuel_after))}%")
        if station:
            memo_parts.append(f"거리 {station['distance_m']}m")

        payload: dict[str, Any] = {
            "kind": "expense",
            "category": "refueling",
            "date": date_str,
            "time": time_str,
            "actual_krw": actual_krw,
            "fuel_type": "diesel",
            "memo": " · ".join(memo_parts),
        }
        if isinstance(odo, (int, float)) and odo > 0:
            payload["odometer_km"] = round(float(odo))
        if station:
            payload["unit_price_krw"] = unit_price
            payload["unit_price_source"] = "opinet"
            payload["unit_price_observed_at"] = station["observed_at"]
            if liters is not None:
                payload["fuel_liters"] = liters
                payload["fuel_quantity_source"] = "estimated"
            payload["location"] = {
                "name": station["name"],
                "address": station["address"],
                "latitude": station["latitude"],
                "longitude": station["longitude"],
                "provider": "opinet",
                "station_id": station["station_id"],
                "station_type": "refueling",
                "selection_source": "automatic",
            }

        saved = False
        if not dry_run:
            jmgr = self.hass.data.get("carrot_ha_journal_manager")
            carrot_data = self.hass.data.get("carrot_ha") or {}
            arteon_rt = (jmgr.get(CARROT_JOURNAL_ENTRY_ID) if jmgr else None) or carrot_data.get(CARROT_JOURNAL_ENTRY_ID) or {}
            journal = arteon_rt.get("journal")
            if journal is not None:
                try:
                    from . import save_automatic_journal
                    await self.hass.async_add_executor_job(save_automatic_journal, journal, uuid.uuid4().hex, payload, "expense", f"arteon-refuel-{pay['hash']}")
                    saved = True
                    self.recorded_keys[dedup_key] = datetime.now(KST).isoformat()
                    self.recorded_keys[pay["hash"]] = datetime.now(KST).isoformat()
                except Exception as exc:
                    _LOGGER.warning("Auto refuel journal save failed: %s", exc)

            self.pending_refuel = None
            await self.hass.async_add_executor_job(self._save_persisted_sync)

            if saved:
                st_name = station["name"] if station else (pay.get("merchant") or "주유소")
                price_txt = f"경유 {unit_price:,.0f}원/L · 약 {liters:.2f}L" if liters else "단가 미확인"
                odo_txt = f" · {round(float(odo)):,} km" if isinstance(odo, (int, float)) else ""
                await self.hass.services.async_call("notify", "mobile_app_s23_ultra", {
                    "title": "아테온 주유 자동 기록 완료 ⛽",
                    "message": f"{st_name} · {actual_krw:,}원 ({price_txt}{odo_txt})",
                })

        return {"saved": saved, "dry_run": dry_run, "payload": payload, "station": station, "payment": pay}

    async def _try_record_wash(self, pay: dict[str, Any], trigger_source: str, dry_run: bool = False) -> dict[str, Any] | None:
        if not pay.get("has_wash_kw") or pay.get("has_fuel_kw"):
            return None
        ts_val = float(pay.get("ts") or time.time())
        dt_kst = datetime.fromtimestamp(ts_val, tz=KST)
        date_str = dt_kst.strftime("%Y-%m-%d")
        time_str = dt_kst.strftime("%H:%M")
        actual_krw = int(pay["amount_krw"])
        dedup_key = f"wash:{date_str}:{actual_krw}:{pay['hash']}"
        if not dry_run and (dedup_key in self.recorded_keys or pay["hash"] in self.recorded_keys):
            return None

        snap = await self.hass.async_add_executor_job(self._read_vehicle_snapshot_sync)
        odo = snap.get("odometer_km")
        memo_parts = [f"자동 세차 기록 ({trigger_source})"]
        if pay.get("card_name"):
            memo_parts.append(pay["card_name"])
        if pay.get("merchant"):
            memo_parts.append(pay["merchant"])

        payload: dict[str, Any] = {
            "kind": "expense",
            "category": "washing",
            "date": date_str,
            "time": time_str,
            "actual_krw": actual_krw,
            "memo": " · ".join(memo_parts),
        }
        if isinstance(odo, (int, float)) and odo > 0:
            payload["odometer_km"] = round(float(odo))

        saved = False
        if not dry_run:
            jmgr = self.hass.data.get("carrot_ha_journal_manager")
            carrot_data = self.hass.data.get("carrot_ha") or {}
            arteon_rt = (jmgr.get(CARROT_JOURNAL_ENTRY_ID) if jmgr else None) or carrot_data.get(CARROT_JOURNAL_ENTRY_ID) or {}
            journal = arteon_rt.get("journal")
            if journal is not None:
                try:
                    from . import save_automatic_journal
                    await self.hass.async_add_executor_job(save_automatic_journal, journal, uuid.uuid4().hex, payload, "expense", f"arteon-wash-{pay['hash']}")
                    saved = True
                    self.recorded_keys[dedup_key] = datetime.now(KST).isoformat()
                    self.recorded_keys[pay["hash"]] = datetime.now(KST).isoformat()
                except Exception as exc:
                    _LOGGER.warning("Auto wash journal save failed: %s", exc)
            await self.hass.async_add_executor_job(self._save_persisted_sync)
            if saved:
                place = pay.get("merchant") or "세차장"
                odo_txt = f" · {round(float(odo)):,} km" if isinstance(odo, (int, float)) else ""
                await self.hass.services.async_call("notify", "mobile_app_s23_ultra", {
                    "title": "아테온 세차비 자동 기록 완료 🫧",
                    "message": f"{place} · {actual_krw:,}원{odo_txt}",
                })
        return {"saved": saved, "dry_run": dry_run, "kind": "washing", "payload": payload, "payment": pay}

    async def handle_notification_event(self, event: Event) -> None:
        new_state = event.data.get("new_state")
        if new_state is None:
            return
        attrs = new_state.attributes or {}
        title = str(attrs.get("android.title.big") or attrs.get("android.title") or "").strip()
        if title in ("unknown", "unavailable", "null"):
            title = ""
        candidates = [
            str(attrs.get("android.bigText") or ""),
            str(attrs.get("android.text") or ""),
            str(new_state.state or ""),
        ]
        body_text = ""
        for c in candidates:
            c_clean = c.strip()
            if not c_clean or c_clean in ("unknown", "unavailable", "null"):
                continue
            if re.fullmatch(r"[a-z]+(\.[a-z0-9_]+)+", c_clean):
                continue
            if len(c_clean) > len(body_text):
                body_text = c_clean
        chosen_text = f"{title} {body_text}".strip() if (title and title not in body_text) else (body_text or title)
        if not chosen_text:
            return

        parsed = parse_payment_notification(chosen_text) or (parse_payment_notification(body_text) if body_text else None)
        if not parsed:
            return

        async with self.lock:
            now_ts = time.time()
            if any(p.get("hash") == parsed["hash"] and (now_ts - float(p.get("ts", 0))) < 60 for p in self.recent_payments):
                return
            parsed["ts"] = now_ts
            self.recent_payments.append(parsed)
            self.recent_payments = self.recent_payments[-20:]
            await self.hass.async_add_executor_job(self._save_persisted_sync)
            _LOGGER.info("Captured payment notification hook: %s KRW (%s)", parsed["amount_krw"], parsed.get("merchant") or "unknown")
            if parsed.get("has_wash_kw") and not parsed.get("has_fuel_kw"):
                await self._try_record_wash(parsed, "notification_hook")
            elif self.pending_refuel:
                await self._try_finalize_match("notification_hook")

    async def poll_fuel_state(self) -> None:
        if self.pending_refuel and (time.time() - float(self.pending_refuel.get("detected_at") or 0.0)) >= 600:
            async with self.lock:
                await self._try_finalize_match("timeout_partial")
        snap = await self.hass.async_add_executor_job(self._read_vehicle_snapshot_sync)
        recv_epoch = float(snap.get("received_epoch") or 0.0)
        if recv_epoch <= 0.0 or recv_epoch == self.last_state_mtime:
            return
        self.last_state_mtime = recv_epoch

        fuel = snap.get("fuel_pct")
        # Ignore 0% or invalid CAN readings (uninitialized Kombi_03 at boot causes false 0% -> X% jumps)
        if not isinstance(fuel, (int, float)) or not (1.0 <= float(fuel) <= 100.0):
            return
        fuel_f = float(fuel)
        spd = snap.get("speed_kph")
        is_moving = bool(snap.get("driving")) or (isinstance(spd, (int, float)) and float(spd) >= 5.0)

        async with self.lock:
            now_ts = time.time()
            if not is_moving:
                self.last_stationary_ts = now_ts
                if snap.get("lat") is not None and snap.get("lon") is not None:
                    self.last_stationary_lat = snap.get("lat")
                    self.last_stationary_lon = snap.get("lon")
            if self.baseline_fuel_pct is None or float(self.baseline_fuel_pct) < 1.0:
                self.baseline_fuel_pct = fuel_f
                self.baseline_ts = now_ts
                await self.hass.async_add_executor_job(self._save_persisted_sync)
                return

            delta = fuel_f - float(self.baseline_fuel_pct)
            recently_stationary = (now_ts - self.last_stationary_ts) <= 180.0
            if delta >= 8.0 and (not is_moving or recently_stationary or delta >= 15.0):
                _LOGGER.info("Refuel jump detected: %.1f%% -> %.1f%%", self.baseline_fuel_pct, fuel_f)
                self.pending_refuel = {
                    "detected_at": now_ts,
                    "fuel_before": self.baseline_fuel_pct,
                    "fuel_after": fuel_f,
                    "odometer_km": snap.get("odometer_km"),
                    "lat": self.last_stationary_lat if (self.last_stationary_lat is not None and recently_stationary) else snap.get("lat"),
                    "lon": self.last_stationary_lon if (self.last_stationary_lon is not None and recently_stationary) else snap.get("lon"),
                }
                self.baseline_fuel_pct = fuel_f
                self.baseline_ts = now_ts
                await self.hass.async_add_executor_job(self._save_persisted_sync)
                await self._try_finalize_match("fuel_jump")
            elif delta < 0 or (now_ts - self.baseline_ts > 1800 and abs(delta) >= 0.5):
                self.baseline_fuel_pct = fuel_f
                self.baseline_ts = now_ts
                await self.hass.async_add_executor_job(self._save_persisted_sync)

    async def test_pipeline(self, notification_text: str | None = None, lat: float | None = None, lon: float | None = None, dry_run: bool = True) -> dict[str, Any]:
        snap = await self.hass.async_add_executor_job(self._read_vehicle_snapshot_sync)
        use_lat = lat if lat is not None else snap.get("lat")
        use_lon = lon if lon is not None else snap.get("lon")
        text = notification_text or "[삼성카드] 승인 150,000원 일시불 12/21 22:20 SK에너지 직영셀프주유소"
        parsed = parse_payment_notification(text)
        if not parsed:
            return {"ok": False, "error": "Failed to parse notification text"}
        parsed["ts"] = time.time()
        if parsed.get("has_wash_kw") and not parsed.get("has_fuel_kw"):
            async with self.lock:
                res = await self._try_record_wash(parsed, "test_pipeline", dry_run=dry_run)
                return {"ok": True, "result": res}

        async with self.lock:
            old_pending = self.pending_refuel
            old_payments = list(self.recent_payments)
            try:
                self.pending_refuel = {
                    "detected_at": time.time(),
                    "fuel_before": 25.0,
                    "fuel_after": 92.0,
                    "odometer_km": snap.get("odometer_km"),
                    "lat": use_lat,
                    "lon": use_lon,
                }
                self.recent_payments.append(parsed)
                res = await self._try_finalize_match("test_pipeline", dry_run=dry_run)
                return {"ok": True, "result": res}
            finally:
                if dry_run:
                    self.pending_refuel = old_pending
                    self.recent_payments = old_payments


async def setup_auto_refuel(hass: HomeAssistant, data_dir: Path, live_dir: Path) -> AutoRefuelManager:
    mgr = AutoRefuelManager(hass, data_dir, live_dir)
    await hass.async_add_executor_job(mgr._load_persisted_sync)
    async_track_state_change_event(hass, [PHONE_NOTIFY_ENTITY], mgr.handle_notification_event)

    async def _fuel_watcher() -> None:
        while True:
            await asyncio.sleep(10)
            try:
                await mgr.poll_fuel_state()
            except Exception as exc:
                _LOGGER.debug("poll_fuel_state error: %s", exc)

    hass.async_create_background_task(_fuel_watcher(), "sunnypilot_arteon_fuel_watcher")

    async def _handle_test(call: ServiceCall) -> None:
        dry_run = bool(call.data.get("dry_run", True))
        if not dry_run and call.context.user_id:
            user = await hass.auth.async_get_user(call.context.user_id)
            if user is None or not user.is_admin:
                raise PermissionError("Administrator access required for non-dry-run test_auto_refuel")
        res = await mgr.test_pipeline(
            notification_text=call.data.get("notification_text"),
            lat=call.data.get("lat"),
            lon=call.data.get("lon"),
            dry_run=dry_run,
        )
        _LOGGER.info("sunnypilot_arteon.test_auto_refuel result: %s", json.dumps(res, ensure_ascii=False))

    hass.services.async_register(
        "sunnypilot_arteon",
        "test_auto_refuel",
        _handle_test,
        schema=vol.Schema({
            vol.Optional("notification_text"): str,
            vol.Optional("lat"): vol.Coerce(float),
            vol.Optional("lon"): vol.Coerce(float),
            vol.Optional("dry_run", default=True): bool,
        }),
    )
    _LOGGER.info("SunnyPilot Arteon auto-refuel hook initialized on %s", PHONE_NOTIFY_ENTITY)
    return mgr
