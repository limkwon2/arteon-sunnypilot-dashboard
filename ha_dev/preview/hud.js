import {drawSunnyPilotHud} from './sunnypilot-hud-overlay.js?v=20270102-replay2'
import {timeCursor} from './replay-cache.js'
// Frames follow the PC replay's OS04C10 camera projection and centimetre units.
// The overlay is always drawn in the video's own coordinate space.
const W=1052,H=660
export function mountHUD(video,canvas,button,onSpeed,getJSON,hudUrl,getCamAt=null,onRows=null,compact=null){
 const g=canvas.getContext('2d')
 let rows=[],cluster=[],key='',ctrl,show=true,dead=false,handle,failed=false
 const accurate=!!video.requestVideoFrameCallback
 let rowAt=()=>0,clusterAt=()=>0
 let latest=0
 function fit(){
 const w=video.clientWidth,h=video.clientHeight,ratio=video.videoWidth/video.videoHeight||W/H
 canvas.style.width=Math.min(w,h*ratio)+'px';canvas.style.height=Math.min(h,w/ratio)+'px'
 if(compact){compact.root.style.width=canvas.style.width;compact.root.style.height=canvas.style.height}
 }
 const ro=new ResizeObserver(fit);ro.observe(video)
 function draw(t){
 if(dead)return
 latest=t
 g.clearRect(0,0,canvas.width,canvas.height)
 const i=rowAt(t+.002),a=rows[i],c=cluster[clusterAt(t+.002)]
 const ok=a&&a[0]<=t+.002&&t-a[0]<.105
 const m=ok&&a[17]&&typeof a[17]==='object'?a[17]:null
 onSpeed(ok?a[1]:null,ok&&a[7]&&Number.isFinite(a[9])?a[9]:null,ok?a:null)
 if(!show||failed||!rows.length||video.readyState<2){erase();return}
 drawSunnyPilotHud(canvas,rows,t,true,c&&c[0]<=t+.002&&t-c[0]<.26?c:null,i,getCamAt?getCamAt(t):null,compact?.paint)
 canvas.dataset.sample=String(a?.[0]??'')
 }
 function schedule(){
 if(dead)return
 if(accurate)handle=video.requestVideoFrameCallback((now,f)=>{draw(f.mediaTime);schedule()})
 else handle=requestAnimationFrame(()=>{if(video.currentTime!==latest)draw(video.currentTime);schedule()})
 }
 const refresh=()=>{fit();draw(video.currentTime)}
 const erase=()=>{drawSunnyPilotHud(canvas,[],0,false,null,null,null,compact?.paint);canvas.dataset.sample=""}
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
 const data=await getJSON(hudUrl(file))
 if(dead||key!==file)return
 rows=Array.isArray(data)?data:data.frames;cluster=data.cluster||[];failed=!rows.length
 rowAt=timeCursor(rows.map(row=>row[0]));clusterAt=timeCursor(cluster.map(row=>row[0]));if(onRows&&rows.length)onRows(rows)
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
