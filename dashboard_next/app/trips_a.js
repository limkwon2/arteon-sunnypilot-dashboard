// 여정(DEV). 왼쪽은 하루 지도, 오른쪽은 주행 기록. 주소는 조회하지 않는다(카카오 API를 아낀다).
import {$,$$,icon,api,S,km,num,unit,hm,dur,dayLabel,makeMap,pts,css,dot,wait,empty,calm,sheet,ago} from './core.js'
import {dayBar} from './days.js'
import {parkingSheet} from './parking.js'
import {camMap} from './speedcam.js'
const PACE=[[30,'--amber','30 미만'],[80,'--accent','30–80'],[999,'--good','80 이상']]
const LEGEND=`<div class="pace">${PACE.map(([,c,t])=>`<span><i style="background:var(${c})"></i>${t}</span>`).join('')}<span>km/h</span></div>`
// 100 m가 안 되는 기록은 시동만 켠 것이라 목록에 넣지 않는다.
const day=async d=>(await api.day(d)).filter(t=>t.distance_m>=100).map(t=>({...t,day:d,route:t.route||[],p:pts(t)}))
const sum=list=>({d:list.reduce((a,t)=>a+t.distance_m,0),s:list.reduce((a,t)=>a+t.duration_s,0)})
const facts=(t,x)=>`<dl><div><dt>평균 속도</dt><dd>${unit(num(t.duration_s?t.distance_m/t.duration_s*3.6:0),'km/h')}</dd></div><div><dt>최고 속도</dt><dd>${unit(num(t.route.reduce((a,p)=>Math.max(a,p.speed_kph||0),0)),'km/h')}</dd></div><div><dt>연비</dt><dd>${x?.km_per_l?unit(num(x.km_per_l,1),'km/L'):'—'}</dd></div></dl>`
const links=t=>{const e=t.p.at(-1);return `<div class="acts"><button class="btn pri" data-play="${t.id}">${icon('play')}리플레이</button>${e?`<a class="btn" target="_blank" rel="noopener" href="https://map.naver.com/p?c=16,0,0,0,dh&lat=${e[0]}&lng=${e[1]}">네이버 지도</a><a class="btn" target="_blank" rel="noopener" href="https://map.kakao.com/link/map/도착,${e[0]},${e[1]}">카카오맵</a>`:''}</div>`}
const TOOLS=`<div class="acts"><button class="btn" id="lastPark">${icon('circle-parking')}마지막 주차</button><button class="btn" id="cams">${icon('map')}단속지도</button></div>`
const tools=el=>{$('#lastPark',el).onclick=()=>parkingSheet();$('#cams',el).onclick=()=>camMap();if(S.parking){S.parking=false;parkingSheet()}}
const insights=d=>api.insights(d).catch(()=>null)

/* 지도: 평소에는 하루 전체를, 고르면 그 주행만 속도별 색으로 그린다. */
function drawer(host,pad,pick,small){
  let box=null,lines=[];const fit=anim=>{if(!box)return;const o={...pad(),maxZoom:16.5};anim&&!calm()?map.flyToBounds(box,{...o,duration:.6}):map.fitBounds(box,{...o,animate:false})}
  const map=makeMap(host,{fit:()=>fit(false),leaflet:small?{scrollWheelZoom:false}:{}});map.setView([36.4,127.8],7)
  const add=x=>{x.addTo(map);lines.push(x);return x}
  const paint=(list,sel,anim)=>{
    lines.forEach(l=>l.remove());lines=[];box=null;const one=list.find(t=>t.id===sel),on=one?[one]:list
    for(const t of list)if(t!==one&&t.p.length)add(L.polyline(t.p,{weight:one?4:5,color:css(one?'--sub':'--accent'),opacity:one?.35:.95,lineJoin:'round'})).on('click',()=>pick?.(t.id))
    if(one?.p.length){add(L.polyline(one.p,{weight:9,color:css('--bg'),opacity:.9}));let run=[],b=-1
      const flush=()=>{if(run.length>1)add(L.polyline(run,{weight:5.5,color:css(PACE[b][1]),lineJoin:'round'}))}
      for(const q of one.route){if(!Number.isFinite(q.latitude)||!Number.isFinite(q.longitude))continue;const p=[q.latitude,q.longitude],k=PACE.findIndex(x=>(q.speed_kph||0)<x[0]);if(k!==b){run.push(p);flush();run=[p];b=k}else run.push(p)}
      flush()}
    const has=on.filter(t=>t.p.length);for(const t of has){const x=L.latLngBounds(t.p);box=box?box.extend(x):x}
    if(has.length){add(dot(has[0].p[0],css('--good'),7));has.slice(0,-1).forEach(t=>add(dot(t.p.at(-1),css('--accent'),5)));add(dot(has.at(-1).p.at(-1),css('--amber'),8))}
    fit(anim)}
  return {map,paint}
}
const replay=(e,go)=>{const p=e.target.closest('[data-play]');if(!p)return false;S.replay=p.dataset.play;go('replay');return true}
// 하루를 읽어 그리는 공통 흐름
function daily({el,alive,on},draw,paint,box){
  let run=0;const o={list:[],ins:null}
  const load=async()=>{const my=++run,d=S.day;box.innerHTML=wait(4);const a=await day(d);if(!alive()||my!==run)return;o.list=a;o.ins=null;if(S.trip&&!a.some(t=>t.id===S.trip))S.trip=null;draw(o);paint(o,false)
    const q=await insights(d);if(alive()&&my===run&&q){o.ins=q;draw(o)}}
  dayBar($('#days',el),()=>load().catch(()=>{box.innerHTML=empty('wifi-off','불러오지 못했어요')}))
  const th=()=>paint(o,false);addEventListener('themechange',th);on(()=>removeEventListener('themechange',th));return {o,load}
}

/* ---------- 화면 ---------- */
export default async function trips(ctx){
  const {el,go,alive,on}=ctx
  el.innerHTML=`<div class="bar2"><div id="days"></div>${TOOLS}</div><div class="jGrid"><aside class="card dayCard"><div id="sum"></div><div class="mapCard"><div id="map"></div>${LEGEND}<button class="round" id="grow" aria-label="지도 크게 보기">${icon('maximize')}</button><button class="btn solid" id="all" hidden>${icon('layers')}전체 보기</button></div></aside><section class="card tripList jr"><div id="list"></div></section></div>`
  const box=$('#list',el),pick=id=>{S.trip=S.trip===id?null:id;mark();paint(o)},m=drawer($('#map',el),()=>{const m=innerWidth<860;return S.trip?{paddingTopLeft:[36,m?18:58],paddingBottomRight:[36,m?18:62]}:{padding:m?[20,18]:[40,40]}},pick,true);on(()=>m.map.remove())
  const mark=()=>$$('.leg',box).forEach(l=>{const y=l.dataset.id===S.trip;l.classList.toggle('on',y);$('.legBtn',l).ariaExpanded=String(y)})
  const paint=({list},anim=true)=>{m.paint(list,S.trip,anim);$('#all',el).hidden=!S.trip;$('.mapCard .pace',el).hidden=!S.trip}
  const draw=({list,ins})=>{
    $('#sum',el).innerHTML='';if(!list.length){box.innerHTML=empty('route','주행 기록이 없어요');return}
    const {d,s}=sum(list),n=list.length,now=list.at(-1).id===S.trips.find(t=>t.distance_m>=100)?.id&&!S.live?.values?.driving
    $('#sum',el).innerHTML=`<div class="jSum"><strong>${unit(km(d),'km')}</strong><dl><div><dt>주행</dt><dd>${n}회</dd></div><div><dt>시간</dt><dd>${dur(s)}</dd></div><div><dt>연비</dt><dd>${ins?.km_per_l?unit(num(ins.km_per_l,1),'km/L'):'—'}</dd></div></dl></div>`;box.innerHTML=`<ol class="journey">${list.map((t,i)=>{
      const nx=list[i+1],x=ins?.sessions?.find(y=>y.id===t.id),rest=nx&&(Date.parse(nx.started_at)-Date.parse(t.ended_at))/1e3,gap=nx?`${dur(Math.max(60,rest))} 주차`:now?`주차 중 · ${ago(t.ended_at)} 경과`:''
      return `<li class="leg" data-id="${t.id}"><button class="legBtn" aria-expanded="false"><span class="tm"><b>${hm(t.started_at)}</b><small>${hm(t.ended_at)}</small></span><span class="rail"><i></i><i></i></span><span class="ds"><strong>${unit(km(t.distance_m),'km')}</strong><small>${dur(t.duration_s)}${x?.ratio?` · 주행 보조 ${Math.round(x.ratio*100)}%`:''}</small></span>${icon('chevron-down','chev')}</button><div class="more"><div>${facts(t,x)}${LEGEND}${links(t)}</div></div></li>${gap?`<li class="gap">${gap}</li>`:''}`}).join('')}</ol>`;mark()}
  const {o,load}=daily(ctx,draw,paint,box)
  box.onclick=e=>{if(replay(e,go))return;const b=e.target.closest('.legBtn');if(b)pick(b.parentNode.dataset.id)}
  // 크게 보기: 지금 고른 주행 그대로 넓은 창에 그린다.
  $('#grow',el).onclick=()=>{const t=o.list.find(x=>x.id===S.trip);let b=null
    const s=sheet(t?`${hm(t.started_at)} – ${hm(t.ended_at)}`:dayLabel(S.day),`<div class="bigMap"><div id="bMap"></div>${t?LEGEND:''}</div>`,{wide:true,onClose:()=>b?.map.remove()})
    b=drawer($('#bMap',s.body),()=>({paddingTopLeft:[46,46],paddingBottomRight:[46,76]}));b.paint(o.list,S.trip,false)}
  $('#all',el).onclick=()=>{S.trip=null;mark();paint(o)}
  await load();tools(el)
}
