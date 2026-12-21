import {drawSunnyPilotHud} from './sunnypilot-hud-overlay.js'
// Frames follow the PC replay's OS04C10 camera projection and centimetre units.
// The overlay is always drawn in the video's own coordinate space.
const W=1052,H=660
function sample(a,t,gap){
 let l=0,r=a.length
 while(l<r){const m=(l+r)>>1;if(a[m][0]<=t+.002)l=m+1;else r=m}
 const row=a[l-1]
 return row&&t-row[0]<gap?row:null
}
export function mountHUD(video,canvas,button,onSpeed){
 const g=canvas.getContext('2d')
 let rows=[],cluster=[],key='',ctrl,show=true,dead=false,handle,failed=false
 const accurate=!!video.requestVideoFrameCallback
 let latest=0
 function fit(){
 const w=video.clientWidth,h=video.clientHeight,ratio=video.videoWidth/video.videoHeight||W/H
 canvas.style.width=Math.min(w,h*ratio)+'px';canvas.style.height=Math.min(h,w/ratio)+'px'
 }
 const ro=new ResizeObserver(fit);ro.observe(video)
 function draw(t){
 if(dead)return
 latest=t
 g.clearRect(0,0,canvas.width,canvas.height)
 const a=sample(rows,t,.105),c=sample(cluster,t,.26)
 onSpeed(a?.[1])
 if(!show||failed||!rows.length||video.readyState<2){erase();return}
 drawSunnyPilotHud(canvas,rows,t,true,c)
 canvas.dataset.sample=String(a?.[0]??'')
 }
 function schedule(){
 if(dead)return
 if(accurate)handle=video.requestVideoFrameCallback((now,f)=>{draw(f.mediaTime);schedule()})
 else handle=requestAnimationFrame(()=>{if(video.currentTime!==latest)draw(video.currentTime);schedule()})
 }
 const refresh=()=>{fit();draw(video.currentTime)}
 const erase=()=>{drawSunnyPilotHud(canvas,[],0,false);canvas.dataset.sample=""}
 video.addEventListener('loadeddata',refresh)
 video.addEventListener('seeked',refresh)
 video.addEventListener('seeking',erase)
 function label(){
 button.classList.toggle('active',show&&!failed)
 button.setAttribute('aria-pressed',String(show))
 button.textContent=failed?'HUD 데이터 없음':show?(rows.length?'HUD 켜짐':'HUD 준비 중'):'HUD 꺼짐'
 }
 button.onclick=()=>{show=!show;label();draw(video.currentTime)}
 schedule()
 return {
 async load(file){
 if(file===key)return
 key=file;ctrl?.abort();ctrl=new AbortController()
 rows=[];cluster=[];failed=false;erase();label()
 canvas.dataset.key=file
 try{
 const q=new URLSearchParams(location.search)
 const hudUrl=q.get('mode')==='live'?`/api/sunnypilot_arteon/media/${file}.hud.json?v=4`:(q.has('ha')?`hud/${file}.json?v=4`:`/hud/${file}.json?v=4`)
 const res=await fetch(hudUrl,{signal:ctrl.signal})
 if(!res.ok)throw Error('HUD '+res.status)
 const data=await res.json()
 if(dead||key!==file)return
 rows=Array.isArray(data)?data:data.frames;cluster=data.cluster||[];failed=!rows.length
 refresh();label()
 }catch(e){if(e.name!=='AbortError'&&key===file){failed=true;label()}}
 },
 close(){
 dead=true;ctrl?.abort();ro.disconnect()
 if(accurate)video.cancelVideoFrameCallback(handle);else cancelAnimationFrame(handle)
 video.removeEventListener('loadeddata',refresh);video.removeEventListener('seeked',refresh);video.removeEventListener('seeking',erase)
 }
 }
}
