const API_URL = '/api/sunnypilot_arteon/consumables';
const LS_KEY = 'sp_consumables_cfg_v1';

const FALLBACK_DATA = {
  current_odo_km: 106363,
  items: [
    { id: 'engine_oil', name: '엔진오일 교환', enabled: true, interval_km: 10000, interval_months: 12, last_date: '2026-11-27', last_odo_km: 103043, journal_odo_km: 103043, baseline_odo_km: null, last_location: '지오하우스 광주전시장', used_km: 3320, elapsed_months: 0 },
    { id: 'fuel_filter', name: '연료필터', enabled: true, interval_km: 30000, interval_months: 24, last_date: '2026-11-07', last_odo_km: 101600, journal_odo_km: 101600, baseline_odo_km: null, last_location: '아빠 사무실', used_km: 4763, elapsed_months: 1 },
    { id: 'dsg_oil', name: 'DSG 미션오일', enabled: true, interval_km: 60000, interval_months: 48, last_date: '2025-09-23', last_odo_km: null, journal_odo_km: null, baseline_odo_km: null, last_location: '곰스오일 광주', used_km: null, elapsed_months: 15 },
    { id: 'cabin_filter', name: '에어컨 필터 (항균)', enabled: true, interval_km: 15000, interval_months: 12, last_date: '2026-04-04', last_odo_km: null, journal_odo_km: null, baseline_odo_km: null, last_location: '자가정비', used_km: null, elapsed_months: 8 },
    { id: 'tires', name: '타이어', enabled: true, interval_km: 50000, interval_months: 36, last_date: '2025-12-04', last_odo_km: null, journal_odo_km: null, baseline_odo_km: null, last_location: '', used_km: null, elapsed_months: 12 },
    { id: 'wiper', name: '와이퍼 블레이드', enabled: true, interval_km: 20000, interval_months: 12, last_date: '2025-12-26', last_odo_km: 75492, journal_odo_km: 75492, baseline_odo_km: null, last_location: '', used_km: 30871, elapsed_months: 12 },
    { id: 'brake_pad_front', name: '브레이크 패드 (앞)', enabled: true, interval_km: 40000, interval_months: 36, last_date: '2025-09-24', last_odo_km: null, journal_odo_km: null, baseline_odo_km: null, last_location: '', used_km: null, elapsed_months: 15 },
    { id: 'brake_fluid', name: '브레이크 오일', enabled: true, interval_km: 40000, interval_months: 24, last_date: '2025-09-23', last_odo_km: null, journal_odo_km: null, baseline_odo_km: null, last_location: '곰스오일 광주', used_km: null, elapsed_months: 15 },
    { id: 'drive_belt', name: '구동벨트 · 워터펌프', enabled: true, interval_km: 80000, interval_months: 60, last_date: '2026-03-23', last_odo_km: null, journal_odo_km: null, baseline_odo_km: null, last_location: '세이프모터스 시흥안산점', used_km: null, elapsed_months: 9 },
    { id: 'adblue', name: '요소수', enabled: false, interval_km: 12000, interval_months: 12, last_date: '2025-11-16', last_odo_km: 70725, journal_odo_km: 70725, baseline_odo_km: null, last_location: '', used_km: 35638, elapsed_months: 13 },
  ],
};

let cachedData = null;

function applyLocalCfg(baseData) {
  let local = null;
  try { local = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch {}
  if (!local || typeof local !== 'object' || !local.items) return structuredClone(baseData);
  const out = structuredClone(baseData);
  const odo = out.current_odo_km;
  for (const it of out.items) {
    const u = local.items[it.id];
    if (!u) continue;
    if (typeof u.enabled === 'boolean') it.enabled = u.enabled;
    if (u.interval_km != null) it.interval_km = Number(u.interval_km) || 0;
    if (u.interval_months != null) it.interval_months = Number(u.interval_months) || 0;
    if ('baseline_odo_km' in u) {
      it.baseline_odo_km = u.baseline_odo_km != null && u.baseline_odo_km !== '' ? Number(u.baseline_odo_km) : null;
      it.last_odo_km = it.baseline_odo_km != null ? it.baseline_odo_km : it.journal_odo_km;
      it.used_km = (it.last_odo_km != null && odo != null) ? Math.max(0, Math.round(odo - it.last_odo_km)) : null;
    }
  }
  return out;
}

export async function fetchConsumables(force = false) {
  if (cachedData && !force) return cachedData;
  try {
    const res = await fetch(API_URL, { credentials: 'same-origin', cache: 'no-cache' });
    if (res.ok) {
      const json = await res.json();
      if (json && Array.isArray(json.items)) {
        cachedData = json;
        return cachedData;
      }
    }
  } catch {}
  cachedData = applyLocalCfg(FALLBACK_DATA);
  return cachedData;
}

export async function saveConsumablesConfig(itemsMap) {
  try { localStorage.setItem(LS_KEY, JSON.stringify({ items: itemsMap })); } catch {}
  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: itemsMap }),
    });
    if (res.ok) {
      const json = await res.json();
      if (json && Array.isArray(json.items)) {
        cachedData = json;
        return { ok: true, data: cachedData, remote: true };
      }
    }
  } catch {}
  cachedData = applyLocalCfg(cachedData || FALLBACK_DATA);
  return { ok: true, data: cachedData, remote: false };
}

const fmt = n => Math.round(Number(n)).toLocaleString('ko-KR');

function evalItem(it) {
  const hasKm = it.used_km != null && it.interval_km > 0;
  const hasMo = it.elapsed_months != null && it.interval_months > 0;

  let pct = 0;
  let metricText = '기록 대기';
  let statusText = '교체 이력 없음';
  let tone = 'muted';

  if (hasKm) {
    pct = (it.used_km / it.interval_km) * 100;
    metricText = `${fmt(it.used_km)} / ${fmt(it.interval_km)} km`;
    const rem = it.interval_km - it.used_km;
    if (rem <= 0) {
      tone = 'danger';
      statusText = `교체 권장 (+${fmt(Math.abs(rem))} km 초과)`;
    } else if (pct >= 75) {
      tone = 'warn';
      statusText = `점검 권장 · ${fmt(rem)} km 남음`;
    } else {
      tone = 'ok';
      statusText = `양호 · ${fmt(rem)} km 남음`;
    }
  } else if (hasMo) {
    pct = (it.elapsed_months / it.interval_months) * 100;
    metricText = `${it.elapsed_months}개월 / ${it.interval_months}개월`;
    const rem = it.interval_months - it.elapsed_months;
    if (rem <= 0) {
      tone = 'danger';
      statusText = `교체 권장 (+${Math.abs(rem)}개월 초과)`;
    } else if (pct >= 75) {
      tone = 'warn';
      statusText = `${rem}개월 남음 · 점검 권장`;
    } else {
      tone = 'ok';
      statusText = `양호 · 약 ${rem}개월 남음`;
    }
  }

  const datePart = it.last_date ? it.last_date.replaceAll('-', '.') : '이력 없음';
  const odoPart = it.last_odo_km != null
    ? `${fmt(it.last_odo_km)} km 기준`
    : (it.last_date ? 'ODO 미입력 (기간 기준)' : '차계부 기록 없음');

  return {
    pct: Math.min(100, Math.max(0, Math.round(pct))),
    metricText,
    statusText,
    tone,
    subText: `${datePart} · ${odoPart}`,
  };
}

export function renderConsumablesCard(data, iconFn) {
  const list = (data?.items || []).filter(it => it.enabled !== false);
  const odoText = data?.current_odo_km != null ? `현재 ${fmt(data.current_odo_km)} km` : '차계부 연동';
  const cards = list.map(it => {
    const ev = evalItem(it);
    return `
      <div class="conItem">
        <div class="conItemTop">
          <div>
            <div class="conName">${it.name}</div>
            <div class="conSub">${ev.subText}</div>
          </div>
          <div class="conMetric ${ev.tone}">${ev.metricText}</div>
        </div>
        <div class="conBarTrack"><i class="conBarFill ${ev.tone}" style="width:${ev.pct}%"></i></div>
        <div class="conFoot">
          <span class="conPill ${ev.tone}">${ev.statusText}</span>
          ${it.last_location ? `<small class="conLoc">${it.last_location}</small>` : ''}
        </div>
      </div>`;
  }).join('');

  return `
    <div class="glass panel conCard">
      <div class="conHead">
        <div class="conHeadL">
          <h3>소모품 교체 주기 트래커</h3>
          <span class="conBadge">${odoText} · ${list.length}개 항목</span>
        </div>
        <button type="button" class="conGearBtn" id="conOpenSettings" aria-label="소모품 교환주기 설정" title="교환주기 설정">
          ${iconFn('settings')}<span>주기 설정</span>
        </button>
      </div>
      <div class="conGrid">${cards || '<small>표시할 소모품 항목이 없습니다. 주기 설정에서 항목을 켜주세요.</small>'}</div>
    </div>`;
}

export function renderConsumablesSettings(data, iconFn) {
  const items = data?.items || [];
  const rowsHtml = items.map(it => {
    const odoHint = it.journal_odo_km != null
      ? `차계부 기준 ODO: ${fmt(it.journal_odo_km)} km`
      : '차계부 ODO 누락 (직접 입력 시 km 추적 가능)';
    const odoVal = it.baseline_odo_km != null ? it.baseline_odo_km : (it.journal_odo_km ?? '');
    return `
      <div class="glass conSetRow" data-cid="${it.id}">
        <div class="conSetHead">
          <div>
            <div class="conName">${it.name}</div>
            <div class="conSub">${it.last_date ? `최근 교체: ${it.last_date.replaceAll('-', '.')}${it.last_location ? ' · ' + it.last_location : ''}` : '최근 교체 기록 없음'} · ${odoHint}</div>
          </div>
          <label class="conSwitch">
            <input type="checkbox" class="conEn" ${it.enabled !== false ? 'checked' : ''}>
            <span>표시</span>
          </label>
        </div>
        <div class="conSetInputs">
          <label>
            <small>교환 주기 (km)</small>
            <input type="number" class="conKm" min="0" max="500000" step="1000" value="${it.interval_km ?? 0}">
          </label>
          <label>
            <small>교환 주기 (개월)</small>
            <input type="number" class="conMo" min="0" max="240" step="1" value="${it.interval_months ?? 0}">
          </label>
          <label>
            <small>기준 ODO 보정 (km)</small>
            <input type="number" class="conOdo" min="0" max="1000000" step="1" placeholder="미입력" value="${odoVal}">
          </label>
        </div>
      </div>`;
  }).join('');

  return `
    <div class="stack">
      <div class="glass panel conSetPage">
        <div class="conHead">
          <div class="conHeadL">
            <button type="button" class="conBackBtn" id="conBack">${iconFn('arrow-left')}<span>진단으로</span></button>
            <div>
              <h3>소모품 교환주기 설정</h3>
              <div class="conSub">주행거리(km)와 기간(개월) 주기를 조정하고, ODO 누락 항목은 기준 주행거리를 보정할 수 있습니다. (0 입력 시 해당 기준 비활성)</div>
            </div>
          </div>
          <button type="button" class="primary conSaveBtn" id="conSave">${iconFn('check')}<span>저장</span></button>
        </div>
        <div class="conSetList">${rowsHtml}</div>
      </div>
    </div>`;
}
