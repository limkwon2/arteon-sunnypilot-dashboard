const API_URL = '/api/sunnypilot_arteon/speedcam_config?env=dev';
const LS_KEY = 'sp_speedcam_cfg_dev_v1';

const DEFAULTS = {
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
  confirm_before_decel: false,
  show_hud_target: true,
};

export function getOverspeedMode(cfg) {
  const oa = cfg?.overspeed_alert !== false;
  const mm = !!cfg?.mute_manual_drive;
  if (oa && mm) return 'op_only';
  if (!oa && mm) return 'manual_only';
  if (oa && !mm) return 'all';
  return 'off';
}

export function overspeedModeFlags(mode) {
  if (mode === 'op_only') return { overspeed_alert: true, mute_manual_drive: true };
  if (mode === 'manual_only') return { overspeed_alert: false, mute_manual_drive: true };
  if (mode === 'all') return { overspeed_alert: true, mute_manual_drive: false };
  return { overspeed_alert: false, mute_manual_drive: false };
}

let cachedCfg = null;

export async function fetchSpeedcamCfg(force = false) {
  if (cachedCfg && !force) return cachedCfg;
  try {
    const res = await fetch(API_URL, { credentials: 'same-origin', cache: 'no-cache' });
    if (res.ok) {
      const json = await res.json();
      if (json && typeof json === 'object') {
        cachedCfg = { ...DEFAULTS, ...json };
        return cachedCfg;
      }
    }
  } catch {}
  try {
    const local = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    if (local && typeof local === 'object') {
      cachedCfg = { ...DEFAULTS, ...local };
      return cachedCfg;
    }
  } catch {}
  cachedCfg = { ...DEFAULTS };
  return cachedCfg;
}

export async function saveSpeedcamCfg(cfg) {
  const clean = {
    enabled: !!cfg.enabled,
    fixed_speed: !!cfg.fixed_speed,
    signal_speed: !!cfg.signal_speed,
    section_speed: !!cfg.section_speed,
    school_zone: !!cfg.school_zone,
    other_cam: !!cfg.other_cam,
    offset_kph: Math.max(-20, Math.min(30, parseInt(cfg.offset_kph ?? 0, 10) || 0)),
    overspeed_alert: !!cfg.overspeed_alert,
    overspeed_margin_kph: Math.max(0, Math.min(40, parseInt(cfg.overspeed_margin_kph ?? 5, 10) || 0)),
    mute_manual_drive: !!cfg.mute_manual_drive,
    confirm_before_decel: !!cfg.confirm_before_decel,
    show_hud_target: cfg.show_hud_target !== false,
  };
  try { localStorage.setItem(LS_KEY, JSON.stringify(clean)); } catch {}
  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(clean),
    });
    if (res.ok) {
      cachedCfg = await res.json();
      return { ok: true, data: cachedCfg, remote: true };
    }
  } catch {}
  cachedCfg = clean;
  return { ok: true, data: cachedCfg, remote: false };
}

const TOGGLES = [
  ['enabled', '단속 카메라 감속', '전국 무인교통단속카메라 DB(34,523건) 기반 전방 감속 제어'],
  ['fixed_speed', '고정식 단속 카메라', '일반·고속도로 고정식 속도 단속 카메라(코드 1/01)'],
  ['signal_speed', '신호·과속 복합 카메라', '교차로 신호 및 속도 복합 단속 카메라(코드 2/02)'],
  ['section_speed', '구간단속 속도 유지', '구간단속 시점 통과 후 종점까지 제한속도 유지'],
  ['school_zone', '어린이보호구역 (≤30 km/h)', '제한속도 30 km/h 이하 보호구역 단속 카메라'],
  ['other_cam', '기타 단속 카메라', '전용차로·기타 유형(코드 3, 4, 99 등) 단속 지점'],
  ['confirm_before_decel', "감속 전 '-' 버튼 확인", "감지 시 확인 알림만 표시하고 핸들 '-' 버튼을 누를 때만 감속"],
  ['show_hud_target', 'HUD 카메라 목표 속도 표시', '단속 카메라 감속 중 콤마4 화면(MAX)에 목표 속도를 계속 표시'],
];

export function renderSpeedcamTab(cfg, iconFn, statusMsg = '', syncState = 'idle', pendingKeys = new Set()) {
  const c = cfg || DEFAULTS;
  const off = Number(c.offset_kph ?? 0);
  const margin = Number(c.overspeed_margin_kph ?? 5);
  const osMode = getOverspeedMode(c);
  const pPill = (k) => pendingKeys.has(k) ? '<span class="scPendingPill">Pending</span>' : '';
  const itemsHtml = TOGGLES.map(([key, title, desc], idx) => `
    <label class="glass scRow ${idx === 0 ? 'master' : ''} ${!c.enabled && idx > 0 ? 'dim' : ''} ${pendingKeys.has(key) ? 'scPending' : ''}">
      <div>
        <div class="scTitle">${title} ${pPill(key)}</div>
        <div class="scDesc">${desc}</div>
      </div>
      <input type="checkbox" class="scToggle" data-key="${key}" ${c[key] ? 'checked' : ''}>
    </label>`).join('');

  const badgeText = syncState === 'pending'
    ? '🟡 Pending · 콤마4 반영 대기 중...'
    : syncState === 'synced'
      ? '🟢 콤마4 반영 완료'
      : '전국 DB 34,523건 연동 · 콤마4 실시간 동기화';
  const noticeCls = syncState === 'pending' ? 'scNotice pending' : 'scNotice ok';

  return `
    <style>
      .scRow.scPending,.scOffsetBox.scPending{border-color:rgba(245,158,11,.65)!important;background:rgba(245,158,11,.10)!important;transition:.2s}
      .scPendingPill{display:inline-block;margin-left:6px;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:700;background:rgba(245,158,11,.22);color:#f59e0b;vertical-align:middle}
      .scNotice.pending{background:rgba(245,158,11,.14);border-color:rgba(245,158,11,.45);color:#fbbf24}
      .scSelect{min-width:170px;padding:8px 12px;border-radius:10px;border:1px solid rgba(255,255,255,.18);background:rgba(15,23,42,.55);color:inherit;font-size:14px;font-weight:600;cursor:pointer;outline:none}
      .scSelect option{background:#0f172a;color:#f8fafc}
    </style>
    <div class="stack">
      <div class="glass panel scCard">
        <div class="conHead">
          <div class="conHeadL">
            <h3>단속 카메라 감속 설정</h3>
            <span class="conBadge">${badgeText}</span>
          </div>
        </div>
        ${statusMsg ? `<div class="${noticeCls}">${statusMsg}</div>` : ''}
        <div class="scOffsetBox glass ${pendingKeys.has('offset_kph') ? 'scPending' : ''}">
          <div>
            <div class="scTitle">목표 속도 오프셋 (Offset) ${pPill('offset_kph')}</div>
            <div class="scDesc">카메라 제한속도에 가감할 크루즈 목표 속도 (예: 60 km/h +5 → 65 km/h)</div>
          </div>
          <div class="scOffsetCtrl">
            <div class="scPresets">
              ${[-5, 0, 5, 10].map(v => `<button type="button" class="scPreset ${off === v ? 'active' : ''}" data-target="scOffset" data-off="${v}">${v > 0 ? '+' + v : v}</button>`).join('')}
            </div>
            <div class="scNumWrap">
              <input type="number" id="scOffset" min="-20" max="30" step="1" value="${off}">
              <small>km/h</small>
            </div>
          </div>
        </div>
        <div class="scOffsetBox glass ${pendingKeys.has('overspeed_mode') ? 'scPending' : ''}">
          <div>
            <div class="scTitle">Overspeed 과속 경보 ${pPill('overspeed_mode')}</div>
            <div class="scDesc">제한속도 초과 시 경보음을 울릴 주행 상태를 선택합니다</div>
          </div>
          <div class="scOffsetCtrl">
            <select id="scOverspeedMode" class="scSelect">
              <option value="op_only" ${osMode === 'op_only' ? 'selected' : ''}>OP 주행 중</option>
              <option value="manual_only" ${osMode === 'manual_only' ? 'selected' : ''}>수동 주행 중</option>
              <option value="all" ${osMode === 'all' ? 'selected' : ''}>모두 (OP + 수동)</option>
              <option value="off" ${osMode === 'off' ? 'selected' : ''}>꺼짐</option>
            </select>
          </div>
        </div>
        <div class="scOffsetBox glass ${pendingKeys.has('overspeed_margin_kph') ? 'scPending' : ''}">
          <div>
            <div class="scTitle">Overspeed 경보 기준 (+km/h) ${pPill('overspeed_margin_kph')}</div>
            <div class="scDesc">제한속도 + 이 값을 초과할 때 과속 경보음을 울립니다</div>
          </div>
          <div class="scOffsetCtrl">
            <div class="scPresets">
              ${[0, 3, 5, 10].map(v => `<button type="button" class="scPreset ${margin === v ? 'active' : ''}" data-target="scMargin" data-off="${v}">+${v}</button>`).join('')}
            </div>
            <div class="scNumWrap">
              <input type="number" id="scMargin" min="0" max="40" step="1" value="${margin}">
              <small>km/h</small>
            </div>
          </div>
        </div>
        <div class="scGrid">${itemsHtml}</div>
        <div class="scTip">
          ${iconFn('info')}
          <span>단속카메라 감속은 <b>Speed Limit Mode</b>와 무관하게 작동하며, 순정 SLA의 '-' 확인 경고와 겹치지 않으려면 <b>Information</b> 또는 <b>Off</b>를 권장합니다. (저장 후 콤마4에 최대 30초 내 자동 반영)</span>
        </div>
      </div>
    </div>`;
}

export function renderSpeedcamPopover(cfg, statusMsg = '', syncState = 'idle', pendingKeys = new Set()) {
  const c = cfg || DEFAULTS;
  const off = Number(c.offset_kph ?? 0);
  const margin = Number(c.overspeed_margin_kph ?? 5);
  const osMode = getOverspeedMode(c);
  const pTag = (k) => pendingKeys.has(k) ? '<span class="scpTag">대기</span>' : '';
  const dim = c.enabled ? '' : 'dim';
  const syncHtml = syncState === 'pending'
    ? '<span class="scpSync pending">🟡 반영 중...</span>'
    : '<span class="scpSync">🟢 동기화됨</span>';

  return `
    <style>
      header{overflow:visible!important;z-index:40}
      details.o-settings{position:relative;display:inline-flex;align-items:center}
      details.o-settings>summary{list-style:none;width:36px;height:36px;border-radius:999px;border:1px solid var(--line,rgba(255,255,255,.16));background:var(--glass,rgba(255,255,255,.07));color:inherit;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:.18s}
      details.o-settings>summary::-webkit-details-marker{display:none}
      details.o-settings[open]>summary{border-color:#10b981;background:rgba(16,185,129,.16);color:#10b981}
      details.o-settings>summary svg{width:17px;height:17px;transition:transform .25s ease}
      details.o-settings[open]>summary svg{transform:rotate(45deg)}
      .o-settings-pop{position:absolute;right:0;top:44px;z-index:120;width:316px;max-width:calc(100vw - 24px);max-height:min(78vh,620px);overflow-y:auto;padding:14px;border-radius:18px;background:var(--surface,#131c31);color:var(--ink,#f1f5f9);border:1px solid var(--line,rgba(255,255,255,.16));box-shadow:0 24px 48px rgba(0,0,0,.38);display:flex;flex-direction:column;gap:9px;text-align:left}
      .o-settings-pop::before{content:'';position:absolute;top:-6px;right:12px;width:11px;height:11px;background:var(--surface,#131c31);border-left:1px solid var(--line,rgba(255,255,255,.16));border-top:1px solid var(--line,rgba(255,255,255,.16));transform:rotate(45deg)}
      .scpHead{display:flex;align-items:center;justify-content:space-between;gap:8px}
      .scpHead b{font-size:11.5px;letter-spacing:.06em;color:var(--muted,#94a3b8)}
      .scpSync{font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:999px;background:rgba(16,185,129,.16);color:#10b981}
      .scpSync.pending{background:rgba(245,158,11,.16);color:#f59e0b}
      .scpRow{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 10px;border-radius:11px;background:rgba(148,163,184,.10);border:1px solid transparent;font-size:12.5px;font-weight:600;cursor:pointer;transition:.18s}
      .scpRow.master{background:linear-gradient(135deg,rgba(16,185,129,.18),rgba(56,189,248,.09));border-color:rgba(16,185,129,.35);padding:9px 11px;font-size:13px;font-weight:700}
      .scpRow.scPending,.scpCol.scPending,.scpChip.scPending{border-color:rgba(245,158,11,.7)!important;background:rgba(245,158,11,.14)!important}
      .scpRow.dim,.scpCol.dim,.scpGrid.dim{opacity:.45}
      .scpRow small{display:block;font-size:10.5px;font-weight:500;color:var(--muted,#94a3b8);margin-top:1px}
      .scpTag{display:inline-block;margin-left:4px;padding:1px 5px;border-radius:999px;font-size:9.5px;font-weight:800;background:rgba(245,158,11,.22);color:#f59e0b}
      .scpSw{appearance:none;-webkit-appearance:none;width:36px;height:20px;border-radius:999px;background:rgba(148,163,184,.36);position:relative;cursor:pointer;flex-shrink:0;transition:background .18s;margin:0}
      .scpSw::after{content:'';position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.3);transition:transform .18s}
      .scpSw:checked{background:#10b981}
      .scpSw:checked::after{transform:translateX(16px)}
      .scpCol{display:flex;flex-direction:column;gap:6px;padding:8px 10px;border-radius:11px;background:rgba(148,163,184,.10);border:1px solid transparent}
      .scpTop{display:flex;align-items:center;justify-content:space-between;font-size:12.5px;font-weight:600}
      .scpTop small{font-size:11px;color:var(--muted,#94a3b8);font-weight:500}
      .scpBar{display:flex;align-items:center;gap:4px}
      .scpBar .scPreset{flex:1;padding:4px 0;border-radius:7px;border:1px solid var(--line,rgba(255,255,255,.16));background:transparent;color:inherit;font-size:11px;font-weight:700;cursor:pointer}
      .scpBar .scPreset.active{background:rgba(16,185,129,.18);border-color:#10b981;color:#10b981}
      .scpNum{width:50px;padding:4px 5px;border-radius:7px;border:1px solid var(--line,rgba(255,255,255,.16));background:transparent;color:inherit;font-size:12px;font-weight:700;text-align:center}
      .scpSel{padding:5px 8px;border-radius:8px;border:1px solid var(--line,rgba(255,255,255,.16));background:var(--surface,#131c31);color:inherit;font-size:12px;font-weight:600;cursor:pointer}
      .scpLbl{font-size:10.5px;font-weight:700;color:var(--muted,#94a3b8);margin-top:1px}
      .scpGrid{display:grid;grid-template-columns:repeat(2,1fr);gap:6px}
      .scpChip{display:flex;align-items:center;justify-content:space-between;gap:5px;padding:6px 8px;border-radius:10px;background:rgba(148,163,184,.10);border:1px solid transparent;font-size:11.5px;font-weight:600;cursor:pointer}
      .scpFoot{display:flex;justify-content:space-between;align-items:center;padding-top:6px;border-top:1px solid var(--line,rgba(255,255,255,.1));font-size:10.5px;color:var(--muted,#94a3b8)}
    </style>
    <div class="scpHead">
      <b>단속 카메라 설정</b>
      ${syncHtml}
    </div>
    <label class="scpRow master ${pendingKeys.has('enabled') ? 'scPending' : ''}">
      <span>단속 감속 전체 ${pTag('enabled')}<small>전방 과속·구간단속 자동 제어</small></span>
      <input type="checkbox" class="scToggle scpSw" data-key="enabled" ${c.enabled ? 'checked' : ''}>
    </label>
    <div class="scpCol ${dim} ${pendingKeys.has('offset_kph') ? 'scPending' : ''}">
      <div class="scpTop"><span>목표 오프셋 ${pTag('offset_kph')}</span><small>제한속도 ${off >= 0 ? '+' : ''}${off} km/h</small></div>
      <div class="scpBar">
        ${[-5, 0, 5, 10].map(v => `<button type="button" class="scPreset ${off === v ? 'active' : ''}" data-target="scOffset" data-off="${v}">${v > 0 ? '+' + v : v}</button>`).join('')}
        <input type="number" id="scOffset" class="scpNum" min="-20" max="30" step="1" value="${off}">
      </div>
    </div>
    <div class="scpRow ${dim} ${pendingKeys.has('overspeed_mode') ? 'scPending' : ''}">
      <span>과속 경보 ${pTag('overspeed_mode')}</span>
      <select id="scOverspeedMode" class="scpSel">
        <option value="op_only" ${osMode === 'op_only' ? 'selected' : ''}>OP 주행</option>
        <option value="manual_only" ${osMode === 'manual_only' ? 'selected' : ''}>수동 주행</option>
        <option value="all" ${osMode === 'all' ? 'selected' : ''}>모두</option>
        <option value="off" ${osMode === 'off' ? 'selected' : ''}>꺼짐</option>
      </select>
    </div>
    <div class="scpCol ${dim} ${pendingKeys.has('overspeed_margin_kph') ? 'scPending' : ''}">
      <div class="scpTop"><span>경보 여유 ${pTag('overspeed_margin_kph')}</span><small>+${margin} km/h 초과 시</small></div>
      <div class="scpBar">
        ${[0, 3, 5, 10].map(v => `<button type="button" class="scPreset ${margin === v ? 'active' : ''}" data-target="scMargin" data-off="${v}">+${v}</button>`).join('')}
        <input type="number" id="scMargin" class="scpNum" min="0" max="40" step="1" value="${margin}">
      </div>
    </div>
    <div class="scpLbl">감지 대상</div>
    <div class="scpGrid ${dim}">
      ${[
        ['fixed_speed', '고정식'],
        ['signal_speed', '신호·과속'],
        ['section_speed', '구간단속'],
        ['school_zone', '어린이보호'],
        ['other_cam', '기타 단속'],
      ].map(([k, lbl]) => `
        <label class="scpChip ${pendingKeys.has(k) ? 'scPending' : ''}">
          <span>${lbl} ${pTag(k)}</span>
          <input type="checkbox" class="scToggle scpSw" data-key="${k}" ${c[k] ? 'checked' : ''}>
        </label>
      `).join('')}
    </div>
    <div class="scpLbl">제어 · 표시</div>
    <label class="scpRow ${dim} ${pendingKeys.has('confirm_before_decel') ? 'scPending' : ''}">
      <span>감속 전 '-' 확인 ${pTag('confirm_before_decel')}</span>
      <input type="checkbox" class="scToggle scpSw" data-key="confirm_before_decel" ${c.confirm_before_decel ? 'checked' : ''}>
    </label>
    <label class="scpRow ${dim} ${pendingKeys.has('show_hud_target') ? 'scPending' : ''}">
      <span>HUD 목표속도 표시 ${pTag('show_hud_target')}</span>
      <input type="checkbox" class="scToggle scpSw" data-key="show_hud_target" ${c.show_hud_target !== false ? 'checked' : ''}>
    </label>
    <div class="scpFoot">
      <span>공공DB 2026-11-23 · v3</span>
      <span>34,523건</span>
    </div>`;
}
