// 누적 오픈파일럿 사용 통계 패널 (인사이트 탭)
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nf = (v, d = 0) => Number(v || 0).toLocaleString('ko-KR', {minimumFractionDigits: d, maximumFractionDigits: d});
const km = (m, d = 1) => nf((m || 0) / 1000, d);
const pct = r => r == null ? '—' : nf(r * 100, 1);
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const dow = k => new Date(k + 'T12:00:00Z').getUTCDay();
const dayLabel = k => { const d = new Date(k + 'T12:00:00Z'); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(${WD[d.getUTCDay()]})`; };
const sinceDate = k => { const [, m, d] = k.split('-').map(Number); return `${m}월 ${d}일`; };
const clockKst = iso => iso ? new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false}).format(new Date(iso)) : '';
const kstYmd = (date = new Date()) => new Date(date.getTime() + 32400000).toISOString().slice(0, 10);
const lastDays = n => { const now = Date.now(); return Array.from({length: n}, (_, i) => kstYmd(new Date(now + (i - n + 1) * 86400000))); };
const weekKeys = () => { const now = Date.now(), today = kstYmd(new Date(now)), back = (dow(today) + 6) % 7; return Array.from({length: 7}, (_, i) => kstYmd(new Date(now + (i - back) * 86400000))); };
const axisStep = m => m > 800 ? 500 : m > 300 ? 200 : m > 120 ? 100 : m > 50 ? 50 : 20;

export const ASSIST_CSS = `
.assist{grid-column:1/-1;margin-top:4px;--as:#286ef2;--as-soft:rgba(40,110,242,.18);--as-track:rgba(255,255,255,.10);--as-dim:rgba(255,255,255,.22);--as-green:#04ae8b;--as-white:var(--ink,#f3f4f4)}
:root:not(.dark) .assist{--as:#2563eb;--as-soft:rgba(37,99,235,.14);--as-track:rgba(15,23,42,.09);--as-dim:#cbd5e1;--as-green:#059669;--as-white:#0f172a}
.assist-head{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:14px;flex-wrap:wrap}
.assist-head h3{margin:0;font-size:17px;font-weight:700;color:var(--as-white)}
.assist-head .sub{font-size:12px;color:var(--muted)}
.assist-body{display:grid;grid-template-columns:minmax(230px,320px) minmax(0,1fr);gap:22px 36px;align-items:start}
.as-left{display:flex;flex-direction:column;align-items:center;min-width:0}
.as-scope{display:inline-flex;padding:3px;border-radius:999px;background:var(--as-track);margin-bottom:12px;gap:2px}
.as-scope button{border:0;background:none;color:var(--muted);font:inherit;font-size:12px;font-weight:600;padding:5px 12px;border-radius:999px;cursor:pointer;transition:.2s}
.as-scope button.active{background:var(--as-white);color:var(--bg,#0b111e)}
:root:not(.dark) .as-scope button.active{background:#fff;color:#0f172a;box-shadow:0 1px 4px rgba(0,0,0,.1)}
.as-gauge{position:relative;width:100%;max-width:280px;aspect-ratio:200/172;container-type:inline-size}
.as-gauge svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.as-gauge .track,.as-gauge .fill{fill:none;stroke-linecap:round}
.as-gauge .track{stroke:var(--as-track);stroke-width:8}
.as-gauge .fill{stroke:var(--as);stroke-width:11;transition:stroke-dasharray .65s cubic-bezier(.22,.8,.3,1)}
.as-center{position:absolute;left:50%;top:53.5%;transform:translate(-50%,-50%);text-align:center;white-space:nowrap;pointer-events:none}
.as-center b{display:block;font-size:18cqw;font-weight:700;letter-spacing:-.03em;line-height:1;color:var(--as-white);font-variant-numeric:tabular-nums}
.as-center b small{font-size:.5em;font-weight:600;margin-left:.06em}
.as-center span{display:block;margin-top:2.5cqw;font-size:max(12px,4.5cqw);color:var(--muted)}
.as-ends{position:absolute;top:89%;font-size:10.5px;color:var(--muted);transform:translateX(-50%)}
.as-ends.l{left:22.5%}.as-ends.r{left:77.5%}
.as-rows{width:100%;margin-top:12px;display:flex;flex-direction:column;gap:8px;font-size:13px}
.as-row{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
.as-row span{color:var(--muted)}.as-row b{font-weight:600;color:var(--as-white);font-size:15px;font-variant-numeric:tabular-nums}
.as-row.on b{color:var(--as)}
.as-best{width:100%;margin-top:10px;padding-top:12px;border-top:1px solid var(--line)}
.as-best>div{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
.as-best small{color:var(--muted);font-size:12px}
.as-best b{font-size:22px;font-weight:700;color:var(--as-green);letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.as-best b i{font-style:normal;font-size:13px;margin-left:3px;font-weight:500}
.as-best p{margin:4px 0 0;font-size:11px;color:var(--muted);text-align:right}
.as-right{display:flex;flex-direction:column;gap:22px;min-width:0}
.as-h{margin:0 0 12px;font-size:14px;font-weight:600;color:var(--as-white);display:flex;justify-content:space-between;align-items:center;gap:8px}
.as-h em{font-style:normal;font-weight:500;font-size:11px;color:var(--muted);background:none;padding:0;border:0}
.as-week{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px;justify-items:center}
.as-chip{display:flex;flex-direction:column;align-items:center;gap:7px;background:none;border:0;padding:0;font:inherit;font-size:11px;color:var(--muted);cursor:pointer}
.as-chip i{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;font-style:normal;font-size:13px;line-height:1;color:#fff}
.as-chip i svg{display:block;width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}
.as-chip.on i{background:var(--as)}.as-chip.low i{background:var(--as-soft);color:var(--as)}
.as-chip.none i,.as-chip.future i{background:none}
.as-chip.none i::before,.as-chip.future i::before{content:"";width:4px;height:4px;border-radius:50%;background:var(--as-dim)}
.as-chip.future{cursor:default;opacity:.55}
.as-chip.sel{color:var(--as-white);font-weight:700}.as-chip.sel i{box-shadow:0 0 0 3px var(--as-soft)}
.as-chip.sel.none i{box-shadow:0 0 0 2px var(--as-dim)}
.as-tabs{display:inline-flex;padding:2px;border-radius:999px;background:var(--as-track);gap:2px}
.as-tabs button{border:0;background:none;color:var(--muted);font:inherit;font-size:11px;font-weight:600;padding:4px 10px;border-radius:999px;cursor:pointer}
.as-tabs button.active{background:var(--as-white);color:var(--bg,#0b111e)}
:root:not(.dark) .as-tabs button.active{background:#fff;color:#0f172a}
.as-plot{position:relative;height:164px;display:grid;grid-template-columns:1fr auto;gap:0 10px;align-items:stretch}
.as-grid{position:relative;grid-column:1;grid-row:1;border-bottom:1px solid var(--line)}
.as-grid i{position:absolute;left:0;right:0;border-top:1px dashed var(--line);pointer-events:none}
.as-bars{position:relative;z-index:1;display:flex;align-items:stretch;gap:clamp(3px,1.1vw,14px);height:100%;padding:0 2px}
.as-col{position:relative;flex:1 1 0;min-width:0;display:flex;align-items:flex-end;background:none;border:0;padding:0;cursor:pointer}
.as-col span{position:relative;display:block;width:100%;max-width:26px;margin:0 auto;border-radius:4px 4px 0 0;background:var(--as);transition:height .5s cubic-bezier(.22,.8,.3,1),filter .15s}
.as-col.dim span{background:var(--as-dim)}.as-col.zero span{min-height:3px}
.as-col.none span{height:0!important}
.as-col.none span::after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--as-dim);border-radius:2px}
.as-col:hover span,.as-col.tip span{filter:brightness(1.25)}
.as-col.tip span::before{content:attr(data-tip);position:absolute;bottom:calc(100% + 7px);left:50%;transform:translateX(-50%);white-space:pre;text-align:center;font-size:10.5px;line-height:1.35;padding:5px 8px;border-radius:7px;background:#0f172a;color:#f8fafc;border:1px solid rgba(255,255,255,.14);box-shadow:0 6px 16px rgba(0,0,0,.35);pointer-events:none;z-index:5}
.as-y{grid-column:2;grid-row:1;display:flex;flex-direction:column;justify-content:space-between;font-size:10px;color:var(--muted);text-align:right;padding:2px 0;font-variant-numeric:tabular-nums}
.as-xl{display:flex;gap:clamp(3px,1.1vw,14px);padding:6px 2px 0;font-size:10px;color:var(--muted);text-align:center;margin-right:42px}
.as-xl span{flex:1 1 0;min-width:0;white-space:nowrap}
.as-xl span.cur{color:var(--as-white);font-weight:700}
@media(max-width:760px){
 .assist-body{grid-template-columns:1fr;gap:20px}
 .as-plot{height:148px}
}
`;

const st = {data: null, scope: 'auto', chart: 'day', day: null, tip: null, shown: null, target: null, animSeq: 0};

export async function fetchAssistSummary() {
  try {
    const r = await fetch('/api/sunnypilot_arteon/live/assist_summary.json', {credentials: 'same-origin', cache: 'no-cache'});
    if (r.ok) st.data = await r.json();
  } catch {}
  return st.data;
}

export function getAssistData() { return st.data; }

export function renderAssistPanel(selDate) {
  const all = st.data;
  if (!all) return `<div class="panel glass assist"><div class="assist-head"><h3>오픈파일럿 사용 통계</h3><span class="sub">누적 데이터 집계 중…</span></div></div>`;
  const byDate = Object.fromEntries((all.days || []).map(d => [d.date, d]));
  const sel = st.day || selDate || all.days?.at(-1)?.date;
  const scope = st.scope === 'auto' ? 'all' : st.scope;
  const dRow = sel ? byDate[sel] : null;
  const v = scope === 'day'
    ? (dRow ? {ratio: dRow.ratio, assist: dRow.assist_m, manual: dRow.manual_m} : {ratio: null, assist: null, manual: null})
    : {ratio: all.total?.ratio, assist: all.total?.assist_m, manual: all.total?.manual_m};

  st.target = v.ratio;
  const startRatio = st.shown != null ? st.shown : 0;
  const r = 78, circ = 2 * Math.PI * r;
  const initialDash = `${(Math.max(0, Math.min(1, startRatio)) * 75).toFixed(2)} 100`;
  const targetDash = `${(Math.max(0, Math.min(1, v.ratio || 0)) * 75).toFixed(2)} 100`;

  const gauge = `<div class="as-gauge" role="img" aria-label="오픈파일럿 사용률 ${pct(v.ratio)}%">
    <svg viewBox="0 0 200 172">
      <circle class="track" cx="100" cy="100" r="${r}" pathLength="100" stroke-dasharray="75 100" transform="rotate(135 100 100)"/>
      <circle class="fill" id="asArc" cx="100" cy="100" r="${r}" pathLength="100" stroke-dasharray="${initialDash}" data-target="${targetDash}" transform="rotate(135 100 100)"/>
    </svg>
    <div class="as-center"><b id="asNum">${pct(v.ratio != null ? startRatio : null)}<small>${v.ratio != null ? '%' : ''}</small></b><span>오픈파일럿 주행</span></div>
    <span class="as-ends l">0</span><span class="as-ends r">100</span>
  </div>`;

  const scopeBar = `<div class="as-scope">
    <button type="button" class="${scope === 'all' ? 'active' : ''}" data-as-scope="all">누적</button>
    <button type="button" class="${scope === 'day' ? 'active' : ''}" data-as-scope="day">${esc(sel ? dayLabel(sel) : '날짜 선택')}</button>
  </div>`;

  const l = scope === 'all' ? all.longest_streak : dRow?.longest_streak;
  const ld = l ? kstYmd(new Date(l.start_at)) : null;
  const diseng = scope === 'all' ? all.disengagements : (dRow?.disengagements || 0);
  const bestHtml = `<div class="as-best">
    <div><small>${scope === 'all' ? '최장 연속 기록' : esc(dayLabel(sel) + ' 최장 연속 기록')}</small><b>${l ? km(l.distance_m) : '—'}<i>${l ? 'km' : ''}</i></b></div>
    <p>${l ? `${scope === 'all' ? esc(dayLabel(ld)) + ' ' : ''}${clockKst(l.start_at)} → ${clockKst(l.end_at)}` : (scope === 'day' && !dRow ? '이 날은 측정된 주행이 없습니다' : '100 m 이상 이어진 구간 없음')}${diseng ? ` · 해제 ${diseng}회` : ''}</p>
  </div>`;

  const today = kstYmd(), wk = weekKeys();
  const weekHtml = wk.map(k => {
    const d = byDate[k], fut = k > today, cls = fut ? 'future' : !d ? 'none' : d.active ? 'on' : 'low';
    const title = `${dayLabel(k)} · ${d ? pct(d.ratio) + '%' : '기록 없음'}`;
    return `<button type="button" class="as-chip ${cls}${k === sel ? ' sel' : ''}"${fut ? ' disabled' : ` data-as-day="${esc(k)}"`} title="${esc(title)}"><i>${d?.active ? '<svg viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></svg>' : d ? '·' : ''}</i>${WD[dow(k)]}</button>`;
  }).join('');

  const mode = st.chart, tip = st.tip;
  let cols = '', xl = '', ylab = '';
  if (mode === 'month') {
    const months = (all.months || []).slice(-6), mx = Math.max(1, ...months.map(m => m.assist_m || 0));
    const yTop = Math.ceil(mx / 1000 / axisStep(mx / 1000)) * axisStep(mx / 1000) || 20;
    cols = months.map((m, i) => {
      const mo = +m.month.slice(5);
      const h = ((m.assist_m || 0) / 1000 / yTop) * 100;
      return `<button type="button" class="as-col${i === months.length - 1 ? ' cur' : ''}${tip === m.month ? ' tip' : ''}" data-as-tip="${esc(m.month)}"><span data-tip="${mo}월\n${km(m.assist_m)} km · ${pct(m.ratio)}%" data-h="${h.toFixed(1)}%" style="height:0%"></span></button>`;
    }).join('');
    xl = months.map((m, i) => `<span${i === months.length - 1 ? ' class="cur"' : ''}>${+m.month.slice(5)}월</span>`).join('');
    ylab = [yTop, yTop * .75, yTop * .5, yTop * .25, 0].map(x => `<span>${nf(x)} km</span>`).join('');
  } else {
    const keys = lastDays(14);
    cols = keys.map((k, i) => {
      const d = byDate[k], rVal = d?.ratio ?? null, h = rVal != null ? (rVal * 100).toFixed(1) + '%' : '0%';
      const zero = d && rVal === 0 ? ' zero' : '', dim = k !== sel && !d?.active ? ' dim' : '';
      const tipTxt = d ? `${dayLabel(k)}\n${pct(rVal)}% · ${km(d.assist_m)} km` : `${dayLabel(k)}\n기록 없음`;
      return `<button type="button" class="as-col${!d ? ' none' : ''}${zero}${dim}${tip === k ? ' tip' : ''}" data-as-tip="${esc(k)}" data-as-day="${esc(k)}"><span data-tip="${esc(tipTxt)}" data-h="${h}" style="height:0%"></span></button>`;
    }).join('');
    xl = keys.map((k, i) => `<span${i === keys.length - 1 ? ' class="cur"' : ''}>${i % 2 === 0 || i === keys.length - 1 ? +k.slice(8) : ''}</span>`).join('');
    ylab = ['100%', '75%', '50%', '25%', '0%'].map(x => `<span>${x}</span>`).join('');
  }

  const sinceTxt = all.since ? `${sinceDate(all.since)}부터 측정 · ${nf(all.trips)}회 주행` : `${nf(all.trips)}회 주행`;
  const kmv = x => x == null ? '—' : `${km(x)} km`;

  return `<div class="panel glass assist" id="assistCard">
    <div class="assist-head"><h3>오픈파일럿 사용 통계</h3><span class="sub">${esc(sinceTxt)}</span></div>
    <div class="assist-body">
      <div class="as-left">
        ${scopeBar}${gauge}
        <div class="as-rows">
          <div class="as-row on"><span>오픈파일럿 주행</span><b>${kmv(v.assist)}</b></div>
          <div class="as-row"><span>전체 주행</span><b>${v.assist == null ? '—' : kmv((v.assist || 0) + (v.manual || 0))}</b></div>
        </div>
        ${bestHtml}
      </div>
      <div class="as-right">
        <div>
          <h4 class="as-h"><span>${all.current_streak_days || 0}일 연속 기록</span><em>최장 ${all.best_streak_days || 0}일 · 하루 1 km 이상</em></h4>
          <div class="as-week">${weekHtml}</div>
        </div>
        <div>
          <div class="as-h"><span>${mode === 'month' ? '월별 오픈파일럿 주행거리' : '일별 오픈파일럿 사용률'}</span>
            <div class="as-tabs">
              <button type="button" class="${mode === 'month' ? 'active' : ''}" data-as-chart="month">월별</button>
              <button type="button" class="${mode === 'day' ? 'active' : ''}" data-as-chart="day">일별</button>
            </div>
          </div>
          <div class="as-plot">
            <div class="as-grid"><i style="bottom:25%"></i><i style="bottom:50%"></i><i style="bottom:75%"></i><div class="as-bars">${cols}</div></div>
            <div class="as-y">${ylab}</div>
          </div>
          <div class="as-xl">${xl}</div>
        </div>
      </div>
    </div>
  </div>`;
}

export function mountAssistInteractions(root, selDate, onRerender) {
  const card = root.querySelector('#assistCard');
  if (!card) return;

  // Animate SVG arc + bar heights + count-up/down number
  requestAnimationFrame(() => {
    const arc = card.querySelector('#asArc');
    if (arc && arc.dataset.target) arc.setAttribute('stroke-dasharray', arc.dataset.target);
    card.querySelectorAll('.as-col span[data-h]').forEach(sp => { sp.style.height = sp.dataset.h; });
  });

  const numEl = card.querySelector('#asNum');
  if (numEl && st.target != null) {
    const from = st.shown != null ? st.shown : 0, to = st.target;
    st.shown = to;
    if (from !== to) {
      const seq = ++st.animSeq, t0 = performance.now(), D = 650;
      const step = now => {
        if (seq !== st.animSeq || !numEl.isConnected) return;
        const k = Math.min(1, (now - t0) / D), e = 1 - Math.pow(1 - k, 3);
        numEl.innerHTML = `${nf((from + (to - from) * e) * 100, 1)}<small>%</small>`;
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
  } else {
    st.shown = st.target;
  }

  card.addEventListener('click', e => {
    const sc = e.target.closest('[data-as-scope]');
    if (sc) { st.scope = sc.dataset.asScope; st.tip = null; onRerender(); return; }
    const ch = e.target.closest('[data-as-chart]');
    if (ch) { st.chart = ch.dataset.asChart; st.tip = null; onRerender(); return; }
    const col = e.target.closest('[data-as-tip]');
    if (col) {
      st.tip = st.tip === col.dataset.asTip ? null : col.dataset.asTip;
      if (col.dataset.asDay) { st.day = col.dataset.asDay; st.scope = 'day'; }
      onRerender();
      return;
    }
    const dayBtn = e.target.closest('[data-as-day]');
    if (dayBtn) { st.day = dayBtn.dataset.asDay; st.scope = 'day'; st.tip = null; onRerender(); }
  });
}
