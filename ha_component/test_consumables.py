"""소모품이 차계부와 같은 값을 쓰는지 확인한다. 값은 모두 지어낸 것이다.

실행: python ha_component/test_consumables.py (옆 폴더에 carrot-ha 저장소가 있어야 한다. 다른 곳이면 CARROT_HA_ROOT)
"""
from datetime import datetime, timedelta
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import types
import unittest
from uuid import uuid4

HERE = Path(__file__).resolve().parent
CARROT = Path(os.environ.get("CARROT_HA_ROOT", HERE.parents[1] / "carrot-ha"))
for name, folder in (("custom_components", CARROT / "custom_components"), ("custom_components.carrot_ha", CARROT / "custom_components/carrot_ha")):
    package = types.ModuleType(name)
    package.__path__ = [str(folder)]
    sys.modules[name] = package
spec = importlib.util.spec_from_file_location("consumables", HERE / "sunnypilot_arteon/consumables.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
from custom_components.carrot_ha.vehicle_journal import parts  # noqa: E402
from custom_components.carrot_ha.vehicle_journal.store import Journal  # noqa: E402


def ago(days):
    return (datetime.now(module.KST).date() - timedelta(days=days)).isoformat()


class ConsumablesTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)
        (self.dir / "live").mkdir()
        self.drive(50000)
        self.journal = Journal(self.dir / "j.sqlite3", "entry", "car", "Asia/Seoul")
        self.c = module.Consumables(self.dir)

    def drive(self, km):
        (self.dir / "live/state.json").write_text(json.dumps({"values": {"odometer_km": km}}), encoding="utf-8")

    def config(self, **items):
        (self.dir / "consumables_config.json").write_text(json.dumps({"items": items}), encoding="utf-8")

    def record(self, days, tags, odometer=None):
        payload = dict(kind="expense", date=ago(days), category="maintenance", actual_krw=1000, memo="", consumable_tags=tags)
        if odometer:
            payload["odometer_km"] = odometer
        self.journal.save_manual(str(uuid4()), 0, payload)

    def item(self, key, data=None):
        return next(i for i in (data or self.c.load(self.journal))["items"] if i["id"] == key)

    def test_earlier_settings_move_once(self):
        self.record(100, ["engine_oil"], 40000)
        self.record(50, ["wiper"])
        self.config(engine_oil=dict(enabled=True, interval_km=12000, interval_months=10, baseline_odo_km=41000),
                    wiper=dict(enabled=True, interval_km=20000, interval_months=12, baseline_odo_km=45000),
                    adblue=dict(enabled=False, interval_km=9000, interval_months=12, baseline_odo_km=30000))
        oil = self.item("engine_oil")
        self.assertEqual([oil[k] for k in ("interval_km", "interval_months", "last_odo_km", "journal_odo_km", "baseline_odo_km", "used_km")], [12000, 10, 41000, 40000, 41000, 9000])
        self.assertEqual(self.item("wiper")["used_km"], 5000)
        off = self.item("adblue")
        self.assertEqual([off[k] for k in ("enabled", "interval_km", "baseline_odo_km")], [False, 9000, 30000])
        self.assertEqual(len(self.c.load(self.journal)["items"]), 10)
        parts.save(self.journal, [], ["tires"])
        self.assertFalse(self.item("tires")["enabled"])
        self.assertEqual(len(parts.view(self.journal)["parts"]), 8)

    def test_changes_go_both_ways(self):
        self.c.load(self.journal)
        self.c.save(self.journal, {"items": {"tires": {"interval_km": 45000, "interval_months": 30}}})
        tire = next(p for p in parts.view(self.journal)["parts"] if p["id"] == "tires")
        self.assertEqual((tire["interval_km"], tire["interval_months"]), (45000, 30))
        parts.save(self.journal, [{**{k: tire[k] for k in module.COLUMNS}, "interval_km": 48000}, {"name": "하이패스 배터리", "interval_months": 24}])
        data = self.c.load(self.journal)
        self.assertEqual(self.item("tires", data)["interval_km"], 48000)
        self.assertEqual(data["items"][-1]["name"], "하이패스 배터리")

    def test_off_and_on_keeps_values(self):
        self.c.load(self.journal)
        self.record(30, ["tires"], 49000)
        data = self.c.save(self.journal, {"items": {"tires": {"enabled": False, "interval_km": 40000}}})
        self.assertEqual((self.item("tires", data)["enabled"], self.item("tires", data)["interval_km"]), (False, 40000))
        data = self.c.save(self.journal, {"items": {"tires": {"enabled": True}}})
        self.assertEqual((self.item("tires", data)["enabled"], self.item("tires", data)["used_km"]), (True, 1000))

    def test_newer_replacement_wins_over_typed_odometer(self):
        self.c.load(self.journal)
        self.record(100, ["tires"], 40000)
        self.assertEqual(self.item("tires", self.c.save(self.journal, {"items": {"tires": {"baseline_odo_km": 41000}}}))["used_km"], 9000)
        self.record(5, ["tires"], 49500)
        tire = self.item("tires")
        self.assertEqual((tire["used_km"], tire["baseline_odo_km"]), (500, None))

    def test_clearing_typed_odometer_returns_to_the_record(self):
        self.c.load(self.journal)
        self.record(100, ["tires"], 40000)
        self.c.save(self.journal, {"items": {"tires": {"baseline_odo_km": 41000}}})
        tire = self.item("tires", self.c.save(self.journal, {"items": {"tires": {"baseline_odo_km": None}}}))
        self.assertEqual((tire["used_km"], tire["baseline_odo_km"], tire["last_date"]), (10000, None, ago(100)))

    def test_wrong_input_changes_nothing(self):
        before = self.c.load(self.journal)["items"]
        for bad in ({"interval_km": 0, "interval_months": 0}, {"interval_km": -1}, {"baseline_odo_km": -5}, {"interval_km": "abc"}):
            with self.assertRaises(ValueError, msg=bad):
                self.c.save(self.journal, {"items": {"wiper": {"interval_km": 1}, "tires": bad}})
        self.assertEqual(self.c.load(self.journal)["items"], before)

    def test_alert_uses_time_as_well_as_distance(self):
        self.c.load(self.journal)
        self.record(400, ["cabin_filter"], 49000)
        due, over = self.c.due(self.journal, 95, 7, False)
        self.assertEqual([d["id"] for d in due], ["cabin_filter"])
        self.assertIn("개월", due[0]["detail"])
        self.assertIn("초과", due[0]["detail"])
        self.assertEqual(self.c.due(self.journal, 95, 7, False), ([], True))
        self.assertEqual(len(self.c.due(self.journal, 95, 7, True)[0]), 1)
        self.record(1, ["cabin_filter"], 49900)
        self.assertEqual(self.c.due(self.journal, 95, 7, False), ([], False))
        self.drive(80000)
        due = self.c.due(self.journal, 95, 7, False)[0]
        self.assertIn("km 초과", due[0]["detail"])

    def test_alert_repeats_when_the_interval_is_reached(self):
        self.c.load(self.journal)
        self.record(10, ["cabin_filter"], 40000)
        self.drive(54500)
        self.assertEqual(self.c.due(self.journal, 95, 7, False)[0][0]["pct"], 96)
        self.drive(54600)
        self.assertEqual(self.c.due(self.journal, 95, 7, False)[0], [])
        self.drive(55000)
        self.assertEqual(self.c.due(self.journal, 95, 7, False)[0][0]["pct"], 100)

    def test_without_the_journal_the_last_values_are_shown_and_nothing_is_saved(self):
        with self.assertRaises(module.Unavailable):
            self.c.load(None)
        shown = self.c.load(self.journal)
        self.assertEqual(self.c.load(None), shown)
        with self.assertRaises(module.Unavailable):
            self.c.save(None, {"items": {}})
        with self.assertRaises(module.Unavailable):
            self.c.due(None, 95, 7, False)


if __name__ == "__main__":
    unittest.main()
