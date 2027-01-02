// 맨 위에서 아래로 당기면 저장된 화면 파일을 지우고 다시 불러온다. 당근 대시보드의 당겨서 새로고침과 같은 방식이다.
// 안드로이드에서만 켠다. PC에는 새로고침 키가 있고 아이폰은 앱이 스스로 새로고침한다.
import {S,isPreview} from './core.js'
const START=64,MAX=104,KEEP='arteon-next-pull'
const BUSY='.leaflet-container,#car3d,.screen,.track,.lanes,input,select,textarea,dialog,video,[role=slider],[contenteditable]'
const ROOT=new URL('..',import.meta.url).pathname,ours=u=>u.origin===location.origin&&u.pathname.startsWith(ROOT)
const supported=()=>/Android/i.test(navigator.userAgent)&&matchMedia('(pointer:coarse)').matches
const framed=()=>{try{return !isPreview&&parent!==window&&parent.location.origin===location.origin}catch{return false}}
// 이 화면의 파일만 새로 받는다. HA와 지도, 주행 기록은 건드리지 않는다. 버전마다 같은 큰 라이브러리도 그대로 쓴다.
export async function clearCache(signal){
  try{for(const name of await caches.keys()){const store=await caches.open(name);for(const q of await store.keys())if(ours(new URL(q.url)))await store.delete(q)}}catch{}
  const files=new Set()
  for(const w of framed()?[window,parent]:[window])try{for(const a of [w.location.href,...w.performance.getEntriesByType('resource').map(e=>e.name)]){const u=new URL(a);if(ours(u)&&/\.(js|css|html)$/.test(u.pathname)&&!/\/lib\/(three|loaders|leaflet)/.test(u.pathname))files.add(u.href.split('#')[0])}}catch{}
  await Promise.allSettled([...files].map(async f=>(await fetch(f,{cache:'reload',signal})).arrayBuffer()))
}
// 새로고침한 뒤 보던 탭과 날짜로 돌아간다.
const save=()=>{try{sessionStorage.setItem(KEEP,JSON.stringify({at:Date.now(),hash:location.hash,day:S.day,trip:S.trip||null}))}catch{}}
export function restore(){
  try{const k=JSON.parse(sessionStorage.getItem(KEEP));if(!k||Date.now()-k.at>6e4)return sessionStorage.removeItem(KEEP)
    // 탭은 바로, 날짜는 주행 목록을 받은 뒤에 되돌린다.
    if(!S.got.trips){if(k.hash)history.replaceState(history.state,'',k.hash);return}
    sessionStorage.removeItem(KEEP);if(S.trips.some(t=>t.day===k.day)){S.day=k.day;S.trip=k.trip}}catch{}}
export function enablePull(){
  if(!supported())return
  let from=null,pull=0,on=false,busy=false,el=null,arc=null
  const show=()=>{if(el)return;el=document.createElement('div');el.className='pull';el.setAttribute('role','status');el.ariaLabel='새로고침'
    el.innerHTML='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="12" r="8" pathLength="100" stroke-dasharray="0 100" transform="rotate(-90 12 12)"/></svg>';arc=el.querySelector('circle');document.body.append(el)}
  const place=(y,ms=0)=>{el.style.transition=ms?`transform ${ms}ms cubic-bezier(.2,1,.3,1),opacity ${ms}ms`:'none';el.style.transform=`translateY(${y}px)`;el.style.opacity=Math.min(1,y/30)}
  const hide=()=>{if(!el)return;const old=el;place(0,240);el=arc=null;setTimeout(()=>old.remove(),260)}
  const reset=()=>{from=null;on=false;pull=0}
  addEventListener('touchstart',e=>{
    reset();if(busy||e.touches.length!==1||scrollY>0||document.querySelector('dialog[open]')||document.activeElement?.matches('input,select,textarea'))return
    // 안쪽에서 따로 스크롤한 목록은 그 목록이 먼저 움직인다.
    if(e.composedPath().some(n=>n.nodeType===1&&(n.matches(BUSY)||n.scrollTop>0)))return
    from=[e.touches[0].clientX,e.touches[0].clientY]},{passive:true})
  addEventListener('touchmove',e=>{
    if(!from)return;if(e.touches.length!==1){hide();return reset()}
    const dx=e.touches[0].clientX-from[0],dy=e.touches[0].clientY-from[1]
    if(!on){if(Math.abs(dx)<6&&Math.abs(dy)<6)return;if(dy<=0||Math.abs(dx)>dy*.7)return reset();on=true;show()}
    if(e.cancelable)e.preventDefault()
    pull=MAX*(1-Math.exp(-Math.max(0,dy)/130));const k=Math.min(1,pull/START),ready=k===1
    place(pull);arc.setAttribute('stroke-dasharray',`${k*82} 100`);arc.setAttribute('transform',`rotate(${-90+pull*2.4} 12 12)`)
    if(ready!==el.classList.contains('go')){el.classList.toggle('go',ready);if(ready)try{navigator.vibrate?.(8)}catch{}}},{passive:false})
  const end=async e=>{
    if(!on)return reset();const go=e.type==='touchend'&&pull>=START;reset();if(!go)return hide()
    busy=true;place(START,200);arc.setAttribute('stroke-dasharray','62 100')
    const spin=el.firstChild.animate([{transform:'rotate(0)'},{transform:'rotate(360deg)'}],{duration:800,iterations:Infinity})
    // 연결이 없으면 보던 화면을 그대로 둔다.
    let ok=false;const stop=new AbortController(),tm=setTimeout(()=>stop.abort(),5000)
    try{ok=(await fetch(location.href.split('#')[0],{cache:'reload',signal:stop.signal})).ok}catch{}
    if(ok)await clearCache(stop.signal);clearTimeout(tm)
    if(!ok){spin.cancel();busy=false;return hide()}
    save();setTimeout(()=>(framed()?parent:window).location.reload(),250)}
  addEventListener('touchend',end);addEventListener('touchcancel',end)
}
