// 단속 설정, 전국 단속지도, 새 카메라 후보
import {$,$$,icon,api,shared,S,num,sheet,makeMap,css,esc,wait,empty,seg,bindSeg} from './core.js'
const KIND={fixed:'고정식',signal:'신호·속도',section_start:'구간 시작',section_end:'구간 끝'}
const sw=(k,l,on)=>`<label class="sw"><span>${l}</span><input type="checkbox" data-k="${k}" ${on?'checked':''}><i></i></label>`
const step=(k,l,v,u)=>`<div class="step"><span>${l}</span><div><button type="button" class="round" data-step="${k}" data-by="-1" aria-label="${l} 줄이기">${icon('minus')}</button><b data-v="${k}">${v>0&&k==='offset_kph'?'+':''}${v}<small>${u}</small></b><button type="button" class="round" data-step="${k}" data-by="1" aria-label="${l} 늘리기">${icon('plus')}</button></div></div>`
const LIM={offset_kph:[-20,30],overspeed_margin_kph:[0,40]}
const modeOf=c=>c.overspeed_alert!==false?(c.mute_manual_drive?'op_only':'all'):(c.mute_manual_drive?'manual_only':'off')
const FLAG={op_only:[true,true],manual_only:[false,true],all:[true,false],off:[false,false]}
export async function speedcamSheet(onClose){
  const s=sheet('단속 설정',wait(4),{side:true,onClose});let c,seq=0,tm=0
  try{c=await api.speedcam()}catch{s.body.innerHTML=empty('wifi-off','설정을 불러오지 못했어요');return}
  const note=t=>{const e=$('#scMsg',s.body);if(e)e.textContent=t}
  const draw=()=>{s.body.innerHTML=`<div class="group">${sw('enabled','단속 카메라 감속',c.enabled)}</div>
    <fieldset ${c.enabled?'':'disabled'}><div class="group"><h3>감속할 카메라</h3>${sw('fixed_speed','고정식',c.fixed_speed)}${sw('signal_speed','신호·속도',c.signal_speed)}${sw('section_speed','구간단속',c.section_speed)}${sw('school_zone','어린이 보호구역',c.school_zone)}${sw('other_cam','기타',c.other_cam)}</div>
    <div class="group"><h3>감속 방식</h3>${step('offset_kph','제한속도에 더하기',c.offset_kph,'km/h')}${sw('confirm_before_decel','감속 전 버튼으로 확인',c.confirm_before_decel)}${sw('show_hud_target','HUD에 목표 속도 표시',c.show_hud_target!==false)}</div></fieldset>
    <div class="group"><h3>과속 경고음</h3>${seg('beep',[['all','항상'],['op_only','보조 중'],['manual_only','직접 운전'],['off','끔']],modeOf(c))}${step('overspeed_margin_kph','경고 기준',c.overspeed_margin_kph,'km/h')}</div>
    <div class="group links"><button type="button" class="link" id="toMap">${icon('map')}전국 단속지도${icon('chevron-right')}</button><button type="button" class="link" id="toCand">${icon('camera')}새 카메라 후보${icon('chevron-right')}</button></div><p id="scMsg" role="status"></p>`
    bindSeg(s.body,'beep',k=>{[c.overspeed_alert,c.mute_manual_drive]=FLAG[k];save()})
    $('#toMap',s.body).onclick=()=>{s.close();camMap()};$('#toCand',s.body).onclick=()=>{s.close();candidates()}}
  async function save(){clearTimeout(tm);note('저장 중');const my=++seq;tm=setTimeout(async()=>{try{const r=await api.saveSpeedcam(c);if(my!==seq)return;c=r
      const wait2=async n=>{if(my!==seq||!s.el.isConnected)return;if(c.comma_synced_rev>=c.rev)return note('콤마4에 적용됐어요');if(!n)return note('저장했어요. 콤마4가 연결되면 적용돼요');note('콤마4에 적용 중');await new Promise(r=>setTimeout(r,2000));const x=await api.speedcam().catch(()=>c);if(my===seq){c=x;wait2(n-1)}};wait2(8)}
    catch{if(my===seq)note('저장하지 못했어요')}},350)}
  draw()
  s.body.onchange=e=>{const k=e.target.dataset.k;if(!k)return;c[k]=e.target.checked;if(k==='enabled')$('fieldset',s.body).disabled=!c[k];save()}
  s.body.addEventListener('click',e=>{const b=e.target.closest('[data-step]');if(!b)return;const k=b.dataset.step,[a,z]=LIM[k];c[k]=Math.min(z,Math.max(a,(+c[k]||0)+ +b.dataset.by));$(`[data-v="${k}"]`,s.body).innerHTML=`${c[k]>0&&k==='offset_kph'?'+':''}${c[k]}<small>km/h</small>`;save()})
}
let DB=null,PATHS=null
const color=c=>c[5]>0?'--amber':c[3]>0&&c[3]<=30?'--gold':'--red',typ=c=>c[5]===1?'구간 시작':c[5]===2?'구간 끝':c[3]>0&&c[3]<=30?'어린이 보호구역':'고정식'
export async function camMap(){
  const s=sheet('전국 단속지도',`<div class="camTop"><div class="search">${icon('search')}<input id="cq" type="search" placeholder="도로명, 지역" aria-label="단속 카메라 검색"></div>${seg('cf',[['all','전체'],['section','구간단속'],['school','어린이 보호구역']],'all')}</div><div class="camBox"><div id="cmap"></div><div class="tag" id="cn">불러오는 중</div><ul id="cres" hidden></ul></div>`,{wide:true,onClose:()=>map.remove()})
  const v=S.live?.values||{},map=makeMap($('#cmap',s.body),{leaflet:{preferCanvas:true}});map.setView(v.latitude!=null?[v.latitude,v.longitude]:[36.4,127.8],v.latitude!=null?13:7)
  let f='all';const layer=L.layerGroup().addTo(map),canvas=L.canvas({padding:.3})
  try{[DB,PATHS]=await Promise.all([DB||shared('cams'),PATHS||shared('sections').catch(()=>({}))])}catch{$('#cn',s.body).textContent='불러오지 못했어요';return}
  if(!s.el.isConnected)return
  const ok=c=>f==='all'||(f==='section'?c[5]>0:c[3]>0&&c[3]<=30)
  const pop=c=>`<b>${c[3]?c[3]+' km/h':'제한속도 미상'}</b><span>${typ(c)}</span><p>${esc(c[10]||c[7]||'')}</p>`
  const draw=()=>{layer.clearLayers();const b=map.getBounds().pad(.05),z=map.getZoom(),a=DB.filter(c=>ok(c)&&b.contains([c[1],c[2]]));$('#cn',s.body).textContent=`이 지역 ${num(a.length)}대`
    if(z>=12)for(const c of a)L.circleMarker([c[1],c[2]],{renderer:canvas,radius:z>=14?8:5.5,weight:1.5,color:'#fff',fillColor:css(color(c)),fillOpacity:.95}).bindPopup(pop(c),{className:'camPop'}).addTo(layer)
    else{const g=new Map(),n=46;for(const c of a){const p=map.latLngToContainerPoint([c[1],c[2]]),k=Math.floor(p.x/n)+'_'+Math.floor(p.y/n),x=g.get(k)||{n:0,a:0,o:0};x.n++;x.a+=c[1];x.o+=c[2];g.set(k,x)}
      for(const x of g.values()){const r=Math.round(26+Math.min(16,Math.log2(x.n)*2));L.marker([x.a/x.n,x.o/x.n],{icon:L.divIcon({className:'clu',iconSize:[r,r],html:`<i>${x.n>999?(x.n/1000).toFixed(1)+'k':x.n}</i>`}),keyboard:false}).on('click',()=>map.flyTo([x.a/x.n,x.o/x.n],Math.min(13,z+2.5),{duration:.5})).addTo(layer)}}}
  map.on('moveend',draw);draw();bindSeg(s.body,'cf',k=>{f=k;draw();find()})
  const inp=$('#cq',s.body),res=$('#cres',s.body);const find=()=>{const q=inp.value.trim();res.hidden=!q;if(!q)return;const a=[];for(const c of DB){if(ok(c)&&`${c[7]||''} ${c[10]||''} ${c[21]||''}`.includes(q)){a.push(c);if(a.length>=40)break}}res.innerHTML=a.map(c=>`<li><button data-i="${c[0]}"><b>${esc(c[10]||c[7])}</b><small>${c[3]} km/h · ${typ(c)}</small></button></li>`).join('')||'<li class="none">찾지 못했어요</li>'}
  inp.oninput=find;res.onclick=e=>{const b=e.target.closest('[data-i]');if(!b)return;const c=DB.find(x=>String(x[0])===b.dataset.i);res.hidden=true;map.setView([c[1],c[2]],16);L.popup({className:'camPop',offset:[0,-4]}).setLatLng([c[1],c[2]]).setContent(pop(c)).openOn(map)}
}
const SKIP=()=>'arteon-cam-skip'
export async function candidates(){
  const s=sheet('새 카메라 후보',wait(3),{wide:true});let cams,all
  try{[cams,all]=await Promise.all([api.cams(),api.candidates()])}catch{s.body.innerHTML=empty('wifi-off','불러오지 못했어요');return}
  const skip=new Set(JSON.parse(localStorage.getItem(SKIP())||'[]'))
  const draw=()=>{const mine=cams.cameras||[],a=all.filter(x=>x.ai?.has_camera&&!skip.has(x.id)&&!mine.some(m=>m.source_cand_id===x.id))
    const card=(x,own)=>{const A=own?{limit_kph:x.limit_kph,cam_kind:x.cam_kind}:x.ai;return `<li><video src="${api.media(x.media_file)}" muted playsinline controls preload="metadata"></video><div><strong>${A.limit_kph?A.limit_kph+' km/h':'제한속도 미상'} · ${KIND[A.cam_kind]||'고정식'}</strong><p>${x.date.replaceAll('-','. ')} · 통과 속도 ${num(own?x.pass_spd_kph:x.spd_kph)} km/h</p><div class="acts">${own?`<button class="btn danger" data-del="${x.id}">${icon('trash-2')}삭제</button>`:`<button class="btn pri" data-ok="${x.id}">${icon('check')}등록</button><button class="btn" data-no="${x.id}">제외</button>`}<a class="btn" target="_blank" rel="noopener" href="https://map.kakao.com/link/roadview/${x.lat},${x.lon}">로드뷰</a></div></div></li>`}
    s.body.innerHTML=`<h3 class="secH">확인할 후보 <small>${a.length}</small></h3>${a.length?`<ul class="cand">${a.map(x=>card(x)).join('')}</ul>`:empty('check','확인할 후보가 없어요')}${skip.size?`<button class="btn" data-back>제외한 후보 ${skip.size}개 다시 보기</button>`:''}<h3 class="secH">등록한 카메라 <small>${mine.length}</small></h3>${mine.length?`<ul class="cand">${mine.map(x=>card(x,true)).join('')}</ul>`:empty('camera','등록한 카메라가 없어요')}<p role="status" id="cdMsg"></p>`
    $$('video',s.body).forEach(v=>{v.onerror=()=>{const d=document.createElement('div');d.className='noClip';d.textContent='영상 없음';v.replaceWith(d)}})}
  const put=async list=>{const old=cams;cams={...cams,cameras:list};draw();try{cams=await api.saveCams({cameras:list})}catch{cams=old;draw();$('#cdMsg',s.body).textContent='저장하지 못했어요'}}
  const keep=()=>localStorage.setItem(SKIP(),JSON.stringify([...skip]))
  draw();s.body.onclick=e=>{const b=e.target.closest('button');if(!b)return;const d=b.dataset
    if(d.ok){const x=all.find(y=>y.id===d.ok);put([...(cams.cameras||[]),{id:Math.max(900000,...(cams.cameras||[]).map(c=>c.id))+1,source_cand_id:x.id,lat:x.lat,lon:x.lon,limit_kph:x.ai.limit_kph||60,cam_kind:x.ai.cam_kind||'fixed',bearing:x.bearing,pass_spd_kph:x.spd_kph,date:x.date,media_file:x.media_file,pass_sec:x.ai.pass_sec,reason:x.ai.reason,saved_at:new Date().toISOString()}])}
    else if(d.no){skip.add(d.no);keep();draw()}else if('back' in d){skip.clear();keep();draw()}
    else if(d.del){if(b.dataset.sure)put(cams.cameras.filter(c=>String(c.id)!==d.del));else{b.dataset.sure=1;b.innerHTML='정말 삭제'}}}
}
