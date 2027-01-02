/*
 * Orbit controls and driving animation adapted from Carrot HA (tools/vehicle3d/viewer.src.js).
 * Copyright (c) 2026 Carrot HA contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */
import * as T from 'three'
import {GLTFLoader} from './loaders/GLTFLoader.js'
const DOOR_SECONDS=.9,ease=t=>t*t*(3-2*t),swing=t=>ease(ease(t))
const DEG=Math.PI/180,OPEN={door:60*DEG,boot:75*DEG,shelf:41*DEG}
// 방향마다 밝기를 계산해 만드는 야외 배경. 차 좌우가 같게 보이도록 대칭이다.
function outdoors(){
  const W=2048,H=1024,px=new Float32Array(W*H*4),mix=(a,b,t)=>a+(b-a)*t,step=(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t)}
  for(let j=0;j<H;j++){
    const el=((j+.5)/H-.5)*Math.PI,y=Math.sin(el),h=Math.cos(el)
    for(let i=0;i<W;i++){
      const az=((i+.5)/W-.5)*2*Math.PI,x=Math.abs(h*Math.cos(az)),z=h*Math.sin(az)
      let c
      if(y<0)c=[.2,.198,.195].map(v=>v*mix(.55,1,step(0,.5,-y)))
      else{
        const u=x/(y+.001),v=z/(y+.001),cloud=.86+.14*Math.sin(u*1.7+1)*Math.cos(v*1.3)
        c=[4.2,4.25,4.3].map(q=>q*cloud*mix(.8,1,y))
        // 다리: 차를 가로지르는 넓은 판 하나와 좁은 판 하나
        const deck=Math.max(step(-.62,-.56,v)*(1-step(.5,.56,v)),step(.86,.9,v)*(1-step(2.1,2.16,v)))
        c=c.map(q=>mix(q,.16,deck))
        // 지평선의 나무와 언덕
        const edge=.13+.035*Math.sin(az*2+.6)*Math.sin(az*2+.6)+.012*Math.sin(az*14)
        const tree=1-step(edge-.012,edge+.012,y);c=c.map((q,k)=>mix(q,[.13,.14,.125][k],tree))
      }
      const o=(j*W+i)*4;px[o]=c[0];px[o+1]=c[1];px[o+2]=c[2];px[o+3]=1
    }
  }
  const t=new T.DataTexture(px,W,H,T.RGBAFormat,T.FloatType);t.mapping=T.EquirectangularReflectionMapping;t.colorSpace=T.LinearSRGBColorSpace;t.magFilter=t.minFilter=T.LinearFilter;t.needsUpdate=true;return t
}
// 그릴 안쪽은 보닛과 범퍼에 가려 어둡다. 위를 보는 면이 하늘을 비추지 않도록 앞쪽 부품에만 그늘을 넣는다.
function shadeGrille(car){
  const front=new T.Box3().setFromObject(car).min.z,p=new T.Vector3(),shaded=new Map()
  car.traverse(o=>{
    if(!o.isMesh||!/^(Object_38|Object_58|R-Line_(Grille|Duct|Vent|Chrome))/.test(o.name))return
    const lamp=o.name.startsWith('Object_58'),P=o.geometry.attributes.position,shade=new Float32Array(P.count*2)
    for(let i=0;i<P.count;i++){
      p.fromBufferAttribute(P,i).applyMatrix4(o.matrixWorld)
      if(p.z<front+.62&&p.y<.84&&!(/Chrome/.test(o.name)&&Math.abs(p.x)>.5)){shade[i*2]=1;shade[i*2+1]=lamp?.68:/Chrome/.test(o.name)?0:.12}
    }
    o.geometry=o.geometry.clone();o.geometry.setAttribute('shade',new T.BufferAttribute(shade,2))
    if(!shaded.has(o.material)){
      const copy=o.material.clone()
      copy.onBeforeCompile=q=>{
        q.vertexShader='attribute vec2 shade;varying vec2 vShade;\n'+q.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvShade=shade;')
        q.fragmentShader='varying vec2 vShade;\n'+q.fragmentShader.replace('#include <opaque_fragment>',`
          vec3 flatNormal=normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition)));
          float upward=abs((vec4(flatNormal,0.)*viewMatrix).y);
          outgoingLight*=mix(1.,(1.-.96*smoothstep(.3,.7,upward))*(1.-vShade.y),vShade.x);
          #include <opaque_fragment>`)
      }
      copy.customProgramCacheKey=()=>'arteon-grille'
      shaded.set(o.material,copy)
    }
    o.material=shaded.get(o.material)
  })
}
// 사이드미러 덮개는 도장이 아니라 무광 크롬이다. 앞문 도장에서 그 부분만 떼어 재질을 바꾼다.
function chromeMirrors(car){
  const p=new T.Vector3(),chrome=new T.MeshStandardMaterial({name:'Mirror satin chrome',color:0xa9abad,metalness:1,roughness:.2})
  const doors=[];car.traverse(o=>{if(o.isMesh&&/^Object_(105|120)(_|$)/.test(o.name))doors.push(o)})
  for(const o of doors){
    const g=o.geometry,P=g.attributes.position,index=g.index,mirror=[],rest=[]
    const side=Array.from({length:P.count},(_,i)=>{p.fromBufferAttribute(P,i).applyMatrix4(o.matrixWorld);return Math.abs(p.x)>.9&&p.y>.84})
    for(let i=0;i<index.count;i+=3){const t=[index.getX(i),index.getX(i+1),index.getX(i+2)];(t.every(k=>side[k])?mirror:rest).push(...t)}
    if(!mirror.length)continue
    const cap=new T.Mesh(g.clone(),chrome);cap.geometry.setIndex(mirror);cap.name='MirrorCap';o.geometry=g.clone();o.geometry.setIndex(rest);o.add(cap)
  }
}
export async function vehicle(host,state){
 const renderer=new T.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true,powerPreference:'high-performance'})
 renderer.outputColorSpace=T.SRGBColorSpace
 renderer.toneMapping=T.ACESFilmicToneMapping
 renderer.toneMappingExposure=1
 const scene=new T.Scene(),cam=new T.PerspectiveCamera(25,1,.05,100)
 const carLoad=new GLTFLoader().loadAsync('/local/sunnypilot_arteon/preview/arteon-lite.glb',e=>state.progress?.(e.loaded/(e.total||27374700)))
 // 차에 비치는 것은 모두 여기서 온다. 실제 사진처럼 흐린 하늘, 위쪽 다리, 어두운 나무와 아스팔트다.
 const pm=new T.PMREMGenerator(renderer),sky=outdoors(),environmentTarget=pm.fromEquirectangular(sky)
 scene.environment=environmentTarget.texture;sky.dispose();pm.dispose()
 const car=(await carLoad).scene
 const stage=new T.Group()
 scene.add(stage);stage.add(car)
 const road=new T.Group()
 road.visible=false
 scene.add(road)
 const manualLaneColor=new T.Color(0x9aa3a8),openpilotLaneColor=new T.Color(0x1fff5e)
 const lane=new T.MeshBasicMaterial({color:manualLaneColor,transparent:true,opacity:0,depthWrite:false})
 const dashCount=14,dashPeriod=3,roadLength=dashCount*dashPeriod
 const dashGeometry=new T.PlaneGeometry(.14,1.4)
 for(let i=0;i<dashCount;i++){
   for(const x of [-1.9,1.9]){
     const dash=new T.Mesh(dashGeometry,lane)
     dash.rotation.x=-Math.PI/2
     dash.position.set(x,-.048,0)
     road.add(dash)
   }
 }
 const pad=document.createElement('canvas');pad.width=512;pad.height=1024
 const c=pad.getContext('2d')
 c.filter='blur(42px)';c.fillStyle='#00000052';c.fillRect(89,113,334,798)
 c.filter='blur(16px)';c.fillStyle='#0000006b';c.fillRect(110,151,292,722)
 for(const x of [111,401])for(const y of [260,735])c.fillRect(x-28,y-42,56,84)
 const shadow=new T.Mesh(new T.PlaneGeometry(3.15,6.3),new T.MeshBasicMaterial({map:new T.CanvasTexture(pad),transparent:true,depthWrite:false}))
 shadow.rotation.x=-Math.PI/2;shadow.position.y=-.035;stage.add(shadow)
 const sidedMaterials=new Map()
 const wheels=[],panels=[],lamps=[]
 car.traverse(o=>{
 const name=o.name
 // 피릿 실버 메탈릭(LB7S). 공식 색값이 없어 실제 차 사진의 문짝과 능선 밝기에 맞췄다.
 if(o.material?.name.startsWith('Pyrite')){
 const m=o.material;m.color.setHex(0x797b7e);m.metalness=.6;m.roughness=.42
 if(m.isMeshPhysicalMaterial){m.clearcoat=1;m.clearcoatRoughness=.02}
 }
 if(o.material?.name?.startsWith('Windows')){
 const m=o.material;m.color.setHex(0x040505);m.transparent=true;m.opacity=.96;m.roughness=.02;m.metalness=0
 if(m.isMeshPhysicalMaterial)m.ior=1.9
 m.needsUpdate=true
 }
 if(/^MONTEVIDEO_20_(FL|FR|RL|RR)_/.test(name))wheels.push(o)
 const part=name.match(/^(?:EXT|INT)_(?:DOOR_(FL|FR|RL|RR)|TRUNK_LID|BACK_SHELF)_/)
 if(part)panels.push({o,k:part[1]||(name.includes('BACK_SHELF')?'shelf':'boot'),q:o.quaternion.clone(),v:0})
 if(o.material?.name.match(/^Glow_(DRL|Red)/)&&!lamps.includes(o.material)){o.material.color.multiplyScalar(.22);lamps.push(o.material)}
 if(part)o.traverse(child=>{
   if(!child.isMesh)return
   const sided=m=>{
     if(m.transparent||m.transmission>0||/glass|window/i.test(m.name)||m.side===T.DoubleSide)return m
     if(!sidedMaterials.has(m)){const copy=m.clone();copy.side=T.DoubleSide;sidedMaterials.set(m,copy)}
     return sidedMaterials.get(m)
   }
   child.material=Array.isArray(child.material)?child.material.map(sided):sided(child.material)
 })
 })
 car.updateMatrixWorld(true);shadeGrille(car);chromeMirrors(car)
 const wheelSize=wheels.length?new T.Box3().setFromObject(wheels[0]).getSize(new T.Vector3()).y:0
 const wheelRadius=wheelSize>.1?wheelSize/2:.34
 const canvas=renderer.domElement
 canvas.setAttribute('aria-label','아테온 3D · 드래그로 회전, 두 손가락 또는 휠로 확대')
 canvas.style.cssText='display:block;width:100%;height:100%;touch-action:none;visibility:hidden'
 host.appendChild(canvas)
 // Orbit input and camera damping adapted from Carrot HA, tools/vehicle3d/viewer.src.js.
 const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)')
 const parkedFocus=new T.Vector3(.12,.56,-.16),bootFocus=new T.Vector3(.12,.86,-.02)
 const parkedAngle=new T.Spherical().setFromVector3(new T.Vector3(-.86,.181,-.72))
 // ID.4 is +Z forward, while the Arteon is -Z forward.
 const drivingFocus=new T.Vector3(0,.55,-.85)
 const drivingDirection=new T.Vector3(4.4,3.5,3.85).sub(drivingFocus)
 const drivingAngle=new T.Spherical().setFromVector3(drivingDirection)
 const drivingFov=13
 const drivingHalfFov=T.MathUtils.degToRad(drivingFov/2)
 drivingAngle.radius*=Math.tan(T.MathUtils.degToRad(15))/Math.tan(drivingHalfFov)
 const orbit=new T.Spherical()
 const cameraTarget=new T.Vector3(),cameraFocus=new T.Vector3()
 const offset={yaw:0,pitch:0,zoom:1}
 let driveView=!!state.drive,roadLevel=0,lampLevel=0,shownKph=0,roadScroll=0
 let dirty=true,last=0,visible=true,frame=0,disposed=false,ready=false
 let entering=!reducedMotion.matches,previous=11
 function wake(){
   if(ready&&!disposed&&visible&&!document.hidden&&!frame){
     last=performance.now()
     frame=requestAnimationFrame(draw)
   }
 }
 function changed(){dirty=true;wake()}
 function resume(){if(!document.hidden)changed()}
 const visibility=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;if(visible)changed()})
 visibility.observe(host)
 document.addEventListener('visibilitychange',resume)
 function arrive(){
   entering=false;car.position.z=shadow.position.z=0;car.rotation.x=0
   host.dataset.entry='parked';dirty=true
 }
 function resetOrbit(){offset.yaw=offset.pitch=0;offset.zoom=1}
 function home(){resetOrbit();changed()}
 function targetCamera(){
   const fov=driveView?drivingFov:25
   const focus=driveView?drivingFocus:state.boot?bootFocus:parkedFocus
   const baseAngle=driveView?drivingAngle:parkedAngle
   const visibleWidth=2*drivingAngle.radius*Math.tan(drivingHalfFov)*cam.aspect
   const distance=driveView
     ?drivingAngle.radius*T.MathUtils.clamp(5.6/visibleWidth,.8,1.7)*1.36
     :Math.max(7.25,5.85/(2*Math.tan(T.MathUtils.degToRad(fov/2))*cam.aspect))*(state.boot?1.5:state.FL||state.FR||state.RL||state.RR?1.34:1.04)
   const phi=T.MathUtils.clamp(baseAngle.phi+offset.pitch,.02,Math.PI/2)
   offset.pitch=phi-baseAngle.phi
   orbit.set(distance*offset.zoom,phi,baseAngle.theta+offset.yaw)
   cameraTarget.setFromSpherical(orbit).add(focus)
   return {focus,fov}
 }
 const pointers=new Map()
 let drag=null,pinch=null
 const clampZoom=z=>T.MathUtils.clamp(z,.7,1.5)
 const gap=()=>{const [a,b]=pointers.values();return Math.hypot(a.x-b.x,a.y-b.y)}
 canvas.addEventListener('pointerdown',e=>{
   if(e.button!==0||pointers.size>=2)return
   pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
   canvas.style.cursor='grabbing'
   if(pointers.size===2){
     pinch={distance:gap(),zoom:offset.zoom}
     drag=null
     for(const id of pointers.keys())canvas.setPointerCapture(id)
     if(entering)arrive()
     changed()
   }else drag={id:e.pointerId,x:e.clientX,y:e.clientY,moved:false}
 })
 canvas.addEventListener('pointermove',e=>{
   if(!pointers.has(e.pointerId))return
   pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
   if(pinch){
     offset.zoom=clampZoom(pinch.zoom*pinch.distance/Math.max(1,gap()))
     changed()
     return
   }
   if(!drag||drag.id!==e.pointerId)return
   const dx=e.clientX-drag.x,dy=e.clientY-drag.y
   if(!drag.moved&&Math.abs(dx)+Math.abs(dy)<4)return
   if(!drag.moved){
     canvas.setPointerCapture(e.pointerId)
     drag.moved=true
     if(entering)arrive()
   }
   drag.x=e.clientX;drag.y=e.clientY
   offset.yaw-=dx*.006
   offset.pitch-=dy*.005
   changed()
 })
 function endPointer(e){
   pointers.delete(e.pointerId)
   if(pointers.size<2)pinch=null
   if(drag?.id===e.pointerId)drag=null
   if(!pointers.size)canvas.style.cursor='grab'
 }
 for(const event of ['pointerup','pointercancel','lostpointercapture','pointerleave']){
   canvas.addEventListener(event,endPointer)
 }
 canvas.addEventListener('wheel',e=>{
   e.preventDefault()
   if(entering)arrive()
   const dy=e.deltaY*(e.deltaMode===1?33:e.deltaMode===2?400:1)
   offset.zoom=clampZoom(offset.zoom*Math.exp(T.MathUtils.clamp(dy,-150,150)*.0025))
   changed()
 },{passive:false})
 canvas.addEventListener('dblclick',home)
 function layout(){
   const {clientWidth:w,clientHeight:h}=host
   if(!w||!h)return
   renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2))
   renderer.setSize(w,h,false)
   cam.aspect=w/h
   cam.updateProjectionMatrix()
   changed()
 }
 const sizes=new ResizeObserver(layout);sizes.observe(host)
 let started
 layout()
 const initialView=targetCamera()
 cameraFocus.copy(initialView.focus)
 cam.position.copy(cameraTarget);cam.lookAt(cameraFocus)
 cam.fov=initialView.fov;cam.updateProjectionMatrix()
 await renderer.compileAsync(scene,cam)
 host.firstChild?.nodeType===3&&host.firstChild.remove()
 canvas.style.visibility='visible'
 ready=true
 if(!entering)arrive()
 function draw(now){
 frame=0
 if(disposed||!visible||document.hidden||!host.clientWidth)return
 const dt=T.MathUtils.clamp((now-last)/1000,0,.1);last=now
 if(!!state.drive!==driveView){driveView=!!state.drive;resetOrbit()}
 const {focus,fov}=targetCamera()
 const cameraMoving=cam.position.distanceToSquared(cameraTarget)>.003**2
   ||cameraFocus.distanceToSquared(focus)>.003**2||Math.abs(cam.fov-fov)>.003
 if(cameraMoving){
   const blend=reducedMotion.matches?1:1-Math.exp(-dt*4.2)
   cam.position.lerp(cameraTarget,blend)
   cameraFocus.lerp(focus,blend)
   cam.fov=T.MathUtils.lerp(cam.fov,fov,blend)
   cam.updateProjectionMatrix()
   cam.lookAt(cameraFocus)
   dirty=true
 }
 let animating=entering||cameraMoving
 if(entering){
   if(state.drive||state.FL||state.FR||state.RL||state.RR||state.boot)arrive()
   else{
     started??=now
     const elapsed=(now-started)/1000
     const p=Math.min(1,elapsed/1.85),z=11*(1-p)**2.15
     car.position.z=shadow.position.z=z
     car.rotation.x=-.009*Math.sin(Math.PI*p)**2+.006*Math.sin(5*Math.PI*p)*p*(1-p)
     for(const w of wheels)w.rotateX((z-previous)/.34)
     previous=z;dirty=true;host.dataset.entry='arriving'
     if(p>=1)arrive()
   }
 }
 const roadTarget=driveView?1:0
 const previousRoadLevel=roadLevel
 roadLevel=Math.abs(roadLevel-roadTarget)<.002?roadTarget:T.MathUtils.lerp(roadLevel,roadTarget,1-Math.exp(-dt*3))
 const laneTarget=state.op?openpilotLaneColor:manualLaneColor
 const colorChanging=roadLevel>.01&&!lane.color.equals(laneTarget)
 if(colorChanging){
   lane.color.lerp(laneTarget,1-Math.exp(-dt*6))
   const error=Math.abs(lane.color.r-laneTarget.r)+Math.abs(lane.color.g-laneTarget.g)+Math.abs(lane.color.b-laneTarget.b)
   if(error<.0005)lane.color.copy(laneTarget)
 }else if(roadLevel<=.01)lane.color.copy(laneTarget)
 lane.opacity=roadLevel*(state.op ? .9 : .55)
 road.visible=roadLevel>.01
 const speedTarget=!driveView?0:Number.isFinite(state.speed)?T.MathUtils.clamp(state.speed,0,140):40
 const previousKph=shownKph
 shownKph=T.MathUtils.lerp(shownKph,speedTarget,1-Math.exp(-dt*2.5))
 if(speedTarget===0&&shownKph<.3)shownKph=0
 const distance=shownKph/3.6*.5*dt
 roadScroll=(roadScroll+distance)%dashPeriod
 if(road.visible){
   for(let i=0;i<road.children.length;i++){
     road.children[i].position.z=(Math.floor(i/2)*dashPeriod+roadScroll)%roadLength-roadLength/2
   }
 }
 if(shownKph>0){for(const wheel of wheels)wheel.rotateX(-distance/wheelRadius)}
 car.rotation.z=shownKph>0?-Math.sin(now/380)*.0025*Math.min(1,shownKph/20):0
 dirty||=shownKph>0||previousKph>0||roadLevel!==previousRoadLevel||colorChanging
 animating||=shownKph>0||speedTarget>0||roadLevel!==roadTarget||colorChanging
 for(const p of panels){
   const want=!driveView&&state[p.k==='shelf'?'boot':p.k]?1:0
   if(p.v===want)continue
   p.v=p.v<want?Math.min(want,p.v+dt/DOOR_SECONDS):Math.max(want,p.v-dt/DOOR_SECONDS)
   const a=swing(p.v);p.o.quaternion.copy(p.q)
   if(p.k==='boot')p.o.rotateX(-OPEN.boot*a);else if(p.k==='shelf')p.o.rotateX(-OPEN.shelf*a);else p.o.rotateY((p.k.endsWith('L')?-1:1)*OPEN.door*a)
   animating||=p.v!==want;dirty=true
 }
 const lampTarget=state.light?1:0
 if(lampLevel!==lampTarget){
   lampLevel=Math.abs(lampLevel-lampTarget)<.002?lampTarget:T.MathUtils.lerp(lampLevel,lampTarget,1-Math.exp(-dt*7))
   animating||=lampLevel!==lampTarget;dirty=true
 }
 if(dirty){
 for(const l of lamps){l.emissive.setHex(l.name.includes('Red')?0xff1020:0xcceeff);l.emissiveIntensity=4*lampLevel}
 renderer.render(scene,cam);dirty=false
 }
 if(visible&&animating)frame=requestAnimationFrame(draw)
 }
 wake()
 function dispose(){
   disposed=true;cancelAnimationFrame(frame);visibility.disconnect();sizes.disconnect()
   document.removeEventListener('visibilitychange',resume)
   const geometries=new Set(),materials=new Set(sidedMaterials.keys()),textures=new Set()
   scene.traverse(o=>{if(o.geometry)geometries.add(o.geometry);if(o.material)for(const m of [].concat(o.material))materials.add(m)})
   for(const m of materials){for(const v of Object.values(m))if(v?.isTexture)textures.add(v);m.dispose()}
   for(const g of geometries)g.dispose()
   for(const texture of textures)texture.dispose()
   environmentTarget?.dispose();renderer.dispose();renderer.forceContextLoss();canvas.remove()
 }
 return {home,update:changed,dispose,wheels:wheels.length,panels:panels.length,get motion(){return {lamp:lampLevel,...Object.fromEntries(panels.map(p=>[p.k,2*Math.acos(Math.min(1,Math.abs(p.o.quaternion.dot(p.q))))/DEG]))}}}
}
