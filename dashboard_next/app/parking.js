// 마지막 주차: 위치와 주차 직전 영상
import {$,icon,api,S,hm,dayLabel,ago,sheet,makeMap,dot,css,pts} from './core.js'
export async function parkingSheet(){
  const t=S.trips[0];if(!t)return
  const s=sheet('마지막 주차',`<div class="parkGrid"><div class="parkCam"><video playsinline muted preload="auto"></video><div class="camWait">영상 불러오는 중</div><div class="camTools"><button class="btn solid" id="pPlay" hidden>${icon('play')}<span>주차 직전 보기</span></button><button class="round solid" id="pReset" hidden aria-label="원래 크기로">${icon('minimize')}</button></div></div>
  <div class="parkSide"><div id="pMap"></div><strong id="pAddr">주소 찾는 중</strong><p>${dayLabel(t.day)} ${hm(t.ended_at)} 주차 · ${ago(t.ended_at)} 경과</p><div class="acts" id="pLinks"></div></div></div>`,{wide:true,onClose:()=>{map?.remove();v.pause();v.removeAttribute('src')}})
  const v=$('video',s.body),box=$('.parkCam',s.body),w=$('.camWait',s.body),play=$('#pPlay',s.body),reset=$('#pReset',s.body);let map
  const id=t.id.slice(0,8)
  api.parts(t).then(({parts:p})=>{if(!p?.length){w.textContent='영상이 없어요';return}v.src=api.media(`${id}_${Math.max(...p)}.mp4`)}).catch(()=>{w.textContent='영상을 불러오지 못했어요'})
  v.onloadedmetadata=()=>{v.currentTime=Math.max(0,v.duration-.1)}
  v.onseeked=()=>{w.hidden=true;play.hidden=false};v.onerror=()=>{if(v.getAttribute('src')){w.hidden=false;w.textContent='영상을 불러오지 못했어요'}}
  const label=()=>{play.innerHTML=icon(v.paused?'play':'pause')+`<span>${v.paused?'주차 직전 보기':'멈춤'}</span>`};v.onplay=v.onpause=label
  play.onclick=()=>{if(!v.paused)return v.pause();if(v.duration-v.currentTime<.4)v.currentTime=0;v.play()}
  // 확대와 이동
  let z=1,x=0,y=0;const P=new Map()
  const set=()=>{const W=box.clientWidth,H=box.clientHeight;z=Math.min(6,Math.max(1,z));x=Math.min(0,Math.max(W*(1-z),x));y=Math.min(0,Math.max(H*(1-z),y));v.style.transform=`translate(${x}px,${y}px) scale(${z})`;reset.hidden=z===1}
  const zoom=(k,cx,cy)=>{const r=box.getBoundingClientRect(),a=cx-r.left,b=cy-r.top,n=Math.min(6,Math.max(1,z*k));x=a-(a-x)*n/z;y=b-(b-y)*n/z;z=n;set()}
  box.addEventListener('wheel',e=>{e.preventDefault();zoom(Math.exp(-e.deltaY*.002),e.clientX,e.clientY)},{passive:false})
  box.onpointerdown=e=>{if(e.target.closest('button'))return;box.setPointerCapture(e.pointerId);P.set(e.pointerId,[e.clientX,e.clientY])}
  box.onpointermove=e=>{const o=P.get(e.pointerId);if(!o)return;const n=[e.clientX,e.clientY]
    if(P.size===2){const q=[...P].find(([k])=>k!==e.pointerId)[1],d=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);zoom(d(n,q)/Math.max(1,d(o,q)),(n[0]+q[0])/2,(n[1]+q[1])/2)}else{x+=n[0]-o[0];y+=n[1]-o[1];set()}P.set(e.pointerId,n)}
  box.onpointerup=box.onpointercancel=e=>P.delete(e.pointerId);reset.onclick=()=>{z=1;x=y=0;set()}
  const q=S.live?.values||{};let pos=q.latitude!=null&&!q.driving?[q.latitude,q.longitude]:null
  if(!pos)pos=pts((await api.day(t.day).catch(()=>[])).find(a=>a.id===t.id)||{}).at(-1)
  if(!s.el.isConnected)return
  if(!pos){$('#pAddr',s.body).textContent='위치를 찾지 못했어요';return}
  map=makeMap($('#pMap',s.body),{fit:m=>m.setView(pos,17,{animate:false})});map.setView(pos,17);dot(pos,css('--accent'),9).addTo(map)
  $('#pLinks',s.body).innerHTML=`<a class="btn" target="_blank" rel="noopener" href="https://map.naver.com/p?c=17,0,0,0,dh&lat=${pos[0]}&lng=${pos[1]}">네이버 지도</a><a class="btn" target="_blank" rel="noopener" href="https://map.kakao.com/link/map/주차,${pos[0]},${pos[1]}">카카오맵</a>`
  const a=await api.address(...pos).catch(()=>({}));$('#pAddr',s.body).textContent=(S.dev&&a.road)||a.name||a.address||'주소를 찾지 못했어요'
}
