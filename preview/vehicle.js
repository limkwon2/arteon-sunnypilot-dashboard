import * as T from 'three'
import {GLTFLoader} from './loaders/GLTFLoader.js'
import {RoomEnvironment} from './RoomEnvironment.js'
import {RGBELoader} from './loaders/RGBELoader.js'
import hdri from './lighting.js'
import {OrbitControls} from './OrbitControls.js'
export async function vehicle(host,state){
 const renderer=new T.WebGLRenderer({alpha:true,antialias:true,powerPreference:'high-performance'})
 renderer.setPixelRatio(Math.min(devicePixelRatio,1.35))
 renderer.toneMapping=T.ACESFilmicToneMapping
 renderer.toneMappingExposure=1.04
 const scene=new T.Scene(),cam=new T.PerspectiveCamera(25,1,.05,100)
 const carLoad=new GLTFLoader().loadAsync('arteon-lite.glb?v=20261221-10').catch(()=>new GLTFLoader().loadAsync('car.glb'))
 let environmentTarget
 const pm=new T.PMREMGenerator(renderer)
 try{
 const env=await new RGBELoader().loadAsync(hdri)
 environmentTarget=pm.fromEquirectangular(env);scene.environment=environmentTarget.texture
 scene.environmentRotation.y=1.2
 scene.environmentIntensity=1.18
 env.dispose()
 }catch{const room=new RoomEnvironment();environmentTarget=pm.fromScene(room,.035);scene.environment=environmentTarget.texture;room.dispose()}
 pm.dispose()
 const key=new T.DirectionalLight(0xfffaff,1.7)
 key.position.set(-4,7,-3)
 const rim=new T.DirectionalLight(0x99cbff,3.8)
 rim.position.set(2,3,4)
 scene.add(key,rim,new T.HemisphereLight(0xdfeeff,0x9aa7bb,.74))
 const car=(await carLoad).scene
 const stage=new T.Group()
 scene.add(stage);stage.add(car)
 const disk=new T.Group()
 stage.add(disk)
 const surface=document.createElement('canvas');surface.width=surface.height=1024
 const ink=surface.getContext('2d')
 const steel=ink.createRadialGradient(438,385,12,512,512,570)
 steel.addColorStop(0,'#899aad');steel.addColorStop(.78,'#62798f');steel.addColorStop(1,'#43556c')
 ink.fillStyle=steel;ink.fillRect(0,0,1024,1024);ink.translate(512,512)
 for(const radius of [410,472,490,505]){
 ink.beginPath();ink.arc(0,0,radius,0,Math.PI*2)
 ink.lineWidth=radius===505?6:2;ink.strokeStyle=radius===505?'#c0e9ff':'#cedff35c';ink.stroke()
 }
 for(let i=0;i<120;i++){
 ink.fillStyle=i%10===0?'#e6f8ff':'#b4c5dc85'
 ink.fillRect(474,-1,i%10===0?16:6,i%10===0?3:2);ink.rotate(Math.PI/60)
 }
 ink.fillStyle='#b7f1ff';ink.beginPath();ink.moveTo(0,456);ink.lineTo(-15,477);ink.lineTo(15,477);ink.fill()
 const surfaceMap=new T.CanvasTexture(surface);surfaceMap.colorSpace=T.SRGBColorSpace;surfaceMap.anisotropy=4
 const deck=new T.Mesh(new T.CircleGeometry(2.87,112),new T.MeshBasicMaterial({map:surfaceMap,toneMapped:false}))
 deck.rotation.x=-Math.PI/2;deck.position.y=-.046
 const rimMesh=new T.Mesh(new T.CylinderGeometry(2.87,2.85,.075,112,1,true),new T.MeshStandardMaterial({color:0x425a74,roughness:.31,metalness:.72}))
 rimMesh.position.y=-.085
 const strip=new T.Mesh(new T.TorusGeometry(2.854,.009,6,112),new T.MeshBasicMaterial({color:0x91dfff,toneMapped:false}))
 strip.rotation.x=Math.PI/2;strip.position.y=-.105
 disk.add(deck,rimMesh,strip)
 const road=new T.Group()
 scene.add(road)
 const asphalt=new T.Mesh(new T.PlaneGeometry(3.86,28),new T.MeshBasicMaterial({transparent:true,opacity:.48,color:0x14243c,depthWrite:false}))
 asphalt.rotation.x=-Math.PI/2;asphalt.position.y=-.065;asphalt.renderOrder=-5;road.add(asphalt)
 const lane=new T.MeshBasicMaterial({color:0xffffff,toneMapped:false})
 const halo=new T.MeshBasicMaterial({color:0x28ffae,transparent:true,opacity:.23,depthWrite:false,toneMapped:false})
 const strokes=new T.Group();road.add(strokes)
 for(const x of [-1.72,1.72]){
 for(const [width,length,mat] of [[.28,28,halo],[.065,1.15,lane]]){
 const geo=new T.PlaneGeometry(width,length)
 for(let i=length>2?0:-6;i<=(length>2?0:6);i++){
 const obj=new T.Mesh(geo,mat)
 obj.rotation.x=-Math.PI/2;obj.position.set(x,-.048,i*2.05)
 ;(mat===halo?road:strokes).add(obj)
 }}}
 const pad=document.createElement('canvas');pad.width=512;pad.height=1024
 const c=pad.getContext('2d')
 c.filter='blur(42px)';c.fillStyle='#0a14299c';c.fillRect(89,113,334,798)
 c.filter='blur(16px)';c.fillStyle='#071022bb';c.fillRect(110,151,292,722)
 for(const x of [111,401])for(const y of [260,735])c.fillRect(x-28,y-42,56,84)
 const shadow=new T.Mesh(new T.PlaneGeometry(3.15,6.3),new T.MeshBasicMaterial({map:new T.CanvasTexture(pad),transparent:true,depthWrite:false}))
 shadow.rotation.x=-Math.PI/2;shadow.position.y=-.035;stage.add(shadow)
 const sidedMaterials=new Map()
 const wheels=[],panels=[],lamps=[]
 car.traverse(o=>{
 const name=o.name
 if(o.material?.name.startsWith('Pyrite')){
 const m=o.material;m.color.setHex(0xb3c2d5);m.metalness=.73;m.roughness=.22
 if(m.isMeshPhysicalMaterial){m.clearcoat=1;m.clearcoatRoughness=.09}
 }
 if(/^MONTEVIDEO_20_(FL|FR|RL|RR)_/.test(name))wheels.push(o)
 const part=name.match(/^(?:EXT|INT)_(?:DOOR_(FL|FR|RL|RR)|TRUNK_LID|BACK_SHELF)_/)
 if(part)panels.push({o,k:part[1]||(name.includes('BACK_SHELF')?'shelf':'boot'),q:o.quaternion.clone(),a:0})
 if(o.material?.name.match(/^Glow_(DRL|Red)/))lamps.push(o.material)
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
 const canvas=renderer.domElement
 canvas.setAttribute('aria-label','아테온 V7 · 드래그로 회전, 휠로 확대')
 canvas.style.visibility='hidden'
 host.appendChild(canvas)
 const controls=new OrbitControls(cam,canvas)
 controls.enablePan=false;controls.maxPolarAngle=Math.PI*.49;controls.minDistance=3;controls.maxDistance=20
 controls.target.set(.12,.56,-.16)
 let dirty=true,last=0,drag=null,visible=true
 let frame=0,disposed=false
 function wake(){if(!disposed&&visible&&!document.hidden&&!frame)frame=requestAnimationFrame(draw)}
 function changed(){dirty=true;wake()}
 const visibility=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;if(visible)changed()})
 visibility.observe(host)
 document.addEventListener('visibilitychange',wake)
 canvas.addEventListener('pointerdown',e=>{
   if(!state.drive&&!drag){
     drag={id:e.pointerId,x:e.clientX}
     if(state.spin){state.spin=false;host.dispatchEvent(new Event('spinchange'))}
   }
 })
 canvas.addEventListener('pointermove',e=>{
   if(!drag||e.pointerId!==drag.id||state.drive)return
   stage.rotation.y+=(e.clientX-drag.x)*Math.PI*2/Math.max(260,host.clientWidth)
   drag.x=e.clientX;changed()
 })
 for(const ev of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(ev,e=>{if(drag?.id===e.pointerId)drag=null})
 let entering=!matchMedia('(prefers-reduced-motion: reduce)').matches,elapsed=0,previous=11
 function arrive(){
   entering=false;car.position.z=shadow.position.z=0;car.rotation.x=0
   host.dataset.entry='parked';dirty=true
 }
 controls.addEventListener('start',arrive)
 controls.addEventListener('change',changed)
 function home(reset=true){
 if(reset){stage.rotation.y=0;state.spin=false;host.dispatchEvent(new Event('spinchange'))}
 const d=Math.max(7.25,14.85/cam.aspect)
 cam.position.copy(controls.target).addScaledVector(new T.Vector3(-.86,.181,-.72).normalize(),d)
 controls.minAzimuthAngle=controls.maxAzimuthAngle=Math.atan2(-.86,-.72)
 controls.update();changed()
 }
 function layout(){
 let {clientWidth:w,clientHeight:h}=host;if(!w||!h)return
 renderer.setSize(w,h);cam.aspect=w/h;cam.updateProjectionMatrix();home(false)
 }
 const sizes=new ResizeObserver(layout);sizes.observe(host)
 let started
 layout()
 await renderer.compileAsync(scene,cam)
 renderer.render(scene,cam)
 await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
 host.firstChild?.nodeType===3&&host.firstChild.remove()
 canvas.style.visibility='visible'
 if(!entering)arrive()
 function draw(now){
 frame=0
 if(disposed||!visible||document.hidden||!host.clientWidth)return
 if(now-last<(entering?15:30)){wake();return}
 if(!dirty&&!entering&&!state.drive&&!state.spin&&!panels.some(p=>p.a!==(p.k==='shelf'?(state.boot?-.68:0):state[p.k]?(p.k==='boot'?-1:p.k.endsWith('L')?-.98:.98):0)))return
 const dt=Math.min(.06,(now-last)/1000);last=now
 controls.minAzimuthAngle=state.drive?-Infinity:Math.atan2(-.86,-.72)
 controls.maxAzimuthAngle=state.drive?Infinity:Math.atan2(-.86,-.72)
 if(state.drive){stage.rotation.y=0;state.spin=false}
 if(!state.drive&&state.spin&&!entering){stage.rotation.y+=dt*.072;dirty=true}
 disk.visible=!state.drive
 if(entering){
   if(state.drive||state.FL||state.FR||state.RL||state.RR||state.boot)arrive()
   else{
     started??=now
     elapsed=(now-started)/1000
     const p=Math.min(1,elapsed/1.85),z=11*(1-p)**2.15
     car.position.z=shadow.position.z=z
     car.rotation.x=-.009*Math.sin(Math.PI*p)**2+.006*Math.sin(5*Math.PI*p)*p*(1-p)
     for(const w of wheels)w.rotateX((z-previous)/.34)
     previous=z;dirty=true;host.dataset.entry='arriving'
     if(p>=1)arrive()
   }
 }
 if(state.drive){
 const delta=dt*state.speed/3.6*.24
 for(const w of wheels)w.rotateX(-delta/.34)
 strokes.position.z=(strokes.position.z+delta)%2.05
 dirty=true}
 for(const p of panels){
 const target=p.k==='shelf'?(state.boot?-.68:0):state[p.k]?(p.k==='boot'?-1:p.k.endsWith('L')?-.98:.98):0
 if(p.a!==target){
 p.a=Math.abs(target-p.a)<.005?target:T.MathUtils.lerp(p.a,target,Math.min(1,dt*10))
 p.o.quaternion.copy(p.q);if(p.k==='boot'||p.k==='shelf')p.o.rotateX(p.a);else p.o.rotateY(p.a)
 dirty=true
 }}
 if(dirty){
 road.visible=!!state.drive
 lane.color.setHex(state.op?0x35ff9e:0xffffff)
 halo.color.setHex(state.op?0x00ff92:0xb5d8ff)
 for(const l of lamps){l.emissive.setHex(l.name.includes('Red')?0xff1020:0xcceeff);l.emissiveIntensity=state.light?4:0}
 renderer.toneMappingExposure=state.night ? .82 : 1.04
 renderer.render(scene,cam);dirty=false
 }
 wake()}
 wake()
 function dispose(){
   disposed=true;cancelAnimationFrame(frame);visibility.disconnect();sizes.disconnect()
   document.removeEventListener('visibilitychange',wake);controls.dispose()
   const geometries=new Set(),materials=new Set(sidedMaterials.keys()),textures=new Set()
   scene.traverse(o=>{if(o.geometry)geometries.add(o.geometry);if(o.material)for(const m of [].concat(o.material))materials.add(m)})
   for(const m of materials){for(const v of Object.values(m))if(v?.isTexture)textures.add(v);m.dispose()}
   for(const g of geometries)g.dispose()
   for(const texture of textures)texture.dispose()
   environmentTarget?.dispose();renderer.dispose();renderer.forceContextLoss();canvas.remove()
 }
 return {home,update:changed,dispose,wheels:wheels.length,panels:panels.length}
}
