"""Compute all-time and per-day openpilot usage statistics from trips.json and media/*.hud.json*."""
from __future__ import annotations

import glob
import gzip
import json
import os
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

KST = timezone(timedelta(hours=9))

_CACHE_MEM: dict[str, Any] = {"ts": 0.0, "data": None}


def _parse_hud_segment(fpath: str) -> dict[str, Any]:
    raw = gzip.open(fpath, "rb").read() if fpath.endswith(".gz") else Path(fpath).read_bytes()
    rows = json.loads(raw)
    if not isinstance(rows, list) or not rows:
        return {
            "v": 4, "total_m": 0.0, "assist_m": 0.0, "total_s": 0.0, "assist_s": 0.0, "override_s": 0.0, "disengagements": 0, "steer_overrides": 0, "gas_overrides": 0,
            "best_m": 0.0, "best_t0": 0.0, "best_t1": 0.0,
            "head_m": 0.0, "head_t1": 0.0, "tail_m": 0.0, "tail_t0": 0.0,
            "all_assisted": False, "end_t": 0.0,
        }

    total_m = 0.0
    assist_m = 0.0
    total_s = 0.0
    assist_s = 0.0
    override_s = 0.0
    disengagements = 0
    cur_streak_m = 0.0
    cur_t0 = 0.0
    best_m = 0.0
    best_t0 = 0.0
    best_t1 = 0.0
    prev_t: float | None = None
    prev_assisted = False
    steer_overrides = 0
    gas_overrides = 0
    prev_steer_ov = False
    prev_gas_ov = False

    saw_unassisted = False
    head_m = 0.0
    head_t1 = 0.0
    end_t = 0.0

    for r in rows:
        if not isinstance(r, list) or len(r) < 2:
            continue
        t = r[0]
        v_kph = r[1]
        if not isinstance(t, (int, float)):
            continue
        t_f = float(t)
        end_t = t_f
        dt = (t_f - prev_t) if prev_t is not None else 0.0
        if dt < 0 or dt > 1.0:
            dt = 0.0
        prev_t = t_f

        v_ms = (float(v_kph) / 3.6) if isinstance(v_kph, (int, float)) and v_kph > 0 else 0.0
        dm = v_ms * dt
        total_m += dm
        total_s += dt

        meta = r[17] if len(r) > 17 and isinstance(r[17], dict) else {}
        if v_kph is None and "mads" not in meta and "enabled" not in meta and "state" not in meta:
            continue
        mads = meta.get("mads") if isinstance(meta.get("mads"), dict) else {}
        if mads.get("available"):
            assisted = bool(mads.get("enabled") and mads.get("state") != "paused")
        else:
            st = str(meta.get("state") or "")
            assisted = bool(meta.get("enabled")) or st in ("lat_only", "engaged", "enabled")

        if assisted:
            assist_m += dm
            assist_s += dt
            if not saw_unassisted:
                head_m += dm
                head_t1 = t_f
            if not prev_assisted:
                cur_t0 = t_f
                cur_streak_m = 0.0
            cur_streak_m += dm
            if cur_streak_m > best_m:
                best_m = cur_streak_m
                best_t0 = cur_t0
                best_t1 = t_f
        else:
            saw_unassisted = True
            if prev_assisted and cur_streak_m >= 50.0:
                disengagements += 1
            cur_streak_m = 0.0
        at = str(meta.get("alertType") or "")
        is_gas_ov = assisted and (at == "gasPressedOverride/overrideLongitudinal" or bool(meta.get("longOverride")))
        is_steer_ov = assisted and (at == "steerOverride/overrideLateral" or ((str(meta.get("state") or "") == "overriding" or str(mads.get("state") or "") == "overriding") and not is_gas_ov))
        if is_steer_ov or is_gas_ov:
            override_s += dt
        if is_steer_ov and not prev_steer_ov:
            steer_overrides += 1
        if is_gas_ov and not prev_gas_ov:
            gas_overrides += 1
        prev_steer_ov = is_steer_ov
        prev_gas_ov = is_gas_ov
        prev_assisted = assisted

    all_assisted = (not saw_unassisted) and prev_assisted
    tail_m = cur_streak_m if prev_assisted else 0.0
    tail_t0 = cur_t0 if prev_assisted else end_t

    return {
        "v": 4,
        "total_m": round(total_m, 2),
        "assist_m": round(assist_m, 2),
        "total_s": round(total_s, 2),
        "assist_s": round(assist_s, 2),
        "override_s": round(override_s, 2),
        "disengagements": disengagements,
        "steer_overrides": steer_overrides,
        "gas_overrides": gas_overrides,
        "best_m": round(best_m, 2),
        "best_t0": round(best_t0, 2),
        "best_t1": round(best_t1, 2),
        "head_m": round(head_m, 2),
        "head_t1": round(head_t1, 2),
        "tail_m": round(tail_m, 2),
        "tail_t0": round(tail_t0, 2),
        "all_assisted": all_assisted,
        "end_t": round(end_t, 2),
    }


def compute_assist_summary_sync(trips_path: Path, media_dir: Path, cache_path: Path, force: bool = False) -> dict[str, Any]:
    now = time.time()
    if not force and _CACHE_MEM["data"] is not None and (now - _CACHE_MEM["ts"]) < 60.0:
        return _CACHE_MEM["data"]

    seg_cache: dict[str, Any] = {}
    if cache_path.exists():
        try:
            seg_cache = json.loads(cache_path.read_text(encoding="utf-8"))
        except Exception:
            seg_cache = {}

    raw_trips = []
    if trips_path.exists():
        try:
            raw_trips = json.loads(trips_path.read_text(encoding="utf-8"))
        except Exception:
            raw_trips = []

    hud_by_prefix: dict[str, list[tuple[int, str]]] = {}
    for fp in glob.glob(str(media_dir / "*.hud.json*")):
        bn = os.path.basename(fp)
        prefix = bn.split("_", 1)[0]
        seg_part = bn.split("_", 1)[1].split(".", 1)[0] if "_" in bn else "0"
        try:
            seg_idx = int(seg_part)
        except ValueError:
            seg_idx = 0
        hud_by_prefix.setdefault(prefix, []).append((seg_idx, fp))

    for prefix in hud_by_prefix:
        seen_idx: dict[int, str] = {}
        for sidx, fp in sorted(hud_by_prefix[prefix]):
            if sidx not in seen_idx or fp.endswith(".gz"):
                seen_idx[sidx] = fp
        hud_by_prefix[prefix] = sorted(seen_idx.items())

    cache_dirty = False
    day_acc: dict[str, dict[str, Any]] = {}
    month_acc: dict[str, dict[str, Any]] = {}
    total_assist_m = 0.0
    total_manual_m = 0.0
    total_diseng = 0
    total_steer_ov = 0
    total_gas_ov = 0
    trip_count = 0
    earliest_date: str | None = None
    best_streak: dict[str, Any] | None = None

    for item in (raw_trips if isinstance(raw_trips, list) else []):
        t = item.get("data") if isinstance(item, dict) and "data" in item else item
        if not isinstance(t, dict) or not t.get("started_at"):
            continue
        tid = str(t.get("id") or "")
        prefix = tid[:8]
        st_str = str(t["started_at"])
        try:
            dt_start = datetime.fromisoformat(st_str.replace("Z", "+00:00")).astimezone(KST)
        except ValueError:
            continue
        dkey = dt_start.strftime("%Y-%m-%d")
        mkey = dt_start.strftime("%Y-%m")
        if earliest_date is None or dkey < earliest_date:
            earliest_date = dkey
        trip_count += 1

        trip_dist_m = float(t.get("distance_m") or 0.0)
        segs = hud_by_prefix.get(prefix, [])
        t_assist_m = 0.0
        t_hud_total_m = 0.0
        t_diseng = 0
        t_steer_ov = 0
        t_gas_ov = 0
        t_total_s = 0.0
        t_override_s = 0.0
        trip_best: dict[str, Any] | None = None

        carry_m = 0.0
        carry_start: datetime | None = None
        prev_seg_idx: int | None = None

        def _consider_streak(dist_m: float, s_dt: datetime, e_dt: datetime) -> None:
            nonlocal best_streak, trip_best
            if dist_m < 100.0:
                return
            cand = {
                "distance_m": round(dist_m, 1),
                "start_at": s_dt.isoformat(),
                "end_at": e_dt.isoformat(),
                "broken_by_gap": False,
            }
            if trip_best is None or dist_m > trip_best["distance_m"]:
                trip_best = cand
            if best_streak is None or dist_m > best_streak["distance_m"]:
                best_streak = cand

        for seg_idx, fp in segs:
            try:
                st = os.stat(fp)
            except OSError:
                continue
            bn = os.path.basename(fp)
            cached = seg_cache.get(bn)
            if not cached or cached.get("v") != 4 or cached.get("mtime") != st.st_mtime or cached.get("size") != st.st_size:
                try:
                    parsed = _parse_hud_segment(fp)
                except Exception:
                    parsed = {
                        "v": 4, "total_m": 0.0, "assist_m": 0.0, "total_s": 0.0, "assist_s": 0.0, "override_s": 0.0, "disengagements": 0, "steer_overrides": 0, "gas_overrides": 0,
                        "best_m": 0.0, "best_t0": 0.0, "best_t1": 0.0,
                        "head_m": 0.0, "head_t1": 0.0, "tail_m": 0.0, "tail_t0": 0.0,
                        "all_assisted": False, "end_t": 0.0,
                    }
                cached = {"mtime": st.st_mtime, "size": st.st_size, **parsed}
                seg_cache[bn] = cached
                cache_dirty = True

            t_assist_m += float(cached.get("assist_m") or 0.0)
            t_hud_total_m += float(cached.get("total_m") or 0.0)
            t_diseng += int(cached.get("disengagements") or 0)
            t_steer_ov += int(cached.get("steer_overrides") or 0)
            t_gas_ov += int(cached.get("gas_overrides") or 0)
            t_total_s += float(cached.get("total_s") or 0.0)
            t_override_s += float(cached.get("override_s") or 0.0)

            seg_base = dt_start + timedelta(seconds=seg_idx * 60)
            _consider_streak(
                float(cached.get("best_m") or 0.0),
                seg_base + timedelta(seconds=float(cached.get("best_t0") or 0.0)),
                seg_base + timedelta(seconds=float(cached.get("best_t1") or 0.0)),
            )

            # Stitch continuous assisted runs across consecutive segments
            contiguous = (prev_seg_idx is not None and seg_idx == prev_seg_idx + 1)
            head_m = float(cached.get("head_m") or 0.0)
            tail_m = float(cached.get("tail_m") or 0.0)
            all_as = bool(cached.get("all_assisted"))
            if contiguous and carry_m > 0 and carry_start is not None and head_m > 0:
                if all_as:
                    carry_m += float(cached.get("assist_m") or 0.0)
                    _consider_streak(carry_m, carry_start, seg_base + timedelta(seconds=float(cached.get("end_t") or 60.0)))
                else:
                    _consider_streak(carry_m + head_m, carry_start, seg_base + timedelta(seconds=float(cached.get("head_t1") or 0.0)))
                    carry_m = tail_m
                    carry_start = (seg_base + timedelta(seconds=float(cached.get("tail_t0") or 0.0))) if tail_m > 0 else None
            else:
                if all_as:
                    carry_m = float(cached.get("assist_m") or 0.0)
                    carry_start = seg_base
                    _consider_streak(carry_m, carry_start, seg_base + timedelta(seconds=float(cached.get("end_t") or 60.0)))
                else:
                    carry_m = tail_m
                    carry_start = (seg_base + timedelta(seconds=float(cached.get("tail_t0") or 0.0))) if tail_m > 0 else None
            prev_seg_idx = seg_idx

        use_total_m = max(trip_dist_m, t_hud_total_m) if trip_dist_m > 0 else t_hud_total_m
        t_assist_m = min(t_assist_m, use_total_m)
        t_manual_m = max(0.0, use_total_m - t_assist_m)

        total_assist_m += t_assist_m
        total_manual_m += t_manual_m
        total_diseng += t_diseng
        total_steer_ov += t_steer_ov
        total_gas_ov += t_gas_ov

        da = day_acc.setdefault(dkey, {"date": dkey, "assist_m": 0.0, "manual_m": 0.0, "total_s": 0.0, "override_s": 0.0, "trips": 0, "disengagements": 0, "steer_overrides": 0, "gas_overrides": 0, "longest_streak": None})
        da["assist_m"] += t_assist_m
        da["manual_m"] += t_manual_m
        da["trips"] += 1
        da["disengagements"] += t_diseng
        da["steer_overrides"] += t_steer_ov
        da["gas_overrides"] += t_gas_ov
        da["total_s"] += t_total_s
        da["override_s"] += t_override_s
        if trip_best:
            if da["longest_streak"] is None or trip_best["distance_m"] > da["longest_streak"]["distance_m"]:
                da["longest_streak"] = trip_best

        ma = month_acc.setdefault(mkey, {"month": mkey, "assist_m": 0.0, "manual_m": 0.0})
        ma["assist_m"] += t_assist_m
        ma["manual_m"] += t_manual_m

    if cache_dirty:
        try:
            cache_path.write_text(json.dumps(seg_cache, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass

    days_list = []
    active_dates: set[str] = set()
    for dkey in sorted(day_acc):
        d = day_acc[dkey]
        tot = d["assist_m"] + d["manual_m"]
        active = d["assist_m"] >= 1000.0
        if active:
            active_dates.add(dkey)
        days_list.append({
            "date": dkey,
            "assist_m": round(d["assist_m"], 1),
            "manual_m": round(d["manual_m"], 1),
            "ratio": round(d["assist_m"] / tot, 4) if tot > 0 else None,
            "active": active,
            "trips": d["trips"],
            "disengagements": d["disengagements"],
            "steer_overrides": d["steer_overrides"],
            "gas_overrides": d["gas_overrides"],
            "override_s": round(d["override_s"], 1),
            "override_ratio": round(d["override_s"] / d["total_s"], 4) if d["total_s"] > 0 else 0.0,
            "longest_streak": d["longest_streak"],
        })

    best_streak_days = 0
    cur_run = 0
    prev_dt = None
    for dkey in sorted(active_dates):
        dt = datetime.strptime(dkey, "%Y-%m-%d").date()
        if prev_dt is not None and (dt - prev_dt).days == 1:
            cur_run += 1
        else:
            cur_run = 1
        best_streak_days = max(best_streak_days, cur_run)
        prev_dt = dt

    today_d = datetime.now(KST).date()
    current_streak_days = 0
    chk = today_d if today_d.strftime("%Y-%m-%d") in active_dates else (today_d - timedelta(days=1))
    while chk.strftime("%Y-%m-%d") in active_dates:
        current_streak_days += 1
        chk -= timedelta(days=1)

    months_list = []
    for mkey in sorted(month_acc):
        m = month_acc[mkey]
        tot = m["assist_m"] + m["manual_m"]
        months_list.append({
            "month": mkey,
            "assist_m": round(m["assist_m"], 1),
            "manual_m": round(m["manual_m"], 1),
            "ratio": round(m["assist_m"] / tot, 4) if tot > 0 else None,
        })

    grand_total_m = total_assist_m + total_manual_m
    res = {
        "since": earliest_date,
        "trips": trip_count,
        "total": {
            "assist_m": round(total_assist_m, 1),
            "manual_m": round(total_manual_m, 1),
            "ratio": round(total_assist_m / grand_total_m, 4) if grand_total_m > 0 else None,
        },
        "longest_streak": best_streak,
        "disengagements": total_diseng,
        "steer_overrides": total_steer_ov,
        "gas_overrides": total_gas_ov,
        "current_streak_days": current_streak_days,
        "best_streak_days": best_streak_days,
        "days": days_list,
        "months": months_list,
    }
    _CACHE_MEM["ts"] = now
    _CACHE_MEM["data"] = res
    return res


_DAY_INSIGHTS_MEM: dict[str, tuple[float, int, float, dict[str, Any]]] = {}


def _finalize_pt_stats(
    gear_counts: dict[str, int],
    rpm_b: list[int],
    rpm_total: int,
    fuel_liters_total: float,
    fuel_covered_km: float,
    fuel_samples_total: int,
    fuel_cut_samples: int,
    idle_liters: float,
) -> dict[str, Any]:
    gear_total = sum(gear_counts.values())
    gears_list = [
        [k, round(v / gear_total * 100.0, 1)]
        for k, v in sorted(gear_counts.items(), key=lambda kv: kv[1], reverse=True)
        if v / max(1, gear_total) >= 0.005
    ][:8]
    if gears_list:
        rem = round(100.0 - sum(g[1] for g in gears_list), 1)
        if rem > 0.5:
            gears_list.append(["기타", rem])

    rpm_buckets = []
    if rpm_total > 0:
        labels = ["~1,200", "1,200 – 1,800", "1,800 – 2,400", "2,400 이상"]
        rpm_buckets = [[labels[i], round(rpm_b[i] / rpm_total * 100)] for i in range(4)]

    km_per_l = round(fuel_covered_km / fuel_liters_total, 1) if fuel_liters_total > 0.05 and fuel_covered_km > 0.5 else None
    fuel_cut_pct = round(fuel_cut_samples / fuel_samples_total * 100.0, 1) if fuel_samples_total > 0 else None
    idle_pct = round(idle_liters / fuel_liters_total * 100.0, 1) if fuel_liters_total > 0.05 else None
    return {
        "km_per_l": km_per_l,
        "fuel_liters": round(fuel_liters_total, 2) if fuel_liters_total > 0 else None,
        "fuel_covered_km": round(fuel_covered_km, 1) if fuel_covered_km > 0 else None,
        "fuel_cut_pct": fuel_cut_pct,
        "idle_pct": idle_pct,
        "gears": gears_list,
        "rpm_buckets": rpm_buckets,
        "rpm_samples": rpm_total,
        "gear_samples": gear_total,
    }


def compute_day_insights_sync(trips_path: Path, media_dir: Path, day: str) -> dict[str, Any]:
    now = time.time()
    raw_trips = []
    if trips_path.exists():
        try:
            raw_trips = json.loads(trips_path.read_text(encoding="utf-8"))
        except Exception:
            raw_trips = []

    day_trips: list[dict[str, Any]] = []
    for item in (raw_trips if isinstance(raw_trips, list) else []):
        t = item.get("data") if isinstance(item, dict) and "data" in item else item
        if not isinstance(t, dict) or not t.get("started_at"):
            continue
        try:
            dt = datetime.fromisoformat(str(t["started_at"]).replace("Z", "+00:00")).astimezone(KST)
        except ValueError:
            continue
        if dt.strftime("%Y-%m-%d") == day:
            day_trips.append(t)

    pt_files: list[tuple[dict[str, Any], list[tuple[int, str]]]] = []
    total_files = 0
    max_mt = 0.0
    for t in day_trips:
        prefix = str(t.get("id") or "")[:8]
        if not prefix:
            continue
        by_idx: dict[int, str] = {}
        for fp in glob.glob(str(media_dir / f"{prefix}_*.pt.json*")):
            bn = os.path.basename(fp)
            seg_part = bn.split("_", 1)[1].split(".", 1)[0] if "_" in bn else "0"
            try:
                sidx = int(seg_part)
            except ValueError:
                sidx = 0
            if sidx not in by_idx or fp.endswith(".gz"):
                by_idx[sidx] = fp
        segs = sorted(by_idx.items())
        for _, fp in segs:
            total_files += 1
            try:
                mt = os.stat(fp).st_mtime
                if mt > max_mt:
                    max_mt = mt
            except OSError:
                pass
        pt_files.append((t, segs))

    cached = _DAY_INSIGHTS_MEM.get(day)
    if cached and (now - cached[0]) < 30.0 and cached[1] == total_files and cached[2] == max_mt and "sessions" in cached[3]:
        return cached[3]

    assist_cache: dict[str, Any] = {}
    ac_path = media_dir.parent / "assist_seg_cache.json"
    if ac_path.exists():
        try:
            assist_cache = json.loads(ac_path.read_text(encoding="utf-8"))
        except Exception:
            assist_cache = {}

    gear_counts: dict[str, int] = {}
    rpm_b = [0, 0, 0, 0]
    rpm_total = 0
    fuel_liters_total = 0.0
    fuel_covered_km = 0.0
    fuel_samples_total = 0
    fuel_cut_samples = 0
    idle_liters = 0.0
    sessions: list[dict[str, Any]] = []

    for t, segs in pt_files:
        prefix = str(t.get("id") or "")[:8]
        trip_dist_km = float(t.get("distance_m") or 0.0) / 1000.0
        n_segs_est = max(len(segs), int(round(float(t.get("duration_s") or 0.0) / 60.0)), 1)
        segs_with_fuel = 0

        sg_counts: dict[str, int] = {}
        sr_b = [0, 0, 0, 0]
        sr_total = 0
        sf_liters = 0.0
        sf_covered_km = 0.0
        sf_samples = 0
        sf_cut = 0
        si_liters = 0.0

        for _, fp in segs:
            try:
                raw = gzip.open(fp, "rb").read() if fp.endswith(".gz") else Path(fp).read_bytes()
                d = json.loads(raw)
                rows = d.get("rows") or []
            except Exception:
                continue
            if not rows:
                continue
            hz = float(d.get("hz") or 5.0)
            dt_s = 1.0 / hz if hz > 0 else 0.2
            seg_has_fuel = False
            prev_t = None

            for r in rows:
                if not isinstance(r, list) or len(r) < 3:
                    continue
                t_val = r[0]
                if isinstance(t_val, (int, float)) and prev_t is not None:
                    d_t = float(t_val) - prev_t
                    dt_row = d_t if 0 < d_t <= 1.0 else dt_s
                else:
                    dt_row = dt_s
                if isinstance(t_val, (int, float)):
                    prev_t = float(t_val)

                rpm = r[1]
                gear = r[2]
                fuel = r[6] if len(r) > 6 else None

                if isinstance(rpm, (int, float)) and rpm > 0:
                    rpm_f = float(rpm)
                    rpm_total += 1
                    sr_total += 1
                    b_idx = 0 if rpm_f <= 1200 else 1 if rpm_f <= 1800 else 2 if rpm_f <= 2400 else 3
                    rpm_b[b_idx] += 1
                    sr_b[b_idx] += 1

                if gear is not None:
                    gs = str(gear).strip()
                    if gs and gs not in ("None", "null"):
                        gear_counts[gs] = gear_counts.get(gs, 0) + 1
                        sg_counts[gs] = sg_counts.get(gs, 0) + 1

                if isinstance(fuel, (int, float)) and 0.0 <= float(fuel) <= 80.0:
                    f_lph = float(fuel)
                    seg_has_fuel = True
                    fuel_samples_total += 1
                    sf_samples += 1
                    liters_step = f_lph * (dt_row / 3600.0)
                    fuel_liters_total += liters_step
                    sf_liters += liters_step
                    if f_lph <= 0.05 and isinstance(rpm, (int, float)) and rpm > 900:
                        fuel_cut_samples += 1
                        sf_cut += 1
                    if (gear in ("P", "N") or (isinstance(rpm, (int, float)) and 0 < rpm <= 900)) and f_lph > 0.05:
                        idle_liters += liters_step
                        si_liters += liters_step

            if seg_has_fuel:
                segs_with_fuel += 1

        if segs_with_fuel > 0 and trip_dist_km > 0:
            cov = trip_dist_km * min(1.0, segs_with_fuel / n_segs_est)
            fuel_covered_km += cov
            sf_covered_km = cov

        s_assist_m = 0.0
        s_total_m = 0.0
        s_diseng = 0
        s_steer_ov = 0
        s_gas_ov = 0
        s_total_s = 0.0
        s_override_s = 0.0
        if prefix and assist_cache:
            pfx = prefix + "_"
            for k, av in assist_cache.items():
                if k.startswith(pfx) and isinstance(av, dict):
                    s_total_m += float(av.get("total_m") or 0.0)
                    s_assist_m += float(av.get("assist_m") or 0.0)
                    s_diseng += int(av.get("disengagements") or 0)
                    s_steer_ov += int(av.get("steer_overrides") or 0)
                    s_gas_ov += int(av.get("gas_overrides") or 0)
                    s_total_s += float(av.get("total_s") or 0.0)
                    s_override_s += float(av.get("override_s") or 0.0)

        s_out = _finalize_pt_stats(sg_counts, sr_b, sr_total, sf_liters, sf_covered_km, sf_samples, sf_cut, si_liters)
        s_out["id"] = str(t.get("id") or "")
        s_out["assist_m"] = round(s_assist_m, 1)
        s_out["total_m"] = round(s_total_m, 1)
        s_out["ratio"] = (s_assist_m / s_total_m) if s_total_m > 0 else None
        s_out["disengagements"] = s_diseng
        s_out["steer_overrides"] = s_steer_ov
        s_out["gas_overrides"] = s_gas_ov
        s_out["override_s"] = round(s_override_s, 1)
        s_out["override_ratio"] = round(s_override_s / s_total_s, 4) if s_total_s > 0 else 0.0
        sessions.append(s_out)

    out = _finalize_pt_stats(gear_counts, rpm_b, rpm_total, fuel_liters_total, fuel_covered_km, fuel_samples_total, fuel_cut_samples, idle_liters)
    out["day"] = day
    out["sessions"] = sessions
    _DAY_INSIGHTS_MEM[day] = (now, total_files, max_mt, out)
    return out

