// 진단: 소모품, 엔진·온도, DPF, 12V, 콤마4, 차량 정보, 터미널
import {$,$$,icon,api,S,num,unit,hm,dayLabel,dayOf,ago,gauge,sheet,wait,empty,esc,roll,count} from './core.js'
// 거리와 기간 중 더 많이 쓴 쪽을 기준으로 삼는다.
const span=d=>{const n=Math.abs(d);return n<60?n+'일':Math.floor((n+1)/30.44)+'개월'}
export function wear(i){const day=i.days_left!=null&&i.days_total>0,a=i.used_km!=null&&i.interval_km?i.used_km/i.interval_km:null,b=day?1-i.days_left/i.days_total:i.elapsed_months!=null&&i.interval_months?i.elapsed_months/i.interval_months:null
  if(a==null&&b==null)return {p:null,left:'기록 없음',s:'none'}
  const byKm=b==null||a!=null&&a>=b,p=byKm?a:b,l=byKm?i.interval_km-i.used_km:i.interval_months-i.elapsed_months,u=byKm?'km':'개월'
  return {p,s:p>=1?'bad':p>=.85?'soon':'ok',left:!byKm&&day?i.days_left?`${span(i.days_left)} ${i.days_left>0?'남음':'지남'}`:'교체 시기':l>0?`${num(l)}${u} 남음`:l===0?'교체 시기':`${num(-l)}${u} 지남`}}
const row=(a,b)=>`<div><dt>${a}</dt><dd>${b}</dd></div>`
export default async function health({el,alive}){
 // DEV: 시동을 끄면 콤마는 엔진·온도·문·등화의 마지막 값을 계속 보낸다. 멈춘 값은 주행 중에만 보여 준다.
  const dev=S.dev
  el.innerHTML=dev?`<div class="insGrid hg hd"><div id="say" class="heroCard">${wait(2)}</div><div class="card" id="engine" hidden></div><div class="card" id="volt">${wait(2)}</div><div class="card cons" id="cons">${wait(4)}</div><div class="card" id="dpf"></div><div class="card" id="device"></div></div>`:`<div class="insGrid hg"><div id="say" class="heroCard">${wait(2)}</div><div class="card" id="engine"></div><div class="card cons" id="cons">${wait(4)}</div><div class="card" id="dpf"></div><div class="card" id="volt">${wait(2)}</div><div class="card" id="device"></div><div class="card" id="body2"></div></div>`
  let C=null
  const say=()=>{if(!C)return;const v=S.live?.values||{},on=C.items.filter(i=>i.enabled).map(i=>({...i,w:wear(i)})).filter(i=>i.w.p!=null).sort((a,b)=>b.w.p-a.w.p),bad=on.filter(i=>i.w.p>=1),n=on.find(i=>i.w.p<1)
    $('#say',el).className='heroCard'+(bad.length?' alert':'');$('#say',el).innerHTML=`<h2>${bad.length?`<em>${esc(bad[0].name)}</em>${bad.length>1?` 외 ${bad.length-1}개`:''}<br>교체할 때가 됐어요.`:'지금 교체할<br>소모품이 없어요.'}</h2><div class="heroNums"><div><label>총 주행거리</label><strong>${roll(v.odometer_km)}<small>km</small></strong></div><div><label>다음 교체</label><strong class="txt">${n?esc(n.name):'—'}</strong><p>${n?n.w.left:''}</p></div></div>`;count($('#say',el))}
  const cons=()=>{const a=C.items.filter(i=>i.enabled).map(i=>({...i,w:wear(i)})).sort((x,y)=>(y.w.p??-1)-(x.w.p??-1))
    $('#cons',el).innerHTML=`<header><h3>소모품</h3><button class="btn" id="consSet">${icon('settings')}교체 주기</button></header><ul>${a.map(i=>`<li class="${i.w.s}"><button data-id="${i.id}"><span><b>${esc(i.name)}</b><em>${i.w.left}</em></span><div class="bar"><i style="width:${Math.min(100,(i.w.p||0)*100)}%"></i></div></button></li>`).join('')}</ul>`
    $('#consSet',el).onclick=edit;$('#cons ul',el).onclick=e=>{const b=e.target.closest('[data-id]');if(b)detail(C.items.find(i=>i.id===b.dataset.id))}}
  function detail(i){const w=wear(i);sheet(esc(i.name),`<dl class="rows">${row('상태',w.left)}${row('마지막 교체',i.last_date?i.last_date.replaceAll('-','. '):'—')}${row('교체한 주행거리',i.last_odo_km!=null?num(i.last_odo_km)+' km':'—')}${row('교체 후 주행',i.used_km!=null?num(i.used_km)+' km':'—')}${row('교체 후 기간',i.elapsed_months!=null?i.elapsed_months+'개월':'—')}${row('교체 주기',[i.interval_km?num(i.interval_km)+' km':'',i.interval_months?i.interval_months+'개월':''].filter(Boolean).join(' · '))}${i.last_location?row('장소',esc(i.last_location)):''}</dl>${i.last_memo.trim()?`<p class="memo">${esc(i.last_memo.trim())}</p>`:''}`)}
  // 차계부에서 바꾼 값이 있을 수 있으므로 열 때 새로 읽는다. 저장할 때는 바꾼 칸만 보낸다.
  async function edit(){const s=sheet('교체 주기',wait(6),{wide:true});try{C=await api.consumables(0);if(!alive())return s.close();cons();say()}catch{s.body.innerHTML=empty('wifi-off','소모품을 불러오지 못했어요');return}
    if(!s.el.isConnected)return;s.body.innerHTML=`<form class="consForm"><div class="cfHead"><span></span><small>거리(km)</small><small>기간(개월)</small><small>교체한 주행거리</small></div>${C.items.map(i=>`<div class="cf" data-id="${i.id}"><label class="sw"><input type="checkbox" name="on" ${i.enabled?'checked':''}><i></i><span>${esc(i.name)}</span></label><input name="km" inputmode="numeric" aria-label="${esc(i.name)} 거리" placeholder="없음" value="${i.interval_km?num(i.interval_km):''}"><input name="mo" inputmode="numeric" aria-label="${esc(i.name)} 기간" placeholder="없음" value="${i.interval_months||''}"><input name="odo" inputmode="numeric" aria-label="${esc(i.name)} 교체한 주행거리" placeholder="${i.journal_odo_km!=null?num(i.journal_odo_km):'없음'}" value="${i.baseline_odo_km!=null?num(i.baseline_odo_km):''}"></div>`).join('')}<div class="foot"><span id="cfMsg" role="status"></span><button type="button" class="btn" data-close>취소</button><button class="btn pri">저장</button></div></form>`
    const f=$('form',s.body),was=Object.fromEntries(C.items.map(i=>[i.id,i])),n=x=>{const t=x.value.replace(/[^\d]/g,'');return t===''?null:+t}
    f.oninput=e=>{if(e.target.inputMode==='numeric'){const v=n(e.target);e.target.value=v==null?'':e.target.name==='mo'?v:num(v)}}
    f.onsubmit=async e=>{e.preventDefault();const items={};for(const r of $$('.cf',f)){const i=was[r.dataset.id],x={enabled:$('[name=on]',r).checked,interval_km:n($('[name=km]',r))||0,interval_months:n($('[name=mo]',r))||0,baseline_odo_km:n($('[name=odo]',r))||null},d=Object.entries(x).filter(([k,v])=>v!==(k==='enabled'?!!i[k]:k==='baseline_odo_km'?i[k]==null?null:Math.round(i[k]):i[k]||0))
        if(!x.interval_km&&!x.interval_months){$('#cfMsg',f).textContent=i.name+': 거리나 기간 중 하나는 적어 주세요';$('[name=km]',r).focus();return}
        if(d.length)items[r.dataset.id]=Object.fromEntries(d)}
      if(!Object.keys(items).length)return s.close()
      const b=$('.pri',f);b.disabled=true;b.ariaBusy='true';$('#cfMsg',f).textContent='저장 중';try{C=await api.saveConsumables({items});if(!alive())return;cons();say();s.close()}catch(x){b.disabled=false;b.ariaBusy=null;$('#cfMsg',f).textContent=x.text||'저장하지 못했어요'}}}
  const live=s=>{const v=s?.values||{},on=!!s?.online,run=on&&v.engine_rpm>0,go=on&&!!(v.onroad||v.driving)
    if(dev){$('.hd',el).classList.toggle('go',go);$('#engine',el).hidden=!go}
    const T=(l,x)=>`<div><span>${l}</span><b>${x==null?'—':num(x)+' °C'}</b><div class="bar"><i style="width:${Math.min(100,Math.max(0,(x||0)/130*100))}%"></i></div></div>`
    $('#engine',el).innerHTML=`<header><h3>엔진</h3><small>${!dev&&v.measured_at?`${dayOf(v.measured_at)===dayOf(Date.now())?'':dayLabel(dayOf(v.measured_at),false)+' '}${hm(v.measured_at)} 측정`:''}</small></header><div class="engRow"><div class="g">${gauge(run?v.engine_rpm:0,5000,num(run?v.engine_rpm:0),'rpm','var(--good)')}</div><div class="temps">${T('냉각수',v.coolant_temp_c)}${T('엔진오일',v.engine_oil_temp_c)}${T('미션오일',v.dsg_oil_temp_c)}</div></div><dl class="mini"><div><dt>부스트</dt><dd>${unit(run?num(v.boost_abs_bar,2):'—','bar')}</dd></div><div><dt>부하</dt><dd>${unit(run?num(v.engine_load_pct):'—','%')}</dd></div><div><dt>토크</dt><dd>${unit(run?num(v.engine_torque_nm):'—','Nm')}</dd></div><div><dt>흡기</dt><dd>${unit(num(v.intake_temp_c),'°C')}</dd></div>${dev?`<div><dt>외기</dt><dd>${unit(num(v.outside_temp_c),'°C')}</dd></div>`:''}</dl>`
    const h=(v.dpf_history||[]).filter(x=>x.interval_km).slice(0,6).reverse(),mx=Math.max(1,v.dpf_since_regen_km||0,...h.map(x=>x.interval_km)),av=v.dpf_avg_interval_km
    $('#dpf',el).innerHTML=`<header><h3>DPF</h3><span class="tag ${v.dpf_regen_active?'warn':''}">${v.dpf_regen_active?'재생 중':'대기'}</span></header>${v.dpf_since_regen_km!=null?`<strong class="huge2">${num(v.dpf_remaining_km)}<small>km 뒤 재생 예상</small></strong><div class="bar tall"><i style="width:${Math.min(100,v.dpf_since_regen_km/av*100)}%"></i></div><p class="split"><span>재생 후 ${num(v.dpf_since_regen_km)} km</span><span>평균 ${num(av)} km</span></p><div class="cols low" style="--c:${h.length+1}">${h.map(x=>`<div class="on"><b>${num(x.interval_km)}</b><i style="height:${x.interval_km/mx*100}%"></i><small>${+x.date.slice(5,7)}/${+x.date.slice(8)}</small></div>`).join('')}<div class="on cur"><b>${num(v.dpf_since_regen_km)}</b><i style="height:${Math.max(2,v.dpf_since_regen_km/mx*100)}%"></i><small>현재</small></div></div>`:empty('wind','재생 기록이 없어요')}`
    const NET={cell5G:'5G',cell4G:'4G',wifi:'Wi-Fi'},LV={poor:'약함',moderate:'보통',good:'좋음',great:'매우 좋음'},free=v.comma_storage_free_percent
    $('#device',el).innerHTML=`<header><h3>콤마4</h3><span class="tag ${on?'ok':'warn'}">${on?'온라인':'오프라인'}</span></header><dl class="rows">${dev&&!on?'':row('통신',on?`${NET[v.comma_network_type]||esc(v.comma_network_type)||'—'} · ${LV[v.comma_network_strength]||'—'}`:'—')}${dev&&!on?'':row('CPU / GPU',`${num(v.comma_cpu_temperature_c)} / ${num(v.comma_gpu_temperature_c)} °C`)}${dev?'':row('메모리 사용',num(v.comma_memory_usage_percent)+' %')}${row('저장공간 여유',num(free)+' %')}${row('마지막 수신',s?.observed_at||v.measured_at?ago(s.observed_at||v.measured_at)+' 전':'—')}</dl><button class="btn wideBtn" id="term" ${on&&!v.driving?'':'disabled'}>${icon('terminal')}원격 터미널</button>`
    $('#term',el).onclick=terminal
    if(!dev){const D=[['door_driver_open','운전석'],['door_passenger_open','조수석'],['door_rear_driver_open','뒷좌석 왼쪽'],['door_rear_passenger_open','뒷좌석 오른쪽'],['trunk_open','트렁크']].filter(([k])=>v[k]).map(x=>x[1])
    $('#body2',el).innerHTML=`<header><h3>차량</h3></header><dl class="rows">${row('모델','2019 Arteon 2.0 TDI')}${row('변속기','DSG 7단')}${row('연료','경유 · '+num(v.fuel_max_liters)+' L')}${row('문·트렁크',D.length?D.join(', ')+' 열림':'모두 닫힘')}${row('하향등',v.low_beam_on?'켜짐':'꺼짐')}${row('외기 온도',num(v.outside_temp_c)+' °C')}</dl>`}
    const V=v.aux_voltage,vs=dev&&!on?null:V>=13.2?['ok','충전 중']:null,old=dev&&!on&&v.measured_at?`<small>${dayOf(v.measured_at)===dayOf(Date.now())?'':dayLabel(dayOf(v.measured_at),false)+' '}${hm(v.measured_at)} 측정</small>`:''
    $('#volt',el).innerHTML=`<header><h3>12V 배터리</h3>${vs?`<span class="tag ${vs[0]}">${vs[1]}</span>`:old}</header><strong class="huge2">${num(V,2)}<small>V</small></strong><div class="bar tall"><i style="width:${V==null?0:Math.min(100,Math.max(0,(V-11)/4*100))}%"></i></div><div class="split"><span>11 V</span><span>13 V</span><span>15 V</span></div>`
    say()}
  // 차계부에서 바꾼 소모품도 1분 안에 따라온다.
  const fresh=()=>api.consumables().then(c=>{if(!alive()||!C||JSON.stringify([c.items,c.current_odo_km])===JSON.stringify([C.items,C.current_odo_km]))return;C=c;cons();say()}).catch(()=>{})
  live(S.live)
  api.consumables().then(c=>{if(!alive())return;C=c;cons();say()}).catch(()=>{if(alive()){$('#cons',el).innerHTML=empty('wrench','소모품을 불러오지 못했어요');$('#say',el).innerHTML='<h2>소모품 상태를<br>확인하지 못했어요.</h2>'}})
  return {live:s=>{live(s);if(C)fresh()}}
}
function terminal(){
  // 실제 연결은 HA 카드가 맡는다. 카드 안에서 열렸으면 기존 방식 그대로 요청을 보낸다.
  const none=()=>sheet('원격 터미널',`<div class="termBox">${icon('terminal')}<b>Home Assistant에서 열어 주세요</b></div>`)
  if(parent===window)return none()
  addEventListener('message',e=>{if(e.source===parent&&e.data?.type==='arteon-terminal-none')none()},{once:true});parent.postMessage({type:'arteon-terminal'},location.origin)
}
