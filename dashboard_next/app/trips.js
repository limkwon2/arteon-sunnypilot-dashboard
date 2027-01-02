// 여정: 하루 지도, 시간대, 주행 목록, 마지막 주차
import {$,$$,icon,api,S,km,num,unit,hm,dur,minutes,dayLabel,makeMap,pts,css,dot,wait,empty,roll,count,calm} from './core.js'
import {dayBar} from './days.js'
import {parkingSheet} from './parking.js'
import {camMap} from './speedcam.js'
export default async function trips({el,go,alive,on}){
  el.innerHTML=`<div class="bar2"><div id="days"></div><div class="acts"><button class="btn" id="lastPark">${icon('circle-parking')}마지막 주차</button><button class="btn" id="cams">${icon('map')}단속지도</button></div></div>
  <div class="tripGrid"><div class="mapCard"><div id="map"></div><button class="btn solid" id="all" hidden>${icon('layers')}전체 보기</button></div>
  <aside class="card tripList"><div id="list">${wait(4)}</div></aside></div>`
  const map=makeMap($('#map',el),{fit:()=>fit(false)});map.setView([36.4,127.8],7);on(()=>map.remove())
  let list=[],lines=[],box=null,run=0,ins=null
  const fit=(anim=true)=>{if(!box)return;map.flyToBounds&&anim&&!calm()?map.flyToBounds(box,{padding:[46,46],maxZoom:16.5,duration:.6}):map.fitBounds(box,{padding:[46,46],maxZoom:16.5,animate:false})}
  const C=()=>({a:css('--accent'),g:css('--good'),o:css('--amber')})
  const paint=(anim=true)=>{
    lines.forEach(l=>l.remove());lines=[];const c=C(),sel=list.findIndex(t=>t.id===S.trip);box=null
    const add=x=>{x.addTo(map);lines.push(x);return x}
    list.forEach((t,i)=>{const p=t.p;if(!p.length)return;const me=sel<0||i===sel
      if(me){const b=L.latLngBounds(p);box=box?box.extend(b):b}
      const l=add(L.polyline(p,{weight:me?5:4,color:me?c.a:css('--sub'),opacity:me?.95:.4,lineJoin:'round'}));l.on('click',()=>pick(t.id))})
    const show=sel<0?list.filter(t=>t.p.length):[list[sel]].filter(t=>t.p.length)
    if(show.length){add(dot(show[0].p[0],c.g,7));if(sel<0)show.slice(0,-1).forEach(t=>add(dot(t.p.at(-1),c.a,5)));add(dot(show.at(-1).p.at(-1),c.o,8))}
    $('#all',el).hidden=sel<0||list.length<2;if(box)fit(anim)}
  const row=(t,i)=>{const s=ins?.sessions?.find(x=>x.id===t.id),on=t.id===S.trip,top=Math.max(0,...t.route.map(p=>p.speed_kph||0)),e=t.p.at(-1),avg=t.duration_s?t.distance_m/t.duration_s*3.6:0
    return `<li class="${on?'on':''}"><button class="tripRow" data-id="${t.id}" aria-expanded="${on}"><span class="tm"><b>${hm(t.started_at)}</b><small>${hm(t.ended_at)}</small></span><span class="rail"><i></i><i></i></span><span class="ds"><strong>${unit(km(t.distance_m),'km')}</strong><small>${dur(t.duration_s)}${s?.ratio?` · 주행 보조 ${Math.round(s.ratio*100)}%`:''}</small></span>${icon('chevron-down','chev')}</button>
    <div class="more"><div><dl><div><dt>평균 속도</dt><dd>${unit(num(avg),'km/h')}</dd></div><div><dt>최고 속도</dt><dd>${unit(num(top),'km/h')}</dd></div><div><dt>연비</dt><dd>${s?.km_per_l?unit(num(s.km_per_l,1),'km/L'):'—'}</dd></div></dl>
    <div class="acts"><button class="btn pri" data-play="${t.id}">${icon('play')}리플레이</button>${e?`<a class="btn" target="_blank" rel="noopener" href="https://map.naver.com/p?c=16,0,0,0,dh&lat=${e[0]}&lng=${e[1]}">네이버 지도</a><a class="btn" target="_blank" rel="noopener" href="https://map.kakao.com/link/map/도착,${e[0]},${e[1]}">카카오맵</a>`:''}</div></div></div></li>`}
  const draw=()=>{
    const d=list.reduce((a,t)=>a+t.distance_m,0),s=list.reduce((a,t)=>a+t.duration_s,0)
    $('#list',el).innerHTML=!list.length?empty('route','주행 기록이 없어요'):`<h2 class="say">${dayLabel(S.day,false)}에는 ${list.length}번,<br><em>${roll(d/1000,1)}km</em>를 달렸어요.</h2>
    <div class="line24" aria-label="시간대별 주행">${list.map(t=>{const a=minutes(t.started_at),w=Math.max(7,t.duration_s/60);return `<button data-id="${t.id}" class="${!S.trip||S.trip===t.id?'on':''}" style="left:${a/14.4}%;width:${Math.min(w,1440-a)/14.4}%" aria-label="${hm(t.started_at)} 주행"></button>`}).join('')}</div><div class="hours"><span>0시</span><span>6시</span><span>12시</span><span>18시</span><span>24시</span></div>
    <dl class="mini"><div><dt>주행시간</dt><dd>${dur(s)}</dd></div><div><dt>평균 속도</dt><dd>${unit(num(s?d/s*3.6:0),'km/h')}</dd></div><div><dt>연비</dt><dd>${ins?.km_per_l?unit(num(ins.km_per_l,1),'km/L'):'—'}</dd></div></dl><ol>${list.map(row).join('')}</ol>`
    count($('#list',el))}
  const mark=()=>{$$('.tripList li',el).forEach((l,i)=>{const on=list[i].id===S.trip;l.classList.toggle('on',on);$('.tripRow',l).ariaExpanded=String(on)});$$('.line24 button',el).forEach(b=>b.classList.toggle('on',!S.trip||S.trip===b.dataset.id))}
  const pick=id=>{S.trip=S.trip===id?null:id;mark();paint()}
  $('#list',el).onclick=e=>{const p=e.target.closest('[data-play]');if(p){S.replay=p.dataset.play;go('replay');return}const b=e.target.closest('[data-id]');if(b)pick(b.dataset.id)}
  $('#all',el).onclick=()=>{S.trip=null;mark();paint()}
  const load=async()=>{const my=++run,d=S.day;$('#list',el).innerHTML=wait(4);ins=null
    const a=await api.day(d);if(!alive()||my!==run)return
    list=a.map(t=>({...t,route:t.route||[],p:pts(t)}));draw();paint(false)
    const q=await api.insights(d).catch(()=>null);if(!alive()||my!==run||!q)return;ins=q;draw()}
  dayBar($('#days',el),()=>load().catch(()=>{$('#list',el).innerHTML=empty('wifi-off','불러오지 못했어요')}))
  $('#lastPark',el).onclick=()=>parkingSheet()
  $('#cams',el).onclick=()=>camMap()
  const th=()=>paint(false);addEventListener('themechange',th);on(()=>removeEventListener('themechange',th))
  await load();if(S.parking){S.parking=false;parkingSheet()}
}
