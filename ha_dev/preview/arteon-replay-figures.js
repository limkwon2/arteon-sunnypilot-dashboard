const profile='M12 71 17 58Q28 51 62 48L91 41Q119 18 152 16L196 16Q228 19 267 42L297 46 310 57 310 76 297 81H274A21 21 0 0 0 232 81H89A21 21 0 0 0 47 81H25L12 76Z'
const glazing='M100 44Q130 21 154 21H195Q224 25 253 43L100 46Z'
const seams='M143 22 136 45 132 76M191 21 200 45 207 76M201 49 220 49M134 49 151 49M86 73H232M18 61 47 57 56 61 20 66M274 48 302 52 305 56 282 55'

export function arteonSideProfile(){
 return `<svg class="iceSide" viewBox="0 0 324 114" role="img" aria-label="아테온 측면과 도로 경사">
  <path d="M4 92H320" stroke="var(--o-line-2)"/>
  <g id="iceIncline"><path id="iceGradeLine" d="M4 69H320" stroke="var(--o-accent)" hidden/>
  <g fill="var(--o-bg)" stroke="var(--o-ink)" stroke-width="1.5" stroke-linejoin="round">
   <path d="${profile}"/><path d="${glazing}" fill="var(--o-line)"/><path d="${seams}" fill="none" stroke-width="1.1"/>
   <circle cx="68" cy="78" r="17"/><circle cx="253" cy="78" r="17"/><circle cx="68" cy="78" r="11"/><circle cx="253" cy="78" r="11"/>
  </g></g>
 </svg>`
}

function wheel(x,y){
 return `<g transform="translate(${x} ${y}) rotate(-22)">
  <ellipse cx="-9" rx="18" ry="27" fill="#292e35"/>
  <ellipse rx="19" ry="27" fill="#343a43"/>
  <ellipse rx="12" ry="18" fill="#aeb7c2"/>
  <path d="M0-17V17M-10-9 10 9M-10 9 10-9" stroke="#555e69" stroke-width="2"/>
  <ellipse class="iceWheelBrake" rx="19" ry="27" fill="#b32430" opacity="0"/>
  <ellipse rx="4" ry="5" fill="#677381"/>
 </g>`
}

export function arteonDriveFigure(){
 return `<svg class="iceVehicle" viewBox="0 0 490 300" role="img" aria-label="아테온 전륜 구동 및 차량 전체 제동">
  <path d="M61 190 229 263 430 174 264 99Z" fill="#9aa5b6" opacity=".09"/>
  <path d="M79 154 251 72 421 146 249 230Z" fill="#b3bdc9" opacity=".23"/>
  <g fill="none" stroke="#7e8896" stroke-width="9" stroke-linecap="round"><path d="M118 173 258 234M257 106 391 165"/></g>
  ${wheel(257,106)}${wheel(118,173)}
  <path d="M87 145 134 122 178 140 126 165 87 151Z" fill="#647186"/><path d="M87 145 126 165 126 180 87 161Z" fill="#4e5869"/><path d="M126 165 178 140 178 155 126 180Z" fill="#788597"/>
  <path d="M100 144 135 128M110 149 145 132M120 154 155 137" fill="none" stroke="#c9d1db" stroke-width="2.3"/>
  <path d="M152 166 172 156 197 169 177 181 152 171Z" fill="#7b8798"/>
  <path class="iceShaft" d="M137 148 174 165 118 173M174 165 258 234" fill="none" stroke="#a6afbb" stroke-width="3" stroke-linecap="round"/>
  <path class="iceDriveFlow" d="M137 148 174 165 118 173M137 148 174 165 258 234" fill="none" stroke="#2f7bff" stroke-width="5" stroke-linecap="round" opacity="0"/>
  <path d="M55 147Q61 130 81 120L149 91 192 62Q221 41 255 48L305 63 355 93 402 119Q430 133 438 154L432 174 391 190 349 189 281 222 259 246 229 252 78 186Q52 176 55 147Z" fill="#e5e9ee" fill-opacity=".39" stroke="#bac3cf" stroke-opacity=".75"/>
  <path d="M152 93 195 65Q219 49 253 54L303 69 347 95 271 133Z" fill="#bcc9da" fill-opacity=".27" stroke="#bbc6d2" stroke-opacity=".6"/>
  <path d="M55 148 228 221 438 154M195 65 271 133 268 183" fill="none" stroke="#a8b5c5" stroke-opacity=".36"/>
  ${wheel(391,165)}${wheel(258,234)}
 </svg>`
}

export function mountArteonFigures(root){
 const flow=root.querySelector('.iceDriveFlow'),wheels=[...root.querySelectorAll('.iceWheelBrake')]
 const incline=root.querySelector('#iceIncline'),gradeLine=root.querySelector('#iceGradeLine')
 const torqueLabel=root.querySelector('[data-vehicle=torque]'),brakeLabel=root.querySelector('[data-vehicle=brake]')
 const reduced=matchMedia('(prefers-reduced-motion: reduce)')
 return ({torque,brake,gear,speed,seconds,grade})=>{
  const traction=Number.isFinite(torque)&&speed>1&&/^(?:[DSMR]|[1-7])/i.test(gear)?Math.min(1,Math.max(0,torque/350)):0
  const braking=Number.isFinite(brake)?Math.min(100,Math.max(0,brake)):null
  flow.style.opacity=traction>0?String(.46+.54*traction):'0'
  flow.style.strokeDasharray=reduced.matches?'none':'9 14'
  flow.style.strokeDashoffset=reduced.matches?'0':String(-seconds*34%23)
  for(const wheel of wheels)wheel.style.opacity=braking==null?'0':String(Math.sqrt(braking/100)*.8)
  torqueLabel.textContent=Number.isFinite(torque)?`${Math.round(torque)} Nm`:'—'
  brakeLabel.textContent=braking==null?(brake===true?'작동':brake===false?'해제':'—'):`${Math.round(braking)}%`
  const angle=Number.isFinite(grade)?Math.atan(grade/100)*180/Math.PI:0
  incline.setAttribute('transform',`rotate(${angle} 162 92)`)
  gradeLine.toggleAttribute('hidden',!Number.isFinite(grade))
 }
}
