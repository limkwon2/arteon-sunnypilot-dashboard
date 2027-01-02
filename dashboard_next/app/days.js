// 날짜 고르기: 일주일 띠와 달력
import {$,$$,icon,S,WEEK,addDay,today,dayLabel,km,sheet} from './core.js'
const mark=()=>{const m=new Map();for(const t of S.trips){if(S.dev&&t.distance_m<100)continue;const x=m.get(t.day)||{n:0,m:0};x.n++;x.m+=t.distance_m;m.set(t.day,x)}return m}
export function dayBar(host,pick){
  const M=mark(),now=today();let end
  const sat=d=>{const g=new Date(d+'T00:00Z').getUTCDay();return addDay(d,6-g)}
  end=sat(S.day)
  const draw=()=>{const days=Array.from({length:7},(_,i)=>addDay(end,i-6))
    host.innerHTML=`<div class="dayBar"><button class="round" data-w="-7" aria-label="이전 주">${icon('chevron-left')}</button><div class="days">${days.map(d=>{const x=M.get(d),g=new Date(d+'T00:00Z').getUTCDay();return `<button data-d="${d}" class="${d===S.day?'on':''}" ${x?'':'disabled'} aria-label="${dayLabel(d)}${x?`, ${x.n}회 주행`:', 주행 없음'}"><small>${d===now?'오늘':WEEK[g]}</small><b>${+d.slice(8)}</b><small>${x?x.n+'회':'·'}</small></button>`}).join('')}</div><button class="round" data-w="7" aria-label="다음 주" ${end>=now?'disabled':''}>${icon('chevron-right')}</button><button class="round" data-cal aria-label="달력">${icon('calendar')}</button></div>`}
  draw()
  host.onclick=e=>{const b=e.target.closest('button');if(!b)return
    if(b.dataset.w){end=addDay(end,+b.dataset.w);draw()}
    else if(b.dataset.d){S.day=b.dataset.d;S.trip=null;draw();pick()}
    else if('cal' in b.dataset)calendar(d=>{S.day=d;S.trip=null;end=sat(d);draw();pick()})}
}
export function calendar(pick){
  const M=mark();let mo=S.day.slice(0,7)
  const first=[...M.keys()].sort()[0]?.slice(0,7)||mo,lastM=today().slice(0,7)
  const s=sheet('날짜 선택','<div class="cal"></div>')
  const draw=()=>{const [y,m]=mo.split('-').map(Number),lead=new Date(Date.UTC(y,m-1,1)).getUTCDay(),n=new Date(Date.UTC(y,m,0)).getUTCDate()
    const sum=[...M].filter(([d])=>d.startsWith(mo)).reduce((a,[,x])=>({n:a.n+x.n,m:a.m+x.m}),{n:0,m:0})
    $('.cal',s.body).innerHTML=`<div class="calHead"><button class="round" data-m="-1" ${mo<=first?'disabled':''} aria-label="이전 달">${icon('chevron-left')}</button><b>${y}년 ${m}월</b><button class="round" data-m="1" ${mo>=lastM?'disabled':''} aria-label="다음 달">${icon('chevron-right')}</button></div>
    <div class="calGrid">${[...WEEK].map(w=>`<small>${w}</small>`).join('')}${'<i></i>'.repeat(lead)}${Array.from({length:n},(_,i)=>{const d=`${mo}-${String(i+1).padStart(2,'0')}`,x=M.get(d);return `<button data-d="${d}" class="${d===S.day?'on':''}" ${x?'':'disabled'}><b>${i+1}</b><small>${x?Math.round(x.m/1000)+'km':''}</small></button>`}).join('')}</div><p class="calSum">${sum.n}회 · ${km(sum.m)} km</p>`}
  draw();s.body.onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.m){const d=new Date(mo+'-01T00:00Z');d.setUTCMonth(d.getUTCMonth()+ +b.dataset.m);mo=d.toISOString().slice(0,7);draw()}else if(b.dataset.d){s.close();pick(b.dataset.d)}}
}
