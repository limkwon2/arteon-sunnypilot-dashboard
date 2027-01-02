// 인사이트: 하루와 전체 기간의 주행 보조·연비·기어·회전수
import {$,$$,icon,api,S,km,num,unit,hm,dur,dayLabel,seg,bindSeg,roll,count,donut,wait,empty} from './core.js'
import {dayBar} from './days.js'
const GC=['var(--accent)','var(--sky)','var(--good)','var(--amber)','var(--violet)','var(--red)','var(--gray)','var(--gray)','var(--gray)']
const bars=(a,C)=>`<div class="hbars">${a.map(([k,p],i)=>`<div><span>${k}</span><div class="bar"><i style="width:${p}%;background:${C[i]||'var(--gray)'}"></i></div><b>${num(p,p%1?1:0)}%</b></div>`).join('')}</div>`
const big=(l,v,u)=>`<div><label>${l}</label><strong>${unit(v,u)}</strong></div>`
let mode='day',metric='km'
export default async function insight({el,go,alive}){
  el.innerHTML=`<div class="bar2"><div id="days"></div>${seg('mode',[['day','하루'],['all','전체']],mode)}</div><div id="body">${wait(4)}</div>`
  const body=$('#body',el);let run=0,ses=null
  async function day(){
    const my=++run;body.innerHTML=wait(4)
    const list=S.trips.filter(t=>t.day===S.day).sort((a,b)=>a.started_at<b.started_at?-1:1),q=await api.insights(S.day).catch(()=>({sessions:[]}));if(!alive()||my!==run)return
    if(!list.length){body.innerHTML=empty('chart-no-axes-combined','주행 기록이 없어요');return}
    if(!list.some(t=>t.id===ses))ses=null
    const draw=()=>{
      const one=ses&&list.find(t=>t.id===ses),T=one?[one]:list,s=one?q.sessions.find(x=>x.id===ses)||{}:q,A=T.map(t=>q.sessions.find(x=>x.id===t.id)).filter(Boolean)
      const sum=k=>A.reduce((a,x)=>a+(x[k]||0),0),D=T.reduce((a,t)=>a+t.distance_m,0),H=T.reduce((a,t)=>a+t.duration_s,0),as=sum('assist_m'),to=sum('total_m'),known=to>0,r=known?as/to:null
      const max=Math.max(...list.map(t=>metric==='km'?t.distance_m:t.duration_s))
      body.innerHTML=`<div class="insGrid"><div class="heroCard"><h2>${one?`${hm(one.started_at)} 주행은`:`${dayLabel(S.day,false)}에는`}<br><em>${roll(D/1000,1)}km</em>를 달리고,<br>${known?`<em>${roll(Math.round(r*100))}%</em>를 주행 보조로 달렸어요.`:`<em>${dur(H)}</em> 동안 운전했어요.`}</h2>
        <div class="heroNums">${big('연비',num(s.km_per_l,1),'km/L')}${big('사용한 연료',num(s.fuel_liters,1),'L')}${big('평균 속도',num(H?D/H*3.6:0),'km/h')}</div></div>
      <div class="card byTrip"><header><h3>주행별</h3>${seg('metric',[['km','거리'],['min','시간']],metric)}</header><div class="cols" style="--c:${list.length}">${list.map(t=>{const x=metric==='km'?t.distance_m:t.duration_s;return `<button data-id="${t.id}" class="${!ses||ses===t.id?'on':''}" aria-pressed="${ses===t.id}"><b>${metric==='km'?km(x):Math.round(x/60)+'분'}</b><i style="height:${Math.max(2,x/max*100)}%"></i><small>${hm(t.started_at)}</small></button>`}).join('')}</div></div>
      <div class="card"><h3>주행 보조</h3>${known?`<div class="donutRow">${donut([{v:as,c:'var(--accent)'},{v:to-as,c:'var(--gray)'}],Math.round(r*100)+'%','보조 비율')}<ul class="legend"><li><i style="background:var(--accent)"></i>주행 보조<b>${km(as)} km</b></li><li><i style="background:var(--gray)"></i>직접 운전<b>${km(to-as)} km</b></li></ul></div><dl class="mini"><div><dt>조향 개입</dt><dd>${unit(num(sum('steer_overrides')),'회')}</dd></div><div><dt>가속 개입</dt><dd>${unit(num(sum('gas_overrides')),'회')}</dd></div><div><dt>해제</dt><dd>${unit(num(sum('disengagements')),'회')}</dd></div></dl>`:empty('scan-eye','아직 집계되지 않았어요')}</div>
      <div class="card"><h3>기어</h3>${s.gears?.length?bars(s.gears,GC):empty('cog','기록이 없어요')}</div>
      <div class="card"><h3>엔진 회전수</h3>${s.rpm_buckets?.length?`<div class="stack">${s.rpm_buckets.map(([,p],i)=>p?`<i style="flex:${p};background:${['var(--good)','var(--accent)','var(--amber)','var(--red)'][i]}"></i>`:'').join('')}</div><ul class="legend two">${s.rpm_buckets.map(([k,p],i)=>`<li><i style="background:${['var(--good)','var(--accent)','var(--amber)','var(--red)'][i]}"></i>${k.replace('~','0 – ')}<b>${p}%</b></li>`).join('')}</ul><dl class="mini"><div><dt>공회전</dt><dd>${unit(num(s.idle_pct,1),'%')}</dd></div><div><dt>연료 차단</dt><dd>${unit(num(s.fuel_cut_pct,1),'%')}</dd></div></dl>`:empty('gauge','기록이 없어요')}</div></div>`
      bindSeg(body,'metric',k=>{metric=k;draw()});$('.cols',body).onclick=e=>{const b=e.target.closest('[data-id]');if(b){ses=ses===b.dataset.id?null:b.dataset.id;draw()}};count(body)}
    draw()}
  async function all(){
    const my=++run;body.innerHTML=wait(4);const s=await api.summary();if(!alive()||my!==run)return
    const T=s.total.assist_m+s.total.manual_m,mx=Math.max(...s.days.map(d=>d.assist_m+d.manual_m)),L=s.longest_streak,mm=Math.max(...s.months.map(m=>m.assist_m+m.manual_m))
    body.innerHTML=`<div class="insGrid"><div class="heroCard"><h2>${dayLabel(s.since,false)}부터<br><em>${roll(T/1000)}km</em>를 달리고,<br><em>${roll(Math.round(s.total.ratio*100))}%</em>를 주행 보조로 달렸어요.</h2><div class="heroNums">${big('주행 보조',num(s.total.assist_m/1000),'km')}${big('직접 운전',num(s.total.manual_m/1000),'km')}${big('해제',num(s.disengagements),'회')}</div></div>
    <div class="card byTrip"><header><h3>날짜별</h3><ul class="legend row"><li><i style="background:var(--accent)"></i>보조</li><li><i style="background:var(--gray)"></i>직접</li></ul></header><div class="cols" style="--c:${s.days.length}">${s.days.map(d=>{const t=d.assist_m+d.manual_m;return `<button data-day="${d.date}" class="on"><b>${num(t/1000)}</b><i class="pile" style="height:${Math.max(2,t/mx*100)}%"><u style="flex:${d.manual_m}"></u><s style="flex:${d.assist_m}"></s></i><small>${+d.date.slice(5,7)}/${+d.date.slice(8)}</small></button>`}).join('')}</div></div>
    <div class="card record"><h3>최장 연속 보조 주행</h3>${L?`<strong class="huge2">${roll(L.distance_m/1000,1)}<small>km</small></strong><p>${dayLabel(L.start_at.slice(0,10))} ${L.start_at.slice(11,16)} – ${L.end_at.slice(11,16)}</p>`:empty('trophy','기록이 없어요')}</div>
    <div class="card"><h3>월별</h3><div class="hbars mon">${s.months.map(m=>{const t=m.assist_m+m.manual_m;return `<div><span>${+m.month.slice(5)}월</span><div class="bar"><i style="width:${m.assist_m/mm*100}%"></i><i class="rest" style="width:${m.manual_m/mm*100}%"></i></div><b>${Math.round(m.ratio*100)}%</b></div>`}).join('')}</div></div>
    <div class="card"><h3>운전자 개입</h3><dl class="mini tall"><div><dt>조향</dt><dd>${unit(num(s.steer_overrides),'회')}</dd></div><div><dt>가속</dt><dd>${unit(num(s.gas_overrides),'회')}</dd></div><div><dt>100km당</dt><dd>${unit(num((s.steer_overrides+s.gas_overrides)/(s.total.assist_m/1e5),1),'회')}</dd></div></dl></div></div>`
    $('.cols',body).onclick=e=>{const b=e.target.closest('[data-day]');if(!b)return;S.day=b.dataset.day;S.trip=null;mode='day';go('insight')};count(body)}
  const draw=()=>{$('#days',el).hidden=mode==='all';return mode==='day'?day():all().catch(()=>{body.innerHTML=empty('wifi-off','불러오지 못했어요')})}
  dayBar($('#days',el),()=>{ses=null;day()});bindSeg(el,'mode',k=>{mode=k;draw()});await draw()
}
