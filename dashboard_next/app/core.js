// 공통 도구: 데이터 조회, 표기, 아이콘, 지도, 팝업, 게이지
import ICONS from './icons.js'
import {back} from './lib/back.js'
export const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)]
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const icon=(n,c='')=>`<svg class="ic ${c}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]||''}</svg>`
export const calm=()=>matchMedia('(prefers-reduced-motion: reduce)').matches

/* ---------- 표기 ---------- */
export const num=(v,d=0)=>v==null||!Number.isFinite(+v)?'—':(+v).toLocaleString('ko-KR',{minimumFractionDigits:d,maximumFractionDigits:d})
export const km=m=>num(m/1000,1)
export const unit=(v,u)=>`${v}<small>${u}</small>`
const kst=s=>new Date((typeof s==='number'?s:Date.parse(s))+324e5)
export const dayOf=s=>kst(s).toISOString().slice(0,10)
export const today=()=>dayOf(Date.now())
export const hm=s=>kst(s).toISOString().slice(11,16)
export const minutes=s=>{const d=kst(s);return d.getUTCHours()*60+d.getUTCMinutes()+d.getUTCSeconds()/60}
export const WEEK='일월화수목금토'
export const dayLabel=(d,w=true)=>{const x=new Date(d+'T00:00Z');return `${x.getUTCMonth()+1}월 ${x.getUTCDate()}일`+(w?` (${WEEK[x.getUTCDay()]})`:'')}
export const addDay=(d,n)=>new Date(Date.parse(d+'T00:00Z')+n*864e5).toISOString().slice(0,10)
export const dur=s=>{const m=Math.round(s/60),h=Math.floor(m/60);return h?`${h}시간${m%60?` ${m%60}분`:''}`:`${m}분`}
export const clock=s=>{s=Math.max(0,Math.floor(s));const h=Math.floor(s/3600),p=n=>String(n).padStart(2,'0');return (h?h+':':'')+p(Math.floor(s/60)%60)+':'+p(s%60)}
export const ago=s=>{const m=Math.max(0,Math.floor((Date.now()-Date.parse(s))/6e4));return m<60?`${m}분`:m<1440?`${Math.floor(m/60)}시간 ${m%60}분`:`${Math.floor(m/1440)}일 ${Math.floor(m%1440/60)}시간`}

/* ---------- 데이터 ---------- */
// 화면은 아래 함수로만 데이터를 읽는다. 백엔드가 바뀌면 이 부분만 고친다.
const BASE='/api/sunnypilot_arteon/',cache=new Map()
// 용량이 큰 지도 데이터와 3D 모델은 기존 아테온 화면의 파일을 함께 쓴다. 바뀐 파일이 있으면 새로 받는다.
const LIVE='/local/sunnypilot_arteon/preview/',LAB='/local/arteon_card/preview/'
export const SHARED={glb:LIVE+'arteon-lite.glb',cams:LIVE+'kr_speedcams_sim_p2.json',sections:LIVE+'kr_section_paths.json',candidates:LIVE+'prod_cam_candidates.json',camsV1:LAB+'kr_speedcams_sim.json',camsV2:LAB+'kr_speedcams_sim_v2.json',routes:LAB+'sim_default_routes.json'}
export const shared=k=>fetch(SHARED[k],{cache:'no-cache'}).then(r=>{if(!r.ok)throw Error(r.status);return r.json()})
// 로그인 확인 시간이 지나면 카드에 다시 확인해 달라고 한다.
let renewing=null
const renew=()=>parent===window?Promise.resolve(false):renewing||=new Promise(ok=>{
  const end=v=>{removeEventListener('message',on);clearTimeout(t);renewing=null;ok(v)},on=e=>{if(e.source===parent&&e.origin===location.origin&&e.data?.type==='arteon-session')end(true)},t=setTimeout(()=>end(false),6000)
  addEventListener('message',on);parent.postMessage({type:'arteon-session'},location.origin)})
async function call(p,o={}){
  let r=await fetch(BASE+p,{credentials:'same-origin',...o});if(r.status===401&&await renew())r=await fetch(BASE+p,{credentials:'same-origin',...o})
  if(!r.ok)throw Object.assign(Error(r.status),{text:(await r.json().catch(()=>null))?.message});return r.json()
}
async function get(p,age=6e4){
  const hit=cache.get(p);if(hit&&Date.now()-hit.at<age)return hit.v
  const v=call(p);cache.set(p,{v,at:Date.now()});v.catch(()=>cache.delete(p));return v
}
const post=(p,b)=>call(p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).then(r=>{cache.delete(p);return r})
const each=async(a,n,fn)=>{const o=[];let i=0;await Promise.all(Array.from({length:Math.min(n,a.length)},async()=>{while(i<a.length){const k=i++;o[k]=await fn(a[k])}}));return o}
const dayTrips=(d,age)=>get('live/trips.json?day='+d,age).then(a=>a.map(x=>x.data||x).sort((a,b)=>a.started_at<b.started_at?-1:1))

/* 영상이 있는지는 첫 1바이트만 받아 확인한다. */
const found=new Map()
const has=f=>{if(!found.has(f)){const p=fetch(BASE+'media/'+f+'.mp4',{credentials:'same-origin',headers:{Range:'bytes=0-0'}}).then(r=>{r.body?.cancel();if(r.status===401)throw Error(401);return r.ok});found.set(f,p);p.then(v=>{if(!v)setTimeout(()=>found.delete(f),6e4)},()=>found.delete(f))}return found.get(f)}
const parts=t=>each(Array.from({length:Math.max(1,Math.ceil(t.duration_s/60))},(_,i)=>i),12,i=>has(`${t.id.slice(0,8)}_${i}`).then(v=>v?i:-1,()=>-1)).then(a=>({parts:a.filter(i=>i>=0)}))

/* 주행 목록. 경로까지 받으면 크므로 지난 날짜의 요약은 이 기기에 저장한다. 위치는 저장하지 않는다. */
const KEEP='arteon-next-days-1'
// 다음에 열 때 먼저 보여 줄 지난 값. 위치, 문 열림, 주행 여부는 지난 값이 오해를 주므로 저장하지 않는다.
const LAST='arteon-next-last-1',LAST_KEYS=['fuel_level_pct','fuel_liters','odometer_km','aux_voltage','measured_at','dpf_remaining_km','dpf_since_regen_km']
export function saveLast(s){try{if(s?.values)localStorage.setItem(LAST,JSON.stringify(Object.fromEntries(LAST_KEYS.map(k=>[k,s.values[k]]).filter(x=>x[1]!=null))))}catch{}}
export function loadLast(){
  const read=k=>{try{return JSON.parse(localStorage.getItem(k))||null}catch{return null}},v=read(LAST),days=read(KEEP)
  return {live:v&&Object.keys(v).length?{old:true,online:false,values:v}:null,trips:days?Object.values(days).flat().filter(t=>t?.started_at).sort((a,b)=>a.started_at<b.started_at?1:-1):[]}
}
const brief=({route,...t},d)=>({id:t.id,started_at:t.started_at,ended_at:t.ended_at,distance_m:t.distance_m,duration_s:t.duration_s,day:d,points:route?.length||0})
// 차량 탭에 필요한 것만 먼저 받는다: 마지막으로 달린 날의 주행과 최근 날짜들.
const dayList=async()=>(await get('live/trips.json?day=dates')).slice().sort().reverse()
async function recent(){
  const d=(await dayList())[0]
  return d?(await dayTrips(d)).map(t=>brief(t,d)).reverse():[]
}
// 연비는 지난 날짜면 바뀌지 않으므로 이 기기에 저장해 두고 최근 이틀만 새로 받는다.
const ECO='arteon-next-eco-1'
async function economy(early){
  const days=await dayList(),sum=o=>{const a=Object.values(o),l=a.reduce((s,x)=>s+x[1],0);return l?a.reduce((s,x)=>s+x[0],0)/l:null}
  let old={};try{old=JSON.parse(localStorage.getItem(ECO))||{}}catch{}
  const out={};await each(days.slice(0,5),2,async(d)=>{
    if(old[d]&&d<days[1]&&d!==today()){out[d]=old[d];return}
    const x=await get('live/day_insights.json?day='+d,3e5).catch(()=>null);if(x)out[d]=[x.km_per_l&&x.fuel_liters?x.fuel_covered_km:0,x.km_per_l&&x.fuel_liters||0];
    // 짧은 주행만으로는 연비가 크게 치우친다. 3L 넘게 모이면 먼저 보여 준다.
    if(Object.values(out).reduce((s,x)=>s+x[1],0)>=3)early?.(sum(out))})
  try{localStorage.setItem(ECO,JSON.stringify(out))}catch{}
  return sum(out)
}
async function trips(){
  const dates=(await get('live/trips.json?day=dates')).sort().reverse();let old={};try{old=JSON.parse(localStorage.getItem(KEEP))||{}}catch{}
  const fresh=new Set([...dates.slice(0,2),today()]),out={}
  await each(dates,4,async d=>{
    if(old[d]?.length&&!fresh.has(d)){out[d]=old[d];return}
    const a=await dayTrips(d)
    out[d]=await Promise.all(a.map(async t=>({...brief(t,d),video:await has(`${t.id.slice(0,8)}_${Math.floor(t.duration_s/120)}`).catch(()=>false)})))})
  try{localStorage.setItem(KEEP,JSON.stringify(out))}catch{}
  return dates.flatMap(d=>out[d]||[]).sort((a,b)=>a.started_at<b.started_at?1:-1)
}

/* 주소와 경로 찾기는 기존 아테온 화면의 카카오 지도 설정을 함께 쓴다. */
let key=null
const kakao=async u=>{key||=fetch(LIVE+'app.js').then(r=>r.text()).then(s=>/KAKAO_GEO_KEY='([^']+)'/.exec(s)?.[1]);const k=await key.catch(()=>null);if(!k){key=null;throw Error('key')}
  const r=await fetch(u,{headers:{Authorization:'KakaoAK '+k},signal:AbortSignal.timeout(9000)});if(!r.ok)throw Error(r.status);return r.json()}
const memo=new Map(),once=(k,fn)=>{if(!memo.has(k)){const p=fn();memo.set(k,p);p.catch(()=>memo.delete(k))}return memo.get(k)}
const HW=n=>/고속도로|고속국도/.test(n)
async function route(a,b){ // 카카오내비가 안 되면 OSRM을 쓴다. 좌표는 [위도,경도]
  try{const r=(await kakao(`https://apis-navi.kakaomobility.com/v1/directions?origin=${a[1]},${a[0]}&destination=${b[1]},${b[0]}&priority=RECOMMEND`)).routes?.[0],steps=[]
    for(const s of r.sections)for(const d of s.roads||[]){const p=[],n=(d.name||'').trim();for(let i=0;i+1<d.vertexes.length;i+=2)p.push([d.vertexes[i+1],d.vertexes[i]]);if(p.length>1)steps.push([n,HW(n)||+d.traffic_speed>=80?1:0,p])}
    if(steps.length)return {dist_km:Math.round(r.summary.distance/100)/10,steps}}catch{}
  const d=(await (await fetch(`https://router.project-osrm.org/route/v1/driving/${a[1]},${a[0]};${b[1]},${b[0]}?overview=false&geometries=geojson&steps=true`,{signal:AbortSignal.timeout(12000)})).json()).routes[0]
  return {dist_km:Math.round(d.distance/100)/10,steps:d.legs.flatMap(l=>l.steps.map(s=>[(s.name||'').trim(),HW(s.name||'')||s.distance/Math.max(.1,s.duration)*3.6>=80?1:0,s.geometry.coordinates.map(([o,l])=>[l,o])]))}
}
// 가람시 새솔동 한빛로 12 같은 모양. 카카오는 시·도를 줄여서 주고 도로명 주소에서 동을 뺀다.
const SIDO={경기:'경기도',서울:'서울특별시',인천:'인천광역시',부산:'부산광역시',대구:'대구광역시',광주:'광주광역시',대전:'대전광역시',울산:'울산광역시',충북:'충청북도',충남:'충청남도',전남:'전라남도',경북:'경상북도',경남:'경상남도'}
const roadName=(r,b)=>{const x=r||b,no=r?[r.main_building_no,r.sub_building_no].filter(Boolean).join('-'):[b.main_address_no,b.sub_address_no].filter(Boolean).join('-')
  return [SIDO[x.region_1depth_name]||x.region_1depth_name,x.region_2depth_name,r?.region_3depth_name||b?.region_3depth_name,r?.road_name,no].filter(Boolean).join(' ')}
export const api={
  state:()=>get('live/state.json',0),
  trips,recent,economy,day:d=>dayTrips(d),parts,
  insights:d=>get('live/day_insights.json?day='+d,3e5),
  summary:()=>get('live/assist_summary.json',3e5),
  consumables:age=>get('consumables',age),saveConsumables:b=>post('consumables',b),
  speedcam:()=>get('speedcam_config',0),saveSpeedcam:b=>post('speedcam_config',b),
  cams:()=>get('custom_cams',0),saveCams:b=>post('custom_cams',b),
  candidates:()=>shared('candidates'),
  address:(a,o)=>once(`a${a.toFixed(4)},${o.toFixed(4)}`,async()=>{const d=(await kakao(`https://dapi.kakao.com/v2/local/geo/coord2address.json?x=${o}&y=${a}`)).documents?.[0],r=d?.road_address,b=d?.address
    return r||b?{name:r?.building_name||[r?.road_name,r?.main_building_no].filter(Boolean).join(' ')||b.address_name,address:r?.address_name||b.address_name,road:roadName(r,b)}:{}}),
  place:q=>once('p'+q,async()=>((await kakao('https://dapi.kakao.com/v2/local/search/keyword.json?size=7&query='+encodeURIComponent(q))).documents||[]).map(d=>({name:d.place_name,address:d.road_address_name||d.address_name,lat:+d.y,lon:+d.x}))),
  route:(a,b)=>once(`r${a}>${b}`,()=>route(a,b)),
  media:f=>BASE+'media/'+f
}
// 여러 화면이 함께 쓰는 현재 상태
// 새 화면이 기본이다. 처음 만든 운영 화면은 숨겨 두고 env=prod로만 연다.
export const isPreview=new URLSearchParams(location.search).has('preview')
export const isDev=()=>new URLSearchParams(location.search).get('env')!=='prod'
export const S={dev:isDev(),live:null,day:null,trip:null,trips:[],got:{live:false,recent:false,trips:false}}

/* ---------- 지도 ---------- */
const touch=matchMedia('(pointer:coarse)').matches
export function makeMap(el,o={}){
  const still=o.still
  const m=L.map(el,{zoomControl:false,attributionControl:!still,dragging:!still&&!touch,touchZoom:!still,scrollWheelZoom:!still,doubleClickZoom:!still,boxZoom:!still,keyboard:!still,zoomSnap:.25,...o.leaflet})
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap',className:'tiles',referrerPolicy:'strict-origin-when-cross-origin'}).addTo(m)
  if(!still){m.attributionControl.setPrefix(false);L.control.zoom({position:'topright',zoomInTitle:'확대',zoomOutTitle:'축소'}).addTo(m)}
  const ro=new ResizeObserver(()=>{if(el.clientWidth){m.invalidateSize({animate:false});o.fit?.(m)}});ro.observe(el)
  const off=m.remove.bind(m);m.remove=()=>{ro.disconnect();off()}
  return m
}
export const pts=t=>(t.route||[]).filter(p=>Number.isFinite(p.latitude)&&Number.isFinite(p.longitude)).map(p=>[p.latitude,p.longitude])
export const css=v=>getComputedStyle(document.documentElement).getPropertyValue(v).trim()
export const dot=(p,c,r=6)=>L.circleMarker(p,{radius:r,weight:2.5,color:'#fff',fillColor:c,fillOpacity:1,interactive:false})

/* ---------- 팝업 ---------- */
export function sheet(title,html,{wide=false,side=false,onClose}={}){
  const d=document.createElement('dialog');d.className='sheet'+(wide?' wide':'')+(side?' side':'')
  d.innerHTML=`<div class="sheetIn"><header><h2>${title}</h2><button class="round" data-close aria-label="닫기">${icon('x')}</button></header><div class="sheetBody">${html}</div></div>`
  document.body.append(d)
  let shut=false
  const close=()=>{if(shut)return;shut=true;d.classList.add('out');const end=()=>{d.close();d.remove();onClose?.()};calm()?end():setTimeout(end,180)}
  d.addEventListener('cancel',e=>{e.preventDefault();close()})
  d.addEventListener('pointerdown',e=>{if(e.target===d)d.dataset.down='1';else delete d.dataset.down})
  d.addEventListener('click',e=>{if(e.target===d&&d.dataset.down||e.target.closest('[data-close]'))close()})
  d.showModal();back.dialog(d);return {el:d,body:$('.sheetBody',d),close}
}

/* ---------- 선택 알약 ---------- */
export const seg=(name,items,on)=>`<div class="seg" role="tablist" data-seg="${name}" style="--n:${items.length};--i:${Math.max(0,items.findIndex(x=>x[0]===on))}"><i></i>${items.map(([k,t])=>`<button role="tab" data-k="${k}" aria-selected="${k===on}">${t}</button>`).join('')}</div>`
export const bindSeg=(root,name,fn)=>{const s=$(`[data-seg="${name}"]`,root);if(!s)return;s.onclick=e=>{const b=e.target.closest('button');if(!b||b.ariaSelected==='true')return;const all=$$('button',s);all.forEach(x=>x.ariaSelected=String(x===b));s.style.setProperty('--i',all.indexOf(b));fn(b.dataset.k)}}

/* ---------- 게이지 ---------- */
// 숫자와 단위를 합친 영역의 중심이 원의 중심에 오도록 실제 글자 높이를 재서 놓는다.
const cx2=document.createElement('canvas').getContext('2d')
const ink=(s,size,w)=>{cx2.font=`${w} ${size}px Pretendard`;const m=cx2.measureText(s);return [m.actualBoundingBoxAscent,m.actualBoundingBoxDescent]}
export function center(cx,cy,big,small,{b=30,s=12,gap=7,top=false}={}){
  const w=(ink(big,b,700),cx2.measureText(big).width);if(w>66)b*=66/w
  const [ba,bd]=ink(big,b,700),[sa,sd]=ink(small,s,500),h=ba+bd+gap+sa+sd,y=cy-h/2
  const Y=top?[y+sa+sd+gap+ba,y+sa]:[y+ba,y+ba+bd+gap+sa]
  return `<text class="gBig" x="${cx}" y="${Y[0].toFixed(2)}" font-size="${b.toFixed(2)}">${big}</text><text class="gSmall" x="${cx}" y="${Y[1].toFixed(2)}" font-size="${s}">${small}</text>`
}
const pol=(c,r,a)=>{const t=(a-90)*Math.PI/180;return [(c+r*Math.cos(t)).toFixed(2),(c+r*Math.sin(t)).toFixed(2)]}
const arc=(c,r,a,b)=>{const [x,y]=pol(c,r,a),[u,v]=pol(c,r,b);return `M${x} ${y}A${r} ${r} 0 ${b-a>180?1:0} 1 ${u} ${v}`}
export function gauge(v,max,text,u,color='var(--accent)'){
  const p=Math.min(1,Math.max(0,(v||0)/max)),A=-130,B=130
  return `<svg class="gauge" viewBox="0 0 120 120"><path class="gTrack" d="${arc(60,52,A,B)}"/>${p>.004?`<path class="gFill" style="stroke:${color}" d="${arc(60,52,A,A+(B-A)*p)}"/>`:''}${center(60,60,text,u)}</svg>`
}
export function donut(items,big,small){
  const sum=items.reduce((a,x)=>a+x.v,0)||1,C=2*Math.PI*50;let o=0
  const live=items.filter(x=>x.v>0),gap=live.length>1?2.5:0
  return `<svg class="donut" viewBox="0 0 120 120"><circle class="gTrack" cx="60" cy="60" r="50"/>${live.map(x=>{const l=x.v/sum*C,s=`<circle cx="60" cy="60" r="50" style="stroke:${x.c}" stroke-dasharray="${Math.max(.5,l-gap)} ${C}" stroke-dashoffset="${-o}" transform="rotate(-90 60 60)"/>`;o+=l;return s}).join('')}${center(60,60,big,small,{b:25,s:10.5,gap:7,top:true})}</svg>`
}
// 숫자가 굴러 올라가는 효과
export function count(root){if(calm())return;$$('[data-n]',root).forEach(e=>{const to=+e.dataset.n,d=+(e.dataset.d||0);if(!Number.isFinite(to)||e.dataset.done)return;e.dataset.done=1;const t0=performance.now(),f=t=>{const p=Math.min(1,Math.max(0,t-t0)/700),q=1-(1-p)**4;if(!e.isConnected)return;e.firstChild.nodeValue=num(to*q,d);if(p<1)requestAnimationFrame(f)};requestAnimationFrame(f)})}
export const roll=(v,d=0)=>v==null||!Number.isFinite(+v)?'<span>—</span>':`<span data-n="${v}" data-d="${d}">${num(v,d)}</span>`
export const empty=(i,t)=>`<div class="empty">${icon(i)}<b>${t}</b></div>`
// 불러오는 중 표시. n은 들어올 내용의 대략적인 줄 수로, 내용이 들어올 때 화면이 튀지 않게 높이만 잡는다.
export const wait=n=>`<div class="wait" role="status" style="min-height:${Math.min(n*58,240)}px"><i></i><span>불러오는 중</span></div>`
