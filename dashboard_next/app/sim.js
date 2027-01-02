// 단속 시뮬레이션: 같은 길을 세 가지 감지 방식으로 달려 결과를 비교한다.
import {$,$$,icon,api,shared,S,num,esc,sheet,seg,bindSeg,makeMap,css,wait,empty} from './core.js'
import {speedcamSheet} from './speedcam.js'
import {KrSpeedCamSim,BombardierOverspeed,buildGrid,buildRouteTrack,sampleTrackAt,corridorCameras,fovPolygon,isOverspeedCfg} from './lib/sim-core.js'
import {KrSpeedCamSimV2} from './lib/sim_v2_engine.js?v=20261228-v2p7'
import {KrSpeedCamSimP2} from './lib/sim_p2_engine.js?v=20261229-p2v3'
import {BoeingClacker} from './lib/boeing_clacker.js'
const VER={v1:{t:'부채꼴',e:KrSpeedCamSim,c:'--sky'},v2:{t:'보정',e:KrSpeedCamSimV2,c:'--violet'},v3:{t:'도로 매칭',e:KrSpeedCamSimP2,c:'--good'}},K=Object.keys(VER)
const HOW={v1:['앞쪽 600m를 부채꼴로 살펴요.','도로 이름이 같으면 단속 카메라로 봐요.','반대편이나 옆 도로 카메라도 잡을 수 있어요.'],v2:['최근 진행 방향이 안정적인지 확인해요.','고속도로 반대편 카메라를 걸러요.','같은 도로의 다른 이름과 노선 번호를 함께 찾아요.'],v3:['카메라마다 도로의 진행 방향을 미리 저장해요.','진행 방향이 65° 넘게 다르면 걸러요.','구간단속의 시작과 끝을 짝지어 놓치지 않아요.']}
const url=f=>new URL('./lib/'+f,import.meta.url)
let DATA=null,keep={key:'',route:null,city:60,hw:130,slow:true,follow:true,solo:false,sound:true,save:false}
const data=()=>DATA||=Promise.all(['camsV1','camsV2','cams','routes'].map(shared)).then(([a,b,c,routes])=>({v1:buildGrid(a),v2:buildGrid(b),v3:buildGrid(c),routes,by:new Map(c.map(r=>[r[0],r]))})).catch(e=>{DATA=null;throw e})
const name=s=>s.replace(/ \((.*)고속도로\)$/,''),via=s=>/\((.*)\)$/.exec(s)?.[1]||''
const SW=[['follow','지도 따라가기'],['slow','단속 구간에서 1배속'],['solo','방식마다 따로 감속'],['sound','과속 경고음'],['save','끝나면 결과 저장']]
export default async function sim({el,alive,on}){
  el.innerHTML=wait(4)
  const [db,cfg0]=await Promise.all([data(),api.speedcam()]);if(!alive())return
  if(!keep.route&&!db.routes[keep.key])keep.key=Object.keys(db.routes)[0]
  let cfg=cfg0,track,eng={},st={},playing=false,mult=10,base=10,hot=false,auto=true,manual=60,time=0,raf=0,last=null,shown='v3',lim=null,drawn=0
  el.innerHTML=`<div class="bar2"><button class="pickBtn" id="pick"><b id="rName"></b><span id="rVia"></span>${icon('chevron-down')}</button><div class="acts"><button class="btn" id="how">${icon('info')}감지 방식</button><button class="btn" id="save">${icon('download')}결과 저장</button></div></div>
  <div class="simPick">${seg('ver',K.map(k=>[k,VER[k].t]),shown)}</div>
  <div class="simGrid" data-v="${shown}">${K.map(k=>`<section class="card simCard ${k}" style="--c:var(${VER[k].c})"><header><h3><i></i>${VER[k].t}</h3>${k==='v3'?'<span class="tag ok">실차 적용</span>':`<small>${k}</small>`}</header>
    <div class="simMap"><div id="m_${k}"></div><div class="simSpeed"><b id="sp_${k}">0</b><small>km/h</small><span id="mx_${k}"></span></div><div class="sign" id="sg_${k}" hidden></div></div>
    <p class="now" id="nw_${k}"></p><dl class="mini"><div><dt>감지</dt><dd id="ct_${k}">0</dd></div><div><dt>구간단속</dt><dd id="sc_${k}">0</dd></div><div><dt>${k==='v1'?'기록':'걸러냄'}</dt><dd id="sb_${k}">0</dd></div></dl>
    <div class="simLog" id="lg_${k}"></div></section>`).join('')}</div>
  <div class="card deck simDeck"><div class="lanes" id="lanes" role="slider" tabindex="0" aria-label="경로 위치" aria-valuemin="0">${K.map(k=>`<div style="--c:var(${VER[k].c})"><small>${VER[k].t}</small><span id="ln_${k}"></span></div>`).join('')}<i id="sHead"></i></div>
    <div class="ctrl"><div class="time"><b id="sKm">0.0</b><small id="sAll"></small><small id="sRoad"></small></div><div class="keys"><button class="round txt" data-j="-500">−500</button><button class="round txt" data-j="-100">−100</button><button class="round main" id="sPlay" aria-label="재생">${icon('play')}</button><button class="round txt" data-j="100">+100</button><button class="round" id="sReset" aria-label="처음으로">${icon('rotate-ccw')}</button></div>${seg('mult',[1,5,10,25,50,100].map(x=>[String(x),x+'×']),'10')}</div></div>
  <div class="simRow"><div class="card cruise"><header><h3>설정 속도</h3>${seg('auto',[['1','자동'],['0','직접']],'1')}</header><div id="crBox"></div></div>
    <div class="card"><h3>재생 방식</h3>${SW.map(([k,t])=>`<label class="sw"><span>${t}</span><input type="checkbox" data-k="${k}" ${keep[k]?'checked':''}><i></i></label>`).join('')}</div>
    <div class="card"><header><h3>단속 설정</h3><button class="btn" id="cfgBtn">${icon('settings')}바꾸기</button></header><dl class="rows" id="cfgRows"></dl></div></div>
  <div class="card diff"><header><h3>결과가 다른 카메라 <em id="dfN"></em></h3><button class="btn pri" id="run">${icon('zap')}<span>전체 계산</span></button></header><div id="df"></div></div>`
  const q=s=>$(s,el),air=new Audio(url('airbus_overspeed.wav'));air.loop=true;const alarm={v1:{start:()=>air.paused&&air.play().catch(()=>{}),stop:()=>{if(!air.paused){air.pause();air.currentTime=0}},dispose:()=>air.pause()},v2:new BoeingClacker(),v3:new BombardierOverspeed()}
  const V={};for(const k of K){const map=makeMap($('#m_'+k,el),{leaflet:{preferCanvas:true}});map.setView([36.4,127.8],14);const c=css(VER[k].c)
    V[k]={map,c,draw:L.layerGroup().addTo(map),dots:[],size(){const z=map.getZoom(),far=z<11;for(const d of this.dots){d.setRadius(far?2.5:z<13?4:6);d.setStyle({weight:far?0:1.5})}},fov:L.polygon([],{color:c,weight:1.2,fillColor:c,fillOpacity:.16,interactive:false}).addTo(map),aim:L.polyline([],{color:css('--amber'),weight:2.5,dashArray:'5 6',interactive:false}).addTo(map),car:L.marker([0,0],{interactive:false,zIndexOffset:900,icon:L.divIcon({className:'simCar',iconSize:[34,34],html:'<svg viewBox="0 0 32 32"><path d="M16 3 27 28 16 22 5 28Z"/></svg>'})}).addTo(map),spans:[]};map.on('zoomend',()=>V[k].size())}
  on(()=>{cancelAnimationFrame(raf);playing=false;for(const k of K){const x=V[k];const r=x.map.getRenderer(x.fov);r._redraw=r._clear=r._draw=()=>{};x.map.remove();alarm[k].dispose()}})

  /* 계산 */
  const hit=c=>c&&c[5]>0?'--amber':'--red',set=p=>auto?(p.isHw?keep.hw:keep.city):manual
  const fresh=()=>{for(const k of K){eng[k]=new VER[k].e(db[k],cfg);st[k]={d:0,v:keep.city,ids:new Set(),first:new Map(),sec:0,prev:null,sig:'',log:[],cut:0,alias:0,res:null}}}
  function sections(k){ // 재생 전에 구간단속이 유지되는 범위를 미리 구한다.
    const e=new VER[k].e(db[k],cfg),out=[];let p=[],from=0,l=0,t=0
    const end=d=>{if(p.length>1)out.push({p,l,from,to:d});p=[]}
    for(let d=0;d<=track.totalM;d+=25){const a=sampleTrackAt(track,d),s=a.isHw?100:60;t+=25/(s/3.6);e.lookup(a.lat,a.lon,a.brg,s,s,a.roadName,t);if(e.activeSection){if(!p.length)from=d;p.push([a.lat,a.lon]);l=e.activeSection.limitKph}else end(d)}
    end(track.totalM);return out}
  const pop=c=>`<b>${c[3]} km/h</b><span>${c[5]===1?'구간 시작':c[5]===2?'구간 끝':'고정식'}</span><p>${esc(c[10]||c[7]||'')}</p>`
  function open(route,key){
    play(false);track=buildRouteTrack(route);keep.key=key;keep.route=route;time=0;hot=false;fresh();drawn=0
    q('#rName').textContent=name(track.label);q('#rVia').textContent=[via(track.label),num(track.totalM/1000,1)+' km'].filter(Boolean).join(' · ');q('#sAll').textContent='/ '+num(track.totalM/1000,1)+' km';q('#lanes').ariaValueMax=Math.round(track.totalM)
    const near=corridorCameras(db.v1,track.poly),p=sampleTrackAt(track,0)
    for(const k of K){const x=V[k];x.draw.clearLayers();L.polyline(track.poly,{color:x.c,weight:4,opacity:.75,interactive:false}).addTo(x.draw);x.spans=sections(k)
      for(const s of x.spans)L.polyline(s.p,{color:css('--gold'),weight:7,opacity:.85}).bindPopup(`<b>${s.l} km/h</b><span>구간단속 ${num((s.to-s.from)/1000,1)} km</span>`,{className:'camPop'}).addTo(x.draw)
      x.dots=near.map(c=>L.circleMarker([c[1],c[2]],{radius:6,weight:1.5,color:'#fff',fillColor:css(hit(c)),fillOpacity:.95}).bindPopup(pop(c),{className:'camPop'}).addTo(x.draw));x.size()
      x.map.setView([p.lat,p.lon],14,{animate:false})}
    settle();paint()}
  function note(k,km,r,p){const s=st[k],e=eng[k],c=e.activeSection;if(k==='v3')s.cut+=e.lastStats?.suppressedBearing||0;if(k==='v2'){s.cut+=e.lastStats?.suppressedLeft||0;s.alias+=e.lastStats?.aliasMatched||0}
    const add=(t,x)=>s.log.push({km:+km.toFixed(3),t,...x})
    if(!!c!==!!s.prev){if(c){s.sec++;add(`구간단속 시작 ${c.limitKph}`,{id:c.id,lim:c.limitKph,road:c.roadName||p.roadName||'',k:'sec'})}else add(`구간단속 끝 · ${num((s.prev.traveledM||0)/1000,1)} km`,{id:s.prev.id,lim:s.prev.limitKph,road:s.prev.roadName||'',k:(s.prev.traveledM||0)<800?'warn':'sec',reason:e.lastSectionExit?.reason||''})}
    s.prev=c?{...c}:null
    if(r&&r.camType!=='section'){s.ids.add(r.id);if(!s.first.has(r.id))s.first.set(r.id,km);const g=`${r.id}:${r.camType}:${r.rawLimitKph}`;if(g!==s.sig){s.sig=g;add(`${r.rawLimitKph} km/h`,{id:r.id,lim:r.rawLimitKph,road:r.roadName||'',reason:r.decisionReason||r.v2Reason||''})}}else if(!r)s.sig=''}
  const look=(k,s,p,v)=>s.res=eng[k].lookup(p.lat,p.lon,p.brg,v,p.isHw?100:60,p.roadName,time)
  function settle(){for(const k of K){const s=st[k],p=sampleTrackAt(track,s.d),c=set(p),r=look(k,s,p,s.v);s.v=r&&r.limitKph<c?r.limitKph:c}}
  function step(dt){ // 실제로 흐른 시간에 배속을 곱해 0.25초씩 나눠 달린다.
    let left=dt*mult
    while(left>1e-6){const h=Math.min(.25,left);left-=h;time+=h;let done=true
      for(const k of K){const s=st[k];if(!keep.solo&&k!=='v1')s.d=st.v1.d;if(s.d>=track.totalM)continue;done=false
        const p=sampleTrackAt(track,s.d),c=set(p),r=look(k,s,p,s.v),to=r&&r.limitKph<c?r.limitKph:c,g=to-s.v;s.v=Math.max(10,s.v+Math.sign(g)*Math.min(Math.abs(g),(g<0?5:6)*h))
        s.d=keep.solo||k==='v1'?Math.min(track.totalM,s.d+s.v/3.6*h):st.v1.d;note(k,s.d/1000,r,p)}
      if(done)break}
    const any=paint();if(keep.slow){if(any&&!hot){base=mult;rateTo(1)}else if(!any&&hot)rateTo(base)}hot=any
    if(K.every(k=>st[k].d>=track.totalM)){play(false);if(keep.save)report()}}
  const jump=m=>{for(const k of K){st[k].d=Math.min(track.totalM,Math.max(0,m));eng[k].reset();st[k].prev=null;st[k].sig=''}settle();paint()}
  async function runAll(){const b=q('#run');b.disabled=true;$('span',b).textContent='계산 중 0%';play(false);fresh();time=0
    let d=0,t0=performance.now();while(d<track.totalM){d=Math.min(track.totalM,d+20);const p=sampleTrackAt(track,d),c=set(p);time+=20/(c/3.6)
      for(const k of K){const s=st[k];s.d=d;s.v=c;note(k,d/1000,look(k,s,p,c),p)}
      if(performance.now()-t0>24){$('span',b).textContent=`계산 중 ${Math.round(d/track.totalM*100)}%`;await new Promise(requestAnimationFrame);if(!alive())return;t0=performance.now()}}
    b.disabled=false;$('span',b).textContent='전체 계산';paint();for(const k of K)V[k].map.fitBounds(track.poly,{padding:[14,14],animate:false});if(keep.save)report()}

  /* 표시 */
  const diffs=()=>[...new Set(K.flatMap(k=>[...st[k].ids]))].map(id=>({id,on:K.map(k=>st[k].ids.has(id)),km:Math.min(...K.map(k=>st[k].first.get(id)??1e9)),c:db.by.get(id)})).filter(x=>x.on.some(Boolean)&&!x.on.every(Boolean)).sort((a,b)=>a.km-b.km)
  function paint(){let any=false
    for(const k of K){const s=st[k],x=V[k],p=sampleTrackAt(track,s.d),c=set(p),r=s.res,cut=!!(r&&r.limitKph<c),over=isOverspeedCfg(cfg,r,s.v);if(cut||eng[k].activeSection||over)any=true
      x.car.setLatLng([p.lat,p.lon]);const sv=$('svg',x.car.getElement()||el);if(sv&&x.car.getElement()){sv.style.transform=`rotate(${p.brg}deg)`;x.car.getElement().classList.toggle('cut',cut)}
      x.fov.setLatLngs(fovPolygon(p.lat,p.lon,p.brg,600,r&&r.nextDistM>120?k==='v1'?32:30:28)).setStyle({color:r?css('--amber'):x.c,fillColor:r?css('--amber'):x.c});x.aim.setLatLngs(r?.lat!=null?[[p.lat,p.lon],[r.lat,r.lon]]:[])
      if(keep.follow&&!q('#run').disabled)x.map.setView([p.lat,p.lon],x.map.getZoom(),{animate:false})
      q('#sp_'+k).textContent=num(s.v);q('#mx_'+k).textContent='설정 '+num(cut?r.limitKph:c);q('#mx_'+k).className=cut?'cut':'';const sg=q('#sg_'+k);sg.hidden=!r;if(r){sg.textContent=r.rawLimitKph;sg.classList.toggle('over',over)}
      q('#nw_'+k).textContent=r?`${r.camType==='section'||eng[k].activeSection?'구간단속':'카메라'}${r.nextDistM!=null&&r.camType!=='section'?` ${num(r.nextDistM)} m 앞`:''} · ${r.roadName||p.roadName||'도로 이름 없음'}`:eng[k].activeSection?`구간단속 ${eng[k].activeSection.limitKph} km/h`:'감지한 카메라가 없어요';q('#nw_'+k).classList.toggle('on',!!r)
      q('#ct_'+k).textContent=num(s.ids.size);q('#sc_'+k).textContent=num(s.sec);q('#sb_'+k).textContent=num(k==='v1'?s.log.length:s.cut)
      if(playing&&keep.sound&&over)alarm[k].start();else alarm[k].stop()}
    const s=st.v1,p=sampleTrackAt(track,s.d),pc=s.d/track.totalM;q('#sHead').style.setProperty('--p',pc);q('#sKm').textContent=num(s.d/1000,1);q('#sRoad').textContent=p.roadName||'';q('#lanes').ariaValueNow=Math.round(s.d);if(q('#crNow'))q('#crNow').firstChild.nodeValue=set(p)
    const n=K.reduce((a,k)=>a+st[k].log.length,0)+1+track.totalM;if(n!==drawn){drawn=n;lists()}return any}
  function lists(){const df=diffs(),odd=new Set(df.map(x=>x.id))
    for(const k of K){const s=st[k];q('#lg_'+k).innerHTML=s.log.slice(-40).reverse().map(e=>`<button data-km="${e.km}" class="${e.k||''} ${odd.has(e.id)?'odd':''}"><i></i><span>${esc(e.t)}</span><small>${esc(e.road)}</small><em>${num(e.km,1)} km</em></button>`).join('')||'<p class="none">재생하면 기록이 쌓여요</p>'
      q('#ln_'+k).innerHTML=V[k].spans.map(x=>`<u style="left:${x.from/track.totalM*100}%;width:${(x.to-x.from)/track.totalM*100}%"></u>`).join('')+[...s.first].map(([id,km])=>`<s class="${odd.has(id)?'odd':''}" style="left:${km*1e5/track.totalM}%"></s>`).join('')}
    q('#dfN').textContent=df.length||'';q('#df').innerHTML=df.length?`<div class="dfHead"><span>위치</span><span>제한</span>${K.map(k=>`<span>${VER[k].t}</span>`).join('')}<span>거리</span></div>${df.map(x=>`<button data-km="${x.km}"><span><b>${esc(x.c?.[10]||x.c?.[7]||'위치 정보 없음')}</b><small>${esc(x.c?.[7]||'')}</small></span><span>${x.c?.[3]??'—'}</span>${x.on.map((o,i)=>`<span class="${o?'y':'n'}" style="--c:var(${VER[K[i]].c})" aria-label="${o?'감지':'감지 안 함'}">${o?icon('check'):''}</span>`).join('')}<span>${num(x.km,1)} km</span></button>`).join('')}`:empty('check',K.some(k=>st[k].ids.size)?'지금까지 결과가 모두 같아요':'전체 계산을 누르면 차이를 찾아요')}
  const cruise=()=>{const b=(k,l,v)=>`<div class="step"><span>${l}</span><div>${[-10,-1].map(n=>`<button class="round txt" data-c="${k}" data-by="${n}">−${-n}</button>`).join('')}<b>${v}<small>km/h</small></b>${[1,10].map(n=>`<button class="round txt" data-c="${k}" data-by="${n}">+${n}</button>`).join('')}</div></div>`
    q('#crBox').innerHTML=(auto?b('city','시내',keep.city)+b('hw','고속도로',keep.hw):b('manual','모든 도로',manual))+`<div class="step"><span>지금</span><b id="crNow">${set(sampleTrackAt(track,st.v1.d))}<small>km/h</small></b></div>`}
  const conf=()=>{const r=(a,b)=>`<div><dt>${a}</dt><dd>${b}</dd></div>`,y=v=>v!==false?'켜짐':'꺼짐',m=cfg.overspeed_alert!==false?(cfg.mute_manual_drive?'보조 중':'항상'):cfg.mute_manual_drive?'직접 운전':'꺼짐',o=+cfg.offset_kph||0
    q('#cfgRows').innerHTML=r('카메라 감속',y(cfg.enabled))+r('제한속도에 더하기',`${o>0?'+':''}${o} km/h`)+r('구간단속',y(cfg.section_speed))+r('어린이 보호구역',y(cfg.school_zone))+r('과속 경고음',m==='꺼짐'?m:`${m} · ${cfg.overspeed_margin_kph??5} km/h 초과`)}
  function report(){const o={meta:{exported_at:new Date().toISOString(),route_key:keep.key,route_label:track.label,total_km:+(track.totalM/1000).toFixed(3),independent_mode:keep.solo,speedcam_config:cfg},summary:Object.fromEntries(K.map(k=>[k,{unique_ids:st[k].ids.size,section_entries:st[k].sec,...(k==='v2'?{suppressed_left:st[k].cut,alias_hits:st[k].alias}:k==='v3'?{suppressed_bearing:st[k].cut}:{}),events:st[k].log.length,ids:[...st[k].ids].sort((a,b)=>a-b)}])),diff_cameras:diffs().map(x=>({id:x.id,km:+x.km.toFixed(3),limit:x.c?.[3]??null,road:x.c?.[7]||'',place:x.c?.[10]||'',v1:x.on[0],v2:x.on[1],v3:x.on[2]})),events:Object.fromEntries(K.map(k=>[k,st[k].log.map(({t,k:cls='',...e})=>({...e,cls,text:t}))]))}
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(o,null,2)],{type:'application/json'}));a.download=`sim_${keep.key}_${o.meta.exported_at.replace(/[:.]/g,'-')}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}

  /* 조작 */
  function play(v){playing=v;last=null;q('#sPlay').innerHTML=icon(v?'pause':'play');q('#sPlay').ariaLabel=v?'일시 정지':'재생';if(!v)for(const k of K)alarm[k].stop()}
  function rateTo(n){mult=n;const b=$(`[data-seg=mult] [data-k="${n}"]`,el),box=b.parentElement;$$('button',box).forEach((x,i)=>{x.ariaSelected=String(x===b);if(x===b)box.style.setProperty('--i',i)})}
  const loop=t=>{if(!alive())return;if(playing){const dt=last==null?0:Math.min(.1,(t-last)/1000);last=t;if(dt)step(dt)}raf=requestAnimationFrame(loop)}
  q('#sPlay').onclick=()=>{if(!playing&&st.v1.d>=track.totalM){fresh();time=0}play(!playing)};q('#sReset').onclick=()=>{play(false);fresh();time=0;drawn=0;settle();paint()};q('#run').onclick=runAll;q('#save').onclick=report
  bindSeg(el,'mult',k=>{mult=base=+k;hot=false});bindSeg(el,'ver',k=>{shown=k;q('.simGrid').dataset.v=k;V[k].map.invalidateSize({animate:false});paint()});bindSeg(el,'auto',k=>{auto=k==='1';if(!auto)manual=sampleTrackAt(track,st.v1.d).isHw?keep.hw:keep.city;cruise();settle();paint()})
  el.addEventListener('change',e=>{const k=e.target.dataset?.k;if(k in keep){keep[k]=e.target.checked;if(!keep.sound)for(const x of K)alarm[x].stop()}})
  el.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.j)jump(st.v1.d+ +b.dataset.j);else if(b.dataset.km)jump(b.dataset.km*1000);else if(b.dataset.c){const [lo,hi]={city:[20,100],hw:[40,160],manual:[20,180]}[b.dataset.c],n=+b.dataset.by;if(b.dataset.c==='manual')manual=Math.min(hi,Math.max(lo,manual+n));else keep[b.dataset.c]=Math.min(hi,Math.max(lo,keep[b.dataset.c]+n));cruise();settle();paint()}})
  const ln=q('#lanes'),at=e=>{const r=$('span',ln).getBoundingClientRect();jump((e.clientX-r.left)/r.width*track.totalM)};ln.onpointerdown=e=>{ln.setPointerCapture(e.pointerId);at(e);ln.onpointermove=at};ln.onpointerup=ln.onpointercancel=()=>{ln.onpointermove=null};ln.onkeydown=e=>{if(/Arrow(Left|Right)/.test(e.key)){e.preventDefault();jump(st.v1.d+(e.key==='ArrowLeft'?-100:100))}}
  const sync=async()=>{const c=await api.speedcam().catch(()=>cfg);if(!alive()||c.rev===cfg.rev)return;cfg=c;conf();open(keep.route,keep.key)}
  q('#cfgBtn').onclick=()=>speedcamSheet(sync);addEventListener('speedcamchange',sync);on(()=>removeEventListener('speedcamchange',sync))
  const themed=()=>{for(const k of K)V[k].c=css(VER[k].c);const d=st.v1.d;open(keep.route,keep.key);jump(d)};addEventListener('themechange',themed);on(()=>removeEventListener('themechange',themed))
  q('#how').onclick=()=>sheet('감지 방식',`<div class="how">${K.map(k=>`<section style="--c:var(${VER[k].c})"><h3><i></i>${VER[k].t}${k==='v3'?'<span class="tag ok">실차 적용</span>':''}</h3>${diagram(k)}<ul>${HOW[k].map(x=>`<li>${x}</li>`).join('')}</ul></section>`).join('')}</div>`,{wide:true})
  q('#pick').onclick=()=>routeSheet(db.routes,keep.key,(r,k)=>open(r,k))
  // 경로 계산이 길어도 화면이 먼저 보이게 한 뒤 시작한다.
  track=buildRouteTrack(keep.route||db.routes[keep.key]);fresh();conf();cruise();await new Promise(r=>setTimeout(r,30));if(!alive())return
  open(keep.route||db.routes[keep.key],keep.key);raf=requestAnimationFrame(loop)
}
function diagram(k){const y=k==='v1',cam=(x,y,c,t)=>`<circle cx="${x}" cy="${y}" r="9" fill="${c}" stroke="#fff" stroke-width="2"/><text x="${x}" y="${y+3.2}">${t}</text>`
  return `<svg class="diagram" viewBox="0 0 260 76" aria-hidden="true"><rect y="10" width="260" height="56" rx="10"/><path class="mid" d="M0 38H260"/>${y?'<path class="fan" d="M36 52 214 14V74Z"/>':'<path class="go" d="M44 52H168"/>'}<path class="me" d="M28 45 44 52 28 59 32 52Z"/>${cam(184,52,'var(--red)','100')}${cam(150,24,y?'var(--amber)':'var(--gray)',y?'100':'')}${y?'':'<path class="no" d="M145 19 155 29M155 19 145 29"/>'}</svg>`}
function routeSheet(routes,now,pick){
  const s=sheet('경로 선택',`<div class="routeList">${Object.entries(routes).map(([k,r])=>`<button data-r="${k}" class="${k===now?'on':''}"><b>${esc(name(r.label))}</b><small>${esc(via(r.label))}</small><span>${num(r.dist_km,1)} km</span></button>`).join('')}</div><h3 class="secH">새 경로</h3><form class="routeForm">${[['a','출발'],['b','도착']].map(([k,t])=>`<div class="search" data-p="${k}">${icon('search')}<input type="search" placeholder="${t}" aria-label="${t}" autocomplete="off"><ul hidden></ul></div>`).join('')}<p role="status"></p><button class="btn pri" disabled>경로 찾기</button></form>`)
  const P={},f=$('form',s.body),go=$('.btn',f),msg=$('p',f),tm={}
  $('.routeList',s.body).onclick=e=>{const b=e.target.closest('button');if(b){s.close();setTimeout(()=>pick(routes[b.dataset.r],b.dataset.r),200)}}
  for(const box of $$('[data-p]',f)){const k=box.dataset.p,i=$('input',box),ul=$('ul',box);let a=[]
    const find=async()=>{const t=i.value.trim();if(t.length<2){ul.hidden=true;return}ul.hidden=false;ul.innerHTML='<li class="none">찾는 중</li>';try{a=await api.place(t);if(i.value.trim()!==t)return;ul.innerHTML=a.map((x,n)=>`<li><button type="button" data-n="${n}"><b>${esc(x.name)}</b><small>${esc(x.address)}</small></button></li>`).join('')||'<li class="none">찾지 못했어요</li>'}catch{ul.innerHTML='<li class="none">검색하지 못했어요</li>'}}
    i.oninput=()=>{P[k]=null;go.disabled=true;clearTimeout(tm[k]);tm[k]=setTimeout(find,350)}
    ul.onclick=e=>{const b=e.target.closest('button');if(!b)return;P[k]=a[b.dataset.n];i.value=P[k].name;ul.hidden=true;go.disabled=!(P.a&&P.b)}}
  f.onsubmit=async e=>{e.preventDefault();if(go.disabled)return;go.disabled=true;msg.textContent='경로를 찾는 중';try{const r=await api.route([P.a.lat,P.a.lon],[P.b.lat,P.b.lon]);if(!r.steps?.length)throw 0;r.label=`${P.a.name} → ${P.b.name}`;s.close();setTimeout(()=>pick(r,'custom'),200)}catch{msg.textContent='경로를 찾지 못했어요';go.disabled=false}}
}
