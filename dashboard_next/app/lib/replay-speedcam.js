// Replay HUD speed-camera timeline evaluator (uses v3 OSM pre-map-matched engine)
import { KrSpeedCamSimP2 } from './sim_p2_engine.js?v=20261229-p2v3';

const CAMS_P2_URL = '/local/sunnypilot_arteon/preview/kr_speedcams_sim_p2.json';
const EARTH_R_M = 6371000.0;
const DEG2RAD = Math.PI / 180.0;
const RAD2DEG = 180.0 / Math.PI;

let gridPromise = null;

function haversineBearing(lat1, lon1, lat2, lon2) {
  const phi1 = lat1 * DEG2RAD;
  const phi2 = lat2 * DEG2RAD;
  const dphi = (lat2 - lat1) * DEG2RAD;
  const dlam = (lon2 - lon1) * DEG2RAD;
  const a = Math.sin(dphi * 0.5) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(dlam * 0.5) ** 2;
  const distM = 2.0 * EARTH_R_M * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0.0, 1.0 - a)));
  const y = Math.sin(dlam) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dlam);
  const brg = (Math.atan2(y, x) * RAD2DEG + 360.0) % 360.0;
  return [distM, brg];
}

function loadGrid() {
  if (!gridPromise) {
    gridPromise = fetch(CAMS_P2_URL)
      .then((r) => (r.ok ? r.json() : null))
      .then((cams) => {
        if (!Array.isArray(cams)) return null;
        const g = new Map();
        const cell = 0.02;
        for (let i = 0; i < cams.length; i++) {
          const c = cams[i];
          const key = `${Math.floor(c[1] / cell)}_${Math.floor(c[2] / cell)}`;
          let arr = g.get(key);
          if (!arr) { arr = []; g.set(key, arr); }
          arr.push(c);
        }
        return g;
      })
      .catch(() => null);
  }
  return gridPromise;
}

/**
 * Runs v3 engine over a trip's GPS route and returns a fast lookup fn(tripSec) -> camInfo | null.
 */
export async function buildReplayCamLookup(route, startMs, cfg) {
  if (!Array.isArray(route) || route.length < 2) return () => null;
  const grid = await loadGrid();
  if (!grid) return () => null;

  const pts = [];
  for (let i = 0; i < route.length; i++) {
    const p = route[i];
    const lat = Number(p.latitude ?? p.lat);
    const lon = Number(p.longitude ?? p.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const tsMs = p.timestamp ? Date.parse(p.timestamp) : NaN;
    const tSec = Number.isFinite(tsMs) && Number.isFinite(startMs) ? (tsMs - startMs) / 1000.0 : i * 2.0;
    const vKph = Number(p.speed_kph ?? (p.speed_mps != null ? p.speed_mps * 3.6 : 0)) || 0;
    pts.push({ t: tSec, lat, lon, vKph, brg: 0 });
  }
  if (pts.length < 2) return () => null;

  for (let i = 0; i < pts.length - 1; i++) {
    const [d, b] = haversineBearing(pts[i].lat, pts[i].lon, pts[i + 1].lat, pts[i + 1].lon);
    if (d > 1.0) pts[i].brg = b;
    else if (i > 0) pts[i].brg = pts[i - 1].brg;
  }
  pts[pts.length - 1].brg = pts[pts.length - 2].brg;

  const eng = new KrSpeedCamSimP2(grid, cfg || {});
  const timeline = new Array(pts.length);
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const osmLim = p.vKph > 75.0 ? 100.0 : 60.0;
    const res = eng.lookup(p.lat, p.lon, p.brg, p.vKph, osmLim, '', p.t);
    timeline[i] = {
      t: p.t,
      cam: res
        ? {
            id: res.id,
            limitKph: res.limitKph,
            rawLimitKph: res.rawLimitKph || res.limitKph,
            isSection: res.camType === 'section' || res.secPos === 1,
            camType: res.camType,
            distM: res.nextDistM,
          }
        : null,
    };
  }

  return function getCamAt(tripSec) {
    if (!Number.isFinite(tripSec) || !timeline.length) return null;
    let lo = 0, hi = timeline.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (timeline[mid].t <= tripSec) lo = mid;
      else hi = mid - 1;
    }
    const item = timeline[lo];
    if (!item || Math.abs(tripSec - item.t) > 6.0) return null;
    return item.cam;
  };
}
