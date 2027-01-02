// 리플레이 너드 모드: 기록된 값을 한 화면에. 구성은 ID.4 리플레이의 너드 모드를 따른다.
import {$,$$,num as num0,css,calm,gauge,S} from './core.js'
import {timeCursor} from './lib/replay-cache.js'
import {SIDE} from './lib/side.js'
export const COLS=['t','rpm','gear','boost','pedal','brake_bar','fuel_lph','coolant','oil','dsg','lat_g','lon_g','load','torque','intake']
const num=(v,d)=>num0(v,d).replace(/^-(?=[0.,]*$)/,'').replace('-','−')
const G=9.80665,KW=140,TQ=400,TMIN=-20,TMAX=120,tx=v=>Math.min(1,Math.max(0,(v-TMIN)/(TMAX-TMIN)))*100
const WHEELS=[['fl','앞 왼쪽'],['fr','앞 오른쪽'],['rl','뒤 왼쪽'],['rr','뒤 오른쪽']]
// 그림 속 자리(퍼센트, 렌더할 때 함께 계산): 바퀴는 위·오른쪽·아래·왼쪽 여백, 탱크는 잔량 0과 1의 경계선
const SPOT={fl:[37.1,76.2,38,9.7],fr:[12.8,56.3,62.4,29.6],rl:[73.9,33.5,1.2,52.4],rr:[49.5,13.6,25.6,72.3]}
const TANK=[[[45.43,64.55],[57.45,74.91],[57.45,80.22],[58.95,89.4]],[[57.27,50.04],[69.29,60.4],[69.29,65.71],[70.8,74.89]]],TOUT='55.66% 99.71%,33.36% 75.24%,37.14% 57.41%'
const SHAFT=['M118.5 117.3 87.700 139.700','M130.900 108.400 174.100 77.100'],SWEEP=[44,38,32,26,20,14,8]
// 구동 표시: 앞바퀴 타이어의 띠와 바닥의 트레일. 그림을 렌더할 때와 같은 투영(1 m = 96.08 px)으로 계산한 자리다.
const PX=.9608,AX=[.6427*PX,-.4657*PX],AZ=[.766*PX,.3908*PX],AY=-.7935*PX,TR=34,TW=10.4
const HUBS=[[82.1,143.7],[179.7,73]],ON=(x,a)=>{const q=a*Math.PI/180,c=TR*Math.cos(q),h=TR*Math.sin(q);return `${(AX[0]*x+AZ[0]*c).toFixed(1)} ${(AX[1]*x+AZ[1]*c+AY*h).toFixed(1)}`}
const TREAD=(a,b)=>{const A=[...Array(23)].map((_,i)=>a+(b-a)*i/22);return `M${A.map(q=>ON(-TW,q)).join('L')}L${A.reverse().map(q=>ON(TW,q)).join('L')}z`}
const ROAD=h=>`matrix(${AX[0]} ${AX[1]} ${AZ[0]} ${AZ[1]} ${h[0]} ${h[1]-AY*31.7})`
const HEAD=[[-5.6,0],[-2.8,2.4],[0,4.8],[2.8,2.4],[5.6,0],[5.6,3.4],[2.8,5.8],[0,8.2],[-2.8,5.8],[-5.6,3.4]],GAP=19
const grad=(id,c,s)=>`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="100">${s.map(([o,a])=>`<stop class="${c}" offset="${o}" stop-opacity="${a}"/>`).join('')}</linearGradient>`
const LAMP={dpf:['DPF','<path d="M7 24h7M42 24h7M14 13h28a3 3 0 0 1 3 3v16a3 3 0 0 1-3 3H14a3 3 0 0 1-3-3V16a3 3 0 0 1 3-3z"/><g class="d"><circle cx="20" cy="19" r="1.500"/><circle cx="28" cy="19" r="1.500"/><circle cx="36" cy="19" r="1.500"/><circle cx="20" cy="29" r="1.500"/><circle cx="28" cy="29" r="1.500"/><circle cx="36" cy="29" r="1.500"/><circle cx="24" cy="24" r="1.500"/><circle cx="32" cy="24" r="1.500"/></g>'],
 abs:['ABS','<circle cx="28" cy="22" r="13.500"/><path d="M11.500 8.500a20 20 0 0 0 0 27M44.500 8.500a20 20 0 0 1 0 27"/><text x="28" y="26" font-size="11">ABS</text>'],
 asr:['TCS','<path d="M19 15.5 21.3 8.4a3 3 0 0 1 2.900-2.100h7.600a3 3 0 0 1 2.900 2.100L37 15.500m-18 0h18a2 2 0 0 1 2 2V24H17v-6.500a2 2 0 0 1 2-2zM19 24v2.600M37 24v2.600"/><path d="M21 29.500c-4 2.200 4 4 0 6.400s-2 3.200-3.400 4.600M35 29.500c-4 2.200 4 4 0 6.400s-2 3.200-3.400 4.600"/>']}
// 그래프: 열쇠, 이름, 단위, 소수, 눈금 최소 폭
const SP={fuel_lph:['연료 분사량','L/h',1,4],boost:['부스트','bar',2,.3],load:['엔진 부하','%',0,15],brake_bar:['제동 압력','bar',1,6],yaw_dps:['회전율','°/s',1,10],lat:['횡가속도','m/s²',2,1.5],lon:['종가속도','m/s²',2,1.5],volt:['12V 배터리','V',1,1]}
// 온도 막대의 초록 구간. 그 아래는 파랑, 위는 주황과 빨강으로 이어진다.
const OK={coolant:[80,105],oil:[80,115],dsg:[50,105],intake:[10,50],outside_c:[10,35]}
const heat=([a,b])=>{const c=(v,n)=>`color-mix(in srgb,${v} ${n}%,transparent)`;return `linear-gradient(90deg,${c('#2f9bff',38)},${c('var(--good)',34)} ${tx(a).toFixed(1)}% ${tx(b).toFixed(1)}%,${c('var(--amber)',46)} ${(tx(b)+Math.max(7,(100-tx(b))/2)).toFixed(1)}%,${c('var(--red)',55)} ${Math.max(100,tx(b)+16).toFixed(1)}%)`}
// 단별 총 변속비: 실제 기록에서 잰 값. 예시를 그릴 때만 쓴다.
const RATIO=[0,16,9.1,5.5,4,3,2.4,1.9]
const hd=(t,x='')=>`<div class="hd"><span>${t}</span>${x}</div>`,vl=(id,u,c='')=>`<div class="vl ${c}"><b id="${id}">—</b><em id="${id}U">${u}</em></div>`,it=(t,id,u,c='',more='')=>`<div class="it">${hd(t)}${vl(id,u,c)}${more}</div>`
// 값의 형태별 표시: 한쪽 막대(눈금 포함), 가운데에서 갈라지는 막대, 여러 상태 중 하나
const bar=(id,a='',b='',tick)=>`<div class="bar"><i id="${id}"></i>${tick?`<u id="${id}T"></u>`:''}</div>${a||b?`<div class="ends"><span>${a}</span><span>${b}</span></div>`:''}`
const mid=(id,a='',b='')=>`<div class="bar mid"><i id="${id}"></i></div>${a||b?`<div class="ends"><span>${a}</span><span>${b}</span></div>`:''}`
// 켜짐·꺼짐 상태: 계기판 표시등과 글자. 누르는 버튼처럼 보이지 않게 한다.
const state=(id,t,c,more)=>`<div class="it">${hd(t)}<div class="stt" id="${id}"><svg viewBox="0 0 56 44" aria-hidden="true"><circle cx="28" cy="22" r="12.500"/><path d="M12.500 9.500a20 20 0 0 0 0 25M43.500 9.500a20 20 0 0 1 0 25"/><text x="28" y="27.500" font-size="15">${c}</text></svg><b>—</b></div>${more}</div>`
const spark=(...k)=>k.map(x=>it(`<span id="nl_${x}">${SP[x][0]}</span><small class="mx" id="mx_${x}"></small>`,'n_'+x,SP[x][1],'sp',`<canvas data-t="${x}" aria-hidden="true"></canvas>`)).join(''),sec=(t,b)=>`<section class="sec"><h3>${t}<i class="exT">예시</i></h3>${b}</section>`
const layer=(n,c='')=>`<img class="l ${c}" src="car/${n}.webp" alt="" draggable="false">`,band=d=>`<path class="a" d="${d}"/><path class="r" d="${d}"/>${SWEEP.map(()=>`<path class="s" pathLength="100" d="${d}"/>`).join('')}`
const ped=(k,l)=>`<div class="pd ${k}">${l}<span><i id="p_${k}"></i></span><b id="pv_${k}">—</b></div>`
export const nerdMarkup=()=>`<div class="nerd" id="nerd" hidden>
 ${sec('주행',`<div class="drv"><div class="it dl">${hd('속도')}<div id="nSpd"></div></div><div class="it dl">${hd('엔진 회전수')}<div id="nRpm"></div></div>
  <div class="it gx">${hd('횡 G · 종 G')}<div class="g2"><div class="scope"><canvas id="nTrail"></canvas><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="52"/><circle cx="60" cy="60" r="26"/><path d="M60 8v104M8 60h104"/><circle class="ball" id="nBall" cx="60" cy="60" r="6.500"/></svg></div><div class="vs">${it('횡 G','nLat','g','s')}${it('종 G','nLon','g','s')}</div></div></div>
  <div class="it">${hd('핸들')}<div class="hsw"><svg class="st" viewBox="0 0 118 118"><circle class="rail" cx="59" cy="59" r="50"/><path id="nArc"/><rect id="nKnob" x="55" y="1" width="8" height="16" rx="4"/><text id="nAng" x="59" y="59">—</text><text class="u" id="nDir" x="59" y="78"></text></svg><div class="vs">${it('핸들 회전 속도','nSr','°/s','s',mid('srN'))}${it('운전자 조향 토크','nSt','Nm','s',mid('stN','왼쪽','오른쪽'))}</div></div></div>
  <div class="it">${hd('페달')}<div class="pds">${ped('gas','가속')}${ped('brk','브레이크')}</div></div>
  <div class="gl"><div class="it">${hd('기어')}<div class="gears" id="nGear">${[...'PRNDS'].map(g=>`<b data-g="${g}">${g}</b>`).join('')}</div><div class="gears n" id="nStep">${[1,2,3,4,5,6,7].map(g=>`<b data-g="${g}">${g}</b>`).join('')}</div></div><div class="lamps">${Object.entries(LAMP).map(([k,[l,s]])=>`<div class="lampW" id="lw_${k}">${hd(l)}<div class="lamp" id="l_${k}"><svg viewBox="0 0 56 44">${s}</svg></div></div>`).join('')}</div></div></div>`)}
 ${sec('바퀴 · 구동 · 연료',`<div class="pow"><div class="fig" role="img" aria-label="차체를 투명하게 한 엔진, 변속기, 배기, 연료 탱크"><div class="l shell"></div><svg class="l trk" viewBox="0 0 490 290"><defs>${grad('tka','lo',[[0,1],[.5,.62],[1,0]])}${grad('tks','hi',[[0,1],[.55,.8],[1,0]])}</defs>${HUBS.map(h=>`<g transform="${ROAD(h)}"><path class="rd" fill="url(#tka)"/><path class="rl" fill="url(#tks)"/></g>`).join('')}</svg>${layer('x_base')}${layer('x_fuel','fu')}${WHEELS.map(([k])=>`<div class="l wbk" id="w_${k}" style="clip-path:inset(${SPOT[k].map(v=>v+'%').join(' ')})"></div>`).join('')}<svg class="l trk on" viewBox="0 0 490 290"><defs><linearGradient id="twa" gradientUnits="userSpaceOnUse" x1="0" y1="${(AY*TR).toFixed(1)}" x2="0" y2="0"><stop class="lo" offset="0" stop-opacity=".15"/><stop class="lo" offset="1"/></linearGradient></defs>${HUBS.map(h=>`<g transform="translate(${h})"><path class="td" fill="url(#twa)"/><path class="tl"/></g>`).join('')}</svg>${layer('x_engineB','eB')}${layer('x_engineG','eG')}${layer('x_turbo','tb')}${layer('x_dpf','dp')}<svg class="l fl shaftL" viewBox="0 0 490 290">${SHAFT.map(band).join('')}</svg>
   <svg class="l ld" viewBox="0 0 490 290"><path d="M118 62V-4M171 92 214 92M322 138V168"/><g id="wLd"><path d="M78 190V212M262 262H236M196 40V-6M402 142V74"/></g></svg>
   <div class="tg t_en">${hd('엔진')}<b id="tEn">—</b></div><div class="tg t_dp">${hd('DPF')}<b id="tDp">—</b></div><div class="tg t_fu">${hd('연료')}<b id="tFu">—</b></div>
   ${WHEELS.map(([k,l])=>`<div class="wl w_${k}">${hd(l)}${vl('v_'+k,'km/h','s')}<i id="b_${k}"></i></div>`).join('')}</div>
  <div class="mn">${it('엔진 토크','nTq','Nm','',mid('tqN','엔진 브레이크','구동'))}${it('엔진 출력 약','nKw','kW','',bar('kwN','0',KW+' kW'))}${it('순간연비','nEco','km/L','',bar('ecN','0','30 km/L'))}
   ${it('남은 연료','nFu','L','',bar('fuN','0','<b id="nFp">—</b>'))}<div class="it w2"><div class="hd"><span id="nDl">DPF 재생 후</span></div>${vl('nDp','km')}<div class="bar"><i id="dpN"></i></div><div class="ends"><span>평균 재생 간격 <b id="nDa">—</b></span></div></div>${spark('fuel_lph','boost','load','brake_bar')}</div></div>`)}
 ${sec('변속 · 엔진 부하',`<div class="xg"><div class="it">${hd('목표 기어','<small class="mx" id="nGtU"></small>')}<div class="gears n" id="nGt">${[1,2,3,4,5,6,7].map(g=>`<b>${g}</b>`).join('')}</div><div class="ends"><span><i class="k on"></i>현재</span><span><i class="k"></i>목표</span></div></div>
  ${it('변속비','nRa',': 1','',`<div class="steps" id="raN">${[1,2,3,4,5,6,7].map(g=>`<span><i style="height:${Math.round(Math.sqrt(RATIO[g]/16)*30)}px"></i>${g}</span>`).join('')}</div>`)}
  <div class="it">${hd('엔진 · 변속기 회전수')}<div class="loss two2">${[['clE','엔진'],['clT','변속기']].map(([k,l])=>`<span>${l}</span><div class="bar"><i id="${k}"></i></div><b id="n_${k}">—</b>`).join('')}</div><div class="ends"><span>차이</span><span><b id="nSl">—</b> rpm</span></div></div>${it('연료 사용량','nFs','L')}
  ${it('요구 토크','nRq','Nm','',bar('rqN','<i class="k tk2"></i>실제','한계 <b id="nRl">—</b>',1))}${it('목표 공회전','nId','rpm','',bar('idN','<i class="k tk2"></i>목표','<b id="nRn">—</b> rpm',1))}
  <div class="it lossW">${hd('엔진에 걸리는 부담')}<div class="loss">${[['Dg','엔진 저항'],['Tl','변속기 손실'],['Ac','에어컨 부하']].map(([k,l])=>`<span>${l}</span><div class="bar"><i id="l${k}"></i></div><b><span id="n${k}">—</span><small>Nm</small></b>`).join('')}</div></div>
  ${state('pbS','주차 브레이크','P','<div class="ends"><span>당기는 힘</span><span><b id="nPb">—</b> kN</span></div>')}${state('nAs','오토스톱','A','')}</div>`)}
 ${sec('타이어',`<div class="tw"><div class="xg t2">${it('앞 타이어 좌우 차이','nTf','%','',mid('tfN','왼쪽 빠름','오른쪽 빠름'))}${it('뒤 타이어 좌우 차이','nTr','%','',mid('trN','왼쪽 빠름','오른쪽 빠름'))}</div></div>`)}
 ${sec('차체 · 자세',`<div class="att"><div class="tilt"><div class="turn" id="nTilt" role="img" aria-label="도로 경사"><svg viewBox="0 0 500 160">${SIDE}</svg></div></div>${it('도로 경사','nGr','%','s')}${it('추정 차량 무게','nMs','kg','s')}<div class="tls">${spark('yaw_dps','lat','lon')}</div></div>`)}
 ${sec('온도 · 전원',`<div class="heat"><div class="tc">${[['coolant','냉각수'],['oil','엔진오일'],['dsg','미션오일'],['intake','흡기'],['outside_c','외기']].map(([k,l])=>`<b>${l}</b><div class="tr" style="background:${heat(OK[k])}"><i id="h_${k}"></i></div><span class="tv" id="hv_${k}">—</span>`).join('')}<span></span><div class="tk">${[-20,0,20,40,60,80,100,120].map(v=>`<span style="left:${tx(v)}%">${num(v)}°</span>`).join('')}</div></div><div class="cool">${spark('volt')}${it('목표 충전 전압','nCv','V','',bar('cvN','11 V','15 V',1)+'<div class="ends"><span><i class="k tk2"></i>지금 전압</span></div>')}${it('발전기 출력','nGw','W','',bar('gwN','0','2,500 W'))}${it('발전기 부하','nGl','%','',bar('glN','0','100%'))}</div></div>`)}
 <button class="ex" id="nEx" aria-pressed="false">새 항목 예시 보기</button></div>`

// 로그에 회전율이 없는 주행은 GPS 방향 변화로 추정한다. 움직이는 점 세 개가 가까이 있을 때만 계산한다.
function yaws(r){const leg=(a,b)=>{const dt=(Date.parse(b.timestamp)-Date.parse(a.timestamp))/1e3,y=(b.latitude-a.latitude)*111195,x=(b.longitude-a.longitude)*111195*Math.cos(a.latitude*Math.PI/180),m=Math.hypot(x,y);return dt>=1&&dt<=15&&m>=8&&m/dt>=2?[dt,Math.atan2(x,y)*180/Math.PI]:null}
  return r.map((p,i)=>{if(!i||i===r.length-1)return null;const a=leg(r[i-1],p),b=leg(p,r[i+1]);if(!a||!b)return null;const w=-((b[1]-a[1]+540)%360-180)/((a[0]+b[0])/2);return Math.abs(w)<=90?w:null})}

export function nerdPanel(root,trip,raw){
  const E=Object.fromEntries($$('[id]',root).map(e=>[e.id,e])),T=(k,x)=>{const e=E[k];if(e.textContent!==x)e.textContent=x},tone=(k,c)=>{if(E[k].className!==c)E[k].className=c}
  const r=trip.route||[],rt=r.map(p=>(Date.parse(p.timestamp)-raw)/1e3),yw=yaws(r),near=timeCursor(rt.length?rt:[0]),gps=s=>{const i=near(s),j=i+1<rt.length&&Math.abs(s-rt[i+1])<Math.abs(s-rt[i])?i+1:i;return Math.abs(s-rt[j])<=4?yw[j]:null}
  const L=S.live?.values||{},odo=L.odometer_km,later=S.trips.filter(x=>x.started_at>trip.started_at).reduce((a,x)=>a+x.distance_m,0)/1e3,day=S.trips.find(x=>x.id===trip.id)?.day,reg=(L.dpf_history||[]).filter(h=>Number.isFinite(h.odo_km)&&(!h.date||h.date<=day)).sort((a,b)=>b.odo_km-a.odo_km),avg=L.dpf_avg_interval_km,tank=L.fuel_max_liters||66
  // 재생 후 거리: 지금 계기판 거리에서 이 시점 뒤로 달린 거리를 뺀다.
  const dpf=f=>{if(!Number.isFinite(odo)||!reg.length)return null;const o=odo-later-trip.distance_m/1e3*(1-f),h=reg.find(x=>x.odo_km<=o+1);return h?Math.max(0,o-h.odo_km):null}
  const fu=$('.fu',root),eB=$('.eB',root),eG=$('.eG',root),tb=$('.tb',root),dp=$('.dp',root),sh=$('.shaftL',root),sw=$$('.s',sh).map((x,i)=>[x,SWEEP[i%SWEEP.length]])
  const TK=Object.fromEntries(['rd','rl','td','tl'].map(k=>[k,$$('.trk .'+k,root)])),trk=$$('.trk',root),setD=(k,d)=>{for(const e of TK[k])e.setAttribute('d',d)}
  let n='',demo=false,lv=0,pg=0,hp=0,rev=false,sa=0,at0=0,last=null
  const op=(e,v)=>{const s=v.toFixed(2);if(e.style.opacity!==s)e.style.opacity=s},run=(list,p,g)=>{for(const [e,w] of list){const k=w*(.5+g*.9),h=(44-w)*.12;e.setAttribute('stroke-dasharray',`${k.toFixed(1)} ${(100-k).toFixed(1)}`);e.setAttribute('stroke-dashoffset',(k+h-p*100).toFixed(1))}}
  const cv=e=>{const w=e.clientWidth,h=e.clientHeight;if(!w)return null;const z=Math.min(2.5,devicePixelRatio||1),W=Math.round(w*z),H=Math.round(h*z);if(e.width!==W||e.height!==H){e.width=W;e.height=H}const x=e.getContext('2d');x.clearRect(0,0,W,H);return [x,W,H,z]}
  // 최근 1분. 보이는 범위에 맞추되 지나치게 확대하지 않는다.
  function graph(val,i,sec,shift){
    const C=[css('--accent'),css('--line'),css('--ink')]
    for(const k of Object.keys(SP)){const e=$(`[data-t=${k}]`,root),c=cv(e);if(!c)continue;const [x,W,H,z]=c,V=[];for(let j=0;j<300;j++)V.push(val(k,i-299+j,sec+(j-299)/5+shift));const N=V.filter(v=>v!=null),l=V.at(-1);T('n_'+k,l==null?'—':num(l,SP[k][2]));const two=k==='yaw_dps'||k==='lat'||k==='lon';T('mx_'+k,N.length?'1분 최고 '+num(Math.max(...N.map(v=>two?Math.abs(v):v)),SP[k][2]):'');if(!N.length)continue
      let a=Math.min(...N),b=Math.max(...N);const gap=Math.max(b-a,SP[k][3]),mid=(a+b)/2;if(two){b=Math.max(SP[k][3]/2,b,-a);a=-b}else if(a>=0&&mid-gap/2<0){a=0;b=Math.max(b,gap)}else{a=mid-gap/2;b=mid+gap/2}const pad=2.5*z,Y=v=>H-pad-(v-a)/(b-a)*(H-2*pad),zero=a<0&&b>0?Y(0):H
      if(zero<H){x.strokeStyle=C[1];x.lineWidth=z;x.beginPath();x.moveTo(0,zero);x.lineTo(W,zero);x.stroke()}
      let p=[];const flush=()=>{if(p.length>1){x.beginPath();p.forEach((q,j)=>j?x.lineTo(...q):x.moveTo(...q));x.strokeStyle=C[0];x.lineWidth=1.6*z;x.lineJoin='round';x.stroke();x.lineTo(p.at(-1)[0],zero);x.lineTo(p[0][0],zero);x.globalAlpha=.16;x.fillStyle=C[0];x.fill();x.globalAlpha=1}p=[]}
      V.forEach((v,j)=>v==null?flush():p.push([j/299*(W-4*z),Y(v)]));const q=p.at(-1);flush();if(q){x.fillStyle=C[2];x.beginPath();x.arc(...q,2.3*z,0,7);x.fill()}}
    const c=cv(E.nTrail);if(c){const [x,W,,z]=c,g=v=>Math.max(-1,Math.min(1,v/.5))*.383;x.strokeStyle=C[0];x.lineWidth=2.2*z;x.lineCap='round';let l=null;for(let j=30;j>=0;j--){const a=val('lat_g',i-j),b=val('lon_g',i-j);if(a==null||b==null){l=null;continue}const q=[W*(.5+g(a)),W*(.5+g(b))];if(l){x.globalAlpha=(1-j/31)*.6;x.beginPath();x.moveTo(...l);x.lineTo(...q);x.stroke()}l=q}x.globalAlpha=1}}
  function draw(o){
    let ex=null;last=o;const {row,rows,prev,off,sec,shift,speed,angle,cols,frac,playing,hud}=o,C=cols||COLS,ix=Object.fromEntries(C.map((k,i)=>[k,i])),i=Math.min((rows?.length||1)-1,Math.max(0,Math.round(off*5))),has=k=>k in ix,X=k=>{if(ex&&k in ex)return ex[k];const v=row[ix[k]];return v===undefined?null:v}
    const pct=(id,v,m,lo=0)=>{E[id].style.width=v==null?'0':Math.min(100,Math.max(0,(v-lo)/(m-lo)*100))+'%'},tick=(id,v,m,lo=0)=>{const e=E[id+'T'];e.hidden=v==null;if(v!=null)e.style.left=Math.min(99,Math.max(1,(v-lo)/(m-lo)*100))+'%'},two=(id,v,m)=>{const x=Math.max(-1,Math.min(1,(v||0)/m))*50;E[id].style.cssText=x>=0?`left:50%;width:${x}%`:`left:${50+x}%;width:${-x}%`},lit=(id,v,a,b)=>{E[id].classList.toggle('on',!!v);const x=v==null?'—':v?b:a,e=E[id].lastElementChild;if(e.textContent!==x)e.textContent=x}
    const raw_=(k,j)=>{const a=j<0?prev:rows,x=a?.[j<0?a.length-1+j:j];return x?x[ix[k]]??null:null}
    const val=(k,j,t)=>k==='lat'||k==='lon'?(v=>v==null?null:v*G)(raw_(k+'_g',j)):k==='brake_bar'?(v=>v==null?null:Math.max(0,v))(raw_(k,j)):k==='boost'?(v=>v==null||v<=-.99?null:v)(raw_(k,j)):k==='yaw_dps'?raw_(k,j)??(t==null?null:gps(t)):raw_(k,j)
    if(demo&&!has('gear_target')){const r0=X('rpm')||0,t0=X('torque')||0,s0=+(String(X('gear')||'').match(/\d/)||[])[0]||0,b0=X('brake_bar')||0,on0=r0>500;ex={gear_target:s0,gear_shifting:0,gear_ratio:RATIO[s0]||null,clutch:s0?2:0,clutch_slip_rpm:s0?14:null,trans_loss_nm:on0?4:0,epb_kn:0,torque_req_nm:t0,torque_limit_nm:380,drag_torque_nm:-40,ac_load_nm:on0?3.5:0,idle_target_rpm:750,fuel_used_ml:sec*1.15,auto_stop:on0?0:1,tire_front_pct:.07,tire_rear_pct:0,charge_target_v:13.9,gen_w:on0?700:0,gen_load_pct:on0?19.4:0,steer_torque_nm:Number.isFinite(angle)?Math.max(-3,Math.min(3,angle/25)):null}}
    E.nEx.hidden=has('gear_target');root.classList.toggle('noNew',!has('gear_target')&&!ex);root.classList.toggle('demo',!!ex)
    // 시동 순간의 −509 Nm, −1 bar는 값이 아직 없다는 뜻이다.
    const rpm=X('rpm'),on=rpm>0,tq=on&&X('torque')>-500?X('torque'):null,v=speed??0,g=String(X('gear')||''),gl=g[0]==='M'?'S':g[0],st=+(g.match(/\d/)||[])[0]||0
    E.nSpd.innerHTML=gauge(speed,200,num(speed),'km/h');E.nRpm.innerHTML=gauge(rpm,5000,num(rpm),'rpm',rpm>3500?'var(--red)':'var(--accent)')
    const la=X('lat_g'),lo=X('lon_g'),c=x=>Math.max(-46,Math.min(46,(x||0)/.5*46));E.nBall.setAttribute('cx',60+c(la));E.nBall.setAttribute('cy',60+c(lo));T('nLat',num(la,2));T('nLon',num(lo,2))
    const a=Number.isFinite(angle)?angle:null,d=a==null?0:Math.max(-359.9,Math.min(359.9,-a)),p=q=>{const z=(q-90)*Math.PI/180;return `${(59+50*Math.cos(z)).toFixed(2)} ${(59+50*Math.sin(z)).toFixed(2)}`},side=a==null||Math.abs(a)<.5?'':a>0?'왼쪽':'오른쪽'
    E.nArc.setAttribute('d',Math.abs(d)<.3?'':`M${p(0)}A50 50 0 ${Math.abs(d)>180?1:0} ${d>0?1:0} ${p(d)}`);E.nKnob.setAttribute('transform',`rotate(${d.toFixed(1)} 59 59)`);T('nAng',a==null?'—':num(Math.abs(a))+'°');T('nDir',side);E.nAng.setAttribute('x',a==null?59:62);E.nAng.setAttribute('y',side?60.5:68.5)
    // 회전 속도 기록이 없으면 20Hz 조향각의 0.2초 변화로 구한다.
    let sr=X('steer_rate');if(sr==null&&hud?.length){const j=hud.findIndex(h=>h[0]>=off-.01),A=hud[j],B=hud[j-4];if(A&&B&&A[2]!=null&&B[2]!=null&&A[0]-B[0]<.4)sr=(A[2]-B[2])/(A[0]-B[0])}T('nSr',num(sr==null?null:Math.abs(Math.round(sr))));two('srN',-sr,400);const sq=X('steer_torque_nm');T('nSt',num(sq==null?null:Math.abs(sq),2));two('stN',-sq,3.5)
    T('nl_yaw_dps',X('yaw_dps')==null?'회전율 약':'회전율')
    const gas=X('pedal'),bar=X('brake_bar'),bk=bar==null?null:bar>.3?Math.min(100,bar/60*100):0;for(const [e,x] of [[E.p_gas,Math.min(100,Math.max(0,gas||0))],[E.p_brk,bk||0]]){e.style.height=x+'%';e.style.setProperty('--v',x+'%')}T('pv_gas',gas==null?'—':num(gas)+'%');T('pv_brk',bk==null?'—':num(bk)+'%')
    for(const b of E.nGear.children)b.classList.toggle('on',b.dataset.g===gl);for(const b of E.nStep.children)b.classList.toggle('on',+b.dataset.g===st&&st>0)
    // 등: 기록에 없는 것은 숨긴다.
    const W={};if(demo&&!has('wheel_fl_kph')){const y=(X('yaw_dps')||0)*Math.PI/180*.79*3.6,q=v;for(const [k] of WHEELS)W[k]=Math.max(0,q+(/l$/.test(k)?-y:y));W.abs=bk>45&&v>5;W.asr=tq>260&&v<40}else if(has('wheel_fl_kph')){for(const [k] of WHEELS)W[k]=X(`wheel_${k}_kph`);W.abs=X('abs');W.asr=X('asr')}
    const wh=W.fl!=null,rg=X('dpf_regen'),lamp={dpf:rg,abs:wh?W.abs:null,asr:wh?W.asr:null};for(const k in lamp){E['lw_'+k].hidden=lamp[k]==null;E['l_'+k].classList.toggle('on',!!lamp[k])}
    root.classList.toggle('wh',wh);const ctl=wh?control(raw_,i,W,demo&&!has('wheel_fl_kph')):{},bl=playing&&!calm()?.21+.16*Math.cos(performance.now()/260*Math.PI):.3
    for(const [k] of WHEELS){const e=E['w_'+k],c=ctl[k],abs=c==='ABS';e.classList.toggle('ct',!!c);e.classList.toggle('am',!!c&&!abs);op(e,c?bl:bk?Math.min(.66,.18+bk/90):0);if(wh){T('v_'+k,num(W[k],1));T('b_'+k,c?c+' 개입':`제동 ${num(bk)}%`);tone('b_'+k,c?abs?'ct abs':'ct am':bk?'':'no')}}
    // 엔진: 바퀴를 굴리면 파랑, 차가 엔진을 돌리면 초록
    const mv=v>2&&/[DSMR]/.test(g[0]||''),drive=mv&&tq>5,back=mv&&tq<-5,m=Math.max(-1,Math.min(1,(tq||0)/TQ)),glow=Math.min(1,.3+Math.abs(m)*1.9);op(eB,drive?glow:0);op(eG,back?Math.min(1,.45+Math.abs(m)*4):0)
    T('tEn',rpm==null?'—':X('auto_stop')?'오토스톱':!on?'꺼짐':rpm<500?'시동 중':drive?'구동':back?'엔진 브레이크':'공회전');tone('tEn',drive?'bl':back?'gr':'');const bo=X('boost');op(tb,on&&bo>.05?Math.min(1,bo/1.2)*.95+.05:0)
    op(dp,rg?calm()?1:.84+.16*Math.sin(performance.now()/520):0);E.tDp.parentNode.classList.toggle('hot',!!rg);T('tDp',rg==null?'—':rg?'재생 중':'재생 안 함');tone('tDp',rg?'am':'');
    const f=X('fuel_l'),fp=f==null?null:Math.min(1,f/tank);op(fu,f==null?0:.9);if(fp!=null)fu.style.clipPath=`polygon(${TANK[0].map((q,j)=>`${(q[0]+(TANK[1][j][0]-q[0])*fp).toFixed(2)}% ${(q[1]+(TANK[1][j][1]-q[1])*fp).toFixed(2)}%`).join()},${TOUT})`
    T('tFu',fp==null?'—':num(fp*100)+'%');T('nFu',num(f,1));T('nFp',`${num(tank)} L`);pct('fuN',f,tank)
    const now=performance.now(),dt=playing?Math.min(.1,(now-at0)/1e3):0,sg=Math.min(1,Math.abs(m)*1.4);at0=now;sa=(sa+dt*(.3+sg*1.8))%1
    op(sh,drive||back?1:0);sh.classList.toggle('re',back);if(drive||back)run(sw,back?1-sa:sa,sg)
    // 구동: 앞바퀴 꼭대기에서 앞면을 타고 내려와 바닥을 지나 차 뒤로 흐른다. 출력이 클수록 길고 빠르다. 후진은 반대쪽이다.
    const pw=drive?Math.min(1,Math.max(0,tq*rpm/9549)/100):0,ez=playing?Math.min(1,dt*7):1;if(drive)rev=gl==='R';lv+=((drive?Math.min(1,v/4):0)-lv)*ez;if(drive)pg+=(pw-pg)*ez;hp=(hp+dt*(28+pg*82))%GAP
    for(const e of trk)op(e,lv*(.7+.3*Math.sqrt(pg)));if(lv>.01)track(36+118*pg**.7,rev?-1:1,hp)
    T('nTq',num(tq));E.tqN.style.cssText=m>=0?`left:50%;width:${m*50}%`:`left:${50+m*50}%;width:${-m*50}%;background:var(--good)`;const kw=tq==null?null:Math.max(0,tq*rpm/9549);T('nKw',num(kw));E.kwN.style.width=Math.min(100,(kw||0)/KW*100)+'%'
    const q=X('fuel_lph');T('nEco',q==null||speed==null?'—':v<5?'0.0':q>.05?num(Math.min(99.9,v/q),1):'99.9');pct('ecN',q==null||speed==null||v<5?null:q>.05?v/q:99,30);const dk=dpf(frac);T('nDl',rg?'DPF':'DPF 재생 후');T('nDp',rg?'재생 중':num(dk));E.nDp.nextElementSibling.hidden=!!rg;E.dpN.style.width=rg?'100%':Math.min(100,(dk||0)/(avg||480)*100)+'%';E.dpN.classList.toggle('am',!!rg);T('nDa',avg?`${num(avg)} km`:'—')
    const gt=X('gear_target'),cl=X('clutch'),rq=X('torque_req_nm'),rl=X('torque_limit_nm'),dg=X('drag_torque_nm'),fs=X('fuel_used_ml'),as=X('auto_stop'),N2=(id,x,d=0)=>T(id,x==null?'—':num(x,d))
    ;[...E.nGt.children].forEach((b,j)=>{b.classList.toggle('on',j+1===st);b.classList.toggle('to',j+1===gt)});T('nGtU',X('gear_shifting')?'변속 중':gt<0?'후진':'');const gr_=X('gear_ratio');N2('nRa',gr_,1);[...E.raN.children].forEach((b,j)=>b.classList.toggle('on',gr_!=null&&j+1===st));const sl=cl?X('clutch_slip_rpm'):null,tr_=sl==null||rpm==null?null:Math.max(0,rpm-sl);N2('nSl',sl==null?null:Math.abs(sl));T('n_clE',num(rpm));T('n_clT',num(tr_));pct('clE',rpm,4000);pct('clT',tr_,4000);const pb=X('epb_kn');N2('nPb',pb,1);lit('pbS',pb==null?null:pb>=1,'풀림','채움');N2('nTl',X('trans_loss_nm'),1);pct('lTl',X('trans_loss_nm'),80);pct('lDg',dg==null?null:Math.abs(dg),80);pct('lAc',X('ac_load_nm'),80)
    N2('nRq',rq);T('nRl',rl==null?'—':num(rl)+' Nm');pct('rqN',rl?rq:null,rl||1);tick('rqN',rl?tq:null,rl||1);const it_=X('idle_target_rpm');pct('idN',it_==null?null:rpm,1500);tick('idN',it_,1500);T('nRn',num(rpm));N2('nDg',dg==null?null:Math.abs(dg));N2('nAc',X('ac_load_nm'),1);N2('nId',X('idle_target_rpm'));N2('nFs',fs==null?null:fs/1000,2);lit('nAs',as==null?null:!!as,'꺼짐','작동')
    for(const [id,k] of [['nTf','tire_front_pct'],['nTr','tire_rear_pct']]){const x=X(k);N2(id,x==null?null:Math.abs(x),2);two(id==='nTf'?'tfN':'trN',-x,.3)}
    const cv_=X('charge_target_v');N2('nCv',cv_,1);pct('cvN',cv_,15,11);tick('cvN',cv_==null?null:X('volt'),15,11);N2('nGw',X('gen_w'));pct('gwN',X('gen_w'),2500);N2('nGl',X('gen_load_pct'));pct('glN',X('gen_load_pct'),100)
    const gr=X('slope_pct'),ms=L.vehicle_mass_kg;T('nGr',num(gr,1));T('nMs',num(ms));E.nTilt.style.transform=`rotate(${(Math.atan((gr||0)/100)*180/Math.PI).toFixed(2)}deg)`
    for(const k of ['coolant','oil','dsg','intake','outside_c']){const h=X(k);E['h_'+k].style.opacity=h==null?0:1;if(h!=null)E['h_'+k].style.left=tx(h)+'%';T('hv_'+k,h==null?'—':num(h)+' °C')}
    const key=`${Math.floor(sec*5)}/${rows?.length||0}/${prev?.length||0}/${C.length}`;if(key!==n){n=key;graph(val,i,sec,shift)}}
  // 제어 중인 바퀴. 기록에는 어느 바퀴인지가 없어 네 바퀴 속도로 찾고, 속도로 가려지지 않으면 그 장치가 다루는 바퀴 전체를 표시한다.
  function control(at,i,W,ex){
    const o={},K=['fl','fr','rl','rr'],put=(ks,n)=>{for(const k of ks)o[k]||=n}
    for(const j of [0,1,2]){const w=ex?W:Object.fromEntries(K.map(k=>[k,at(`wheel_${k}_kph`,i-j)||0])),f=k=>ex?!j&&W[k]:at(k,i-j),top=Math.max(...K.map(k=>w[k]))
      if(f('abs')){const s=K.filter(k=>top-w[k]>Math.max(1.5,top*.1));put(s.length?s:K,'ABS')}
      if(f('asr')){const s=['l','r'].filter(x=>w['f'+x]-w['r'+x]>Math.max(1.2,w['r'+x]*.04)).map(x=>'f'+x);put(s.length?s:['fl','fr'],'TCS')}
      if(f('esc'))put(K,'ESC')}
    return o}
  function track(L,d,p){
    const e=(d*L).toFixed(1),fr=d>0,top=TR*Math.PI,m=(fr?50:130)/180*top
    const heads=(from,to,at)=>{let s='';for(let u=Math.floor((from-9-p)/GAP)*GAP+p;u<to;u+=GAP)if(u+8.2>from)s+=`M${HEAD.map(([x,v])=>at(x,Math.max(from,Math.min(to,u+v)))).join('L')}z`;return s}
    for(const k of ['#tka','#tks'])$(k,root).setAttribute('y2',e)
    setD('rd',`M${-TW} 0H${TW}L${TW-1.6} ${e}H${1.6-TW}z`);setD('rl',heads(0,L,(x,u)=>`${x} ${(d*u).toFixed(1)}`));setD('td',TREAD(90,fr?140:-40))
    setD('tl',heads(-top,m-top,(x,u)=>{const q=(u+top)/top*180;return ON(x,fr?90+q:90-q)}))}
  E.nEx.onclick=()=>{demo=!demo;E.nEx.ariaPressed=String(demo);if(last)draw({...last,playing:false})}
  const ro=new ResizeObserver(()=>{n='';if(last&&!root.hidden)draw({...last,playing:false})});ro.observe(root)
  return {draw,again(){n=''},close(){ro.disconnect()}}
}
