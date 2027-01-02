"""Isolated Reverse-WSS Remote Terminal Relay & Secure Upload Proxy for SunnyPilot Arteon."""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import aiohttp
from aiohttp import web
import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.components.http import HomeAssistantView
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError

DOMAIN = "sunnypilot_arteon"
_LOGGER = logging.getLogger(__name__)
DATA_DIR = Path("/config/sunnypilot_arteon_data")
TOKEN_PATH = DATA_DIR / "terminal_token"
INGEST_TOKEN_PATH = DATA_DIR / "ingest_token"
PIN_PATH = DATA_DIR / "terminal_pin.json"
AUDIT_LOG_PATH = DATA_DIR / "terminal_audit.log"
LIVE_DIR = DATA_DIR / "live"
MEDIA_DIR = DATA_DIR / "media"
ARCHIVE_DIR = DATA_DIR / "archive"
STATE_JSON_PATH = LIVE_DIR / "state.json"

IDLE_TIMEOUT_S = 300
MAX_PIN_FAILS = 5
LOCKOUT_S = 300
MAX_UPLOAD_BYTES = 32 * 1024 * 1024
STATE_STALE_ONLINE_S = 600
SAFE_MEDIA_NAME_RE = re.compile(r"^[A-Za-z0-9_.-]+$")
KST = timezone(timedelta(hours=9))


def _load_or_create_secret(path: Path) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        tok = path.read_text(encoding="utf-8").strip()
        if len(tok) >= 32:
            return tok
    tok = secrets.token_hex(32)
    path.write_text(tok, encoding="utf-8")
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return tok


def _load_or_create_token() -> str:
    return _load_or_create_secret(TOKEN_PATH)


def _hash_pin(pin: str, salt_hex: str | None = None) -> dict[str, str]:
    salt = bytes.fromhex(salt_hex) if salt_hex else os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", pin.encode("utf-8"), salt, 120000)
    return {"salt": salt.hex(), "hash": dk.hex()}


def _load_pin_record() -> dict[str, str] | None:
    if not PIN_PATH.exists():
        return None
    try:
        rec = json.loads(PIN_PATH.read_text(encoding="utf-8"))
        if isinstance(rec, dict) and rec.get("salt") and rec.get("hash"):
            return rec
    except Exception:
        pass
    return None


def _save_pin(new_pin: str) -> None:
    rec = _hash_pin(new_pin)
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    PIN_PATH.write_text(json.dumps(rec), encoding="utf-8")
    try:
        os.chmod(PIN_PATH, 0o600)
    except OSError:
        pass


def _verify_pin(pin: str) -> bool:
    rec = _load_pin_record()
    if rec is None:
        return False
    calc = _hash_pin(pin, rec["salt"])
    return hmac.compare_digest(calc["hash"], rec["hash"])


def _append_audit(event: str, detail: str = "") -> None:
    try:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        ts = datetime.now(timezone.utc).isoformat()
        with AUDIT_LOG_PATH.open("a", encoding="utf-8") as f:
            f.write(f"{ts} | {event} | {detail}\n")
        os.chmod(AUDIT_LOG_PATH, 0o600)
    except Exception as exc:
        _LOGGER.warning("Failed to write terminal audit log (%s): %s", event, type(exc).__name__)


def _read_parked_status_sync() -> tuple[bool, str]:
    """Fail-closed parking check: only explicitly non-driving states are allowed."""
    try:
        if STATE_JSON_PATH.is_symlink() or not STATE_JSON_PATH.exists():
            return False, "차량 상태 파일이 없어 안전상 원격 터미널을 차단합니다."
        data = json.loads(STATE_JSON_PATH.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return False, "차량 상태 형식이 올바르지 않아 원격 터미널을 차단합니다."
        vals = data.get("values")
        if not isinstance(vals, dict):
            return False, "차량 세부 상태를 확인할 수 없어 원격 터미널을 차단합니다."
        if vals.get("driving") is True or vals.get("onroad") is True:
            return False, "주행 중에는 원격 터미널을 열 수 없습니다."
        if data.get("online") is True:
            obs = data.get("observed_at")
            if not obs:
                return False, "차량 관측 시각이 없어 원격 터미널을 차단합니다."
            obs_dt = datetime.fromisoformat(str(obs).replace("Z", "+00:00"))
            age_s = (datetime.now(timezone.utc) - obs_dt).total_seconds()
            if age_s > STATE_STALE_ONLINE_S:
                return False, "차량 상태가 오래되어 원격 터미널을 차단합니다."
        if vals.get("driving") is False and vals.get("onroad") is False:
            return True, ""
        if data.get("online") is False and vals.get("driving") is not True and vals.get("onroad") is not True:
            return True, ""
        return False, "명시적 주차 상태가 확인되지 않아 원격 터미널을 차단합니다."
    except Exception:
        return False, "차량 상태 판독에 실패하여 원격 터미널을 차단합니다."


def _safe_child_path(root: Path, filename: str) -> Path | None:
    if not filename or filename in (".", "..") or "/" in filename or "\\" in filename:
        return None
    if not SAFE_MEDIA_NAME_RE.fullmatch(filename):
        return None
    candidate = root / filename
    try:
        if candidate.is_symlink():
            return None
        resolved_root = root.resolve(strict=False)
        resolved_cand = candidate.resolve(strict=False)
        if not resolved_cand.is_relative_to(resolved_root):
            return None
    except OSError:
        return None
    return candidate


class RateLimiter:
    def __init__(self, max_fails: int = 5, block_s: int = 300) -> None:
        self.max_fails = max_fails
        self.block_s = block_s
        self.fails: dict[str, list[float]] = {}
        self.blocked_until: dict[str, float] = {}

    def is_blocked(self, key: str) -> bool:
        until = self.blocked_until.get(key, 0.0)
        if until > time.monotonic():
            return True
        self.blocked_until.pop(key, None)
        return False

    def record_fail(self, key: str) -> int:
        now = time.monotonic()
        arr = [t for t in self.fails.get(key, []) if now - t < self.block_s]
        arr.append(now)
        self.fails[key] = arr
        if len(arr) >= self.max_fails:
            self.blocked_until[key] = now + self.block_s
        return len(arr)

    def clear(self, key: str) -> None:
        self.fails.pop(key, None)
        self.blocked_until.pop(key, None)


class TerminalRelay:
    """In-memory bridge between comma4 reverse-WSS client and HA admin UI."""

    def __init__(self, hass: HomeAssistant, token: str, ingest_token: str) -> None:
        self.hass = hass
        self.token = token
        self.ingest_token = ingest_token
        self.cookie_secret = secrets.token_bytes(32)
        self.device_ws: web.WebSocketResponse | None = None
        self.controller_key: int | None = None
        self.controller_user: str = ""
        self.subscribers: dict[tuple[int, int], tuple[int, Any]] = {}
        self.device_meta: dict[str, Any] = {}
        self.session_open = False
        self.last_activity = 0.0
        self.pin_limiter = RateLimiter(MAX_PIN_FAILS, LOCKOUT_S)
        self.http_limiter = RateLimiter(MAX_PIN_FAILS, LOCKOUT_S)
        self.lock = asyncio.Lock()
        self.parked = False
        self.parked_reason = "차량 상태 확인 중"
        self.http_session: aiohttp.ClientSession | None = None

    def get_http_session(self) -> aiohttp.ClientSession:
        if self.http_session is None or self.http_session.closed:
            self.http_session = aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=60))
        return self.http_session

    async def close_http_session(self) -> None:
        if self.http_session is not None and not self.http_session.closed:
            await self.http_session.close()
        self.http_session = None

    async def refresh_parked(self) -> tuple[bool, str]:
        parked, reason = await self.hass.async_add_executor_job(_read_parked_status_sync)
        self.parked = parked
        self.parked_reason = reason
        return parked, reason

    def snapshot(self) -> dict[str, Any]:
        return {
            "type": "state",
            "device_connected": self.device_ws is not None and not self.device_ws.closed,
            "session_open": self.session_open,
            "parked": self.parked,
            "controller_active": self.controller_key is not None,
            "meta": self.device_meta,
        }

    def broadcast(self, payload: dict[str, Any]) -> None:
        for _, (_, cb) in list(self.subscribers.items()):
            try:
                cb(payload)
            except Exception:
                pass

    def subscribe(self, key: tuple[int, int], cb: Any, controller_key: int):
        self.subscribers[key] = (controller_key, cb)

        async def _unsub() -> None:
            self.subscribers.pop(key, None)
            if self.controller_key == controller_key:
                await self.release(controller_key)

        return _unsub

    async def attach_device(self, ws: web.WebSocketResponse, meta: dict[str, Any]) -> None:
        await self.refresh_parked()
        async with self.lock:
            old = self.device_ws
            self.device_ws = ws
            self.device_meta = meta
            self.session_open = False
        if old is not None and not old.closed:
            await old.close()
        self.broadcast(self.snapshot())

    async def detach_device(self, ws: web.WebSocketResponse) -> None:
        async with self.lock:
            if self.device_ws is not ws:
                return
            self.device_ws = None
            self.session_open = False
            self.controller_key = None
        self.broadcast(self.snapshot())

    def _notify_phone(self, title: str, message: str) -> None:
        async def _send():
            try:
                await self.hass.services.async_call("notify", "mobile_app_s23_ultra", {"title": title, "message": message})
            except Exception:
                pass
        self.hass.async_create_task(_send())

    async def acquire(self, controller_key: int, user_name: str, pin: str, cols: int = 100, rows: int = 28) -> dict[str, Any]:
        # Check optional HA master toggle switch if configured
        sw = self.hass.states.get("input_boolean.arteon_remote_terminal_enable")
        if sw is not None and sw.state != "on":
            raise RuntimeError("HA 원격 터미널 허용 스위치가 OFF 상태입니다.")

        if self.pin_limiter.is_blocked(user_name):
            raise RuntimeError("2차 PIN 오류 횟수 초과로 5분간 잠금되었습니다.")

        pin_ok = await self.hass.async_add_executor_job(_verify_pin, str(pin or "").strip())
        if not pin_ok:
            cnt = self.pin_limiter.record_fail(user_name)
            await self.hass.async_add_executor_job(_append_audit, "PIN_FAIL", f"user={user_name} count={cnt}")
            if cnt >= MAX_PIN_FAILS:
                self._notify_phone("콤마4 원격 터미널 보안 경고", f"{user_name} 계정의 2차 PIN {MAX_PIN_FAILS}회 연속 실패로 5분 잠금되었습니다.")
                raise RuntimeError("2차 PIN 5회 오류로 5분간 잠금되었습니다.")
            raise RuntimeError(f"2차 PIN이 올바르지 않습니다. ({cnt}/{MAX_PIN_FAILS})")

        self.pin_limiter.clear(user_name)
        parked, reason = await self.refresh_parked()
        if not parked:
            raise RuntimeError(reason)
        async with self.lock:
            if self.device_ws is None or self.device_ws.closed:
                raise RuntimeError("콤마4 원격 터미널 데몬이 연결되어 있지 않습니다.")
            if self.controller_key is not None and self.controller_key != controller_key:
                raise RuntimeError("다른 관리자 세션이 이미 터미널을 사용 중입니다.")
            self.controller_key = controller_key
            self.controller_user = user_name
            self.session_open = True
            self.last_activity = time.monotonic()
            await self.device_ws.send_json({"type": "open", "cols": cols, "rows": rows})

        await self.hass.async_add_executor_job(_append_audit, "CONNECT", f"user={user_name}")
        self._notify_phone("콤마4 원격 터미널 접속", f"{user_name} 계정으로 원격 터미널이 열렸습니다. (5분 무입력 시 자동 종료)")
        self.broadcast(self.snapshot())
        return self.snapshot()

    async def send_input(self, controller_key: int, message: dict[str, Any]) -> dict[str, Any]:
        parked, reason = await self.refresh_parked()
        if not parked:
            await self.release(controller_key, reason="driving_or_unverified")
            raise RuntimeError(reason or "주행이 감지되어 원격 터미널을 종료했습니다.")
        async with self.lock:
            if self.controller_key != controller_key:
                raise RuntimeError("터미널 제어 권한이 없습니다.")
            if self.device_ws is None or self.device_ws.closed:
                raise RuntimeError("콤마4 연결이 끊어졌습니다.")
            self.last_activity = time.monotonic()
            await self.device_ws.send_json(message)
        return {"ok": True}

    async def release(self, controller_key: int, reason: str = "manual") -> None:
        async with self.lock:
            if self.controller_key != controller_key:
                return
            user_name = self.controller_user
            self.controller_key = None
            self.session_open = False
            ws = self.device_ws
        if ws is not None and not ws.closed:
            try:
                await ws.send_json({"type": "close"})
            except Exception:
                pass
        await self.hass.async_add_executor_job(_append_audit, "RELEASE", f"user={user_name} reason={reason}")
        self.broadcast(self.snapshot())

    async def check_idle_timeout(self) -> None:
        ctrl = None
        async with self.lock:
            if self.session_open and self.controller_key is not None:
                ctrl = self.controller_key
        if ctrl is None:
            return
        parked, reason = await self.refresh_parked()
        if not parked:
            self.broadcast({"type": "error", "message": reason or "주행 또는 상태 만료로 원격 터미널을 종료했습니다."})
            await self.release(ctrl, reason="driving_or_unverified")
            return
        idle = False
        async with self.lock:
            if self.session_open and self.controller_key == ctrl and (time.monotonic() - self.last_activity) > IDLE_TIMEOUT_S:
                idle = True
        if idle:
            self.broadcast({"type": "error", "message": "5분간 입력이 없어 보안상 원격 터미널이 자동 종료되었습니다."})
            await self.release(ctrl, reason="idle_timeout")


class SunnyPilotTerminalDeviceView(HomeAssistantView):
    """Reverse-WSS endpoint that comma4 connects to outbound."""

    url = "/api/sunnypilot_arteon/terminal/device"
    name = "api:sunnypilot_arteon:terminal_device"
    requires_auth = False

    def __init__(self, relay: TerminalRelay) -> None:
        self.relay = relay

    async def get(self, request: web.Request) -> web.StreamResponse:
        ip = request.remote or "unknown"
        if self.relay.http_limiter.is_blocked(ip):
            return web.Response(status=429, text="Too Many Requests")

        auth = request.headers.get("Authorization", "")
        token = auth.removeprefix("Bearer ").strip() if auth.startswith("Bearer ") else ""
        if not token or not secrets.compare_digest(token, self.relay.token):
            self.relay.http_limiter.record_fail(ip)
            await self.relay.hass.async_add_executor_job(_append_audit, "DEVICE_AUTH_FAIL", f"ip={ip}")
            return web.Response(status=401, text="Unauthorized")

        self.relay.http_limiter.clear(ip)
        ws = web.WebSocketResponse(heartbeat=25)
        await ws.prepare(request)
        await self.relay.attach_device(ws, {"remote": ip})
        try:
            async for msg in ws:
                if msg.type == aiohttp.WSMsgType.TEXT:
                    try:
                        data = json.loads(msg.data)
                    except Exception:
                        continue
                    mtype = data.get("type")
                    if mtype == "status":
                        self.relay.device_meta.update(data.get("meta") or {})
                        self.relay.broadcast(self.relay.snapshot())
                    elif mtype in ("stdout", "exit", "error"):
                        if mtype == "exit":
                            self.relay.session_open = False
                        self.relay.broadcast(data)
                elif msg.type in (aiohttp.WSMsgType.ERROR, aiohttp.WSMsgType.CLOSE):
                    break
        finally:
            await self.relay.detach_device(ws)
        return ws


def _require_admin(connection, msg) -> bool:
    if connection.user is None or not connection.user.is_admin:
        connection.send_error(msg["id"], "unauthorized", "Administrator access required")
        return False
    return True


@websocket_api.websocket_command({vol.Required("type"): "sunnypilot_arteon/terminal/subscribe"})
@websocket_api.async_response
async def ws_subscribe(hass: HomeAssistant, connection, msg):
    if not _require_admin(connection, msg):
        return
    relay: TerminalRelay = hass.data[DOMAIN]["relay"]
    ctrl = id(connection)
    unsub = relay.subscribe((ctrl, msg["id"]), lambda p: connection.send_event(msg["id"], p), ctrl)
    connection.subscriptions[msg["id"]] = lambda: hass.async_create_task(unsub())
    connection.send_result(msg["id"], relay.snapshot())


@websocket_api.websocket_command({
    vol.Required("type"): "sunnypilot_arteon/terminal/acquire",
    vol.Required("pin"): str,
    vol.Optional("cols", default=100): int,
    vol.Optional("rows", default=28): int,
})
@websocket_api.async_response
async def ws_acquire(hass: HomeAssistant, connection, msg):
    if not _require_admin(connection, msg):
        return
    relay: TerminalRelay = hass.data[DOMAIN]["relay"]
    user_name = getattr(connection.user, "name", None) or getattr(connection.user, "id", "admin")
    try:
        res = await relay.acquire(id(connection), str(user_name), msg["pin"], msg["cols"], msg["rows"])
        connection.send_result(msg["id"], res)
    except RuntimeError as exc:
        connection.send_error(msg["id"], "unavailable", str(exc))


@websocket_api.websocket_command({
    vol.Required("type"): "sunnypilot_arteon/terminal/input",
    vol.Required("message"): dict,
})
@websocket_api.async_response
async def ws_input(hass: HomeAssistant, connection, msg):
    if not _require_admin(connection, msg):
        return
    relay: TerminalRelay = hass.data[DOMAIN]["relay"]
    try:
        res = await relay.send_input(id(connection), msg["message"])
        connection.send_result(msg["id"], res)
    except RuntimeError as exc:
        connection.send_error(msg["id"], "rejected", str(exc))


@websocket_api.websocket_command({vol.Required("type"): "sunnypilot_arteon/terminal/release"})
@websocket_api.async_response
async def ws_release(hass: HomeAssistant, connection, msg):
    if not _require_admin(connection, msg):
        return
    relay: TerminalRelay = hass.data[DOMAIN]["relay"]
    await relay.release(id(connection))
    connection.send_result(msg["id"], {"ok": True})


class SunnyPilotUploadProxyView(HomeAssistantView):
    """Authenticated HTTPS proxy forwarding trip/segment uploads to local port 8100."""

    url = "/api/sunnypilot_arteon/upload"
    name = "api:sunnypilot_arteon:upload"
    requires_auth = False

    def __init__(self, relay: TerminalRelay) -> None:
        self.relay = relay

    @staticmethod
    def _read_receiver_token() -> str:
        for p in (
            Path("/share/CarrotJournalBackup/sunnypilot_arteon/upload_token.txt"),
            Path("/config/sunnypilot_arteon_data/upload_token.txt"),
        ):
            if p.exists():
                return p.read_text(encoding="utf-8").strip()
        return ""

    async def post(self, request: web.Request) -> web.Response:
        ip = request.remote or "unknown"
        if self.relay.http_limiter.is_blocked(ip):
            return web.Response(status=429, text="Too Many Requests")

        auth = request.headers.get("Authorization", "")
        token = auth.removeprefix("Bearer ").strip() if auth.startswith("Bearer ") else ""
        token_ok = bool(token) and (
            secrets.compare_digest(token, self.relay.ingest_token)
            or secrets.compare_digest(token, self.relay.token)
        )
        if not token_ok:
            self.relay.http_limiter.record_fail(ip)
            return web.Response(status=401, text="Unauthorized")

        self.relay.http_limiter.clear(ip)
        target = request.query.get("target", "segment")
        if target not in ("trip", "segment", "telemetry"):
            return web.Response(status=400, text="Invalid target")

        if request.content_length is not None and request.content_length > MAX_UPLOAD_BYTES:
            return web.Response(status=413, text="Payload Too Large")

        qs_items = [(k, v) for k, v in request.query.items() if k != "target"]
        query_str = aiohttp.helpers.urlencode(qs_items) if hasattr(aiohttp.helpers, "urlencode") else ""
        if not query_str and qs_items:
            from urllib.parse import urlencode
            query_str = urlencode(qs_items)
        dest_url = f"http://127.0.0.1:8100/api/sp/{target}" + (f"?{query_str}" if query_str else "")
        body = await request.read()
        if len(body) > MAX_UPLOAD_BYTES:
            return web.Response(status=413, text="Payload Too Large")
        recv_token = await asyncio.to_thread(self._read_receiver_token)

        sess = self.relay.get_http_session()
        async with sess.post(
            dest_url,
            data=body,
            headers={
                "Authorization": f"Bearer {recv_token}",
                "Content-Type": request.headers.get("Content-Type", "application/octet-stream"),
            },
        ) as resp:
            resp_body = await resp.read()
            return web.Response(status=resp.status, body=resp_body, content_type="application/json")


def _make_cookie(secret: bytes, ttl_s: int = 43200) -> str:
    exp = str(int(time.time()) + ttl_s)
    sig = hmac.new(secret, exp.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{exp}.{sig}"


def _verify_cookie(secret: bytes, val: str | None) -> bool:
    if not val or "." not in val:
        return False
    exp_s, sig = val.split(".", 1)
    try:
        if int(exp_s) < int(time.time()):
            return False
    except ValueError:
        return False
    expected = hmac.new(secret, exp_s.encode("ascii"), hashlib.sha256).hexdigest()
    return hmac.compare_digest(sig, expected)


class SunnyPilotSessionView(HomeAssistantView):
    """Issues a short-lived HttpOnly cookie for authenticated HA users."""

    url = "/api/sunnypilot_arteon/session"
    name = "api:sunnypilot_arteon:session"
    requires_auth = True

    def __init__(self, relay: TerminalRelay) -> None:
        self.relay = relay

    async def post(self, request: web.Request) -> web.Response:
        cookie_val = _make_cookie(self.relay.cookie_secret)
        resp = web.json_response({"ok": True})
        resp.set_cookie(
            "sp_arteon_sess",
            cookie_val,
            max_age=43200,
            path="/api/sunnypilot_arteon/",
            httponly=True,
            samesite="Strict",
            secure=request.scheme == "https",
        )
        return resp


class SunnyPilotLiveView(HomeAssistantView):
    """Protected live state & trips JSON endpoint (requires valid HA session cookie)."""

    url = "/api/sunnypilot_arteon/live/{filename}"
    name = "api:sunnypilot_arteon:live"
    requires_auth = False

    def __init__(self, relay: TerminalRelay) -> None:
        self.relay = relay

    @staticmethod
    def _filter_trips_sync(fpath: Path, day: str) -> bytes:
        raw = json.loads(fpath.read_text(encoding="utf-8"))
        if not isinstance(raw, list):
            return b"[]"
        if day == "dates":
            dates: set[str] = set()
            for item in raw:
                d = item.get("data") if isinstance(item, dict) else item
                st = str((d or {}).get("started_at") or "")
                if st:
                    try:
                        dt = datetime.fromisoformat(st.replace("Z", "+00:00")).astimezone(KST)
                        dates.add(dt.strftime("%Y-%m-%d"))
                    except ValueError:
                        pass
            return json.dumps(sorted(dates, reverse=True), ensure_ascii=False).encode("utf-8")
        out = []
        for item in raw:
            d = item.get("data") if isinstance(item, dict) else item
            st = str((d or {}).get("started_at") or "")
            if not st:
                continue
            try:
                dt = datetime.fromisoformat(st.replace("Z", "+00:00")).astimezone(KST)
                if dt.strftime("%Y-%m-%d") == day:
                    out.append(item)
            except ValueError:
                pass
        return json.dumps(out, ensure_ascii=False).encode("utf-8")

    async def get(self, request: web.Request, filename: str) -> web.Response:
        if not _verify_cookie(self.relay.cookie_secret, request.cookies.get("sp_arteon_sess")):
            return web.Response(status=401, text="Unauthorized")
        if filename == "day_insights.json":
            from .assist_stats import compute_day_insights_sync
            qday = request.query.get("day", "").strip() or datetime.now(KST).strftime("%Y-%m-%d")
            res = await asyncio.to_thread(compute_day_insights_sync, LIVE_DIR / "trips.json", MEDIA_DIR, qday)
            return web.json_response(res, headers={"Cache-Control": "private, max-age=30"})
        if filename == "assist_summary.json":
            from .assist_stats import compute_assist_summary_sync
            res = await asyncio.to_thread(compute_assist_summary_sync, LIVE_DIR / "trips.json", MEDIA_DIR, DATA_DIR / "assist_seg_cache.json")
            return web.json_response(res, headers={"Cache-Control": "private, max-age=60"})
        if filename not in ("state.json", "trips.json"):
            return web.Response(status=404, text="Not Found")
        fpath = _safe_child_path(LIVE_DIR, filename)
        if fpath is None:
            return web.Response(status=404, text="Not Found")
        exists = await asyncio.to_thread(fpath.exists)
        if not exists:
            return web.Response(status=404, text="Not Found")
        day = request.query.get("day", "").strip()
        if filename == "trips.json" and day:
            body = await asyncio.to_thread(self._filter_trips_sync, fpath, day)
        else:
            body = await asyncio.to_thread(fpath.read_bytes)
        return web.Response(
            body=body,
            content_type="application/json",
            headers={"Cache-Control": "private, no-cache"},
        )


class SunnyPilotMediaView(HomeAssistantView):
    """Protected media endpoint with HTTP Range streaming & transparent .gz support."""

    url = "/api/sunnypilot_arteon/media/{filename}"
    name = "api:sunnypilot_arteon:media"
    requires_auth = False

    def __init__(self, relay: TerminalRelay) -> None:
        self.relay = relay

    async def get(self, request: web.Request, filename: str) -> web.StreamResponse:
        if not _verify_cookie(self.relay.cookie_secret, request.cookies.get("sp_arteon_sess")):
            return web.Response(status=401, text="Unauthorized")
        if not (filename.endswith(".mp4") or filename.endswith(".hud.json") or filename.endswith(".pt.json") or filename.endswith(".ext.json")):
            return web.Response(status=404, text="Not Found")

        fpath = _safe_child_path(MEDIA_DIR, filename)
        if fpath is None:
            return web.Response(status=404, text="Not Found")

        if filename.endswith(".json"):
            gz_path = _safe_child_path(MEDIA_DIR, f"{filename}.gz")
            if not await asyncio.to_thread(fpath.exists) and gz_path is not None and await asyncio.to_thread(gz_path.exists):
                body = await asyncio.to_thread(gz_path.read_bytes)
                return web.Response(
                    body=body,
                    content_type="application/json",
                    headers={"Content-Encoding": "gzip", "Cache-Control": "private, max-age=300"},
                )
            if not await asyncio.to_thread(fpath.exists):
                return web.Response(status=404, text="Not Found")
            body = await asyncio.to_thread(fpath.read_bytes)
            hdrs = {"Cache-Control": "private, max-age=300"}
            if body[:2] == b"\x1f\x8b":
                hdrs["Content-Encoding"] = "gzip"
            return web.Response(body=body, content_type="application/json", headers=hdrs)

        return await _stream_mp4(request, fpath)


async def _stream_mp4(request: web.Request, fpath: Path) -> web.StreamResponse:
    if not await asyncio.to_thread(fpath.exists):
        return web.Response(status=404, text="Not Found")

    size = (await asyncio.to_thread(fpath.stat)).st_size
    rng = request.headers.get("Range")
    start = 0
    end = size - 1
    status = 200
    headers: dict[str, str] = {"Accept-Ranges": "bytes", "Cache-Control": "private, max-age=300"}
    if rng:
        if not rng.startswith("bytes=") or "," in rng:
            return web.Response(status=416, headers={"Content-Range": f"bytes */{size}"})
        parts = rng[6:].split("-", 1)
        if len(parts) != 2:
            return web.Response(status=416, headers={"Content-Range": f"bytes */{size}"})
        try:
            if parts[0] == "":
                suffix_len = int(parts[1])
                if suffix_len <= 0:
                    return web.Response(status=416, headers={"Content-Range": f"bytes */{size}"})
                start = max(0, size - suffix_len)
                end = size - 1
            else:
                start = int(parts[0])
                end = int(parts[1]) if parts[1] else size - 1
        except ValueError:
            return web.Response(status=416, headers={"Content-Range": f"bytes */{size}"})
        end = min(end, size - 1)
        if start < 0 or start > end or start >= size:
            return web.Response(status=416, headers={"Content-Range": f"bytes */{size}"})
        status = 206
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"

    length = max(0, end - start + 1)
    headers["Content-Length"] = str(length)
    resp = web.StreamResponse(status=status, headers=headers)
    resp.content_type = "video/mp4"
    await resp.prepare(request)

    def _read_chunk(fobj, n: int) -> bytes:
        return fobj.read(n)

    fobj = await asyncio.to_thread(fpath.open, "rb")
    try:
        if start > 0:
            await asyncio.to_thread(fobj.seek, start)
        remaining = length
        while remaining > 0:
            chunk = await asyncio.to_thread(_read_chunk, fobj, min(65536, remaining))
            if not chunk:
                break
            await resp.write(chunk)
            remaining -= len(chunk)
    finally:
        await asyncio.to_thread(fobj.close)
    await resp.write_eof()
    return resp


class SunnyPilotArchiveView(HomeAssistantView):
    """Protected archive endpoint for Dev/Offline replay assets (index, hud, media)."""

    url = "/api/sunnypilot_arteon/archive/{bucket}/{filename}"
    name = "api:sunnypilot_arteon:archive"
    requires_auth = False

    def __init__(self, relay: TerminalRelay) -> None:
        self.relay = relay

    async def get(self, request: web.Request, bucket: str, filename: str) -> web.StreamResponse:
        if not _verify_cookie(self.relay.cookie_secret, request.cookies.get("sp_arteon_sess")):
            return web.Response(status=401, text="Unauthorized")
        if bucket not in ("index", "hud", "media"):
            return web.Response(status=404, text="Not Found")
        if bucket == "index" and filename not in ("today-trips.json", "today-events.json", "index.json"):
            return web.Response(status=404, text="Not Found")
        if bucket == "hud" and not filename.endswith(".json"):
            return web.Response(status=404, text="Not Found")
        if bucket == "media" and not filename.endswith(".mp4"):
            return web.Response(status=404, text="Not Found")

        fpath = _safe_child_path(ARCHIVE_DIR / bucket, filename)
        if fpath is None:
            return web.Response(status=404, text="Not Found")
        if bucket == "media":
            return await _stream_mp4(request, fpath)

        if not await asyncio.to_thread(fpath.exists):
            return web.Response(status=404, text="Not Found")
        body = await asyncio.to_thread(fpath.read_bytes)
        hdrs = {"Cache-Control": "private, max-age=300"}
        if body[:2] == b"\x1f\x8b":
            hdrs["Content-Encoding"] = "gzip"
        return web.Response(body=body, content_type="application/json", headers=hdrs)


CARROT_JOURNAL_DB = Path("/config/carrot_ha/vehicle_journal/journal-d5ec9e6c-15ca-4521-a153-97504a955997.sqlite3")
CONSUMABLES_CFG_PATH = DATA_DIR / "consumables_config.json"

DEFAULT_CONSUMABLES: list[dict[str, Any]] = [
    {"id": "engine_oil", "name": "엔진오일 교환", "keywords": ["엔진오일"], "interval_km": 10000, "interval_months": 12, "enabled": True},
    {"id": "fuel_filter", "name": "연료필터", "keywords": ["연료필터"], "interval_km": 30000, "interval_months": 24, "enabled": True},
    {"id": "dsg_oil", "name": "DSG 미션오일", "keywords": ["미션 오일", "미션오일"], "interval_km": 60000, "interval_months": 48, "enabled": True},
    {"id": "cabin_filter", "name": "에어컨 필터 (항균)", "keywords": ["에어컨필터", "에어컨 필터", "항균필터"], "interval_km": 15000, "interval_months": 12, "enabled": True},
    {"id": "tires", "name": "타이어", "keywords": ["타이어"], "interval_km": 50000, "interval_months": 36, "enabled": True},
    {"id": "wiper", "name": "와이퍼 블레이드", "keywords": ["와이퍼"], "interval_km": 20000, "interval_months": 12, "enabled": True},
    {"id": "brake_pad_front", "name": "브레이크 패드 (앞)", "keywords": ["브레이크 패드", "브레이크패드"], "interval_km": 40000, "interval_months": 36, "enabled": True},
    {"id": "brake_fluid", "name": "브레이크 오일", "keywords": ["브레이크 오일", "브레이크오일"], "interval_km": 40000, "interval_months": 24, "enabled": True},
    {"id": "drive_belt", "name": "구동벨트 · 워터펌프", "keywords": ["구동벨트", "겉벨트"], "interval_km": 80000, "interval_months": 60, "enabled": True},
    {"id": "adblue", "name": "요소수", "keywords": ["요소수"], "interval_km": 12000, "interval_months": 12, "enabled": False},
]


def _load_consumables_sync() -> dict[str, Any]:
    import sqlite3

    cfg: dict[str, Any] = {}
    if CONSUMABLES_CFG_PATH.exists():
        try:
            raw_cfg = json.loads(CONSUMABLES_CFG_PATH.read_text(encoding="utf-8"))
            if isinstance(raw_cfg, dict):
                cfg = raw_cfg
        except Exception:
            cfg = {}

    current_odo: float | None = None
    state_file = LIVE_DIR / "state.json"
    if state_file.exists():
        try:
            st = json.loads(state_file.read_text(encoding="utf-8"))
            odo_val = (st.get("values") or {}).get("odometer_km")
            if odo_val is not None:
                current_odo = round(float(odo_val), 1)
        except Exception:
            pass

    records: list[dict[str, Any]] = []
    if CARROT_JOURNAL_DB.exists():
        try:
            con = sqlite3.connect(f"file:{CARROT_JOURNAL_DB}?mode=ro", uri=True, timeout=3.0)
            try:
                rows = con.execute(
                    """
                    SELECT e.accounting_date, e.category, e.subcategory, e.actual_krw, e.memo, m.odometer_km, r.extra_json
                    FROM expenses e
                    JOIN records r ON r.vehicle_id=e.vehicle_id AND r.id=e.record_id
                    LEFT JOIN mobility m ON m.vehicle_id=e.vehicle_id AND m.record_id=e.record_id
                    WHERE r.status='active' AND e.category IN ('maintenance','tuning')
                    ORDER BY e.accounting_date DESC
                    """
                ).fetchall()
                for r in rows:
                    ext = json.loads(r[6]) if r[6] else {}
                    inp = ext.get("input") or {}
                    loc = (inp.get("location") or ext.get("location") or {}).get("name")
                    odo = inp.get("odometer_km") if inp.get("odometer_km") is not None else r[5]
                    odo_num = float(odo) if odo is not None else None
                    if odo_num is not None and (current_odo is None or odo_num > current_odo):
                        current_odo = odo_num
                    tags = inp.get("consumable_tags") or ext.get("consumable_tags") or []
                    records.append({
                        "date": r[0],
                        "category": r[1],
                        "subcategory": r[2] or "",
                        "krw": r[3],
                        "memo": r[4] or "",
                        "odo_km": odo_num,
                        "location": loc or "",
                        "tags": [str(t) for t in tags if t] if isinstance(tags, list) else [],
                    })
            finally:
                con.close()
        except Exception:
            pass

    now_kst = datetime.now(KST).date()
    items_out: list[dict[str, Any]] = []
    user_items = cfg.get("items") if isinstance(cfg.get("items"), dict) else {}

    for base in DEFAULT_CONSUMABLES:
        cid = base["id"]
        u = user_items.get(cid) if isinstance(user_items.get(cid), dict) else {}
        matched = None
        kws = [k.lower() for k in base["keywords"]]
        for rec in records:
            if rec["tags"]:
                if cid in rec["tags"]:
                    matched = rec
                    break
                continue
            hay = f"{rec['subcategory']} {rec['memo']}".lower()
            if any(k in hay for k in kws):
                matched = rec
                break

        interval_km = u.get("interval_km", base["interval_km"])
        interval_months = u.get("interval_months", base["interval_months"])
        enabled = bool(u.get("enabled", base["enabled"]))
        last_date = matched["date"] if matched else None
        journal_odo = matched["odo_km"] if matched else None
        custom_odo = u.get("baseline_odo_km")
        last_odo = float(custom_odo) if custom_odo is not None else journal_odo

        elapsed_months: int | None = None
        if last_date:
            try:
                d0 = datetime.strptime(last_date[:10], "%Y-%m-%d").date()
                elapsed_months = max(0, (now_kst.year - d0.year) * 12 + (now_kst.month - d0.month) - (1 if now_kst.day < d0.day else 0))
            except Exception:
                pass

        used_km: float | None = None
        if last_odo is not None and current_odo is not None:
            used_km = max(0.0, round(current_odo - last_odo, 1))

        items_out.append({
            "id": cid,
            "name": base["name"],
            "enabled": enabled,
            "interval_km": int(interval_km) if interval_km is not None else 0,
            "interval_months": int(interval_months) if interval_months is not None else 0,
            "last_date": last_date,
            "last_odo_km": last_odo,
            "journal_odo_km": journal_odo,
            "baseline_odo_km": float(custom_odo) if custom_odo is not None else None,
            "last_location": matched["location"] if matched else "",
            "last_memo": matched["memo"] if matched else "",
            "used_km": used_km,
            "elapsed_months": elapsed_months,
        })

    return {
        "current_odo_km": current_odo,
        "items": items_out,
        "updated_at": datetime.now(KST).isoformat(timespec="seconds"),
    }


def _save_consumables_sync(payload: dict[str, Any]) -> dict[str, Any]:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    incoming = payload.get("items") if isinstance(payload.get("items"), dict) else {}
    valid_ids = {b["id"] for b in DEFAULT_CONSUMABLES}
    cleaned: dict[str, Any] = {}
    for cid, row in incoming.items():
        if cid not in valid_ids or not isinstance(row, dict):
            continue
        entry: dict[str, Any] = {}
        if "enabled" in row:
            entry["enabled"] = bool(row["enabled"])
        if "interval_km" in row and row["interval_km"] is not None:
            entry["interval_km"] = max(0, min(500000, int(row["interval_km"])))
        if "interval_months" in row and row["interval_months"] is not None:
            entry["interval_months"] = max(0, min(240, int(row["interval_months"])))
        if "baseline_odo_km" in row:
            val = row["baseline_odo_km"]
            entry["baseline_odo_km"] = None if val in (None, "") else max(0.0, min(1000000.0, float(val)))
        cleaned[cid] = entry
    tmp = CONSUMABLES_CFG_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps({"items": cleaned}, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(CONSUMABLES_CFG_PATH)
    return _load_consumables_sync()


class SunnyPilotConsumablesView(HomeAssistantView):
    """Consumables replacement interval tracker backed by carrot_ha & user config."""

    url = "/api/sunnypilot_arteon/consumables"
    name = "api:sunnypilot_arteon:consumables"
    requires_auth = False

    def __init__(self, relay: TerminalRelay) -> None:
        self.relay = relay

    async def get(self, request: web.Request) -> web.Response:
        if not _verify_cookie(self.relay.cookie_secret, request.cookies.get("sp_arteon_sess")):
            return web.Response(status=401, text="Unauthorized")
        res = await asyncio.to_thread(_load_consumables_sync)
        return web.json_response(res, headers={"Cache-Control": "private, no-cache"})

    async def post(self, request: web.Request) -> web.Response:
        if not _verify_cookie(self.relay.cookie_secret, request.cookies.get("sp_arteon_sess")):
            return web.Response(status=401, text="Unauthorized")
        try:
            body = await request.json()
        except Exception:
            return web.Response(status=400, text="Invalid JSON")
        if not isinstance(body, dict):
            return web.Response(status=400, text="Invalid payload")
        res = await asyncio.to_thread(_save_consumables_sync, body)
        return web.json_response(res, headers={"Cache-Control": "private, no-cache"})


SPEEDCAM_CFG_PATH = DATA_DIR / "speedcam_config.json"
SPEEDCAM_DEV_CFG_PATH = DATA_DIR / "speedcam_config_dev.json"
DEFAULT_SPEEDCAM_CFG: dict[str, Any] = {
    "enabled": True,
    "fixed_speed": True,
    "signal_speed": True,
    "section_speed": True,
    "school_zone": True,
    "other_cam": True,
    "offset_kph": 0,
    "overspeed_alert": True,
    "overspeed_margin_kph": 5,
    "mute_manual_drive": False,
    "confirm_before_decel": False,
    "show_hud_target": True,
    "rev": 1,
    "comma_synced_rev": 0,
}


def _speedcam_path(env: str = "prod") -> Path:
    return SPEEDCAM_DEV_CFG_PATH if env == "dev" else SPEEDCAM_CFG_PATH


def _load_speedcam_cfg_sync(env: str = "prod") -> dict[str, Any]:
    out = dict(DEFAULT_SPEEDCAM_CFG)
    path = _speedcam_path(env)
    if path.exists():
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                for k in DEFAULT_SPEEDCAM_CFG:
                    if k in raw:
                        out[k] = int(raw[k]) if k in ("offset_kph", "overspeed_margin_kph", "rev", "comma_synced_rev") else bool(raw[k])
        except Exception:
            pass
    return out


def _save_speedcam_cfg_sync(payload: dict[str, Any], *, ack_rev: int = 0, env: str = "prod") -> dict[str, Any]:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    cur = _load_speedcam_cfg_sync(env)
    changed = False
    for k in DEFAULT_SPEEDCAM_CFG:
        if k in ("rev", "comma_synced_rev"):
            continue
        if k in payload:
            if k == "offset_kph":
                nv = max(-20, min(30, int(payload[k])))
            elif k == "overspeed_margin_kph":
                nv = max(0, min(40, int(payload[k])))
            else:
                nv = bool(payload[k])
            if cur.get(k) != nv:
                cur[k] = nv
                changed = True
    if changed:
        cur["rev"] = int(cur.get("rev") or 1) + 1
    if env == "dev":
        cur["comma_synced_rev"] = int(cur.get("rev") or 1)
    elif ack_rev > 0:
        cur["comma_synced_rev"] = max(int(cur.get("comma_synced_rev") or 0), min(int(cur.get("rev") or 1), int(ack_rev)))
    path = _speedcam_path(env)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(cur, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)
    return cur


class SunnyPilotSpeedcamConfigView(HomeAssistantView):
    """Korea speed-camera deceleration toggles synced between HA UI and comma4."""

    url = "/api/sunnypilot_arteon/speedcam_config"
    name = "api:sunnypilot_arteon:speedcam_config"
    requires_auth = False

    def __init__(self, relay: TerminalRelay) -> None:
        self.relay = relay

    def _bearer_ok(self, request: web.Request) -> bool:
        auth = request.headers.get("Authorization", "")
        token = auth.removeprefix("Bearer ").strip() if auth.startswith("Bearer ") else ""
        return bool(token) and (
            secrets.compare_digest(token, self.relay.ingest_token)
            or secrets.compare_digest(token, self.relay.token)
        )

    async def get(self, request: web.Request) -> web.Response:
        if not (_verify_cookie(self.relay.cookie_secret, request.cookies.get("sp_arteon_sess")) or self._bearer_ok(request)):
            return web.Response(status=401, text="Unauthorized")
        env = "dev" if request.query.get("env") == "dev" else "prod"
        ack_raw = request.query.get("ack_rev", "")
        if ack_raw and env == "prod" and self._bearer_ok(request):
            try:
                ack_rev = int(ack_raw)
                if ack_rev > 0:
                    res = await asyncio.to_thread(lambda: _save_speedcam_cfg_sync({}, ack_rev=ack_rev, env="prod"))
                    return web.json_response(res, headers={"Cache-Control": "private, no-cache"})
            except ValueError:
                pass
        res = await asyncio.to_thread(_load_speedcam_cfg_sync, env)
        return web.json_response(res, headers={"Cache-Control": "private, no-cache"})

    async def post(self, request: web.Request) -> web.Response:
        if not _verify_cookie(self.relay.cookie_secret, request.cookies.get("sp_arteon_sess")):
            return web.Response(status=401, text="Unauthorized")
        env = "dev" if request.query.get("env") == "dev" else "prod"
        try:
            body = await request.json()
        except Exception:
            return web.Response(status=400, text="Invalid JSON")
        if not isinstance(body, dict):
            return web.Response(status=400, text="Invalid payload")
        res = await asyncio.to_thread(lambda: _save_speedcam_cfg_sync(body, env=env))
        return web.json_response(res, headers={"Cache-Control": "private, no-cache"})


CUSTOM_CAMS_PATH = DATA_DIR / "custom_cams.json"
CUSTOM_CAMS_DEV_PATH = DATA_DIR / "custom_cams_dev.json"
_CUSTOM_CAMS_LOCK = threading.Lock()


def _custom_cams_path(env: str) -> Path:
    return CUSTOM_CAMS_DEV_PATH if env == "dev" else CUSTOM_CAMS_PATH


def _sanitize_custom_cams(raw_list: Any) -> list[dict[str, Any]]:
    if not isinstance(raw_list, list):
        return []
    out: list[dict[str, Any]] = []
    for idx, item in enumerate(raw_list[:500]):
        if not isinstance(item, dict):
            continue
        try:
            lat = float(item.get("lat"))
            lon = float(item.get("lon"))
            limit_kph = int(item.get("limit_kph"))
        except (TypeError, ValueError):
            continue
        if not (32.0 <= lat <= 39.5 and 124.0 <= lon <= 132.0 and 20 <= limit_kph <= 150):
            continue
        kind = str(item.get("cam_kind") or "fixed").strip()
        if kind not in ("fixed", "signal", "section_start", "section_end", "mobile_box"):
            kind = "fixed"
        try:
            cid = int(item.get("id") or (900001 + idx))
        except (TypeError, ValueError):
            cid = 900001 + idx
        if cid < 900000:
            cid = 900001 + idx
        try:
            brg = float(item["bearing"]) if item.get("bearing") is not None else None
        except (TypeError, ValueError):
            brg = None
        out.append({
            "id": cid,
            "source_cand_id": str(item.get("source_cand_id") or "")[:80],
            "lat": round(lat, 6),
            "lon": round(lon, 6),
            "limit_kph": limit_kph,
            "cam_kind": kind,
            "bearing": round(brg % 360.0, 1) if brg is not None else None,
            "pass_spd_kph": item.get("pass_spd_kph"),
            "date": str(item.get("date") or "")[:20],
            "media_file": str(item.get("media_file") or "")[:80],
            "pass_sec": item.get("pass_sec"),
            "reason": str(item.get("reason") or "")[:300],
            "saved_at": str(item.get("saved_at") or "")[:40],
        })
    return out


def _load_custom_cams_sync(env: str = "prod") -> dict[str, Any]:
    path = _custom_cams_path(env)
    with _CUSTOM_CAMS_LOCK:
        if path.exists():
            try:
                raw = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    cams = _sanitize_custom_cams(raw.get("cameras"))
                    return {
                        "rev": int(raw.get("rev") or 1),
                        "updated_at": str(raw.get("updated_at") or ""),
                        "count": len(cams),
                        "cameras": cams,
                    }
            except Exception:
                pass
    return {"rev": 0, "updated_at": "", "count": 0, "cameras": []}


def _save_custom_cams_sync(cameras: Any, env: str = "prod") -> dict[str, Any]:
    path = _custom_cams_path(env)
    clean = _sanitize_custom_cams(cameras)
    with _CUSTOM_CAMS_LOCK:
        prev_rev = 0
        if path.exists():
            try:
                old = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(old, dict):
                    prev_rev = int(old.get("rev") or 0)
            except Exception:
                pass
        payload = {
            "rev": prev_rev + 1,
            "updated_at": datetime.now(KST).isoformat(),
            "count": len(clean),
            "cameras": clean,
        }
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(path)
    return payload


class SunnyPilotCustomCamsView(HomeAssistantView):
    """Persist user-accepted custom speedcams on HA and sync to comma4."""

    url = "/api/sunnypilot_arteon/custom_cams"
    name = "api:sunnypilot_arteon:custom_cams"
    requires_auth = False

    def __init__(self, relay: TerminalRelay) -> None:
        self.relay = relay

    def _bearer_ok(self, request: web.Request) -> bool:
        auth = request.headers.get("Authorization", "")
        token = auth.removeprefix("Bearer ").strip() if auth.startswith("Bearer ") else ""
        return bool(token) and (
            secrets.compare_digest(token, self.relay.ingest_token)
            or secrets.compare_digest(token, self.relay.token)
        )

    async def get(self, request: web.Request) -> web.Response:
        if not (_verify_cookie(self.relay.cookie_secret, request.cookies.get("sp_arteon_sess")) or self._bearer_ok(request)):
            return web.Response(status=401, text="Unauthorized")
        env = "dev" if request.query.get("env") == "dev" else "prod"
        res = await asyncio.to_thread(_load_custom_cams_sync, env)
        return web.json_response(res, headers={"Cache-Control": "private, no-cache"})

    async def post(self, request: web.Request) -> web.Response:
        if not _verify_cookie(self.relay.cookie_secret, request.cookies.get("sp_arteon_sess")):
            return web.Response(status=401, text="Unauthorized")
        env = "dev" if request.query.get("env") == "dev" else "prod"
        try:
            body = await request.json()
        except Exception:
            return web.Response(status=400, text="Invalid JSON")
        cams = body.get("cameras") if isinstance(body, dict) else body
        if not isinstance(cams, list):
            return web.Response(status=400, text="Invalid cameras list")
        res = await asyncio.to_thread(lambda: _save_custom_cams_sync(cams, env=env))
        return web.json_response(res, headers={"Cache-Control": "private, no-cache"})




SIM_LOG_DIR = DATA_DIR / "sim_logs"


def _append_sim_log_sync(session_id: str, route_label: str, events: list[dict[str, Any]]) -> int:
    SIM_LOG_DIR.mkdir(parents=True, exist_ok=True)
    safe_id = re.sub(r"[^A-Za-z0-9_.-]", "_", str(session_id or "default"))[:64]
    fpath = SIM_LOG_DIR / f"{safe_id}.json"
    cur: dict[str, Any] = {"session_id": safe_id, "route_label": route_label, "events": []}
    if fpath.exists():
        try:
            raw = json.loads(fpath.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                cur = raw
        except Exception:
            pass
    if route_label:
        cur["route_label"] = route_label
    cur["updated_at"] = datetime.now().isoformat()
    ev_list = cur.setdefault("events", [])
    ev_list.extend(events[:200])
    if len(ev_list) > 2000:
        cur["events"] = ev_list[-2000:]
    tmp = fpath.with_suffix(".tmp")
    tmp.write_text(json.dumps(cur, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(fpath)
    # Keep only latest 15 simulation sessions
    files = sorted(SIM_LOG_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in files[15:]:
        try:
            old.unlink()
        except Exception:
            pass
    return len(cur["events"])


class SunnyPilotSimLogView(HomeAssistantView):
    """Persist dev speedcam simulation session events to server for debugging."""

    url = "/api/sunnypilot_arteon/sim_log"
    name = "api:sunnypilot_arteon:sim_log"
    requires_auth = False

    def __init__(self, relay: TerminalRelay) -> None:
        self.relay = relay

    async def get(self, request: web.Request) -> web.Response:
        if not _verify_cookie(self.relay.cookie_secret, request.cookies.get("sp_arteon_sess")):
            return web.Response(status=401, text="Unauthorized")
        SIM_LOG_DIR.mkdir(parents=True, exist_ok=True)
        files = sorted(SIM_LOG_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)[:15]
        return web.json_response({"sessions": [f.stem for f in files]})

    async def post(self, request: web.Request) -> web.Response:
        if not _verify_cookie(self.relay.cookie_secret, request.cookies.get("sp_arteon_sess")):
            return web.Response(status=401, text="Unauthorized")
        try:
            body = await request.json()
        except Exception:
            return web.Response(status=400, text="Invalid JSON")
        if not isinstance(body, dict):
            return web.Response(status=400, text="Invalid payload")
        sid = str(body.get("session_id") or "")
        rlabel = str(body.get("route_label") or "")
        events = body.get("events") or []
        if not sid or not isinstance(events, list):
            return web.Response(status=400, text="Missing session_id or events")
        total = await asyncio.to_thread(_append_sim_log_sync, sid, rlabel, events)
        return web.json_response({"ok": True, "session_id": sid, "total_events": total})


def save_automatic_journal(journal, rec_id: str, payload: dict, source_kind: str, source_id: str) -> None:
    """Save a journal record via carrot_ha validation and mark it as automatic origin."""
    journal.save_manual(rec_id, 0, payload)
    q = {"origin": "automatic", "source": "sunnypilot_arteon"}
    if source_kind == "trip":
        q["distance"] = "measured"
    q_json = json.dumps(q, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    with journal.lock, journal.connect() as db:
        db.execute(
            "UPDATE records SET origin='automatic', source_kind=?, source_id=?, quality_json=? WHERE vehicle_id=? AND id=?",
            (source_kind, source_id, q_json, journal.vehicle, rec_id),
        )
        db.execute(
            "UPDATE day_parts SET allocation_method='start_date', quality_json=? WHERE vehicle_id=? AND record_id=?",
            (q_json, journal.vehicle, rec_id),
        )


async def async_setup(hass: HomeAssistant, config: dict) -> bool:
    token = await hass.async_add_executor_job(_load_or_create_token)
    ingest_token = await hass.async_add_executor_job(_load_or_create_secret, INGEST_TOKEN_PATH)
    relay = TerminalRelay(hass, token, ingest_token)
    await relay.refresh_parked()
    hass.data[DOMAIN] = {"relay": relay}
    hass.http.register_view(SunnyPilotTerminalDeviceView(relay))
    hass.http.register_view(SunnyPilotUploadProxyView(relay))
    hass.http.register_view(SunnyPilotSessionView(relay))
    hass.http.register_view(SunnyPilotLiveView(relay))
    hass.http.register_view(SunnyPilotMediaView(relay))
    hass.http.register_view(SunnyPilotArchiveView(relay))
    hass.http.register_view(SunnyPilotConsumablesView(relay))
    hass.http.register_view(SunnyPilotSpeedcamConfigView(relay))
    hass.http.register_view(SunnyPilotCustomCamsView(relay))
    hass.http.register_view(SunnyPilotSimLogView(relay))
    websocket_api.async_register_command(hass, ws_subscribe)
    websocket_api.async_register_command(hass, ws_acquire)
    websocket_api.async_register_command(hass, ws_input)
    websocket_api.async_register_command(hass, ws_release)

    async def handle_set_pin(call: ServiceCall) -> None:
        if call.context.user_id:
            user = await hass.auth.async_get_user(call.context.user_id)
            if user is None or not user.is_admin:
                raise HomeAssistantError("Administrator access required")
        new_pin = str(call.data.get("pin", "")).strip()
        if not (4 <= len(new_pin) <= 20):
            raise ValueError("PIN must be 4 to 20 characters")
        await hass.async_add_executor_job(_save_pin, new_pin)
        await hass.async_add_executor_job(_append_audit, "PIN_CHANGED", f"user={call.context.user_id or 'system'}")

    hass.services.async_register(
        DOMAIN,
        "set_terminal_pin",
        handle_set_pin,
        schema=vol.Schema({vol.Required("pin"): str}),
    )

    def _read_today_stats_sync(target_date: str | None = None) -> dict[str, Any]:
        kst_now = datetime.now(KST)
        today_str = target_date or kst_now.strftime("%Y-%m-%d")
        vals: dict[str, Any] = {}
        try:
            vals = json.loads(STATE_JSON_PATH.read_text(encoding="utf-8")).get("values") or {}
        except Exception:
            pass
        trips_path = LIVE_DIR / "trips.json"
        today_m = 0.0
        today_cnt = 0
        last_pt = None
        try:
            raw_trips = json.loads(trips_path.read_text(encoding="utf-8"))
            for item in (raw_trips if isinstance(raw_trips, list) else []):
                d = item.get("data") if isinstance(item, dict) else None
                if not isinstance(d, dict):
                    continue
                st = str(d.get("started_at") or "")
                if st:
                    dt_kst = datetime.fromisoformat(st.replace("Z", "+00:00")).astimezone(KST)
                    if dt_kst.strftime("%Y-%m-%d") == today_str:
                        today_m += float(d.get("distance_m") or 0)
                        today_cnt += 1
                rt = d.get("route") or []
                if rt and last_pt is None:
                    last_pt = rt[-1]
        except Exception:
            pass
        return {
            "today_str": today_str,
            "today_km": round(today_m / 1000.0, 1),
            "trip_count": today_cnt,
            "odometer_km": vals.get("odometer_km"),
            "fuel_pct": vals.get("fuel_level_pct"),
            "lat": vals.get("latitude") or (last_pt.get("latitude") if isinstance(last_pt, dict) else None),
            "lon": vals.get("longitude") or (last_pt.get("longitude") if isinstance(last_pt, dict) else None),
        }


    async def handle_daily_summary(call: ServiceCall) -> None:
        record_journal = bool(call.data.get("record_journal", True))
        target_date = str(call.data.get("date") or "").strip() or None
        force = bool(call.data.get("force", False))
        stats = await hass.async_add_executor_job(_read_today_stats_sync, target_date)
        today_str = stats["today_str"]
        today_km = stats["today_km"]
        trip_cnt = stats["trip_count"]
        odo = stats["odometer_km"]
        fuel = stats["fuel_pct"]

        stamp_file = DATA_DIR / "last_journal_auto_date.txt"

        def _is_already_recorded() -> bool:
            if not stamp_file.exists():
                return False
            return today_str in {ln.strip() for ln in stamp_file.read_text(encoding="utf-8").splitlines() if ln.strip()}

        already = await hass.async_add_executor_job(_is_already_recorded)
        if already and not force:
            return

        jmgr = hass.data.get("carrot_ha_journal_manager")
        carrot_data = hass.data.get("carrot_ha") or {}
        arteon_rt = (jmgr.get("journal-d5ec9e6c-15ca-4521-a153-97504a955997") if jmgr else None) or carrot_data.get("journal-d5ec9e6c-15ca-4521-a153-97504a955997") or {}
        journal = arteon_rt.get("journal")

        recorded = False
        if record_journal and isinstance(odo, (int, float)) and odo > 0:
            if journal is not None:
                import uuid
                payload = {
                    "kind": "trip",
                    "date": today_str,
                    "odometer_km": round(float(odo)),
                    "memo": f"일일 자동 기록 · 오늘 +{today_km} km ({trip_cnt}회)",
                }
                try:
                    await hass.async_add_executor_job(save_automatic_journal, journal, uuid.uuid4().hex, payload, "trip", f"arteon-daily-{today_str}")
                    def _mark_recorded() -> None:
                        lines = []
                        if stamp_file.exists():
                            lines = [ln.strip() for ln in stamp_file.read_text(encoding="utf-8").splitlines() if ln.strip()]
                        if today_str not in lines:
                            lines.append(today_str)
                        stamp_file.write_text("\n".join(lines[-30:]) + "\n", encoding="utf-8")
                    await hass.async_add_executor_job(_mark_recorded)
                    recorded = True
                except Exception as exc:
                    _LOGGER.warning("Auto journal save failed: %s", exc)
        if record_journal and not recorded and not force:
            return

        refuel_summary = ""
        if journal is not None:
            try:
                q_res = await hass.async_add_executor_job(
                    lambda: journal.query(
                        today_str,
                        today_str,
                        limit=20,
                        offset=0,
                        include_trips=False,
                        record_categories=["refueling"],
                        expenses_only=True,
                    )
                )
                refuel_recs = (q_res or {}).get("records") or []
                if refuel_recs:
                    parts = []
                    for rr in refuel_recs:
                        inp = rr.get("input") or {}
                        amt = rr.get("actual_krw") or rr.get("estimated_krw") or inp.get("actual_krw")
                        lit = rr.get("fuel_liters") or inp.get("fuel_liters")
                        loc = (rr.get("location") or {}).get("name") or ""
                        seg = []
                        if loc:
                            seg.append(str(loc))
                        if isinstance(amt, (int, float)) and amt > 0:
                            seg.append(f"{round(float(amt)):,}원")
                        if isinstance(lit, (int, float)) and lit > 0:
                            seg.append(f"{float(lit):.1f}L")
                        if seg:
                            parts.append(" · ".join(seg))
                    if parts:
                        refuel_summary = f" ⛽ 오늘 주유 {len(refuel_recs)}건(" + ", ".join(parts) + ")도 함께 반영했어요."
            except Exception as exc:
                _LOGGER.debug("Daily summary refuel query skipped: %s", exc)

        odo_txt = f"{round(float(odo)):,} km" if isinstance(odo, (int, float)) else "미수신"
        fuel_txt = f"{round(float(fuel))}%" if isinstance(fuel, (int, float)) else "미수신"
        if trip_cnt > 0:
            msg = (
                f"오늘 아테온과 함께 {today_km} km ({trip_cnt}회) 달리셨네요! "
                f"현재 누적 {odo_txt} · 연료 {fuel_txt}입니다.{refuel_summary} "
                f"{'차계부 기록도 깔끔히 마쳤으니 ' if recorded else ''}오늘 하루 수고 많으셨어요 🌙"
            )
        else:
            msg = (
                f"오늘은 아테온이 주차장에서 조용히 쉬었네요 (0.0 km). "
                f"현재 누적 {odo_txt} · 연료 {fuel_txt}입니다.{refuel_summary} "
                f"{'차계부 기록 완료! ' if recorded else ''}내일도 안전운전하세요 🅿️"
            )
        await hass.services.async_call("notify", "mobile_app_s23_ultra", {
            "title": f"아테온 오늘의 주행 통계 ({today_str})",
            "message": msg,
        })

    async def handle_morning_weather(call: ServiceCall) -> None:
        stats = await hass.async_add_executor_job(_read_today_stats_sync)
        lat, lon = stats.get("lat"), stats.get("lon")
        cond_type = "clear"
        cond_label = "맑음"
        temp_txt = ""
        loc_txt = "차량 주차 위치"

        if lat is not None and lon is not None:
            try:
                url = f"https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current=temperature_2m,weather_code&timezone=auto"
                async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=10)) as sess:
                    async with sess.get(url) as resp:
                        if resp.status == 200:
                            j = await resp.json()
                            cur = j.get("current") or {}
                            wc = int(cur.get("weather_code") or 0)
                            if cur.get("temperature_2m") is not None:
                                temp_txt = f"{round(float(cur['temperature_2m']))}°C"
                            if wc in (71, 73, 75, 77, 85, 86):
                                cond_type, cond_label = "snow", "눈"
                            elif wc in (51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99):
                                cond_type, cond_label = "rain", "비"
                            elif wc in (1, 2, 3, 45, 48):
                                cond_type, cond_label = "cloudy", "구름/흐림"
            except Exception:
                pass

        if not temp_txt:
            nw = hass.states.get("weather.naver_weather") or hass.states.get("weather.weather_com")
            if nw is not None:
                st = str(nw.state or "").lower()
                t = nw.attributes.get("temperature")
                if t is not None:
                    temp_txt = f"{round(float(t))}°C"
                if "snow" in st:
                    cond_type, cond_label = "snow", "눈"
                elif "rain" in st or "pouring" in st or "lightning" in st:
                    cond_type, cond_label = "rain", "비"
                elif "cloud" in st or "fog" in st:
                    cond_type, cond_label = "cloudy", "구름/흐림"
                loc_txt = str(nw.attributes.get("friendly_name") or loc_txt)

        if cond_type == "rain":
            msg = f"좋은 아침이에요! 오늘 {loc_txt}은 비({temp_txt or '기온 확인'})가 내려 노면이 미끄러워요 ☔ 차간거리 넉넉히 두고 안전운전하세요!"
        elif cond_type == "snow":
            msg = f"좋은 아침이에요! 오늘 {loc_txt}은 눈 소식({temp_txt or '기온 확인'})이 있어요 ❄️ 빙판길 서행 및 여유 있는 제동 부탁드려요!"
        elif cond_type == "cloudy":
            msg = f"좋은 아침입니다! 오늘 {loc_txt}은 {cond_label} {temp_txt}입니다 ☁️ 시야 잘 살피시며 아테온과 함께 기분 좋은 하루 출발하세요!"
        else:
            msg = f"좋은 아침입니다! 오늘 {loc_txt}은 {cond_label} {temp_txt}로 달리기 딱 좋은 날씨예요 ☀️ 오늘도 아테온과 함께 안전운전하세요!"

        await hass.services.async_call("notify", "mobile_app_s23_ultra", {
            "title": "아테온 아침 날씨 & 안전운전 브리핑",
            "message": msg,
        })

    async def handle_consumables_alert(call: ServiceCall) -> None:
        threshold_pct = float(call.data.get("threshold_pct", 95))
        cooldown_days = int(call.data.get("cooldown_days", 7))
        force = bool(call.data.get("force", False))

        def _evaluate_and_mark() -> list[dict[str, Any]]:
            data = _load_consumables_sync()
            state_path = DATA_DIR / "consumables_alert_state.json"
            state_map: dict[str, Any] = {}
            if state_path.exists():
                try:
                    raw = json.loads(state_path.read_text(encoding="utf-8"))
                    if isinstance(raw, dict):
                        state_map = raw
                except Exception:
                    state_map = {}

            today_d = datetime.now(KST).date()
            due_lines: list[dict[str, Any]] = []
            for it in data.get("items") or []:
                if not it.get("enabled", True):
                    continue
                used_km = it.get("used_km")
                iv_km = it.get("interval_km") or 0
                el_mo = it.get("elapsed_months")
                iv_mo = it.get("interval_months") or 0
                pct: float | None = None
                detail = ""
                if used_km is not None and iv_km > 0:
                    pct = (float(used_km) / float(iv_km)) * 100.0
                    rem = float(iv_km) - float(used_km)
                    detail = f"{round(used_km):,}/{iv_km:,} km" + (f" (+{round(abs(rem)):,} km 초과)" if rem <= 0 else f" ({round(rem):,} km 남음)")
                elif el_mo is not None and iv_mo > 0:
                    pct = (float(el_mo) / float(iv_mo)) * 100.0
                    rem_m = int(iv_mo) - int(el_mo)
                    detail = f"{el_mo}/{iv_mo}개월" + (f" (+{abs(rem_m)}개월 초과)" if rem_m <= 0 else f" ({rem_m}개월 남음)")
                if pct is None or pct < threshold_pct:
                    continue

                cid = it["id"]
                prev = state_map.get(cid) if isinstance(state_map.get(cid), dict) else {}
                should_send = force
                if not should_send:
                    last_dt_str = prev.get("last_date")
                    last_pct = float(prev.get("last_pct") or 0)
                    if not last_dt_str:
                        should_send = True
                    elif last_pct < 100.0 <= pct:
                        should_send = True
                    else:
                        try:
                            d_last = datetime.strptime(last_dt_str, "%Y-%m-%d").date()
                            if (today_d - d_last).days >= cooldown_days:
                                should_send = True
                        except Exception:
                            should_send = True
                if should_send:
                    due_lines.append({"id": cid, "name": it["name"], "pct": round(pct), "detail": detail})
                    state_map[cid] = {"last_date": today_d.isoformat(), "last_pct": round(pct, 1)}

            if due_lines:
                DATA_DIR.mkdir(parents=True, exist_ok=True)
                tmp = state_path.with_suffix(".tmp")
                tmp.write_text(json.dumps(state_map, ensure_ascii=False, indent=2), encoding="utf-8")
                tmp.replace(state_path)
            return due_lines

        due = await hass.async_add_executor_job(_evaluate_and_mark)
        if not due:
            return
        lines = [f"• {d['name']} ({d['pct']}% · {d['detail']})" for d in due]
        msg = "\n".join(lines)
        await hass.services.async_call("persistent_notification", "create", {
            "notification_id": "arteon_consumables_alert",
            "title": f"아테온 소모품 교체 알림 ({len(due)}건)",
            "message": msg,
        })
        await hass.services.async_call("notify", "mobile_app_s23_ultra", {
            "title": f"아테온 소모품 교체 알림 ({len(due)}건)",
            "message": msg,
        })

    hass.services.async_register(
        DOMAIN,
        "daily_summary_and_journal",
        handle_daily_summary,
        schema=vol.Schema({
            vol.Optional("record_journal", default=True): bool,
            vol.Optional("date"): str,
            vol.Optional("force", default=False): bool,
        }),
    )
    hass.services.async_register(
        DOMAIN,
        "morning_weather_briefing",
        handle_morning_weather,
    )
    hass.services.async_register(
        DOMAIN,
        "check_consumables_alert",
        handle_consumables_alert,
        schema=vol.Schema({
            vol.Optional("threshold_pct", default=95): vol.All(vol.Coerce(float), vol.Range(min=1, max=200)),
            vol.Optional("cooldown_days", default=7): vol.All(vol.Coerce(int), vol.Range(min=0, max=90)),
            vol.Optional("force", default=False): bool,
        }),
    )

    last_tracker_sig: tuple[Any, ...] | None = None

    async def _sync_arteon_tracker() -> None:
        nonlocal last_tracker_sig
        state_file = LIVE_DIR / "state.json"

        def _read_pos() -> dict[str, Any] | None:
            if not state_file.exists():
                return None
            try:
                st = json.loads(state_file.read_text(encoding="utf-8"))
                vals = st.get("values") or {}
                lat = vals.get("latitude")
                lon = vals.get("longitude")
                if lat is None or lon is None:
                    return None
                return {
                    "lat": round(float(lat), 6),
                    "lon": round(float(lon), 6),
                    "acc": round(float(vals.get("gps_accuracy_m") or 5), 1),
                    "driving": bool(st.get("online") and (vals.get("driving") or vals.get("onroad"))),
                    "speed": vals.get("speed_kph"),
                    "odo": vals.get("odometer_km"),
                }
            except Exception:
                return None

        pos = await hass.async_add_executor_job(_read_pos)
        if not pos:
            return
        sig = (pos["lat"], pos["lon"], pos["driving"])
        if sig == last_tracker_sig:
            return
        last_tracker_sig = sig
        state_label = "주행 중" if pos["driving"] else "not_home"
        hass.states.async_set(
            "device_tracker.arteon_vehicle_position",
            state_label,
            {
                "source_type": "gps",
                "latitude": pos["lat"],
                "longitude": pos["lon"],
                "gps_accuracy": pos["acc"],
                "friendly_name": "아테온",
                "icon": "mdi:car-sports",
                "speed_kph": pos["speed"],
                "odometer_km": pos["odo"],
            },
        )

    await _sync_arteon_tracker()

    async def _idle_watchdog() -> None:
        while True:
            await asyncio.sleep(10)
            try:
                await relay.check_idle_timeout()
            except Exception:
                pass
            try:
                await _sync_arteon_tracker()
            except Exception:
                pass

    async def _on_stop(_event) -> None:
        await relay.close_http_session()

    hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, _on_stop)
    from .refuel_auto import setup_auto_refuel

    hass.data[DOMAIN]["refuel_mgr"] = await setup_auto_refuel(hass, DATA_DIR, LIVE_DIR)
    hass.async_create_background_task(_idle_watchdog(), "sunnypilot_terminal_idle_watchdog")
    _LOGGER.info("SunnyPilot Arteon terminal relay initialized (hardened fail-closed + audit + auto-refuel enabled)")
    return True
