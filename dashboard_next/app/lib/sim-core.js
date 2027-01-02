// 기존 개발 화면 sim.js의 계산 부분만 옮긴 파일. 감지 규칙은 바꾸지 않았다.
const DEG2RAD = Math.PI / 180.0;
const MAX_LOOKAHEAD_M = 600.0;
const MIN_LOOKAHEAD_M = 15.0;
const PASS_THRESHOLD_M = 50.0;
const MAX_BEARING_DIFF_DEG = 28.0;
const MAX_LATERAL_M = 25.0;
const EARTH_R_M = 6371000.0;
const RAD2DEG = 180.0 / Math.PI;
export class BombardierOverspeed {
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

export function buildGrid(cams) {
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

export function buildRouteTrack(routeObj) {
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

export function sampleTrackAt(track, distM) {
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

export function corridorCameras(grid, poly) {
  const seen = new Map();
  const stride = Math.max(1, Math.floor(poly.length / 700));
  for (let i = 0; i < poly.length; i += stride) {
    const [la, lo] = poly[i];
    for (const r of queryBox(grid, la, lo, 0.008, 0.008)) seen.set(r[0], r);
  }
  return [...seen.values()];
}

export function fovPolygon(lat, lon, brgDeg, radiusM = 600, halfDeg = 28) {
  const pts = [[lat, lon]];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const a = brgDeg - halfDeg + (2 * halfDeg * i) / steps;
    pts.push(destPoint(lat, lon, a, radiusM));
  }
  pts.push([lat, lon]);
  return pts;
}

export function isOverspeedCfg(cfg, res, vKph) {
  if (!res || vKph == null || !cfg?.enabled) return false;
  const oa = cfg.overspeed_alert !== false;
  const mm = !!cfg.mute_manual_drive;
  const modeOk = (oa && mm) || (oa && !mm);
  if (!modeOk) return false;
  const rawKph = Number(res.rawLimitKph || res.limitKph || 0);
  const margin = Number(cfg.overspeed_margin_kph ?? 5);
  return rawKph > 0 && vKph > rawKph + margin;
}
