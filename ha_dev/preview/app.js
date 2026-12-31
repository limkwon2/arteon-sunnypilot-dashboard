import {weather} from './weather.js?v=20261221-7'
import {mountHUD} from './hud.js?v=20261229-cam2'
import {buildReplayCamLookup} from './replay-speedcam.js?v=20261230-p2v6'
import {segmentCache,timeCursor} from './replay-cache.js'
import {setupNav,animateFigures,revealCharts} from './motion.js?v=20261231-flow2'
import {ASSIST_CSS,fetchAssistSummary,getAssistData,renderAssistPanel,mountAssistInteractions,renderDpfPanel,fetchDayInsights,getDayInsights} from './assist-stats.js?v=20261231-dpfslots1'
import {fetchConsumables,saveConsumablesConfig,renderConsumablesCard,renderConsumablesSettings} from './consumables.js?v=20261230-dev1'
import {fetchSpeedcamCfg,saveSpeedcamCfg,renderSpeedcamPopover,overspeedModeFlags} from './speedcam.js?v=20261229-pop1'
import {mountSpeedcamSim,openAllCamsModal} from './sim.js?v=20261230-ai5'
import {fetchAiCandidates,getActiveCandidates,loadCustomCams,renderUnmappedOverlay} from './unmapped_cam.js?v=20261230-ai6'
import marks from './brand.js'
document.querySelectorAll('[data-brand]').forEach(el=>el.src=marks[el.dataset.brand])
import {vehicle} from './vehicle.js?v=20261231-drive2'
const $=s=>document.querySelector(s), icon=n=>'<i data-lucide="'+n+'"></i>',icons=()=>lucide.createIcons()
const names=['차량','여정','리플레이','인사이트','진단'],symbols=['car-front','route','clapperboard','chart-no-axes-combined','activity']
const pages=[...document.querySelectorAll('section')],dialog=$('dialog')
$('nav').innerHTML=names.map((n,i)=>`<button data-go="${i}">${icon(symbols[i])}${n}</button>`).join('')
const glide=setupNav($('nav'))
const params=new URLSearchParams(location.search)
const HA_DEV=params.has('ha'),LIVE_MODE=params.get('mode')==='live',FORCE_EMPTY=params.has('empty'),PARAM_DATE=params.get('date'),NO_MOCK=HA_DEV||LIVE_MODE
let liveState=null
const LIVE_API='/api/sunnypilot_arteon/live/',MEDIA_API='/api/sunnypilot_arteon/media/'
const ARCHIVE='/api/sunnypilot_arteon/archive/'
const today=new Date(Date.now()+32400000).toISOString().slice(0,10)
const tripRequests=new Map()
function dayTrips(day,maxAge=0){
 const cached=tripRequests.get(day)
 if(cached&&(cached.pending||Date.now()-cached.loadedAt<maxAge))return cached.promise
 const entry={pending:true,loadedAt:0}
 tripRequests.set(day,entry)
 if(tripRequests.size>6){
  const oldest=[...tripRequests].find(([key,value])=>key!==day&&!value.pending)
  if(oldest)tripRequests.delete(oldest[0])
 }
 entry.promise=fetch(LIVE_API+'trips.json?day='+encodeURIComponent(day),{credentials:'same-origin',cache:'no-cache'})
  .then(r=>{if(!r.ok)throw Error('Trip data HTTP '+r.status);return r.json()})
  .then(rows=>{entry.pending=false;entry.loadedAt=Date.now();return rows})
  .catch(error=>{if(tripRequests.get(day)===entry)tripRequests.delete(day);throw error})
 return entry.promise
}
const data=LIVE_MODE
 ?await Promise.all([dayTrips(today).catch(()=>[]),{}, {},dayTrips('dates').catch(()=>[])])
 :await Promise.all(['today-trips','today-events','index'].map(k=>fetch((HA_DEV?ARCHIVE+'index/':'')+k+'.json').then(r=>r.ok?r.json():(k==='today-trips'?[]:{})).catch(()=>k==='today-trips'?[]:{})))
const allTrips=(Array.isArray(data[0])?data[0]:[]).map(e=>e?.data||e).filter(t=>t&&t.started_at&&Array.isArray(t.route)&&t.route.length).sort((a,b)=>Date.parse(a.started_at)-Date.parse(b.started_at)),events=data[1]||{},idx=data[2]||{}
const kstDay=t=>new Date(Date.parse(t)+32400000).toISOString().slice(0,10),todayKst=new Date(Date.now()+32400000).toISOString().slice(0,10)
const tripDates=new Set([...(data[3]||[]),...(FORCE_EMPTY?[]:allTrips.map(t=>kstDay(t.started_at))),...(HA_DEV&&FORCE_EMPTY?['2026-12-19','2026-12-30']:[])])
const allDates=[...new Set([todayKst,...(PARAM_DATE?[PARAM_DATE]:[]),...tripDates])].sort().reverse()
let selDate=PARAM_DATE||todayKst,trips=FORCE_EMPTY?[]:(LIVE_MODE?allTrips.filter(t=>kstDay(t.started_at)===selDate):allTrips)
const colors=['#286ef2','#04ae8b','#f49c19','#b570ee','#ee628b','#00a5c8','#8656ec','#f16a37']
const sum=fn=>trips.reduce((a,t)=>a+fn(t),0),km=t=>+(t.distance_m/1000).toFixed(2)
let total=(sum(t=>t.distance_m)/1000).toFixed(1)
const time=t=>new Date(Date.parse(t)+32400000).toISOString().slice(11,16),clock=s=>[Math.floor(s/60),Math.floor(s%60)].map(x=>String(x).padStart(2,'0')).join(':'),dur=s=>Math.floor(s/3600)?Math.floor(s/3600)+'시간 '+Math.floor(s/60%60)+'분':clock(s),pt=p=>[p.latitude,p.longitude]
const coords=t=>{
 const raw=t.route.filter(p=>p&&Number.isFinite(p.latitude)&&Number.isFinite(p.longitude)&&(!LIVE_MODE||(p.latitude>=32&&p.latitude<=40&&p.longitude>=124&&p.longitude<=132)))
 const src=raw.length?raw:t.route
 if(!LIVE_MODE||src.length<2)return src.map(pt)
 const anchor=Math.max(0,src.findIndex(p=>(p.speed_kph||0)>=5))
 const ok=(a,b)=>{
  const dx=(b.latitude-a.latitude)*111320,dy=(b.longitude-a.longitude)*91000,d=Math.hypot(dx,dy)
  const dt=Math.max(.8,Math.abs(Date.parse(b.timestamp)-Date.parse(a.timestamp))/1000||1),v=Math.max(a.speed_kph||0,b.speed_kph||0)/3.6
  return d<=(v<.8?15:Math.max(30,(v*1.8+12)*dt))
 }
 const fwd=[src[anchor]];for(let i=anchor+1;i<src.length;i++)if(ok(fwd.at(-1),src[i]))fwd.push(src[i])
 const bwd=[];let cur=src[anchor];for(let i=anchor-1;i>=0;i--)if(ok(src[i],cur)){bwd.push(src[i]);cur=src[i]}
 return [...bwd.reverse(),...fwd].map(pt)
}
const stepDate=(d,delta)=>{const dt=new Date(d+'T12:00:00Z');dt.setUTCDate(dt.getUTCDate()+delta);return dt.toISOString().slice(0,10)}
const selectDate=()=>(LIVE_MODE||FORCE_EMPTY)?`<div class="dateGroup"><button type="button" class="dateStep" data-step="-1" aria-label="전일">${icon('chevron-left')}</button><button type="button" class="dateTrigger" id="datePick" aria-label="주행 날짜" aria-expanded="false">${icon('calendar')}<span>${selDate.replaceAll('-','.')}${selDate===todayKst?' (오늘)':''}</span>${icon('chevron-down')}</button><button type="button" class="dateStep" data-step="1" aria-label="다음날" ${selDate>=todayKst?'disabled':''}>${icon('chevron-right')}</button></div>`:''
if(!$('#dateNavStyle')){const s=document.createElement('style');s.id='dateNavStyle';s.textContent='.dateGroup{display:inline-flex;align-items:center;gap:4px}.dateStep{display:inline-flex;align-items:center;justify-content:center;width:32px;height:34px;padding:0;border-radius:10px;border:1px solid var(--line);background:var(--glass);color:var(--ink);cursor:pointer;transition:.15s}.dateStep:hover:not(:disabled){border-color:var(--blue);color:var(--blue)}.dateStep:disabled{opacity:.35;cursor:default}.dateStep svg{width:16px;height:16px}';document.head.append(s)}
const selectTrip=()=>`<select aria-label="주행 세션" id="pick">${trips.map((t,i)=>`<option value="${i}" ${i===sel?'selected':''}>세션 ${i+1}  ·  ${time(t.started_at)} – ${time(t.ended_at)}  ·  ${km(t)} km</option>`).join('')}</select>`
const emptyDayLabel=()=>selDate===todayKst?`오늘(${selDate.slice(5).replace('-','.')})`:selDate.replaceAll('-','.')
const hudStandbySvg=()=>`<svg class="spArtSvg" viewBox="0 0 420 220" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="spPathG" x1="0" y1="1" x2="0" y2="0"><stop offset="0%" stop-color="#35ff9e" stop-opacity=".75"/><stop offset="65%" stop-color="#3898ff" stop-opacity=".45"/><stop offset="100%" stop-color="#3898ff" stop-opacity="0"/></linearGradient><linearGradient id="spLaneG" x1="0" y1="1" x2="0" y2="0"><stop offset="0%" stop-color="#9cc6ff" stop-opacity=".45"/><stop offset="100%" stop-color="#9cc6ff" stop-opacity="0"/></linearGradient></defs><path d="M55 220 L178 96 M365 220 L242 96" stroke="url(#spLaneG)" stroke-width="2" stroke-dasharray="8 8" fill="none"/><path d="M120 220 L194 96 M300 220 L226 96" stroke="url(#spLaneG)" stroke-width="2.5" fill="none"/><path d="M158 220 Q206 142 210 96 Q214 142 262 220 Z" fill="url(#spPathG)"/><circle cx="210" cy="96" r="24" fill="none" stroke="rgba(124,247,196,.24)" stroke-width="1.5"/></svg>`
const mapStandbySvg=()=>`<svg class="spArtSvg" viewBox="0 0 420 220" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path d="M40 180 Q130 110 210 132 T380 56" stroke="rgba(40,110,242,.38)" stroke-width="3" stroke-dasharray="7 7" fill="none"/><circle cx="380" cy="56" r="7" fill="#286ef2" fill-opacity=".7"/><circle cx="380" cy="56" r="16" fill="none" stroke="rgba(40,110,242,.28)" stroke-width="2"/></svg>`
const heading=(name,extra='',showDate=true)=>`<div class="split title"><div><div class="kicker">SUNNYPILOT &nbsp; / &nbsp; ${showDate?((LIVE_MODE||FORCE_EMPTY)?selDate:'2026.12.19'):'SETTINGS'}</div><h2>${name}</h2></div><div class="row">${showDate?selectDate():''}${extra}</div></div>`
const rows=obj=>Object.entries(obj).map(([k,v])=>`<div class="data split"><span>${k}</span><b>${v}</b></div>`).join('')
const panel=(title,html)=>`<div class="panel glass"><h3>${title}</h3>${html}</div>`
let sel=LIVE_MODE?Math.max(0,trips.length-1):Math.min(6,Math.max(0,trips.length-1)),insSession=null,page=0,model,map,clean=()=>{}
let navigationRequest=0,garageOverviewPending=false
async function loadTripsForDate(d,maxAge=0){
 const rows=LIVE_MODE?await dayTrips(d,maxAge).catch(()=>[]):(HA_DEV&&d==='2026-12-30'?await fetch('./dev_trips_2026-12-30.json',{cache:'no-cache'}).then(r=>r.ok?r.json():[]).catch(()=>[]):null)
 return (LIVE_MODE||(HA_DEV&&d==='2026-12-30'))?rows.map(e=>e?.data||e).filter(t=>t?.route?.length).sort((a,b)=>Date.parse(a.started_at)-Date.parse(b.started_at)):(HA_DEV&&d==='2026-12-19'?allTrips:[])
}
function applyTripDate(d,datedTrips,refreshGarage=true){
 selDate=d;insSession=null;trips=datedTrips
 total=(sum(t=>t.distance_m)/1000).toFixed(1);sel=Math.max(0,trips.length-1)
 garageOverviewPending=!refreshGarage
 if(refreshGarage){overview();update()}
}
async function setDate(d){
 const request=++navigationRequest
 const datedTrips=await loadTripsForDate(d)
 if(request!==navigationRequest)return
 applyTripDate(d,datedTrips)
 if(page)go(page)
}
function recentParkingDays(today,listed=[]){
 return [...new Set([...tripDates,...listed])].filter(day=>typeof day==='string'&&day<today).sort().reverse()
}
function warmFinalParking(){
 if(!LIVE_MODE||document.hidden)return
 const today=kstDay(new Date().toISOString()),day=recentParkingDays(today)[0]
 if(day&&!tripDates.has(today))void loadTripsForDate(day,120000)
}
async function openFinalParking(){
 if(!LIVE_MODE&&!HA_DEV){go(1,false,true);return}
 const request=++navigationRequest
 const today=kstDay(new Date().toISOString())
 const recentDay=recentParkingDays(today)[0]
 const todayPending=loadTripsForDate(today,30000)
 const datesPending=LIVE_MODE?dayTrips('dates',60000).catch(()=>[]):Promise.resolve([])
 // Start the likely historical request before the current-day lookup completes.
 const recentPending=LIVE_MODE&&recentDay&&!tripDates.has(today)?loadTripsForDate(recentDay,120000):null
 const todayTrips=await todayPending
 if(request!==navigationRequest)return
 if(todayTrips.length){
  tripDates.add(today)
  applyTripDate(today,todayTrips,false)
  go(1,false,true)
  return
 }
 const listed=await datesPending
 if(request!==navigationRequest)return
 const days=Array.isArray(listed)?listed:[]
 days.forEach(day=>tripDates.add(day))
 for(const day of recentParkingDays(today,days)){
  const datedTrips=await (day===recentDay&&recentPending?recentPending:loadTripsForDate(day,120000))
  if(request!==navigationRequest)return
  if(!datedTrips.length)continue
  applyTripDate(day,datedTrips,false)
  go(1,false,true)
  return
 }
 applyTripDate(today,[],false)
 go(1)
}
if(LIVE_MODE){
 warmFinalParking()
 document.addEventListener('visibilitychange',warmFinalParking)
}
const state={light:!LIVE_MODE,drive:false,speed:0,net:'cell4G'},doors={FL:'운전석',FR:'조수석',RL:'뒷좌석 왼쪽',RR:'뒷좌석 오른쪽',boot:'트렁크'}
const opened=()=>Object.keys(doors).filter(k=>state[k]),volts=()=>state.drive?14.32:12.64
window.addEventListener('pagehide',e=>{if(!e.persisted)model?.dispose()})
vehicle($('#car'),state).then(m=>model=m).catch(e=>{$('#car').textContent='WebGL 2를 사용할 수 없습니다. 브라우저의 그래픽 가속을 확인하세요.';console.error(e)})
const theme=()=>{$('#theme').innerHTML=icon(document.documentElement.classList.contains('dark')?'sun':'moon');icons()}
let manualTheme=false
const applyAutoTheme=night=>{if(manualTheme)return;document.documentElement.classList.toggle('dark',!!night);theme()}
const weatherCtrl=weather(state,()=>model?.update(),icon,icons,{live:true,onAutoTheme:applyAutoTheme})
for(const sel of ['#weather','#sunlight']){const el=$(sel);if(el){el.onclick=null;el.style.pointerEvents='none';el.style.cursor='default';el.setAttribute('aria-disabled','true');el.setAttribute('tabindex','-1');el.title=sel==='#weather'?'실시간 날씨':'실시간 낮/밤 자동'}}
$('#reset').onclick=()=>model?.home()
document.documentElement.classList.toggle('dark',localStorage.theme==='dark')
$('#theme').onclick=()=>{manualTheme=true;localStorage.theme=document.documentElement.classList.toggle('dark')?'dark':'light';theme()}
const amps=[40,38,41,35,34,37,28,32,30,31,22,24,21,25,20,27,25,29,22,19,22,15,20,17,19,16]
function update(){
 if(!state.drive)state.op=false
 $('#pilot').hidden=$('#pilotHud').hidden=!state.drive
 $('#garage').classList.toggle('moving',state.drive)
 $('#pilot').classList.toggle('engaged',!!state.op)
 $('#pilot').innerHTML=icon('waypoints')+(state.op?'OP ON':'OP OFF')
 $('#pilot').title=LIVE_MODE?(state.op?'openpilot · 활성':'수동 주행'):'오픈파일럿 시뮬레이션'
 $('#pilotHud').innerHTML='<b>'+state.speed+' <small>km/h</small></b><span>'+(state.op?'openpilot · 활성':'수동 주행')+'</span>'
 $('#pilotHud').classList.toggle('engaged',!!state.op)
 const off=state.net==='오프라인'
 $('#net').innerHTML=`<i class="dot" style="${off?'background:#fb9059':''}"></i>콤마4 <span>${off?'오프라인':'온라인'}</span>${off?'':icon(state.net==='wifi'?'wifi':'signal')+'<span class="networkType"></span>'}`
 const networkType=$('#net .networkType');if(networkType)networkType.textContent=String(state.net).slice(0,32)
 $('#drive').innerHTML=icon(state.drive?'circle-stop':'circle-parking')+(state.drive?'주행 중':'주차 중')
 $('#drive').classList.toggle('active',state.drive)
 $('#doors').hidden=LIVE_MODE
 $('#doors').innerHTML=icon(opened().length?'lock-open':'lock-keyhole')+(opened().length?opened().length+'개 열림':'도어 잠김')
 $('#lights').innerHTML=icon('lightbulb')+'라이트'
 $('#lights').classList.toggle('active',state.light)
 $('#voltage').innerHTML=LIVE_MODE?(liveState?.values?.aux_voltage!=null?Number(liveState.values.aux_voltage).toFixed(2)+'<small>V</small>':'—<small>V</small>'):HA_DEV?'—<small>V</small>':volts().toFixed(2)+'<small>V</small>'
 $('#voltState').textContent=LIVE_MODE?(liveState?.online?(state.drive?'주행 · 충전 중':'주차 · 온라인'):'오프라인 · 마지막 수신'):HA_DEV?'오프라인 · 미수신':(state.drive?'주행 · 충전 중':'주차 · 대기 중')
 $('#dayKm').textContent=(LIVE_MODE?`${selDate.slice(5).replace('-','.')}  +`:'12.19  +')+total+' km'
 if(NO_MOCK){
  const loc=$('.local');if(loc)loc.textContent=LIVE_MODE?'LIVE · ONLINE':'2026.12.19 DEV'
  const fuelBtn=$('aside button:nth-child(1)');if(fuelBtn){const fp=liveState?.values?.fuel_level_pct,fl=liveState?.values?.fuel_liters,b=fuelBtn.querySelector('b'),sm=fuelBtn.querySelector('span>small'),ring=fuelBtn.querySelector('.ring circle:nth-child(2)');if(b)b.innerHTML=(LIVE_MODE&&fp!=null?Math.round(fp):'—')+'<small>%</small>';if(sm)sm.textContent=LIVE_MODE&&fp!=null?(fl!=null?`${Number(fl).toFixed(1)} / 66 L · 디젤`:'디젤 66 L'):'미수신 · 디젤 66 L';if(ring)ring.setAttribute('stroke-dasharray',LIVE_MODE&&fp!=null?`${(Math.max(0,Math.min(100,fp))*2.764).toFixed(1)} 277`:'0 277')}
  const odoBtn=$('aside button:nth-child(3)');if(odoBtn){const b=odoBtn.querySelector('b');if(b)b.innerHTML=(LIVE_MODE&&liveState?.values?.odometer_km!=null?Math.round(liveState.values.odometer_km).toLocaleString():'—')+'<small>km</small>'}
  if(HA_DEV){const netBtn=$('#net');if(netBtn)netBtn.innerHTML='<i class="dot" style="background:#94a3b8"></i>오프라인 <span>기록</span>'}
 }
 if(page===0)animateFigures(pages[0])
 model?.update()
 icons()
 if(page===4)live()
}
function popup(title,html){
 dialog.innerHTML=`<div class="split"><h3>${title}</h3><button aria-label="닫기" id="close">${icon('x')}</button></div>${html}`
 $('#close').onclick=()=>dialog.close();dialog.showModal();icons()
}
function simulate(){
 popup('차량 시뮬레이션',`<small>로컬 미리보기 전용 · 실제 차량에 명령을 보내지 않습니다.</small>
 <div class="data split">콤마4 연결<select id="network">${['cell4G','wifi','오프라인'].map(v=>`<option ${v===state.net?'selected':''}>${v}</option>`).join('')}</select></div>
 <div class="data split">차량 상태<button id="mode">${state.drive?'주차로 전환':'주행으로 전환'}</button></div>
 ${Object.entries(doors).map(([k,n])=>`<div class="data split">${n}<button data-door="${k}" class="${state[k]?'active':''}">${state[k]?'열림':'닫힘'}</button></div>`).join('')}
 <div class="data split">라이트<button id="lamp">${state.light?'켜짐':'꺼짐'}</button></div>`)
 $('#network').onchange=e=>{state.net=e.target.value;update()}
 $('#mode').onclick=()=>{$('#drive').click();simulate()}
 $('#lamp').onclick=()=>{$('#lights').click();simulate()}
 dialog.querySelectorAll('[data-door]').forEach(b=>b.onclick=()=>{let k=b.dataset.door;state.drive=false;state.speed=0;state[k]=!state[k];update();b.textContent=state[k]?'열림':'닫힘';b.classList.toggle('active',state[k])})
}
if(LIVE_MODE){
 $('#settings').hidden=true
 for(const sel of ['#net','#doors','#drive','#lights','#pilot']){const el=$(sel);if(el){el.style.cursor='default';el.style.pointerEvents='none';el.setAttribute('aria-disabled','true')}}
}else{
 $('#settings').onclick=$('#doors').onclick=$('#net').onclick=simulate
 $('#drive').onclick=()=>{state.drive=!state.drive;state.speed=state.drive?78:0;opened().forEach(k=>state[k]=false);update()}
 $('#lights').onclick=()=>{state.light=!state.light;update()}
 $('#pilot').onclick=()=>{state.op=!state.op;update()}
}
let clearMini=()=>{},miniMapRef=null,miniPinRef=null,miniTrailRef=null,liveTrailPts=[],lastGeo={lat:null,lon:null,label:''}
const KAKAO_GEO_KEY='5e66e5803420d62a4c4ab113a796241a'
function getLocPos(){
 const v=liveState?.values||{}
 if(v.latitude!=null&&v.longitude!=null&&Number.isFinite(+v.latitude)&&Number.isFinite(+v.longitude)){
  return [+v.latitude,+v.longitude]
 }
 if(trips.length){const r=coords(trips.at(-1));if(r.length)return r.at(-1)}
 return null
}
function resolveLocAddr(lat,lon){
 if(lastGeo.lat!=null&&Math.hypot((lat-lastGeo.lat)*111320,(lon-lastGeo.lon)*88000)<120)return Promise.resolve(lastGeo.label)
 return fetch(`https://dapi.kakao.com/v2/local/geo/coord2address.json?x=${lon}&y=${lat}`,{headers:{Authorization:'KakaoAK '+KAKAO_GEO_KEY}})
  .then(r=>r.ok?r.json():null)
  .then(d=>{
   const doc=d?.documents?.[0]
   const r=doc?.road_address,a=doc?.address
   const dong=a?.region_3depth_name||''
   const road=r?.road_name||''
   const bldg=r?.building_name||''
   const label=bldg||(dong&&road?`${dong} · ${road}`:(dong||a?.region_2depth_name||`${lat.toFixed(4)}, ${lon.toFixed(4)}`))
   lastGeo={lat,lon,label}
   return label
  }).catch(()=>lastGeo.label||`${lat.toFixed(4)}, ${lon.toFixed(4)}`)
}
function updateLiveLocationCard(){
 const pos=getLocPos()
 const isDrive=!!state.drive
 const lbl=$('#locLabel'),title=$('#locTitle'),sub=$('#locSub')
 if(lbl){
  lbl.innerHTML=isDrive
   ?`<span style="display:inline-flex;align-items:center;gap:5px"><i style="width:8px;height:8px;border-radius:50%;background:#10b981;box-shadow:0 0 8px #10b981;display:inline-block"></i>현위치</span> ${icon('arrow-up-right')}`
   :`${icon('map-pinned')}주차 위치 ${icon('arrow-up-right')}`
  icons()
 }
 if(pos&&miniMapRef&&miniPinRef){
  const [lat,lon]=pos
  miniPinRef.setLatLng([lat,lon])
  miniPinRef.setStyle({fillColor:isDrive?'#10b981':'#1569ef'})
  if(isDrive){
   const prev=liveTrailPts.at(-1)
   if(!prev||Math.hypot((lat-prev[0])*111320,(lon-prev[1])*88000)>5){
    liveTrailPts.push([lat,lon])
    if(liveTrailPts.length>120)liveTrailPts.shift()
    if(miniTrailRef)miniTrailRef.setLatLngs(liveTrailPts)
   }
   miniMapRef.panTo([lat,lon],{animate:true,duration:0.8})
  }else{
   miniMapRef.setView([lat,lon],16,{animate:false})
  }
  resolveLocAddr(lat,lon).then(addr=>{
   if($('#locTitle'))$('#locTitle').textContent=addr
  })
 }else if(pos&&!miniMapRef&&page===0){
  overview();return
 }
 if(sub){
  if(isDrive){
   sub.textContent=`${state.speed} km/h · 실시간 위치 추적 중`
  }else if(trips.length){
   const lt=trips.at(-1)
   sub.textContent=`${time(lt.ended_at)} 주차 · 오늘 ${trips.length}회 · ${total} km`
  }else{
   sub.textContent=pos?`${pos[0].toFixed(4)}, ${pos[1].toFixed(4)} · 주차 중`:'위치 정보 수신 대기 중'
  }
 }
 if(title&&!pos)title.textContent=isDrive?'주행 중':'대기 중'
}
function overview(){
 clearMini();clearMini=()=>{}
 miniMapRef=null;miniPinRef=null;miniTrailRef=null
 const pos=getLocPos(),isDrive=!!state.drive
 const locLabelHtml=isDrive
  ?`<span style="display:inline-flex;align-items:center;gap:5px"><i style="width:8px;height:8px;border-radius:50%;background:#10b981;box-shadow:0 0 8px #10b981;display:inline-block"></i>현위치</span> ${icon('arrow-up-right')}`
  :`${icon('map-pinned')}주차 위치 ${icon('arrow-up-right')}`
 const locTitleInit=lastGeo.label||(pos?`${pos[0].toFixed(4)}, ${pos[1].toFixed(4)}`:(isDrive?'주행 중':'대기 중'))
 const locSubInit=isDrive
  ?`${state.speed} km/h · 실시간 위치 추적 중`
  :(trips.length?`${time(trips.at(-1).ended_at)} 주차 · 오늘 ${trips.length}회 · ${total} km`:(pos?'주차 중 · 위치 확인됨':'위치 정보 수신 대기 중'))
 const locCardHtml=`<button class="glass" id="locCard"><span><label id="locLabel">${locLabelHtml}</label><div class="big" id="locTitle" style="font-size:clamp(18px,2.2vw,24px);line-height:1.25">${locTitleInit}</div><small id="locSub">${locSubInit}</small></span>${pos?'<div class="art" id="miniMap"></div>':`<div class="art">${mapStandbySvg()}</div>`}</button>`

 let tripCardHtml=''
 const ft=trips.length?trips.at(-1):null
 const ftPts=ft?coords(ft):[]
 if(!ft){
  const emptyMsg=(LIVE_MODE||FORCE_EMPTY)?`${emptyDayLabel()} 주행 기록 대기 중`:'수신된 주행 기록이 없습니다.'
  tripCardHtml=`<button class="glass" id="recentTripCard" data-go="1"><span><label>${icon('route')}최근 주행 ${icon('arrow-up-right')}</label><div class="big">대기 중</div><small>${emptyMsg} · 여정 보기</small></span><div class="art">${mapStandbySvg()}</div></button>`
 }else{
  const evCount=(events[ft.id]||[]).length
  tripCardHtml=`<button class="glass" id="recentTripCard"><span><label>${icon('route')}최근 주행 ${icon('arrow-up-right')}</label><div class="big" data-flow-number>${km(ft)}<small>km</small></div><small>${time(ft.started_at)} – ${time(ft.ended_at)} &nbsp; · &nbsp; ${dur(ft.duration_s||0)}${evCount?` &nbsp; · &nbsp; 이벤트 ${evCount}개`:''}</small></span><div class="art" id="recentMiniMap"></div></button>`
 }
 $('#summary').innerHTML=locCardHtml+tripCardHtml
 const cleanups=[]
 if(pos){
  const mini=L.map('miniMap',{preferCanvas:true,attributionControl:false,zoomControl:false,dragging:false,scrollWheelZoom:false,boxZoom:false,doubleClickZoom:false,touchZoom:false,keyboard:false,zoomSnap:.25}).setView(pos,16)
  baseLayer(mini,true)
  miniTrailRef=L.polyline(isDrive?liveTrailPts:[],{weight:3.5,color:'#10b981',opacity:0.85,interactive:false}).addTo(mini)
  miniPinRef=L.circleMarker(pos,{weight:2.5,radius:7,color:'white',fillColor:isDrive?'#10b981':'#1569ef',fillOpacity:1}).addTo(mini)
  miniMapRef=mini
  const miniHost=$('#miniMap'),observer=new ResizeObserver(()=>{if(miniHost.clientWidth){mini.invalidateSize();const p=getLocPos();if(p)mini.setView(p,16,{animate:false})}});observer.observe(miniHost)
  cleanups.push(()=>{observer.disconnect();mini.remove();miniMapRef=null;miniPinRef=null;miniTrailRef=null})
  resolveLocAddr(pos[0],pos[1]).then(addr=>{if($('#locTitle'))$('#locTitle').textContent=addr})
 }
 if(ft&&ftPts.length&&$('#recentMiniMap')){
  const rmini=L.map('recentMiniMap',{preferCanvas:true,attributionControl:false,zoomControl:false,dragging:false,scrollWheelZoom:false,boxZoom:false,doubleClickZoom:false,touchZoom:false,keyboard:false,zoomSnap:.25})
  baseLayer(rmini,true)
  L.polyline(ftPts,{weight:3.5,color:'#38bdf8',opacity:0.9,interactive:false}).addTo(rmini)
  L.circleMarker(ftPts[0],{weight:2,radius:4.5,color:'white',fillColor:'#10b981',fillOpacity:1,interactive:false}).addTo(rmini)
  L.circleMarker(ftPts.at(-1),{weight:2,radius:5.5,color:'white',fillColor:'#1569ef',fillOpacity:1,interactive:false}).addTo(rmini)
  rmini.fitBounds(ftPts,{padding:[14,14]})
  const rHost=$('#recentMiniMap'),rObs=new ResizeObserver(()=>{if(rHost.clientWidth){rmini.invalidateSize();rmini.fitBounds(ftPts,{padding:[14,14]})}});rObs.observe(rHost)
  cleanups.push(()=>{rObs.disconnect();rmini.remove()})
 }
 clearMini=()=>{cleanups.forEach(fn=>{try{fn()}catch{}})}
 if($('#locCard'))$('#locCard').onclick=openFinalParking
 if(ft&&$('#recentTripCard'))$('#recentTripCard').onclick=()=>{sel=trips.length-1;go(1)}
 icons()
}
let calEl=null,calMonth=selDate.slice(0,7)
function closeCalendar(){
 if(calEl){calEl.remove();calEl=null}
 const btn=$('#datePick');if(btn)btn.setAttribute('aria-expanded','false')
}
function openCalendar(trigger){
 if(calEl){closeCalendar();return}
 calMonth=selDate.slice(0,7)
 calEl=document.createElement('div');calEl.id='calPop';calEl.setAttribute('role','dialog');calEl.setAttribute('aria-label','주행 날짜 캘린더')
 document.body.appendChild(calEl)
 trigger.setAttribute('aria-expanded','true')
 const render=()=>{
  if(!calEl)return
  const [yr,mo]=calMonth.split('-').map(Number)
  const firstDow=new Date(yr,mo-1,1).getDay(),daysInMo=new Date(yr,mo,0).getDate()
  let cells=''
  for(let i=0;i<firstDow;i++)cells+='<span></span>'
  for(let d=1;d<=daysInMo;d++){
   const ds=`${yr}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`
   const dow=(firstDow+d-1)%7,hasTrip=tripDates.has(ds),isSel=ds===selDate,isToday=ds===todayKst
   const cls=['calDay',dow===0?'sun':dow===6?'sat':'',hasTrip?'hasTrip':'muted',isToday?'today':'',isSel?'selected':''].filter(Boolean).join(' ')
   cells+=`<button type="button" class="${cls}" data-cal="${ds}"><span>${d}</span>${hasTrip?'<i class="calDot"></i>':''}</button>`
  }
  calEl.innerHTML=`<div class="calHead"><button type="button" class="calNav" data-m="-1" aria-label="이전 달">${icon('chevron-left')}</button><span class="calTitle">${yr}년 ${mo}월</span><button type="button" class="calNav" data-m="1" aria-label="다음 달">${icon('chevron-right')}</button></div><div class="calWeek"><span>일</span><span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span>토</span></div><div class="calGrid">${cells}</div><div class="calFoot"><span class="calLegend"><i class="calDot"></i>주행 기록 있음</span><button type="button" class="calTodayBtn" data-cal="${todayKst}">오늘</button></div>`
  icons()
  calEl.querySelectorAll('.calNav').forEach(b=>b.onclick=ev=>{
   ev.stopPropagation()
   const dt=new Date(yr,mo-1+Number(b.dataset.m),1)
   calMonth=`${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}`;render()
  })
  calEl.querySelectorAll('[data-cal]').forEach(b=>b.onclick=ev=>{
   ev.stopPropagation();const picked=b.dataset.cal;closeCalendar();if(picked&&picked!==selDate)setDate(picked)
  })
 }
 render()
 const r=trigger.getBoundingClientRect(),w=Math.min(308,window.innerWidth-24)
 calEl.style.left=Math.max(12,Math.min(r.right-w,window.innerWidth-w-12))+'px'
 calEl.style.top=Math.min(r.bottom+8,window.innerHeight-340)+'px'
}
document.addEventListener('click',e=>{
 if(calEl&&!calEl.contains(e.target)&&!e.target.closest('.dateTrigger'))closeCalendar()
})
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&calEl)closeCalendar()})
let pageShown=false
function go(n,highlight=n===2&&page===0,finalParking=false){
 navigationRequest++
 const phase=!pageShown?'first':n===page?'refresh':n>page?'next':'prev'
 closeCalendar()
 clean();clean=()=>{};map?.remove();map=null
 if(page!==0)pages[page].replaceChildren()
 page=n
 pages.forEach((p,i)=>p.hidden=n!==i)
 if(n===0&&garageOverviewPending){
  garageOverviewPending=false;overview();update()
 }
 document.querySelectorAll('nav button').forEach((b,i)=>b.classList.toggle('active',i===n))
 if(n===1)journey(finalParking)
 if(n===2)studio(highlight)
 if(n===3)stats(false)
 if(n===4)health()
 if($('#simBtn'))$('#simBtn').classList.toggle('active',n===5)
 if(n===5)simTab()
 document.body.scrollTo?.(0,0);window.scrollTo(0,0);icons()
 glide(pages[n],phase);pageShown=true
}
document.addEventListener('click',e=>{
 let el=e.target.closest('[data-go]');if(el)go(+el.dataset.go)
 let dp=e.target.closest('.dateTrigger');if(dp){e.stopPropagation();openCalendar(dp);return}
 let step=e.target.closest('.dateStep');if(step&&!step.disabled){e.stopPropagation();closeCalendar();const nd=stepDate(selDate,+step.dataset.step);if(nd<=todayKst)setDate(nd);return}
 let cal=e.target.closest('[data-open-cal]');if(cal){e.stopPropagation();openCalendar(pages[page]?.querySelector('.dateTrigger')||cal)}
})
function baseLayer(target,mini=false){
 const credit=L.control.attribution({prefix:false}).addTo(target)
 const layer=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
 attribution:'© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
 maxZoom:19,referrerPolicy:'strict-origin-when-cross-origin',className:'baseLayer'
 })
 let ok=false
 layer.on('tileload',()=>{ok=true;target.getContainer().classList.remove('noTiles')})
 layer.on('tileerror',()=>{if(!ok&&!mini)target.getContainer().classList.add('noTiles')})
 layer.addTo(target)
 return layer
}
function makeMap(id){
 const isTouch=window.matchMedia('(pointer: coarse)').matches||('ontouchstart' in window&&navigator.maxTouchPoints>0)
 map=L.map(id,{attributionControl:false,zoomSnap:.25,maxZoom:19,minZoom:6,scrollWheelZoom:false,dragging:!isTouch,tap:false})
 L.control.scale({imperial:false}).addTo(map)
 baseLayer(map)
 if(isTouch){
  const el=map.getContainer()
  el.style.touchAction='pan-y'
  const hint=document.createElement('div')
  hint.textContent='두 손가락으로 지도를 이동하세요'
  hint.style.cssText='position:absolute;inset:0;z-index:900;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.48);color:#fff;font-size:13px;font-weight:700;pointer-events:none;opacity:0;transition:opacity .22s'
  el.appendChild(hint)
  let ht=0,t1=null
  const showHint=()=>{hint.style.opacity='1';clearTimeout(ht);ht=setTimeout(()=>{hint.style.opacity='0'},1100)}
  el.addEventListener('touchstart',e=>{
   if(e.touches.length>=2){clearTimeout(ht);hint.style.opacity='0';el.style.touchAction='none';map.dragging.enable()}
   else{map.dragging.disable();el.style.touchAction='pan-y';t1={x:e.touches[0].clientX,y:e.touches[0].clientY}}
  },{passive:true})
  el.addEventListener('touchmove',e=>{
   if(e.touches.length===1&&t1){
    const dx=Math.abs(e.touches[0].clientX-t1.x),dy=Math.abs(e.touches[0].clientY-t1.y)
    if(dx>18&&dx>dy*1.2){showHint();t1=null}
   }
  },{passive:true})
  el.addEventListener('touchend',e=>{
   if(e.touches.length<2){map.dragging.disable();el.style.touchAction='pan-y'}
   if(e.touches.length===0)t1=null
  },{passive:true})
 }
}
function pin(pos,text,color,size=28){
 return L.marker(pos,{icon:L.divIcon({className:'',iconSize:[size,size],html:`<div class="pin" style="background:${color};color:white;width:${size}px;height:${size}px">${text}</div>`})}).addTo(map)
}
function journey(finalParking=false){
 if(!trips.length){
  $('#journey').innerHTML=heading('하루 여정')+`<div class="panel glass emptyHero"><div class="emptyVisual">${mapStandbySvg()}</div><div class="kicker">JOURNEY ARCHIVE · ${selDate}</div><h3>기록된 여정이 없습니다</h3><p>${emptyDayLabel()}에는 수신된 주행 세션이 없습니다. 주행이 시작되면 경로와 주차 위치가 자동으로 그려집니다.</p><div class="row wrap">${(LIVE_MODE||FORCE_EMPTY)?`<button class="primary" data-open-cal>${icon('calendar')} 다른 날짜 선택</button>`:''}<button data-go="0">${icon('car-front')} 차량 화면으로</button></div></div>`
  return
 }
 $('#journey').innerHTML=heading('하루 여정',`<button id="aiCandBtn" style="display:none;border-color:rgba(249,115,22,.55);background:rgba(249,115,22,.14);color:#fdba74;font-weight:700">📸 AI 후보</button><button id="openCustomMapBtn" title="전국 단속·커스텀 카메라 OSM 지도">🗺 단속지도</button><button id="all">전체 경로</button><button id="park" aria-pressed="false">${icon('circle-parking')} 최종 주차</button>`)+`
 <div class="cols"><div class="stack"><div id="atlas" class="map"></div><div id="detail" class="panel glass"></div></div>
 <div class="panel glass"><div class="split"><h3>주행 세션 ${trips.length}</h3><b><span data-flow-number>${total}</span> km</b></div>${trips.map((t,i)=>`<button class="entry" data-trip="${i}"><i style="background:${colors[i%colors.length]}"></i>${i+1} &nbsp; ${time(t.started_at)} – ${time(t.ended_at)}<small><span data-flow-number>${km(t)}</span> km</small>${icon('chevron-right')}</button>`).join('')}</div></div>`
 makeMap('atlas')
 const journeyMap=map,routes=trips.map(coords)
 let combinedRoute
 const allRoutePoints=()=>combinedRoute??=routes.flat()
 if(finalParking)map.setView(routes.at(-1).at(-1),17,{animate:false})
 else map.fitBounds(allRoutePoints(),{padding:[35,35],maxZoom:18,animate:false})
 const paths=routes.map((route,i)=>L.polyline(route,{color:colors[i%colors.length],weight:5}).bindTooltip('세션 '+(i+1)).addTo(map).on('click',()=>focus(i)))
 const pins=routes.map((route,i)=>pin(route.at(-1),i===7?'P':i+1,colors[i%colors.length]).on('click',()=>focus(i)))
 const ucJourneyLayer=L.layerGroup().addTo(map)
 if($('#openCustomMapBtn'))$('#openCustomMapBtn').onclick=()=>openAllCamsModal(baseLayer,'all')
 fetchAiCandidates().then(allCands=>{
  if(map!==journeyMap)return
  const refreshUc=()=>{
   if(map!==journeyMap)return
   const act=getActiveCandidates(allCands,selDate)
   const pts=renderUnmappedOverlay(map,ucJourneyLayer,allCands,{dateFilter:selDate,showCandidates:true,showCustom:true,onMutate:refreshUc})
   const ab=$('#aiCandBtn')
   if(ab){
    ab.style.display=act.length?'inline-flex':'none'
    ab.textContent=`📸 AI 미등록 (${act.length})`
    ab.onclick=()=>{if(pts.length)map.fitBounds(pts,{padding:[60,60],maxZoom:13})}
   }
  }
  refreshUc()
 }).catch(()=>{})
 function focus(i,all=false,park=false,viewReady=false){
 sel=i
 const t=trips[i],end=routes[i].at(-1),[y,x]=end
 paths.forEach((l,k)=>l.setStyle({opacity:all||k===i?.95:.22}));paths[i].bringToFront()
 pins.forEach((m,k)=>{m.setOpacity(all||k===i?1:.22);m.setZIndexOffset(k===i?1000:0)})
 const parkButton=$('#park')
 parkButton.classList.toggle('active',park)
 parkButton.setAttribute('aria-pressed',String(park))
 if(!viewReady){
  if(park)map.setView(end,17,{animate:false})
  else map.fitBounds(all?allRoutePoints():routes[i],{padding:[35,35],maxZoom:18,animate:false})
 }
 document.querySelectorAll('[data-trip]').forEach((b,k)=>b.classList.toggle('selected',k===i))
 $('#detail').innerHTML=`<div class="split wrap"><h3>세션 ${i+1} · ${km(t)} km</h3><button class="primary" data-go="2">${icon('play')} 리플레이</button></div>
 <p>${time(t.started_at)} – ${time(t.ended_at)} &nbsp; · &nbsp; ${clock(t.duration_s)} (분:초) &nbsp; · &nbsp; 평균 ${(3.6*t.distance_m/(t.duration_s||1)).toFixed(1)} km/h &nbsp; · &nbsp; 보조 주행 ${t.assist?Math.round(t.assist.assistDurationS/(t.duration_s||1)*100)+'%':'—'}</p>
 <div class="data split wrap"><button id="end">${icon('map-pin')}${i===trips.length-1?'최종 주차':'세션 도착지'} · ${y.toFixed(5)}, ${x.toFixed(5)}</button><div class="row"><a target="_blank" rel="noreferrer" href="https://map.naver.com/v5/search/${y}%2C%20${x}">네이버 지도 ↗</a><a target="_blank" rel="noreferrer" href="https://map.kakao.com/link/map/Arteon,${y},${x}">카카오맵 ↗</a></div></div>${park?(()=>{
  const id=t.id?.slice(0,8)||'',m=idx[id]||{},lp=m.parts?.length?m.parts.at(-1):null,seg=(lp&&typeof lp==='object'?lp.i:lp)??Math.max(0,Math.floor((t.duration_s||0)/60))
  const pfx=LIVE_MODE?MEDIA_API:HA_DEV?ARCHIVE+'media/':'/'
  return `<div id="parkCamCard" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)"><div class="split wrap" style="margin-bottom:8px"><small style="color:var(--muted)">${icon('camera')} 최종 주차 전방 카메라 · ${time(t.ended_at)} (#${seg})</small><div style="display:flex;gap:6px;flex-wrap:wrap"><button id="parkPlay5" type="button" style="font-size:12px;padding:4px 10px">${icon('play')} 마지막 1분</button><button id="parkExpandBtn" type="button" style="font-size:12px;padding:4px 10px" title="사진·영상 크게 보기 및 확대/이동">⛶ 확대</button></div></div><video id="parkVid" playsinline muted preload="metadata" data-src="${pfx}${id}_${seg}.mp4" style="width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:12px;background:#0a1220;display:block;cursor:zoom-in"></video><small id="parkCamStatus" style="display:block;margin-top:6px;color:var(--muted)">마지막 주차 시점 정지 프레임 (클릭 또는 확대 버튼으로 줌 가능)</small></div>`
 })():''}`
 if(park&&$('#parkVid')){
  const pv=$('#parkVid'),id=t.id?.slice(0,8)||'',m=idx[id]||{},lp=m.parts?.length?m.parts.at(-1):null
  let seg=(lp&&typeof lp==='object'?lp.i:lp)??Math.max(0,Math.floor((t.duration_s||0)/60)),triedPrev=false
  const pfx=LIVE_MODE?MEDIA_API:HA_DEV?ARCHIVE+'media/':'/'
  pv.onloadedmetadata=()=>{if(Number.isFinite(pv.duration)&&pv.duration>.2){pv.currentTime=Math.max(0,pv.duration-.15)}}
  pv.onerror=()=>{
   if(!pv.isConnected)return
   if(!triedPrev&&seg>0){triedPrev=true;seg-=1;pv.src=`${pfx}${id}_${seg}.mp4`;pv.load();return}
   if($('#parkCamStatus'))$('#parkCamStatus').textContent='주차 시점 영상이 아직 업로드되지 않았습니다.'
  }
  const loadParkVideo=()=>{if(pv.isConnected&&!pv.getAttribute('src'))pv.src=pv.dataset.src}
  requestAnimationFrame(()=>requestAnimationFrame(loadParkVideo))
  const openParkZoom=(autoPlay=false)=>{
   loadParkVideo()
   const src=pv.currentSrc||pv.getAttribute('src')||pv.dataset.src
   if(!src)return
   document.getElementById('parkZoomModal')?.remove()
   const bd=document.createElement('div')
   bd.id='parkZoomModal'
   bd.style.cssText='position:fixed;inset:0;z-index:20050;background:rgba(2,6,23,.94);backdrop-filter:blur(8px);display:flex;flex-direction:column;color:#f1f5f9;font-family:inherit;user-select:none'
   bd.innerHTML=`
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;background:rgba(15,23,42,.92);border-bottom:1px solid rgba(148,163,184,.2);flex-wrap:wrap">
     <div style="display:flex;align-items:center;gap:8px;font-size:13px;font-weight:700">
      <span>📷 최종 주차 전방 카메라 · ${time(t.ended_at)} (#${seg})</span>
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
    </div>`
   document.body.appendChild(bd)
   const zv=bd.querySelector('#pzVid'),st=bd.querySelector('#pzStage'),sc=bd.querySelector('#pzScrub'),tm=bd.querySelector('#pzTime'),pb=bd.querySelector('#pzPlay'),zb=bd.querySelector('#pzZoomBadge')
   let scale=1,tx=0,ty=0,drag=null,pinch0=null
   const clampPan=()=>{const mx=(st.clientWidth*(scale-1))/2+80,my=(st.clientHeight*(scale-1))/2+80;tx=Math.max(-mx,Math.min(mx,tx));ty=Math.max(-my,Math.min(my,ty))}
   const applyZoom=(ns)=>{scale=Math.max(1,Math.min(5,ns));if(scale<=1.01){scale=1;tx=0;ty=0}else clampPan();zv.style.transform=`translate3d(${tx.toFixed(1)}px,${ty.toFixed(1)}px,0) scale(${scale.toFixed(3)})`;zb.textContent=`${scale.toFixed(1)}x`;st.style.cursor=scale>1?'grab':'default'}
   const syncTm=()=>{const d=Number.isFinite(zv.duration)?zv.duration:0,c=zv.currentTime||0;if(d>0)sc.max=d.toFixed(1);sc.value=c.toFixed(1);tm.textContent=`${c.toFixed(1)}s / ${d.toFixed(1)}s`}
   const initT=Number.isFinite(pv.currentTime)&&pv.currentTime>0?pv.currentTime:0
   zv.onloadedmetadata=()=>{const d=Number.isFinite(zv.duration)?zv.duration:60;zv.currentTime=autoPlay?Math.max(0,d-60):(initT>0?Math.min(initT,d-.05):Math.max(0,d-.15));syncTm();if(autoPlay)zv.play().catch(()=>{})}
   zv.ontimeupdate=syncTm;zv.onseeked=syncTm;zv.onplay=()=>{pb.textContent='⏸ 일시정지'};zv.onpause=()=>{pb.textContent='▶ 재생'}
   pb.onclick=()=>{if(zv.paused)zv.play().catch(()=>{});else zv.pause()}
   sc.oninput=()=>{zv.pause();zv.currentTime=Number(sc.value);syncTm()}
   bd.querySelector('#pzBack5').onclick=()=>{zv.currentTime=Math.max(0,(zv.currentTime||0)-5);syncTm()}
   bd.querySelector('#pzFwd5').onclick=()=>{zv.currentTime=Math.min(zv.duration||60,(zv.currentTime||0)+5);syncTm()}
   bd.querySelector('#pzLast1m').onclick=()=>{zv.currentTime=Math.max(0,(zv.duration||60)-60);zv.play().catch(()=>{})}
   bd.querySelector('#pzParkEnd').onclick=()=>{zv.pause();zv.currentTime=Math.max(0,(zv.duration||60)-.15);syncTm()}
   bd.querySelectorAll('[data-pz]').forEach(b=>b.onclick=()=>applyZoom(Number(b.dataset.pz)))
   bd.querySelector('#pzIn').onclick=()=>applyZoom(scale+0.5)
   bd.querySelector('#pzOut').onclick=()=>applyZoom(scale-0.5)
   st.addEventListener('wheel',e=>{e.preventDefault();applyZoom(scale*(e.deltaY<0?1.18:0.85))},{passive:false})
   st.addEventListener('dblclick',()=>applyZoom(scale>1.2?1:2.2))
   const pts=new Map()
   st.addEventListener('pointerdown',e=>{pts.set(e.pointerId,{x:e.clientX,y:e.clientY});st.setPointerCapture(e.pointerId);if(pts.size===1&&scale>1){drag={x:e.clientX,y:e.clientY,tx,ty};st.style.cursor='grabbing'}else if(pts.size===2){const [a,b]=[...pts.values()];pinch0={d:Math.hypot(a.x-b.x,a.y-b.y),s:scale};drag=null}})
   st.addEventListener('pointermove',e=>{if(!pts.has(e.pointerId))return;pts.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pts.size===2&&pinch0){const [a,b]=[...pts.values()];applyZoom(pinch0.s*(Math.hypot(a.x-b.x,a.y-b.y)/Math.max(10,pinch0.d)))}else if(drag&&scale>1){tx=drag.tx+(e.clientX-drag.x);ty=drag.ty+(e.clientY-drag.y);clampPan();zv.style.transform=`translate3d(${tx.toFixed(1)}px,${ty.toFixed(1)}px,0) scale(${scale.toFixed(3)})`}})
   const endPtr=(e)=>{pts.delete(e.pointerId);if(pts.size<2)pinch0=null;if(pts.size===0){drag=null;st.style.cursor=scale>1?'grab':'default'}}
   st.addEventListener('pointerup',endPtr);st.addEventListener('pointercancel',endPtr)
   const closeZoom=()=>{document.removeEventListener('keydown',onK);if(Number.isFinite(zv.currentTime))try{pv.currentTime=zv.currentTime}catch{};bd.remove()}
   const onK=(e)=>{if(e.key==='Escape')closeZoom()}
   document.addEventListener('keydown',onK)
   bd.querySelector('#pzClose').onclick=closeZoom
  }
  pv.onclick=()=>openParkZoom(false)
  if($('#parkExpandBtn'))$('#parkExpandBtn').onclick=()=>openParkZoom(false)
  if($('#parkPlay5'))$('#parkPlay5').onclick=()=>{loadParkVideo();if(Number.isFinite(pv.duration)){pv.currentTime=Math.max(0,pv.duration-60);pv.play().catch(()=>{})}}
 }
 $('#end').onclick=()=>map.setView(end,17);icons()
 }
 $('#all').onclick=()=>focus(sel,true);$('#park').onclick=()=>focus(trips.length-1,false,true)
 document.querySelectorAll('[data-trip]').forEach(b=>b.onclick=()=>focus(+b.dataset.trip))
 if(finalParking)focus(trips.length-1,false,true,true)
 else focus(sel,true,false,true)
}
const sensors=[['속도','speed','km/h'],['엔진','rpm','rpm'],['터보 부스트','boost_bar','bar'],['DSG','gear',''],['냉각수','coolant_c','°C'],['엔진 오일','oil_c','°C'],['미션 오일','dsg_c','°C'],['횡 G','lat_g','g'],['종 G','lon_g','g'],['DPF 재생 후','dpf','km'],['엔진 부하','load_pct','%'],['엑셀','pedal_pct','%'],['브레이크','brake_pct','%'],['토크','torque_nm','Nm'],['흡기','intake_c','°C'],['순간 연비','fuel_lph','km/L']]
const eventColors={attention:'#f05b78',speed:'#328af6',lane:'#08b899',engage:'#ec9a20'}
function dpfSinceAt(trip,idx,progress){
 const curOdo=Number(liveState?.values?.odometer_km)
 const hist=(liveState?.values?.dpf_history||[]).filter(h=>h&&typeof h.odo_km==='number'&&(!h.date||h.date<=selDate)).sort((a,b)=>a.odo_km-b.odo_km)
 if(!Number.isFinite(curOdo)||!hist.length)return null
 const asDays=getAssistData()?.days||[]
 let afterDayKm=0
 for(const d of asDays){if(d.date>selDate)afterDayKm+=((d.assist_m||0)+(d.manual_m||0))/1000}
 let afterTripKm=0
 for(let k=idx+1;k<trips.length;k++)afterTripKm+=km(trips[k])
 const tripEndOdo=curOdo-afterDayKm-afterTripKm
 const curOdoAt=tripEndOdo-km(trip)*(1-Math.min(1,Math.max(0,progress||0)))
 const regen=[...hist].reverse().find(h=>h.odo_km<=curOdoAt)
 return regen?Math.max(0,Math.round(curOdoAt-regen.odo_km)):null
}
function studio(highlight){
 if(!trips.length){
  const lv=liveState?.values||{}
  const stPill=LIVE_MODE?(liveState?.online?`주차 · 온라인 · ${lv.comma_network_type||'—'}${lv.aux_voltage!=null?' · '+Number(lv.aux_voltage).toFixed(2)+' V':''}`:'콤마4 수신 대기'):(FORCE_EMPTY?`DEV · ${selDate} 빈 날짜 모드`:'STANDBY')
  $('#studio').innerHTML=heading('리플레이 스튜디오')+`<div class="standbyViewport panel glass"><div class="standbyBg">${hudStandbySvg()}</div><div class="standbyTop"><span class="standbyPill">STANDBY · ${selDate}</span><span class="standbyPill ${liveState?.online?'ok':''}">${stPill}</span></div><div class="standbyCenter"><div class="standbyIcon">${icon('clapperboard')}</div><h3>${emptyDayLabel()} 주행 영상이 없습니다</h3><p>주행이 시작되면 1분 단위 qcamera 영상과 20Hz sunnypilot HUD가 자동으로 동기화됩니다.</p><div class="row wrap">${(LIVE_MODE||FORCE_EMPTY)?`<button class="primary" data-open-cal>${icon('calendar')} 주행 날짜 선택</button>`:''}<button data-go="0">${icon('car-front')} 차량으로</button></div></div></div>`
  return
 }
 const t=trips[sel]||trips[0],id=t.id.slice(0,8),m=idx[id]||{parts:[]},duration=t.duration_s||60
 const rawStart=Date.parse(t.started_at)
 const speedTrack=replaySpeedTrack(t.route,rawStart)
 let hudSpeedTrack=buildSpeedTrack([],2)
 const hudSpeedParts=new Map()
 let loadingSpeedHud=false
 const speedOffset=()=>(rawStart-start)/1000
 const missingSpeed=()=>missingSpeedRanges(speedTrack,duration,speedOffset())
 let start=rawStart,syncMae=Infinity
 const at=p=>(Date.parse(p.timestamp)-start)/1000
 let parts=m.parts?.length
  ?m.parts.map(i=>({i,sec:(Date.parse(t.started_at.slice(0,11)+(m.starts?.[i]||'00:00:00')+'+09:00')-start)/1000}))
  :Array.from({length:Math.max(1,Math.ceil(duration/60))},(_,i)=>({i,sec:i*60}))
 if(LIVE_MODE||parts.some((p,k)=>!Number.isFinite(p.sec)||p.sec<-5||p.sec>duration+120||(k>0&&p.sec<=parts[k-1].sec))){
  parts=Array.from({length:Math.max(1,Math.ceil(duration/60))},(_,i)=>({i,sec:i*60}))
 }
 const list=(events[t.id]||[]).map(e=>({...e,pos:(parts[Math.floor(e.sec/120)]?.sec??0)+e.sec%120}))
 const moment=m.jump?parts.find(p=>p.i===m.jump[0]).sec+m.jump[1]:0
 let sec=highlight?moment:0,playing=false,rate=1,key='',last=0,frame=0,alive=true
 $('#studio').innerHTML=heading('리플레이 스튜디오',selectTrip())+`<div class="stack">
 <div class="panel glass stack"><div class="cols"><div id="viewport"><video playsinline muted id="film"></video><canvas id="overlay" width="1052" height="660" aria-label="sunnypilot 기록 HUD"></canvas><div id="pedalHud" style="position:absolute;right:10px;bottom:10px;z-index:4;display:flex;align-items:flex-end;gap:6px;padding:6px 8px;border-radius:10px;background:rgba(8,14,26,.62);border:1px solid rgba(255,255,255,.16);backdrop-filter:blur(8px);pointer-events:none" title="OP 요구 가감속 / 브레이크 / 엑셀 전개량"><div style="display:flex;flex-direction:column;align-items:center;gap:3px;padding-right:6px;border-right:1px solid rgba(255,255,255,.14)"><div style="position:relative;width:8px;height:46px;border-radius:4px;background:rgba(255,255,255,.12);overflow:hidden"><span style="position:absolute;left:0;right:0;top:50%;height:1px;background:rgba(255,255,255,.35)"></span><i id="pedalOpUp" style="position:absolute;left:0;right:0;bottom:50%;height:0%;background:#38bdf8;border-radius:4px 4px 0 0;transition:height .08s linear"></i><i id="pedalOpDn" style="position:absolute;left:0;right:0;top:50%;height:0%;background:#f59e0b;border-radius:0 0 4px 4px;transition:height .08s linear"></i></div><span style="font-size:9px;font-weight:700;color:#7dd3fc;line-height:1">OP</span></div><div style="display:flex;flex-direction:column;align-items:center;gap:3px"><div style="width:8px;height:46px;border-radius:4px;background:rgba(255,255,255,.12);overflow:hidden;display:flex;align-items:flex-end"><i id="pedalBrk" style="display:block;width:100%;height:0%;background:#ef4444;border-radius:4px;transition:height .08s linear"></i></div><span style="font-size:9px;font-weight:700;color:#fca5a5;line-height:1">B</span></div><div style="display:flex;flex-direction:column;align-items:center;gap:3px"><div style="width:8px;height:46px;border-radius:4px;background:rgba(255,255,255,.12);overflow:hidden;display:flex;align-items:flex-end"><i id="pedalGas" style="display:block;width:100%;height:0%;background:#22c55e;border-radius:4px;transition:height .08s linear"></i></div><span style="font-size:9px;font-weight:700;color:#86efac;line-height:1">A</span></div></div><button id="exitFull" aria-label="전체 화면 닫기">${icon("minimize")}</button></div><div id="syncMap" class="map"></div></div>
 <div><div class="split wrap"><b id="stamp"></b><small id="clip"></small><div class="row"><button id="hudToggle" title="sunnypilot 로그 기반 HUD 켜기 / 끄기">HUD</button>${m.jump?'<button id="moment">보조 주행 장면</button>':''}<button id="full" aria-label="영상 전체 화면">${icon('maximize')}</button></div></div>
 <input aria-label="재생 위치" type="range" id="seek" min="0" max="${duration}" step=".1">
 <div class="split wrap"><div class="row"><button id="back">−10초</button><button id="play" class="primary">재생</button><button id="next">+10초</button><select id="rate" aria-label="재생 배속">${[.5,1,2,4,8,16].map(v=>`<option value="${v}" ${v===1?'selected':''}>${v}×</option>`).join('')}</select></div>
 <button id="events">이벤트 ${list.length}개 ${icon('list')}</button></div></div></div>
 ${cockpit(t,speedTrack,duration)}<small>HUD는 영상 프레임에 맞춘 로그 시각화입니다. 지도는 GPS 표본 사이를 보간하며 이벤트 시각은 추정값입니다. 세션 DPF 기록 없음.</small><small class="credit">This project uses software from Haibin Wen and SUNNYPILOT LLC and is licensed under a custom license requiring permission for use.</small></div>`
 makeMap('syncMap')
 $('#trace').onclick=e=>{const r=$('#trace').getBoundingClientRect();seek(duration*(e.clientX-r.left)/r.width)}
 $('#trace').onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();seek(sec+(e.key==='ArrowLeft'?-10:10))}};L.polyline(coords(t),{weight:4,color:colors[sel%colors.length]}).addTo(map)
 map.fitBounds(coords(t),{padding:[20,20],maxZoom:16})
 const pointer=pin(coords(t)[0],'','#1265e9',19)
 let v=$('#film'),standby=null,standbyFile='',activePart=null,pendingOffset=null,lastUI=-Infinity
 let routeCursor=timeCursor(t.route.map(at));const partCursor=timeCursor(parts.map(p=>p.sec))
 const cache=segmentCache(),getJSON=(url)=>cache.get(url)
 const fileOf=p=>id+'_'+p.i,videoUrl=f=>(LIVE_MODE?MEDIA_API:HA_DEV?ARCHIVE+'media/':'/')+f+'.mp4'
 const hudUrl=f=>LIVE_MODE?MEDIA_API+f+'.hud.json':(HA_DEV?ARCHIVE+'hud/':'/hud/')+f+'.json?v=4'
 const ptUrl=f=>MEDIA_API+f+'.pt.json'
 const moveTo=e=>{seek(e.pos-2);play(true)}
 let frameSpeed,frameOpAccel,camLookup=null,camCfgCache=null
 const rebuildCam=()=>{buildReplayCamLookup(t.route,start,camCfgCache||{}).then(fn=>{camLookup=fn}).catch(()=>{})}
 fetchSpeedcamCfg().catch(()=>({})).then(cfg=>{camCfgCache=cfg;rebuildCam()})
 const alignClock=(rows,part=activePart)=>{
  if(!part||speedTrack.count<5||(!LIVE_MODE&&!missingSpeed().length))return
  const baseSec=part.sec||0,samp=[]
  for(let s=2;s<=58;s+=2){const idx=Math.min(rows.length-1,s*20),v=rows[idx]?.[1];if(v!=null&&Number.isFinite(v))samp.push([baseSec+s,v])}
  if(samp.length<15)return
  let vmin=1e9,vmax=-1e9;for(const [,v] of samp){if(v<vmin)vmin=v;if(v>vmax)vmax=v}
  if(vmax-vmin<8)return
  let bestOff=null,bestMae=Infinity
  for(let off=-300;off<=300;off++){let err=0,cnt=0;for(const [vt,hv] of samp){const rv=speedTrack.at(vt+off);if(rv!=null){err+=Math.abs(hv-rv);cnt++}}if(cnt>=15){const mae=err/cnt;if(mae<bestMae){bestMae=mae;bestOff=off}}}
  if(bestOff!==null&&bestMae<3.0&&bestMae<syncMae){
   syncMae=bestMae;const nextStart=rawStart-bestOff*1000
   if(Math.abs(nextStart-start)>1500){
    start=nextStart;routeCursor=timeCursor(t.route.map(at));rebuildCam()
    updateSpeedTrace()
    sync()
    void loadSpeedHud()
   }
  }
 }
 function updateSpeedTrace(){
  const offset=speedOffset()
  const samples=[...hudSpeedParts.values()].flat()
   .filter(([seconds])=>speedTrack.at(seconds-offset)==null)
  hudSpeedTrack=buildSpeedTrack(samples,2)
  const {paths,label}=speedTracePlot(speedTrack,hudSpeedTrack,duration,offset)
  $('#tracePlots').innerHTML=paths
  $('#traceLabel').textContent=label
 }
 async function loadSpeedHud(){
  if(loadingSpeedHud)return
  loadingSpeedHud=true
  try{
   while(alive){
    const missing=missingSpeed()
    const part=parts.find((p,i)=>!hudSpeedParts.has(p.i)&&missing.some(([from,to])=>
     p.sec<to&&(parts[i+1]?.sec??duration)>from))
    if(!part)return
    hudSpeedParts.set(part.i,[])
    const data=await getJSON(hudUrl(fileOf(part))).catch(()=>null)
    if(!alive)break
    const rows=Array.isArray(data)?data:data?.frames
    if(!rows?.length)continue
    hudSpeedParts.set(part.i,hudSpeedSamples(rows,part.sec,duration))
    alignClock(rows,part)
    updateSpeedTrace()
    sync()
   }
  }finally{loadingSpeedHud=false}
 }
 const getCamAt=segT=>camLookup&&activePart?camLookup((activePart.sec||0)+segT):null
 const attachHud=()=>mountHUD(v,$('#overlay'),$('#hudToggle'),(speed,opAccel)=>{frameSpeed=speed;frameOpAccel=opAccel},getJSON,hudUrl,getCamAt,alignClock)
 if(LIVE_MODE&&!getAssistData())fetchAssistSummary().then(()=>{if(page===2)sync(true)})
 let hud=attachHud()
 function discardVideo(video){
   if(!video)return
   video.onloadedmetadata=video.onended=video.onerror=video.onclick=video.oncanplay=null
   video.pause();video.removeAttribute('src');video.load()
 }
 function prepareNext(index){
   const next=parts[index+1]
   if(!next||document.hidden)return
   const file=fileOf(next)
   if(standbyFile===file)return
   discardVideo(standby);standby=document.createElement('video')
   standbyFile=file;standby.preload='auto';standby.muted=true;standby.playsInline=true
   standby.src=videoUrl(file);standby.load()
   cache.get(hudUrl(file)).catch(()=>{})
   if(LIVE_MODE)cache.get(ptUrl(file)).catch(()=>{})
 }
 $('#events').onclick=()=>{
 const names={all:'전체',speed:'속도',attention:'알림',lane:'차선',engage:'OP 전환'}
 popup('주행 이벤트','<div id="filters" class="row wrap"></div><div class="list" id="eventList"></div><small>시각은 추정값입니다. 선택 시 2초 전부터 재생합니다.</small>')
 function filter(type){
 $('#eventList').replaceChildren()
 $('#filters').querySelectorAll('button').forEach(b=>b.classList.toggle('active',b.dataset.type===type))
 for(const e of list){
 if(type!=='all'&&e.type!==type)continue
 const b=document.createElement('button')
 b.className='entry eventRow';b.title='원본 '+e.sec+'초'
 const i=document.createElement('i');i.style.background=eventColors[e.type]
 const time=document.createElement('time');time.textContent=clock(e.pos)
 b.append(i,time,document.createTextNode(e.label))
 b.onclick=()=>{dialog.close();moveTo(e)};$('#eventList').append(b)
 }
 }
 for(const [k,name] of Object.entries(names)){
 const b=document.createElement('button'),n=k==='all'?list.length:list.filter(e=>e.type===k).length
 b.textContent=name+' '+n;b.dataset.type=k;b.disabled=!n;b.onclick=()=>filter(k);$('#filters').append(b)
 }
 filter('all')
 }
 let ptRows=[],ptKey=''
 const loadPt=async file=>{
   ptKey=file;ptRows=[]
   if(!LIVE_MODE)return
   try{const data=await getJSON(ptUrl(file));if(alive&&ptKey===file)ptRows=data.rows||[]}catch{}
 }
 function metadata(){
   if(pendingOffset!==null&&v.readyState>=1){
     const offset=Math.min(pendingOffset,Math.max(0,v.duration-.05))
     pendingOffset=null
     if(Math.abs(v.currentTime-offset)>.02)v.currentTime=offset
   }
   v.playbackRate=rate
   if(playing&&v.paused&&!v.ended)v.play().catch(()=>{})
 }
 function advance(){
   if(!playing)return
   const i=parts.indexOf(activePart)
   if(i+1<parts.length){sec=parts[i+1].sec;sync(true)}
   else{sec=duration;play(false);sync()}
 }
 function sync(force=false){
 const index=partCursor(sec),part=parts[index],offset=Math.max(0,sec-part.sec)
 const file=fileOf(part)
 if(key!==file){
   hud.close()
   const old=v
   v=standbyFile===file?standby:document.createElement('video')
   if(v===standby){standby=null;standbyFile=''}
   v.id='film';v.muted=true;v.playsInline=true;v.preload='auto'
   old.replaceWith(v);discardVideo(old)
   key=file;activePart=part;frameSpeed=null;pendingOffset=offset
   v.onloadedmetadata=metadata;v.oncanplay=metadata;v.onended=advance
   v.onclick=()=>play(!playing)
   v.onerror=()=>{last=performance.now()}
   if(!v.getAttribute('src')){v.src=videoUrl(file);v.load()}
   hud=attachHud();hud.load(file);loadPt(file);metadata()
 }else if(force){pendingOffset=offset;metadata()}
 if(playing&&(rate>=8||offset>=24))prepareNext(index)
 $('#clip').textContent=v.error?'영상 없음 · GPS 재생':'주행 카메라'+' · #'+part.i+' · '+new Date(start+sec*1000+32400000).toISOString().slice(11,19)
 $('#seek').value=sec;$('#stamp').textContent=clock(sec)+' / '+clock(duration)
 const r=t.route,j=routeCursor(sec),k=Math.min(r.length-1,j+1),f=Math.min(1,Math.max(0,(sec-at(r[j]))/(at(r[k])-at(r[j])||1)))
 const mix=(a,b)=>a+(b-a)*f
 const point=pt(r[j]).map((a,i)=>mix(a,pt(r[k])[i]))
 pointer.setLatLng(point)
 if(!map.getBounds().contains(point))map.panTo(point,{animate:false})
 const a=t.session_telemetry?.[j]||{},b=t.session_telemetry?.[k]||a,ptRow=ptRows[Math.min(ptRows.length-1,Math.max(0,Math.round(offset*5)))]
 const curSpd=Number.isFinite(frameSpeed)?frameSpeed:(speedTrack.at(sec-speedOffset())??hudSpeedTrack.at(sec))
 const gasPct=ptRow&&typeof ptRow[4]==='number'?Math.min(100,Math.max(0,Math.round(ptRow[4]))):null
 const brkPct=ptRow&&typeof ptRow[5]==='number'?(ptRow[5]>.3?Math.min(100,Math.round(ptRow[5]/60*100)):0):null
 if($('#pedalGas'))$('#pedalGas').style.height=(gasPct??0)+'%'
 if($('#pedalBrk'))$('#pedalBrk').style.height=(brkPct??0)+'%'
 if($('#pedalOpUp')&&$('#pedalOpDn')){
  const oa=typeof frameOpAccel==='number'?frameOpAccel:0
  $('#pedalOpUp').style.height=(oa>0?Math.min(50,oa/3*50):0)+'%'
  $('#pedalOpDn').style.height=(oa<0?Math.min(50,-oa/3*50):0)+'%'
  $('#pedalOpDn').style.background=oa<-1.5?'#fb7185':'#f59e0b'
 }
 for(const [,s] of sensors){
 const ptVal=ptRow?({rpm:ptRow[1],gear:ptRow[2],boost_bar:ptRow[3],pedal_pct:gasPct,brake_pct:brkPct,fuel_lph:ptRow[6],coolant_c:ptRow[7],oil_c:ptRow[8],dsg_c:ptRow[9],lat_g:ptRow[10],lon_g:ptRow[11],load_pct:ptRow[12],torque_nm:ptRow[13],intake_c:ptRow[14]}[s]):null
 const hasVal=ptVal!=null||(a[s]!=null&&b[s]!=null)
 const lph=s==='fuel_lph'?(ptVal??(hasVal?mix(a[s],b[s]):null)):null
 const dpfKm=s==='dpf'?dpfSinceAt(t,sel,duration?sec/duration:0):null
 const value=s==='dpf'?(dpfKm!=null?String(dpfKm):'—'):s==='gear'?(ptVal??a.gear??'—'):s==='speed'?(curSpd?.toFixed(1)??'—'):s==='fuel_lph'?(lph==null||curSpd==null?'—':curSpd>=5?(lph>.05?Math.min(99.9,curSpd/lph).toFixed(1):'99.9'):'0.0'):ptVal!=null?(typeof ptVal==='number'?ptVal.toFixed(s==='boost_bar'?2:0):ptVal):hasVal?mix(a[s],b[s]).toFixed(s.includes('_g')||s==='boost_bar'?2:0):'—'
 $('#'+s).textContent=value
 }
 instruments(sec/duration)
 }
 function seek(x){sec=Math.min(duration,Math.max(0,x));last=performance.now();sync(true)}
 function play(on){
 if(on&&sec>=duration)seek(0)
 playing=on;last=performance.now();$('#play').textContent=on?'일시 정지':'재생'
 if(!on)v.pause();else{sync();metadata()}
 }
 function tick(now){
 if(!alive)return
 if(playing&&now-lastUI>=1000/(rate>=8?12:20)){
   const dt=Math.min(.3,(now-last)/1000);last=lastUI=now
   if(v.error)sec=Math.min(duration,sec+dt*rate)
   else if(activePart&&pendingOffset===null&&!v.seeking){
     sec=Math.min(duration,activePart.sec+v.currentTime)
   }
   sync();if(sec>=duration)play(false)
 }
 frame=requestAnimationFrame(tick)
 }
 $('#play').onclick=v.onclick=()=>play(!playing);$('#back').onclick=()=>seek(sec-10);$('#next').onclick=()=>seek(sec+10)
 $('#seek').oninput=e=>seek(+e.target.value);$('#rate').onchange=e=>{rate=+e.target.value;v.playbackRate=rate;sync()}
 const full=()=>document.fullscreenElement?document.exitFullscreen():$('#viewport').requestFullscreen?.()
 $('#full').onclick=$('#exitFull').onclick=full
 if(m.jump)$('#moment').onclick=()=>{seek(moment);play(true)}
 const keys=e=>{
 if(dialog.open||e.target.closest('input,select,button,summary,[role=slider]'))return
 if(['Space','ArrowRight','ArrowLeft'].includes(e.code)){e.preventDefault();if(e.code==='Space')play(!playing);else seek(sec+(e.code==='ArrowRight'?10:-10))}
 }
 document.addEventListener('keydown',keys)
 $('#pick').onchange=e=>{sel=+e.target.value;go(2)}
 clean=()=>{alive=false;hud.close();document.removeEventListener("keydown",keys);cancelAnimationFrame(frame);discardVideo(v);discardVideo(standby);cache.close();$('#studio').replaceChildren()}
 sync();void loadSpeedHud();frame=requestAnimationFrame(tick)
}
function dial(k,title,unit){
 return `<div class="meter"><svg viewBox="0 0 120 110"><circle cx="60" cy="60" r="50" pathLength="100"/><circle id="arc-${k}" cx="60" cy="60" r="50" pathLength="100"/></svg><div><b id="${k}"></b><small>${unit}</small></div><label>${title}</label></div>`
}
function read(k,replay){
 const [title,,unit]=sensors.find(a=>a[1]===k)
 const lbl=(replay&&k==='fuel_lph')?'순간 연비':title
 const u=(replay&&k==='fuel_lph')?'km/L':unit
 return `<div class="datum"><small>${lbl}</small><strong><span id="${k}"></span> <small>${u}</small></strong></div>`
}
// GPS speeds normally arrive every 1–2 s. Keep longer gaps out of interpolation.
const MAX_SPEED_GAP_S=5
function replaySpeedTrack(route,start){
 const samples=[]
 for(const p of route){
  const sec=(Date.parse(p?.timestamp)-start)/1000
  const value=p?.speed_kph
  const speed=value==null
   ?(p?.speed_mps!=null&&p.speed_mps!==''?Number(p.speed_mps)*3.6:NaN)
   :(value===''?NaN:Number(value))
  if(Number.isFinite(sec)&&Number.isFinite(speed)&&speed>=0)samples.push([sec,speed])
 }
 return buildSpeedTrack(samples,MAX_SPEED_GAP_S)
}
function hudSpeedSamples(rows,start,duration){
 const seconds=new Map()
 for(const [t,speed] of rows){
  const sec=start+t
  if(Number.isFinite(t)&&Number.isFinite(speed)&&speed>=0&&sec>=0&&sec<=duration){
   const bin=Math.floor(sec)
   if(!seconds.has(bin))seconds.set(bin,[sec,speed])
  }
 }
 return [...seconds.values()]
}
function buildSpeedTrack(input,maxGap){
 const samples=[...new Map(input)].sort((a,b)=>a[0]-b[0])
 const gaps=[]
 const runs=[]
 let peak=null
 for(const sample of samples){
  const previous=runs.at(-1)?.at(-1)
  if(!previous||sample[0]-previous[0]>maxGap){
   if(previous)gaps.push([previous[0],sample[0]])
   runs.push([])
  }
  runs.at(-1).push(sample)
  peak=Math.max(peak??0,sample[1])
 }
 const cursor=timeCursor(samples.map(([sec])=>sec))
 const at=sec=>{
  if(!Number.isFinite(sec))return null
  const i=cursor(sec),before=samples[i],after=samples[i+1]
  if(!before||sec<before[0])return null
  if(sec===before[0])return before[1]
  if(!after||after[0]-before[0]>maxGap)return null
  return before[1]+(after[1]-before[1])*(sec-before[0])/(after[0]-before[0])
 }
 return {runs,gaps,peak,count:samples.length,at}
}
function missingSpeedRanges(gps,duration,offset){
 const available=gps.runs
 const missing=available.length
  ?[[0,available[0][0][0]+offset],
    ...gps.gaps.map(([from,to])=>[from+offset,to+offset]),
    [available.at(-1).at(-1)[0]+offset,duration]]
  :[[0,duration]]
 return missing.map(([from,to])=>[Math.max(0,from),Math.min(duration,to)])
  .filter(([from,to])=>to>from)
}
function speedTracePlot(gps,hud,duration,offset){
 const peak=gps.peak==null&&hud.peak==null?null:Math.max(gps.peak??0,hud.peak??0)
 const paths=[]
 for(const [track,shift,color,fill] of [[gps,offset,'var(--blue)',true],[hud,0,'#22b8cf',false]]){
  for(const run of track.runs){
   const points=run.map(([sec,speed])=>[(sec+shift)/duration*100,94-speed*.83/Math.max(1,peak)*100])
   if(points.length===1){
    const [[x,y]]=points
    paths.push(`<circle cx="${x}" cy="${y}" r=".45" fill="${color}"/>`)
   }else if(points.length>1){
    if(fill)paths.push(`<polygon points="${points[0][0]},100 ${points.join(' ')} ${points.at(-1)[0]},100" fill="url(#blueFill)"/>`)
    paths.push(`<polyline points="${points.join(' ')}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke"/>`)
   }
  }
 }
 const suffix=hud.count?' · HUD 보완 구간':gps.count&&missingSpeedRanges(gps,duration,offset).length?' · GPS 기록 공백':''
 return {paths:paths.join(''),label:peak==null?'속도 기록 없음':`최고 ${peak.toFixed(0)} km/h${suffix}`}
}
function trace(t,speedTrack,duration){
 const {paths,label}=speedTracePlot(speedTrack,buildSpeedTrack([],2),duration,0)
 return `<div class="traceBox"><div class="split"><label>주행 속도</label><small id="traceLabel">${label}</small></div><div id="trace" tabindex="0" role="slider" aria-label="속도 그래프에서 재생 위치 선택" aria-valuemin="0" aria-valuemax="100"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><defs><linearGradient id="blueFill" x2="0" y2="1"><stop stop-color="var(--blue)" stop-opacity=".42"/><stop offset="1" stop-color="var(--blue)" stop-opacity="0"/></linearGradient></defs><g id="tracePlots">${paths}</g></svg><i></i></div><div class="split"><small>${time(t.started_at)}</small><small>${time(t.ended_at)}</small></div></div>`
}
function cockpit(t,speedTrack,duration){
 if(t){
  const miniArc=(k,lbl)=>`<div class="rpMiniArc"><svg viewBox="0 0 84 74"><circle cx="42" cy="42" r="33" pathLength="100"/><circle id="arc-${k}" cx="42" cy="42" r="33" pathLength="100"/></svg><b><span id="${k}">—</span>°C</b><span>${lbl}</span></div>`
  return `<div class="rpCockpit">
  <div class="glass instruments" style="padding-bottom:20px"><div class="meters">${dial('speed','속도','km/h')}${dial('rpm','엔진','rpm')}<div class="gearRead">${read('gear',true)}${read('boost_bar',true)}</div></div>${trace(t,speedTrack,duration)}<div class="gBox"><div class="scope"><i></i></div><div>${read('lat_g',true)}${read('lon_g',true)}</div></div></div>
  <div class="rpGrid">
   <div class="glass rpCard"><h4>유체 온도</h4><div class="rpTempRow">${miniArc('coolant_c','냉각수')}${miniArc('oil_c','엔진오일')}${miniArc('dsg_c','미션오일')}</div></div>
   <div class="glass rpCard"><h4>부하 · 토크 · 흡기</h4>
    <div class="rpMeterRow"><div class="split"><span>엔진 부하</span><b><span id="load_pct">—</span>%</b></div><div class="rpSegBar"><i id="bar-load" style="background:linear-gradient(90deg,#10b981,#f59e0b)"></i></div></div>
    <div class="rpMeterRow"><div class="split"><span>토크</span><b><span id="torque_nm">—</span> Nm</b></div><div class="rpSegBar"><i id="bar-torque" style="background:linear-gradient(90deg,#2563eb,#38bdf8)"></i></div></div>
    <span class="rpIntakePill">흡기 <b><span id="intake_c">—</span>°C</b></span>
   </div>
   <div class="glass rpCard"><h4>연비 · DPF</h4>
    <div class="rpEconDpf">
     <div class="rpSubBox"><small style="color:var(--muted)">순간 연비</small><div class="bigVal"><span id="fuel_lph">—</span> <small>km/L</small></div><div class="rpSegBar"><i id="bar-fuel" style="background:linear-gradient(90deg,#10b981,#34d399)"></i></div></div>
     <div class="rpSubBox dpf"><div class="rpDpfRing"><svg viewBox="0 0 66 66"><circle cx="33" cy="33" r="27" pathLength="100"/><circle id="arc-dpf" cx="33" cy="33" r="27" pathLength="100"/></svg><span id="dpf_pct">—</span></div><small style="color:var(--muted)">DPF 재생 후</small><b style="font-size:13px"><span id="dpf">—</span> km</b></div>
    </div>
   </div>
   <div class="glass rpCard"><h4>페달</h4>
    <div class="rpPedalCols">
     <div class="rpPedalCol"><small>엑셀</small><div class="rpPedalTrack"><i id="bar-pedal" style="background:linear-gradient(180deg,#4ade80,#16a34a)"></i></div><b><span id="pedal_pct">—</span>%</b></div>
     <div class="rpPedalCol"><small>브레이크</small><div class="rpPedalTrack"><i id="bar-brake" style="background:linear-gradient(180deg,#f87171,#dc2626)"></i></div><b><span id="brake_pct">—</span>%</b></div>
    </div>
   </div>
  </div></div>`
 }
 return `<div class="glass instruments"><div class="meters">${dial('speed','속도','km/h')}${dial('rpm','엔진','rpm')}<div class="gearRead">${read('gear',false)}${read('boost_bar',false)}</div></div>
 <div class="thermal"><label>${icon('thermometer')}유체 온도</label><div class="tempRow">${['coolant_c','oil_c','dsg_c'].map(k=>read(k,false)).join('')}</div></div>
 <div class="gBox"><div class="scope"><i></i></div><div>${read('lat_g',false)}${read('lon_g',false)}</div></div>
 <details class="sensors"><summary>센서 상세 <small>부하 · 토크 · 연료 · DPF</small></summary><div class="sensorList">${['load_pct','pedal_pct','torque_nm','intake_c','fuel_lph','dpf'].map(k=>read(k,false)).join('')}</div></details></div>`
}
function instruments(pct){
 for(const [id,max] of [['speed',220],['rpm',6000]]){
  const el=$('#arc-'+id);if(!el)continue
  const value=Number($('#'+id).textContent)
  const x=Number.isFinite(value)?Math.min(1,Math.max(0,value/max)):0
  el.style.strokeDasharray=(x*75)+' 100'
 }
 for(const [id,max] of [['coolant_c',120],['oil_c',130],['dsg_c',120]]){
  const el=$('#arc-'+id);if(!el)continue
  const val=Number($('#'+id)?.textContent)
  const x=Number.isFinite(val)?Math.min(1,Math.max(0,val/max)):0
  el.style.strokeDasharray=(x*75)+' 100'
  el.style.stroke=val>105?'#f59e0b':val>=60?'#04ae8b':'#38bdf8'
 }
 const setW=(sel,val,max)=>{const el=$(sel);if(el)el.style.width=(Number.isFinite(val)?Math.min(100,Math.max(0,val/max*100)):0)+'%'}
 setW('#bar-boost',Number($('#boost_bar')?.textContent),1.8)
 setW('#bar-load',Number($('#load_pct')?.textContent),100)
 setW('#bar-torque',Number($('#torque_nm')?.textContent),400)
 setW('#bar-fuel',Number($('#fuel_lph')?.textContent),30)
 const setH=(sel,val)=>{const el=$(sel);if(el)el.style.height=(Number.isFinite(val)?Math.min(100,Math.max(0,val)):0)+'%'}
 setH('#bar-pedal',Number($('#pedal_pct')?.textContent))
 setH('#bar-brake',Number($('#brake_pct')?.textContent))
 const dpfEl=$('#arc-dpf'),dpfVal=Number($('#dpf')?.textContent)
 if(dpfEl){
  const p=Number.isFinite(dpfVal)?Math.min(100,Math.max(0,Math.round(dpfVal/500*100))):0
  dpfEl.style.strokeDasharray=p+' 100'
  if($('#dpf_pct'))$('#dpf_pct').textContent=Number.isFinite(dpfVal)?p+'%':'—'
 }
 const norm=k=>Math.max(-42,Math.min(42,Number($('#'+k)?.textContent)*80))
 if($('.scope i'))$('.scope i').style.transform='translate('+norm('lat_g')+'px,'+(-norm('lon_g'))+'px)'
 if(pct!==undefined&&$('#trace')){$('#trace i').style.left=pct*100+'%';$('#trace').setAttribute('aria-valuenow',Math.round(pct*100))}
}
function donut(label,sub,items){
 let offset=0
 const arcs=items.map(([,value],i)=>{
  const start=offset
  const length=Math.min(100-start,Math.max(0,Number(value)||0))
  offset+=length
  if(!length)return ''
  const dash=length>=100?'':` stroke-dasharray="${length} ${100-length}" stroke-dashoffset="${-start}"`
  return `<circle cx="50" cy="50" r="45.5" pathLength="100" stroke="${colors[i%colors.length]}"${dash}/>`
 }).join('')
 const ring=`<svg class="pie-ring" viewBox="0 0 100 100" width="100" height="100" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
  <circle cx="50" cy="50" r="41" fill="var(--wash)"/>
  <circle cx="50" cy="50" r="45.5" fill="none" stroke="var(--line)" stroke-width="9"/>
  <g fill="none" stroke-width="9" transform="rotate(-120 50 50)">${arcs}</g>
 </svg>`
 return `<div class="wheelChart"><div class="pie">${ring}<div><b data-flow-number>${label}</b><small>${sub}</small></div></div><div>${items.map(([k,v],i)=>`<div class="split"><span><i style="background:${colors[i%colors.length]}"></i>${k}</span><b data-flow-number>${v.toFixed(1).replace(/\.0$/,'')}%</b></div>`).join('')}</div></div>`
}
let lastDpfMarkup=''
function dpfPanel(){
 lastDpfMarkup=renderDpfPanel(liveState?.values)
 return lastDpfMarkup
}
function stats(motion=true){
 if(LIVE_MODE&&!$('#assistStyle')){const s=document.createElement('style');s.id='assistStyle';s.textContent=ASSIST_CSS;document.head.append(s)}
 if(LIVE_MODE&&!getAssistData())fetchAssistSummary().then(()=>{if(page===3)stats()})
 if(!trips.length){
  $('#stats').innerHTML=heading('주행 인사이트')+`
  <div class="stack"><div class="panel glass emptyHero" style="min-height:200px"><div class="kicker">DRIVING INSIGHTS · ${selDate}</div><h3>${emptyDayLabel()} 주행 통계 대기 중</h3><p>주행이 완료되면 세션별 거리·시간, 보조 주행 비율, DSG 기어 및 엔진 회전수 분포가 자동으로 집계됩니다.</p></div>
  <div class="emptyStatsGrid">
   <div class="panel glass emptyMetric"><h3>주행 보조</h3><div class="ghostRing">— %</div><small>OP / MADS 개입 비율 대기</small><div class="ghostBar"></div></div>
   <div class="panel glass emptyMetric"><h3>연비 · 주행</h3><div class="big">0.0 <small>km</small></div><small>주행 후 평균 속도·거리 집계</small><div class="ghostBar"></div></div>
   <div class="panel glass emptyMetric"><h3>DSG 기어 · RPM</h3><div class="big">—</div><small>실측 CAN 표본 수집 대기</small><div class="ghostBar"></div></div>
  </div>${LIVE_MODE?renderAssistPanel(selDate):''}${(LIVE_MODE||HA_DEV)?dpfPanel():''}</div>`
  if(LIVE_MODE)mountAssistInteractions($('#stats'),selDate,stats)
  icons()
  return
 }
 if(LIVE_MODE&&!getDayInsights(selDate))fetchDayInsights(selDate).then(d=>{if(d&&page===3)stats()})
 if(insSession!=null&&!trips[insSession])insSession=null
 const curTrip=insSession!=null?trips[insSession]:null
 const dayAs=LIVE_MODE?getAssistData()?.days?.find(d=>d.date===selDate):null
 const dayIns=LIVE_MODE?getDayInsights(selDate):null
 const sesIns=curTrip&&dayIns?.sessions?dayIns.sessions.find(s=>s.id===curTrip.id):null
 const actIns=sesIns||dayIns
 const seconds=curTrip?(curTrip.duration_s||0):sum(t=>t.duration_s||0)
 const distKm=curTrip?km(curTrip):Number(total)
 const assist=curTrip?(sesIns?.ratio!=null?seconds*sesIns.ratio:(curTrip.assist?.assistDurationS||0)):(dayAs?.ratio!=null?seconds*dayAs.ratio:sum(t=>t.assist?.assistDurationS||0))
 const ratio=curTrip?(sesIns?.ratio!=null?sesIns.ratio*100:(seconds?assist/seconds*100:0)):(dayAs?.ratio!=null?dayAs.ratio*100:(seconds?assist/seconds*100:0))
 const assistKmVal=curTrip?(sesIns?.assist_m!=null?(sesIns.assist_m/1000).toFixed(1):'0.0'):(dayAs?(dayAs.assist_m/1000).toFixed(1):null)
 const disengVal=curTrip?(sesIns?.disengagements||0):(dayAs?(dayAs.disengagements||0):null)
 const steerOvVal=curTrip?(sesIns?.steer_overrides||0):(dayAs?.steer_overrides!=null?dayAs.steer_overrides:(dayIns?.sessions?dayIns.sessions.reduce((a,s)=>a+(s.steer_overrides||0),0):0))
 const gasOvVal=curTrip?(sesIns?.gas_overrides||0):(dayAs?.gas_overrides!=null?dayAs.gas_overrides:(dayIns?.sessions?dayIns.sessions.reduce((a,s)=>a+(s.gas_overrides||0),0):0))
 const ovRatio=curTrip?(sesIns?.override_ratio||0)*100:(dayAs?.override_ratio!=null?dayAs.override_ratio*100:(seconds&&dayIns?.sessions?dayIns.sessions.reduce((a,s)=>a+(s.override_s||0),0)/seconds*100:0))
 const ovSlice=Math.min(ratio,Math.max(0,ovRatio))
 const pureAssist=Math.max(0,ratio-ovSlice)
 const samples=(curTrip?[curTrip]:trips).flatMap(t=>t.session_telemetry||[]),gears=actIns?.gears?.length?actIns.gears:[...new Set(samples.map(s=>s.gear).filter(Boolean))].sort().map(k=>[k,samples.filter(s=>s.gear===k).length/samples.length*100])
 const top=gears.length?gears.slice().sort((a,b)=>b[1]-a[1])[0][0]:'—'
 const rpmNums=samples.map(s=>s.rpm).filter(x=>typeof x==='number')
 const rpmBuckets=actIns?.rpm_buckets?.length?actIns.rpm_buckets:(rpmNums.length?[
  ['~1,200',Math.round(rpmNums.filter(x=>x<=1200).length/rpmNums.length*100)],
  ['1,200 – 1,800',Math.round(rpmNums.filter(x=>x>1200&&x<=1800).length/rpmNums.length*100)],
  ['1,800 – 2,400',Math.round(rpmNums.filter(x=>x>1800&&x<=2400).length/rpmNums.length*100)],
  ['2,400 이상',Math.round(rpmNums.filter(x=>x>2400).length/rpmNums.length*100)],
 ]:[])
 const econHtml=NO_MOCK
  ?(actIns?.km_per_l!=null?`<div class="glass panel economy"><h3>연비${curTrip?` · 세션 ${insSession+1}`:''}</h3><div class="big" data-flow-number>${actIns.km_per_l.toFixed(1)} <small>km/L</small></div><small>실측 ${actIns.fuel_covered_km} km · ${actIns.fuel_liters} L 소비</small><details><summary>연료 · 공회전 상세</summary>${rows({'연료 차단 비율':(actIns.fuel_cut_pct??0)+'%','공회전 연료 비중':(actIns.idle_pct??0)+'%','집계 거리':actIns.fuel_covered_km+' km','소비 연료':actIns.fuel_liters+' L'})}</details></div>`:`<div class="glass panel economy"><h3>연비${curTrip?` · 세션 ${insSession+1}`:''}</h3><div class="big">— <small>km/L</small></div><small>수신된 주행 기록에 연비 누적값이 없습니다.</small></div>`)
  :`<div class="glass panel economy"><h3>연비 <small>예시</small></h3><div class="big">15.8 <small>km/L</small></div><div class="roads">${icon('waypoints')} 고속도로 <b>18.9</b> ${icon('building-2')} 도심 <b>13.4</b></div><details><summary>연료 · 예열 상세</summary>${rows({'연료 차단 비율':'16.5%','공회전 연료 비중':'6.4%','평균 예열':'8.4분','여름 / 겨울':'5.6분 / 11.2분','관성 주행':'14.2%'})}</details></div>`
 const rpmHtml=NO_MOCK
  ?(rpmBuckets.length?panel('RPM'+(curTrip?` · 세션 ${insSession+1}`:''),'<div class="distribution">'+rpmBuckets.map(([,p],i)=>'<i style="flex:'+Math.max(1,p)+';background:'+colors[i]+'"></i>').join('')+'</div><div class="rpmKey">'+rpmBuckets.map(([k,v],i)=>'<span style="--tone:'+colors[i]+'"><small>'+k+' rpm</small><b>'+v+'%</b></span>').join('')+'</div>'):panel('RPM','<small>표본 없음</small>'))
  :panel('RPM · 예시','<div class="distribution">'+[18,46,27,9].map((p,i)=>'<i style="flex:'+p+';background:'+colors[i]+'"></i>').join('')+'</div><div class="rpmKey">'+[['~1,200',18],['1,200 – 1,800',46],['1,800 – 2,400',27],['2,400 이상',9]].map(([k,v],i)=>'<span style="--tone:'+colors[i]+'"><small>'+k+' rpm</small><b>'+v+'%</b></span>').join('')+'</div>')
 const sesBadge=curTrip?`<div class="row wrap" style="gap:6px"><button id="insAll" class="active" style="font-size:12px;padding:4px 10px">하루 전체 ×</button><button id="insGoTrip" style="font-size:12px;padding:4px 10px">여정 ↗</button></div>`:''
 $('#stats').innerHTML=heading('주행 인사이트','<button data-go="1">하루 여정 보기 ↗</button>')+`
 <div class="report"><div class="glass panel distance"><div class="split wrap"><div><label>${curTrip?`세션 ${insSession+1} 주행 거리 (${time(curTrip.started_at)})`:'하루 주행 거리'}</label><div class="big" data-flow-number>${curTrip?distKm.toFixed(distKm<1?2:1):total}<small>km</small></div></div><div class="row wrap" style="gap:8px">${sesBadge}<div class="switch"><button id="byKm" class="active">거리</button><button id="byMin">시간</button></div></div></div>
 <div id="columns"></div><div class="split wrap foot"><small>세션을 누르면 해당 세션의 인사이트를 표시합니다</small><b>${dur(seconds)} · 평균 ${seconds?(distKm/seconds*3600).toFixed(1):'0.0'} km/h</b></div></div>
 ${panel('주행 보조'+(curTrip?` · 세션 ${insSession+1}`:''),donut(ratio.toFixed(1)+'%','보조 시간 비율',[['보조',pureAssist],['수동',Math.max(0,100-ratio)],['개입',ovSlice]])+rows(assistKmVal!=null?{'보조 거리':assistKmVal+' km','조향 개입':steerOvVal+'회','가속 개입':gasOvVal+'회','해제 횟수':disengVal+'회'}:{'보조 시간':dur(assist),'보조 시작':(curTrip?(curTrip.assist?.engagements||0):sum(t=>t.assist?.engagements||0))+'회'}))}
 ${econHtml}
 ${gears.length?panel('DSG 기어 분포'+(curTrip?` · 세션 ${insSession+1}`:''),donut(top,'최다 표본',gears)):panel('DSG 기어 분포','<small>표본 없음</small>')}
 ${rpmHtml}
 ${LIVE_MODE?renderAssistPanel(selDate):''}${(LIVE_MODE||HA_DEV)?dpfPanel():''}
 </div>`
 if(LIVE_MODE)mountAssistInteractions($('#stats'),selDate,stats)
 if($('#insAll'))$('#insAll').onclick=()=>{insSession=null;stats()}
 if($('#insGoTrip'))$('#insGoTrip').onclick=()=>{sel=insSession;go(1);$('[data-trip="'+sel+'"]')?.click()}
 function chart(minutes,animate=true){
 const arr=trips.map(t=>minutes?t.duration_s/60:km(t))
 $('#columns').innerHTML=arr.map((v,i)=>`<button data-session="${i}" style="${insSession!=null&&insSession!==i?'opacity:.42':''}" title="세션 ${i+1} · ${v.toFixed(2)} ${minutes?'분':'km'}"><b data-flow-number>${v<1?v.toFixed(2):v.toFixed(1)}</b><i style="height:${Math.max(3,125*v/Math.max(...arr))}px;background:linear-gradient(${colors[i%colors.length]},${colors[i%colors.length]}66);${insSession===i?'outline:2px solid #fff;outline-offset:2px':''}"></i><small>${time(trips[i].started_at)}</small></button>`).join('')
 $('#byKm').classList.toggle('active',!minutes);$('#byMin').classList.toggle('active',minutes)
 $('#columns').querySelectorAll('button').forEach(b=>b.onclick=()=>{const idx=+b.dataset.session;insSession=(insSession===idx)?null:idx;stats()})
  if(animate){revealCharts($('#columns').parentElement,0);animateFigures($('#columns'),true)}
 }
 $('#byKm').onclick=()=>chart(false);$('#byMin').onclick=()=>chart(true);chart(false,false)
 if(motion){revealCharts($('#stats'),0);animateFigures($('#stats'),true)}
 icons()
}
let consumablesData=null,conSettingsMode=false
function bindConsumablesCard(){
 const btn=$('#conOpenSettings')
 if(btn)btn.onclick=()=>{conSettingsMode=true;health()}
}
function health(){
 const lv=liveState?.values||{}
 const open=opened(),offline=HA_DEV||(LIVE_MODE?!liveState?.online:state.net==='오프라인')
 const headline=HA_DEV?'오프라인 (2026.12.19 기록)':LIVE_MODE?(liveState?.online?(state.drive?'주행 중':'주차 중 · 온라인'):'오프라인 (수신 대기)'):open.length?'열린 도어 · '+open.map(k=>doors[k]).join(', '):state.drive?'주행 중':'주차 중'
 const fold=(symbol,name,brief,html)=>`<details><summary>${icon(symbol)}${name}<small>${brief}</small></summary>${html}</details>`
 const headActions=HA_DEV?'':LIVE_MODE?'<button class="primary" id="shell">'+icon('terminal')+' 원격 터미널</button>':'<button id="toggle">'+(state.drive?'주차':'주행')+' 모의 전환</button><button class="primary" id="shell">'+icon('terminal')+' 원격 터미널</button>'
 if(conSettingsMode){
  $('#health').innerHTML=heading('차량 진단',headActions)+renderConsumablesSettings(consumablesData,icon)
  if($('#conBack'))$('#conBack').onclick=()=>{conSettingsMode=false;health()}
  if($('#conSave'))$('#conSave').onclick=async()=>{
   const btn=$('#conSave');btn.disabled=true
   const items={}
   document.querySelectorAll('.conSetRow').forEach(row=>{
    const cid=row.dataset.cid
    const odoRaw=row.querySelector('.conOdo').value.trim()
    items[cid]={
     enabled:row.querySelector('.conEn').checked,
     interval_km:Math.max(0,parseInt(row.querySelector('.conKm').value||'0',10)||0),
     interval_months:Math.max(0,parseInt(row.querySelector('.conMo').value||'0',10)||0),
     baseline_odo_km:odoRaw===''?null:Number(odoRaw),
    }
   })
   const res=await saveConsumablesConfig(items)
   consumablesData=res.data
   conSettingsMode=false
   health()
  }
  icons()
  return
 }
 $('#health').innerHTML=heading('차량 진단',headActions)+`
 <div class="stack"><div class="healthHero ${offline||open.length?'warn':''}"><div class="statusIcon">${icon(offline?'wifi-off':open.length?'lock-open':'car-front')}</div><div><div class="kicker">${HA_DEV?'OFFLINE ARCHIVE · 2026.12.19':LIVE_MODE?'LIVE TELEMETRY · CELL/WIFI':'LOCAL SIMULATION'}</div><h2>${headline}</h2><small>${HA_DEV?'실시간 수신 대기 · 12V / DPF 미수신':LIVE_MODE?('콤마4 · '+(lv.comma_network_type||'—')+' · 12V '+(lv.aux_voltage!=null?Number(lv.aux_voltage).toFixed(2)+' V':'—')):'콤마4 · '+state.net+' &nbsp; / &nbsp; 12V 배터리 · '+volts()+' V &nbsp; / &nbsp; DPF 재생 대기'}</small></div></div>
 ${cockpit()}
 <div id="consumablesMount">${consumablesData?renderConsumablesCard(consumablesData,icon):'<div class="glass panel conCard"><small>소모품 교체 주기 불러오는 중…</small></div>'}</div>
 <div class="glass folds">
 ${fold('cpu','ECU 및 차체','MQB · 2.0 TDI',rows(LIVE_MODE?{'플랫폼':'Volkswagen MQB','연료 계통':'디젤 · 66 L','12V 보조배터리':lv.aux_voltage!=null?Number(lv.aux_voltage).toFixed(2)+' V':'—','하향등':state.light?'켜짐':'꺼짐'}:{'플랫폼':'Volkswagen MQB','연료 계통':'디젤 · 66 L','엔진 오일 레벨':NO_MOCK?'—':'62.5%','외기 온도':NO_MOCK?'—':'5 °C','도로 경사':NO_MOCK?'—':'0.4%','12V 보조배터리':HA_DEV?'—':volts()+' V','하향등':NO_MOCK?'—':(state.light?'켜짐':'꺼짐'),'도어 / 트렁크':NO_MOCK?'—':(open.map(k=>doors[k]).join(', ')||'닫힘')}))}
 ${(()=>{
  if(!NO_MOCK)return fold('wind','DPF 재생 이력','재생 후 342 km',rows({'재생 상태':'대기','마지막 재생 후':'342 km','평균 재생 간격':'548 km','평균 소요 시간':'14분','완료율 / 중단':'92% / 1회','12월 06일':'105,020 km · 14분','11월 27일':'104,472 km · 12분'}))
  if(HA_DEV)return fold('wind','DPF 재생 이력','미수신',rows({'재생 상태':'미수신'}))
  const dpfBrief=lv.dpf_regen_active?'재생 진행 중':(lv.dpf_since_regen_km!=null?'재생 후 '+Math.round(lv.dpf_since_regen_km)+' km':'수신 대기')
  const dpfMap={'재생 상태':lv.dpf_regen_active?'재생 중':(lv.dpf_last_regen_odo_km!=null?'대기':'수신 대기'),'마지막 재생 후':lv.dpf_since_regen_km!=null?Math.round(lv.dpf_since_regen_km).toLocaleString()+' km':'—','마지막 재생 ODO':lv.dpf_last_regen_odo_km!=null?Math.round(lv.dpf_last_regen_odo_km).toLocaleString()+' km':'—','평균 재생 간격':lv.dpf_avg_interval_km!=null?Math.round(lv.dpf_avg_interval_km).toLocaleString()+' km':'—','다음 재생 예상':lv.dpf_remaining_km!=null?'약 '+Math.round(lv.dpf_remaining_km).toLocaleString()+' km 후':'—'}
  for(const h of (lv.dpf_history||[])){if(h&&h.date)dpfMap[h.date]=(h.odo_km!=null?Number(h.odo_km).toLocaleString()+' km':'—')+(h.interval_km?' · 간격 '+Number(h.interval_km).toLocaleString()+' km':'')}
  return fold('wind','DPF 재생 이력',dpfBrief,rows(dpfMap))
 })()}
 ${fold('radio','콤마4 장치',HA_DEV?'오프라인':LIVE_MODE?(liveState?.online?(lv.comma_network_type||'온라인'):'오프라인'):state.net,rows({'네트워크':HA_DEV?'미수신':LIVE_MODE?(lv.comma_network_type||'—')+' / '+(lv.comma_network_strength||'—'):state.net,'CPU / GPU':HA_DEV?'미수신':LIVE_MODE?((lv.comma_cpu_temperature_c??'—')+' °C / '+(lv.comma_gpu_temperature_c??'—')+' °C'):'—','메모리 / 저장 공간':HA_DEV?'미수신':LIVE_MODE?((lv.comma_memory_usage_percent??'—')+'% / 여유 '+(lv.comma_storage_free_percent??'—')+'%'):'—','GPS 정확도':HA_DEV?'—':LIVE_MODE?(lv.gps_accuracy_m!=null?lv.gps_accuracy_m+' m':'—'):'3.2 m','Reverse WSS':HA_DEV?'비활성':LIVE_MODE?'HA 원격 터미널 연동':'모의 연결 전용'}))}
 ${fold('history','기록 비교','주행 세션 '+trips.length+'건',trips.length?'<div class="row wrap">'+selectTrip()+'<button data-go="2">세션 텔레메트리 열기 ↗</button></div>':'<div class="row wrap"><small>'+emptyDayLabel()+' 주행 세션 없음</small>'+((LIVE_MODE||FORCE_EMPTY)?'<button data-open-cal>다른 날짜 선택 ↗</button>':'')+'</div>')}
 </div></div>`
 if($('#pick'))$('#pick').onchange=e=>sel=+e.target.value
 if($('#toggle'))$('#toggle').onclick=()=>$('#drive').click()
 if($('#shell'))$('#shell').onclick=()=>LIVE_MODE?window.parent?.postMessage({type:'sp-open-terminal'},'*'):terminal()
 bindConsumablesCard()
 if(!consumablesData){
  fetchConsumables().then(d=>{
   consumablesData=d
   const m=$('#consumablesMount')
   if(m&&page===4&&!conSettingsMode){m.innerHTML=renderConsumablesCard(d,icon);bindConsumablesCard();icons()}
  })
 }
 live();icons()
}
let speedcamData=null,speedcamNotice='',speedcamSync='idle',speedcamSaveSeq=0,speedcamPendingKeys=new Set()
function readSpeedcamForm(){
 const osFlags=overspeedModeFlags($('#scOverspeedMode')?.value||'all')
 const next={
  offset_kph:parseInt($('#scOffset')?.value||'0',10)||0,
  overspeed_margin_kph:parseInt($('#scMargin')?.value||'5',10)||0,
  ...osFlags,
 }
 document.querySelectorAll('.scToggle').forEach(cb=>{next[cb.dataset.key]=cb.checked})
 return next
}
function sameSpeedcamCfg(a,b){
 if(!a||!b)return false
 return Object.keys(a).every(k=>typeof a[k]==='number'?Number(a[k])===Number(b[k]):Boolean(a[k])===Boolean(b[k]))
}
async function commitSpeedcamForm(changedKey=''){
 const seq=++speedcamSaveSeq
 const next=readSpeedcamForm()
 if(changedKey)speedcamPendingKeys.add(changedKey)
 speedcamData={...(speedcamData||{}),...next}
 speedcamSync='pending'
 speedcamNotice='Pending · 콤마4 장치 수신을 기다리는 중입니다...'
 speedcamTab()
 const res=await saveSpeedcamCfg(next)
 if(seq!==speedcamSaveSeq)return
 const targetRev=Number(res?.data?.rev||0)
 if(res.remote){
  for(let i=0;i<60;i++){
   if(seq!==speedcamSaveSeq)return
   const verified=await fetchSpeedcamCfg(true)
   if(seq!==speedcamSaveSeq)return
   const cRev=Number(verified?.comma_synced_rev||0)
   const vRev=Number(verified?.rev||0)
   const acked=targetRev>0?(cRev>=targetRev):(cRev>0&&cRev>=vRev)
   if(acked&&sameSpeedcamCfg(next,verified)){
    speedcamData=verified
    speedcamPendingKeys.clear()
    speedcamSync='synced'
    speedcamNotice='콤마4 반영 완료 ✓'
    speedcamTab()
    return
   }
   await new Promise(r=>setTimeout(r,1500))
  }
 }
 speedcamSync='pending'
 speedcamNotice=res.remote?'Pending · 콤마4 오프라인 또는 응답 대기 중 (연결 시 자동 반영)':'오프라인/임시 저장됨'
 speedcamTab()
}
function speedcamTab(){
 const body=$('#scPopBody');if(!body)return
 body.innerHTML=renderSpeedcamPopover(speedcamData,speedcamNotice,speedcamSync,speedcamPendingKeys)
 body.querySelectorAll('.scPreset').forEach(b=>b.onclick=()=>{
  const v=+b.dataset.off,tid=b.dataset.target||'scOffset'
  if($('#'+tid))$('#'+tid).value=v
  body.querySelectorAll(`.scPreset[data-target="${tid}"]`).forEach(x=>x.classList.toggle('active',+x.dataset.off===v))
  commitSpeedcamForm(tid==='scMargin'?'overspeed_margin_kph':'offset_kph')
 })
 body.querySelectorAll('.scToggle').forEach(cb=>cb.onchange=()=>{
  commitSpeedcamForm(cb.dataset.key)
 })
 if($('#scOffset'))$('#scOffset').onchange=()=>commitSpeedcamForm('offset_kph')
 if($('#scMargin'))$('#scMargin').onchange=()=>commitSpeedcamForm('overspeed_margin_kph')
 if($('#scOverspeedMode'))$('#scOverspeedMode').onchange=()=>commitSpeedcamForm('overspeed_mode')
}
if($('#scPop')){
 const pop=$('#scPop')
 pop.addEventListener('toggle',()=>{
  if(pop.open){
   speedcamTab()
   fetchSpeedcamCfg(true).then(d=>{
    speedcamData=d
    if(Number(d?.comma_synced_rev||0)>=Number(d?.rev||1)){speedcamPendingKeys.clear();speedcamSync='synced'}
    if(pop.open)speedcamTab()
   }).catch(()=>{})
  }
 })
 document.addEventListener('click',e=>{if(pop.open&&!pop.contains(e.target))pop.open=false})
}
if($('#simBtn'))$('#simBtn').onclick=()=>{if($('#scPop'))$('#scPop').open=false;go(page===5?0:5)}

function terminal(){
 popup('콤마4 · Reverse WSS','<small>모의 터미널 · 실제 명령 실행 및 장치 연결 없음</small><pre></pre><form class="row"><input aria-label="모의 명령" type="text" placeholder="help" autocomplete="off"><button>입력</button></form><button style="margin-top:12px" id="stop">Ctrl+C</button>')
 const out=$('pre'),field=$('form input')
 const print=s=>{out.textContent+=s+'\n';out.scrollTop=out.scrollHeight}
 print('LOCAL SIMULATION\nhelp · status · sensors · clear · exit')
 $('form').onsubmit=e=>{e.preventDefault();const s=field.value.trim();field.value='';print('$ '+s)
 if(s==='exit')return dialog.close()
 if(s==='clear'){out.textContent='';return}
 print(s==='status'?'comma4 · '+state.net+' / '+(state.drive?'driving':'parked'):s==='sensors'?'RPM '+$('#rpm').textContent+' · '+volts()+' V':'help · status · sensors · clear · exit')}
 $('#stop').onclick=()=>{field.value='';print('^C')};field.focus()
}
function live(){
 if(page!==4)return
 if(HA_DEV){sensors.forEach(([,k])=>{const el=$('#'+k);if(el)el.textContent='—'});instruments();return}
 if(LIVE_MODE){
  const v=liveState?.values||{},on=!!liveState?.online,fmt=(val,d=0)=>val!=null?Number(val).toFixed(d):'—'
  const mapVals={
   speed:fmt(v.speed_kph,1),rpm:fmt(v.engine_rpm,0),
   boost_bar:v.boost_abs_bar!=null?Math.max(0,Number(v.boost_abs_bar)-1).toFixed(2):'—',
   gear:on?(v.gear??(state.drive?'D':'P')):'—',
   coolant_c:fmt(v.coolant_temp_c,0),oil_c:fmt(v.engine_oil_temp_c,0),dsg_c:fmt(v.dsg_oil_temp_c,0),
   lat_g:fmt(v.lat_g,2),lon_g:fmt(v.lon_g,2),dpf:fmt(v.dpf_since_regen_km,0),
   load_pct:fmt(v.engine_load_pct,0),pedal_pct:fmt(v.pedal_pct,0),torque_nm:fmt(v.engine_torque_nm,0),
   intake_c:fmt(v.intake_temp_c,0),fuel_lph:fmt(v.fuel_rate_lph,1)
  }
  sensors.forEach(([,k])=>{const el=$('#'+k);if(el)el.textContent=mapVals[k]??'—'})
  instruments()
  return
 }
 const f=Math.sin(Date.now()/2100),s=state.drive
 const vals=[s?(78+f*3).toFixed(1):0,s?Math.round(1580+f*95):0,s?(.32+f*.08).toFixed(2):0,s?'D7':'P',90,94,86,s?(f*.05).toFixed(2):0,s?(-f*.07).toFixed(2):0,342,s?36:0,s?12:0,s?165:0,24,s?(4.8+f*.6).toFixed(1):0]
 sensors.forEach(([,k],i)=>$('#'+k).textContent=vals[i]);instruments()
}
let lastWeatherFetch=0,cachedWeather=null
async function syncLiveWeather(){
 const v=liveState?.values||{},lastPt=trips.at(-1)?.route?.at(-1)
 const lat=v.latitude??lastPt?.latitude??35.0185,lon=v.longitude??lastPt?.longitude??126.7905
 const now=Date.now()
 if(!cachedWeather||now-lastWeatherFetch>600000){
  try{
   const res=await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,is_day&timezone=auto`)
   if(res.ok){
    const j=await res.json(),cur=j.current||{},wc=Number(cur.weather_code??0)
    const mode=[71,73,75,77,85,86].includes(wc)?1:([51,53,55,56,57,61,63,65,66,67,80,81,82,95,96,99].includes(wc)?0:2)
    cachedWeather={mode,apiTemp:cur.temperature_2m,isNight:cur.is_day===0}
    lastWeatherFetch=now
   }
  }catch{}
 }
 const tempC=v.outside_temp_c??cachedWeather?.apiTemp??null
 if(cachedWeather||tempC!=null){
  weatherCtrl.setLive({mode:cachedWeather?.mode??2,tempC,isNight:cachedWeather?.isNight??null})
  $('#weather').title='아테온 주차 위치 실시간 날씨'
 }
}
let polling=false,lastVisual=''
async function pollLive(){
 if(!LIVE_MODE||document.hidden||polling)return
 polling=true
 try{
  const st=await fetch(LIVE_API+'state.json',{cache:'no-cache',credentials:'same-origin'}).then(r=>r.ok?r.json():null)
  if(st){
   liveState=st;const v=st.values||{}
   const dpf=page===3?$('#dpfCard'):null
   if(dpf){
    const previous=lastDpfMarkup,next=dpfPanel()
    if(next!==previous)dpf.outerHTML=next
   }
   const visual=JSON.stringify([st.online,v.comma_network_type,v.driving,v.onroad,v.speed_kph,v.enabled,v.low_beam_on,v.fuel_level_pct,v.fuel_liters,v.odometer_km,v.aux_voltage])
   if(page===0)updateLiveLocationCard()
   if(visual===lastVisual){await syncLiveWeather();return}
   lastVisual=visual
   state.net=st.online?(v.comma_network_type==='wifi'?'wifi':(v.comma_network_type||'cell4G')):'오프라인'
   state.drive=!!(st.online&&(v.driving||v.onroad))
   state.speed=state.drive?Math.round(v.speed_kph||0):0
   state.op=!!(state.drive&&v.enabled)
   state.FL=state.FR=state.RL=state.RR=state.boot=false
   state.light=!!(st.online&&v.onroad&&v.low_beam_on)
   update()
   if(page===0)updateLiveLocationCard()
   if(page===4){const h2=$('#health .healthHero h2');if(h2)h2.textContent=liveState?.online?(state.drive?'주행 중':'주차 중 · 온라인'):'오프라인 (수신 대기)'}
  }
   await syncLiveWeather()
 }catch{}finally{polling=false}
}
if(LIVE_MODE){
 pollLive()
 let tickCount=0
 setInterval(()=>{
  tickCount++
  if(page===4||(page===0&&state.drive)||tickCount%3===0)pollLive()
 },3000)
}
setInterval(()=>{
 live()
 if(NO_MOCK)return
 amps.shift();amps.push(Math.round(24+5*Math.sin(Date.now()/2500)+Math.random()*8))
 const d='M'+amps.map((y,i)=>[i*5,y]).join(' L')
 $('#line').setAttribute('d',d);$('#area').setAttribute('d',d+' L125 68H0Z')
},900)
overview();theme();update();go(0);syncLiveWeather()


async function simTab(){
 try{speedcamData=await fetchSpeedcamCfg(true)}catch{}
 const sec=$('#sim')
 sec.innerHTML=heading('과속 단속 주행 시뮬레이션','<span style="display:inline-flex;align-items:center;gap:8px"><span>DB 34,523건</span><button type="button" id="openAllCamsBtn" style="padding:4px 10px;border-radius:9px;border:1px solid rgba(56,189,248,.45);background:rgba(56,189,248,.16);color:#7dd3fc;font-size:12px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;gap:4px">🗺 지도</button></span>',false)+'<div id="simRoot"></div>'
 if($('#openAllCamsBtn'))$('#openAllCamsBtn').onclick=()=>openAllCamsModal(baseLayer)
 clean=await mountSpeedcamSim($('#simRoot'),speedcamData,baseLayer,icons,fetchSpeedcamCfg)
}
;(function(){const car=document.getElementById('car');if(!car)return;let down=null,taps=[];car.addEventListener('pointerdown',e=>{down={x:e.clientX,y:e.clientY}});car.addEventListener('pointerup',e=>{if(!down)return;const dist=Math.hypot(e.clientX-down.x,e.clientY-down.y);down=null;if(dist>10)return;const now=Date.now();taps=taps.filter(t=>now-t<=2000);taps.push(now);if(taps.length>=5){taps=[];try{window.top.history.pushState(null,'','/arteon-live/0');window.top.dispatchEvent(new Event('location-changed'));}catch(_){window.top.location.href='/arteon-live/0';}}});})();
