"""python3 test_mqb_extra.py [vw_mqb.dbc]"""
import os, re, sys, unittest
from pathlib import Path
import mqb_extra as m
DBC = Path(os.getenv("VW_MQB_DBC", "/data/openpilot/opendbc_repo/opendbc/dbc/vw_mqb.dbc"))

def frame(addr, **raw):
    v = 0
    for k, x in raw.items():
        _, s, n, *_ = m.SIGNALS[addr][k]; assert x < 1 << n; v |= x << s
    return v.to_bytes(8, "little")

class T(unittest.TestCase):
    def test_dbc(self):
        self.assertTrue(DBC.exists(), DBC)
        box = {int(h.split()[0]): h for h in DBC.read_text(errors="ignore").split("\nBO_ ")[1:]}
        for a, sig in m.SIGNALS.items():
            for k, (name, s, n, f, o, top) in sig.items():
                g = re.search(rf"SG_ {name} : (\d+)\|(\d+)@1\+ \(([^,]+),([^)]+)\)", box[a]); self.assertTrue(g, name)
                self.assertEqual((int(g[1]), int(g[2]), float(g[3]), float(g[4])), (s, n, f, o), name); self.assertLess(top, 1 << n)
    def test_wheels_and_invalid(self):
        x = m.MqbExtra(); x.feed(1, 1, 0xB2, frame(0xB2, wheel_fl_kph=8000, wheel_fr_kph=65535)); r = dict(zip(m.COLS, x.row(1)))
        self.assertEqual((r["wheel_fl_kph"], r["wheel_fr_kph"], r["abs"]), (60, None, None))
    def test_latch_once(self):
        x = m.MqbExtra(); x.feed(1, 1, 0xFD, frame(0xFD, abs=1)); x.feed(1.02, 1, 0xFD, frame(0xFD)); i = m.COLS.index("abs")
        self.assertEqual([x.row(1.1)[i], x.row(1.3)[i]], [1, 0]); self.assertIsNone(x.row(3)[i])
    def test_bus(self):
        x = m.MqbExtra(); i = m.COLS.index("epb_kn"); x.feed(1, 1, 0x104, frame(0x104, epb_kn=17)); x.feed(1.1, 0, 0x104, frame(0x104)); self.assertEqual(x.row(1.1)[i], 17)
        x.feed(2.5, 0, 0x104, frame(0x104, epb_kn=3)); self.assertEqual(x.row(2.5)[i], 3); x.feed(2.6, 130, 0x104, frame(0x104, epb_kn=9)); self.assertEqual(x.row(2.6)[i], 3)
    def test_gear_and_slip(self):
        x = m.MqbExtra(); c = m.COLS.index
        def go(t, lever, gear, k, inp=1400, dt=.01):
            x.feed(t, 1, 0xAD, frame(0xAD, lever=lever, gear_target=gear, clutch=k)); x.feed(t, 1, 0xA8, frame(0xA8, engine_rpm=6000)); x.feed(t + dt, 1, 0x12D, frame(0x12D, input_rpm=inp)); return x.row(t + dt)
        r = go(1, 8, 4, 2); self.assertEqual((r[c("gear_target")], r[c("clutch")], r[c("clutch_slip_rpm")]), (4, 1, 100))
        self.assertEqual(go(2, 6, 8, 4)[c("gear_target")], -1); self.assertEqual(go(3, 5, 0, 0)[c("gear_target")], 0)
        self.assertIsNone(go(4, 8, 1, 0)[c("clutch_slip_rpm")]); self.assertIsNone(go(5, 8, 1, 4, 16382)[c("clutch_slip_rpm")]); self.assertIsNone(go(6, 8, 1, 4, 1400, .2)[c("clutch_slip_rpm")])
    def test_engine_off_torque(self):
        x = m.MqbExtra(); x.feed(1, 1, 0xA8, frame(0xA8, torque_limit_nm=509, torque_avail_nm=1018)); r = dict(zip(m.COLS, x.row(1))); self.assertIsNone(r["torque_limit_nm"]); self.assertIsNone(r["torque_avail_nm"])
    def test_extract(self):
        import json; from types import SimpleNamespace as N
        ev = lambda t, **f: N(which=lambda: "can", logMonoTime=round(t * 1e9), can=[N(src=1, address=int(a[1:], 16), dat=frame(int(a[1:], 16), **v)) for a, v in f.items()])
        def drive(a, b): return [ev(t / 100, a0A8=dict(engine_rpm=4000), a107=dict(fuel_raw=t * 10 % 32768, fuel_over=int(t * 10 >= 32768)), a0B2=dict(wheel_fl_kph=t)) for t in range(a, b)]
        f, w = m.COLS.index("fuel_used_ml"), m.COLS.index("wheel_fl_kph")
        one, st = m.extract(drive(100, 6100)); two, _ = m.extract(drive(6100, 12100), json.loads(json.dumps(st)))
        self.assertEqual((len(one["rows"]), one["rows"][0][w], one["rows"][50][w]), (301, .75, round(1100 * .0075, 2)))
        self.assertAlmostEqual(one["rows"][-1][f], 59.99, 2); self.assertAlmostEqual(two["rows"][0][f], 60, 2); self.assertAlmostEqual(two["rows"][-1][f], 119.99, 2)
        cut, _ = m.extract(drive(6100, 12100), None, False); self.assertIsNone(cut["rows"][-1][f]); self.assertIsNotNone(cut["rows"][-1][w]); self.assertIsNone(m.extract([])[0])
class More(unittest.TestCase):
    def test_fuel(self):
        x = m.MqbExtra(); i = m.COLS.index("fuel_used_ml")
        def go(t, raw, over): x.feed(t, 1, 0x107, frame(0x107, fuel_raw=raw, fuel_over=over)); return x.row(t)[i]
        self.assertEqual([go(1, 32000, 0), go(1.1, 32700, 0), go(1.2, 232, 1), go(1.3, 1232, 1)], [0, .7, 1, 2])  # 한 바퀴 넘어감
        self.assertEqual([go(1.4, 0, 0), go(1.5, 500, 0)], [2, 2.5])  # 재시동
        self.assertEqual([go(9, 9000, 0), go(9.1, 9100, 0)], [2.5, 2.6])  # 오래 끊김
    def test_lamps(self):
        x = m.MqbExtra(); i = m.COLS.index("warn_lamps"); self.assertIsNone(x.row(1)[i]); x.feed(1, 1, 0x30B, frame(0x30B, lamp_abs=1, lamp_fuel=1)); x.feed(1, 1, 0x3C7, frame(0x3C7, lamp_engine=1))
        r = x.row(1)[i]; self.assertEqual([m.LAMPS[b] for b in range(12) if r >> b & 1], ["lamp_abs", "lamp_fuel", "lamp_engine"])
    def test_none_values(self):
        x = m.MqbExtra(); x.feed(1, 1, 0xAD, frame(0xAD, lever=8)); x.feed(1, 1, 0x365, frame(0x365)); r = dict(zip(m.COLS, x.row(1))); self.assertIsNone(r["gear_ratio"]); self.assertIsNone(r["charge_target_v"])
class Later(unittest.TestCase):
    def at(self, x, t, **f):
        for a, v in f.items(): x.feed(t, 0 if a == "a09F" else 1, int(a[1:], 16), frame(int(a[1:], 16), **v))
        return dict(zip(m.COLS, x.row(t)))
    def test_sign(self):
        r = self.at(m.MqbExtra(), 1, a09F=dict(steer_cnm=150, steer_right=1), a101=dict(yaw_abs=1234), a0A7=dict(drag_torque_nm=469)); self.assertEqual((r["steer_torque_nm"], r["yaw_dps"], r["drag_torque_nm"]), (-1.5, 12.34, -40))
        r = self.at(m.MqbExtra(), 1, a09F=dict(steer_cnm=150, steer_bad=1), a101=dict(yaw_abs=12, yaw_bad=1)); self.assertEqual((r["steer_torque_nm"], r["yaw_dps"]), (None, None))
    def test_body(self):
        x = m.MqbExtra(); x.val["volt"] = (1, 13.4); r = self.at(x, 1, a65F=dict(slope_pct=130), a6B7=dict(outside_c=116), a6B8=dict(fuel_l=4010)); self.assertEqual((r["slope_pct"], r["outside_c"], r["fuel_l"], r["volt"]), (2.4, 8, 40.1, 13.4))
        r = self.at(x, 2, a65F=dict(slope_pct=130, slope_bad=1), a6B7=dict(outside_c=116, outside_bad=1)); self.assertEqual((r["slope_pct"], r["outside_c"]), (None, None)); self.assertIsNone(x.row(9)[m.COLS.index("volt")])
    def test_auto_stop(self):
        x = m.MqbExtra(); go = lambda t, on, lever: self.at(x, t, a3BE=dict(engine_on=on), a0AD=dict(lever=lever))["auto_stop"]
        self.assertEqual([go(1, 0, 5), go(2, 1, 5), go(3, 1, 8), go(4, 0, 8), go(5, 0, 5), go(6, 1, 8), go(7, 1, 5), go(8, 0, 5)], [0, 0, 0, 1, 1, 0, 0, 0])
    def test_tires(self):
        x = m.MqbExtra(); W = dict(wheel_fl_kph=12024, wheel_fr_kph=12000, wheel_rl_kph=12000, wheel_rr_kph=12000)
        for i in range(160): r = self.at(x, i / 5, a0B2=W, a101=dict(yaw_abs=500 if i < 5 else 10)); self.assertEqual(r["tire_front_pct"] is None, i < 154)
        self.assertEqual((r["tire_front_pct"], r["tire_rear_pct"]), (.2, 0)); x.reset_trip(); self.assertIsNone(x.row(32)[m.COLS.index("tire_front_pct")])
if __name__ == "__main__": unittest.main()
