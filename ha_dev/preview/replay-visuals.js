import * as THREE from 'three'
import {GLTFLoader} from './loaders/GLTFLoader.js'

const clamp = (value, max) => Math.max(0, Math.min(max, value))
const format = (value, digits = 0) => Number.isFinite(value) ? value.toFixed(digits) : '—'
const setText = (element, text) => { if (element.textContent !== text) element.textContent = text }

export function replayHudMarkup() {
  return `<div id="replayHud" class="rpVideoHud" hidden>
    <div class="rpHudTop">
      <div class="rpHudLimit"><div class="rpHudSet"><small>MAX</small><b data-hud="target">—</b></div><b class="rpHudSign" data-hud="limit" hidden></b></div>
      <div class="rpHudCenter"><b data-hud="speed">—</b><small>km/h</small></div>
      <div class="rpHudLead" data-hud="lead" hidden><b data-hud="leadDistance"></b><small>m</small><br><b data-hud="leadSpeed"></b><small>km/h</small></div>
    </div>
    <div class="rpHudSides"><span data-hud="left"></span><span data-hud="right"></span></div>
    <div class="rpHudAlert" data-hud="alert" hidden><b data-hud="alertTitle"></b><small data-hud="alertText"></small></div>
    <div class="rpHudPedals" aria-label="오픈파일럿 요구 가감속, 브레이크, 가속 페달">
      <div><span class="rpHudTrack rpHudOp"><i data-hud="opUp"></i><i data-hud="opDown"></i></span><small>OP</small></div>
      <div><span class="rpHudTrack"><i data-hud="brake"></i></span><small>B</small></div>
      <div><span class="rpHudTrack"><i data-hud="gas"></i></span><small>A</small></div>
    </div>
  </div>`
}

export function mountReplayHud(root) {
  const ui = Object.fromEntries([...root.querySelectorAll('[data-hud]')].map(el => [el.dataset.hud, el]))
  function side(which, meta, time) {
    const indicator = ui[which]
    const blind = Boolean(meta[which + 'Blindspot'])
    const turning = meta[which + 'Blinker'] || (meta.laneChangeDirection === which && meta.laneChangeState !== 'off')
    indicator.hidden = !blind && !turning
    indicator.classList.toggle('rpBlind', blind)
    indicator.style.opacity = blind || !turning ? '1' : String(time % .8 < .46 ? 1 : .22)
    setText(indicator, blind ? 'BSD' : which === 'left' ? '◀' : '▶')
  }
  return {
    frame(frame) {
      root.hidden = !frame
      if (!frame) return
      const {sample, meta, time, camera, cruiseOverride} = frame
      const speed = sample[1] ?? meta.clusterKph
      const target = meta.vCruiseCluster ?? meta.vCruise
      const validTarget = target > 0 && target < 255
      const limited = validTarget && camera?.limitKph > 0 && camera.limitKph < target
      const leadDistance = sample[10]
      setText(ui.speed, format(speed))
      setText(ui.target, validTarget ? format(limited ? camera.limitKph : target) : '—')
      setText(ui.target.previousElementSibling, cruiseOverride && Number.isFinite(meta.pcmKph) ? format(meta.pcmKph) : 'MAX')
      ui.target.classList.toggle('rpTargetLimited', Boolean(limited || meta.sla))
      ui.limit.hidden = !(camera?.rawLimitKph > 0)
      setText(ui.limit, `${camera?.isSection ? '구간 ' : ''}${format(camera?.rawLimitKph)}`)
      ui.lead.hidden = !(leadDistance > 0)
      setText(ui.leadDistance, format(leadDistance, leadDistance < 100 ? 1 : 0))
      setText(ui.leadSpeed, format(Number.isFinite(speed) && Number.isFinite(sample[11]) ? Math.max(0, speed + sample[11] * 3.6) : null))
      side('left', meta, time)
      side('right', meta, time)
      ui.alert.hidden = !meta.alertSize || !meta.alertText1
      ui.alert.dataset.level = meta.alertStatus ?? 0
      setText(ui.alertTitle, meta.alertText1 || '')
      setText(ui.alertText, meta.alertText2 || '')
    },
    pedals(gas, brake, demand) {
      ui.gas.style.height = `${clamp(gas === true ? 100 : gas || 0, 100)}%`
      ui.brake.style.height = `${clamp(Number.isFinite(brake) ? brake : 0, 100)}%`
      ui.brake.parentElement.classList.toggle('rpBrakeActive',brake===true)
      ui.opUp.style.height = `${clamp((demand ?? 0) / 3, 1) * 50}%`
      ui.opDown.style.height = `${clamp(-(demand ?? 0) / 3, 1) * 50}%`
    },
  }
}

export function replayVehicleMarkup() {
  return `<div class="rpVehicleGroup">
    <figure class="glass rpCard rpVehicleCard">
      <h4>전륜 구동 · 제동</h4>
      <div class="rpVehicleView" data-vehicle="drive"></div>
      <figcaption><span><i></i>엔진 → DSG → 전륜 <b data-vehicle="torque">—</b></span><span><i></i>차량 전체 제동 <b data-vehicle="brake">—</b></span></figcaption>
    </figure>
    <figure class="glass rpCard rpVehicleCard">
      <h4>차체 · 자세</h4>
      <div class="rpVehicleSide" data-vehicle="side"><canvas aria-label="아테온 측면"></canvas></div>
      <figcaption><span>조향각 <b data-vehicle="steer">—</b></span><span>횡 G <b data-vehicle="lat">—</b></span><span>종 G <b data-vehicle="lon">—</b></span></figcaption>
    </figure>
  </div>`
}

export function drivetrainState({gear, speed, torque, brake}) {
  const engaged = typeof gear === 'string' && /^(?:[DSMR]|[1-7])(?:\s*\d+)?$/i.test(gear.trim())
  return {
    traction: engaged && speed > 1 && Number.isFinite(torque) ? clamp(torque / 350, 1) : 0,
    braking: Number.isFinite(brake) ? clamp(brake / 100, 1) : 0,
  }
}

export function mountReplayVehicle(root) {
  const ui = Object.fromEntries([...root.querySelectorAll('[data-vehicle]')].map(el => [el.dataset.vehicle, el]))
  const side = ui.side.querySelector('canvas')
  const resources = new Set()
  let disposed = false, renderer, observer, camera, sideCamera, scene, wheels, drivetrain, shell, pulses, curves
  let sample = {}, lastDraw = -Infinity, sideDirty = true
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  const keep = resource => { resources.add(resource); return resource }

  function draw() {
    if (!renderer || !camera || !ui.drive.clientWidth) return
    const width = ui.drive.clientWidth, height = ui.drive.clientHeight
    if (camera.right !== 1.8 * width / height) {
      camera.left = -1.8 * width / height
      camera.right = -camera.left
      camera.updateProjectionMatrix()
      sideDirty = true
    }
    if (sideDirty && ui.side.clientWidth) {
      const sideWidth = ui.side.clientWidth, sideHeight = ui.side.clientHeight
      const dpr = Math.min(devicePixelRatio || 1, 2)
      side.width = Math.round(sideWidth * dpr)
      side.height = Math.round(sideHeight * dpr)
      const span = Math.max(1.25, 2.65 * sideHeight / sideWidth)
      sideCamera.left = -span * sideWidth / sideHeight
      sideCamera.right = -sideCamera.left
      sideCamera.top = span
      sideCamera.bottom = -span
      sideCamera.updateProjectionMatrix()
      drivetrain.visible = false
      for (const wheel of wheels) wheel.material.color.copy(wheel.original)
      shell.opacity = .76
      renderer.setSize(sideWidth, sideHeight, false)
      renderer.render(scene, sideCamera)
      side.getContext('2d').drawImage(renderer.domElement, 0, 0, side.width, side.height)
      shell.opacity = .22
      drivetrain.visible = true
      sideDirty = false
    }
    const {traction, braking} = drivetrainState(sample)
    for (const wheel of wheels) wheel.material.color.copy(wheel.original).lerp(wheel.brakeColor,Math.sqrt(braking)*.79)
    for (const [index, pulse] of pulses.entries()) {
      pulse.visible = traction > 0
      const progress = reducedMotion.matches ? .7 : ((sample.seconds || 0) * (.55 + traction) + (index % 3) / 3) % 1
      pulse.position.copy(curves[Math.floor(index / 3)].getPointAt(progress))
      pulse.scale.setScalar(.8 + traction * .55)
    }
    const dpr = renderer.getPixelRatio()
    if (renderer.domElement.width !== Math.floor(width*dpr) || renderer.domElement.height !== Math.floor(height*dpr)) {
      renderer.setSize(width, height, false)
    }
    renderer.render(scene, camera)
  }

  async function load() {
    const model = (await new GLTFLoader().loadAsync('arteon-lite.glb?v=20261221-10')).scene
    const meshes = []
    model.traverse(object => {
      if (!object.isMesh) return
      meshes.push(object)
      keep(object.geometry)
      for (const material of [object.material].flat()) {
        keep(material)
        for (const value of Object.values(material)) if (value?.isTexture) keep(value)
      }
    })
    if (disposed) { for (const resource of resources) resource.dispose(); return }
    renderer = new THREE.WebGLRenderer({alpha:true, antialias:true})
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2))
    renderer.domElement.setAttribute('aria-label', '아테온 전륜 구동 및 전체 제동 시각화')
    ui.drive.replaceChildren(renderer.domElement)
    scene = new THREE.Scene()
    shell = keep(new THREE.MeshStandardMaterial({color:0xb8cce3, transparent:true, opacity:.22, depthWrite:false, roughness:.49}))
    const brakeColor=new THREE.Color(0xbf5149),wheelMats=new Map()
    for (const mesh of meshes) {
      let part=mesh
      while(part!==model&&!/MONTEVIDEO|tire|tyre|wheel|rim/i.test(part.name))part=part.parent
      if(part!==model){
        const tint=material=>{
          if(!material.color)return material
          if(!wheelMats.has(material))wheelMats.set(material,{material:keep(material.clone()),original:material.color.clone(),brakeColor})
          return wheelMats.get(material).material
        }
        mesh.material=Array.isArray(mesh.material)?mesh.material.map(tint):tint(mesh.material)
        continue
      }
      if (/^INT_|seat|interior/i.test(mesh.name)) { mesh.visible = false; continue }
      mesh.material = shell
    }
    wheels=[...wheelMats.values()]
    scene.add(model, new THREE.HemisphereLight(0xe9f4ff, 0x637496, 2.8))
    const light = new THREE.DirectionalLight(0xffffff, 3)
    light.position.set(-4, 6, -3)
    scene.add(light)
    const engine = keep(new THREE.MeshStandardMaterial({color:0x4782cb, metalness:.43, roughness:.37}))
    const motor = new THREE.Mesh(keep(new THREE.BoxGeometry(.84,.40,.53)), engine)
    motor.position.set(-.16,.48,-1.63)
    const gearbox = new THREE.Mesh(keep(new THREE.BoxGeometry(.44,.34,.44)), engine)
    gearbox.position.set(.46,.38,-1.50)
    drivetrain=new THREE.Group();drivetrain.add(motor,gearbox);scene.add(drivetrain)
    const pathMaterial = keep(new THREE.MeshBasicMaterial({color:0x6687b5,transparent:true,opacity:.65}))
    const lightMaterial = keep(new THREE.MeshBasicMaterial({color:0x4fb6ff}))
    const pulseGeometry = keep(new THREE.SphereGeometry(.065,12,8))
    curves = [-1,1].map(sign => new THREE.CatmullRomCurve3([
      new THREE.Vector3(-.18,.72,-1.64), new THREE.Vector3(.46,.56,-1.50),
      new THREE.Vector3(.35*sign,.40,-1.44), new THREE.Vector3(.89*sign,.40,-1.42),
    ]))
    pulses = curves.flatMap(curve => {
      drivetrain.add(new THREE.Mesh(keep(new THREE.TubeGeometry(curve,24,.026,6,false)),pathMaterial))
      return Array.from({length:3},()=>{
        const pulse = new THREE.Mesh(pulseGeometry,lightMaterial)
        drivetrain.add(pulse)
        return pulse
      })
    })
    camera = new THREE.OrthographicCamera(-3.2,3.2,1.8,-1.8,.1,50)
    camera.position.set(-5.6,4.2,-7)
    camera.lookAt(0,.44,0)
    sideCamera = new THREE.OrthographicCamera(-3,3,1.25,-1.25,.1,50)
    sideCamera.position.set(-8,.65,0)
    sideCamera.lookAt(0,.65,0)
    observer = new ResizeObserver(()=>{sideDirty=true; draw()})
    observer.observe(ui.drive)
    observer.observe(ui.side)
    root.dataset.vehicleReady = 'true'
    draw()
  }

  load().catch(()=>{
    if (!disposed) {
      root.dataset.vehicleReady = 'false'
      ui.drive.textContent = '3D 차량 모델을 표시할 수 없습니다.'
    }
  })
  return {
    update(values) {
      sample = values
      setText(ui.torque, Number.isFinite(values.torque) ? `${format(values.torque)} Nm` : '—')
      setText(ui.brake, typeof values.brake === 'boolean' ? (values.brake ? '작동' : '해제') : Number.isFinite(values.brake) ? `${format(values.brake)}%` : '—')
      setText(ui.steer, Number.isFinite(values.steer) ? `${format(Math.abs(values.steer))}°${Math.abs(values.steer) >= .5 ? (values.steer > 0 ? ' 왼쪽' : ' 오른쪽') : ''}` : '—')
      setText(ui.lat, format(values.lat,2))
      setText(ui.lon, format(values.lon,2))
      const now = performance.now()
      if (now-lastDraw >= 45) { lastDraw=now; draw() }
    },
    close() {
      disposed = true
      observer?.disconnect()
      renderer?.dispose()
      for (const resource of resources) resource.dispose()
    },
  }
}
