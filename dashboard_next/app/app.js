import marks from './lib/brand.js'
import {$,$$,icon,api,S,today,count,calm,wait,isDev,isPreview,saveLast,loadLast} from './core.js'
import {speedcamSheet} from './speedcam.js'
import {enablePull,restore} from './pull.js'
import car from './car.js'
import carDev from './car_dev.js'
import tripsDev from './trips_dev.js'
import trips from './trips.js'
import replay from './replay.js'
import insight from './insight.js'
import health from './health.js'
import sim from './sim.js'

$$('[data-brand]').forEach(e=>e.src=marks[e.dataset.brand])
await Promise.race([document.fonts.load('700 30px Pretendard').catch(()=>{}),new Promise(r=>setTimeout(r,300))])
const ALL=[['car','차량','car-front',car],['trips','여정','route',trips],['replay','리플레이','clapperboard',replay],['insight','인사이트','chart-no-axes-combined',insight],['health','진단','activity',health],['sim','시뮬','radar',sim]]
// 새 화면
const DEV={car:carDev,trips:tripsDev}
// 리플레이는 여정 안에서 연다. 메뉴에는 따로 두지 않는다.
const inTrips=k=>S.dev&&k==='replay'
let PAGES=[]
const nav=$('#nav'),main=$('#main');let leave=null,now='',turn=0,view=null
function menu(){
  PAGES=S.dev?ALL:ALL.filter(p=>p[0]!=='sim');$$('a',nav).forEach(a=>a.remove());const tabs=PAGES.filter(p=>!inTrips(p[0]));nav.style.setProperty('--n',tabs.length)
  nav.insertAdjacentHTML('beforeend',tabs.map(([k,t,i])=>`<a href="#${k}" data-k="${k}">${icon(i)}<span>${t}</span></a>`).join(''))
  document.body.classList.toggle('isDev',S.dev)
}
menu()

// 프리뷰에서만 예전 운영 화면과 바꿔 본다.
function swapDev(){
  S.dev=!S.dev;const u=new URL(location);S.dev?u.searchParams.delete('env'):u.searchParams.set('env','prod');u.hash='car';history.pushState(null,'',u);menu();show()
}
addEventListener('popstate',()=>{const d=isDev();if(d!==S.dev){S.dev=d;menu();show()}})

/* ---------- 화면 전환 ---------- */
export function go(k){if(location.hash==='#'+k)show();else location.hash=k}
async function show(){
  const k=location.hash.slice(1),i=Math.max(0,PAGES.findIndex(p=>p[0]===k)),p=PAGES[i],my=++turn
  const back=i<PAGES.findIndex(x=>x[0]===now)
  leave?.();leave=null;view=null;now=p[0]
  const tab=inTrips(p[0])?'trips':p[0];$$('a',nav).forEach((a,n)=>{const on=a.dataset.k===tab;a.classList.toggle('on',on);a.ariaCurrent=on?'page':null;if(on)nav.style.setProperty('--i',n)})
  const el=document.createElement('section');el.className='page p-'+p[0]+(back?' back':'');main.replaceChildren(el);scrollTo(0,0)
  let done=false;const stop=[];const ctx={el,go,alive:()=>my===turn,on:f=>done?f():stop.push(f)}
  leave=()=>{done=true;stop.forEach(f=>{try{f()}catch(e){console.error(e)}})}
  // 차량 탭은 틀을 먼저 그리고 값을 채운다. 다른 탭은 주행 목록이 와야 그릴 수 있다.
  if(!S.got.trips&&!(S.dev&&p[0]==='car')){el.innerHTML=wait(4);return}
  try{const v=await (S.dev&&DEV[p[0]]||p[3])(ctx);if(my===turn){view=v;count(el)}}
  catch(e){if(my!==turn)return;console.error(e);el.innerHTML=`<div class="empty">${icon('wifi-off')}<b>불러오지 못했어요</b><button class="btn" id="again">다시 시도</button></div>`;$('#again').onclick=show}
}
addEventListener('hashchange',show)

/* ---------- 상단 ---------- */
const NET={cell5G:'5G',cell4G:'4G',cell3G:'3G',wifi:'Wi-Fi',ethernet:'유선'},LEVEL={poor:1,moderate:2,good:3,great:4}
function head(){
  const s=S.live,v=s?.values||{},on=!!s?.online
  $('#live').textContent=on?'LIVE · ONLINE':'OFFLINE'
  const n=on?LEVEL[v.comma_network_strength]||0:0
  $('#net').innerHTML=`<i class="led ${on?'on':''}"></i><b>콤마4</b><span class="wideOnly">${on?'온라인':'오프라인'}</span><svg class="bars" viewBox="0 0 18 14" aria-hidden="true">${[1,2,3,4].map(i=>`<rect x="${(i-1)*5}" y="${14-i*3.5}" width="3" height="${i*3.5}" rx="1" class="${i<=n?'on':''}"/>`).join('')}</svg><span class="wideOnly">${on?NET[v.comma_network_type]||v.comma_network_type||'':''}</span>`
}
$('#net').onclick=()=>{go('health');setTimeout(()=>$('#device')?.scrollIntoView({behavior:calm()?'auto':'smooth',block:'center'}),500)}
function paintTheme(){$('#theme').innerHTML=icon(document.documentElement.classList.contains('dark')?'sun':'moon')}
$('#theme').onclick=()=>{const d=document.documentElement.classList.toggle('dark');localStorage.setItem('arteon-theme',d?'dark':'light');paintTheme();dispatchEvent(new Event('themechange'))}
$('#settings').innerHTML=icon('settings');$('#settings').onclick=()=>speedcamSheet(()=>dispatchEvent(new Event('speedcamchange')))
paintTheme()

/* ---------- 실시간 상태 ---------- */
let fake=null
async function poll(){
  if(document.hidden&&S.live)return
  try{const s=await api.state();S.live=fake?fake(structuredClone(s)):s;saveLast(s)}catch{S.live=S.live?{...S.live,online:false}:S.old.live}
  S.got.live=true
  head();view?.live?.(S.live)
}
S.day=today()
// 지난번 값으로 먼저 그리고, 새 값이 오면 바꾼다.
S.old=loadLast();S.trips=S.old.trips
restore();show()
// 서버가 한꺼번에 몰린 요청에 느려지므로 가벼운 것부터 차례로 받는다: 상태, 마지막 주행, 연비, 전체 목록
const first=poll(),within=(p,ms)=>Promise.race([p,new Promise(r=>setTimeout(r,ms))]),left=new Promise(r=>addEventListener('hashchange',r,{once:true}))
await within(first,1500)
// 오늘 주행이 없으면 마지막으로 달린 날을 연다.
// 차량 탭은 마지막 주행만 오면 채운다.
try{S.trips=await api.recent();S.got.recent=true;if(now==='car'){view?.recent?.();if(view?.far&&!view.known)await within(Promise.race([view.far(),left]),4000)}}catch{}
try{S.trips=await api.trips();if(S.trips.length&&!S.trips.some(t=>t.day===S.day))S.day=S.trips[0].day}catch{}
await first;S.got.trips=true;restore();enablePull()
S.got.recent=true;if(now==='car'&&view?.recent){view.recent();view.far()}else await show()
setInterval(poll,15000);document.addEventListener('visibilitychange',poll)

/* ---------- 프리뷰 전용: 차량 상태 바꿔 보기 ---------- */
if(isPreview)await (await import('./simbar.js')).default({apply:f=>{fake=f;return poll()},show,swapDev})
document.documentElement.dataset.ready='1'
