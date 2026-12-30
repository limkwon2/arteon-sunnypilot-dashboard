export function weather(state,refresh,icon,icons,opts={}){
 const rain=document.querySelector('#rain'),g=rain.getContext('2d'),stage=rain.parentElement
 const button=document.querySelector('#weather'),time=document.querySelector('#sunlight')
 const media=matchMedia('(prefers-reduced-motion: reduce)'),isMobile=matchMedia('(pointer:coarse)').matches||innerWidth<=760
 let mode=opts.live?2:0,light=0,w,h,prev=0,frame,garageVisible=true,liveInfo=null
 const dots=Array.from({length:215},()=>[Math.random(),Math.random(),Math.random()])
 const render=()=>{
   const hour=new Date(Date.now()+9*3600000).getUTCHours()
   const autoNight=liveInfo?.isNight!=null?liveInfo.isNight:(hour>=18||hour<6)
   state.night=light===2||(!light&&autoNight)
   stage.classList.toggle('nightScene',state.night)
   stage.dataset.sky=['rain','snow','clear'][mode]
   const wName=['비','눈','맑음'][mode]
   const tempText=opts.live?(liveInfo?.tempC!=null?`${Math.round(liveInfo.tempC)}°C`:'대기'):'모의'
   button.innerHTML=icon(['cloud-rain','snowflake','sun'][mode])+`${wName} · ${tempText}`
   time.innerHTML=icon(state.night?'moon':'sun')+(light?['','낮','밤'][light]:'자동')
   if(opts.live&&!light&&opts.onAutoTheme)opts.onAutoTheme(state.night)
   icons();refresh();restart()
 }
 function draw(t){
   if(!w||!h||mode===2||document.hidden||!garageVisible)return
   if(!media.matches)frame=requestAnimationFrame(draw)
   if(t-prev<(isMobile?55:40)&&prev)return
   const dt=Math.min(80,t-prev)/1000;prev=t
   g.clearRect(0,0,w,h)
   g.lineCap='round'
   const count=Math.min(w*(isMobile?.13:.23),dots.length)
   for(let i=0;i<count;i++){
     const d=dots[i],z=d[2],v=mode?25+32*z:420+470*z
     d[1]=(d[1]+dt*v/h)%1
     d[0]=(1+d[0]+dt*(mode?20*Math.sin(t*.001+i):-v*.21)/w)%1
     const x=d[0]*w,y=d[1]*h
     g.globalAlpha=(.17+z*.38)*(y>h*.76?Math.max(0,1-(y/h-.76)*7):1)
     g.strokeStyle=state.night||mode?'#f1fbff':i%2?'#5183af':'#ffffff'
     g.lineWidth=mode?1.7+z*2:.6+z*.88
     g.beginPath();g.moveTo(x,y)
     if(mode)g.lineTo(x,y+.2)
     else if(y>h*(.72+.09*z))g.ellipse(x,y,2+5*z,1,0,0,Math.PI*2)
     else g.lineTo(x+v*.004,y-v*.019)
     g.stroke()
   }
 }
 function restart(){
   cancelAnimationFrame(frame);prev=0;g.clearRect(0,0,w,h);draw(performance.now())
 }
 new ResizeObserver(()=>{w=rain.width=stage.clientWidth;h=rain.height=stage.clientHeight;restart()}).observe(stage)
 new IntersectionObserver(([e])=>{garageVisible=e.isIntersecting;if(garageVisible)restart()}).observe(stage)
 media.addEventListener('change',restart)
 document.addEventListener('visibilitychange',restart)
 button.onclick=()=>{mode=(mode+1)%3;render()}
 time.onclick=()=>{light=(light+1)%3;if(light&&opts.onAutoTheme)opts.onAutoTheme(light===2);render()}
 setInterval(()=>{if(!light)render()},60000)
 render()
 return {
   setLive(info){
     liveInfo=info
     if(info?.mode!=null)mode=info.mode
     render()
   }
 }
}
