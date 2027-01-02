// Shared Replay Speed Trace & HUD Gap Fallback Helpers (Dev & Prod Identical)
import { timeCursor } from './replay-cache.js';

export const MAX_SPEED_GAP_S = 5;

export function buildSpeedTrack(input, maxGap) {
  const samples = [...new Map(input)].sort((a, b) => a[0] - b[0]);
  const gaps = [];
  const runs = [];
  let peak = null;
  for (const sample of samples) {
    const previous = runs.at(-1)?.at(-1);
    if (!previous || sample[0] - previous[0] > maxGap) {
      if (previous) gaps.push([previous[0], sample[0]]);
      runs.push([]);
    }
    runs.at(-1).push(sample);
    peak = Math.max(peak ?? 0, sample[1]);
  }
  const cursor = timeCursor(samples.map(([sec]) => sec));
  const at = (sec) => {
    if (!Number.isFinite(sec)) return null;
    const i = cursor(sec), before = samples[i], after = samples[i + 1];
    if (!before || sec < before[0]) return null;
    if (sec === before[0]) return before[1];
    if (!after || after[0] - before[0] > maxGap) return null;
    return before[1] + (after[1] - before[1]) * (sec - before[0]) / (after[0] - before[0]);
  };
  return { runs, gaps, peak, count: samples.length, at };
}

export function replaySpeedTrack(route, start) {
  const samples = [];
  for (const p of route) {
    const sec = (Date.parse(p?.timestamp) - start) / 1000;
    const value = p?.speed_kph;
    const speed = value == null
      ? (p?.speed_mps != null && p.speed_mps !== '' ? Number(p.speed_mps) * 3.6 : NaN)
      : (value === '' ? NaN : Number(value));
    if (Number.isFinite(sec) && Number.isFinite(speed) && speed >= 0) samples.push([sec, speed]);
  }
  return buildSpeedTrack(samples, MAX_SPEED_GAP_S);
}

export function hudSpeedSamples(rows, start, duration) {
  const seconds = new Map();
  for (const [t, speed] of rows) {
    const sec = start + t;
    if (Number.isFinite(t) && Number.isFinite(speed) && speed >= 0 && sec >= 0 && sec <= duration) {
      const bin = Math.floor(sec);
      if (!seconds.has(bin)) seconds.set(bin, [sec, speed]);
    }
  }
  return [...seconds.values()];
}

export function missingSpeedRanges(gps, duration, offset) {
  const available = gps.runs;
  const missing = available.length
    ? [[0, available[0][0][0] + offset],
       ...gps.gaps.map(([from, to]) => [from + offset, to + offset]),
       [available.at(-1).at(-1)[0] + offset, duration]]
    : [[0, duration]];
  return missing.map(([from, to]) => [Math.max(0, from), Math.min(duration, to)])
    .filter(([from, to]) => to > from);
}

export function speedTracePlot(gps, hud, duration, offset) {
  const peak = gps.peak == null && hud.peak == null ? null : Math.max(gps.peak ?? 0, hud.peak ?? 0);
  const paths = [];
  for (const [track, shift, color, fill] of [[gps, offset, 'var(--blue)', true], [hud, 0, '#22b8cf', false]]) {
    for (const run of track.runs) {
      const points = run.map(([sec, speed]) => [(sec + shift) / duration * 100, 94 - speed * 0.83 / Math.max(1, peak) * 100]);
      if (points.length === 1) {
        const [[x, y]] = points;
        paths.push(`<circle cx="${x}" cy="${y}" r=".45" fill="${color}"/>`);
      } else if (points.length > 1) {
        if (fill) paths.push(`<polygon points="${points[0][0]},100 ${points.join(' ')} ${points.at(-1)[0]},100" fill="url(#blueFill)"/>`);
        paths.push(`<polyline points="${points.join(' ')}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke"/>`);
      }
    }
  }
  const suffix = hud.count ? ' · HUD 보완 구간' : gps.count && missingSpeedRanges(gps, duration, offset).length ? ' · GPS 기록 공백' : '';
  return { paths: paths.join(''), label: peak == null ? '속도 기록 없음' : `최고 ${peak.toFixed(0)} km/h${suffix}` };
}
