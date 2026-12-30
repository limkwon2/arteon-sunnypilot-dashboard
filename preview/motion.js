// Adapted from dev-okazawa/liquid-glass-nav, MIT, see glass-license.txt.
// Section timing follows the Flow dashboard in helico717/carrot-ha.
const reduced=matchMedia('(prefers-reduced-motion: reduce)')
const ease='cubic-bezier(.2,1,.3,1)'
const effects=new WeakMap(),figures=new WeakMap()

function animate(el,keyframes,timing){
 if(reduced.matches||!el?.getClientRects().length)return
 effects.get(el)?.cancel()
 const effect=el.animate(keyframes,{easing:ease,fill:'backwards',...timing})
 effects.set(el,effect)
}

export function animateFigures(root,fromZero=false){
 for(const el of root.querySelectorAll('[data-flow-number]')){
  const text=el.firstChild
  const old=figures.get(el)
  if(text?.nodeType!==3){if(old)cancelAnimationFrame(old.frame);figures.delete(el);continue}
  const current=text.nodeValue
  const target=old?.text===text&&old.rendered===current?old.target:current
  const number=target.match(/^(\s*)(-?\d[\d,]*(?:\.\d+)?)(\s*%?\s*)$/)
  if(!number){
   if(old)cancelAnimationFrame(old.frame)
   figures.delete(el)
   continue
  }
  const [,prefix,digits,suffix]=number
  const value=Number(digits.replaceAll(',',''))
  if(!fromZero&&!reduced.matches&&old?.target===target){
   old.text=text
   text.nodeValue=old.rendered
   continue
  }
  if(old)cancelAnimationFrame(old.frame)
  const previous=fromZero?0:(old?.value??value)
  const state={text,target,rendered:target,value,frame:0}
  figures.set(el,state)
  text.nodeValue=target
  if(reduced.matches||value===previous||!el.getClientRects().length)continue
  const decimals=digits.split('.')[1]?.length??0
  const format=digits.includes(',')
   ?new Intl.NumberFormat('ko-KR',{minimumFractionDigits:decimals,maximumFractionDigits:decimals}).format
   :number=>number.toFixed(decimals)
  const start=performance.now(),duration=fromZero?980:650
  const write=(next,last=false)=>{
   state.value=next
   state.rendered=last?target:prefix+format(next)+suffix
   state.text.nodeValue=state.rendered
  }
  write(previous)
  const step=now=>{
   if(!el.isConnected||state.text.parentNode!==el)return
   const progress=Math.min(1,Math.max(0,(now-start)/duration))
   if(progress===1||reduced.matches||el.closest('[hidden]')){write(value,true);return}
   write(previous+(value-previous)*(1-(1-progress)**4))
   state.frame=requestAnimationFrame(step)
  }
  state.frame=requestAnimationFrame(step)
 }
}

export function revealCharts(root,delay=120){
 if(reduced.matches)return
 const bars=root.querySelectorAll('#columns>button>i')
 bars.forEach((bar,i)=>animate(bar,[
  {transform:'scaleY(0)',transformOrigin:'bottom'},
  {transform:'scaleY(1)',transformOrigin:'bottom'},
 ],{duration:800,delay:delay+Math.min(i,10)*30}))
 for(const chart of root.querySelectorAll('#trace svg,.spark,.distribution,.conBarFill')){
  animate(chart,[{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0 0 0 0)'}],{duration:1000,delay})
 }
 for(const pie of root.querySelectorAll('.wheelChart .pie')){
  animate(pie,[{opacity:0},{opacity:1}],{duration:700,delay})
 }
}

const blocks={
 garage:'.stage>.identity,.stage>.climate,.stage>.hud,aside>.metric,#summary>button',
 journey:':scope>.title,:scope>.emptyHero,#atlas,#detail,:scope>.cols>.panel',
 studio:':scope>.title,:scope>.standbyViewport,:scope>.stack>.panel,.rpCockpit>.instruments,.rpGrid>.rpCard',
 stats:':scope>.title,.report>.panel,.report>.glass,:scope>.stack>.panel,.emptyStatsGrid>.panel',
 health:':scope>.title,:scope>.stack>*,.conSettings',
 sim:':scope>.title,#simRoot',
}
function revealPage(page,phase){
 if(reduced.matches)return
 if(phase==='next'||phase==='prev'){
  const travel=matchMedia('(max-width: 650px)').matches?28:56
  animate(page,[{opacity:.4,translate:(phase==='next'?travel:-travel)+'px 0'},{opacity:1,translate:'0 0'}],{duration:550})
 }
 const cards=[...page.querySelectorAll(blocks[page.id]??':scope>*')]
  .map(el=>({el,box:el.getBoundingClientRect()}))
  .filter(({box})=>box.width&&box.height)
  .sort((a,b)=>a.box.top-b.box.top||a.box.left-b.box.left)
 const rise=[{opacity:0,translate:'0 22px'},{opacity:1,translate:'0 0'}]
 cards.forEach(({el},i)=>animate(el,rise,{duration:phase==='refresh'?450:650,delay:90+Math.min(i,8)*70}))
 const rows=page.querySelectorAll('[data-trip]')
 for(const [i,row] of Array.from(rows).slice(0,12).entries()){
  animate(row,rise,{duration:500,delay:230+i*55})
 }
}

export function setupNav(nav){
 const glass=document.createElement('div')
 glass.className='lens'
 nav.prepend(glass)
 const measure=(animateLens=false)=>{
  const el=nav.querySelector('.active')
  if(!el)return
  const x=el.offsetLeft,y=el.offsetTop,w=el.offsetWidth,h=el.offsetHeight
  const before=glass.getBoundingClientRect(),box=nav.getBoundingClientRect()
  const dx=before.left-box.left-nav.clientLeft-x,dy=before.top-box.top-nav.clientTop-y
  const at=(a,b,s=1,t=1)=>`translate3d(${a}px,${b}px,0) scale(${s},${t})`
  glass.getAnimations().forEach(a=>a.cancel())
  Object.assign(glass.style,{width:w+'px',height:h+'px',transform:at(x,y)})
  if(!animateLens||!before.width||reduced.matches||Math.hypot(dx,dy)<1)return
  const v=Math.abs(dy)>Math.abs(dx)
  glass.animate({transform:[at(x+dx,y+dy),at(x+dx*.58,y+dy*.58,v?.87:1.46,v?1.46:.87),at(x-dx*.034,y-dy*.034,v?1.07:.96,v?.96:1.07),at(x,y)]},{duration:495,easing:'cubic-bezier(.23,.73,.27,1)'})
 }
 new ResizeObserver(()=>measure()).observe(nav)
 nav.addEventListener('pointerdown',()=>nav.classList.add('pressed'))
 for(const ev of ['pointercancel','pointerup','pointerleave'])nav.addEventListener(ev,()=>nav.classList.remove('pressed'))
 let previous
 return (page,phase)=>{
  for(const b of nav.querySelectorAll('button'))b.setAttribute('aria-current',b.classList.contains('active')?'page':'false')
  measure(true)
  if(previous&&previous!==page){
   effects.get(previous)?.cancel()
   for(const el of previous.querySelectorAll('*'))effects.get(el)?.cancel()
  }
  previous=page
  revealPage(page,phase)
  animateFigures(page,true)
  revealCharts(page)
 }
}
