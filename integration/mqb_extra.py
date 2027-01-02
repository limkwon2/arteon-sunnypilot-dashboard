#!/usr/bin/env python3
"""MQB 추가 신호. 콤마가 남긴 원본 로그(rlog)에서 뽑으므로 지난 주행도 채울 수 있다. 차에는 아무것도 보내지 않는다.

업로더가 scan_extra()를 부르면 주차 중에만 한 조각씩 따로 띄운 낮은 우선순위 프로세스로 분석해 ext.json으로 올린다.
"""
from __future__ import annotations

import gzip
import json
import os
import sqlite3
import subprocess
import sys
import time
from pathlib import Path

HZ = 5
COLS = ["wheel_fl_kph", "wheel_fr_kph", "wheel_rl_kph", "wheel_rr_kph", "abs", "asr", "esc",
        "gear_target", "gear_shifting", "clutch", "clutch_slip_rpm", "gen_w", "gen_load_pct",
        "torque_req_nm", "torque_limit_nm", "torque_avail_nm", "epb_kn", "dpf_regen", "dpf_lamp",
        "gear_ratio", "trans_loss_nm", "ac_load_nm", "charge_target_v", "fuel_used_ml", "idle_target_rpm", "warn_lamps",
        "steer_torque_nm", "yaw_dps", "auto_stop", "drag_torque_nm", "tire_front_pct", "tire_rear_pct",
        "slope_pct", "fuel_l", "outside_c", "volt"]
# steer_torque_nm, yaw_dps는 왼쪽이 +. tire_*는 직진할 때 왼쪽 바퀴가 오른쪽보다 빨리 도는 정도이며, +면 왼쪽 공기압이 낮을 수 있다.
# warn_lamps는 켜진 경고등을 비트로 담는다. 시동을 걸 때 잠깐 모두 켜지는 것은 정상이다.
LAMPS = ["lamp_abs", "lamp_esc", "lamp_brake", "lamp_steering", "lamp_airbag", "lamp_glow", "lamp_oil_pressure", "lamp_fuel",
         "lamp_engine", "lamp_epc", "lamp_overheat", "dpf_lamp"]

# 이름: (DBC 신호, 시작 비트, 길이, 배율, 더하기, 쓸 수 있는 가장 큰 원시값)
# 가장 큰 값 위쪽은 "초기화 중"이나 "고장"이라는 뜻이라 버린다.
SIGNALS = {
    0x0B2: {"wheel_rl_kph": ("ESP_HL_Radgeschw_02", 0, 16, .0075, 0, 65532), "wheel_rr_kph": ("ESP_HR_Radgeschw_02", 16, 16, .0075, 0, 65532),
            "wheel_fl_kph": ("ESP_VL_Radgeschw_02", 32, 16, .0075, 0, 65532), "wheel_fr_kph": ("ESP_VR_Radgeschw_02", 48, 16, .0075, 0, 65532)},
    0x0FD: {"abs": ("ABS_Bremsung", 56, 1, 1, 0, 1), "asr": ("ASR_Anf", 57, 1, 1, 0, 1), "esc": ("ESP_Eingriff", 61, 1, 1, 0, 1)},
    0x0AD: {"lever": ("GE_Fahrstufe", 42, 4, 1, 0, 15), "gear_target": ("GE_Zielgang", 60, 4, 1, 0, 13),
            "gear_shifting": ("GE_Schaltablauf", 47, 2, 1, 0, 3), "gear_ratio": ("GE_Uefkt", 32, 10, .1, 0, 1020), "clutch": ("GE_Status_Kraftschluss", 53, 3, 1, 0, 6)},
    0x12D: {"input_rpm": ("GE_Eingangsdrehz", 48, 14, 1, 0, 16381)},
    0x0A8: {"engine_rpm": ("MO_Drehzahl_01", 48, 16, .25, 0, 65532), "torque_limit_nm": ("MO_Mom_Begr_stat", 21, 9, 1, 0, 508),
            "torque_avail_nm": ("MO_Mom_Begr_dyn", 30, 10, 1, -509, 1017)},
    0x0A7: {"torque_req_nm": ("MO_Mom_Soll_gefiltert", 42, 10, 1, -509, 1017),
            "drag_torque_nm": ("MO_Mom_Schub", 52, 9, 1, -509, 508)},
    0x365: {"gen_w": ("BEM_P_Generator", 16, 8, 50, 0, 254), "gen_load_pct": ("BEM_DFM", 32, 5, 3.225, .025, 31),
            "charge_target_v": ("BEM_HYB_DC_uSollLV", 50, 6, .1, 10.6, 54)},
    0x104: {"epb_kn": ("EPB_Spannkraft", 56, 5, 1, 0, 29)},
    0x65F: {"dpf_regen": ("MO_DPF_reg", 16, 1, 1, 0, 1), "slope_bad": ("TSK_QBit_Steigung", 12, 1, 1, 0, 1), "slope_pct": ("TSK_Steigung", 56, 8, .8, -101.6, 254)},
    0x6B7: {"outside_bad": ("KBI_QBit_Aussen_Temp_gef", 55, 1, 1, 0, 1), "outside_c": ("KBI_Aussen_Temp_gef", 56, 8, .5, -50, 250)},
    0x6B8: {"fuel_l": ("KBI_Tankinhalt_hochaufl", 26, 14, .01, 0, 16381)},
    0x3C7: {"dpf_lamp": ("MO_Partikel_Lampe", 51, 1, 1, 0, 1), "lamp_epc": ("MO_Systemlampe", 48, 1, 1, 0, 1),
            "lamp_engine": ("MO_OBD2_Lampe", 49, 1, 1, 0, 1), "lamp_overheat": ("MO_Heissleuchte", 50, 1, 1, 0, 1)},
    0x30B: {"lamp_abs": ("KBI_ABS_Lampe", 0, 1, 1, 0, 1),
            "lamp_esc": ("KBI_ESP_Lampe", 1, 1, 1, 0, 1),
            "lamp_brake": ("KBI_BKL_Lampe", 2, 1, 1, 0, 1),
            "lamp_steering": ("KBI_Lenkung_Lampe", 5, 1, 1, 0, 1),
            "lamp_airbag": ("KBI_Airbag_Lampe", 3, 1, 1, 0, 1),
            "lamp_glow": ("KBI_Vorglueh_System_Lampe", 6, 1, 1, 0, 1),
            "lamp_oil_pressure": ("KBI_Oeldruckwarnung", 22, 1, 1, 0, 1),
            "lamp_fuel": ("KBI_Tankwarnung", 16, 1, 1, 0, 1)},
    0x3C8: {"trans_loss_nm": ("GE_Verlustmoment", 32, 8, 1, 0, 254)},
    0x3B5: {"ac_load_nm": ("KL_Last_Kompr", 24, 8, .25, 0, 254)},
    0x107: {"fuel_raw": ("MO_KVS", 48, 15, 1, 0, 32767), "fuel_over": ("MO_KVS_Ueberlauf", 63, 1, 1, 0, 1)},
    0x09F: {"steer_cnm": ("EPS_Lenkmoment", 40, 10, 1, 0, 1020), "steer_bad": ("EPS_Lenkmoment_QBit", 54, 1, 1, 0, 1), "steer_right": ("EPS_VZ_Lenkmoment", 55, 1, 1, 0, 1)},
    0x101: {"yaw_abs": ("ESP_Gierrate", 40, 14, .01, 0, 16380), "yaw_bad": ("ESP_QBit_Gierrate", 12, 1, 1, 0, 1), "yaw_right": ("ESP_VZ_Gierrate", 54, 1, 1, 0, 1)},
    0x3BE: {"engine_on": ("MO_Motor_laeuft", 39, 1, 1, 0, 1)},
    0x121: {"idle_target_rpm": ("MO_Solldrehz_Leerlauf", 40, 8, 10, 0, 254)},
}
LATCH = {"abs", "asr", "esc", "gear_shifting"}  # 0.2초보다 짧게 켜져도 놓치지 않는다.
STALE = {0: 5., 0x65F: 5., 0x6B7: 5., 0x6B8: 5., 0x3C7: 5., 0x365: 2.}  # 드물게 오는 메시지. 나머지는 1초


def decode(addr: int, dat: bytes) -> dict:
    v, out = int.from_bytes(dat, "little"), {}
    for name, (_, start, size, scale, offset, top) in SIGNALS.get(addr, {}).items():
        raw = (v >> start) & ((1 << size) - 1)
        out[name] = raw * scale + offset if raw <= top else None
    return out


class MqbExtra:
    """파워트레인 버스(1)를 쓰고, 그 버스에서 1초 넘게 안 오는 메시지만 버스 0에서 받는다."""

    def __init__(self):
        self.seen, self.val, self.latch = {}, {}, {}
        self.reset_trip()

    def dump(self) -> dict:
        return {k: getattr(self, k) for k in KEEP}

    def load(self, state: dict) -> None:
        for k in KEEP:
            setattr(self, k, state[k])
        self.seen = {int(k): v for k, v in self.seen.items()}

    def reset_trip(self) -> None:
        """주행마다 새로 세는 값: 연료 사용량, 좌우 바퀴 비교, 오토스톱"""
        self.fuel, self.fuel_last = 0, None
        self.tire, self.tire_n = [0., 0.], 0
        self.ran = self.stopped = False

    def auto_stop(self, on, lever):
        """돌던 엔진이 P가 아닌 기어에서 꺼졌을 때만 1. 차가 보내는 상태값은 시동 전과 오토스톱을 구분하지 않는다."""
        if on is None or lever is None:
            return None
        if on:
            self.ran, self.stopped = True, False
        elif self.ran and lever != 5:
            self.stopped = True
        return int(self.stopped)

    def tires(self, v: dict) -> tuple:
        """50km/h 이상 직진할 때만 약 1분 평균으로 좌우를 비교한다. 모은 지 30초가 안 되면 None"""
        w = [v[f"wheel_{k}_kph"] for k in ("fl", "fr", "rl", "rr")]
        if None not in w and min(w) > 50 and v["yaw_dps"] is not None and abs(v["yaw_dps"]) < .3 and not (v["abs"] or v["asr"] or v["esc"]):
            self.tire_n += 1
            k = 1 / min(self.tire_n, 300)
            for i in (0, 1):
                self.tire[i] += ((w[2 * i] / w[2 * i + 1] - 1) * 100 - self.tire[i]) * k
        return tuple(round(x, 3) for x in self.tire) if self.tire_n >= 150 else (None, None)

    def feed(self, t: float, src: int, addr: int, dat: bytes) -> None:
        if addr not in SIGNALS or src not in (0, 1) or len(dat) != 8:
            return
        last = self.seen.get(addr)
        if src == 0 and last and last[1] == 1 and t - last[0] < 1.:
            return
        self.seen[addr] = (t, src)
        got = decode(addr, dat)
        if addr == 0x107:
            self.count_fuel(t, int(got["fuel_raw"]), int(got["fuel_over"]))
        for k, x in got.items():
            self.val[k] = (t, x)
            if k in LATCH and x:
                self.latch[k] = 1

    def count_fuel(self, t: float, raw: int, over: int) -> None:
        """분사량 계수기(µL)는 32768에서 0으로 돌아간다. 시동을 다시 걸었거나 오래 끊겼으면 그 사이는 더하지 않는다."""
        if self.fuel_last and self.fuel is not None:
            t0, raw0, over0 = self.fuel_last
            if t - t0 < 2 and not (over0 and not over) and (raw >= raw0 or over):
                self.fuel += (raw - raw0) % 32768
        self.fuel_last = (t, raw, over)

    def get(self, name: str, addr: int, t: float):
        got = self.val.get(name)
        return got[1] if got and t - got[0] <= STALE.get(addr, 1.) else None

    def row(self, t: float) -> list:
        v = {k: self.get(k, a, t) for a, sig in SIGNALS.items() for k in sig}
        for k in LATCH:
            if v[k] is not None:
                v[k] = int(bool(self.latch.pop(k, 0) or v[k]))
        # 목표 기어: 1~7, 후진은 -1, 그 밖은 0
        if v["gear_target"] is not None:
            v["gear_target"] = -1 if v["lever"] == 6 else int(v["gear_target"]) if 1 <= v["gear_target"] <= 7 else 0
        # 클러치: 0 떨어짐, 1 미끄러지며 붙는 중, 2 붙음
        c = v["clutch"]
        v["clutch"] = None if c is None else 2 if c == 4 else 1 if c == 2 else 0
        e, i = self.val.get("engine_rpm"), self.val.get("input_rpm")
        near = e and i and abs(e[0] - i[0]) < .05 and v["engine_rpm"] is not None and v["input_rpm"] is not None
        v["clutch_slip_rpm"] = round(e[1] - i[1]) if near and v["clutch"] else None
        if not v["gear_ratio"]:
            v["gear_ratio"] = None
        if v["charge_target_v"] is not None and v["charge_target_v"] < 11:  # 원시값 0은 목표가 없다는 뜻
            v["charge_target_v"] = None
        v["steer_torque_nm"] = None if v["steer_cnm"] is None or v["steer_bad"] else v["steer_cnm"] / 100 * (-1 if v["steer_right"] else 1)
        v["yaw_dps"] = None if v["yaw_abs"] is None or v["yaw_bad"] else v["yaw_abs"] * (-1 if v["yaw_right"] else 1)
        for k in ("slope", "outside"):
            if v[k + "_bad"]:
                v["slope_pct" if k == "slope" else "outside_c"] = None
        v["volt"] = self.get("volt", 0, t)  # 콤마가 잰 전압
        v["auto_stop"] = self.auto_stop(v["engine_on"], v["lever"])
        v["tire_front_pct"], v["tire_rear_pct"] = self.tires(v)
        v["fuel_used_ml"] = None if v["fuel_raw"] is None or self.fuel is None else self.fuel / 1000
        on = [v[k] for k in LAMPS]
        v["warn_lamps"] = None if all(x is None for x in on) else sum(1 << i for i, x in enumerate(on) if x)
        out = []
        for k in COLS:
            x = v[k]
            out.append(None if x is None else round(x, 3 if k.startswith("tire") else 2) if isinstance(x, float) else x)
        return [int(x) if isinstance(x, float) and x.is_integer() else x for x in out]


# 기존 pt.json이 0초로 삼는 메시지. 같은 기준을 써야 두 표의 행이 맞는다.
PT_IDS = {167, 168, 173, 257, 262, 263, 289, 913, 916, 968, 1600}
KEEP = ("seen", "val", "latch", "fuel", "fuel_last", "tire", "tire_n", "ran", "stopped")


def extract(events, state: dict | None = None, whole: bool = True) -> tuple[dict | None, dict]:
    """한 조각의 로그를 5Hz 표로 만든다. state는 바로 앞 조각이 끝났을 때의 값이다.

    whole이 False면 앞부분이 이미 지워진 주행이라 연료 사용량을 비운다.
    """
    x, rows, t0, t_max = MqbExtra(), [], None, 0.
    if state:
        x.load(state)
    elif not whole:
        x.fuel = None
    for m in events:
        try:
            kind = m.which()
        except Exception:  # 다른 버전이 남긴, 지금은 없는 항목
            continue
        if kind == "peripheralState":
            if m.peripheralState.voltage:
                x.val["volt"] = (m.logMonoTime / 1e9, m.peripheralState.voltage / 1000)
            continue
        if kind != "can":
            continue
        t = m.logMonoTime / 1e9
        frames = [(c.src, c.address, c.dat) for c in m.can if c.src < 2 and (c.address in SIGNALS or c.address in PT_IDS)]
        if any(src == 1 and a in PT_IDS and len(d) == 8 for src, a, d in frames):
            t0, t_max = t if t0 is None else t0, t
        while t0 is not None and len(rows) <= 65 * HZ and t0 + len(rows) / HZ < t:
            rows.append(x.row(t0 + len(rows) / HZ))
        for src, a, d in frames:
            x.feed(t, src, a, bytes(d))
    if t0 is None:
        return None, x.dump()
    n = int(round(min(65., max(1., t_max - t0)) * HZ)) + 1
    while len(rows) < n:
        rows.append(x.row(t0 + len(rows) / HZ))
    return {"hz": HZ, "cols": COLS, "lamps": LAMPS, "rows": rows[:n]}, x.dump()


def driving(u, newest: float) -> bool:
    """주행 표시 파일이 없는 버전이 있어, 로그가 지금 쓰이고 있는지도 본다."""
    try:
        if u.IS_ONROAD_PARAM.read_text().strip("\0\n ") == "1":
            return True
    except OSError:
        pass
    return time.time() - newest < 90


def logs(u) -> tuple[list, float]:
    out, newest = [], 0.
    for d in u.REALDATA_DIR.iterdir():
        if m := u.SEG_RE.match(d.name):
            try:
                changed = (d / "rlog.zst").stat().st_mtime
            except OSError:
                continue
            out.append((m[1], int(m[2]), d))
            newest = max(newest, changed)
    return sorted(out), newest


RETRY = 600.  # 서버가 받지 않으면 10분 쉰다.
_wait = 0.


def scan_extra(u, limit: int = 20) -> int:
    """아직 올리지 않은 조각을 오래된 것부터 처리한다(오래된 로그가 먼저 지워진다). 올린 수를 돌려준다."""
    global _wait
    if time.monotonic() < _wait:
        return 0
    segs, newest = logs(u)
    if not segs or driving(u, newest):
        return 0
    _, url, token = u.load_upload_config()
    if not token:
        return 0
    with sqlite3.connect(u.STATE_DB, timeout=15) as db:
        db.execute("CREATE TABLE IF NOT EXISTS extra_state (route_id TEXT PRIMARY KEY, seg_num INTEGER, state TEXT)")
        done = {k for k, in db.execute("SELECT seg_key FROM uploaded_files WHERE file_kind='ext.json'")}
    sent = 0
    for route, seg, d in segs:
        if d.name in done:
            continue
        if sent >= limit or driving(u, logs(u)[1]):
            break
        with sqlite3.connect(u.STATE_DB, timeout=15) as db:
            last = db.execute("SELECT seg_num, state FROM extra_state WHERE route_id=?", (route,)).fetchone()
        state = last[1] if last and last[0] == seg - 1 else ""
        try:
            p = subprocess.run([sys.executable, str(Path(__file__).resolve()), str(d / "rlog.zst"), str(int(bool(state) or seg == 0))],
                               input=state.encode(), capture_output=True, timeout=180, preexec_fn=(lambda: os.nice(19)) if os.name == "posix" else None)
            got = json.loads(p.stdout) if p.returncode == 0 else None
        except (subprocess.TimeoutExpired, ValueError):
            got = None
        if got and got["table"]:
            body = gzip.compress(json.dumps(got["table"], separators=(",", ":")).encode(), 6)
            if not u.post_bytes(url, token, {"target": "segment", "route": route, "seg": str(seg), "file": "ext.json"}, body, "application/json"):
                _wait = time.monotonic() + RETRY
                break
            sent += 1
        if got:
            with sqlite3.connect(u.STATE_DB, timeout=15) as db:
                db.execute("INSERT OR REPLACE INTO extra_state VALUES (?,?,?)", (route, seg, json.dumps(got["state"])))
        else:
            print(f"[EXT_ERR] {d.name}", flush=True)
        u.mark_uploaded(d.name, "ext.json")  # 깨진 로그도 다시 시도하지 않는다.
    return sent


def main() -> None:
    sys.path.insert(0, "/data/openpilot")
    from openpilot.tools.lib.logreader import LogReader
    state = sys.stdin.read()
    table, after = extract(LogReader(sys.argv[1]), json.loads(state) if state else None, sys.argv[2] == "1")
    json.dump({"table": table, "state": after}, sys.stdout, separators=(",", ":"))


if __name__ == "__main__":
    main()
