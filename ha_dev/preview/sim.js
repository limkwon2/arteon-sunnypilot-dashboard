// Unified 3-Way Speedcam Comparison Simulator (Dev HA)
// v1 (legacy kr_speedcam.py) | v2 (Phase 1 heuristic) | v3 (Phase 2 OSM pre-map-matched)
import { KrSpeedCamSimV2 } from './sim_v2_engine.js?v=20261228-v2p7';
import { KrSpeedCamSimP2 } from './sim_p2_engine.js?v=20261229-p2v3';
import { BoeingClacker } from './boeing_clacker.js?v=20261229-1';
import { fetchAiCandidates, getActiveCandidates, loadCustomCams, renderUnmappedOverlay, exportCustomCamsJson } from './unmapped_cam.js?v=20261231-search1';

// Bombardier CRJ / Global style Overspeed Warning (crisp high-pitched alternating dual-tone electronic chime ~7 Hz)
class BombardierOverspeed {
  constructor() {
    this._ctx = null;
    this._timer = null;
    this._active = false;
    this._step = 0;
  }
  _ensureCtx() {
    if (!this._ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this._ctx = new AC();
    }
    if (this._ctx.state === 'suspended') this._ctx.resume().catch(() => {});
    return this._ctx;
  }
  _pulse() {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const freq = (this._step++ % 2 === 0) ? 2600 : 1950;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.22, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.10);
  }
  start() {
    if (this._active) return;
    this._active = true;
    this._pulse();
    this._timer = setInterval(() => { if (this._active) this._pulse(); }, 140);
  }
  stop() {
    this._active = false;
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
  }
  dispose() {
    this.stop();
    if (this._ctx) { this._ctx.close().catch(() => {}); this._ctx = null; }
  }
}

const CAMS_V1_URL = './kr_speedcams_sim.json?v=20261227-1';
const CAMS_V2_URL = './kr_speedcams_sim_v2.json?v=20261227-v2p1';
const CAMS_P2_URL = './kr_speedcams_sim_p2.json?v=20261230-p2v6';
const SEC_PATHS_URL = './kr_section_paths.json?v=20261229-1';
let secPathsCache = null;
const ROUTES_URL = './sim_default_routes.json?v=20261227-1';
const SIM_LOG_URL = '/api/sunnypilot_arteon/sim_log';
const KAKAO_REST_KEY = '5e66e5803420d62a4c4ab113a796241a';

const MAX_LOOKAHEAD_M = 600.0;
const MIN_LOOKAHEAD_M = 15.0;
const PASS_THRESHOLD_M = 50.0;
const MAX_BEARING_DIFF_DEG = 28.0;
const MAX_LATERAL_M = 25.0;
const EARTH_R_M = 6371000.0;
const DEG2RAD = Math.PI / 180.0;
const RAD2DEG = 180.0 / Math.PI;

let dataCache = null;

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

function signedAngleDiff(targetDeg, egoDeg) {
  return ((targetDeg - egoDeg + 540.0) % 360.0) - 180.0;
}

function normRoad(name) {
  return String(name || '')
    .replace(/\([^)]*\)/g, '')
    .replace(/[\s\-_·]+/g, '')
    .trim()
    .toLowerCase();
}

function roadMatch(osmRoad, camRoad) {
  let a = normRoad(osmRoad);
  let b = normRoad(camRoad);
  if (!a || !b) return true;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  for (const suf of ['고속국도', '고속도로', '선']) {
    if (a.endsWith(suf) && a.length > suf.length + 1) a = a.slice(0, -suf.length);
    if (b.endsWith(suf) && b.length > suf.length + 1) b = b.slice(0, -suf.length);
  }
  return Boolean(a && b && (a === b || a.includes(b) || b.includes(a)));
}

function destPoint(lat, lon, brgDeg, distM) {
  const ang = distM / EARTH_R_M;
  const brg = brgDeg * DEG2RAD;
  const phi1 = lat * DEG2RAD;
  const lam1 = lon * DEG2RAD;
  const phi2 = Math.asin(Math.sin(phi1) * Math.cos(ang) + Math.cos(phi1) * Math.sin(ang) * Math.cos(brg));
  const lam2 = lam1 + Math.atan2(Math.sin(brg) * Math.sin(ang) * Math.cos(phi1), Math.cos(ang) - Math.sin(phi1) * Math.sin(phi2));
  return [phi2 * RAD2DEG, lam2 * RAD2DEG];
}

function buildGrid(cams) {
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
}

function queryBox(grid, lat, lon, dlat, dlon) {
  const cell = 0.02;
  const r0 = Math.floor((lat - dlat) / cell);
  const r1 = Math.floor((lat + dlat) / cell);
  const c0 = Math.floor((lon - dlon) / cell);
  const c1 = Math.floor((lon + dlon) / cell);
  const out = [];
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const bucket = grid.get(`${r}_${c}`);
      if (!bucket) continue;
      for (let i = 0; i < bucket.length; i++) {
        const item = bucket[i];
        if (item[1] >= lat - dlat && item[1] <= lat + dlat && item[2] >= lon - dlon && item[2] <= lon + dlon) out.push(item);
      }
    }
  }
  return out;
}

export class KrSpeedCamSim {
  constructor(grid, cfg) {
    this.grid = grid;
    this.cfg = {
      enabled: true,
      fixed_speed: true,
      signal_speed: true,
      section_speed: true,
      school_zone: true,
      other_cam: true,
      offset_kph: 0,
      overspeed_alert: true,
      overspeed_margin_kph: 5,
      mute_manual_drive: false,
      ...(cfg || {}),
    };
    this.activeSection = null;
    this.heldCam = null;
    this.lastPos = null;
  }

  reset() {
    this.activeSection = null;
    this.heldCam = null;
    this.lastPos = null;
  }

  allowCam(limitKph, camType, secPos) {
    const cfg = this.cfg;
    if (secPos > 0 && !cfg.section_speed) return false;
    if (limitKph <= 30 && !cfg.school_zone) return false;
    const ct = String(camType || '').trim();
    if (ct === '1' || ct === '01') return !!cfg.fixed_speed;
    if (ct === '2' || ct === '02' || ct === '01+02' || ct === '1+2') return !!cfg.signal_speed;
    if (secPos > 0) return true;
    return !!cfg.other_cam;
  }

  isOverspeed(res, vKph, cruiseEnabled = true) {
    const cfg = this.cfg;
    if (!res || vKph == null || !cfg.enabled) return false;
    const oa = cfg.overspeed_alert !== false;
    const mm = !!cfg.mute_manual_drive;
    const modeOk = (oa && mm && cruiseEnabled === true) || (oa && !mm) || (!oa && mm && cruiseEnabled === false);
    if (!modeOk) return false;
    const rawKph = Number(res.rawLimitKph || res.limitKph || 0);
    const margin = Number(cfg.overspeed_margin_kph ?? 5);
    return rawKph > 0 && vKph > rawKph + margin;
  }

  lookup(lat, lon, bearingDeg, vKph, osmLimitKph, osmRoadName, simTimeS) {
    const cfg = this.cfg;
    if (!cfg.enabled) {
      this.activeSection = null;
      this.heldCam = null;
      return null;
    }

    let stepM = 0.0;
    if (this.lastPos) {
      [stepM] = haversineBearing(this.lastPos[0], this.lastPos[1], lat, lon);
      if (stepM > 250.0) stepM = 0.0;
    }
    this.lastPos = [lat, lon];

    if (this.activeSection) {
      if (!cfg.section_speed) {
        this.activeSection = null;
      } else {
        this.activeSection.traveledM += stepM;
        const elapsedS = simTimeS - this.activeSection.startedS;
        const secRoad = String(this.activeSection.roadName || '');
        const offHwRoad = Boolean(osmRoadName && (!secRoad || !roadMatch(osmRoadName, secRoad)));
        if (this.activeSection.limitKph >= 90 && osmLimitKph > 0.0 && osmLimitKph <= 60.0 && offHwRoad) {
          this.activeSection.lowOsmM = (this.activeSection.lowOsmM || 0) + stepM;
        } else {
          this.activeSection.lowOsmM = 0;
        }
        const exitedHw = this.activeSection.lowOsmM >= 150.0 && this.activeSection.traveledM > 300.0;
        if (this.activeSection.traveledM > this.activeSection.maxM || elapsedS > this.activeSection.maxS || exitedHw) {
          this.activeSection = null;
        }
      }
    }

    const dlat = MAX_LOOKAHEAD_M / 111320.0;
    const dlon = MAX_LOOKAHEAD_M / (111320.0 * Math.max(0.2, Math.cos(lat * DEG2RAD)));
    const rows = queryBox(this.grid, lat, lon, dlat, dlon);

    const offsetKph = parseInt(cfg.offset_kph || 0, 10) || 0;
    let best = null;
    let bestCoord = null;
    let bestScore = 1e9;

    for (let i = 0; i < rows.length; i++) {
      const [cid, clat, clon, limitKph, camType, secPos, secLenKm, routeName, roadKind, routeDir, place] = rows[i];
      const camRoad = String(routeName || '');
      const [distM, camBrg] = haversineBearing(lat, lon, clat, clon);
      const ang = signedAngleDiff(camBrg, bearingDeg);
      const lateralM = Math.abs(distM * Math.sin(ang * DEG2RAD));

      let allowed = this.allowCam(limitKph, camType, secPos);
      if (osmRoadName && camRoad && !roadMatch(osmRoadName, camRoad)) {
        const highSpeed = osmLimitKph >= 80.0 || (vKph !== null && vKph >= 70.0) || roadKind === '고속국도';
        const gradeSep = osmRoadName.includes('고가') || osmRoadName.includes('지하차도') || osmRoadName.includes('터널');
        if (highSpeed || gradeSep || limitKph <= 30 || lateralM > 12.0 || String(camType).trim() === '1' || String(camType).trim() === '01') {
          allowed = false;
        }
      }

      if (allowed && distM <= PASS_THRESHOLD_M && Math.abs(ang) <= 60.0 && lateralM <= MAX_LATERAL_M) {
        if (secPos === 1 && cfg.section_speed) {
          if (!this.activeSection || this.activeSection.traveledM >= 150.0) {
            let rawLen = Number(secLenKm || 0);
            if (rawLen > 100.0) rawLen /= 1000.0;
            const lenKm = rawLen > 0.0 ? Math.min(30.0, rawLen) : 2.0;
            const maxM = Math.max(800.0, lenKm * 1150.0);
            const minExitM = Math.max(400.0, Math.min(5000.0, lenKm * 500.0));
            const maxS = Math.max(180.0, maxM / 6.0);
            this.activeSection = { id: cid, limitKph, maxM, minExitM, maxS, startedS: simTimeS, traveledM: 0.0, lowOsmM: 0.0, roadName: camRoad, place };
          }
        } else if (secPos === 2 && this.activeSection && this.activeSection.traveledM >= (this.activeSection.minExitM || 400.0)) {
          this.activeSection = null;
        }
      }

      if (distM < MIN_LOOKAHEAD_M || distM > MAX_LOOKAHEAD_M) continue;
      const maxAng = distM > 120.0 ? 32.0 : MAX_BEARING_DIFF_DEG;
      const cityMode = (vKph !== null && vKph < 70.0) && osmLimitKph < 80.0;
      const maxLat = cityMode ? Math.max(14.0, Math.min(18.0, distM * 0.10)) : Math.max(20.0, Math.min(32.0, distM * 0.12));
      if (Math.abs(ang) > maxAng || lateralM > maxLat) continue;
      if ((osmLimitKph >= 90.0 || (vKph !== null && vKph >= 85.0)) && limitKph <= 60) continue;
      if (vKph !== null && (vKph - limitKph) >= 40.0 && lateralM > 18.0) continue;
      if (!allowed) continue;

      const rightPenalty = ang >= -4.0 ? 0.0 : 8.0;
      const score = distM + lateralM * 1.5 + rightPenalty;
      if (score < bestScore) {
        bestScore = score;
        const effKph = Math.max(20, limitKph + offsetKph);
        bestCoord = [clat, clon];
        best = {
          id: cid, lat: clat, lon: clon, nextDistM: Math.round(distM * 10) / 10,
          limitKph: effKph, rawLimitKph: limitKph, camType: String(camType),
          secPos, roadName: camRoad, roadKind, routeDir, place,
          ang: Math.round(ang * 10) / 10, latM: Math.round(lateralM * 10) / 10,
        };
      }
    }

    if (best && bestCoord) {
      this.heldCam = { cam: { ...best }, lat: bestCoord[0], lon: bestCoord[1], seenS: simTimeS };
    } else if (this.heldCam) {
      const hc = this.heldCam;
      const [dNow, brgNow] = haversineBearing(lat, lon, hc.lat, hc.lon);
      const angNow = signedAngleDiff(brgNow, bearingDeg);
      if ((simTimeS - hc.seenS) <= 2.0 && dNow <= (MAX_LOOKAHEAD_M + 20.0) && Math.abs(angNow) <= 95.0) {
        best = { ...hc.cam, nextDistM: Math.round(dNow * 10) / 10 };
      } else {
        this.heldCam = null;
      }
    }

    if (this.activeSection) {
      const rawSecKph = this.activeSection.limitKph;
      const secKph = Math.max(20, rawSecKph + offsetKph);
      if (best && best.limitKph < secKph) return best;
      return {
        id: this.activeSection.id, lat: best ? best.lat : null, lon: best ? best.lon : null,
        nextDistM: best && best.secPos === 2 ? best.nextDistM : 200.0,
        limitKph: secKph, rawLimitKph: rawSecKph, camType: 'section', secPos: 1,
        roadName: this.activeSection.roadName, roadKind: '', routeDir: '',
        place: `구간단속 유지 (${Math.round(this.activeSection.traveledM)}m)`, ang: 0, latM: 0,
      };
    }

    return best;
  }
}

function buildRouteTrack(routeObj) {
  const segs = [];
  let cumM = 0;
  const poly = [];
  for (const [rn, isHw, pts] of routeObj.steps || []) {
    for (let i = 0; i < pts.length; i++) {
      const [la, lo] = pts[i];
      if (!poly.length || poly[poly.length - 1][0] !== la || poly[poly.length - 1][1] !== lo) poly.push([la, lo]);
      if (i > 0) {
        const [la0, lo0] = pts[i - 1];
        const [d, brg] = haversineBearing(la0, lo0, la, lo);
        if (d >= 0.5) {
          segs.push({ lat0: la0, lon0: lo0, lat1: la, lon1: lo, d, brg, cum0: cumM, cum1: cumM + d, roadName: rn || '', isHw: !!isHw });
          cumM += d;
        }
      }
    }
  }
  return { segs, poly, totalM: cumM, label: routeObj.label || routeObj.name || '', distKm: routeObj.dist_km || Math.round(cumM / 100) / 10 };
}

function sampleTrackAt(track, distM) {
  const d = Math.max(0, Math.min(track.totalM, distM));
  const segs = track.segs;
  let lo = 0, hi = segs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (segs[mid].cum1 < d) lo = mid + 1;
    else hi = mid;
  }
  const s = segs[lo];
  const t = s.d > 0 ? Math.max(0, Math.min(1, (d - s.cum0) / s.d)) : 0;
  return { lat: s.lat0 + (s.lat1 - s.lat0) * t, lon: s.lon0 + (s.lon1 - s.lon0) * t, brg: s.brg, roadName: s.roadName, isHw: s.isHw };
}

function corridorCameras(grid, poly) {
  const seen = new Map();
  const stride = Math.max(1, Math.floor(poly.length / 700));
  for (let i = 0; i < poly.length; i += stride) {
    const [la, lo] = poly[i];
    for (const r of queryBox(grid, la, lo, 0.008, 0.008)) seen.set(r[0], r);
  }
  return [...seen.values()];
}

function fovPolygon(lat, lon, brgDeg, radiusM = 600, halfDeg = 28) {
  const pts = [[lat, lon]];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const a = brgDeg - halfDeg + (2 * halfDeg * i) / steps;
    pts.push(destPoint(lat, lon, a, radiusM));
  }
  pts.push([lat, lon]);
  return pts;
}

async function ensureAllData() {
  if (dataCache) return dataCache;
  const [v1, v2, p2, routes] = await Promise.all([
    fetch(CAMS_V1_URL).then((r) => r.json()),
    fetch(CAMS_V2_URL).then((r) => r.json()),
    fetch(CAMS_P2_URL).then((r) => r.json()),
    fetch(ROUTES_URL).then((r) => r.json()),
  ]);
  dataCache = {
    v1, v2, p2, routes,
    g1: buildGrid(v1),
    g2: buildGrid(v2),
    g3: buildGrid(p2),
    byId: new Map(p2.map((r) => [r[0], r])),
  };
  return dataCache;
}

function isOverspeedCfg(cfg, res, vKph) {
  if (!res || vKph == null || !cfg?.enabled) return false;
  const oa = cfg.overspeed_alert !== false;
  const mm = !!cfg.mute_manual_drive;
  const modeOk = (oa && mm) || (oa && !mm);
  if (!modeOk) return false;
  const rawKph = Number(res.rawLimitKph || res.limitKph || 0);
  const margin = Number(cfg.overspeed_margin_kph ?? 5);
  return rawKph > 0 && vKph > rawKph + margin;
}

export async function mountSpeedcamSim(root, speedcamCfg, baseLayerFn, iconsFn, fetchCfgFn = null) {
  root.innerHTML = `
    <style>
      .simWrap{display:grid;gap:10px;min-width:0;max-width:100%;box-sizing:border-box}
      .simWrap *{box-sizing:border-box}
      .simBar{display:grid;gap:8px;padding:10px 12px;border-radius:16px;position:relative;z-index:3000;overflow:visible!important;min-width:0;max-width:100%}
      .simRow{display:flex;flex-wrap:wrap;gap:7px;align-items:center;justify-content:space-between;min-width:0;max-width:100%}
      .simGrp{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;max-width:100%}
      .simSep{width:1px;height:20px;background:rgba(255,255,255,.12);margin:0 2px}
      .simLbl{font-size:12px;opacity:.72;font-weight:600}
      .simSel,.simIn{padding:5px 9px;border-radius:9px;border:1px solid rgba(255,255,255,.16);background:rgba(15,23,42,.55);color:inherit;font-size:12.5px;font-weight:600}
      .simSel option{background:#0f172a;color:#f8fafc}
      .simIn{width:62px;text-align:center}
      .simIn.coord{width:138px;text-align:left;font-family:monospace;font-size:11.5px}
      .simIn.kw{width:126px;text-align:left;font-size:12px}
      .simBtn{padding:6px 10px;border-radius:9px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.07);color:inherit;font-size:12px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
      .simBtn:hover{background:rgba(255,255,255,.13)}
      .simBtn.active,.simBtn.primary{background:rgba(16,185,129,.22);border-color:rgba(16,185,129,.6);color:#34d399}
      .simChk{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:700;padding:5px 9px;border-radius:9px;border:1px solid rgba(255,255,255,.15);background:rgba(255,255,255,.05);cursor:pointer;user-select:none}
      .simChk input{accent-color:#10b981;margin:0}
      .simDrawer{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding-top:6px;border-top:1px solid rgba(255,255,255,.08)}
      .simSearchWrap{position:relative;display:inline-flex;align-items:center;gap:4px}
      .simDrop{position:absolute;top:100%;left:0;z-index:9999;min-width:260px;max-height:240px;overflow-y:auto;background:#0f172a;border:1px solid rgba(56,189,248,.55);border-radius:10px;box-shadow:0 14px 32px rgba(0,0,0,.78);margin-top:4px;display:none}
      .simDrop.open{display:block}
      .simDrop button{display:block;width:100%;text-align:left;padding:7px 10px;background:none;border:0;border-bottom:1px solid rgba(255,255,255,.07);color:#f8fafc;font-size:12px;cursor:pointer}
      .simDrop button:hover{background:rgba(56,189,248,.18)}
      .simDrop small{display:block;opacity:.68;font-size:11px}
      .simScrub{display:flex;align-items:center;gap:10px;padding:9px 14px;border-radius:14px;position:relative;z-index:10;min-width:0;max-width:100%}
      .simScrub input[type=range]{flex:1;min-width:0;accent-color:#10b981}
      .s3Grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;position:relative;z-index:5;min-width:0;max-width:100%}
      @media(max-width:1180px){.s3Grid{grid-template-columns:minmax(0,1fr)}}
      .s3Col{display:grid;gap:7px;padding:10px;border-radius:16px;border:1px solid rgba(255,255,255,.12);background:rgba(15,23,42,.52);min-width:0;max-width:100%}
      .s3Diff{padding:10px 12px;border-radius:16px;min-width:0;max-width:100%;overflow:hidden}
      @media(max-width:640px){
        .simBar{padding:9px 10px;gap:7px}
        .simBtn{padding:5px 8px;font-size:11.5px}
        .simSel,.simIn{padding:5px 7px;font-size:11.5px}
        .simIn{width:52px}
        .simIn.kw{width:110px;flex:1;min-width:84px}
        .simIn.coord{width:112px;font-size:10.5px}
        .simSearchWrap{flex:1;min-width:140px}
        .simChk{padding:4px 7px;font-size:11px}
        .simScrub{flex-wrap:wrap;padding:8px 10px;gap:6px}
        #simKmLbl,#simRoadLbl{min-width:0!important;font-size:11.5px}
        #simRoadLbl{margin-left:auto}
        #simSlider{flex:1 0 100%;order:3}
        .s3Head{flex-wrap:wrap;font-size:12px}
        .s3Map{height:270px}
        .s3InfoPop{right:-36px;width:min(276px,calc(100vw - 32px))}
      }
      .s3Head{display:flex;justify-content:space-between;align-items:center;gap:6px;font-weight:700;font-size:13px;position:relative}
      .s3Info{position:relative;display:inline-flex;align-items:center}
      .s3Info>summary{list-style:none;width:19px;height:19px;border-radius:999px;border:1px solid rgba(148,163,184,.45);background:rgba(148,163,184,.14);color:#cbd5e1;font-size:11px;font-weight:800;font-style:italic;font-family:Georgia,serif;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;line-height:1;transition:.15s;padding:0!important}
      .s3Info>summary::-webkit-details-marker{display:none}
      .s3Info>summary::before,.s3Info>summary::after{content:none!important;display:none!important}
      .s3Info[open]>summary,.s3Info>summary:hover{border-color:#38bdf8;background:rgba(56,189,248,.22);color:#7dd3fc}
      .s3InfoPop{position:absolute;right:-6px;top:28px;z-index:1600;width:292px;max-width:calc(100vw - 40px);padding:12px 13px;border-radius:14px;background:#0f172a;color:#e2e8f0;border:1px solid rgba(148,163,184,.28);box-shadow:0 18px 38px rgba(0,0,0,.62);font-weight:500;font-size:11.5px;line-height:1.45;text-align:left}
      .s3InfoPop::before{content:'';position:absolute;top:-6px;right:11px;width:10px;height:10px;background:#0f172a;border-left:1px solid rgba(148,163,184,.28);border-top:1px solid rgba(148,163,184,.28);transform:rotate(45deg)}
      .s3InfoPop h4{margin:0 0 7px;font-size:12.5px;font-weight:800;color:#f8fafc;display:flex;align-items:center;justify-content:space-between}
      .s3InfoPop .s3Diag{width:100%;height:78px;border-radius:9px;background:rgba(2,6,23,.72);border:1px solid rgba(255,255,255,.08);margin-bottom:8px;display:block}
      .s3InfoPop ul{margin:0;padding-left:15px;display:grid;gap:4px}
      .s3InfoPop li b{color:#f8fafc}
      .s3Tag{font-size:10px;padding:2px 8px;border-radius:99px;font-weight:800}
      .s3Tag.v1{background:#334155;color:#cbd5e1}
      .s3Tag.v2{background:#5b21b6;color:#ddd6fe}
      .s3Tag.v3{background:#065f46;color:#a7f3d0}
      .s3Map{height:340px;border-radius:12px;overflow:hidden;border:1px solid rgba(255,255,255,.14);background:#0b1220}
      .s3Now{font-size:11.5px;padding:6px 8px;border-radius:8px;background:rgba(2,6,23,.55);border:1px solid rgba(255,255,255,.08);min-height:34px;color:#e2e8f0;line-height:1.35}
      .s3Now.active{border-color:rgba(245,158,11,.6);background:rgba(245,158,11,.12)}
      .s3Stats{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
      .s3Stat{padding:6px 8px;border-radius:9px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08)}
      .s3Stat small{display:block;font-size:10px;opacity:.68}
      .s3Stat b{font-size:13.5px}
      .s3Log{height:175px;overflow-y:auto;display:flex;flex-direction:column;gap:4px;padding:6px;border-radius:10px;background:rgba(2,6,23,.55);border:1px solid rgba(255,255,255,.08)}
      .simLog{padding:5px 7px;border-radius:7px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);font-size:11px;cursor:pointer;text-align:left;color:inherit;display:flex;justify-content:space-between;gap:6px}
      .simLog:hover{background:rgba(255,255,255,.10)}
      .simLog.diff{border-left:3px solid #a855f7}
      .simLog.sec{border-color:rgba(56,189,248,.45);background:rgba(56,189,248,.08)}
      .simLog.warn{border-color:rgba(245,158,11,.5);background:rgba(245,158,11,.10)}
      .s3Diff{padding:10px 12px;border-radius:16px}
      .s3Diff table{width:100%;border-collapse:collapse;font-size:12px;margin-top:6px}
      .s3Diff th,.s3Diff td{padding:5px 8px;border-bottom:1px solid rgba(255,255,255,.08);text-align:left}
      .s3Diff tbody tr{cursor:pointer}
      .s3Diff tbody tr:hover{background:rgba(255,255,255,.06)}
      .ok{color:#34d399;font-weight:700}.no{color:#64748b}
      .camPin{width:22px;height:22px;border-radius:999px;background:#ef4444;border:1.5px solid #fff;color:#fff;font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 5px rgba(0,0,0,.5)}
      .camPin.sec{background:#f97316}
      .camPin.hit{background:#f59e0b;transform:scale(1.25);box-shadow:0 0 0 4px rgba(245,158,11,.45)}
      .carWrap{position:relative;width:0;height:0}
      .carBubble{position:absolute;bottom:20px;left:0;transform:translateX(-50%);white-space:nowrap;background:rgba(15,23,42,.92);color:#f8fafc;border:1.5px solid rgba(56,189,248,.75);border-radius:8px;padding:4px 7px;font-size:11px;font-weight:700;box-shadow:0 4px 14px rgba(0,0,0,.55);pointer-events:none;text-align:center;line-height:1.2}
      .carBubble.cam{border-color:#f59e0b;background:rgba(30,20,10,.94)}
      .carBubble::after{content:'';position:absolute;top:100%;left:50%;transform:translateX(-50%);border:5px solid transparent;border-top-color:rgba(56,189,248,.75)}
      .carBubble.cam::after{border-top-color:#f59e0b}
      .carArrow{width:24px;height:24px;margin-left:-12px;margin-top:-12px;filter:drop-shadow(0 2px 4px rgba(0,0,0,.7))}
    </style>

    <div class="simWrap">
      <div class="glass simBar">
        <div class="simRow">
          <div class="simGrp">
            <select id="simPreset" class="simSel">
              <option value="naju_galmi_seohaean">나주 → 갈미로32 (서해안)</option>
              <option value="galmi_naju_seohaean">갈미로32 → 나주 (서해안)</option>
              <option value="naju_galmi_jungbu">나주 → 갈미로32 (중부내륙)</option>
              <option value="galmi_naju_jungbu">갈미로32 → 나주 (중부내륙)</option>
            </select>
            <button type="button" class="simBtn" id="simInstant">⚡ 전 구간 즉시 비교</button>
          </div>
          <div class="simGrp">
            <button type="button" class="simBtn primary" id="simPlay">▶ 재생</button>
            <button type="button" class="simBtn" id="simBack500">-500m</button>
            <button type="button" class="simBtn" id="simBack100">-100m</button>
            <button type="button" class="simBtn" id="simFwd100">+100m</button>
            <button type="button" class="simBtn" id="simReset">↺ 처음</button>
            <span class="simSep"></span>
            <select id="simMultSel" class="simSel" title="재생 배속">
              <option value="1">1x</option>
              <option value="5">5x</option>
              <option value="10" selected>10x</option>
              <option value="25">25x</option>
              <option value="50">50x</option>
              <option value="100">100x</option>
            </select>
            <button type="button" class="simBtn active" id="simAutoSlow" title="감속·구간단속 이벤트 중 자동 1x">이벤트 1x</button>
            <button type="button" class="simBtn active" id="simFollow">중앙 고정</button>
            <label class="simChk" title="켜면 v1/v2/v3가 각자 감속 속도에 따라 독립적으로 주행합니다">
              <input type="checkbox" id="simIndep"> 단독 주행
            </label>
            <label class="simChk" title="경로 완료 시 3개 버전 비교 결과 JSON을 자동 다운로드합니다">
              <input type="checkbox" id="simAutoJson"> 완료 시 JSON 받기
            </label>
            <button type="button" class="simBtn" id="simDownloadJson">JSON 내려받기</button>
          </div>
        </div>

        <div id="simRouteDrawer" class="simDrawer">
          <span class="simLbl">출발</span>
          <div class="simSearchWrap">
            <input id="simStartKw" class="simIn kw" placeholder="예: 나주 빛가람동">
            <button type="button" class="simBtn" id="simStartSearch">검색</button>
            <div id="simStartDrop" class="simDrop"></div>
          </div>
          <input id="simStart" class="simIn coord" value="35.0185, 126.7905">
          <span class="simLbl">도착</span>
          <div class="simSearchWrap">
            <input id="simEndKw" class="simIn kw" placeholder="예: 한양대학교">
            <button type="button" class="simBtn" id="simEndSearch">검색</button>
            <div id="simEndDrop" class="simDrop"></div>
          </div>
          <input id="simEnd" class="simIn coord" value="37.3865, 126.9795">
          <button type="button" class="simBtn primary" id="simFetchRoute">카카오내비 경로</button>
        </div>

        <div class="simRow" style="padding-top:6px;border-top:1px solid rgba(255,255,255,.08)">
          <div class="simGrp">
            <span class="simLbl">시내</span><input type="number" id="simCityKph" class="simIn" min="30" max="100" step="5" value="60">
            <span class="simLbl">고속</span><input type="number" id="simHwKph" class="simIn" min="60" max="160" step="5" value="130">
            <button type="button" class="simBtn active" id="simAutoCruise">자동</button>
            <span class="simSep"></span>
            <button type="button" class="simBtn" id="simCrM10">-10</button>
            <button type="button" class="simBtn" id="simCrM1">-1</button>
            <span id="simCruiseBadge" style="font-size:12px;font-weight:800;min-width:58px;text-align:center">SET 60</span>
            <button type="button" class="simBtn" id="simCrP1">+1</button>
            <button type="button" class="simBtn" id="simCrP10">+10</button>
          </div>
          <div class="simGrp">
            <span id="simCfgSummary" style="font-size:11.5px;opacity:.78">개발 설정 로딩 중...</span>
            <button type="button" class="simBtn" id="simRefreshCfg">↻ 동기화</button>
          </div>
        </div>
      </div>

      <div class="glass simScrub">
        <span id="simKmLbl" style="min-width:98px;font-weight:700;font-size:13px">0.0 / 0.0 km</span>
        <input type="range" id="simSlider" min="0" max="1000" value="0">
        <span id="simRoadLbl" style="min-width:155px;text-align:right;font-size:12px;opacity:.85">데이터 로딩 중...</span>
      </div>

      <div class="s3Grid">
        ${[
          [
            'v1',
            'v1 · 부채꼴 감지식',
            '감지 이벤트',
            `<h4>v1 · 부채꼴 감지식 <span class="s3Tag v1">LEGACY</span></h4>
             <svg class="s3Diag" viewBox="0 0 260 76">
               <rect x="0" y="16" width="260" height="20" fill="#1e293b"/>
               <rect x="0" y="40" width="260" height="20" fill="#1e293b"/>
               <line x1="0" y1="38" x2="260" y2="38" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="6 4"/>
               <path d="M36,50 L215,12 L215,72 Z" fill="rgba(56,189,248,0.18)" stroke="#38bdf8" stroke-width="1.2"/>
               <polygon points="30,44 44,50 30,56" fill="#38bdf8"/>
               <circle cx="178" cy="50" r="8" fill="#ef4444" stroke="#fff" stroke-width="1.5"/><text x="178" y="53" text-anchor="middle" fill="#fff" font-size="8" font-weight="800">100</text>
               <circle cx="150" cy="24" r="8" fill="#f59e0b" stroke="#fff" stroke-width="1.5"/><text x="150" y="27" text-anchor="middle" fill="#fff" font-size="7" font-weight="800">오탐</text>
               <text x="195" y="28" fill="#fbbf24" font-size="8.5" font-weight="700">반대편도 포착</text>
             </svg>
             <ul>
               <li><b>전방 부채꼴</b>(15~600m, ±28~32°) + 단순 도로명 비교만 수행</li>
               <li>카메라 설치 방향 정보가 없어 <b>반대편·인접도로 오탐</b> 가능</li>
               <li>구간단속 종점 페어링 없이 거리·도로명으로만 해제</li>
             </ul>`,
          ],
          [
            'v2',
            'v2 · 휴리스틱',
            '좌측/별칭',
            `<h4>v2 · 휴리스틱 <span class="s3Tag v2">PHASE 1</span></h4>
             <svg class="s3Diag" viewBox="0 0 260 76">
               <rect x="0" y="16" width="260" height="20" fill="#1e293b"/>
               <rect x="0" y="40" width="260" height="20" fill="#1e293b"/>
               <line x1="0" y1="38" x2="260" y2="38" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="6 4"/>
               <path d="M12,50 L48,50" stroke="#a78bfa" stroke-width="2" stroke-dasharray="3 2"/>
               <polygon points="44,44 58,50 44,56" fill="#a78bfa"/>
               <circle cx="182" cy="50" r="8" fill="#10b981" stroke="#fff" stroke-width="1.5"/><text x="182" y="53" text-anchor="middle" fill="#fff" font-size="8" font-weight="800">OK</text>
               <circle cx="148" cy="24" r="8" fill="#475569" stroke="#ef4444" stroke-width="1.5"/><text x="148" y="27" text-anchor="middle" fill="#fca5a5" font-size="9" font-weight="800">✕</text>
               <text x="163" y="27" fill="#c4b5fd" font-size="8.5" font-weight="700">좌측 9.5m 밖 억제</text>
             </svg>
             <ul>
               <li><b>최근 진행각 안정성</b> 확인 후 고속도로 좌측 9.5m 밖 반대편 억제</li>
               <li><b>고속도로 별칭·노선번호</b> 매칭으로 표기 차이 누락 방지</li>
               <li>OSM 도로 방향 정보는 없어 급커브·복합도로엔 한계 존재</li>
             </ul>`,
          ],
          [
            'v3',
            'v3 · OSM 사전매칭',
            '방위 차단',
            `<h4>v3 · OSM 사전매칭 (실차 적용) <span class="s3Tag v3">ACTIVE</span></h4>
             <svg class="s3Diag" viewBox="0 0 260 76">
               <rect x="0" y="16" width="260" height="20" fill="#1e293b"/>
               <rect x="0" y="40" width="260" height="20" fill="#1e293b"/>
               <line x1="0" y1="38" x2="260" y2="38" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="6 4"/>
               <path d="M185,26 L120,26" stroke="#ef4444" stroke-width="2"/><polygon points="120,22 112,26 120,30" fill="#ef4444"/>
               <path d="M40,50 L215,50" stroke="#34d399" stroke-width="2"/><polygon points="215,46 223,50 215,54" fill="#34d399"/>
               <polygon points="32,44 46,50 32,56" fill="#34d399"/>
               <circle cx="188" cy="50" r="8" fill="#10b981" stroke="#fff" stroke-width="1.5"/><text x="188" y="53" text-anchor="middle" fill="#fff" font-size="8" font-weight="800">0°</text>
               <circle cx="152" cy="26" r="8" fill="#1e293b" stroke="#ef4444" stroke-width="1.5"/><text x="152" y="29" text-anchor="middle" fill="#fca5a5" font-size="9" font-weight="800">✕</text>
               <text x="192" y="29" fill="#fca5a5" font-size="8.5" font-weight="700">180° 차단</text>
             </svg>
             <ul>
               <li>전국 34,523건을 <b>OSM 일방통행 도로에 사전 매칭</b>(진행각 저장)</li>
               <li>차량 진행각과 <b>65° 초과 시 반대 차선 즉시 차단</b>(모호 구간은 v2 폴백)</li>
               <li><b>구간단속 다대일 종점 페어링 + 1Hz 선분 통과</b>로 종점 누락 방지</li>
             </ul>`,
          ],
        ].map(([k, title, subLbl, infoHtml]) => `
          <div class="s3Col">
            <div class="s3Head">
              <span>${title}</span>
              <span style="display:inline-flex;align-items:center;gap:6px">
                <details class="s3Info">
                  <summary aria-label="${k} 작동 원리" title="${k} 작동 원리 설명">i</summary>
                  <div class="s3InfoPop">${infoHtml}</div>
                </details>
                <small id="s3Dist_${k}" style="opacity:.75;font-weight:600">0.0 km</small>
                <span class="s3Tag ${k}">${k.toUpperCase()}</span>
              </span>
            </div>
            <div id="s3Map_${k}" class="s3Map"></div>
            <div id="s3Now_${k}" class="s3Now">대기 중</div>
            <div class="s3Stats">
              <div class="s3Stat"><small>고유 감지</small><b id="s3Cnt_${k}">0</b></div>
              <div class="s3Stat"><small>구간 전이</small><b id="s3Sec_${k}">0</b></div>
              <div class="s3Stat"><small>${subLbl}</small><b id="s3Sub_${k}">0</b></div>
            </div>
            <div id="s3Log_${k}" class="s3Log"></div>
          </div>
        `).join('')}
      </div>

      <div class="glass s3Diff">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <strong style="font-size:13px">차이 카메라 비교 (v1 vs v2 vs v3 · 행 클릭 시 3개 지도 동시 이동)</strong>
          <span id="s3DiffCnt" style="font-size:12px;color:#a78bfa;font-weight:700">0건</span>
        </div>
        <div style="max-height:240px;overflow:auto">
          <table>
            <thead><tr><th>ID</th><th>도로명 / 위치</th><th>제한</th><th>v1</th><th>v2</th><th>v3</th><th>최초 km</th></tr></thead>
            <tbody id="s3DiffBody"></tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  const $ = (s) => root.querySelector(s);
  const infoPops = [...root.querySelectorAll('details.s3Info')];
  infoPops.forEach((d) => d.addEventListener('toggle', () => {
    if (d.open) infoPops.forEach((o) => { if (o !== d) o.open = false; });
  }));
  const onDocClickInfo = (e) => {
    infoPops.forEach((d) => { if (d.open && !d.contains(e.target)) d.open = false; });
  };
  document.addEventListener('click', onDocClickInfo);
  const data = await ensureAllData();

  let activeCfg = { ...(speedcamCfg || {}) };
  let track = null;
  let curRouteObj = null;
  let curRouteKey = 'naju_galmi_seohaean';

  let playing = false;
  let mult = 10;
  let baseMult = 10;
  let autoSlow = true;
  let wasInEvent = false;
  let follow = true;
  let autoCruise = true;
  let manualCruiseKph = 60;
  let lastTs = null;
  let rafId = 0;
  let simTimeS = 0;
  let simSessionId = `sim3_${Date.now()}`;
  let simLogQueue = [];
  let simFlushTimer = null;

  const alarmAudio = new Audio('./airbus_overspeed.wav?v=20261227-1');
  alarmAudio.loop = true;
  const boeingAlarm = new BoeingClacker();
  const bombardierAlarm = new BombardierOverspeed();

  const VER_KEYS = ['v1', 'v2', 'v3'];
  const COLORS = { v1: '#38bdf8', v2: '#a78bfa', v3: '#34d399' };
  const views = {};

  for (const k of VER_KEYS) {
    const map = L.map($(`#s3Map_${k}`), { zoomControl: true, preferCanvas: true }).setView([35.0185, 126.7905], 14);
    baseLayerFn(map);
    views[k] = {
      map,
      routeLayer: null,
      sectionLayer: L.layerGroup().addTo(map),
      camLayer: L.layerGroup().addTo(map),
      camMarkers: new Map(),
      fovPoly: L.polygon([], { color: COLORS[k], weight: 1.4, fillColor: COLORS[k], fillOpacity: 0.14 }).addTo(map),
      targetLine: L.polyline([], { color: '#f59e0b', weight: 2.2, dashArray: '5 5' }).addTo(map),
      carMarker: null,
      lastCamHitId: null,
    };
  }

  let engines = {};
  let st = {};

  function makeEngines() {
    engines = {
      v1: new KrSpeedCamSim(data.g1, activeCfg),
      v2: new KrSpeedCamSimV2(data.g2, activeCfg),
      v3: new KrSpeedCamSimP2(data.g3, activeCfg),
    };
  }

  function makeStates(initKph) {
    st = {};
    for (const k of VER_KEYS) {
      st[k] = {
        distM: 0,
        egoKph: initKph,
        ids: new Set(),
        secCount: 0,
        prevSec: null,
        lastSig: '',
        events: [],
        firstKm: new Map(),
        suppBrg: 0,
        suppLeft: 0,
        aliasHits: 0,
        lastRes: null,
      };
    }
  }

  function flushSimLogs() {
    if (!simLogQueue.length) return;
    const batch = simLogQueue.splice(0, 150);
    fetch(SIM_LOG_URL, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_id: simSessionId, route_label: track ? track.label : '', events: batch }),
      keepalive: true,
    }).catch(() => {});
  }
  simFlushTimer = setInterval(flushSimLogs, 2500);

  function renderCfgSummary() {
    const c = activeCfg;
    const mode = (c.overspeed_alert !== false && c.mute_manual_drive) ? 'OP 주행 중'
      : (c.overspeed_alert === false && c.mute_manual_drive) ? '수동 주행 중'
      : (c.overspeed_alert !== false && !c.mute_manual_drive) ? '모두' : '꺼짐';
    const off = Number(c.offset_kph ?? 0);
    $('#simCfgSummary').textContent =
      `개발 단속설정: ${c.enabled !== false ? 'ON' : 'OFF'} · 오프셋 ${off >= 0 ? '+' + off : off} · 경보 ${mode}(+${Number(c.overspeed_margin_kph ?? 5)}) · 구간 ${c.section_speed !== false ? 'ON' : 'OFF'} · 스쿨존 ${c.school_zone !== false ? 'ON' : 'OFF'}`;
  }
  renderCfgSummary();

  function makeCarIcon(brg, htmlBubble, isCam, colorHex) {
    return L.divIcon({
      className: '',
      iconSize: [0, 0],
      iconAnchor: [0, 0],
      html: `<div class="carWrap">
        <div class="carBubble ${isCam ? 'cam' : ''}">${htmlBubble}</div>
        <svg class="carArrow" style="transform:rotate(${brg}deg)" viewBox="0 0 32 32">
          <polygon points="16,2 27,28 16,22 5,28" fill="${isCam ? '#f59e0b' : colorHex}" stroke="#ffffff" stroke-width="2"/>
        </svg>
      </div>`,
    });
  }

  function buildReport() {
    const allIds = new Set([...st.v1.ids, ...st.v2.ids, ...st.v3.ids]);
    const diffs = [];
    for (const id of allIds) {
      const h1 = st.v1.ids.has(id), h2 = st.v2.ids.has(id), h3 = st.v3.ids.has(id);
      if (h1 === h2 && h2 === h3) continue;
      const km = Math.min(st.v1.firstKm.get(id) ?? 9999, st.v2.firstKm.get(id) ?? 9999, st.v3.firstKm.get(id) ?? 9999);
      const row = data.byId.get(id);
      diffs.push({ id, km: Number(km.toFixed(3)), limit: row ? row[3] : null, road: row ? row[7] : '', place: row ? row[10] : '', v1: h1, v2: h2, v3: h3 });
    }
    diffs.sort((a, b) => a.km - b.km);
    return {
      meta: {
        exported_at: new Date().toISOString(),
        route_key: curRouteKey,
        route_label: track ? track.label : '',
        total_km: track ? Number((track.totalM / 1000).toFixed(3)) : 0,
        independent_mode: Boolean($('#simIndep')?.checked),
        speedcam_config: activeCfg,
      },
      summary: {
        v1: { unique_ids: st.v1.ids.size, section_entries: st.v1.secCount, events: st.v1.events.length, ids: [...st.v1.ids].sort((a, b) => a - b) },
        v2: { unique_ids: st.v2.ids.size, section_entries: st.v2.secCount, suppressed_left: st.v2.suppLeft, alias_hits: st.v2.aliasHits, events: st.v2.events.length, ids: [...st.v2.ids].sort((a, b) => a - b) },
        v3: { unique_ids: st.v3.ids.size, section_entries: st.v3.secCount, suppressed_bearing: st.v3.suppBrg, events: st.v3.events.length, ids: [...st.v3.ids].sort((a, b) => a - b) },
      },
      diff_cameras: diffs,
      events: { v1: st.v1.events, v2: st.v2.events, v3: st.v3.events },
    };
  }

  function downloadJsonReport() {
    const report = buildReport();
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `sim3_compare_${curRouteKey}_${ts}.json`;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function pretraceSections(k) {
    const v = views[k];
    v.sectionLayer.clearLayers();
    const eng = k === 'v1' ? new KrSpeedCamSim(data.g1, activeCfg)
      : k === 'v2' ? new KrSpeedCamSimV2(data.g2, activeCfg)
      : new KrSpeedCamSimP2(data.g3, activeCfg);
    let spanPts = [];
    let spanLim = 0;
    let preT = 0;
    for (let d = 0; d <= track.totalM; d += 25.0) {
      const pt = sampleTrackAt(track, d);
      const vk = pt.isHw ? 100.0 : 60.0;
      preT += 25.0 / (vk / 3.6);
      eng.lookup(pt.lat, pt.lon, pt.brg, vk, vk, pt.roadName, preT);
      if (eng.activeSection) {
        spanPts.push([pt.lat, pt.lon]);
        spanLim = eng.activeSection.limitKph;
      } else if (spanPts.length >= 2) {
        L.polyline(spanPts, { color: '#facc15', weight: 6, opacity: 0.88 })
          .bindPopup(`<b>[${k.toUpperCase()}] 구간단속 활성 구간</b><br>제한: ${spanLim} km/h · 길이: ${(spanPts.length * 25 / 1000).toFixed(2)} km`)
          .addTo(v.sectionLayer);
        spanPts = [];
      } else {
        spanPts = [];
      }
    }
    if (spanPts.length >= 2) {
      L.polyline(spanPts, { color: '#facc15', weight: 6, opacity: 0.88 })
        .bindPopup(`<b>[${k.toUpperCase()}] 구간단속 활성 구간</b><br>제한: ${spanLim} km/h · 길이: ${(spanPts.length * 25 / 1000).toFixed(2)} km`)
        .addTo(v.sectionLayer);
    }
  }

  function loadTrack(routeObj, keyName = 'custom') {
    playing = false;
    $('#simPlay').textContent = '▶ 재생';
    if (!alarmAudio.paused) { alarmAudio.pause(); alarmAudio.currentTime = 0; }
    flushSimLogs();

    curRouteObj = routeObj;
    curRouteKey = keyName;
    simSessionId = `sim3_${new Date().toISOString().replace(/[:.]/g, '-')}`;
    simLogQueue = [];
    track = buildRouteTrack(routeObj);
    simTimeS = 0;
    wasInEvent = false;
    makeEngines();
    makeStates(Number($('#simCityKph').value || 60));

    const nearV1 = corridorCameras(data.g1, track.poly);
    const p0 = sampleTrackAt(track, 0);

    for (const k of VER_KEYS) {
      const v = views[k];
      if (v.routeLayer) v.routeLayer.remove();
      v.routeLayer = L.polyline(track.poly, { color: COLORS[k], weight: 3.5, opacity: 0.72 }).addTo(v.map);
      pretraceSections(k);
      v.camLayer.clearLayers();
      v.camMarkers.clear();
      for (const c of nearV1) {
        const [cid, clat, clon, lim, ct, sp, sl, rn, rk, rd, pl] = c;
        const cls = sp > 0 ? 'camPin sec' : 'camPin';
        const mk = L.marker([clat, clon], {
          icon: L.divIcon({ className: '', iconSize: [22, 22], iconAnchor: [11, 11], html: `<div class="${cls}">${lim}</div>` }),
        }).bindPopup(`<b>#${cid} · ${lim} km/h</b><br>${rn || '-'} (${rk || '-'})<br>방향코드: ${rd || '-'} · 유형: ${ct}${sp ? ` · 구간(${sp})` : ''}<br>${pl || ''}`);
        mk.addTo(v.camLayer);
        v.camMarkers.set(cid, { mk, c });
      }
      v.map.setView([p0.lat, p0.lon], 14, { animate: false });
      $(`#s3Log_${k}`).innerHTML = '';
    }

    $('#simSlider').max = String(Math.round(track.totalM));
    $('#simSlider').value = '0';
    renderDiffTable();
    stepFrame(0);
  }

  function recordEngineStep(k, km, res, pCur) {
    const s = st[k];
    const eng = engines[k];
    if (k === 'v3' && eng.lastStats?.suppressedBearing) s.suppBrg += eng.lastStats.suppressedBearing;
    if (k === 'v2' && eng.lastStats) {
      if (eng.lastStats.suppressedLeft) s.suppLeft += eng.lastStats.suppressedLeft;
      if (eng.lastStats.aliasMatched) s.aliasHits += eng.lastStats.aliasMatched;
    }

    const curSec = eng.activeSection;
    if (Boolean(curSec) !== Boolean(s.prevSec)) {
      if (curSec) {
        s.secCount += 1;
        const txt = `구간진입 ${curSec.limitKph} (${curSec.roadName || pCur.roadName || '-'})`;
        s.events.push({ km: Number(km.toFixed(3)), id: curSec.id, lim: curSec.limitKph, road: curSec.roadName || '', cls: 'sec', text: txt });
        simLogQueue.push({ ts: new Date().toISOString(), ver: k, km: Number(km.toFixed(3)), cls: 'sec', text: txt });
      } else if (s.prevSec) {
        const tm = Math.round(s.prevSec.traveledM || 0);
        const cls = tm < 800 ? 'warn' : 'sec';
        const txt = `구간종료 ${tm}m${eng.lastSectionExit?.reason ? ` (${eng.lastSectionExit.reason})` : ''}`;
        s.events.push({ km: Number(km.toFixed(3)), id: s.prevSec.id, lim: s.prevSec.limitKph, road: s.prevSec.roadName || '', cls, text: txt });
        simLogQueue.push({ ts: new Date().toISOString(), ver: k, km: Number(km.toFixed(3)), cls, text: txt });
      }
      s.prevSec = curSec ? { ...curSec } : null;
    } else if (curSec && s.prevSec) {
      s.prevSec = { ...curSec };
    }

    if (res && res.camType !== 'section') {
      s.ids.add(res.id);
      if (!s.firstKm.has(res.id)) s.firstKm.set(res.id, km);
      const sig = `${res.id}:${res.camType}:${res.rawLimitKph}`;
      if (sig !== s.lastSig) {
        s.lastSig = sig;
        const rsn = res.decisionReason || res.v2Reason || '';
        const txt = `#${res.id} ${res.rawLimitKph} · ${res.roadName || '-'}${rsn ? ` [${rsn}]` : ''}`;
        s.events.push({ km: Number(km.toFixed(3)), id: res.id, lim: res.rawLimitKph, road: res.roadName || '', reason: rsn, cls: '', text: txt });
        simLogQueue.push({ ts: new Date().toISOString(), ver: k, km: Number(km.toFixed(3)), cls: '', text: txt });
      }
    } else if (!res) {
      s.lastSig = '';
    }
  }

  function renderDiffTable() {
    const allIds = new Set([...st.v1.ids, ...st.v2.ids, ...st.v3.ids]);
    const diffs = [];
    for (const id of allIds) {
      const h1 = st.v1.ids.has(id), h2 = st.v2.ids.has(id), h3 = st.v3.ids.has(id);
      if (h1 === h2 && h2 === h3) continue;
      const km = Math.min(st.v1.firstKm.get(id) ?? 9999, st.v2.firstKm.get(id) ?? 9999, st.v3.firstKm.get(id) ?? 9999);
      diffs.push({ id, h1, h2, h3, km });
    }
    diffs.sort((a, b) => a.km - b.km);
    $('#s3DiffCnt').textContent = `${diffs.length}건`;
    $('#s3DiffBody').innerHTML = diffs.map((d) => {
      const row = data.byId.get(d.id);
      const label = row ? `${row[7]} · ${(row[10] || '').slice(0, 26)}` : '';
      const lim = row ? `${row[3]}` : '-';
      return `<tr data-km="${d.km}"><td>#${d.id}</td><td>${label}</td><td>${lim}</td><td class="${d.h1 ? 'ok' : 'no'}">${d.h1 ? '✓' : '—'}</td><td class="${d.h2 ? 'ok' : 'no'}">${d.h2 ? '✓' : '—'}</td><td class="${d.h3 ? 'ok' : 'no'}">${d.h3 ? '✓' : '—'}</td><td>${d.km.toFixed(2)}km</td></tr>`;
    }).join('');
  }

  function renderAllViews(cityKph, hwKph) {
    let anyEvent = false;
    const overByVer = { v1: false, v2: false, v3: false };

    for (const k of VER_KEYS) {
      const v = views[k];
      const s = st[k];
      const pos = sampleTrackAt(track, s.distM);
      const curCruise = autoCruise ? (pos.isHw ? hwKph : cityKph) : manualCruiseKph;
      const res = s.lastRes;
      const opMax = res && res.limitKph < curCruise ? res.limitKph : curCruise;
      const isCamLimit = Boolean(res && res.limitKph < curCruise);
      const isOver = isOverspeedCfg(activeCfg, res, s.egoKph);
      if (isCamLimit || engines[k].activeSection || isOver) anyEvent = true;
      overByVer[k] = isOver;

      const fovHalf = res && res.nextDistM > 120 ? (k === 'v1' ? 32 : 30) : 28;
      v.fovPoly.setLatLngs(fovPolygon(pos.lat, pos.lon, pos.brg, MAX_LOOKAHEAD_M, fovHalf));
      v.fovPoly.setStyle({ color: res ? '#f59e0b' : COLORS[k], fillColor: res ? '#f59e0b' : COLORS[k] });

      if (v.lastCamHitId && v.camMarkers.has(v.lastCamHitId)) {
        const { mk, c } = v.camMarkers.get(v.lastCamHitId);
        mk.setIcon(L.divIcon({ className: '', iconSize: [22, 22], iconAnchor: [11, 11], html: `<div class="camPin ${c[5] > 0 ? 'sec' : ''}">${c[3]}</div>` }));
      }
      v.lastCamHitId = res ? res.id : null;
      if (res && res.lat != null && res.lon != null) {
        v.targetLine.setLatLngs([[pos.lat, pos.lon], [res.lat, res.lon]]);
        if (v.camMarkers.has(res.id)) {
          const { mk, c } = v.camMarkers.get(res.id);
          mk.setIcon(L.divIcon({ className: '', iconSize: [22, 22], iconAnchor: [11, 11], html: `<div class="camPin hit">${c[3]}</div>` }));
        }
      } else {
        v.targetLine.setLatLngs([]);
      }

      const overBadge = isOver ? ' <span style="color:#f87171">🔊</span>' : '';
      const bubble = `<div>${Math.round(s.egoKph)} · MAX <b style="color:${isCamLimit ? '#fbbf24' : '#34d399'}">${opMax}</b>${overBadge}</div>` +
        `<div style="font-size:9.5px;opacity:.85">${pos.roadName || (pos.isHw ? '고속' : '일반')}${res && res.nextDistM != null ? ` · ${res.nextDistM}m` : ''}</div>`;
      if (!v.carMarker) {
        v.carMarker = L.marker([pos.lat, pos.lon], { icon: makeCarIcon(pos.brg, bubble, isCamLimit, COLORS[k]), zIndexOffset: 1000 }).addTo(v.map);
      } else {
        v.carMarker.setLatLng([pos.lat, pos.lon]);
        v.carMarker.setIcon(makeCarIcon(pos.brg, bubble, isCamLimit, COLORS[k]));
      }
      if (follow) v.map.setView([pos.lat, pos.lon], v.map.getZoom(), { animate: false });

      $(`#s3Dist_${k}`).textContent = `${(s.distM / 1000).toFixed(1)} km`;
      const nowEl = $(`#s3Now_${k}`);
      if (res) {
        nowEl.className = 's3Now active';
        const rsn = res.decisionReason || res.v2Reason || '';
        nowEl.textContent = `#${res.id} ${res.limitKph}km/h · ${res.roadName || '-'} (${res.nextDistM ?? '-'}m)${rsn ? ` [${rsn}]` : ''}`;
      } else {
        nowEl.className = 's3Now';
        nowEl.textContent = engines[k].activeSection ? `구간단속 유지 ${engines[k].activeSection.limitKph}km/h` : '감지 없음';
      }
      $(`#s3Cnt_${k}`).textContent = String(s.ids.size);
      $(`#s3Sec_${k}`).textContent = String(s.secCount);
      $(`#s3Sub_${k}`).textContent = k === 'v3' ? String(s.suppBrg) : k === 'v2' ? `${s.suppLeft}/${s.aliasHits}` : String(s.events.length);

      const logEl = $(`#s3Log_${k}`);
      logEl.innerHTML = s.events.slice(-35).reverse().map((ev) => {
        const diff = ev.id != null && !(st.v1.ids.has(ev.id) && st.v2.ids.has(ev.id) && st.v3.ids.has(ev.id));
        const cls = [ev.cls, diff ? 'diff' : ''].filter(Boolean).join(' ');
        return `<button type="button" class="simLog ${cls}" data-km="${ev.km}"><span>${ev.text}</span><span style="opacity:.7">${ev.km.toFixed(1)}km</span></button>`;
      }).join('');
    }

    const pos1 = sampleTrackAt(track, st.v1.distM);
    const curCruise1 = autoCruise ? (pos1.isHw ? hwKph : cityKph) : manualCruiseKph;
    $('#simCruiseBadge').textContent = `SET ${curCruise1}`;
    $('#simKmLbl').textContent = `${(st.v1.distM / 1000).toFixed(1)} / ${(track.totalM / 1000).toFixed(1)} km`;
    $('#simSlider').value = String(Math.round(st.v1.distM));
    $('#simRoadLbl').textContent = `${pos1.roadName || '-'} (${pos1.isHw ? '고속' : '시내'})`;

    // v1 = Airbus, v2 = Boeing Clacker, v3 = Bombardier Overspeed
    if (playing && overByVer.v1) {
      if (alarmAudio.paused) alarmAudio.play().catch(() => {});
    } else if (!alarmAudio.paused) {
      alarmAudio.pause();
      alarmAudio.currentTime = 0;
    }
    if (playing && overByVer.v2) boeingAlarm.start();
    else boeingAlarm.stop();
    if (playing && overByVer.v3) bombardierAlarm.start();
    else bombardierAlarm.stop();

    renderDiffTable();
    return anyEvent;
  }

  function stepFrame(dtRealS) {
    if (!track) return;
    const cityKph = Math.max(20, Number($('#simCityKph').value || 60));
    const hwKph = Math.max(40, Number($('#simHwKph').value || 130));
    const indep = Boolean($('#simIndep')?.checked);

    let finishedNow = false;
    if (dtRealS > 0) {
      let remSim = dtRealS * mult;
      const maxSub = 0.25;
      while (remSim > 1e-6) {
        const dtSim = Math.min(maxSub, remSim);
        remSim -= dtSim;
        simTimeS += dtSim;

        let allDone = true;
        for (const k of VER_KEYS) {
          const s = st[k];
          if (!indep && k !== 'v1') s.distM = st.v1.distM;
          if (s.distM >= track.totalM) continue;
          allDone = false;

          const pCur = sampleTrackAt(track, s.distM);
          const cSet = autoCruise ? (pCur.isHw ? hwKph : cityKph) : manualCruiseKph;
          const oLim = pCur.isHw ? 100.0 : 60.0;
          const res = engines[k].lookup(pCur.lat, pCur.lon, pCur.brg, s.egoKph, oLim, pCur.roadName, simTimeS);
          s.lastRes = res;

          const tgt = res && res.limitKph < cSet ? res.limitKph : cSet;
          const diff = tgt - s.egoKph;
          const rate = diff < 0 ? 5.0 : 6.0;
          s.egoKph = Math.max(10, s.egoKph + Math.sign(diff) * Math.min(Math.abs(diff), rate * dtSim));
          if (indep || k === 'v1') {
            s.distM = Math.min(track.totalM, s.distM + (s.egoKph / 3.6) * dtSim);
          } else {
            s.distM = st.v1.distM;
          }
          recordEngineStep(k, s.distM / 1000.0, res, pCur);
        }
        if (allDone) {
          finishedNow = true;
          break;
        }
      }
      if (finishedNow || VER_KEYS.every((k) => st[k].distM >= track.totalM)) {
        playing = false;
        $('#simPlay').textContent = '▶ 재생';
        flushSimLogs();
        if ($('#simAutoJson')?.checked) downloadJsonReport();
      }
    } else {
      for (const k of VER_KEYS) {
        const s = st[k];
        const pCur = sampleTrackAt(track, s.distM);
        const cSet = autoCruise ? (pCur.isHw ? hwKph : cityKph) : manualCruiseKph;
        const oLim = pCur.isHw ? 100.0 : 60.0;
        const res = engines[k].lookup(pCur.lat, pCur.lon, pCur.brg, s.egoKph, oLim, pCur.roadName, simTimeS);
        s.lastRes = res;
        s.egoKph = res && res.limitKph < cSet ? res.limitKph : cSet;
      }
    }

    const inEventNow = renderAllViews(cityKph, hwKph);
    if (autoSlow && dtRealS > 0) {
      if (inEventNow && !wasInEvent) {
        baseMult = mult;
        mult = 1;
        $('#simMultSel').value = '1';
      } else if (!inEventNow && wasInEvent) {
        mult = baseMult;
        $('#simMultSel').value = String(baseMult);
      }
    }
    wasInEvent = inEventNow;
  }

  function loop(ts) {
    if (lastTs === null) lastTs = ts;
    const dt = Math.min(0.1, (ts - lastTs) / 1000.0);
    lastTs = ts;
    try {
      if (playing) stepFrame(dt);
    } catch (err) {
      console.error('[sim3]', err);
      playing = false;
      $('#simPlay').textContent = '▶ 재생';
    }
    rafId = requestAnimationFrame(loop);
  }
  rafId = requestAnimationFrame(loop);

  function jumpToMeters(targetM) {
    if (!track) return;
    const clamped = Math.max(0, Math.min(track.totalM, targetM));
    for (const k of VER_KEYS) {
      st[k].distM = clamped;
      engines[k].reset();
      st[k].prevSec = null;
      st[k].lastSig = '';
    }
    stepFrame(0);
  }

  function runInstantFull() {
    if (!curRouteObj) return;
    loadTrack(curRouteObj, curRouteKey);
    const cityKph = Math.max(20, Number($('#simCityKph').value || 60));
    const hwKph = Math.max(40, Number($('#simHwKph').value || 130));
    let d = 0;
    while (d < track.totalM) {
      d = Math.min(track.totalM, d + 20.0);
      const pCur = sampleTrackAt(track, d);
      const cSet = autoCruise ? (pCur.isHw ? hwKph : cityKph) : manualCruiseKph;
      const oLim = pCur.isHw ? 100.0 : 60.0;
      simTimeS += 20.0 / (cSet / 3.6);
      for (const k of VER_KEYS) {
        st[k].distM = d;
        st[k].egoKph = cSet;
        const res = engines[k].lookup(pCur.lat, pCur.lon, pCur.brg, cSet, oLim, pCur.roadName, simTimeS);
        st[k].lastRes = res;
        recordEngineStep(k, d / 1000.0, res, pCur);
      }
    }
    renderAllViews(cityKph, hwKph);
    for (const k of VER_KEYS) views[k].map.fitBounds(views[k].routeLayer.getBounds(), { padding: [12, 12] });
    flushSimLogs();
    if ($('#simAutoJson')?.checked) downloadJsonReport();
  }

  async function searchKakaoPlace(kwInput, coordInput, dropEl) {
    const q = (kwInput.value || '').trim();
    if (!q) return;
    dropEl.innerHTML = '<button type="button">검색 중...</button>';
    dropEl.classList.add('open');
    try {
      const res = await fetch(`https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(q)}&size=7`, {
        headers: { Authorization: `KakaoAK ${KAKAO_REST_KEY}` },
      });
      const d = await res.json();
      const docs = d.documents || [];
      if (!docs.length) { dropEl.innerHTML = '<button type="button">검색 결과가 없습니다</button>'; return; }
      dropEl.innerHTML = '';
      for (const doc of docs) {
        const b = document.createElement('button');
        b.type = 'button';
        b.innerHTML = `<b>${doc.place_name}</b><small>${doc.road_address_name || doc.address_name || ''}</small>`;
        b.onclick = () => {
          coordInput.value = `${Number(doc.y).toFixed(5)}, ${Number(doc.x).toFixed(5)}`;
          kwInput.value = doc.place_name;
          dropEl.classList.remove('open');
        };
        dropEl.appendChild(b);
      }
    } catch (e) {
      dropEl.innerHTML = `<button type="button">검색 실패: ${e}</button>`;
    }
  }

  $('#simStartSearch').onclick = () => searchKakaoPlace($('#simStartKw'), $('#simStart'), $('#simStartDrop'));
  $('#simEndSearch').onclick = () => searchKakaoPlace($('#simEndKw'), $('#simEnd'), $('#simEndDrop'));
  $('#simStartKw').onkeydown = (e) => { if (e.key === 'Enter') searchKakaoPlace($('#simStartKw'), $('#simStart'), $('#simStartDrop')); };
  $('#simEndKw').onkeydown = (e) => { if (e.key === 'Enter') searchKakaoPlace($('#simEndKw'), $('#simEnd'), $('#simEndDrop')); };

  function adjustCruise(delta) {
    const pos = track ? sampleTrackAt(track, st.v1.distM) : { isHw: false };
    const cityKph = Math.max(20, Number($('#simCityKph').value || 60));
    const hwKph = Math.max(40, Number($('#simHwKph').value || 130));
    if (autoCruise) {
      manualCruiseKph = pos.isHw ? hwKph : cityKph;
      autoCruise = false;
      $('#simAutoCruise').classList.remove('active');
    }
    manualCruiseKph = Math.max(20, Math.min(180, manualCruiseKph + delta));
    stepFrame(0);
  }
  $('#simAutoCruise').onclick = () => {
    autoCruise = !autoCruise;
    $('#simAutoCruise').classList.toggle('active', autoCruise);
    stepFrame(0);
  };
  $('#simCrM10').onclick = () => adjustCruise(-10);
  $('#simCrM1').onclick = () => adjustCruise(-1);
  $('#simCrP1').onclick = () => adjustCruise(1);
  $('#simCrP10').onclick = () => adjustCruise(10);

  $('#simPreset').onchange = () => {
    const key = $('#simPreset').value;
    const r = data.routes[key];
    if (r) {
      const first = r.steps[0][2][0];
      const lastSt = r.steps[r.steps.length - 1][2];
      const last = lastSt[lastSt.length - 1];
      $('#simStart').value = `${first[0].toFixed(4)}, ${first[1].toFixed(4)}`;
      $('#simEnd').value = `${last[0].toFixed(4)}, ${last[1].toFixed(4)}`;
      loadTrack(r, key);
    }
  };

  $('#simFetchRoute').onclick = async () => {
    const [sLat, sLon] = $('#simStart').value.split(',').map(Number);
    const [eLat, eLon] = $('#simEnd').value.split(',').map(Number);
    if (![sLat, sLon, eLat, eLon].every(Number.isFinite)) return alert('위도, 경도 형식으로 입력하거나 장소를 검색해 주세요.');
    $('#simFetchRoute').textContent = '조회 중...';
    try {
      let loaded = false;
      try {
        const kUrl = `https://apis-navi.kakaomobility.com/v1/directions?origin=${sLon},${sLat}&destination=${eLon},${eLat}&priority=RECOMMEND`;
        const kRes = await fetch(kUrl, { headers: { Authorization: `KakaoAK ${KAKAO_REST_KEY}`, 'Content-Type': 'application/json' } });
        if (kRes.ok) {
          const kData = await kRes.json();
          const rt = kData.routes && kData.routes[0];
          if (rt && rt.sections && rt.sections.length) {
            const steps = [];
            for (const sec of rt.sections) {
              for (const rd of sec.roads || []) {
                const rn = (rd.name || '').trim();
                const vtx = rd.vertexes || [];
                const pts = [];
                for (let i = 0; i + 1 < vtx.length; i += 2) pts.push([vtx[i + 1], vtx[i]]);
                if (pts.length >= 2) {
                  const isHw = (rn.includes('고속도로') || rn.includes('고속국도') || Number(rd.traffic_speed || 0) >= 80) ? 1 : 0;
                  steps.push([rn, isHw, pts]);
                }
              }
            }
            if (steps.length) {
              loadTrack({ label: '카카오내비 경로', dist_km: Math.round(rt.summary.distance / 100) / 10, steps }, 'kakao_custom');
              loaded = true;
            }
          }
        }
      } catch (ke) {
        console.warn('[sim3] Kakao directions fallback to OSRM:', ke);
      }
      if (!loaded) {
        const url = `https://router.project-osrm.org/route/v1/driving/${sLon},${sLat};${eLon},${eLat}?overview=false&geometries=geojson&steps=true`;
        const d = (await (await fetch(url)).json()).routes[0];
        const steps = [];
        for (const leg of d.legs) {
          for (const s of leg.steps) {
            const rn = (s.name || '').trim();
            const dur = Math.max(0.1, Number(s.duration || 1));
            const dist = Number(s.distance || 0);
            const isHw = (rn.includes('고속도로') || rn.includes('고속국도') || (s.speed || 0) >= 22 || (dist / dur) * 3.6 >= 80) ? 1 : 0;
            steps.push([rn, isHw, s.geometry.coordinates.map(([lo, la]) => [la, lo])]);
          }
        }
        loadTrack({ label: 'OSRM 경로', dist_km: Math.round(d.distance / 100) / 10, steps }, 'osrm_custom');
      }
    } catch (e) {
      alert('경로 조회 실패: ' + e);
    } finally {
      $('#simFetchRoute').textContent = '카카오내비 경로';
    }
  };

  $('#simPlay').onclick = () => {
    playing = !playing;
    $('#simPlay').textContent = playing ? '⏸ 일시정지' : '▶ 재생';
    if (!playing && !alarmAudio.paused) { alarmAudio.pause(); alarmAudio.currentTime = 0; }
  };
  $('#simInstant').onclick = runInstantFull;
  $('#simBack500').onclick = () => jumpToMeters(st.v1.distM - 500);
  $('#simBack100').onclick = () => jumpToMeters(st.v1.distM - 100);
  $('#simFwd100').onclick = () => jumpToMeters(st.v1.distM + 100);
  $('#simReset').onclick = () => { if (curRouteObj) loadTrack(curRouteObj, curRouteKey); };
  $('#simFollow').onclick = () => {
    follow = !follow;
    $('#simFollow').classList.toggle('active', follow);
  };
  $('#simMultSel').onchange = () => {
    mult = Number($('#simMultSel').value || 10);
    if (!wasInEvent) baseMult = mult;
  };
  $('#simAutoSlow').onclick = () => {
    autoSlow = !autoSlow;
    $('#simAutoSlow').classList.toggle('active', autoSlow);
    if (!autoSlow && wasInEvent) {
      mult = baseMult;
      $('#simMultSel').value = String(baseMult);
    }
  };
  $('#simSlider').oninput = () => jumpToMeters(Number($('#simSlider').value || 0));
  $('#simDownloadJson').onclick = downloadJsonReport;
  $('#simRefreshCfg').onclick = async () => {
    if (!fetchCfgFn) return;
    const fresh = await fetchCfgFn(true);
    activeCfg = { ...activeCfg, ...(fresh || {}) };
    renderCfgSummary();
    if (curRouteObj) loadTrack(curRouteObj, curRouteKey);
  };

  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-km]');
    if (el) jumpToMeters(Number(el.dataset.km) * 1000);
  });

  loadTrack(data.routes.naju_galmi_seohaean, 'naju_galmi_seohaean');
  if (iconsFn) iconsFn();

  return () => {
    cancelAnimationFrame(rafId);
    if (simFlushTimer) clearInterval(simFlushTimer);
    flushSimLogs();
    if (!alarmAudio.paused) alarmAudio.pause();
    boeingAlarm.dispose();
    bombardierAlarm.dispose();
    document.removeEventListener('click', onDocClickInfo);
    for (const k of VER_KEYS) {
      try { views[k].map.remove(); } catch {}
    }
  };
}

export async function openAllCamsModal(baseLayerFn, initFilter = 'all') {
  const existing = document.getElementById('allCamsModal');
  if (existing) existing.remove();

  const [data, allCands] = await Promise.all([ensureAllData(), fetchAiCandidates()]);
  const cams = data.p2 || [];
  if (!secPathsCache) {
    secPathsCache = await fetch(SEC_PATHS_URL).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  }
  const activeCands0 = getActiveCandidates(allCands);
  const custom0 = loadCustomCams();

  const overlay = document.createElement('div');
  overlay.id = 'allCamsModal';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:10000;background:rgba(2,6,23,.76);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:16px';
  overlay.innerHTML = `
    <style>
      #allCamsBox{width:min(1320px,95vw);height:min(860px,90vh);background:#0b1220;color:#f1f5f9;border:1px solid rgba(148,163,184,.28);border-radius:18px;box-shadow:0 28px 64px rgba(0,0,0,.72);display:flex;flex-direction:column;overflow:hidden}
      #allCamsHead{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:11px 14px;border-bottom:1px solid rgba(255,255,255,.1);background:rgba(15,23,42,.92)}
      #allCamsHead .acTitle{font-size:14px;font-weight:800;display:flex;align-items:center;gap:8px}
      #allCamsHead .acFilters{display:flex;flex-wrap:wrap;gap:5px;align-items:center}
      #allCamsHead .acChip{padding:4px 10px;border-radius:999px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.06);color:#cbd5e1;font-size:11.5px;font-weight:700;cursor:pointer}
      #allCamsHead .acChip.active{background:rgba(16,185,129,.22);border-color:#10b981;color:#34d399}
      #allCamsHead .acClose{width:32px;height:32px;border-radius:999px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.08);color:#f8fafc;font-size:16px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
      #allCamsHead .acClose:hover{background:rgba(239,68,68,.28);border-color:#ef4444;color:#fecaca}
      #allCamsMap{flex:1;width:100%;background:#070d1a}
      #allCamsFoot{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;padding:7px 14px;font-size:11.5px;color:#94a3b8;border-top:1px solid rgba(255,255,255,.08);background:rgba(15,23,42,.92)}
      .acLeg{display:inline-flex;align-items:center;gap:10px;flex-wrap:wrap}
      .acLeg i{width:9px;height:9px;border-radius:50%;display:inline-block;margin-right:3px;vertical-align:middle}
    </style>
    <div id="allCamsBox">
      <div id="allCamsHead">
        <div class="acTitle">
          <span>🗺 전국 과속 단속카메라 지도</span>
          <small id="acCnt" style="font-weight:700;color:#38bdf8">${cams.length.toLocaleString()}건</small>
        </div>
        <div class="acFilters">
          <button type="button" class="acChip active" data-f="all">전체</button>
          <button type="button" class="acChip" data-f="section">구간단속</button>
          <button type="button" class="acChip" data-f="matched">OSM 일방통행</button>
          <button type="button" class="acChip" data-f="school">어린이보호(≤30)</button>
          <button type="button" class="acChip" data-f="ai" id="acAiChip" style="border-color:rgba(249,115,22,.55);color:#fdba74">📍 AI 후보 (${activeCands0.length})</button>
          <button type="button" class="acChip" data-f="custom" id="acCustomChip" style="border-color:rgba(16,185,129,.55);color:#6ee7b7">⭐ 내 커스텀 (${custom0.length})</button>
          <button type="button" class="acChip" id="acExportCustom" title="수동 매핑 커스텀 카메라 JSON 내려받기">⬇ 커스텀 JSON</button>
          <button type="button" class="acClose" id="acCloseBtn" aria-label="닫기" title="닫기 (ESC)">✕</button>
        </div>
      </div>
      <div id="allCamsMap"></div>
      <div id="allCamsFoot">
        <span class="acLeg">
          <span><i style="background:#f97316"></i>구간단속</span>
          <span><i style="background:#facc15;width:14px;height:3px;border-radius:2px"></i>확정 구간</span>
          <span><i style="border-top:2px dashed #fde047;width:14px;height:0;border-radius:0;background:none"></i>예상 종료</span>
          <span><i style="background:#10b981"></i>OSM 매칭</span>
          <span><i style="background:#ef4444"></i>일반 고정/신호</span>
          <span><i style="background:#facc15"></i>스쿨존 ≤30</span>
        </span>
        <span>확대(줌 13+) 시 제한속도 숫자 표시 · 점 클릭 시 상세 정보</span>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const map = L.map(overlay.querySelector('#allCamsMap'), { preferCanvas: true, zoomControl: true }).setView([36.35, 127.8], 7);
  baseLayerFn(map);
  const canvasRenderer = L.canvas({ padding: 0.4 });
  const secLineLayer = L.layerGroup().addTo(map);
  const dotLayer = L.layerGroup().addTo(map);
  const pinLayer = L.layerGroup().addTo(map);
  const ucLayer = L.layerGroup().addTo(map);

  // Precompute section lines: confirmed start->end pairs (solid yellow) + unpaired starts with estimated end (dashed yellow)
  const endsByPid = new Map();
  for (let i = 0; i < cams.length; i++) {
    const c = cams[i];
    if (c[5] !== 2 || c[15] == null) continue;
    const pids = Array.isArray(c[15]) ? c[15] : [c[15]];
    for (const pid of pids) endsByPid.set(pid, c);
  }
  const sectionLines = [];
  for (let i = 0; i < cams.length; i++) {
    const s = cams[i];
    if (s[5] !== 1) continue;
    const pre = secPathsCache?.[String(s[0])];
    if (pre && Array.isArray(pre.p) && pre.p.length >= 2) {
      let minLa = 90, maxLa = -90, minLo = 180, maxLo = -180;
      for (const [la, lo] of pre.p) {
        if (la < minLa) minLa = la; if (la > maxLa) maxLa = la;
        if (lo < minLo) minLo = lo; if (lo > maxLo) maxLo = lo;
      }
      const endCam = pre.e != null ? data.byId.get(pre.e) : null;
      const lastPt = pre.p[pre.p.length - 1];
      sectionLines.push({
        confirmed: pre.c === 1,
        pts: pre.p,
        minLa, maxLa, minLo, maxLo,
        endLat: lastPt[0], endLon: lastPt[1],
        start: s, end: endCam, distKm: pre.km, fallback: !!pre.fb, roadFollowed: true,
      });
      continue;
    }
    let endCam = null;
    if (s[15] != null) {
      const pids = Array.isArray(s[15]) ? s[15] : [s[15]];
      for (const pid of pids) {
        if (endsByPid.has(pid)) { endCam = endsByPid.get(pid); break; }
      }
    }
    if (endCam) {
      const [dm] = haversineBearing(s[1], s[2], endCam[1], endCam[2]);
      sectionLines.push({
        confirmed: true,
        pts: [[s[1], s[2]], [endCam[1], endCam[2]]],
        minLa: Math.min(s[1], endCam[1]), maxLa: Math.max(s[1], endCam[1]),
        minLo: Math.min(s[2], endCam[2]), maxLo: Math.max(s[2], endCam[2]),
        endLat: endCam[1], endLon: endCam[2],
        start: s, end: endCam, distKm: dm / 1000, roadFollowed: false,
      });
    } else if (s[13] != null && Number.isFinite(Number(s[13]))) {
      let rawLen = Number(s[6] || 0);
      if (rawLen > 100.0) rawLen /= 1000.0;
      const lenKm = rawLen > 0.0 ? Math.min(30.0, rawLen) : 2.0;
      const [elat, elon] = destPoint(s[1], s[2], Number(s[13]), lenKm * 1000.0);
      sectionLines.push({
        confirmed: false,
        pts: [[s[1], s[2]], [elat, elon]],
        minLa: Math.min(s[1], elat), maxLa: Math.max(s[1], elat),
        minLo: Math.min(s[2], elon), maxLo: Math.max(s[2], elon),
        endLat: elat, endLon: elon,
        start: s, end: null, distKm: lenKm, fallback: rawLen <= 0.0, roadFollowed: false,
      });
    }
  }

  let filter = initFilter || 'all';
  const passFilter = (c) => {
    if (filter === 'ai' || filter === 'custom') return false;
    if (filter === 'section') return c[5] > 0;
    if (filter === 'matched') return c[12] === 'matched' && c[17] === 1;
    if (filter === 'school') return c[3] > 0 && c[3] <= 30;
    return true;
  };
  const colorOf = (c) => {
    if (c[5] > 0) return '#f97316';
    if (c[3] > 0 && c[3] <= 30) return '#facc15';
    if (c[12] === 'matched' && c[17] === 1) return '#10b981';
    return '#ef4444';
  };
  const popupHtml = (c) => {
    const posTxt = c[5] === 1 ? '구간 시점' : c[5] === 2 ? '구간 종점' : '일반 단속';
    const brgTxt = c[13] != null ? `${Number(c[13]).toFixed(1)}°` : '없음';
    return `<div style="font-size:12px;line-height:1.45;min-width:170px">
      <b>#${c[0]} · ${c[3]} km/h</b> (${posTxt})<br>
      도로: ${c[7] || '-'} ${c[21] ? `(${c[21]})` : ''}<br>
      위치: ${c[10] || '-'}<br>
      OSM: <b>${c[12]}</b> · 일방통행=${c[17] ? 'Y' : 'N'} · 방위=${brgTxt}
    </div>`;
  };

  function redraw() {
    secLineLayer.clearLayers();
    dotLayer.clearLayers();
    pinLayer.clearLayers();
    const b = map.getBounds();
    const z = map.getZoom();
    const sLat = b.getSouth(), nLat = b.getNorth(), wLon = b.getWest(), eLon = b.getEast();

    // Draw section enforcement lines (solid yellow = confirmed pair, dashed yellow = estimated end)
    if (filter === 'all' || filter === 'section') {
      const wConf = z >= 11 ? 4.5 : z >= 9 ? 3.2 : 2.2;
      const wEst = z >= 11 ? 3.2 : z >= 9 ? 2.4 : 1.7;
      for (let i = 0; i < sectionLines.length; i++) {
        const ln = sectionLines[i];
        if (ln.maxLa < sLat || ln.minLa > nLat || ln.maxLo < wLon || ln.minLo > eLon) continue;
        const pl = L.polyline(ln.pts, {
          renderer: canvasRenderer,
          color: ln.confirmed ? '#facc15' : '#fde047',
          weight: ln.confirmed ? wConf : wEst,
          opacity: ln.confirmed ? 0.9 : 0.78,
          dashArray: ln.confirmed ? null : '7 6',
        });
        pl.bindPopup(() => ln.confirmed
          ? `<div style="font-size:12px;line-height:1.45"><b>구간단속 (확정 매칭) · ${ln.start[3]} km/h</b><br>시점 #${ln.start[0]} → 종점 #${ln.end ? ln.end[0] : '-'}<br>도로: ${ln.start[7] || '-'} · ${ln.roadFollowed ? '실도로' : '직선'} ${ln.distKm.toFixed(2)} km</div>`
          : `<div style="font-size:12px;line-height:1.45"><b>구간단속 (종점 미등록 · 예상 종료) · ${ln.start[3]} km/h</b><br>시점 #${ln.start[0]} · 방위 ${Number(ln.start[13]).toFixed(1)}°<br>예상 ${ln.roadFollowed ? '실도로' : '직선'}: ${ln.distKm.toFixed(2)} km ${ln.fallback ? '(길이 미상 → 기본 2km)' : '(DB 기재 길이)'}</div>`);
        pl.addTo(secLineLayer);
        if (!ln.confirmed && z >= 10) {
          const endMk = L.circleMarker([ln.endLat, ln.endLon], {
            renderer: canvasRenderer,
            radius: z >= 12 ? 5.5 : 3.8,
            color: '#fde047',
            weight: 2,
            fillColor: '#0b1220',
            fillOpacity: 0.9,
          });
          endMk.bindPopup(() => `<div style="font-size:12px"><b>예상 종료지점</b> (시점 #${ln.start[0]} 기준 ${ln.roadFollowed ? '도로 ' : ''}${ln.distKm.toFixed(2)} km)</div>`);
          endMk.addTo(secLineLayer);
        }
      }
    }

    let shown = 0;
    const usePins = z >= 13;
    const r = z >= 11 ? 5 : z >= 9 ? 3.5 : 2.2;
    let pinCount = 0;
    for (let i = 0; i < cams.length; i++) {
      const c = cams[i];
      if (!passFilter(c)) continue;
      if (c[1] < sLat || c[1] > nLat || c[2] < wLon || c[2] > eLon) continue;
      shown++;
      if (usePins && pinCount < 350) {
        pinCount++;
        const mk = L.marker([c[1], c[2]], {
          icon: L.divIcon({
            className: '',
            iconSize: [22, 22],
            iconAnchor: [11, 11],
            html: `<div class="camPin ${c[5] > 0 ? 'sec' : ''}" style="background:${colorOf(c)};color:${c[3] <= 30 && c[5] === 0 ? '#0f172a' : '#fff'}">${c[3]}</div>`,
          }),
        });
        mk.bindPopup(() => popupHtml(c));
        mk.addTo(pinLayer);
      } else {
        const cm = L.circleMarker([c[1], c[2]], {
          renderer: canvasRenderer,
          radius: r,
          stroke: false,
          fillColor: colorOf(c),
          fillOpacity: z >= 10 ? 0.88 : 0.72,
        });
        cm.bindPopup(() => popupHtml(c));
        cm.addTo(dotLayer);
      }
    }
    const cntEl = overlay.querySelector('#acCnt');
    if (cntEl) cntEl.textContent = `화면 ${shown.toLocaleString()} / 전체 ${cams.length.toLocaleString()}건`;
  }

  function redrawUnmapped(fit = false) {
    const showCand = filter === 'all' || filter === 'ai';
    const showCust = filter === 'all' || filter === 'custom' || filter === 'ai';
    const pts = renderUnmappedOverlay(map, ucLayer, allCands, {
      showCandidates: showCand,
      showCustom: showCust,
      onMutate: () => redrawUnmapped(false),
    });
    const aiBtn = overlay.querySelector('#acAiChip');
    const cuBtn = overlay.querySelector('#acCustomChip');
    if (aiBtn) aiBtn.textContent = `📍 AI 후보 (${getActiveCandidates(allCands).length})`;
    if (cuBtn) cuBtn.textContent = `⭐ 내 커스텀 (${loadCustomCams().length})`;
    if (fit && pts.length) {
      map.fitBounds(pts, { padding: [60, 60], maxZoom: 13 });
    }
  }

  let rt = 0;
  const scheduleRedraw = () => { clearTimeout(rt); rt = setTimeout(redraw, 90); };
  map.on('moveend zoomend', scheduleRedraw);
  setTimeout(() => {
    map.invalidateSize();
    if (filter !== 'all') {
      overlay.querySelectorAll('.acChip[data-f]').forEach((x) => x.classList.toggle('active', x.dataset.f === filter));
    }
    redraw();
    redrawUnmapped(filter === 'ai' || filter === 'custom');
  }, 60);

  overlay.querySelectorAll('.acChip[data-f]').forEach((btn) => {
    btn.onclick = () => {
      filter = btn.dataset.f;
      overlay.querySelectorAll('.acChip[data-f]').forEach((x) => x.classList.toggle('active', x === btn));
      redraw();
      redrawUnmapped(filter === 'ai' || filter === 'custom');
    };
  });
  const expBtn = overlay.querySelector('#acExportCustom');
  if (expBtn) expBtn.onclick = () => exportCustomCamsJson();

  const closeModal = () => {
    clearTimeout(rt);
    document.removeEventListener('keydown', onKey);
    try { map.remove(); } catch {}
    overlay.remove();
  };
  const onKey = (e) => { if (e.key === 'Escape') closeModal(); };
  document.addEventListener('keydown', onKey);
  overlay.querySelector('#acCloseBtn').onclick = closeModal;
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });
}
