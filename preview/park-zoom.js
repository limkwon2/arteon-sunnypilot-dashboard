// Shared Final Parking Camera Card & Zoomable/Pannable Lightbox Player (Dev & Prod Identical)

export function renderParkCamHtml({ id, seg, endedTime, pfx, cameraIcon, playIcon }) {
  return `<div id="parkCamCard" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
    <div class="split wrap" style="margin-bottom:8px">
      <small style="color:var(--muted)">${cameraIcon} 최종 주차 전방 카메라 · ${endedTime} (#${seg})</small>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button id="parkPlay5" type="button" style="font-size:12px;padding:4px 10px">${playIcon} 마지막 1분</button>
        <button id="parkExpandBtn" type="button" style="font-size:12px;padding:4px 10px" title="사진·영상 크게 보기 및 확대/이동">⛶ 확대</button>
      </div>
    </div>
    <video id="parkVid" playsinline muted preload="metadata" data-src="${pfx}${id}_${seg}.mp4" style="width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:12px;background:#0a1220;display:block;cursor:zoom-in"></video>
    <small id="parkCamStatus" style="display:block;margin-top:6px;color:var(--muted)">마지막 주차 시점 정지 프레임 (클릭 또는 확대 버튼으로 줌 가능)</small>
  </div>`;
}

export function openParkZoomModal({ pv, seg, endedTime, autoPlay = false, loadParkVideo }) {
  if (loadParkVideo) loadParkVideo();
  const src = pv.currentSrc || pv.getAttribute('src') || pv.dataset.src;
  if (!src) return;
  document.getElementById('parkZoomModal')?.remove();
  const bd = document.createElement('div');
  bd.id = 'parkZoomModal';
  bd.style.cssText = 'position:fixed;inset:0;z-index:20050;background:rgba(2,6,23,.94);backdrop-filter:blur(8px);display:flex;flex-direction:column;color:#f1f5f9;font-family:inherit;user-select:none';
  bd.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;background:rgba(15,23,42,.92);border-bottom:1px solid rgba(148,163,184,.2);flex-wrap:wrap">
      <div style="display:flex;align-items:center;gap:8px;font-size:13px;font-weight:700">
        <span>📷 최종 주차 전방 카메라 · ${endedTime} (#${seg})</span>
        <span id="pzZoomBadge" style="padding:2px 8px;border-radius:999px;background:rgba(56,189,248,.18);border:1px solid rgba(56,189,248,.45);color:#7dd3fc;font-size:11.5px;font-variant-numeric:tabular-nums">1.0x</span>
      </div>
      <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
        <button type="button" data-pz="1" style="padding:4px 9px;border-radius:7px;border:1px solid rgba(148,163,184,.3);background:rgba(255,255,255,.08);color:#fff;font-size:12px;font-weight:700;cursor:pointer">1x</button>
        <button type="button" data-pz="2" style="padding:4px 9px;border-radius:7px;border:1px solid rgba(148,163,184,.3);background:rgba(255,255,255,.08);color:#fff;font-size:12px;font-weight:700;cursor:pointer">2x</button>
        <button type="button" data-pz="3" style="padding:4px 9px;border-radius:7px;border:1px solid rgba(148,163,184,.3);background:rgba(255,255,255,.08);color:#fff;font-size:12px;font-weight:700;cursor:pointer">3x</button>
        <button type="button" data-pz="4" style="padding:4px 9px;border-radius:7px;border:1px solid rgba(148,163,184,.3);background:rgba(255,255,255,.08);color:#fff;font-size:12px;font-weight:700;cursor:pointer">4x</button>
        <button type="button" id="pzOut" style="padding:4px 9px;border-radius:7px;border:1px solid rgba(148,163,184,.3);background:rgba(255,255,255,.08);color:#fff;font-size:12px;font-weight:700;cursor:pointer">－</button>
        <button type="button" id="pzIn" style="padding:4px 9px;border-radius:7px;border:1px solid rgba(148,163,184,.3);background:rgba(255,255,255,.08);color:#fff;font-size:12px;font-weight:700;cursor:pointer">＋</button>
        <button type="button" id="pzClose" style="padding:5px 12px;border-radius:999px;border:1px solid rgba(248,113,113,.6);background:rgba(220,38,38,.85);color:#fff;font-size:12.5px;font-weight:800;cursor:pointer">✕ 닫기</button>
      </div>
    </div>
    <div id="pzStage" style="flex:1;position:relative;overflow:hidden;display:flex;align-items:center;justify-content:center;background:#000;touch-action:none;cursor:grab">
      <video id="pzVid" playsinline muted preload="auto" src="${src}" style="max-width:100%;max-height:100%;object-fit:contain;transform-origin:center center;will-change:transform;pointer-events:none"></video>
      <div style="position:absolute;bottom:10px;left:50%;transform:translateX(-50%);background:rgba(2,6,23,.65);color:#94a3b8;font-size:11px;padding:3px 10px;border-radius:999px;pointer-events:none;white-space:nowrap">휠/핀치/버튼으로 1x~5x 확대 · 드래그 이동 · 더블클릭 1x 초기화</div>
    </div>
    <div style="display:flex;flex-direction:column;gap:4px;padding:8px 14px 10px;background:rgba(15,23,42,.95);border-top:1px solid rgba(148,163,184,.2)">
      <div style="display:flex;align-items:center;gap:8px">
        <input type="range" id="pzScrub" min="0" max="60" step="0.1" value="0" style="flex:1;accent-color:#38bdf8;cursor:pointer" />
        <span id="pzTime" style="font-size:11.5px;color:#94a3b8;font-variant-numeric:tabular-nums;min-width:78px;text-align:right">0.0s / 0.0s</span>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap">
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" id="pzBack5" style="padding:5px 10px;border-radius:8px;border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.1);color:#fff;font-size:12px;font-weight:700;cursor:pointer">◀ -5초</button>
          <button type="button" id="pzPlay" style="padding:5px 14px;border-radius:8px;border:1px solid rgba(56,189,248,.55);background:rgba(2,132,199,.35);color:#fff;font-size:12px;font-weight:800;cursor:pointer">▶ 재생</button>
          <button type="button" id="pzFwd5" style="padding:5px 10px;border-radius:8px;border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.1);color:#fff;font-size:12px;font-weight:700;cursor:pointer">+5초 ▶</button>
          <button type="button" id="pzLast1m" style="padding:5px 10px;border-radius:8px;border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.1);color:#fff;font-size:12px;font-weight:700;cursor:pointer">⏮ 1분 처음</button>
          <button type="button" id="pzParkEnd" style="padding:5px 10px;border-radius:8px;border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.1);color:#fff;font-size:12px;font-weight:700;cursor:pointer">🅿 주차 정지컷</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(bd);

  const zv = bd.querySelector('#pzVid');
  const st = bd.querySelector('#pzStage');
  const sc = bd.querySelector('#pzScrub');
  const tm = bd.querySelector('#pzTime');
  const pb = bd.querySelector('#pzPlay');
  const zb = bd.querySelector('#pzZoomBadge');

  let scale = 1, tx = 0, ty = 0, drag = null, pinch0 = null;
  const clampPan = () => {
    const mx = (st.clientWidth * (scale - 1)) / 2 + 80;
    const my = (st.clientHeight * (scale - 1)) / 2 + 80;
    tx = Math.max(-mx, Math.min(mx, tx));
    ty = Math.max(-my, Math.min(my, ty));
  };
  const applyZoom = (ns) => {
    scale = Math.max(1, Math.min(5, ns));
    if (scale <= 1.01) { scale = 1; tx = 0; ty = 0; } else clampPan();
    zv.style.transform = `translate3d(${tx.toFixed(1)}px,${ty.toFixed(1)}px,0) scale(${scale.toFixed(3)})`;
    zb.textContent = `${scale.toFixed(1)}x`;
    st.style.cursor = scale > 1 ? 'grab' : 'default';
  };
  const syncTm = () => {
    const d = Number.isFinite(zv.duration) ? zv.duration : 0;
    const c = zv.currentTime || 0;
    if (d > 0) sc.max = d.toFixed(1);
    sc.value = c.toFixed(1);
    tm.textContent = `${c.toFixed(1)}s / ${d.toFixed(1)}s`;
  };
  const initT = Number.isFinite(pv.currentTime) && pv.currentTime > 0 ? pv.currentTime : 0;
  zv.onloadedmetadata = () => {
    const d = Number.isFinite(zv.duration) ? zv.duration : 60;
    zv.currentTime = autoPlay ? Math.max(0, d - 60) : (initT > 0 ? Math.min(initT, d - 0.05) : Math.max(0, d - 0.15));
    syncTm();
    if (autoPlay) zv.play().catch(() => {});
  };
  zv.ontimeupdate = syncTm;
  zv.onseeked = syncTm;
  zv.onplay = () => { pb.textContent = '⏸ 일시정지'; };
  zv.onpause = () => { pb.textContent = '▶ 재생'; };
  pb.onclick = () => { if (zv.paused) zv.play().catch(() => {}); else zv.pause(); };
  sc.oninput = () => { zv.pause(); zv.currentTime = Number(sc.value); syncTm(); };
  bd.querySelector('#pzBack5').onclick = () => { zv.currentTime = Math.max(0, (zv.currentTime || 0) - 5); syncTm(); };
  bd.querySelector('#pzFwd5').onclick = () => { zv.currentTime = Math.min(zv.duration || 60, (zv.currentTime || 0) + 5); syncTm(); };
  bd.querySelector('#pzLast1m').onclick = () => { zv.currentTime = Math.max(0, (zv.duration || 60) - 60); zv.play().catch(() => {}); };
  bd.querySelector('#pzParkEnd').onclick = () => { zv.pause(); zv.currentTime = Math.max(0, (zv.duration || 60) - 0.15); syncTm(); };
  bd.querySelectorAll('[data-pz]').forEach((b) => { b.onclick = () => applyZoom(Number(b.dataset.pz)); });
  bd.querySelector('#pzIn').onclick = () => applyZoom(scale + 0.5);
  bd.querySelector('#pzOut').onclick = () => applyZoom(scale - 0.5);
  st.addEventListener('wheel', (e) => { e.preventDefault(); applyZoom(scale * (e.deltaY < 0 ? 1.18 : 0.85)); }, { passive: false });
  st.addEventListener('dblclick', () => applyZoom(scale > 1.2 ? 1 : 2.2));

  const pts = new Map();
  st.addEventListener('pointerdown', (e) => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    st.setPointerCapture(e.pointerId);
    if (pts.size === 1 && scale > 1) {
      drag = { x: e.clientX, y: e.clientY, tx, ty };
      st.style.cursor = 'grabbing';
    } else if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinch0 = { d: Math.hypot(a.x - b.x, a.y - b.y), s: scale };
      drag = null;
    }
  });
  st.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && pinch0) {
      const [a, b] = [...pts.values()];
      applyZoom(pinch0.s * (Math.hypot(a.x - b.x, a.y - b.y) / Math.max(10, pinch0.d)));
    } else if (drag && scale > 1) {
      tx = drag.tx + (e.clientX - drag.x);
      ty = drag.ty + (e.clientY - drag.y);
      clampPan();
      zv.style.transform = `translate3d(${tx.toFixed(1)}px,${ty.toFixed(1)}px,0) scale(${scale.toFixed(3)})`;
    }
  });
  const endPtr = (e) => {
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch0 = null;
    if (pts.size === 0) { drag = null; st.style.cursor = scale > 1 ? 'grab' : 'default'; }
  };
  st.addEventListener('pointerup', endPtr);
  st.addEventListener('pointercancel', endPtr);

  const onK = (e) => { if (e.key === 'Escape') closeZoom(); };
  const closeZoom = () => {
    document.removeEventListener('keydown', onK);
    if (Number.isFinite(zv.currentTime)) try { pv.currentTime = zv.currentTime; } catch {}
    bd.remove();
  };
  document.addEventListener('keydown', onK);
  bd.querySelector('#pzClose').onclick = closeZoom;
}

export function mountParkCam({ pv, statusEl, expandBtn, playBtn, id, seg: initSeg, endedTime, pfx }) {
  let seg = initSeg;
  let triedPrev = false;
  pv.onloadedmetadata = () => {
    if (Number.isFinite(pv.duration) && pv.duration > 0.2) {
      pv.currentTime = Math.max(0, pv.duration - 0.15);
    }
  };
  pv.onerror = () => {
    if (!pv.isConnected) return;
    if (!triedPrev && seg > 0) {
      triedPrev = true;
      seg -= 1;
      pv.src = `${pfx}${id}_${seg}.mp4`;
      pv.load();
      return;
    }
    if (statusEl) statusEl.textContent = '주차 시점 영상이 아직 업로드되지 않았습니다.';
  };
  const loadParkVideo = () => {
    if (pv.isConnected && !pv.getAttribute('src')) pv.src = pv.dataset.src;
  };
  requestAnimationFrame(() => requestAnimationFrame(loadParkVideo));
  pv.onclick = () => openParkZoomModal({ pv, seg, endedTime, autoPlay: false, loadParkVideo });
  if (expandBtn) expandBtn.onclick = () => openParkZoomModal({ pv, seg, endedTime, autoPlay: false, loadParkVideo });
  if (playBtn) {
    playBtn.onclick = () => {
      loadParkVideo();
      if (Number.isFinite(pv.duration)) {
        pv.currentTime = Math.max(0, pv.duration - 60);
        pv.play().catch(() => {});
      }
    };
  }
}
