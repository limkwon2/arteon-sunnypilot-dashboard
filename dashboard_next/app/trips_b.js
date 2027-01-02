// 여정 B안. ID.4 주행 탭의 구조(요약·지도·수치 / 최근 주행)를 내연기관에 맞춘 것. 주소는 조회하지 않는다.
import {$,$$,icon,api,S,WEEK,km,num,unit,hm,dur,minutes,today,addDay,dayLabel,makeMap,pts,css,dot,wait,empty,calm,sheet} from './core.js'
import {calendar} from './days.js'
import {parkingSheet} from './parking.js'
import {camMap} from './speedcam.js'
const KEEP='arteon-next-merge',GAP=1800e3
const ms=Date.parse,start=t=>ms(t.started_at),end=t=>ms(t.ended_at)
// 30분 안에 다시 출발한 주행은 한 번의 주행으로 묶는다. 거리와 시간은 실제로 달린 만큼만 더한다.
const group=(list,on)=>list.reduce((a,t)=>{const p=a.at(-1);if(on&&p&&start(t)-end(p)<=GAP){p.parts.push(t);p.ended_at=t.ended_at;p.distance_m+=t.distance_m;p.duration_s+=t.duration_s}else a.push({id:t.id,started_at:t.started_at,ended_at:t.ended_at,distance_m:t.distance_m,duration_s:t.duration_s,parts:[t]});return a},[])
const real=t=>t.distance_m>=100,SK='<i class="sk"></i>'
// 연료·연비·공회전은 콤마가 계산한 값을 더해서 쓴다. 하나라도 없으면 비워 둔다.
function burn(t,ins){
  const x=t.parts.map(p=>ins?.sessions?.find(s=>s.id===p.id)),f=x.filter(s=>s?.fuel_liters!=null),l=f.reduce((a,s)=>a+s.fuel_liters,0),d=f.reduce((a,s)=>a+(s.fuel_covered_km||0),0)
  const i=t.parts.map((p,n)=>[x[n]?.rpm_samples||0,x[n]?.idle_pct]).filter(a=>a[1]!=null),w=i.reduce((a,b)=>a+b[0],0)
  return {liters:f.length===x.length?l:null,kmpl:x.length===1?x[0]?.km_per_l??null:l>.05&&d?d/l:null,idle:w?i.reduce((a,b)=>a+b[0]*b[1],0)/w:null}
}
export default async function tripsB({el,go,alive,on}){
  let merge=localStorage.getItem(KEEP)!=='off',raw=[],list=[],ins=null,pend=false,run=0,open=false,box=null,lines=[]
  const all=S.trips.filter(real),first=all.reduce((a,t)=>t.day<a?t.day:a,today())
  // 오늘을 끝으로 하는 7일씩 끊는다.
  const weekOf=d=>Math.max(0,Math.floor((ms(today())-ms(d))/864e5/7));let week=weekOf(S.day)
  el.innerHTML=`<div class="jb"><div class="bar2"><h1>주행</h1><div class="acts"><button class="btn" id="lastPark">${icon('circle-parking')}마지막 주차</button><button class="btn" id="cams">${icon('map')}단속지도</button></div></div>
  <div class="jbGrid"><section class="card jbMap"><header><div><h2 id="tT"></h2><p id="tS"></p></div><nav id="links"></nav></header><div class="mapCard"><div id="map"></div><button class="round" id="grow" aria-label="지도 크게 보기">${icon('maximize')}</button></div><p class="jbKey"><i class="s"></i>출발<i class="e"></i>도착<i class="b"></i>다시 출발</p><dl class="jbNum" id="strip"></dl></section>
  <section class="card jbList"><header><h2>최근 주행</h2><div class="nav"><span id="range"></span><button class="round" data-w="1" aria-label="이전 7일">${icon('chevron-left')}</button><button class="round" data-w="-1" aria-label="다음 7일">${icon('chevron-right')}</button><button class="round" id="cal" aria-label="달력에서 고르기">${icon('calendar')}</button></div></header><div class="jbWk" id="wk"></div><div class="jbTl"><div class="jbTlHead"><span id="mNote"></span><button id="merge"></button></div><div class="jbRail" id="rail"></div><div class="hours"><span>0시</span><span>6시</span><span>12시</span><span>18시</span><span>24시</span></div></div><div class="jbRows" id="list"></div><button class="jbMore" id="more" hidden></button></section></div></div>`
  const host=$('#list',el),narrow=()=>innerWidth<861,pick=id=>{S.trip=S.trip===id?null:id;paint();mark();detail();clamp();if(S.trip&&narrow()){const c=$('.jbMap',el);if(c.getBoundingClientRect().top<60)c.scrollIntoView({block:'start',behavior:calm()?'auto':'smooth'})}}
  const cur=()=>list.find(t=>t.id===S.trip)

  /* 지도 */
  const fitTo=(m,b,p,anim)=>b&&(anim&&!calm()?m.flyToBounds(b,{padding:p,maxZoom:16.5,duration:.6}):m.fitBounds(b,{padding:p,maxZoom:16.5,animate:false}))
  const pad=()=>narrow()?[22,20]:[40,40]
  const map=makeMap($('#map',el),{fit:()=>fitTo(map,box,pad(),false),leaflet:{scrollWheelZoom:false}});map.setView([36.4,127.8],7);on(()=>map.remove())
  // 고른 주행은 진하게, 나머지는 흐리게. 점은 출발, 도착, 도착한 곳에서 다시 출발한 곳으로 나눈다.
  const trace=(m,tap)=>{const c=cur(),out=[],add=x=>{x.addTo(m);out.push(x);return x};let b=null
    const P=t=>t.parts.map(p=>p.p).filter(p=>p.length)
    for(const t of [...list.filter(t=>t!==c),...(c?[c]:[])]){const me=!c||t===c;for(const p of P(t)){const l=add(L.polyline(p,{weight:me?5:4,color:css(me?'--accent':'--sub'),opacity:me?.95:.35,lineJoin:'round'}));if(tap)l.on('click',()=>pick(t.id));if(me){const x=L.latLngBounds(p);b=b?b.extend(x):x}}}
    const show=(c?[c]:list).filter(t=>P(t).length),near=(a,z)=>L.latLng(a).distanceTo(z)<80
    show.forEach((t,i)=>{const s=P(t)[0][0],e=P(t).at(-1).at(-1),pe=i&&P(show[i-1]).at(-1).at(-1),ns=show[i+1]&&P(show[i+1])[0][0]
      if(!pe||!near(pe,s))add(dot(s,css('--good'),i?6:7));if(!ns)add(dot(e,css('--amber'),8));else add(near(e,ns)?L.circleMarker(e,{radius:6,weight:3.5,color:css('--good'),fillColor:css('--amber'),fillOpacity:1,interactive:false}):dot(e,css('--amber'),6))})
    return [b,out]}
  const paint=(anim=true)=>{lines.forEach(l=>l.remove());[box,lines]=trace(map,true);fitTo(map,box,pad(),anim)}

  /* 왼쪽: 요약 또는 고른 주행 */
  const cell=(k,v,s='')=>`<div><dt>${k}</dt><dd>${v}</dd>${s?`<small>${s}</small>`:''}</div>`
  const detail=()=>{
    const c=cur(),n=list.length,y=burn({parts:c?c.parts:raw},ins),x=c?y:{kmpl:ins?.km_per_l??y.kmpl,liters:ins?.fuel_liters??y.liters,idle:y.idle??ins?.idle_pct},d=c?c.distance_m:raw.reduce((a,t)=>a+t.distance_m,0),s=c?c.duration_s:raw.reduce((a,t)=>a+t.duration_s,0)
    $('#tT',el).innerHTML=c?'주행 상세':`${dayLabel(S.day,false)}<span> 주행 요약</span>`;$('#tS',el).textContent=c?`${hm(c.started_at)} – ${hm(c.ended_at)}`:n?`총 ${n}회 주행`:'기록 없음'
    const top=c?c.parts.flatMap(p=>p.route).reduce((a,p)=>Math.max(a,p.speed_kph||0),0):0
    $('#strip',el).innerHTML=cell('주행거리',n?unit(km(d),'km'):'—')+cell('주행시간',n?dur(s):'—',n&&x.idle!=null?`공회전 ${num(x.idle)}%`:'')+cell(c?'연비':'평균 연비',n&&x.kmpl?unit(num(x.kmpl,1),'km/L'):n&&pend?SK:'—',n&&x.liters!=null?`${num(x.liters,2)} L 사용`:'')+(c?cell('최고 속도',unit(num(top),'km/h')):cell('평균 속도',n&&s?unit(num(d/s*3.6),'km/h'):'—'))
    // 도착한 곳을 지도 앱에서 여는 버튼. 어느 주행인지 분명할 때만 보인다.
    const e=c?.parts.at(-1).p.at(-1);$('#links',el).innerHTML=e?`<a class="btn" target="_blank" rel="noopener" href="https://map.naver.com/p/search/${e[0].toFixed(6)},${e[1].toFixed(6)}?c=17.00,0,0,0,dh">네이버 지도</a><a class="btn" target="_blank" rel="noopener" href="https://map.kakao.com/link/map/도착,${e[0]},${e[1]}">카카오맵</a>`:''}

  /* 오른쪽: 날짜, 시간대, 목록 */
  const counts=()=>{const by={};for(const t of all)(by[t.day]||=[]).push(t);return d=>by[d]?group(by[d].slice().sort((a,b)=>start(a)-start(b)),merge).length:0}
  const dates=()=>{const e=addDay(today(),-7*week),n=counts(),a=Array.from({length:7},(_,i)=>addDay(e,i-6)),f=d=>d.slice(5).replace('-','/')
    $('#range',el).textContent=`${f(a[0])} ~ ${f(a[6])}`;$('[data-w="1"]',el).disabled=a[0]<=first;$('[data-w="-1"]',el).disabled=!week
    $('#wk',el).innerHTML=a.map(d=>{const c=n(d);return `<button data-d="${d}" class="${d===S.day?'on':''} ${c?'':'none'}" aria-pressed="${d===S.day}" aria-label="${dayLabel(d)}, ${c}회 주행"><small>${d===today()?'오늘':WEEK[new Date(d+'T00:00Z').getUTCDay()]}</small><b>${+d.slice(8)}</b><span>${c}회</span></button>`}).join('')}
  const mark=()=>$$('[data-id]',el).forEach(b=>{const y=b.dataset.id===S.trip;b.classList.toggle('on',y);if(b.ariaPressed!=null)b.ariaPressed=String(y)})
  const rows=()=>{
    const m=$('#merge',el);m.textContent=merge?'30분 이하 병합':'개별 분할';m.classList.toggle('off',!merge);$('#mNote',el).textContent=merge&&list.some(t=>t.parts.length>1)?'30분 이하 인접 주행 병합됨':merge?'':'개별 분할 표시'
    $('#rail',el).innerHTML=list.map(t=>{const a=minutes(t.started_at),w=Math.max(8,(end(t)-start(t))/6e4);return `<button data-id="${t.id}" style="left:${a/14.4}%;width:${Math.min(w,1440-a)/14.4}%" tabindex="-1" aria-label="${hm(t.started_at)} 주행"></button>`}).join('')
    host.innerHTML=list.length?list.slice().reverse().map(t=>{const x=burn(t,ins),n=t.parts.length;return `<div class="jbRow" data-id="${t.id}"><button class="jbBtn" aria-pressed="false"><span class="jbDot"><i></i></span><span class="l"><strong>${unit(km(t.distance_m),'km')}${n>1?`<em>${n}건 병합</em>`:''}</strong><small>${hm(t.started_at)} – ${hm(t.ended_at)} · ${dur(t.duration_s)}</small></span><span class="r">${x.kmpl?`<b>${num(x.kmpl,1)}</b>km/L`:pend?SK:'<b class="dim">—</b>'}</span></button><button class="round" data-play="${t.parts[0].id}" aria-label="${hm(t.started_at)} 주행 리플레이">${icon('play')}</button></div>`}).join(''):empty('route','주행 기록이 없어요');mark()}
  // 목록은 PC에서 지도 카드 끝까지, 휴대폰에서 네 개까지만 보이고 나머지는 펼친다.
  const clamp=()=>{const b=$('#more',el),n=list.length,r=$$('.jbRow',host);host.style.maxHeight='';host.classList.remove('cut');b.hidden=true
    const t=host.getBoundingClientRect().top,lim=narrow()?(r[4]?r[4].offsetTop:1e9):Math.max($('.jbMap',el).getBoundingClientRect().bottom-t-14,r[1]?r[1].offsetTop+r[1].offsetHeight:0)
    if(host.scrollHeight<=lim+4)return;b.hidden=false;b.innerHTML=open?`접기${icon('chevron-down','up')}`:`펼치기 · 총 ${n}개${icon('chevron-down')}`;b.classList.toggle('in',!open);b.ariaExpanded=String(open)
    const s=r.find(x=>x.dataset.id===S.trip);if(!open){host.style.maxHeight=Math.max(lim,s?s.offsetTop+s.offsetHeight+54:0)+'px';host.classList.add('cut')}}
  const draw=anim=>{list=group(raw,merge);if(S.trip){const t=list.find(t=>t.parts.some(p=>p.id===S.trip));S.trip=t?.id||null}rows();detail();paint(anim);clamp()}
  const load=async()=>{const my=++run,d=S.day,g=$('.jbGrid',el);dates();open=false;const slow=setTimeout(()=>{if(my===run)g.classList.add('busy')},120),a=await api.day(d).catch(()=>null);clearTimeout(slow);if(!alive()||my!==run)return
    g.classList.remove('busy')
    raw=(a||[]).filter(real).map(t=>({...t,route:t.route||[],p:pts(t)}));ins=null;pend=raw.length>0;draw(false);if(!calm())host.animate([{opacity:0,transform:'translateY(10px)'},{opacity:1,transform:'none'}],{duration:280,easing:'cubic-bezier(.2,.8,.2,1)'});if(!a){host.innerHTML=empty('wifi-off','불러오지 못했어요');return}if(!raw.length)return
    const q=await api.insights(d).catch(()=>null);if(alive()&&my===run){ins=q;pend=false;rows();detail();clamp()}}
  const choose=(d,w)=>{S.day=d;S.trip=null;week=w??weekOf(d);return load()}

  el.onclick=e=>{const b=e.target.closest('button');if(!b)return
    if(b.dataset.play){S.replay=b.dataset.play;go('replay')}
    else if(b.dataset.d)choose(b.dataset.d,week)
    else if(b.dataset.w){const w=week+ +b.dataset.w,e=addDay(today(),-7*w),n=counts(),a=Array.from({length:7},(_,i)=>addDay(e,-i));choose(a.find(n)||e,w)}
    else if(b.id==='cal')calendar(d=>choose(d))
    else if(b.id==='merge'){merge=!merge;localStorage.setItem(KEEP,merge?'on':'off');dates();draw(false)}
    else if(b.id==='more'){const h=host.offsetHeight;open=!open;clamp();if(!calm())host.animate([{height:h+'px',overflow:'hidden'},{height:host.offsetHeight+'px',overflow:'hidden'}],{duration:300,easing:'cubic-bezier(.2,.8,.2,1)'})}
    else if(b.id==='lastPark')parkingSheet()
    else if(b.id==='cams')camMap()
    else if(b.id==='grow'){const c=cur();let m=null;const s=sheet(c?`${hm(c.started_at)} – ${hm(c.ended_at)}`:dayLabel(S.day),'<div class="bigMap"><div id="bMap"></div></div>',{wide:true,onClose:()=>m?.remove()});let b2;m=makeMap($('#bMap',s.body),{fit:()=>fitTo(m,b2,[46,46],false)});m.setView([36.4,127.8],7);[b2]=trace(m,false);fitTo(m,b2,[46,46],false)}
    else{const t=b.dataset.id||b.closest('.jbRow')?.dataset.id;if(t)pick(t)}}
  const th=()=>paint(false),rs=()=>clamp();addEventListener('themechange',th);addEventListener('resize',rs);on(()=>{removeEventListener('themechange',th);removeEventListener('resize',rs)})
  host.innerHTML=wait(4);detail();await load();if(S.parking){S.parking=false;parkingSheet()}
}
