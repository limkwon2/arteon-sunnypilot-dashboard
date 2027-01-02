"""Consumables of the Arteon, kept in the Carrot HA vehicle journal.

The journal is the only place the intervals and replacements are stored, so the journal screen, both Arteon
dashboards and the alert always use the same values. `consumables_config.json` is read once to bring the
settings used before; after that it is left untouched as a backup.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import logging
import math
from pathlib import Path
import threading
from typing import Any

_LOGGER = logging.getLogger(__name__)
KST = timezone(timedelta(hours=9))

# id, name, icon of the journal, km, months, tracked from the start
DEFAULTS: tuple[tuple[str, str, str, int, int, bool], ...] = (
    ("engine_oil", "엔진오일 교환", "oil", 10000, 12, True),
    ("fuel_filter", "연료필터", "fuel", 30000, 24, True),
    ("dsg_oil", "DSG 미션오일", "gear", 60000, 48, True),
    ("cabin_filter", "에어컨 필터 (항균)", "filter", 15000, 12, True),
    ("tires", "타이어", "tire", 50000, 36, True),
    ("wiper", "와이퍼 블레이드", "wiper", 20000, 12, True),
    ("brake_pad_front", "브레이크 패드 (앞)", "brake", 40000, 36, True),
    ("brake_fluid", "브레이크 오일", "brakeoil", 40000, 24, True),
    ("drive_belt", "구동벨트 · 워터펌프", "belt", 80000, 60, True),
    ("adblue", "요소수", "fuel", 12000, 12, False),
)
COLUMNS = ("id", "name", "icon", "interval_months", "interval_km", "start_date", "start_odometer_km")


class Unavailable(Exception):
    """The journal is not loaded yet, or Carrot HA is too old to keep consumables."""


def _parts():
    try:
        from custom_components.carrot_ha.vehicle_journal import parts
    except ImportError as error:
        raise Unavailable("차계부를 사용할 수 없어요.") from error
    return parts


def _read_json(path: Path) -> dict[str, Any]:
    try:
        found = json.loads(path.read_text(encoding="utf-8"))
        return found if isinstance(found, dict) else {}
    except (OSError, ValueError):
        return {}


def _write_json(path: Path, value: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def _number(value: Any) -> float:
    try:
        return float(value)
    except (TypeError, ValueError) as error:
        raise ValueError("숫자를 확인해 주세요.") from error


def _whole(value: Any, limit: int) -> int | None:
    """Empty and zero both mean that this limit is not used."""
    if value in (None, ""):
        return None
    number = _number(value)
    if not math.isfinite(number) or not 0 <= number <= limit:
        raise ValueError("숫자 범위를 확인해 주세요.")
    return round(number) or None


class Consumables:
    def __init__(self, data_dir: Path) -> None:
        self.config = data_dir / "consumables_config.json"
        self.linked = data_dir / "consumables_linked.json"
        self.last = data_dir / "consumables_last.json"
        self.alerts = data_dir / "consumables_alert_state.json"
        self.state = data_dir / "live" / "state.json"
        self.lock = threading.RLock()

    def odometer(self) -> float | None:
        value = (_read_json(self.state).get("values") or {}).get("odometer_km")
        try:
            value = round(float(value), 1)
        except (TypeError, ValueError):
            return None
        return value if math.isfinite(value) and value > 0 else None

    def _view(self, journal) -> dict[str, Any]:
        if journal is None:
            raise Unavailable("차계부를 아직 불러오지 못했어요.")
        parts = _parts()
        if not self.linked.exists():
            self._link(parts, journal)
        return parts.view(journal, self.odometer())

    def _link(self, parts, journal) -> None:
        """Bring the settings used so far into the journal, once. Saved records already use the same ids."""
        found = _read_json(self.config).get("items")
        items = found if isinstance(found, dict) else {}
        before = parts.view(journal)
        known = {part["id"] for part in before["parts"] + before["retired"]}
        names = {part["name"] for part in before["parts"]}
        added = []
        for key, name, icon, distance, months, enabled in DEFAULTS:
            if key in known or name in names:
                continue
            row = items.get(key) if isinstance(items.get(key), dict) else {}
            try:
                value = {"id": key, "name": name, "icon": icon,
                         "interval_km": _whole(row.get("interval_km", distance), 1000000),
                         "interval_months": _whole(row.get("interval_months", months), 600)}
            except ValueError:
                value = {"id": key, "name": name, "icon": icon, "interval_km": distance, "interval_months": months}
            if not value["interval_km"] and not value["interval_months"]:
                value.update(interval_km=distance, interval_months=months)
                enabled = False
            else:
                enabled = bool(row.get("enabled", enabled))
            parts.save(journal, [value], create_ids=True)
            added.append(key)
            baseline = row.get("baseline_odo_km")
            if isinstance(baseline, (int, float)) and math.isfinite(baseline) and baseline > 0:
                part = next(p for p in parts.view(journal)["parts"] if p["id"] == key)
                parts.save(journal, [self._with_baseline(part, float(baseline))])
            if not enabled:
                parts.save(journal, [], [key])
        _write_json(self.linked, {"linked_at": datetime.now(KST).isoformat(timespec="seconds"), "added": added})
        _LOGGER.info("Arteon consumables are now kept in the vehicle journal (%d added)", len(added))

    @staticmethod
    def _with_baseline(part: dict[str, Any], value: float | None) -> dict[str, Any]:
        """The odometer typed for the last replacement. It belongs to that replacement only, so a newer one takes over."""
        row = {key: part[key] for key in COLUMNS}
        last = part["last"]
        if value is None:
            row["start_odometer_km"] = None
            if last and last["source"] == "record" and last["date"] == row["start_date"]:
                row["start_date"] = None
        else:
            row.update(start_date=last["date"] if last else None, start_odometer_km=value)
        return row

    @staticmethod
    def _baseline(part: dict[str, Any]) -> float | None:
        last = part.get("last")
        return part["start_odometer_km"] if last and last["date"] == part["start_date"] else None

    def _result(self, view: dict[str, Any]) -> dict[str, Any]:
        items = []
        for part in view["parts"]:
            last = part["last"] or {}
            items.append({
                "id": part["id"], "name": part["name"], "icon": part["icon"], "enabled": True,
                "interval_km": part["interval_km"] or 0, "interval_months": part["interval_months"] or 0,
                "last_date": last.get("date"), "last_odo_km": last.get("odometer_km"),
                "journal_odo_km": last.get("recorded_km", last.get("odometer_km")) if last.get("source") == "record" else None,
                "baseline_odo_km": self._baseline(part),
                "last_location": last.get("place") or "", "last_memo": last.get("memo") or "",
                "used_km": part["used_km"], "elapsed_months": part["used_months"],
                "days_left": part["days_left"], "days_total": part["days_total"], "used_ratio": part["ratio"],
            })
        names = {item["name"] for item in items}
        for part in view["retired"]:
            if part["name"] in names:
                continue
            names.add(part["name"])
            items.append({
                "id": part["id"], "name": part["name"], "icon": part["icon"], "enabled": False,
                "interval_km": part["interval_km"] or 0, "interval_months": part["interval_months"] or 0,
                "last_date": None, "last_odo_km": None, "journal_odo_km": None, "baseline_odo_km": part["start_odometer_km"],
                "last_location": "", "last_memo": "", "used_km": None, "elapsed_months": None, "days_left": None, "days_total": None, "used_ratio": None,
            })
        order = {row[0]: index for index, row in enumerate(DEFAULTS)}
        items.sort(key=lambda item: order.get(item["id"], len(order)))
        return {"current_odo_km": view["odometer"]["km"], "items": items,
                "updated_at": datetime.now(KST).isoformat(timespec="seconds")}

    def load(self, journal) -> dict[str, Any]:
        """Current values. While Home Assistant is starting, the last known ones are shown."""
        with self.lock:
            try:
                result = self._result(self._view(journal))
            except Unavailable:
                last = _read_json(self.last)
                if not last:
                    raise
                return last
            _write_json(self.last, result)
            return result

    def save(self, journal, payload: dict[str, Any]) -> dict[str, Any]:
        """Only what differs is written, so an older page cannot undo a change made in the journal since."""
        rows = payload.get("items")
        if not isinstance(rows, dict):
            raise ValueError("소모품 항목을 확인해 주세요.")
        with self.lock:
            view = self._view(journal)
            parts = _parts()
            active = {part["id"]: part for part in view["parts"]}
            retired = {part["id"]: part for part in view["retired"]}
            change, remove = [], []
            for key, row in rows.items():
                part = active.get(key) or retired.get(key)
                if part is None or not isinstance(row, dict):
                    continue
                enabled = bool(row.get("enabled", key in active))
                value = {name: part[name] for name in COLUMNS}
                if "baseline_odo_km" in row:
                    typed = row["baseline_odo_km"]
                    typed = None if typed in (None, "") else _number(typed)
                    if typed is not None and (not math.isfinite(typed) or not 0 < typed <= 10000000):
                        raise ValueError("교체한 주행거리를 확인해 주세요.")
                    if key in active and typed != self._baseline(part):
                        value = self._with_baseline(part, typed)
                    elif key in retired and typed != part["start_odometer_km"]:
                        value["start_odometer_km"] = typed
                if "interval_km" in row:
                    value["interval_km"] = _whole(row["interval_km"], 1000000)
                if "interval_months" in row:
                    value["interval_months"] = _whole(row["interval_months"], 600)
                if not value["interval_km"] and not value["interval_months"]:
                    raise ValueError(f"{part['name']}: 기간이나 거리 중 하나는 적어 주세요.")
                if any(value[name] != part[name] for name in COLUMNS) or (enabled and key in retired):
                    change.append(value)
                if not enabled and (key in active or change and change[-1] is value):
                    remove.append(key)
            if change:
                parts.save(journal, change)
            if remove:
                parts.save(journal, [], remove)
            return self.load(journal)

    def due(self, journal, threshold: float, cooldown_days: int, force: bool) -> tuple[list[dict[str, Any]], bool]:
        """Consumables to announce now, and whether any is over the threshold at all."""
        with self.lock:
            data = self._result(self._view(journal))
            before = _read_json(self.alerts)
            state = dict(before)
            today = datetime.now(KST).date()
            lines, over = [], False
            for item in data["items"]:
                percent = item["used_ratio"] * 100 if item["enabled"] and item["used_ratio"] is not None else None
                if percent is None or percent < threshold:
                    # Replaced or turned off: the next time counts as new.
                    state.pop(item["id"], None)
                    continue
                over = True
                old = state.get(item["id"]) if isinstance(state.get(item["id"]), dict) else {}
                try:
                    rested = (today - datetime.strptime(old["last_date"], "%Y-%m-%d").date()).days >= cooldown_days
                except (KeyError, TypeError, ValueError):
                    rested = True
                if not (force or rested or float(old.get("last_pct") or 0) < 100 <= percent):
                    continue
                lines.append({"id": item["id"], "name": item["name"], "pct": math.floor(percent), "detail": self._detail(item)})
                state[item["id"]] = {"last_date": today.isoformat(), "last_pct": round(percent, 1)}
            if state != before:
                _write_json(self.alerts, state)
            return lines, over

    @staticmethod
    def _detail(item: dict[str, Any]) -> str:
        """The limit that is reached first, in words."""
        choices = []
        if item["interval_km"] and item["used_km"] is not None:
            left = item["interval_km"] - item["used_km"]
            choices.append((item["used_km"] / item["interval_km"],
                            f"{item['used_km']:,}/{item['interval_km']:,} km" + (f" ({left:,} km 남음)" if left > 0 else f" (+{-left:,} km 초과)")))
        if item["interval_months"] and item["days_left"] is not None:
            left = item["days_left"]
            by_km = choices and choices[0][0] >= item["used_ratio"]
            choices.append((0 if by_km else item["used_ratio"],
                            f"{item['elapsed_months']}/{item['interval_months']}개월" + (f" ({left:,}일 남음)" if left > 0 else f" (+{-left:,}일 초과)")))
        return max(choices)[1] if choices else ""
