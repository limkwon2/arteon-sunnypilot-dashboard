// Phase 2 OSM Pre-Map-Matched Matching Engine (for 시뮬2 Right side)
// Policy (confirmed by user):
// - match_status==='matched' && is_oneway===1 && cam_bearing != null:
//     * Strict vehicle-travel-direction check: |diff(cam_bearing, ego_bearing)| > 65° => SKIP_BEARING_MISMATCH
//     * If passing with high confidence (>= 0.75) on highway: relaxes raw road-name mismatch block
//       so expressway alias differences never silently drop confirmed one-way cameras.
//     * Tags decisionReason = 'MATCH_WAY_BEARING'
// - match_status==='ambiguous' or 'unmatched':
//     * NEVER silently dropped; falls back to Phase 1 v2 rules with explicit tag:
//       'AMBIGUOUS_FALLBACK' / 'UNMATCHED_FALLBACK'
// - section_pos===1/2:
//     * Prefers confirmed section_pair_id when available
//     * Protects active DB-length section from being overwritten by fallback_2km (len=0)
//     * Records lastSectionExit metadata for auditing

import { calcDecelStartDistM } from './sim_v2_engine.js?v=20261228-v2p7';

const MAX_LOOKAHEAD_M = 600.0;
const MIN_LOOKAHEAD_M = 15.0;
const PASS_THRESHOLD_M = 50.0;
const MAX_BEARING_DIFF_DEG = 28.0;
const MAX_LATERAL_M = 25.0;
const EARTH_R_M = 6371000.0;
const DEG2RAD = Math.PI / 180.0;
const RAD2DEG = 180.0 / Math.PI;

const EXPRESSWAY_ALIAS_GROUPS = [
  ['수도권제1순환', '서울외곽순환'],
  ['당진영덕', '서산영덕', '청주상주', '영덕당진', '영덕서산'],
  ['인천공항', '인천국제공항'],
  ['제2중부', '중부제2'],
  ['천안논산', '논산천안'],
];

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

function pointToSegDistM(plat, plon, lat1, lon1, lat2, lon2) {
  const cosLat = Math.max(0.2, Math.cos(plat * DEG2RAD));
  const mPerDegLat = 111320.0;
  const mPerDegLon = 111320.0 * cosLat;
  const px = (plon - lon1) * mPerDegLon;
  const py = (plat - lat1) * mPerDegLat;
  const vx = (lon2 - lon1) * mPerDegLon;
  const vy = (lat2 - lat1) * mPerDegLat;
  const v2 = vx * vx + vy * vy;
  if (v2 < 1e-6) return Math.hypot(px, py);
  const t = Math.max(0.0, Math.min(1.0, (px * vx + py * vy) / v2));
  return Math.hypot(px - t * vx, py - t * vy);
}

function normRoad(name) {
  return String(name || '')
    .replace(/\([^)]*\)/g, '')
    .replace(/[\s\-_·]+/g, '')
    .trim()
    .toLowerCase();
}

function canonicalExpresswayStem(raw) {
  let s = normRoad(raw);
  for (const suf of ['고속국도', '고속도로', '선']) {
    if (s.endsWith(suf) && s.length > suf.length + 1) {
      s = s.slice(0, -suf.length);
      break;
    }
  }
  return s;
}

function isExpresswayName(raw) {
  const s = normRoad(raw);
  return s.includes('고속도로') || s.includes('고속국도') || s.endsWith('선');
}

function expresswayAliasSet(raw) {
  const out = new Set();
  const stem = canonicalExpresswayStem(raw);
  if (!stem) return out;
  out.add(stem);
  if (isExpresswayName(raw) && stem.length === 4) {
    out.add(stem.slice(2, 4) + stem.slice(0, 2));
  }
  for (const grp of EXPRESSWAY_ALIAS_GROUPS) {
    if (grp.some((g) => stem === g || stem.includes(g) || g.includes(stem))) {
      for (const g of grp) out.add(g);
    }
  }
  return out;
}

function extractRouteNos(text) {
  const s = String(text || '');
  const nums = new Set();
  const re = /(?:국도|지방도|고속국도)?\s*(\d{1,4})\s*(?:번|호선)/g;
  let m;
  while ((m = re.exec(s)) !== null) nums.add(String(parseInt(m[1], 10)));
  const re2 = /(?:국도|지방도|고속국도)\s*(\d{1,4})/g;
  while ((m = re2.exec(s)) !== null) nums.add(String(parseInt(m[1], 10)));
  return [...nums];
}

function roadMatchP2(osmRoad, camRoad, osmNamePre = '', roadNo = '', routeNoTokens = null) {
  const a = normRoad(osmRoad);
  if (!a) return { ok: true, how: 'empty_fallback' };
  const candidates = [camRoad, osmNamePre].filter((x) => normRoad(x));
  if (!candidates.length) return { ok: true, how: 'empty_fallback' };

  for (const cand of candidates) {
    const b = normRoad(cand);
    if (a === b || a.includes(b) || b.includes(a)) return { ok: true, how: 'direct' };
    const aStem = canonicalExpresswayStem(osmRoad);
    const bStem = canonicalExpresswayStem(cand);
    if (aStem && bStem && (aStem === bStem || aStem.includes(bStem) || bStem.includes(aStem))) {
      return { ok: true, how: 'stem' };
    }
    const aa = expresswayAliasSet(osmRoad);
    const ba = expresswayAliasSet(cand);
    for (const k of aa) {
      if (ba.has(k)) return { ok: true, how: 'expressway_alias' };
    }
  }

  const osmNos = extractRouteNos(osmRoad);
  if (osmNos.length > 0) {
    const camNoSet = new Set(Array.isArray(routeNoTokens) ? routeNoTokens.map(String) : []);
    for (const n of extractRouteNos(camRoad)) camNoSet.add(n);
    const rnClean = String(roadNo || '').match(/\d{1,4}/g);
    if (rnClean) for (const n of rnClean) camNoSet.add(String(parseInt(n, 10)));
    if (osmNos.some((n) => camNoSet.has(n))) return { ok: true, how: 'route_no_alias' };
  }

  return { ok: false, how: 'mismatch' };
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
        if (item[1] >= lat - dlat && item[1] <= lat + dlat && item[2] >= lon - dlon && item[2] <= lon + dlon) {
          out.push(item);
        }
      }
    }
  }
  return out;
}

export class KrSpeedCamSimP2 {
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
      ...(cfg || {}),
    };
    this.activeSection = null;
    this.lastSectionExit = null;
    this.heldCam = null;
    this.lastPos = null;
    this.headingHist = [];
    this.lastDistByCam = new Map();
    this.lastStats = {
      decisionCounts: {},
      matchedHits: 0,
      fallbackHits: 0,
      skippedBearing: 0,
      suppressedBearing: 0,
      suppressedOppositeSide: 0,
      suppressedMismatch: 0,
      aliasMatched: 0,
      usedPreMatch: true,
      headingStable: true,
      turnRateDegS: 0,
    };
  }

  reset() {
    this.activeSection = null;
    this.lastSectionExit = null;
    this.heldCam = null;
    this.lastPos = null;
    this.headingHist = [];
    this.lastDistByCam.clear();
  }

  _clearSection(reason, exitCamId = null) {
    if (!this.activeSection) return;
    const s = this.activeSection;
    this.lastSectionExit = {
      id: s.id,
      roadName: s.roadName,
      traveledM: Math.round(s.traveledM),
      maxM: Math.round(s.maxM),
      rawLenKm: s.rawLenKm,
      lenSource: s.lenSource,
      reason,
      exitCamId,
    };
    this.activeSection = null;
  }

  _updateHeadingHistory(lat, lon, brgDeg, simTimeS) {
    this.headingHist.push({ lat, lon, brg: brgDeg, t: simTimeS });
    while (this.headingHist.length > 12) this.headingHist.shift();
    if (this.headingHist.length >= 2 && (simTimeS - this.headingHist[0].t > 6.0 || simTimeS < this.headingHist[0].t)) {
      this.headingHist = [{ lat, lon, brg: brgDeg, t: simTimeS }];
    }
  }

  _observedHeadingStability() {
    if (this.headingHist.length < 3) return { stable: true, turnRateDegS: 0 };
    const first = this.headingHist[0];
    const last = this.headingHist[this.headingHist.length - 1];
    const dt = Math.max(0.2, last.t - first.t);
    const turnRate = Math.abs(signedAngleDiff(last.brg, first.brg)) / dt;
    return { stable: turnRate < 12.0, turnRateDegS: turnRate };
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
      this._clearSection('cfg_disabled');
      this.heldCam = null;
      return null;
    }

    let stepM = 0.0;
    let prevPos = null;
    if (this.lastPos) {
      [stepM] = haversineBearing(this.lastPos[0], this.lastPos[1], lat, lon);
      if (stepM > 250.0) {
        stepM = 0.0;
        this.headingHist = [];
        this.lastDistByCam.clear();
      } else if (stepM > 0.0) {
        prevPos = this.lastPos;
      }
    }
    this.lastPos = [lat, lon];
    this._updateHeadingHistory(lat, lon, bearingDeg, simTimeS);
    const { stable: headingStable, turnRateDegS } = this._observedHeadingStability();

    if (this.activeSection) {
      if (!cfg.section_speed) {
        this._clearSection('cfg_disabled');
      } else {
        this.activeSection.traveledM += stepM;
        const elapsedS = simTimeS - this.activeSection.startedS;
        const secRoad = String(this.activeSection.roadName || '');
        const matchSec = roadMatchP2(osmRoadName, secRoad, this.activeSection.osmNamePre, this.activeSection.roadNo, this.activeSection.routeNoTokens);
        const offHwRoad = Boolean(osmRoadName && secRoad && !matchSec.ok);
        if (this.activeSection.limitKph >= 90 && osmLimitKph > 0.0 && osmLimitKph <= 60.0 && offHwRoad) {
          this.activeSection.lowOsmM = (this.activeSection.lowOsmM || 0) + stepM;
        } else {
          this.activeSection.lowOsmM = 0;
        }
        const exitedHw = this.activeSection.lowOsmM >= 220.0 && this.activeSection.traveledM > 400.0;
        if (this.activeSection.traveledM > this.activeSection.maxM) {
          this._clearSection(this.activeSection.lenSource === 'fallback_2km' ? 'max_dist_fallback' : 'max_dist_db');
        } else if (elapsedS > this.activeSection.maxS) {
          this._clearSection('max_time');
        } else if (exitedHw) {
          this._clearSection('exited_hw');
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
    let matchedHits = 0;
    let fallbackHits = 0;
    let skippedBearing = 0;
    let suppressedOppositeSide = 0;
    let suppressedMismatch = 0;
    let aliasMatched = 0;
    const decisionCounts = {};
    const inc = (k) => { decisionCounts[k] = (decisionCounts[k] || 0) + 1; };
    const nextDistMap = new Map();

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const cid = row[0];
      const clat = row[1];
      const clon = row[2];
      const limitKph = row[3];
      const camType = row[4];
      const secPos = row[5];
      const secLenKm = row[6];
      const routeName = row[7];
      const roadKind = row[8];
      const routeDir = row[9];
      const place = row[10];
      const roadNo = row[11] || '';
      const matchStatus = row[12] || 'unmatched';
      const camBearing = row[13] != null && Number.isFinite(Number(row[13])) ? Number(row[13]) : null;
      const wayId = row[14] != null ? row[14] : null;
      const sectionPairId = row[15] != null ? row[15] : null;
      const routeNoTokens = row[16] || null;
      const isOneway = Number(row[17] || 0);
      const layer = Number(row[18] || 0);
      const bridge = Number(row[19] || 0);
      const tunnel = Number(row[20] || 0);
      const osmNamePre = String(row[21] || '');
      const osmRefPre = String(row[22] || '');
      const matchConf = Number(row[23] || 0);

      const camRoad = String(routeName || '');
      const [distM, camBrg] = haversineBearing(lat, lon, clat, clon);
      const ang = signedAngleDiff(camBrg, bearingDeg);
      const lateralM = Math.abs(distM * Math.sin(ang * DEG2RAD));
      const signedLatM = distM * Math.sin(ang * DEG2RAD);
      nextDistMap.set(cid, distM);

      let allowed = this.allowCam(limitKph, camType, secPos);
      const isPreMatchedOneWay = (matchStatus === 'matched' && isOneway === 1 && camBearing !== null);
      let decisionReason = isPreMatchedOneWay ? 'MATCH_WAY_BEARING' : (matchStatus === 'ambiguous' ? 'AMBIGUOUS_FALLBACK' : 'UNMATCHED_FALLBACK');

      // 1) Phase 2 strict OSM travel-direction bearing check
      if (allowed && isPreMatchedOneWay) {
        const hDiff = Math.abs(signedAngleDiff(camBearing, bearingDeg));
        if (hDiff > 65.0) {
          allowed = false;
          skippedBearing += 1;
          inc('SKIP_BEARING_MISMATCH');
        }
      }

      // 2) Road name / alias check (relaxed for high-confidence confirmed one-way highway matches)
      if (allowed && osmRoadName && (camRoad || osmNamePre)) {
        const rm = roadMatchP2(osmRoadName, camRoad, osmNamePre, roadNo, routeNoTokens);
        if (rm.ok) {
          if (rm.how === 'route_no_alias' || rm.how === 'expressway_alias') {
            aliasMatched += 1;
          }
        } else {
          const highSpeed = osmLimitKph >= 80.0 || (vKph !== null && vKph >= 70.0) || roadKind === '고속국도';
          const gradeSep = osmRoadName.includes('고가') || osmRoadName.includes('지하차도') || osmRoadName.includes('터널');
          const ct = String(camType).trim();
          const isFixed = ct === '1' || ct === '01';
          const farCityMismatch = !highSpeed && (distM > 150.0 || lateralM > 10.0);
          const relaxHwMatch = isPreMatchedOneWay && highSpeed && !gradeSep && matchConf >= 0.75 && limitKph >= 80 && lateralM <= 20.0;
          if (!relaxHwMatch && (highSpeed || gradeSep || limitKph <= 30 || isFixed || farCityMismatch)) {
            allowed = false;
            suppressedMismatch += 1;
            inc('SKIP_ROADNAME_MISMATCH');
          } else if (relaxHwMatch) {
            decisionReason = 'MATCH_WAY_BEARING_RELAXED_NAME';
          }
        }
      }

      // 3) Section enforcement entry/exit (prefers confirmed section_pair_id when present)
      if (allowed && secPos === 1 && cfg.section_speed && distM <= PASS_THRESHOLD_M && Math.abs(ang) <= 60.0 && lateralM <= MAX_LATERAL_M) {
        let rawLen = Number(secLenKm || 0);
        if (rawLen > 100.0) rawLen /= 1000.0;
        const lenSource = rawLen > 0.0 ? 'db' : 'fallback_2km';
        const canEnter = !this.activeSection
          || (this.activeSection.traveledM >= 200.0
            && !(this.activeSection.lenSource === 'db' && lenSource === 'fallback_2km'));
        if (canEnter) {
          const lenKm = rawLen > 0.0 ? Math.min(30.0, rawLen) : 2.0;
          const maxM = Math.max(800.0, lenKm * 1080.0);
          const minExitM = Math.max(600.0, Math.min(6000.0, lenKm * 600.0));
          const maxS = Math.max(180.0, maxM / 6.0);
          this.activeSection = {
            id: cid,
            pairId: sectionPairId,
            limitKph,
            maxM,
            minExitM,
            maxS,
            rawLenKm: Number(rawLen.toFixed(3)),
            lenSource,
            startedS: simTimeS,
            traveledM: 0.0,
            lowOsmM: 0.0,
            roadName: camRoad,
            osmNamePre,
            roadNo,
            routeNoTokens,
            place,
          };
        }
      } else if (allowed && secPos === 2 && this.activeSection) {
        const endPassed = (distM <= 65.0 && Math.abs(ang) <= 60.0 && lateralM <= MAX_LATERAL_M)
          || (distM <= 45.0 && Math.abs(ang) <= 135.0 && lateralM <= MAX_LATERAL_M)
          || (prevPos !== null && pointToSegDistM(clat, clon, prevPos[0], prevPos[1], lat, lon) <= MAX_LATERAL_M);
        if (endPassed) {
          const aPid = this.activeSection.pairId;
          const pairConfirmedMatch = aPid != null && sectionPairId != null && (
            Array.isArray(aPid)
              ? (Array.isArray(sectionPairId) ? aPid.some((x) => sectionPairId.includes(x)) : aPid.includes(sectionPairId))
              : (Array.isArray(sectionPairId) ? sectionPairId.includes(aPid) : aPid === sectionPairId)
          );
          const pairOk = pairConfirmedMatch || aPid == null || sectionPairId == null;
          const roadOk = !this.activeSection.roadName || !camRoad || roadMatchP2(this.activeSection.roadName, camRoad, osmNamePre, roadNo, routeNoTokens).ok;
          if (pairOk && roadOk && this.activeSection.traveledM >= (this.activeSection.minExitM || 600.0)) {
            this._clearSection(pairConfirmedMatch ? 'end_gate_pair' : 'end_gate', cid);
          }
        }
      }

      if (distM < MIN_LOOKAHEAD_M || distM > MAX_LOOKAHEAD_M) continue;
      const maxAng = distM > 120.0 ? 30.0 : MAX_BEARING_DIFF_DEG;
      const cityMode = (vKph !== null && vKph < 70.0) && osmLimitKph < 80.0;
      const maxLat = cityMode ? Math.max(12.0, Math.min(16.0, distM * 0.09)) : Math.max(18.0, Math.min(28.0, distM * 0.11));
      if (Math.abs(ang) > maxAng || lateralM > maxLat) continue;
      if ((osmLimitKph >= 90.0 || (vKph !== null && vKph >= 85.0)) && limitKph <= 60) continue;
      if (vKph !== null && (vKph - limitKph) >= 40.0 && lateralM > 16.0) continue;

      // Fallback opposite-side heuristic ONLY when NOT pre-matched by OSM
      if (allowed && !isPreMatchedOneWay && headingStable && !cityMode) {
        const isHwContext = osmLimitKph >= 90.0 || roadKind === '고속국도';
        const isSectionGate = secPos > 0;
        if (isHwContext && !isSectionGate && signedLatM < -9.5 && Math.abs(ang) > 4.0) {
          allowed = false;
          suppressedOppositeSide += 1;
          inc('SKIP_FALLBACK_OPP_SIDE');
        }
      }

      if (!allowed) continue;

      if (isPreMatchedOneWay) matchedHits += 1;
      else fallbackHits += 1;
      inc(decisionReason);

      const prevD = this.lastDistByCam.get(cid);
      const recedingPenalty = (prevD != null && distM < 180.0 && (distM - prevD) > 2.5) ? 25.0 : 0.0;
      const rightPenalty = ang >= -2.5 ? 0.0 : (8.0 + Math.min(18.0, Math.abs(signedLatM) * 1.1));
      const confBonus = isPreMatchedOneWay ? -4.0 * matchConf : 0.0;
      const score = distM + lateralM * 1.8 + rightPenalty + recedingPenalty + confBonus;

      if (score < bestScore) {
        bestScore = score;
        const effKph = Math.max(20, limitKph + offsetKph);
        bestCoord = [clat, clon];
        const decelStartM = Math.round(calcDecelStartDistM(vKph || effKph, effKph));
        best = {
          id: cid,
          lat: clat,
          lon: clon,
          nextDistM: Math.round(distM * 10) / 10,
          limitKph: effKph,
          rawLimitKph: limitKph,
          camType: String(camType),
          secPos,
          roadName: camRoad,
          roadKind,
          routeDir,
          place,
          ang: Math.round(ang * 10) / 10,
          latM: Math.round(lateralM * 10) / 10,
          v2Reason: decisionReason,
          decisionReason,
          decelStartM,
          matchStatus,
          wayId,
          layer,
          bridge,
          tunnel,
          camBearing,
          osmRef: osmRefPre,
          matchConf,
        };
      }
    }

    this.lastDistByCam = nextDistMap;
    this.lastStats = {
      decisionCounts,
      matchedHits,
      fallbackHits,
      skippedBearing,
      suppressedBearing: skippedBearing,
      suppressedOppositeSide,
      suppressedMismatch,
      aliasMatched,
      usedPreMatch: matchedHits > 0 || skippedBearing > 0,
      headingStable,
      turnRateDegS: Number(turnRateDegS.toFixed(2)),
    };

    if (best && bestCoord) {
      this.heldCam = { cam: { ...best }, lat: bestCoord[0], lon: bestCoord[1], seenS: simTimeS };
    } else if (this.heldCam) {
      const hc = this.heldCam;
      const [dNow, brgNow] = haversineBearing(lat, lon, hc.lat, hc.lon);
      const angNow = signedAngleDiff(brgNow, bearingDeg);
      if ((simTimeS - hc.seenS) <= 2.0 && dNow <= (MAX_LOOKAHEAD_M + 20.0) && Math.abs(angNow) <= 95.0) {
        best = { ...hc.cam, nextDistM: Math.round(dNow * 10) / 10, v2Reason: 'HELD_HYSTERESIS', decisionReason: 'HELD_HYSTERESIS' };
      } else {
        this.heldCam = null;
      }
    }

    if (this.activeSection) {
      const rawSecKph = this.activeSection.limitKph;
      const secKph = Math.max(20, rawSecKph + offsetKph);
      if (best && best.limitKph < secKph) return best;
      return {
        id: this.activeSection.id,
        lat: best ? best.lat : null,
        lon: best ? best.lon : null,
        nextDistM: best && best.secPos === 2 ? best.nextDistM : 200.0,
        limitKph: secKph,
        rawLimitKph: rawSecKph,
        camType: 'section',
        secPos: 1,
        roadName: this.activeSection.roadName,
        roadKind: '',
        routeDir: '',
        place: `구간단속 유지 (${Math.round(this.activeSection.traveledM)}m)`,
        ang: 0,
        latM: 0,
        v2Reason: 'SECTION_HOLD',
        decisionReason: 'SECTION_HOLD',
        decelStartM: 0,
        matchStatus: 'section',
        wayId: null,
        layer: 0,
        camBearing: null,
        matchConf: 1.0,
      };
    }

    return best;
  }
}
