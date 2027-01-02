// 차량: 주행가능거리를 가장 크게, 남은 연료를 그다음으로 보여 준다.
import {$,icon,api,S,num,km,unit,hm,dur,ago,today,dayLabel,dayOf,roll,count,makeMap,pts,css,dot,esc} from './core.js'
const DOORS={door_driver_open:['운전석','FL'],door_passenger_open:['조수석','FR'],door_rear_driver_open:['뒷좌석 왼쪽','RL'],door_rear_passenger_open:['뒷좌석 오른쪽','RR'],trunk_open:['트렁크','boot']}
const SKY=c=>c===0?['sun','맑음']:c<3?['cloud-sun','구름 조금']:c===3?['cloud','흐림']:c<50?['cloud-fog','안개']:c<70?['cloud-rain','비']:c<80?['cloud-snow','눈']:c<85?['cloud-rain','소나기']:c<90?['cloud-snow','눈']:['cloud-rain','뇌우']
// 최근 연비(km/L)를 기억해 두면 다음에 열 때 거리가 바로 나온다.
const RANGE='arteon-next-kmpl'
export default async function car({el,go,alive,on}){
  el.innerHTML=`<div class="hero">
    <div class="heroText"><div class="title"><h1>Arteon</h1><span id="state" class="state"></span></div>
      <div id="fuel"></div></div>
    <div class="stage"><div id="car3d"></div><div class="loading3d" id="load3d"><i></i><span>3D 모델 불러오는 중</span></div>
      <div class="stageTop"><span id="sky" class="tag" hidden></span><span id="out" class="tag" hidden></span><span id="doors" class="tag"></span></div></div></div>
  <div class="strip" id="strip"></div>
  <div class="pair"><button class="place" id="park"></button><button class="place" id="last"></button></div>`
  let last=S.trips[0];const model={drive:false,speed:0,op:false,light:false};const LOAD='<span class="none">불러오는 중</span>';let ctl,range=+localStorage.getItem(RANGE)||null,ready=!!range,maps=[],line=''
  model.progress=p=>{const s=$('#load3d span',el);if(s&&p<1)s.textContent=`3D 모델 불러오는 중 ${Math.round(p*100)}%`}
  import('./lib/vehicle.js').then(m=>alive()&&m.vehicle($('#car3d',el),model)).then(c=>{if(!c)return;if(!alive())return c.dispose();ctl=c;$('#load3d',el)?.remove();on(()=>c.dispose())}).catch(e=>{console.error(e);const l=$('#load3d',el);if(l)l.innerHTML='<span>3D 모델을 표시할 수 없어요</span>'})

  const draw=live=>{
    const wait=!S.got.live;if(wait)live=S.old?.live
    // 값이 오기 전에는 자리만 보여 준다.
    if(!live&&wait){$('#state',el).textContent='';$('#doors',el).hidden=true
      $('#fuel',el).innerHTML=`<div class="ab"><div><label>주행가능거리</label><strong class="a">${LOAD}</strong></div><i></i><div><label>남은 연료</label><strong class="b">${LOAD}</strong></div></div><div class="bar"><i style="width:0"></i></div><p class="sub"><span id="since">&nbsp;</span></p>`
      $('#strip',el).innerHTML=['총 주행거리','오늘 주행','12V 배터리','DPF 재생까지'].map(a=>`<div><label>${a}</label><strong>${LOAD}</strong><p>&nbsp;</p></div>`).join('');return}
    $('#doors',el).hidden=!!live?.old
    const v=live?.values||{},drive=!!(live?.online&&v.driving),open=Object.keys(DOORS).filter(k=>v[k])
    const st=wait?['checking','확인 중']:!live?.online?['off','오프라인']:drive?['drive','주행 중']:['park','주차 중']
    $('#state',el).className='state '+st[0];$('#state',el).innerHTML=`<i></i>${st[1]}`
    const pct=v.fuel_level_pct,low=pct!=null&&pct<=12
    const sub=drive?`${v.enabled?'주행 보조 켜짐':'직접 운전 중'} · ${num(v.speed_kph)} km/h`:last?`주차 ${ago(last.ended_at)} 경과`:''
    const far=!S.sim?.noRange&&range&&v.fuel_liters!=null?Math.round(v.fuel_liters*range/10)*10:null,key=[pct,v.fuel_liters,far,ready].join()
    if(line!==key){line=key
      $('#fuel',el).innerHTML=`<div class="ab"><div><label>주행가능거리</label><strong class="a">${far==null?`<span class="none">${ready?'확인 불가':'불러오는 중'}</span>`:`<span>${num(far)}</span><small>km</small>`}</strong></div>
        <i></i><div class="${low?'low':''}"><label>남은 연료</label><strong class="b">${num(pct)}${pct==null?'':'<small>%</small>'}</strong></div></div>
        <div class="bar ${low?'low':''}"><i style="width:${pct??0}%"></i></div><p class="sub"><span id="since"></span></p>`;count($('#fuel',el))}
    $('#since',el).textContent=sub||'\u00a0'
    $('#doors',el).className='tag '+(open.length?'warn':'');$('#doors',el).innerHTML=open.length?`${icon('door-open')}${open.map(k=>DOORS[k][0]).join(', ')} 열림`:`${icon('check')}모두 닫힘`
    for(const [k,[,p]] of Object.entries(DOORS))model[p]=!!v[k]
    model.drive=drive;model.speed=v.speed_kph||0;model.op=!!v.enabled;model.light=drive&&!!v.low_beam_on;ctl?.update()
    // 외기온도는 시동이 꺼지면 마지막 값에서 멈춘다. 주행 중에만 보여 준다.
    const out=$('#out',el);out.hidden=!drive||v.outside_temp_c==null;out.textContent=`외기 ${num(v.outside_temp_c)} °C`
    const t=S.trips.filter(x=>x.day===today()),d=t.reduce((a,x)=>a+x.distance_m,0)
    const cells=drive?[['속도',num(v.speed_kph),'km/h',`${esc(v.gear)} · ${num(v.engine_rpm)} rpm`],['순간연비',v.fuel_rate_lph>.05&&v.speed_kph>=5?num(Math.min(99.9,v.speed_kph/v.fuel_rate_lph),1):'—','km/L',`${num(v.fuel_rate_lph,1)} L/h`],['12V 배터리',num(v.aux_voltage,2),'V','충전 중'],['냉각수',num(v.coolant_temp_c),'°C',`엔진오일 ${num(v.engine_oil_temp_c)} °C`]]
      :[['총 주행거리',num(v.odometer_km),'km',''],['오늘 주행',S.got.recent||t.length?num(d/1000,1):LOAD,S.got.recent||t.length?'km':'',!S.got.recent&&!t.length?'':t.length?`${t.length}회 · ${dur(t.reduce((a,x)=>a+x.duration_s,0))}`:'주행 없음'],['12V 배터리',num(v.aux_voltage,2),'V',v.measured_at?`${dayOf(v.measured_at)===today()?'':dayLabel(dayOf(v.measured_at),false)+' '}${hm(v.measured_at)} 측정`:''],['DPF 재생까지',v.dpf_regen_active?'재생 중':num(v.dpf_remaining_km),v.dpf_regen_active?'':'km',v.dpf_since_regen_km!=null?`재생 후 ${num(v.dpf_since_regen_km)} km`:'']]
    const wh=$('#where',el);if(wh){wh.textContent=drive?'현재 위치':'주차 위치';$('#when',el).textContent=drive?'':last?`${dayLabel(last.day,false)} ${hm(last.ended_at)} 주차`:''}
    $('#strip',el).innerHTML=cells.map(([a,b,u,c])=>`<div><label>${a}</label><strong>${unit(b,u)}</strong><p>${c||'&nbsp;'}</p></div>`).join('')
  }
  const road=()=>{try{return JSON.parse(localStorage.getItem('arteon-next-park'))?.road||''}catch{return ''}}
  const place=()=>{const v=S.live?.values||{},pos=v.latitude!=null?[v.latitude,v.longitude]:null
  $('#park',el).innerHTML=`<div class="art"></div><div class="tx"><label>${icon('map-pin')}<span id="where">주차 위치</span></label><strong id="addr">${pos?'주소 찾는 중':!S.got.live||S.live?.old?esc(road())||(S.got.live?'위치 없음':'불러오는 중'):'위치 없음'}</strong><p id="when"></p></div><span class="goIc">${icon('arrow-right')}</span>`
  // 글자가 왼쪽을 덮으므로 표시할 지점을 오른쪽으로 민다.
  if(pos){const h=$('#park .art',el),m=makeMap(h,{still:true,fit:m=>{m.setView(pos,16,{animate:false});m.panBy([-h.clientWidth*.22,0],{animate:false})}});m.setView(pos,16);dot(pos,css('--accent'),8).addTo(m);maps.push(m)
    // 차가 옮겨졌을 때만 주소를 새로 묻는다.
    const at=pos.map(x=>x.toFixed(4)).join(),put=x=>{if(alive())$('#addr',el).textContent=(S.sim?.noAddr?'':x)||'주소를 찾지 못했어요'};let was=null
    try{was=JSON.parse(localStorage.getItem('arteon-next-park'))}catch{}
    if(was?.at===at)put(was.road);else api.address(...pos).then(a=>{const x=a.road||a.address;if(x)localStorage.setItem('arteon-next-park',JSON.stringify({at,road:x}));put(x)}).catch(()=>put(''))
    fetch(`https://api.open-meteo.com/v1/forecast?latitude=${pos[0].toFixed(2)}&longitude=${pos[1].toFixed(2)}&current=temperature_2m,weather_code&timezone=auto`).then(r=>r.json()).then(j=>{if(!alive())return;const [i,t]=SKY(j.current.weather_code),e=$('#sky',el);e.hidden=false;e.innerHTML=`${icon(i)}${t} ${Math.round(j.current.temperature_2m)}°`}).catch(()=>{})}}
  let shown=false
  const recent=()=>{shown=S.got.recent;$('#last',el).innerHTML=`<div class="art"></div><div class="tx"><label>${icon('route')}최근 주행</label><strong>${last?km(last.distance_m)+' km':S.got.recent?'기록 없음':'불러오는 중'}</strong><p>${last?`${hm(last.started_at)} – ${hm(last.ended_at)} · ${dur(last.duration_s)}`:''}</p></div><span class="goIc">${icon('arrow-right')}</span>`
  if(last&&shown)api.day(last.day).then(a=>{const t=a.find(x=>x.id===last.id),p=t&&pts(t);if(!alive()||!p?.length)return
    const h=$('#last .art',el),fit=m=>m.fitBounds(p,{paddingTopLeft:[h.clientWidth*.46,22],paddingBottomRight:[30,22],animate:false}),m=makeMap(h,{still:true,fit});fit(m)
    L.polyline(p,{weight:4,color:css('--accent'),interactive:false}).addTo(m);dot(p[0],css('--good')).addTo(m);dot(p.at(-1),css('--accent')).addTo(m);maps.push(m)}).catch(()=>{})}
  $('#park',el).onclick=()=>{if(last){S.day=last.day;S.trip=last.id;S.parking=true}go('trips')}
  $('#last',el).onclick=()=>{if(last){S.day=last.day;S.trip=last.id}go('trips')}
  on(()=>maps.forEach(m=>m.remove()))
  // 주행가능거리: 최근에 달린 날들의 실제 연비로 계산한다.
  // 처음 계산된 값이 나오면 끝난 것으로 알린다. 나머지 날짜는 이어서 받아 다듬는다.
  let asked=null
  const far=()=>asked||=new Promise(done=>{api.economy(x=>{if(alive()&&!range){range=x;draw(S.live)}done()}).then(x=>{if(!alive()||!x)return;range=x;try{localStorage.setItem(RANGE,x)}catch{}}).catch(()=>{}).finally(()=>{if(alive()){ready=true;draw(S.live)}done()})})
  const real=()=>S.got.live&&!S.live?.old;let placed=real();place();recent();draw(S.live);if(S.got.trips)far()
  return {live:l=>{if(!placed&&S.got.live){placed=real();place()
    // 그사이 더 달렸으면 지난 주행은 마지막 주행이 아니다.
    if(placed&&!S.got.recent&&last&&l.values?.odometer_km!==S.old?.live?.values.odometer_km){last=null;S.trips=[];recent()}}draw(l)},recent(){const t=S.trips[0];if(!t||t.id!==last?.id||!shown){last=t;recent()}draw(S.live)},far,get known(){return !!range}}
}
