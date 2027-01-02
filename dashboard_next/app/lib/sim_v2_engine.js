// KR Speedcam v2 Matching Engine (Right-side comparison simulator)
// - Phase 1: works WITHOUT OSM PBF using observed past heading history,
//   route_no/name alias normalization, closing-distance consistency, and fallback.
// - Phase 2 ready: automatically consumes pre-map-matched fields
//   (matchStatus, camBearing, wayId, sectionPairId) when populated in kr_speedcams_sim_v2.json.
// - Strict rule: NEVER reads future route coordinates.

const MAX_LOOKAHEAD_M = 600.0;
const MIN_LOOKAHEAD_M = 15.0;
const PASS_THRESHOLD_M = 50.0;
const MAX_BEARING_DIFF_DEG = 28.0;
const MAX_LATERAL_M = 25.0;
const EARTH_R_M = 6371000.0;
const DEG2RAD = Math.PI / 180.0;
const RAD2DEG = 180.0 / Math.PI;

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

const EXPRESSWAY_ALIAS_GROUPS = [
  ['수도권제1순환', '서울외곽순환'],
  ['당진영덕', '서산영덕', '청주상주', '영덕당진', '영덕서산'],
  ['인천공항', '인천국제공항'],
  ['제2중부', '중부제2'],
  ['천안논산', '논산천안'],
];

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

  // Automatic 2+2 city-pair reversal for Korean expressways (e.g., 천안논산 <-> 논산천안)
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

function roadMatchV2(osmRoad, camRoad, roadNo = '', routeNoTokens = null) {
  const a = normRoad(osmRoad);
  const b = normRoad(camRoad);
  if (!a || !b) return { ok: true, how: 'empty_fallback' };
  if (a === b || a.includes(b) || b.includes(a)) return { ok: true, how: 'direct' };

  const aStem = canonicalExpresswayStem(osmRoad);
  const bStem = canonicalExpresswayStem(camRoad);
  if (aStem && bStem && (aStem === bStem || aStem.includes(bStem) || bStem.includes(aStem))) {
    return { ok: true, how: 'stem' };
  }

  // Korean expressway bidirectional / renamed alias match (e.g., 천안논산고속도로 <-> 논산천안고속도로)
  const aAliases = expresswayAliasSet(osmRoad);
  const bAliases = expresswayAliasSet(camRoad);
  for (const ka of aAliases) {
    if (bAliases.has(ka)) {
      return { ok: true, how: 'expressway_alias' };
    }
  }

  // Match route number aliases (e.g., OSM "국도42" vs DB "82번 지방도" / road_no)
  const osmNos = extractRouteNos(osmRoad);
  if (osmNos.length > 0) {
    const camNoSet = new Set(Array.isArray(routeNoTokens) ? routeNoTokens.map(String) : []);
    for (const n of extractRouteNos(camRoad)) camNoSet.add(n);
    const rnClean = String(roadNo || '').match(/\d{1,4}/g);
    if (rnClean) for (const n of rnClean) camNoSet.add(String(parseInt(n, 10)));
    if (osmNos.some((n) => camNoSet.has(n))) {
      return { ok: true, how: 'route_no_alias' };
    }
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

export function calcDecelStartDistM(vKph, targetKph, reactS = 1.2, comfortDecelMs2 = 1.5, marginM = 25.0) {
  const v = Math.max(0, Number(vKph || 0)) / 3.6;
  const vt = Math.max(0, Number(targetKph || 0)) / 3.6;
  if (v <= vt) return 0;
  return v * reactS + (v * v - vt * vt) / (2.0 * comfortDecelMs2) + marginM;
}

export class KrSpeedCamSimV2 {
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
    // Observed past heading history ONLY (no future route lookahead)
    this.headingHist = [];
    this.lastDistByCam = new Map();
    this.lastStats = {
      suppressedBearing: 0,
      suppressedOppositeSide: 0,
      suppressedMismatch: 0,
      aliasMatched: 0,
      usedPreMatch: false,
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
    if (this.headingHist.length >= 2) {
      const oldest = this.headingHist[0];
      if (simTimeS - oldest.t > 6.0 || simTimeS < oldest.t) {
        this.headingHist = [{ lat, lon, brg: brgDeg, t: simTimeS }];
      }
    }
  }

  _observedHeadingStability() {
    if (this.headingHist.length < 3) return { stable: true, turnRateDegS: 0 };
    const first = this.headingHist[0];
    const last = this.headingHist[this.headingHist.length - 1];
    const dt = Math.max(0.2, last.t - first.t);
    const diff = Math.abs(signedAngleDiff(last.brg, first.brg));
    const turnRate = diff / dt;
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
      this.activeSection = null;
      this.heldCam = null;
      return null;
    }

    let stepM = 0.0;
    if (this.lastPos) {
      [stepM] = haversineBearing(this.lastPos[0], this.lastPos[1], lat, lon);
      if (stepM > 250.0) {
        stepM = 0.0;
        this.headingHist = [];
        this.lastDistByCam.clear();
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
        const matchSec = roadMatchV2(osmRoadName, secRoad, this.activeSection.roadNo, this.activeSection.routeNoTokens);
        const offHwRoad = Boolean(osmRoadName && secRoad && !matchSec.ok);
        if (this.activeSection.limitKph >= 90 && osmLimitKph > 0.0 && osmLimitKph <= 60.0 && offHwRoad) {
          this.activeSection.lowOsmM = (this.activeSection.lowOsmM || 0) + stepM;
        } else {
          this.activeSection.lowOsmM = 0;
        }
        // Slightly stronger hysteresis than v1 to prevent transient bridge/connector exits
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
    let suppressedBearing = 0;
    let suppressedOppositeSide = 0;
    let suppressedMismatch = 0;
    let aliasMatched = 0;
    let usedPreMatch = false;

    const nextDistMap = new Map();

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      // [0..10] standard + optional v2 fields [11..16]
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
      const matchStatus = row[12] || 'unmatched_phase1';
      const camBearing = row[13] != null && Number.isFinite(Number(row[13])) ? Number(row[13]) : null;
      const wayId = row[14] != null ? row[14] : null;
      const sectionPairId = row[15] != null ? row[15] : null;
      const routeNoTokens = row[16] || null;

      const camRoad = String(routeName || '');
      const [distM, camBrg] = haversineBearing(lat, lon, clat, clon);
      const ang = signedAngleDiff(camBrg, bearingDeg);
      const lateralM = Math.abs(distM * Math.sin(ang * DEG2RAD));
      const signedLatM = distM * Math.sin(ang * DEG2RAD);
      nextDistMap.set(cid, distM);

      let allowed = this.allowCam(limitKph, camType, secPos);
      let v2Reason = 'fallback_phase1';

      // Phase 2 hook: if pre-map-matched cam_bearing (vehicle travel direction) is available, filter strictly
      if (allowed && camBearing !== null && matchStatus === 'matched') {
        usedPreMatch = true;
        const hDiff = Math.abs(signedAngleDiff(camBearing, bearingDeg));
        if (hDiff > 55.0) {
          allowed = false;
          suppressedBearing += 1;
        } else {
          v2Reason = 'prematch_bearing_ok';
        }
      }

      if (allowed && osmRoadName && camRoad) {
        const rm = roadMatchV2(osmRoadName, camRoad, roadNo, routeNoTokens);
        if (rm.ok) {
          if (rm.how === 'route_no_alias' || rm.how === 'expressway_alias') {
            aliasMatched += 1;
            v2Reason = rm.how;
          }
        } else {
          const highSpeed = osmLimitKph >= 80.0 || (vKph !== null && vKph >= 70.0) || roadKind === '고속국도';
          const gradeSep = osmRoadName.includes('고가') || osmRoadName.includes('지하차도') || osmRoadName.includes('터널');
          const ct = String(camType).trim();
          const isFixed = ct === '1' || ct === '01';
          // City mismatch loophole ONLY for nearby intersection signal+speed cams (<= 150m & lateral <= 10m).
          // Prevents far-away off-route cameras (e.g., 578m straight ahead across a park on another road) from firing.
          const farCityMismatch = !highSpeed && (distM > 150.0 || lateralM > 10.0);
          if (highSpeed || gradeSep || limitKph <= 30 || isFixed || farCityMismatch) {
            allowed = false;
            suppressedMismatch += 1;
          }
        }
      }

      // Section enforcement entry/exit with stricter road/pair checks
      if (allowed && distM <= PASS_THRESHOLD_M && Math.abs(ang) <= 60.0 && lateralM <= MAX_LATERAL_M) {
        if (secPos === 1 && cfg.section_speed) {
          let rawLen = Number(secLenKm || 0);
          if (rawLen > 100.0) rawLen /= 1000.0;
          const lenSource = rawLen > 0.0 ? 'db' : 'fallback_2km';
          const canEnterOrOverwrite = !this.activeSection
            || (this.activeSection.traveledM >= 200.0
              && !(this.activeSection.lenSource === 'db' && lenSource === 'fallback_2km'));
          if (canEnterOrOverwrite) {
            const lenKm = rawLen > 0.0 ? Math.min(30.0, rawLen) : 2.0;
            const maxM = Math.max(800.0, lenKm * 1150.0);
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
              roadNo,
              routeNoTokens,
              place,
            };
          }
        } else if (secPos === 2 && this.activeSection) {
          const pairOk = this.activeSection.pairId == null || sectionPairId == null || this.activeSection.pairId === sectionPairId;
          const roadOk = !this.activeSection.roadName || !camRoad || roadMatchV2(this.activeSection.roadName, camRoad, roadNo, routeNoTokens).ok;
          if (pairOk && roadOk && this.activeSection.traveledM >= (this.activeSection.minExitM || 600.0)) {
            this._clearSection('end_gate', cid);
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

      // Phase 1 opposite-side heuristic on highways (Korean right-hand traffic):
      // Only suppress when heading is stable, no pre-matched bearing exists, and camera sits clearly on far left.
      if (allowed && camBearing === null && headingStable && !cityMode) {
        const isHwContext = osmLimitKph >= 90.0 || roadKind === '고속국도';
        const isSectionGate = secPos > 0;
        if (isHwContext && !isSectionGate && signedLatM < -9.5 && Math.abs(ang) > 4.0) {
          allowed = false;
          suppressedOppositeSide += 1;
        }
      }

      if (!allowed) continue;

      // Closing-distance consistency (soft penalty if camera distance is growing while already close)
      const prevD = this.lastDistByCam.get(cid);
      const recedingPenalty = (prevD != null && distM < 180.0 && (distM - prevD) > 2.5) ? 25.0 : 0.0;
      const rightPenalty = ang >= -2.5 ? 0.0 : (8.0 + Math.min(18.0, Math.abs(signedLatM) * 1.1));
      const score = distM + lateralM * 1.8 + rightPenalty + recedingPenalty;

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
          v2Reason,
          decelStartM,
          matchStatus,
          wayId,
        };
      }
    }

    this.lastDistByCam = nextDistMap;
    this.lastStats = {
      suppressedBearing,
      suppressedOppositeSide,
      suppressedMismatch,
      aliasMatched,
      usedPreMatch,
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
        best = { ...hc.cam, nextDistM: Math.round(dNow * 10) / 10, v2Reason: 'held_hysteresis' };
      } else {
        this.heldCam = null;
      }
    }

    if (this.activeSection) {
      const rawSecKph = this.activeSection.limitKph;
      const secKph = maxSafeKph(rawSecKph + offsetKph);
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
        v2Reason: 'section_hold',
        decelStartM: 0,
        matchStatus: 'section',
        wayId: null,
      };
    }

    return best;
  }
}

function maxSafeKph(v) {
  return Math.max(20, Math.round(v));
}
