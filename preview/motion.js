// Adapted from dev-okazawa/liquid-glass-nav, MIT, see glass-license.txt.
export function setupNav(nav){
 const glass=document.createElement('div')
 glass.className='lens'
 nav.prepend(glass)
 const reduced=matchMedia('(prefers-reduced-motion: reduce)')
 const measure=(animate=false)=>{
 const el=nav.querySelector('.active')
 if(!el)return
 const x=el.offsetLeft,y=el.offsetTop,w=el.offsetWidth,h=el.offsetHeight
 const before=glass.getBoundingClientRect(),box=nav.getBoundingClientRect()
 const dx=before.left-box.left-nav.clientLeft-x,dy=before.top-box.top-nav.clientTop-y
 const at=(a,b,s=1,t=1)=>`translate3d(${a}px,${b}px,0) scale(${s},${t})`
 glass.getAnimations().forEach(a=>a.cancel())
 Object.assign(glass.style,{width:w+'px',height:h+'px',transform:at(x,y)})
 if(!animate||!before.width||reduced.matches||Math.hypot(dx,dy)<1)return
 const v=Math.abs(dy)>Math.abs(dx)
 glass.animate({transform:[at(x+dx,y+dy),at(x+dx*.58,y+dy*.58,v?.87:1.46,v?1.46:.87),at(x-dx*.034,y-dy*.034,v?1.07:.96,v?.96:1.07),at(x,y)]},{duration:495,easing:'cubic-bezier(.23,.73,.27,1)'})
 }
 new ResizeObserver(()=>measure()).observe(nav)
 nav.addEventListener('pointerdown',()=>nav.classList.add('pressed'))
 for(const ev of ['pointercancel','pointerup','pointerleave'])nav.addEventListener(ev,()=>nav.classList.remove('pressed'))
 return (page,enter)=>{
 for(const b of nav.querySelectorAll('button'))b.setAttribute('aria-current',b.classList.contains('active')?'page':'false')
 measure(true)
 if(enter&&!reduced.matches)page.animate([{opacity:.65,translate:'0 9px'},{opacity:1,translate:'0 0'}],{duration:320,easing:'ease-out'})
 }
}
