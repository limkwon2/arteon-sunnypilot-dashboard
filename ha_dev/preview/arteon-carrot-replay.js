import {CarrotReplay,NerdReplay} from './carrot-replay.js?v=be0d8df'
import {arteonDriveFigure,arteonSideProfile,mountArteonFigures} from './arteon-replay-figures.js?v=20270102-posture1'
import {timeCursor} from './replay-cache.js'
import {replaySpeedTrack,hudSpeedSamples,buildSpeedTrack,speedTracePlot} from './replay-trace.js?v=20261231-mod1'

const PREF='arteon_replay_nerd_dev_v1'
const ARCHIVE='/api/sunnypilot_arteon/archive/'
const cols=['t','rpm','gear','boost_bar','pedal_pct','brake_pct','dpf','coolant_c','oil_c','dsg_c','lat_g','lon_g','load_pct','fuel_lph','intake_c','torque_nm','brake_bar','slope_pct','mass_kg','yaw_dps','lat_ms2','lon_ms2']
const number=(v,d=0)=>Number.isFinite(v)?v.toFixed(d):'—'
const clock=t=>new Date(t).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const bounded=(v,max)=>Number.isFinite(v)?Math.max(0,Math.min(max,v)):null
const label=(title,id,unit='')=>`<div class="dt"><small>${title}</small><strong><span id="${id}">—</span> <em>${unit}</em></strong></div>`
const gauge=(title,id,unit)=>`<div class="it"><div class="hd">${title}</div><div class="vl"><b id="${id}">—</b><em>${unit}</em></div><div class="bar"><i id="${id}Bar"></i></div></div>`
const arcPath=(from,to,radius=73,cx=88,cy=88)=>{
 const point=a=>{const radians=(a-90)*Math.PI/180;return `${cx+radius*Math.cos(radians)} ${cy+radius*Math.sin(radians)}`}
 return Math.abs(to-from)<.1?'':`M${point(from)} A${radius} ${radius} 0 ${Math.abs(to-from)>180?1:0} ${to>from?1:0} ${point(to)}`
}

const ICE_LAYOUT=`
 .wrap{font-family:Inter,system-ui,sans-serif;--blue:var(--o-accent)}.lcol .map{height:clamp(180px,24vh,450px)}
 .iceVehicle{display:block;width:100%;height:auto;aspect-ratio:49/30;max-height:328px;stroke:none;fill:initial}
 .iceSide{display:block;width:216px;height:auto;aspect-ratio:324/114;flex:none;stroke-width:1.4}
 .icePosture{display:grid;grid-template-columns:repeat(auto-fit,minmax(112px,1fr));gap:7px 18px;flex:1 1 440px;align-items:start}
 .icePosture .dt strong{font-size:19px}.icePostureMeta{font-size:10px;color:var(--o-muted);margin-top:3px}
 .iceCaption{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;color:var(--o-muted);font-size:12px}.iceCaption b{color:var(--o-ink)}
 .iceVehicle,.iceSide{min-width:0}.iceVehicleWrap{min-width:0}.iceMetrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:18px 26px;min-width:0}
 .iceMetrics .bar{margin-top:5px}.iceThermal{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:16px 24px}
 .iceThermal .bar i{background:linear-gradient(90deg,#8bd1ef,#4ebc9a,#f5a978)}.rpHudBinary{opacity:.75}.rpHudBinary[data-on=true]{outline:1px solid #ff6668;outline-offset:2px}
 #kwA{fill:none!important;stroke:var(--o-accent);stroke-width:12;stroke-linecap:round}
 .iceTrend{display:block;width:100%;max-width:220px;height:28px;margin-top:5px}
 @container(max-width:620px){.iceSide{width:175px}.iceMetrics,.iceThermal{gap:12px 16px}.icePosture{grid-template-columns:repeat(2,minmax(0,1fr))}}
`

function iceDetails(){
 return `<section class="sec"><h3>바퀴 · 구동</h3><div class="pow">
  <div class="iceVehicleWrap">${arteonDriveFigure()}<div class="iceCaption"><span>엔진 → DSG → 전륜 <b data-vehicle="torque">—</b></span><span>전체 제동 강도 <b data-vehicle="brake">—</b></span></div></div>
  <div class="iceMetrics">${gauge('엔진 토크','iceTorque','Nm')}${gauge('터보 부스트','iceBoost','bar')}${gauge('엔진 부하','iceLoad','%')}${gauge('순간 연비','iceEff','km/L')}${label('연료 유량','iceFuel','L/h')}${label('제동 압력','icePressure','bar')}</div>
 </div></section>
 <section class="sec"><h3>차체 · 자세</h3><div class="att">${arteonSideProfile()}
 <div class="icePosture">${label('도로 경사','iceGrade','%')}${label('추정 차량 무게','iceMass','kg')}${label('회전율 (yaw)','iceYaw','°/s')}${label('횡가속도 (차체)','iceLateral','m/s²')}${label('종가속도','iceLongitudinal','m/s²')}</div></div></section>
 <section class="sec"><h3>온도 · DPF</h3><div class="iceThermal">${gauge('냉각수','iceCoolant','°C')}${gauge('엔진오일','iceOil','°C')}${gauge('DSG 오일','iceDsg','°C')}${gauge('흡기','iceIntake','°C')}${label('DPF 재생 후','iceDpf','km')}</div></section>`
}

export function analogueBrake(bar){return Number.isFinite(bar)?bounded(bar<=.3?0:bar/60*100,100):null}

const firstNumber=(...values)=>values.find(Number.isFinite)??null
const asAcceleration=(v)=>Number.isFinite(v)?v*9.80665:null

// Estimate the change in direction of travel only where GPS has three nearby moving fixes.
export function gpsYaw(before,point,after){
 if(!before||!point||!after)return null
 const leg=(a,b)=>{
  const dt=(Date.parse(b.timestamp)-Date.parse(a.timestamp))/1000
  const y=(b.latitude-a.latitude)*111195,x=(b.longitude-a.longitude)*111195*Math.cos(a.latitude*Math.PI/180)
  const metres=Math.hypot(x,y)
  return dt>=1&&dt<=15&&metres>=8&&metres/dt>=2?{dt,heading:Math.atan2(x,y)*180/Math.PI}:null
 }
 const incoming=leg(before,point),outgoing=leg(point,after)
 if(!incoming||!outgoing)return null
 const yaw=((incoming.heading-outgoing.heading+540)%360-180)/((incoming.dt+outgoing.dt)/2)
 return Math.abs(yaw)<=90?yaw:null
}

export function adaptHud(data){
 const rows=Array.isArray(data)?data:data?.frames||[]
 return rows.filter(row=>Array.isArray(row)&&Number.isFinite(row[0])).map(row=>{
  const out=row.slice()
  // The ID.4 demand widget takes actuator acceleration at index 8.
  out[8]=Number.isFinite(row[9])?row[9]:null
  const meta=row[17]&&typeof row[17]==='object'?row[17]:{}
  out[17]={...meta,outer:meta.outer||[],laneLineProbs:meta.laneLineProbs||[],edges:meta.edges||[],edgeStd:meta.edgeStd||[]}
  if(row[12]?.length===3)out[12]=[...row[12],1.22]
  return out
 })
}

function readJson(url,signal){
 return fetch(url,{signal,credentials:'same-origin'}).then(r=>{if(!r.ok)throw new Error(`Replay data HTTP ${r.status}`);return r.json()})
}

export function makeArteonReplaySource(trip,index,events,getCamera,getDpf){
 const start=Date.parse(trip.started_at),duration=trip.duration_s||60,id=trip.id.slice(0,8)
 const rawRoute=trip.route.filter(p=>Number.isFinite(p.latitude)&&Number.isFinite(p.longitude)&&Number.isFinite(Date.parse(p.timestamp)))
 const track=replaySpeedTrack(rawRoute,start),hudParts=new Map()
 const segments=index?.parts?.length?index.parts:Array.from({length:Math.ceil(duration/60)},(_,i)=>i)
 const parts=segments.map((idPart,i)=>{
  const off=i*60,name=`${id}--${idPart}`,stem=`${id}_${idPart}`
  const dur=Math.min(60,duration-off)
  const route=rawRoute.flatMap(p=>{
   const t=(Date.parse(p.timestamp)-start)/1000-off
   return t>=0&&t<=dur?[[t,p.latitude,p.longitude,track.at(off+t)]]:[]
  })
  return {name,stem,off,started_ms:start+off*1000,duration_s:dur,route,speed:[],max_kph:track.peak??0,url:`${ARCHIVE}media/${stem}.mp4`}
 }).filter(p=>p.duration_s>0)
 const byName=new Map(parts.map(p=>[p.name,p]))
 const segmentEvents=(events||[]).flatMap(e=>{
  const second=(parts[Math.floor(e.sec/120)]?.off??0)+e.sec%120
  const i=parts.findLastIndex(p=>p.off<=second)
  return i<0?[]:[[i,second-parts[i].off,'alert',String(e.label||'')]]
 })
 const telem=trip.session_telemetry||[]
 const timestamps=rawRoute.map(p=>(Date.parse(p.timestamp)-start)/1000)
 const routeAt=timeCursor(timestamps)
 const yawByPoint=rawRoute.map((point,i)=>gpsYaw(rawRoute[i-1],point,rawRoute[i+1]))
 function values(part,data){
  const rows=Array.isArray(data?.rows)?data.rows:[]
  const ptAt=timeCursor(rows.map(r=>r[0]))
  const named=new Map((data?.cols||[]).map((column,i)=>[column,i]))
  return {cols,rows:Array.from({length:Math.max(1,Math.ceil(part.duration_s*5))},(_,index)=>{
   const t=index/5,second=part.off+t,point=routeAt(second)
   const fallback=telem[point]||{}
   const candidate=rows[ptAt(t+.03)]
   const pt=candidate&&Math.abs(t-candidate[0])<.26?candidate:[]
   const metric=key=>firstNumber(pt[named.get(key)],fallback[key])
   const nearest=point+1<timestamps.length&&Math.abs(second-timestamps[point+1])<Math.abs(second-timestamps[point])?point+1:point
   const yaw=metric('yaw_dps'),estimatedYaw=Math.abs(second-timestamps[nearest])<=4?yawByPoint[nearest]:null
   return [t,pt[1]??fallback.rpm??null,pt[2]??fallback.gear??null,pt[3]??fallback.boost_bar??null,pt[4]??fallback.pedal_pct??null,
    analogueBrake(pt[5]),getDpf?.(second/duration)??null,pt[7]??fallback.coolant_c??null,pt[8]??fallback.oil_c??null,pt[9]??fallback.dsg_c??null,
    pt[10]??fallback.lat_g??null,pt[11]??fallback.lon_g??null,pt[12]??fallback.load_pct??null,pt[6]??fallback.fuel_lph??null,
    pt[14]??fallback.intake_c??null,pt[13]??fallback.torque_nm??null,Number.isFinite(pt[5])?Math.max(0,pt[5]):null,
    metric('slope_pct'),metric('mass_kg'),yaw??estimatedYaw,metric('lat_ms2')??asAcceleration(pt[10]??fallback.lat_g),metric('lon_ms2')??asAcceleration(pt[11]??fallback.lon_g),yaw===null&&Number.isFinite(estimatedYaw)]
  })}
 }
 return {
  parts,track,hudParts,segmentEvents,byName,camera:getCamera,
  async get(path,signal){
   const [,name,kind]=path.split('/'),p=byName.get(decodeURIComponent(name||''))
   if(!p)throw new Error('Unknown replay segment')
   if(kind==='hud.json.gz'){
    const rows=adaptHud(await readJson(`${ARCHIVE}hud/${p.stem}.json`,signal))
    hudParts.set(p.name,hudSpeedSamples(rows,p.off,duration).filter(([second])=>track.at(second)==null))
    return rows.length?rows:null
   }
   if(kind!=='pt.json.gz')throw new Error('Unknown replay data type')
   let data
   try{data=await readJson(`${ARCHIVE}hud/${p.stem}.pt.json`,signal)}catch(error){if(error.name==='AbortError')throw error}
   return values(p,data)
  },
 }
}

class ArteonReplay extends NerdReplay{
 constructor(){super();this.scan=new AbortController()}
 connectedCallback(){
  this.live=true;this.loop()
  if(!this.source.parts.length){this.empty('이 주행의 리플레이가 아직 없습니다.');return}
  this.setTrip(this.wanted,{parts:this.source.parts,events:this.source.segmentEvents})
  if(this.startAt>0)this.seek(this.startAt)
  this.refreshTrace();void this.scanHud()
 }
 disconnectedCallback(){this.scan.abort();super.disconnectedCallback()}
 get(path,signal){return this.source.get(path,signal)}
 build(){
  super.build()
  this.shadowRoot.querySelector('link').href=new URL('leaflet.css',import.meta.url).href
  this.shadowRoot.append(Object.assign(document.createElement('style'),{textContent:ICE_LAYOUT}))
  const $=s=>this.$(s)
  // Keep the upstream instruments and layout, replacing their EV captions and slots.
  $('#set small').textContent='MAX'
  $('#pw text[x="36"]').textContent='0';$('#pw text[x="140"]').textContent='6000'
  $('#pw .zero').hidden=true;$('#pw #kw + text').textContent='rpm';$('#mKw + em').textContent='rpm'
  $('#gear').closest('.dt').querySelector('small').textContent='DSG'
  $('#hv').closest('.dt').querySelector('small').textContent='터보 부스트';$('#hv + em').textContent='bar'
  const headings=[['.four .c:nth-child(1) h3','유체 온도'],['.four .c:nth-child(2) h3','엔진 · 구동'],['.four .c:nth-child(3) h3','연비 · DPF']]
  for(const [selector,title] of headings)$(selector).textContent=title
  this.rename('#hi','DSG 오일');this.rename('#lo','엔진오일');this.rename('#mSoc','DSG');this.rename('#mTemp','냉각수');this.rename('#mAux','엔진 부하');this.rename('#mOut','흡기')
  $('#mSoc + em').textContent='';$('#mAux + em').textContent='%'
  $('#tq').previousElementSibling.textContent='엔진 토크';$('#aux').previousElementSibling.textContent='엔진 부하';$('#out').previousElementSibling.textContent='흡기 온도'
  $('.ring small').textContent='DPF 재생 후';$('#cell').parentElement.firstChild.textContent='재생 후 거리 ';$('#effU').textContent='km/L'
  const sections=[...this.shadowRoot.querySelectorAll('.data > .sec')]
  const gearRow=$('.gears');gearRow.lastElementChild.dataset.g='S';gearRow.lastElementChild.textContent='S'
  $('.lamps').remove();$('.sw .vs').remove()
  const rpmLabel=$('[data-it="B"] .hd span');rpmLabel.textContent='엔진 회전수';rpmLabel.title='엔진 회전수'
  for(const section of sections.slice(1))section.remove()
  $('.data').insertAdjacentHTML('beforeend',iceDetails())
  this.iceTrend=[{id:'iceFuel',key:'fuel_lph',lo:0,hi:20},{id:'icePressure',key:'brake_bar',lo:0,hi:60},
   {id:'iceYaw',key:'yaw_dps',lo:-40,hi:40},{id:'iceLateral',key:'lat_ms2',lo:-6,hi:6},{id:'iceLongitudinal',key:'lon_ms2',lo:-6,hi:6}]
  for(const metric of this.iceTrend){
   const graph=document.createElement('canvas');graph.className='iceTrend';graph.setAttribute('aria-hidden','true')
   $('#'+metric.id).closest('.dt').append(graph);this.el[metric.id]={s:graph}
  }
  const yawSource=document.createElement('div');yawSource.id='iceYawSource';yawSource.className='icePostureMeta'
  $('#iceYaw').closest('.dt').append(yawSource)
  $('#hbB').parentElement.classList.add('rpHudBinary')
  const button=document.createElement('button')
  button.type='button';button.className='b';button.hidden=true;button.textContent='북마크'
  button.onclick=()=>{const bookmarks=this.bookmarks||[];const next=bookmarks.find(t=>t>this.sec+1)??bookmarks[0];if(next!=null)this.seek(next)}
  $('#hud').before(button);this.bookmarkButton=button
  let on=false;try{on=localStorage.getItem(PREF)==='1'}catch{}
  this.setNerd(on)
 }
 rename(selector,title){this.$(selector).closest('.dt').querySelector('small').textContent=title}
 setNerd(on,save){
  const animate=save&&!matchMedia('(prefers-reduced-motion: reduce)').matches
  const before=animate&&this.moves.map(([element])=>element.getBoundingClientRect())
  super.setNerd(on,false)
  if(save)try{localStorage.setItem(PREF,on?'1':'0')}catch{}
  if(animate)this.glide(before,on)
  if(on&&this.$('.iceDriveFlow')&&!this.drawFigures)this.drawFigures=mountArteonFigures(this.nerdBox)
 }
 destroy(){this.scan.abort();this.trip=null;super.destroy()}
 async scanHud(){
  const signal=this.scan.signal,bookmarks=[]
  for(const part of this.source.parts){
   if(signal.aborted)return
   try{
    const rows=await this.get(`file/${part.name}/hud.json.gz`,signal)
    for(const row of rows||[])if(String(row[17]?.alertType).includes('userBookmark')){
     const time=part.off+row[0];if(time-(bookmarks.at(-1)??-100)>6)bookmarks.push(time)
    }
    this.bookmarks=bookmarks;this.bookmarkButton.hidden=!bookmarks.length;this.refreshTrace()
   }catch{}
  }
 }
 refreshTrace(){
  if(!this.live||!this.trip)return
  const {paths,label:caption}=speedTracePlot(this.source.track,buildSpeedTrack([...this.source.hudParts.values()].flat(),2),this.trip.duration_s,0)
  const trace=this.$('#tr svg');if(trace)trace.innerHTML=`<defs><linearGradient id="blueFill" x2="0" y2="1"><stop stop-color="var(--o-accent)" stop-opacity=".20"/><stop offset="1" stop-color="var(--o-accent)" stop-opacity=".04"/></linearGradient></defs>${paths}`
  this.$('#mx').textContent=caption
 }
 values(rows,t){
  const q=rows?.[Math.min(rows.length-1,Math.max(0,Math.floor(t*5)))]
  this.iceRow=q
  if(!q)return []
  // The shared power dial uses 155 as full scale; RPM is shown using its own label and value.
  return q.map((v,i)=>i===1&&Number.isFinite(v)?v*155/6000:v)
 }
 efficiency(){
  const q=this.iceRow,v=this.row?.[1]??this.source.track.at(this.sec)
  return v>=5&&q?.[13]>.05?Math.min(99.9,v/q[13]):null
 }
 limit(){this.$('#kwR').setAttribute('d',arcPath(-135,135));this.$('#kwL').setAttribute('d','')}
 draw(row,side,t){
  if(row?.[17]&&this.source.camera){const cam=this.source.camera(this.trip.parts[this.minute].off+t);if(cam?.rawLimitKph>0)row[17].cam=cam;else delete row[17].cam}
  super.draw(row,side,t)
 }
 paint(){
  const $=s=>this.$(s),put=(id,val)=>{const e=$('#'+id);if(e&&e.textContent!==val)e.textContent=val}
  const paintBar=(id,v,max)=>{const bar=$('#'+id);if(bar)bar.style.width=`${bounded(v/max*100,100)??0}%`}
  CarrotReplay.prototype.paint.call(this)
  const q=this.iceRow||[],row=this.row,speed=row?.[1]??this.source.track.at(this.sec),gear=String(q[2]??'—')
  const brake=q[5]??(row?.[4]==null?null:Boolean(row[4])),active=brake===true
  const brakeText=typeof brake==='boolean'?(brake?'작동':'해제'):Number.isFinite(brake)?`${number(brake)}%`:'—'
  $('#hbB').parentElement.dataset.on=String(active)
  if(!Number.isFinite(q[5]))$('#hbB').style.height='0%'
  put('brk',brakeText);put('kw',number(q[1]));put('mKw',number(q[1]));put('kwS','엔진 회전수');put('mKwL','엔진 회전수')
  const rpmShare=this.ease('arteonRpm',bounded(q[1]/6000,1)??0)
  $('#kwA').setAttribute('d',arcPath(-135,-135+270*rpmShare));paintBar('mKwB',rpmShare,1);$('#mKwB').style.left='0'
  $('#kw').nextElementSibling.style.display='';$('#kw').parentElement.closest('#pw').setAttribute('aria-label',`엔진 회전수 ${number(q[1])} rpm`)
  if(!row&&Number.isFinite(speed)){put('spd',number(speed));put('mSpd',number(speed))}
  put('hv',number(q[3],2));put('gear',gear);put('mSoc',gear);put('tq',`${number(q[15])} Nm`);paintBar('tqB',q[15]??0,400);$('#tqB').style.left='0'
  put('aux',`${number(q[12])}%`);paintBar('auxB',q[12]??0,100);put('out',`${number(q[14])}°C`);put('mAux',number(q[12]));put('mOut',number(q[14]));put('cell',`${number(q[6])} km`);put('soc',number(q[6]));$('#socA').style.strokeDasharray=`${bounded((q[6]??0)/500*100,100)} 100`;
  put('effU',Number.isFinite(this.efficiency())?'km/L':'')
  const c=this.data(this.minute);if(c?.hud!==this.traceHud){this.traceHud=c?.hud;this.refreshTrace()}
  if(!this.nerd)return
  for(const [i,val] of [['D',q[4]],['E',q[5]]]){$('#b'+i).style.height=`${bounded(val,100)??0}%`;put('v'+i,number(val))}
  $('#vE').parentElement.lastChild.textContent=Number.isFinite(q[5])?'%':active?' 작동':''
  for(const node of this.shadowRoot.querySelectorAll('.gears b'))node.classList.toggle('on',node.dataset.g===gear.charAt(0))
  const angle=row?.[2],turn=bounded(Math.abs(angle),359)
  const signedTurn=Number.isFinite(angle)?(angle>0?-turn:turn):0
  $('#knob').setAttribute('transform',`rotate(${signedTurn} 59 59)`);$('#steer').setAttribute('d',arcPath(0,signedTurn,50,59,59))
  put('ang',Number.isFinite(angle)?`${number(Math.abs(angle))}°`:'—');put('angD',angle>.5?'왼쪽':angle<-.5?'오른쪽':'')
  for(const [id,val,digits,max] of [
   ['iceTorque',q[15],0,400],['iceBoost',q[3],2,2.5],['iceLoad',q[12],0,100],['iceEff',this.efficiency(),1,30],['iceFuel',q[13],1],['icePressure',q[16],1],['iceCoolant',q[7],0,120],['iceOil',q[8],0,130],['iceDsg',q[9],0,120],['iceIntake',q[14],0,80],['iceDpf',q[6],0],
  ]){put(id,number(val,digits));if(max)paintBar(id+'Bar',val??0,max)}
  const longitudinal=q[21]??(Number.isFinite(row?.[3])?row[3]:null)
  for(const [id,value,digits] of [['iceGrade',q[17],1],['iceMass',q[18],0],['iceYaw',q[19],1],['iceLateral',q[20],2],['iceLongitudinal',longitudinal,2]])put(id,number(value,digits))
  put('iceYawSource',q[22]?'GPS 추정':'')
  $('#iceGrade').closest('.dt').title=Number.isFinite(q[17])?'':'도로 경사 신호가 기록되지 않았습니다.'
  $('#iceMass').closest('.dt').title=Number.isFinite(q[18])?'':'차량 중량 추정 신호가 기록되지 않았습니다.'
  this.drawFigures?.({gear,speed,torque:q[15],brake,seconds:this.sec,grade:q[17]})
  const n=Math.min(299,Math.max(0,Math.floor((this.sec-this.trip.parts[this.minute].off)*5)))
  const key=this.minute+'/'+n+'/'+Boolean(c?.pt)
  if(key!==this.sn&&c?.pt){
   this.sn=key;const css=getComputedStyle(this);this.tint=['accent','line-2','ink'].map(key=>css.getPropertyValue('--o-'+key).trim())
   this.cellAt({key:'lat_g'},c,n)
   const previous=this.minute>0?this.cache.get(this.trip.parts[this.minute-1].name):null
   for(const metric of this.iceTrend)this.spark(metric,c,previous,n)
   this.gTrail(c,previous,n)
  }
 }
}

if(!customElements.get('arteon-carrot-replay'))customElements.define('arteon-carrot-replay',ArteonReplay)

export function mountArteonCarrotReplay(host,{trip,index,events,getCamera,getDpf,onBack,startAt=0}){
 window.__carrotLeaflet||=Promise.resolve(window.L)
 const element=document.createElement('arteon-carrot-replay')
 element.source=makeArteonReplaySource(trip,index,events,getCamera,getDpf)
 element.startAt=startAt
 const start=Date.parse(trip.started_at),end=Date.parse(trip.ended_at)||start+trip.duration_s*1000
 element.style.cssText='background:var(--o-bg);color-scheme:light;--o-bg:#f8f8f8;--o-ink:#101418;--o-muted:#5b6572;--o-faint:#89909a;--o-line:#e4e5e6;--o-line-2:#d2d4d6;--o-surface:#fff;--o-surface-2:#fff;--o-accent:#2f7bff;--o-green:#19a66d;--o-amber:#d77d05;--o-red:#ff4d4f;--o-r:18px;--o-r-sm:12px;--o-map-filter:none'
 const day=new Date(start).toLocaleDateString('ko-KR',{timeZone:'Asia/Seoul',month:'long',day:'numeric',weekday:'long'})
 element.setup(null,'ko',null,{start,end,title:day,detail:`${clock(start)} – ${clock(end)} · ${number(trip.distance_m/1000,2)} km`})
 element.addEventListener('back',onBack)
 host.replaceChildren(element)
 return ()=>element.destroy()
}
