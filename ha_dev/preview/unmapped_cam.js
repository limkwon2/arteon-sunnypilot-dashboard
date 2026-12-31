// Unified Unmapped Speedcam AI Review & Custom Mapping Module (Dev & Prod Identical)
// Features: Top-level modal + live pause/scrub GPS & speed sync + full-viewport video viewer with safe exit

const IS_DEV = location.pathname.includes('/arteon_card/');
const CAND_URL = IS_DEV ? './dev_cam_candidates.json?v=20261230-ai5' : './prod_cam_candidates.json?v=20261230-ai5';
const CAMS_P2_URL = './kr_speedcams_sim_p2.json?v=20261230-p2v6';
const SEC_PATHS_URL = './kr_section_paths.json?v=20261230-1';
const LS_CUSTOM = IS_DEV ? 'sp_custom_cams_dev_v1' : 'sp_custom_cams_prod_v1';
const LS_DISMISSED = IS_DEV ? 'sp_dismissed_cands_dev_v1' : 'sp_dismissed_cands_prod_v1';
const MEDIA_API = '/api/sunnypilot_arteon/media/';
const CUSTOM_API = `/api/sunnypilot_arteon/custom_cams?env=${IS_DEV ? 'dev' : 'prod'}`;

let candCache = null;
let allCamsCache = null;
let secPathsCache = null;
let serverSyncPromise = null;

export function loadCustomCams() {
  try {
    const arr = JSON.parse(localStorage.getItem(LS_CUSTOM) || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

async function pushCustomCamsToServer(arr) {
  try {
    await fetch(CUSTOM_API, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cameras: arr || [] }),
    });
  } catch {}
}

export async function syncCustomCamsFromServer(force = false) {
  if (serverSyncPromise && !force) return serverSyncPromise;
  serverSyncPromise = (async () => {
    const local = loadCustomCams();
    try {
      const r = await fetch(CUSTOM_API, { credentials: 'same-origin', cache: 'no-cache' });
      if (!r.ok) return local;
      const d = await r.json();
      const srv = Array.isArray(d?.cameras) ? d.cameras : [];
      if (!srv.length && local.length) {
        await pushCustomCamsToServer(local);
        return local;
      }
      if (!local.length && srv.length) {
        localStorage.setItem(LS_CUSTOM, JSON.stringify(srv));
        window.dispatchEvent(new CustomEvent('sp-custom-cams-changed'));
        return srv;
      }
      // Merge server + local cleanly (server authoritative for deletions unless local has newer unsynced source_cand_id)
      const byKey = new Map();
      const keyOf = (c) => c?.source_cand_id || `${Number(c?.lat || 0).toFixed(5)}:${Number(c?.lon || 0).toFixed(5)}:${c?.limit_kph || 0}`;
      for (const c of srv) byKey.set(keyOf(c), c);
      let added = false;
      for (const c of local) {
        const k = keyOf(c);
        if (!byKey.has(k)) { byKey.set(k, c); added = true; }
      }
      const merged = [...byKey.values()];
      localStorage.setItem(LS_CUSTOM, JSON.stringify(merged));
      if (added) await pushCustomCamsToServer(merged);
      window.dispatchEvent(new CustomEvent('sp-custom-cams-changed'));
      return merged;
    } catch { return local; }
  })();
  return serverSyncPromise;
}

export function saveCustomCams(arr) {
  localStorage.setItem(LS_CUSTOM, JSON.stringify(arr || []));
  window.dispatchEvent(new CustomEvent('sp-custom-cams-changed'));
  void pushCustomCamsToServer(arr || []);
}

export function loadDismissedIds() {
  try {
    const arr = JSON.parse(localStorage.getItem(LS_DISMISSED) || '[]');
    return new Set(Array.isArray(arr) ? arr : []);
  } catch { return new Set(); }
}

export function dismissCandidate(id) {
  const s = loadDismissedIds();
  s.add(id);
  localStorage.setItem(LS_DISMISSED, JSON.stringify([...s]));
  window.dispatchEvent(new CustomEvent('sp-custom-cams-changed'));
}

export function resetCandidateReviews() {
  localStorage.removeItem(LS_DISMISSED);
  window.dispatchEvent(new CustomEvent('sp-custom-cams-changed'));
}

export async function fetchAiCandidates(force = false) {
  void syncCustomCamsFromServer(false);
  if (candCache && !force) return candCache;
  try {
    const r = await fetch(CAND_URL, { cache: 'no-cache' });
    if (!r.ok) return [];
    const arr = await r.json();
    candCache = Array.isArray(arr) ? arr : [];
  } catch { candCache = []; }
  return candCache;
}

export function getActiveCandidates(allCands, dateFilter = null) {
  const dismissed = loadDismissedIds();
  const savedIds = new Set(loadCustomCams().map((c) => c.source_cand_id).filter(Boolean));
  return (allCands || []).filter((c) => {
    if (!c?.ai?.has_camera) return false;
    if (dismissed.has(c.id) || savedIds.has(c.id)) return false;
    if (dateFilter && c.date && c.date !== dateFilter) return false;
    return true;
  });
}

export function exportCustomCamsJson() {
  const cams = loadCustomCams();
  const blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), count: cams.length, cameras: cams }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `arteon_custom_cams_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

const KIND_LABELS = {
  fixed: '고정식',
  signal: '신호과속',
  section_start: '구간시점',
  section_end: '구간종점',
  mobile_box: '이동식부스',
};

const naverMapUrl = (lat, lon) => `https://map.naver.com/p/search/${Number(lat).toFixed(6)},${Number(lon).toFixed(6)}?c=17.00,0,0,0,dh`;
const kakaoRoadviewUrl = (lat, lon) => `https://map.kakao.com/link/roadview/${Number(lat).toFixed(6)},${Number(lon).toFixed(6)}`;

function interpTrack(trackPts, tHud) {
  if (!Array.isArray(trackPts) || !trackPts.length) return null;
  if (tHud <= trackPts[0][0]) {
    const p = trackPts[0];
    return { lat: p[1], lon: p[2], spd: p[3], brg: p[4] };
  }
  const last = trackPts[trackPts.length - 1];
  if (tHud >= last[0]) {
    return { lat: last[1], lon: last[2], spd: last[3], brg: last[4] };
  }
  let lo = 0, hi = trackPts.length - 1;
  while (lo + 1 < hi) {
    const m = (lo + hi) >> 1;
    if (trackPts[m][0] <= tHud) lo = m;
    else hi = m;
  }
  const a = trackPts[lo], b = trackPts[hi];
  const f = (tHud - a[0]) / Math.max(0.001, b[0] - a[0]);
  return {
    lat: a[1] + (b[1] - a[1]) * f,
    lon: a[2] + (b[2] - a[2]) * f,
    spd: a[3] + (b[3] - a[3]) * f,
    brg: a[4],
  };
}

function injectStyles() {
  if (document.getElementById('ucMapCss')) return;
  const s = document.createElement('style');
  s.id = 'ucMapCss';
  s.textContent = `
    @keyframes ucPulse{0%{box-shadow:0 0 0 0 rgba(249,115,22,.72)}70%{box-shadow:0 0 0 12px rgba(249,115,22,0)}100%{box-shadow:0 0 0 0 rgba(249,115,22,0)}}
    .ucPinAi{display:flex;align-items:center;justify-content:center;padding:2px 7px;border-radius:999px;background:linear-gradient(135deg,#f97316,#ea580c);color:#fff;font-size:11px;font-weight:800;border:2px solid #fff;white-space:nowrap;animation:ucPulse 1.8s infinite;box-shadow:0 4px 12px rgba(0,0,0,.45);cursor:pointer}
    .ucPinCustom{display:flex;align-items:center;justify-content:center;padding:2px 7px;border-radius:999px;background:linear-gradient(135deg,#10b981,#059669);color:#fff;font-size:11px;font-weight:800;border:2px solid #fff;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,.45);cursor:pointer}
    #ucReviewBackdrop{position:fixed;inset:0;z-index:20000;background:rgba(2,6,23,.74);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:12px;overflow-y:auto}
    .ucModalCard{width:min(540px,96vw);max-height:94vh;overflow-y:auto;background:#0f172a;color:#f1f5f9;border:1px solid rgba(148,163,184,.34);border-radius:18px;padding:14px 16px;box-shadow:0 28px 64px rgba(0,0,0,.72);font-family:inherit;line-height:1.45}
    .ucPopHead{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}
    .ucHeadLeft{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
    .ucBadge{display:inline-flex;align-items:center;gap:4px;padding:3px 9px;border-radius:999px;font-size:11.5px;font-weight:800}
    .ucBadge.bm{background:rgba(249,115,22,.18);color:#fdba74;border:1px solid rgba(249,115,22,.5)}
    .ucBadge.auto{background:rgba(56,189,248,.18);color:#7dd3fc;border:1px solid rgba(56,189,248,.5)}
    .ucBadge.custom{background:rgba(16,185,129,.18);color:#6ee7b7;border:1px solid rgba(16,185,129,.5)}
    .ucBadge.spd{background:rgba(16,185,129,.18);color:#34d399;border:1px solid rgba(16,185,129,.45);font-variant-numeric:tabular-nums}
    .ucCloseBtn{width:30px;height:30px;border-radius:999px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.08);color:#f8fafc;font-size:15px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}
    .ucCloseBtn:hover{background:rgba(239,68,68,.28);border-color:#ef4444}
    .ucVidBox{position:relative;border-radius:12px;overflow:hidden;background:#050914;margin-bottom:10px;border:1px solid rgba(255,255,255,.12)}
    .ucVidBox video{width:100%;aspect-ratio:16/9;object-fit:contain;background:#000;display:block}
    .ucVidScrub{display:flex;align-items:center;gap:8px;padding:6px 10px 2px;background:rgba(15,23,42,.96)}
    .ucVidScrub input[type=range]{flex:1;accent-color:#38bdf8;cursor:pointer;height:5px}
    .ucVidBar{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;padding:6px 8px;background:rgba(15,23,42,.96);color:#e2e8f0;font-size:11.5px}
    .ucVidBar button{border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.1);color:#fff;border-radius:7px;padding:4px 9px;font-size:11.5px;font-weight:700;cursor:pointer}
    .ucVidBar button:hover{background:rgba(56,189,248,.28);border-color:#38bdf8}
    .ucVidBar button.fsBtn{background:rgba(56,189,248,.2);border-color:rgba(56,189,248,.55);color:#bae6fd}
    .ucMetaBar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:8px 10px;border-radius:10px;background:rgba(30,41,59,.75);border:1px solid rgba(148,163,184,.2);margin-bottom:8px;font-size:12px}
    .ucReason{font-size:12px;color:#cbd5e1;background:rgba(15,23,42,.65);border:1px solid rgba(148,163,184,.18);border-radius:10px;padding:8px 10px;margin-bottom:10px}
    .ucLabel{font-size:11px;font-weight:700;color:#94a3b8;margin-bottom:4px}
    .ucRow{display:flex;flex-wrap:wrap;gap:5px;margin-bottom:10px}
    .ucChip{border:1px solid rgba(148,163,184,.28);background:rgba(255,255,255,.06);color:#cbd5e1;border-radius:8px;padding:5px 10px;font-size:12px;font-weight:700;cursor:pointer}
    .ucChip.on{background:#0284c7;color:#fff;border-color:#38bdf8}
    .ucChip.kind.on{background:#7c3aed;color:#fff;border-color:#a78bfa}
    .ucCoord{font-size:11.5px;color:#93c5fd;background:rgba(56,189,248,.1);border:1px solid rgba(56,189,248,.25);border-radius:8px;padding:6px 9px;margin-bottom:8px}
    .ucMapLinks{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}
    .ucMapBtn{flex:1;min-width:130px;display:inline-flex;align-items:center;justify-content:center;gap:5px;padding:7px 10px;border-radius:9px;font-size:12px;font-weight:700;text-decoration:none;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.07);color:#f1f5f9;cursor:pointer}
    .ucMapBtn:hover{filter:brightness(1.15)}
    .ucMapBtn.kakao{background:rgba(250,204,21,.16);border-color:rgba(250,204,21,.5);color:#fde047}
    .ucMapBtn.naver{background:rgba(34,197,94,.16);border-color:rgba(34,197,94,.5);color:#86efac}
    .ucAct{display:flex;gap:8px}
    .ucBtnSave{flex:1.4;border:0;border-radius:10px;padding:10px 12px;background:linear-gradient(135deg,#10b981,#059669);color:#fff;font-size:13px;font-weight:800;cursor:pointer;box-shadow:0 4px 14px rgba(16,185,129,.35)}
    .ucBtnSave:hover{filter:brightness(1.08)}
    .ucBtnIgnore{flex:1;border:1px solid rgba(248,113,113,.55);border-radius:10px;padding:10px 12px;background:rgba(239,68,68,.16);color:#fca5a5;font-size:13px;font-weight:800;cursor:pointer}
    .ucBtnIgnore:hover{background:rgba(239,68,68,.28);color:#fff}
    .ucBtnDel{border:1px solid rgba(248,113,113,.55);border-radius:10px;padding:9px 12px;background:rgba(239,68,68,.16);color:#fca5a5;font-size:12.5px;font-weight:800;cursor:pointer;width:100%}
    /* Full-viewport video mode (works inside HA iframe & mobile app without native fullscreen traps) */
    #ucReviewBackdrop.fsMode{padding:0;background:#000}
    #ucReviewBackdrop.fsMode .ucModalCard{width:100vw;height:100dvh;max-height:100dvh;border-radius:0;border:0;padding:0;background:#000;display:flex;flex-direction:column;overflow:hidden}
    #ucReviewBackdrop.fsMode .ucHideFs{display:none!important}
    #ucReviewBackdrop.fsMode .ucPopHead{position:absolute;top:12px;left:14px;right:14px;z-index:20;margin:0;pointer-events:none}
    #ucReviewBackdrop.fsMode .ucPopHead > *{pointer-events:auto}
    #ucReviewBackdrop.fsMode .ucVidBox{flex:1;margin:0;border:0;border-radius:0;display:flex;flex-direction:column;height:100%}
    #ucReviewBackdrop.fsMode .ucVidBox video{flex:1;width:100%;height:0;min-height:0;aspect-ratio:auto;object-fit:contain;background:#000}
    #ucReviewBackdrop.fsMode .ucVidScrub,#ucReviewBackdrop.fsMode .ucVidBar{background:rgba(7,12,24,.92)}
    .ucFsExitBtn{display:none;border:1px solid rgba(248,113,113,.65);background:rgba(220,38,38,.85);color:#fff;border-radius:999px;padding:6px 14px;font-size:12.5px;font-weight:800;cursor:pointer;box-shadow:0 4px 16px rgba(0,0,0,.5)}
    #ucReviewBackdrop.fsMode .ucFsExitBtn{display:inline-flex;align-items:center;gap:5px}
    #ucReviewBackdrop.fsMode .ucCloseBtn{display:none}
  `;
  document.head.appendChild(s);
}

function openTopModal(cardDom) {
  document.getElementById('ucReviewBackdrop')?.remove();
  const bd = document.createElement('div');
  bd.id = 'ucReviewBackdrop';
  bd.appendChild(cardDom);
  const close = () => {
    document.removeEventListener('keydown', onKey);
    bd.remove();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') {
      if (bd.classList.contains('fsMode')) {
        bd.classList.remove('fsMode');
      } else {
        close();
      }
    }
  };
  document.addEventListener('keydown', onKey);
  bd.addEventListener('click', (e) => { if (e.target === bd && !bd.classList.contains('fsMode')) close(); });
  const xBtn = cardDom.querySelector('.ucCloseBtn');
  if (xBtn) xBtn.onclick = close;
  document.body.appendChild(bd);
  return { close, bd };
}

function openCandidateModal(cand, marker, onMutate) {
  const ai = cand.ai || {};
  let selLimit = Number(ai.limit_kph || 100);
  let selKind = ai.cam_kind && KIND_LABELS[ai.cam_kind] ? ai.cam_kind : 'fixed';
  const initLl = marker.getLatLng();
  let curLat = initLl.lat;
  let curLon = initLl.lng;
  let curBrg = Number(cand.bearing || 0);
  let curSpd = cand.pass_spd_kph != null ? Number(cand.pass_spd_kph) : Number(cand.spd_kph || 0);

  const card = document.createElement('div');
  card.className = 'ucModalCard';
  const passSec = Math.max(0, Number(ai.pass_sec ?? 10) - 1.5);
  const hdFile = cand.media_file ? cand.media_file.replace(/\.mp4$/, '_hd.mp4') : null;
  const hdClipStart = cand.hd_clip_start_s != null ? Number(cand.hd_clip_start_s) : 0;
  const hdStartSec = cand.hd_clip_start_s != null ? Math.max(0, Number(ai.pass_sec ?? 10) - hdClipStart - 1.5) : 3.5;
  const trackCls = cand.track === 'bookmark' ? 'bm' : 'auto';
  const trackTxt = cand.track === 'bookmark' ? '📌 북마크' : '🤖 자동감지';
  const confPct = Math.round(Number(ai.confidence || 0) * 100);

  card.innerHTML = `
    <div class="ucPopHead">
      <div class="ucHeadLeft">
        <span class="ucBadge ${trackCls}">${trackTxt} · ${cand.pass_time_label || ''}</span>
        <span class="ucBadge spd" data-spd>🚗 통과 속도 ${curSpd.toFixed(1)} km/h</span>
        <span class="ucBadge auto" data-qbadge style="display:none">HD fcamera</span>
      </div>
      <div style="display:flex;align-items:center;gap:6px">
        <button type="button" class="ucFsExitBtn" data-fsexit>✕ 전체화면 나가기</button>
        <button type="button" class="ucCloseBtn" aria-label="닫기" title="닫기 (ESC)">✕</button>
      </div>
    </div>
    <div class="ucVidBox">
      <video playsinline muted preload="metadata" src="${MEDIA_API}${hdFile || cand.media_file}"></video>
      <div class="ucVidScrub">
        <input type="range" min="0" max="10" step="0.1" value="0" data-scrub />
        <span data-vt style="font-size:11px;font-variant-numeric:tabular-nums;color:#94a3b8;min-width:44px;text-align:right">0.0s</span>
      </div>
      <div class="ucVidBar">
        <div style="display:flex;gap:5px;flex-wrap:wrap">
          <button type="button" data-seek="-1">◀ -1초</button>
          <button type="button" data-play>▶ 재생</button>
          <button type="button" data-seek="1">+1초 ▶</button>
          <button type="button" data-qtoggle title="HD / qcam 화질 전환">qcam 보기</button>
        </div>
        <button type="button" class="fsBtn" data-fs>⛶ 전체화면</button>
      </div>
    </div>
    <div class="ucMetaBar ucHideFs">
      <span><b>Gemini 판독:</b> ${ai.limit_kph ? `${ai.limit_kph} km/h` : '미상'} · ${KIND_LABELS[selKind] || selKind}</span>
      <span style="color:#38bdf8;font-weight:800">신뢰도 ${confPct}%</span>
    </div>
    <div class="ucReason ucHideFs">${ai.reason || '카메라 후보 감지'}</div>
    <div class="ucLabel ucHideFs">제한속도 선택 (km/h)</div>
    <div class="ucRow ucHideFs" data-limits>
      ${[30, 50, 60, 70, 80, 90, 100, 110].map((v) => `<button type="button" class="ucChip${v === selLimit ? ' on' : ''}" data-lim="${v}">${v}</button>`).join('')}
    </div>
    <div class="ucLabel ucHideFs">단속 종류</div>
    <div class="ucRow ucHideFs" data-kinds>
      ${['fixed', 'signal', 'section_start', 'section_end'].map((k) => `<button type="button" class="ucChip kind${k === selKind ? ' on' : ''}" data-kind="${k}">${KIND_LABELS[k]}</button>`).join('')}
    </div>
    <div class="ucCoord ucHideFs" data-coord>📍 ${curLat.toFixed(5)}, ${curLon.toFixed(5)} · 방향 ${Math.round(curBrg)}° (영상 일시정지 시 해당 시점 GPS로 자동 이동)</div>
    <div class="ucMapLinks ucHideFs">
      <a class="ucMapBtn kakao" data-rv target="_blank" rel="noopener noreferrer" href="${kakaoRoadviewUrl(curLat, curLon)}">🛣 로드뷰 바로가기 (카카오)</a>
      <a class="ucMapBtn naver" data-nm target="_blank" rel="noopener noreferrer" href="${naverMapUrl(curLat, curLon)}">🗺 네이버 지도 열기</a>
    </div>
    <div class="ucAct ucHideFs">
      <button type="button" class="ucBtnSave">✓ 수용 · 현재 시점 GPS 저장 (${selLimit})</button>
      <button type="button" class="ucBtnIgnore">✕ 불수용 (무시)</button>
    </div>
  `;

  const { close, bd } = openTopModal(card);
  const vid = card.querySelector('video');
  const scrub = card.querySelector('[data-scrub]');
  const vtEl = card.querySelector('[data-vt]');
  const spdEl = card.querySelector('[data-spd]');
  const coordEl = card.querySelector('[data-coord]');
  const playBtn = card.querySelector('[data-play]');
  const saveBtn = card.querySelector('.ucBtnSave');
  const qBadge = card.querySelector('[data-qbadge]');
  const qToggle = card.querySelector('[data-qtoggle]');
  const fsBtn = card.querySelector('[data-fs]');
  const fsExit = card.querySelector('[data-fsexit]');
  const rvLink = card.querySelector('[data-rv]');
  const nmLink = card.querySelector('[data-nm]');
  let usingHd = !!hdFile;

  function syncGpsFromVideo() {
    const tSec = Number(vid.currentTime || 0);
    if (vtEl) vtEl.textContent = `${tSec.toFixed(1)}s`;
    if (scrub && Number.isFinite(vid.duration) && vid.duration > 0) {
      scrub.max = vid.duration.toFixed(1);
      scrub.value = tSec.toFixed(1);
    }
    const segBase = Number(cand.media_seg || 0) * 60;
    const tHud = segBase + (usingHd ? (hdClipStart + tSec) : tSec);
    const pt = interpTrack(cand.track_pts, tHud);
    if (pt) {
      curLat = pt.lat; curLon = pt.lon; curSpd = pt.spd; curBrg = pt.brg;
      try { marker.setLatLng([curLat, curLon]); } catch {}
      if (spdEl) spdEl.textContent = `🚗 시점 속도 ${curSpd.toFixed(1)} km/h`;
      const mm = Math.floor(tHud / 60), ss = (tHud % 60).toFixed(1).padStart(4, '0');
      if (coordEl) coordEl.textContent = `📍 ${curLat.toFixed(5)}, ${curLon.toFixed(5)} · 방향 ${Math.round(curBrg)}° (${mm}:${ss} 영상 시점 GPS 자동 동기화)`;
      if (rvLink) rvLink.href = kakaoRoadviewUrl(curLat, curLon);
      if (nmLink) nmLink.href = naverMapUrl(curLat, curLon);
    }
  }

  const setMode = (hd) => {
    usingHd = hd && !!hdFile;
    vid.pause(); playBtn.textContent = '▶ 재생';
    vid.src = usingHd ? `${MEDIA_API}${hdFile}` : `${MEDIA_API}${cand.media_file}#t=${passSec.toFixed(1)}`;
    vid.load();
    if (qBadge) { qBadge.style.display = 'inline-flex'; qBadge.textContent = usingHd ? 'HD fcamera' : 'qcam'; }
    if (qToggle) qToggle.textContent = usingHd ? 'qcam 보기' : 'HD 보기';
  };
  vid.onerror = () => {
    if (usingHd) { usingHd = false; setMode(false); }
  };
  vid.onloadedmetadata = () => {
    if (qBadge) { qBadge.style.display = 'inline-flex'; qBadge.textContent = usingHd ? 'HD fcamera' : 'qcam'; }
    if (qToggle) qToggle.textContent = usingHd ? 'qcam 보기' : 'HD 보기';
    if (scrub && Number.isFinite(vid.duration) && vid.duration > 0) scrub.max = vid.duration.toFixed(1);
    const tgt = usingHd ? hdStartSec : passSec;
    try { vid.currentTime = Math.min(Math.max(0, tgt), Math.max(0, (vid.duration || 10) - 0.3)); } catch {}
    syncGpsFromVideo();
  };
  vid.ontimeupdate = syncGpsFromVideo;
  vid.onseeked = syncGpsFromVideo;
  vid.onpause = () => { playBtn.textContent = '▶ 재생'; syncGpsFromVideo(); };
  vid.onplay = () => { playBtn.textContent = '⏸ 일시정지'; };

  if (scrub) scrub.oninput = () => { vid.pause(); vid.currentTime = Number(scrub.value); syncGpsFromVideo(); };
  if (qToggle) qToggle.onclick = () => setMode(!usingHd);
  playBtn.onclick = () => {
    if (vid.paused) vid.play().catch(() => {});
    else vid.pause();
  };
  card.querySelectorAll('[data-seek]').forEach((b) => {
    b.onclick = () => {
      vid.pause();
      vid.currentTime = Math.max(0, Math.min(vid.duration || 60, vid.currentTime + Number(b.dataset.seek)));
      syncGpsFromVideo();
    };
  });

  const toggleFs = (on) => {
    const next = on != null ? !!on : !bd.classList.contains('fsMode');
    bd.classList.toggle('fsMode', next);
    if (fsBtn) fsBtn.textContent = next ? '🗗 축소' : '⛶ 전체화면';
  };
  if (fsBtn) fsBtn.onclick = () => toggleFs();
  if (fsExit) fsExit.onclick = () => toggleFs(false);

  card.querySelectorAll('[data-lim]').forEach((b) => {
    b.onclick = () => {
      selLimit = Number(b.dataset.lim);
      card.querySelectorAll('[data-lim]').forEach((x) => x.classList.toggle('on', Number(x.dataset.lim) === selLimit));
      saveBtn.textContent = `✓ 수용 · 현재 시점 GPS 저장 (${selLimit})`;
    };
  });
  card.querySelectorAll('[data-kind]').forEach((b) => {
    b.onclick = () => {
      selKind = b.dataset.kind;
      card.querySelectorAll('[data-kind]').forEach((x) => x.classList.toggle('on', x.dataset.kind === selKind));
    };
  });

  saveBtn.onclick = () => {
    const list = loadCustomCams();
    const nextId = 900001 + list.length;
    const savedSec = usingHd ? (hdClipStart + Number(vid.currentTime || 0)) : Number(vid.currentTime || ai.pass_sec || 0);
    list.push({
      id: nextId,
      source_cand_id: cand.id,
      lat: Number(curLat.toFixed(6)),
      lon: Number(curLon.toFixed(6)),
      limit_kph: selLimit,
      cam_kind: selKind,
      bearing: Number(curBrg.toFixed(1)),
      pass_spd_kph: Number(curSpd.toFixed(1)),
      date: cand.date || '2026-12-30',
      media_file: cand.media_file,
      pass_sec: Number(savedSec.toFixed(1)),
      reason: ai.reason || cand.note || '수동 매핑',
      saved_at: new Date().toISOString(),
    });
    saveCustomCams(list);
    close();
    if (onMutate) onMutate();
  };

  card.querySelector('.ucBtnIgnore').onclick = () => {
    dismissCandidate(cand.id);
    close();
    if (onMutate) onMutate();
  };
}

function openCustomModal(cam, onMutate) {
  const card = document.createElement('div');
  card.className = 'ucModalCard';
  const passSpd = cam.pass_spd_kph != null ? `${Number(cam.pass_spd_kph).toFixed(1)} km/h` : '—';
  const hdFile = cam.media_file ? cam.media_file.replace(/\.mp4$/, '_hd.mp4') : null;
  card.innerHTML = `
    <div class="ucPopHead">
      <div class="ucHeadLeft">
        <span class="ucBadge custom">⭐ 내 커스텀 카메라 #${cam.id}</span>
        <span class="ucBadge spd">${cam.limit_kph} km/h · ${KIND_LABELS[cam.cam_kind] || cam.cam_kind}</span>
      </div>
      <button type="button" class="ucCloseBtn" aria-label="닫기" title="닫기 (ESC)">✕</button>
    </div>
    ${cam.media_file ? `<div class="ucVidBox"><video playsinline muted controls preload="metadata" src="${MEDIA_API}${hdFile || cam.media_file}"></video></div>` : ''}
    <div class="ucMetaBar"><span>🚗 당시 통과 속도: <b>${passSpd}</b></span><span>${cam.date || ''}</span></div>
    <div class="ucReason">${cam.reason || '사용자 수동 등록 카메라'}</div>
    <div class="ucCoord">📍 ${Number(cam.lat).toFixed(5)}, ${Number(cam.lon).toFixed(5)} · 방향 ${Math.round(cam.bearing || 0)}°</div>
    <div class="ucMapLinks">
      <a class="ucMapBtn kakao" target="_blank" rel="noopener noreferrer" href="${kakaoRoadviewUrl(cam.lat, cam.lon)}">🛣 로드뷰 바로가기 (카카오)</a>
      <a class="ucMapBtn naver" target="_blank" rel="noopener noreferrer" href="${naverMapUrl(cam.lat, cam.lon)}">🗺 네이버 지도 열기</a>
    </div>
    <button type="button" class="ucBtnDel">🗑 커스텀 카메라 삭제</button>
  `;
  const { close } = openTopModal(card);
  const vid = card.querySelector('video');
  if (vid && hdFile) vid.onerror = () => { vid.onerror = null; vid.src = `${MEDIA_API}${cam.media_file}`; };
  card.querySelector('.ucBtnDel').onclick = () => {
    const next = loadCustomCams().filter((x) => x.id !== cam.id);
    saveCustomCams(next);
    close();
    if (onMutate) onMutate();
  };
}

export function renderUnmappedOverlay(map, layerGroup, allCands, { dateFilter = null, showCandidates = true, showCustom = true, onMutate = null } = {}) {
  injectStyles();
  layerGroup.clearLayers();
  const boundsPts = [];

  if (showCandidates) {
    const active = getActiveCandidates(allCands, dateFilter);
    for (const c of active) {
      const limTxt = c.ai?.limit_kph ? `${c.ai.limit_kph}` : '?';
      const icon = L.divIcon({
        className: '',
        iconSize: [52, 24],
        iconAnchor: [26, 12],
        html: `<div class="ucPinAi">AI ${limTxt}</div>`,
      });
      const m = L.marker([c.lat, c.lon], { icon, draggable: true, zIndexOffset: 1500 });
      m.on('click', () => openCandidateModal(c, m, onMutate));
      m.addTo(layerGroup);
      boundsPts.push([c.lat, c.lon]);
    }
  }

  if (showCustom) {
    const customs = loadCustomCams();
    for (const c of customs) {
      const icon = L.divIcon({
        className: '',
        iconSize: [52, 24],
        iconAnchor: [26, 12],
        html: `<div class="ucPinCustom">★ ${c.limit_kph}</div>`,
      });
      const m = L.marker([c.lat, c.lon], { icon, zIndexOffset: 1400 });
      m.on('click', () => openCustomModal(c, onMutate));
      m.addTo(layerGroup);
      boundsPts.push([c.lat, c.lon]);
    }
  }

  return boundsPts;
}

export async function openCustomCamsModal(baseLayerFn, initFilter = 'all') {
  document.getElementById('ucCustomMapModal')?.remove();
  injectStyles();
  const [allCands, cams, secPaths] = await Promise.all([
    fetchAiCandidates(),
    allCamsCache ? Promise.resolve(allCamsCache) : fetch(CAMS_P2_URL).then((r) => (r.ok ? r.json() : [])).then((d) => { allCamsCache = Array.isArray(d) ? d : []; return allCamsCache; }).catch(() => []),
    secPathsCache ? Promise.resolve(secPathsCache) : fetch(SEC_PATHS_URL).then((r) => (r.ok ? r.json() : {})).then((d) => { secPathsCache = d || {}; return secPathsCache; }).catch(() => ({})),
    syncCustomCamsFromServer(true),
  ]);
  const byId = new Map();
  for (let i = 0; i < cams.length; i++) byId.set(cams[i][0], cams[i]);

  const activeCands0 = getActiveCandidates(allCands);
  const custom0 = loadCustomCams();
  const overlay = document.createElement('div');
  overlay.id = 'ucCustomMapModal';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:18000;background:rgba(2,6,23,.76);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:14px';
  overlay.innerHTML = `
    <style>
      #ucAllBox{width:min(1320px,95vw);height:min(860px,90vh);background:#0b1220;color:#f1f5f9;border:1px solid rgba(148,163,184,.28);border-radius:18px;box-shadow:0 28px 64px rgba(0,0,0,.72);display:flex;flex-direction:column;overflow:hidden}
      #ucAllHead{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:11px 14px;border-bottom:1px solid rgba(255,255,255,.1);background:rgba(15,23,42,.92)}
      #ucAllHead .ucChipF{padding:4px 10px;border-radius:999px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.06);color:#cbd5e1;font-size:11.5px;font-weight:700;cursor:pointer}
      #ucAllHead .ucChipF.active{background:rgba(16,185,129,.22);border-color:#10b981;color:#34d399}
      #ucAllFoot{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;padding:7px 14px;font-size:11.5px;color:#94a3b8;border-top:1px solid rgba(255,255,255,.08);background:rgba(15,23,42,.92)}
      .ucLeg{display:inline-flex;align-items:center;gap:10px;flex-wrap:wrap}
      .ucLeg i{width:9px;height:9px;border-radius:50%;display:inline-block;margin-right:3px;vertical-align:middle}
    </style>
    <div id="ucAllBox">
      <div id="ucAllHead">
        <div style="font-size:14px;font-weight:800;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span>🗺 전국 과속 단속카메라 지도</span>
          <small id="ucmCnt" style="font-weight:700;color:#38bdf8">${cams.length.toLocaleString()}건</small>
          <div style="display:inline-flex;align-items:center;gap:4px">
            <input id="ucmSearch" type="search" placeholder="도로명·시군구·ID (Enter)" style="width:170px;max-width:44vw;padding:4px 10px;border-radius:999px;border:1px solid rgba(148,163,184,.35);background:rgba(15,23,42,.88);color:#f1f5f9;font-size:11.5px;outline:none" />
            <button type="button" class="ucChipF" id="ucmSearchBtn" title="검색 위치로 이동">🔍</button>
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:5px;align-items:center">
          <button type="button" class="ucChipF active" data-f="all">전체</button>
          <button type="button" class="ucChipF" data-f="section">구간단속</button>
          <button type="button" class="ucChipF" data-f="matched">OSM 일방통행</button>
          <button type="button" class="ucChipF" data-f="school">어린이보호(≤30)</button>
          <button type="button" class="ucChipF" data-f="ai" id="ucmAiCnt" style="border-color:rgba(249,115,22,.55);color:#fdba74">📍 AI 후보 (${activeCands0.length})</button>
          <button type="button" class="ucChipF" data-f="custom" id="ucmCustCnt" style="border-color:rgba(16,185,129,.55);color:#6ee7b7">⭐ 내 커스텀 (${custom0.length})</button>
          <button type="button" class="ucChipF" id="ucmExpBtn" title="수동 매핑 커스텀 카메라 JSON 내려받기">⬇ 커스텀 JSON</button>
          <button type="button" id="ucmClose" style="width:30px;height:30px;border-radius:999px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.08);color:#fff;font-size:15px;font-weight:700;cursor:pointer">✕</button>
        </div>
      </div>
      <div id="ucmMap" style="flex:1;width:100%;background:#070d1a"></div>
      <div id="ucAllFoot">
        <span class="ucLeg">
          <span><i style="background:#f97316"></i>구간단속</span>
          <span><i style="background:#facc15;width:14px;height:3px;border-radius:2px"></i>확정 구간</span>
          <span><i style="border-top:2px dashed #fde047;width:14px;height:0;border-radius:0;background:none"></i>예상 종료</span>
          <span><i style="background:#10b981"></i>OSM 매칭</span>
          <span><i style="background:#ef4444"></i>일반 고정/신호</span>
          <span><i style="background:#facc15"></i>스쿨존 ≤30</span>
        </span>
        <span>확대(줌 13+) 시 제한속도 숫자 표시 · 점/마커 클릭 시 상세 정보</span>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  const m = L.map(overlay.querySelector('#ucmMap'), { preferCanvas: true, zoomControl: true }).setView([36.35, 127.8], 7);
  baseLayerFn(m);
  const canvasRenderer = L.canvas({ padding: 0.4 });
  const secLineLayer = L.layerGroup().addTo(m);
  const dotLayer = L.layerGroup().addTo(m);
  const pinLayer = L.layerGroup().addTo(m);
  const ucLayer = L.layerGroup().addTo(m);

  // Build section lines from precomputed OSM road paths
  const sectionLines = [];
  for (let i = 0; i < cams.length; i++) {
    const s = cams[i];
    if (s[5] !== 1) continue;
    const pre = secPaths?.[String(s[0])];
    if (pre && Array.isArray(pre.p) && pre.p.length >= 2) {
      let minLa = 90, maxLa = -90, minLo = 180, maxLo = -180;
      for (const [la, lo] of pre.p) {
        if (la < minLa) minLa = la; if (la > maxLa) maxLa = la;
        if (lo < minLo) minLo = lo; if (lo > maxLo) maxLo = lo;
      }
      sectionLines.push({
        confirmed: pre.c === 1,
        pts: pre.p,
        minLa, maxLa, minLo, maxLo,
        start: s,
        end: pre.e != null ? byId.get(pre.e) : null,
        distKm: Number(pre.d || 0),
        roadFollowed: pre.r === 1,
      });
    }
  }

  let filter = initFilter || 'all';
  let searchQuery = '';
  const matchSearch = (c) => {
    if (!searchQuery) return true;
    const hay = `${c[0]} ${c[7] || ''} ${c[10] || ''} ${c[21] || ''}`.toLowerCase();
    return hay.includes(searchQuery);
  };
  const passFilter = (c) => {
    if (!matchSearch(c)) return false;
    if (filter === 'ai' || filter === 'custom') return false;
    if (filter === 'section') return c[5] > 0;
    if (filter === 'matched') return c[12] === 'matched' && c[17] === 1;
    if (filter === 'school') return c[3] > 0 && c[3] <= 30;
    return true;
  };
  const colorOf = (c) => (c[5] > 0 ? '#f97316' : (c[3] > 0 && c[3] <= 30 ? '#facc15' : (c[12] === 'matched' && c[17] === 1 ? '#10b981' : '#ef4444')));
  const popupHtml = (c) => `<div style="font-size:12px;line-height:1.45;min-width:180px"><b>#${c[0]} · ${c[3]} km/h</b> (${c[5] === 1 ? '구간 시점' : c[5] === 2 ? '구간 종점' : '일반 단속'})<br>도로: ${c[7] || '-'} ${c[21] ? `(${c[21]})` : ''}<br>위치: ${c[10] || '-'}<br>OSM: <b>${c[12]}</b> · 일방통행=${c[17] ? 'Y' : 'N'} · 방위=${c[13] != null ? `${Number(c[13]).toFixed(1)}°` : '없음'}<div style="display:flex;gap:8px;margin-top:6px"><a target="_blank" rel="noopener noreferrer" href="${kakaoRoadviewUrl(c[1], c[2])}" style="color:#ca8a04;font-weight:700">로드뷰 ↗</a><a target="_blank" rel="noopener noreferrer" href="${naverMapUrl(c[1], c[2])}" style="color:#16a34a;font-weight:700">네이버지도 ↗</a></div></div>`;

  function redrawCams() {
    secLineLayer.clearLayers();
    dotLayer.clearLayers();
    pinLayer.clearLayers();
    const b = m.getBounds(), z = m.getZoom();
    const sLat = b.getSouth(), nLat = b.getNorth(), wLon = b.getWest(), eLon = b.getEast();
    if (filter === 'all' || filter === 'section') {
      const wConf = z >= 11 ? 4.5 : z >= 9 ? 3.2 : 2.2;
      const wEst = z >= 11 ? 3.2 : z >= 9 ? 2.4 : 1.7;
      for (const ln of sectionLines) {
        if (ln.maxLa < sLat || ln.minLa > nLat || ln.maxLo < wLon || ln.minLo > eLon) continue;
        L.polyline(ln.pts, {
          renderer: canvasRenderer,
          color: ln.confirmed ? '#facc15' : '#fde047',
          weight: ln.confirmed ? wConf : wEst,
          opacity: ln.confirmed ? 0.9 : 0.78,
          dashArray: ln.confirmed ? null : '7 6',
        }).bindPopup(() => `<div style="font-size:12px"><b>구간단속 · ${ln.start[3]} km/h</b><br>시점 #${ln.start[0]}${ln.end ? ` → 종점 #${ln.end[0]}` : ' (예상 종료)'}<br>도로: ${ln.start[7] || '-'} · ${ln.distKm.toFixed(2)} km</div>`).addTo(secLineLayer);
      }
    }
    let shown = 0, pinCount = 0;
    const usePins = z >= 13;
    const rad = z >= 11 ? 5 : z >= 9 ? 3.5 : 2.2;
    for (let i = 0; i < cams.length; i++) {
      const c = cams[i];
      if (!passFilter(c)) continue;
      if (c[1] < sLat || c[1] > nLat || c[2] < wLon || c[2] > eLon) continue;
      shown++;
      if (usePins && pinCount < 350) {
        pinCount++;
        L.marker([c[1], c[2]], {
          icon: L.divIcon({ className: '', iconSize: [22, 22], iconAnchor: [11, 11], html: `<div style="width:22px;height:22px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:800;border:1.5px solid #fff;background:${colorOf(c)};color:${c[3] <= 30 && c[5] === 0 ? '#0f172a' : '#fff'}">${c[3]}</div>` }),
        }).bindPopup(() => popupHtml(c)).addTo(pinLayer);
      } else {
        L.circleMarker([c[1], c[2]], { renderer: canvasRenderer, radius: rad, stroke: false, fillColor: colorOf(c), fillOpacity: z >= 10 ? 0.88 : 0.72 }).bindPopup(() => popupHtml(c)).addTo(dotLayer);
      }
    }
    const cntEl = overlay.querySelector('#ucmCnt');
    if (cntEl) {
      cntEl.textContent = searchQuery
        ? `검색 결과 화면 ${shown.toLocaleString()}건`
        : `화면 ${shown.toLocaleString()} / 전체 ${cams.length.toLocaleString()}건`;
    }
  }

  function redrawUc(fit = false) {
    const pts = renderUnmappedOverlay(m, ucLayer, allCands, {
      showCandidates: filter === 'all' || filter === 'ai',
      showCustom: filter === 'all' || filter === 'custom' || filter === 'ai',
      onMutate: () => redrawUc(false),
    });
    overlay.querySelector('#ucmAiCnt').textContent = `📍 AI 후보 (${getActiveCandidates(allCands).length})`;
    overlay.querySelector('#ucmCustCnt').textContent = `⭐ 내 커스텀 (${loadCustomCams().length})`;
    if (fit && pts.length) m.fitBounds(pts, { padding: [60, 60], maxZoom: 13 });
  }

  let rt = 0;
  m.on('moveend zoomend', () => { clearTimeout(rt); rt = setTimeout(redrawCams, 90); });
  setTimeout(() => { m.invalidateSize(); redrawCams(); redrawUc(filter === 'ai' || filter === 'custom'); }, 60);

  overlay.querySelectorAll('.ucChipF[data-f]').forEach((btn) => {
    btn.onclick = () => {
      filter = btn.dataset.f;
      overlay.querySelectorAll('.ucChipF[data-f]').forEach((x) => x.classList.toggle('active', x === btn));
      redrawCams();
      redrawUc(filter === 'ai' || filter === 'custom');
    };
  });
  overlay.querySelector('#ucmExpBtn').onclick = () => exportCustomCamsJson();
  const sInp = overlay.querySelector('#ucmSearch');
  const sBtn = overlay.querySelector('#ucmSearchBtn');
  const runSearch = (fly = true) => {
    searchQuery = String(sInp?.value || '').trim().toLowerCase();
    if (fly && searchQuery) {
      const hits = [];
      for (let i = 0; i < cams.length; i++) {
        if (passFilter(cams[i])) hits.push([cams[i][1], cams[i][2]]);
      }
      if (hits.length === 1) m.setView(hits[0], 15, { animate: true });
      else if (hits.length > 1) m.fitBounds(hits, { padding: [50, 50], maxZoom: 14, animate: true });
    }
    redrawCams();
    if (searchQuery) {
      const cntEl = overlay.querySelector('#ucmCnt');
      const totalHits = cams.reduce((n, c) => n + (passFilter(c) ? 1 : 0), 0);
      if (cntEl) cntEl.textContent = `검색 "${searchQuery}" ${totalHits.toLocaleString()}건`;
    }
  };
  if (sBtn) sBtn.onclick = () => runSearch(true);
  if (sInp) {
    sInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runSearch(true); } });
    sInp.addEventListener('input', () => { if (!sInp.value.trim() && searchQuery) runSearch(false); });
  }
  const close = () => { clearTimeout(rt); document.removeEventListener('keydown', onK); try { m.remove(); } catch {} overlay.remove(); };
  const onK = (e) => { if (e.key === 'Escape' && !document.getElementById('ucReviewBackdrop')) close(); };
  document.addEventListener('keydown', onK);
  overlay.querySelector('#ucmClose').onclick = close;
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
}
