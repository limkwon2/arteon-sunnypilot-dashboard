// 리플레이: 영상·HUD·지도·계기를 한 시간축으로 재생
import {$,$$,icon,api,S,km,num,unit,hm,dur,clock,dayLabel,makeMap,pts,css,dot,gauge,sheet,seg,bindSeg,wait,empty,esc} from './core.js'
import {mountHUD} from './lib/hud.js'
import {COLS,nerdMarkup,nerdPanel} from './nerd.js'
import {timeCursor,segmentCache} from './lib/replay-cache.js'
import {replaySpeedTrack} from './lib/replay-trace.js'
import {buildReplayCamLookup} from './lib/replay-speedcam.js'
const ALERT={laneChange:'차선 변경',preLaneChangeLeft:'왼쪽 차선 변경 대기',preLaneChangeRight:'오른쪽 차선 변경 대기',laneTurnLeft:'좌회전',laneTurnRight:'우회전',laneChangeBlocked:'사각지대 차량',userBookmark:'북마크',steerSaturated:'조향 한계',fcw:'전방 충돌 경고',stockAeb:'긴급 제동',driverDistracted:'전방 주시',promptDriverDistracted:'전방 주시',preDriverDistracted:'전방 주시',resumeBlocked:'보조 켜기 거부'}
const WARN=new Set(['laneChangeBlocked','steerSaturated','fcw','stockAeb','driverDistracted','promptDriverDistracted','preDriverDistracted'])
const TEMP=(v,a,b)=>v==null?0:Math.min(100,Math.max(0,(v-a)/(b-a)*100))
export function pickTrip(pick,now){
  const days=[...new Set(S.trips.map(t=>t.day))]
  const s=sheet('주행 선택',`<div class="pickList">${days.map(d=>`<h3>${dayLabel(d)}</h3>${S.trips.filter(t=>t.day===d).map(t=>`<button data-id="${t.id}" class="${t.id===now?'on':''}"><b>${hm(t.started_at)} – ${hm(t.ended_at)}</b><span>${km(t.distance_m)} km</span><small>${dur(t.duration_s)}</small>${t.video?icon('clapperboard'):'<i></i>'}</button>`).join('')}`).join('')}</div>`)
  $('.on',s.body)?.scrollIntoView({block:'center'});s.body.onclick=e=>{const b=e.target.closest('[data-id]');if(b){s.close();pick(b.dataset.id)}}
}
export default async function replay(ctx){
  const {el,alive}=ctx;let stop=null
  ctx.on(()=>stop?.())
  const open=async id=>{stop?.();stop=null;S.replay=id;if(S.dev)sessionStorage.setItem('arteon-replay',id);el.innerHTML=wait(3);const v=id===S.scn?.id&&S.scn,t=v||S.trips.find(x=>x.id===id),full=v||(await api.day(t.day)).find(x=>x.id===id),ix=v?{parts:[0]}:full&&await api.parts(full).catch(()=>null);if(!alive()||S.replay!==id)return;stop=player(el,full,ix,open,ctx.go)}
  if(S.dev)S.replay??=sessionStorage.getItem('arteon-replay')
  const id=S.replay&&(S.replay===S.scn?.id||S.trips.some(t=>t.id===S.replay))?S.replay:(S.trips.find(t=>t.video)||S.trips[0])?.id
  if(!id){el.innerHTML=empty('clapperboard','주행 기록이 없어요');return}
  await open(id)
}
function player(el,t,index,open,go){
  const id=t.id.slice(0,8),n=Math.max(1,Math.ceil(t.duration_s/60)),have=new Set(index?.parts||[]),parts=Array.from({length:n},(_,i)=>({i,sec:i*60}))
  const duration=t.duration_s,raw=Date.parse(t.started_at),track=replaySpeedTrack(t.route||[],raw),path=pts(t),day=t.title?t.day:S.trips.find(x=>x.id===t.id)?.day
  const dev=S.dev;let hrows=[],nerd=dev&&localStorage.getItem('arteon-nerd')==='1',angle=null,cols=null,prev=[]
  let shift=0,mae=3,sec=0,playing=false,rate=1,part=null,pending=null,alive=true,last=0,ui=0,raf=0,pt=[],ptFile='',speed=null,opA=null,cam=null,events=[],spans=[],scanning=false,standby=null,standbyFile=''
  const plotSvg=`<svg viewBox="0 0 1000 100" preserveAspectRatio="none"><defs><clipPath id="played"><rect id="playedR" x="0" y="0" width="0" height="100"/></clipPath><clipPath id="opC"></clipPath></defs><g id="plots"></g></svg>`
  // 속도 그래프(DEV): 플레이어와 떨어져 지도 아래에 둔다. 눌러서 그 시각으로 갈 수 있다.
  const spd=`<div class="card spd"><header><h3>주행 속도</h3><p>최고 <b>${num(Math.round(track.peak||0))}</b> km/h</p></header><div class="track" id="spdT">${plotSvg}<i id="head2"></i></div><footer><span>${hm(t.started_at)}</span><span>${hm(t.ended_at)}</span></footer></div>`
  el.innerHTML=`<div class="bar2${dev?' rb':''}">${dev?`<button class="round" id="toTrips" aria-label="여정으로">${icon('arrow-left')}</button>`:''}<button class="pickBtn" id="pick"><b>${t.title?t.title:dev?dayLabel(day).replace(/ \(.*$/,"<i>$&</i>"):dayLabel(day)}</b><span>${hm(t.started_at)} – ${hm(t.ended_at)} · ${km(t.distance_m)} km</span>${icon('chevron-down')}</button><div class="acts">${dev?`<button class="sw2" id="nerdBtn" role="switch">너드 모드<i></i></button>`:''}<button class="btn" id="hudBtn">HUD</button><button class="btn" id="evBtn">${icon('list')}<span>이벤트</span></button></div></div>
  <div class="rp${dev?' dv':''}${nerd?' on':''}"><div class="rpL"><div class="replayGrid"><div class="screen" id="screen"><video id="film" playsinline muted></video><canvas id="hud" width="1052" height="660"></canvas><div class="noVideo" id="noVideo" hidden>${icon('eye-off')}<b>영상 없음</b></div><i class="buf" id="buf" hidden></i><button class="bigPlay" id="bigPlay" aria-label="재생">${icon('play')}</button><button class="round solid full" id="full" aria-label="전체 화면">${icon('maximize')}</button></div>${dev?'<div class="mapCol">':''}<div class="mapCard"><div id="rmap"></div></div>${dev?spd+'</div>':''}</div>
  <div class="card deck"><div class="track" id="track" role="slider" tabindex="0" aria-label="재생 위치" aria-valuemin="0" aria-valuemax="${Math.round(duration)}">${dev?'<em><i id="fillT"></i></em>':plotSvg}<div id="marks"></div><i id="head"></i></div>
    <div class="ctrl"><div class="time"><b id="now">00:00</b><small>/ ${clock(duration)}</small><small id="wall"></small></div><div class="keys"><button class="round" id="back" aria-label="10초 뒤로">${icon(dev?'back-10':'skip-back')}</button><button class="round main" id="play" aria-label="재생">${icon('play')}</button><button class="round" id="fwd" aria-label="10초 앞으로">${icon(dev?'forward-10':'skip-forward')}</button></div>${seg('rate',[1,2,4,8].map(r=>[String(r),r+'×']),'1')}${dev?`<span class="tools"><button class="round" id="nerdB" aria-label="너드 모드">DEV</button><button class="round" id="rateB" aria-label="재생 배속">1×</button></span>`:''}</div></div>
  </div><div class="rpR"><div class="dials"><div class="card two"><div class="g" id="gSpeed"></div><div class="g" id="gRpm"></div></div>
    <div class="card pedals"><div class="gear"><small>기어</small><b id="gear">—</b></div>${[['gas','가속'],['brk','브레이크'],['op','보조 가감속']].map(([k,l])=>`<div class="ped ${k}"><span><i id="${k}"></i></span><small>${l}</small></div>`).join('')}</div>
    <div class="card gball"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="52"/><circle cx="60" cy="60" r="26"/><path d="M60 8v104M8 60h104"/><circle class="ball" id="ball" cx="60" cy="60" r="7"/></svg><dl><div><dt>좌우</dt><dd id="latg">—</dd></div><div><dt>앞뒤</dt><dd id="long">—</dd></div></dl></div>
    <div class="card temps">${[['cool','냉각수'],['oil','엔진오일'],['dsg','미션오일']].map(([k,l])=>`<div><span>${l}</span><b id="${k}">—</b><div class="bar"><i id="${k}B"></i></div></div>`).join('')}</div></div>
  <div class="card cells">${[['eco','순간연비','km/L'],['boost','부스트','bar'],['torque','엔진 토크','Nm'],['load','엔진 부하','%'],['intake','흡기 온도','°C']].map(([k,l,u])=>`<div><label>${l}</label><strong><span id="${k}">—</span><small>${u}</small></strong></div>`).join('')}</div>
  ${dev?nerdMarkup():''}</div></div>
  <p class="credit">This project uses software from Haibin Wen and SUNNYPILOT LLC and is licensed under a custom license requiring permission for use.</p>`
  const q=s=>$(s,el),cache=segmentCache(),json=u=>cache.get(u),hudUrl=f=>api.media(f+'.hud.json')
  let v=q('#film'),hud=null
  const map=makeMap(q('#rmap'),{fit:m=>path.length&&m.fitBounds(path,{padding:[28,28],maxZoom:16.5,animate:false})});map.setView(path[0]||[36.4,127.8],14)
  if(path.length){map.fitBounds(path,{padding:[28,28],maxZoom:16.5,animate:false})}
  const base=L.polyline(path,{weight:5,color:css('--accent'),opacity:.9}).addTo(map);if(path.length){dot(path[0],css('--good')).addTo(map);dot(path.at(-1),css('--amber')).addTo(map)}
  const me=L.marker(path[0]||[0,0],{icon:L.divIcon({className:'me',iconSize:[24,24],html:'<i></i>'}),interactive:false}).addTo(map)
  base.on('click',e=>{let b=0,bd=1e9;path.forEach((p,i)=>{const d=(p[0]-e.latlng.lat)**2+(p[1]-e.latlng.lng)**2;if(d<bd){bd=d;b=i}});seek((Date.parse(t.route[b].timestamp)-raw)/1000-shift)})
  const rt=(t.route||[]).map(p=>(Date.parse(p.timestamp)-raw)/1000),rc=timeCursor(rt.length?rt:[0])
  const pos=s=>{if(!path.length)return null;const g=s+shift,i=rc(g),a=t.route[i],b=t.route[Math.min(i+1,t.route.length-1)],f=Math.min(1,Math.max(0,(g-rt[i])/((rt[Math.min(i+1,rt.length-1)]-rt[i])||1)));return [a.latitude+(b.latitude-a.latitude)*f,a.longitude+(b.longitude-a.longitude)*f]}

  /* 속도 곡선 */
  const peak=Math.max(30,track.peak||0),X=s=>(s/duration*1000).toFixed(1),Y=k=>(96-k/peak*86).toFixed(1)
  const plot=()=>{let d='',fill='';for(const r of track.runs){const p=r.map(([s,k])=>[s-shift,k]).filter(([s])=>s>=0&&s<=duration);if(p.length<2)continue;const step=Math.max(1,Math.floor(p.length/900)),o=p.filter((_,i)=>i%step===0||i===p.length-1),line=o.map(([s,k],i)=>(i?'L':'M')+X(s)+' '+Y(k)).join('');d+=line;fill+=line+`L${X(o.at(-1)[0])} 100L${X(o[0][0])} 100Z`}
    q('#plots').innerHTML=`<path class="f" d="${fill}"/><path class="l" d="${d}"/><g clip-path="url(#played)"><path class="f p" d="${fill}"/><path class="l p" d="${d}"/></g>${dev?`<g clip-path="url(#opC)" class="op"><path class="f" d="${fill}"/><path class="l" d="${d}"/><g clip-path="url(#played)"><path class="f p" d="${fill}"/><path class="l p" d="${d}"/></g></g>`:''}`}
  const marks=()=>{if(dev){q('#opC').innerHTML=spans.map(([a,b])=>`<rect x="${X(a)}" y="0" width="${Math.max(1.5,(b-a)/duration*1000)}" height="100"/>`).join('')}
    q('#marks').innerHTML=(dev?[]:spans).map(([a,b])=>`<u style="left:${a/duration*100}%;width:${Math.max(.15,(b-a)/duration*100)}%"></u>`).join('')+events.filter(e=>e.k==='mark'||e.k==='warn').map(e=>`<s class="${e.k}" style="left:${e.s/duration*100}%"></s>`).join('')}
  plot()
  const cams=()=>api.speedcam().catch(()=>({})).then(c=>buildReplayCamLookup(t.route,raw+shift*1000,c)).then(f=>{cam=f}).catch(()=>{})
  cams()
  // 영상 속 속도와 GPS 속도를 겹쳐 보고 두 시계의 차이를 맞춘다.
  const align=rows=>{hrows=rows;if(!part||track.count<5)return;const o=[];for(let s=2;s<=58;s+=2){const k=rows[Math.min(rows.length-1,s*20)]?.[1];if(Number.isFinite(k))o.push([part.sec+s,k])}
    if(o.length<15||Math.max(...o.map(x=>x[1]))-Math.min(...o.map(x=>x[1]))<8)return
    let best=null;for(let d=-300;d<=300;d++){let e=0,c=0;for(const [s,k] of o){const g=track.at(s+d);if(g!=null){e+=Math.abs(k-g);c++}}if(c>=15&&e/c<mae){mae=e/c;best=d}}
    if(best!=null&&Math.abs(best-shift)>1){shift=best;plot();cams();sync()}}

  /* 영상 */
  const drop=x=>{if(!x)return;x.onloadedmetadata=x.oncanplay=x.onended=x.onerror=x.onclick=null;x.pause();x.removeAttribute('src');x.load()}
  const ready=()=>{if(pending!=null&&v.readyState>=1){const o=Math.min(pending,Math.max(0,v.duration-.05));pending=null;if(Math.abs(v.currentTime-o)>.02)v.currentTime=o}v.playbackRate=rate;if(playing&&v.paused&&!v.ended)v.play().catch(()=>{})}
  const np=dev&&nerdPanel(q('#nerd'),t,raw)
  const attach=()=>mountHUD(v,q('#hud'),q('#hudBtn'),(s,a,row)=>{const d=s!==speed;speed=s;opA=a;angle=row?.[2]??null;if(d&&!playing&&part)dials(Math.max(0,sec-part.sec))},json,hudUrl,s=>cam&&part?cam(part.sec+s):null,align)
  const table=async f=>{const [d,x]=await Promise.all([json(api.media(f+'.pt.json')),dev?json(api.media(f+'.ext.json')).catch(()=>null):null]),a=d.cols||COLS;return {cols:[...a,...(x?.cols||[])],rows:fill((d.rows||[]).map((r,i)=>[...r.slice(0,a.length),...Array(Math.max(0,a.length-r.length)).fill(null),...(x?.rows[i]||[])]))}}
  const before=p=>{prev=[];if(dev&&have.has(p.i-1))table(`${id}_${p.i-1}`).then(d=>{if(part===p){prev=d.rows;np.again();if(!playing)sync()}}).catch(()=>{})}
  const next=p=>{const f=`${id}_${p.i+1}`;if(!have.has(p.i+1)||standbyFile===f)return;drop(standby);standby=document.createElement('video');standbyFile=f;standby.preload='auto';standby.muted=standby.playsInline=true;standby.src=api.media(f+'.mp4');json(hudUrl(f)).catch(()=>{})}
  function load(p,off){
    hud?.close();const old=v,f=`${id}_${p.i}`,ok=have.has(p.i);v=standbyFile===f?standby:document.createElement('video');if(v===standby){standby=null;standbyFile=''}
    v.id='film';v.muted=v.playsInline=true;v.preload='auto';old.replaceWith(v);drop(old);part=p;speed=opA=angle=null;before(p);pending=ok?off:null;pt=[];ptFile=f
    v.onloadedmetadata=v.oncanplay=ready;v.onended=()=>{const x=parts[p.i+1];if(playing&&x)seek(x.sec);else if(playing){seek(duration);play(false)}};v.onerror=()=>{if(v.getAttribute('src'))q('#noVideo').hidden=false}
    q('#noVideo').hidden=ok;hud=attach()
    if(ok){if(!v.getAttribute('src')){v.src=api.media(f+'.mp4');v.load()}hud.load(f);table(f).then(d=>{if(alive&&ptFile===f){pt=d.rows;cols=d.cols;sync()}}).catch(()=>{});ready()}}
  function sync(force){
    const p=parts[Math.min(parts.length-1,Math.floor(sec/60))],off=Math.max(0,sec-p.sec);if(p!==part)load(p,off);else if(force&&have.has(p.i)){pending=off;ready()}
    if(playing&&(off>24||rate>=8))next(p)
    const pc=sec/duration*100;q('#head').style.left=pc+'%';if(dev){q('#head2').style.left=pc+'%';q('#fillT').style.width=pc+'%'}q('#playedR').setAttribute('width',pc*10);q('#now').textContent=clock(sec);q('#wall').textContent=new Date(raw+(sec+shift)*1000+324e5).toISOString().slice(11,19);q('#track').ariaValueNow=Math.round(sec);q('#track').ariaValueText=clock(sec)
    const P=pos(sec);if(P){me.setLatLng(P);if(playing&&!map.getBounds().pad(-.08).contains(P))map.panTo(P,{animate:true})}
    dials(off)}
  // 1분 조각의 첫 순간에는 온도를 아직 받지 못해 0으로 남아 있다. 바로 뒤에 처음 받은 온도를 쓰고, 나머지는 비운다.
  const fill=rows=>{const live=rows.findIndex(x=>x[7]||x[8]||x[9]);for(const c of [7,8,9,14]){const i=rows.findIndex(x=>x[c]);if(i>0&&i<=50)for(const x of rows.slice(0,i))if(x[1])x[c]=rows[i][c]}
    if(live>0&&live<=50)for(const x of rows.slice(0,live))if(x[1])for(const c of [6,10,11,12])if(!x[c])x[c]=null;return rows}
  function dials(off){
    if(t.title&&hrows.length){const h=hrows[Math.min(hrows.length-1,Math.round(off*20))];speed=h[1];angle=h[2]}
    const r=[...(pt[Math.min(pt.length-1,Math.max(0,Math.round(off*5)))]||[])],k=Number.isFinite(speed)?speed:track.at(sec+shift),T=(i,x)=>{const e=q(i);if(e.textContent!==x)e.textContent=x}
    if(r.length&&!r[1]){r[3]=r[6]=r[13]=null;if(!r[7]&&!r[8]&&!r[9])r[7]=r[8]=r[9]=r[12]=r[14]=null}
    q('#gSpeed').innerHTML=gauge(k,200,num(k),'km/h');q('#gRpm').innerHTML=gauge(r[1],5000,num(r[1]),'rpm',r[1]>3500?'var(--red)':'var(--good)')
    T('#gear',r[2]??'—');const gas=r[4]==null?0:Math.min(100,Math.max(0,r[4])),b=r[5]>.3?Math.min(100,r[5]/60*100):0
    q('#gas').style.height=gas+'%';q('#brk').style.height=b+'%';const a=opA||0;q('#op').style.cssText=a>=0?`height:${Math.min(50,a/3*50)}%;bottom:50%`:`height:${Math.min(50,-a/3*50)}%;bottom:auto;top:50%;background:var(--amber)`
    const la=r[10],lo=r[11],c=x=>Math.max(-46,Math.min(46,(x||0)/.5*46));q('#ball').setAttribute('cx',60+c(la));q('#ball').setAttribute('cy',60+c(lo));T('#latg',la==null?'—':num(Math.abs(la),2)+' g');T('#long',lo==null?'—':num(Math.abs(lo),2)+' g')
    for(const [e,i] of [['cool',7],['oil',8],['dsg',9]]){T('#'+e,r[i]==null?'—':num(r[i])+' °C');q('#'+e+'B').style.width=TEMP(r[i],0,130)+'%'}
    T('#eco',r[6]==null||k==null?'—':k<5?'0.0':r[6]>.05?num(Math.min(99.9,k/r[6]),1):'99.9');T('#boost',num(r[3],2));T('#torque',num(r[13]));T('#load',num(r[12]));T('#intake',num(r[14]))
    if(nerd)np.draw({row:r,rows:pt,prev,off,sec,shift,speed:k,angle,cols,frac:sec/duration,playing,hud:hrows})}
  let unfit=null
  if(dev){const b=q('#nerdBtn'),c=q('#nerdB'),lay=()=>{b.ariaChecked=c.ariaPressed=String(nerd);q('#nerd').hidden=!nerd;q('.rp').classList.toggle('on',nerd);np.again();fit()},fit=()=>{const r=q('.rp'),l=q('.rpL');
    // 너드 모드는 값이 많아 화면 크기에 맞춰 전체를 줄이거나 키운다.
    r.style.setProperty('--z',innerWidth<1100?1:Math.min(1.6,Math.max(.82,Math.min(innerWidth/2560,innerHeight/1270))).toFixed(3))
    // 왼쪽 칸이 화면보다 길면 고정하지 않는다. 고정하면 아래쪽을 볼 수 없다.
    l.style.position='';if(nerd&&getComputedStyle(l).position==='sticky'&&l.offsetHeight>innerHeight-parseFloat(getComputedStyle(l).top))l.style.position='static'};lay();addEventListener('resize',fit);unfit=()=>removeEventListener('resize',fit);b.onclick=c.onclick=()=>{nerd=!nerd;localStorage.setItem('arteon-nerd',nerd?'1':'0');lay();sync()}}
  function seek(s){sec=Math.min(duration,Math.max(0,s));last=performance.now();sync(true)}
  function play(on){if(on&&sec>=duration-.1)sec=0;playing=on;last=performance.now();const i=icon(on?'pause':'play');q('#play').innerHTML=i;q('#play').ariaLabel=on?'일시 정지':'재생';q('#bigPlay').hidden=on;if(!on)v.pause();else{sync(true)}}
  const tick=now=>{if(!alive)return;if(playing&&now-ui>=50){const d=Math.min(.3,(now-last)/1000);last=ui=now;if(!have.has(part?.i)||v.error)sec=Math.min(duration,sec+d*rate);else if(pending==null&&!v.seeking)sec=Math.min(duration,part.sec+Math.min(59.99,v.currentTime));sync();if(sec>=duration)play(false)}raf=requestAnimationFrame(tick)}

  /* 이벤트 */
  async function scan(){if(scanning)return;scanning=true;let on=null,off=null
    // 조각이 바뀌는 순간 상태가 잠깐 비므로, 2초 넘게 꺼져 있을 때만 해제로 본다.
    const end=()=>{if(on!=null&&off!=null){spans.push([on,off]);events.push({s:off,k:'op',t:'주행 보조 꺼짐'});on=off=null}}
    for(const p of parts){if(!alive)return;if(!have.has(p.i)){if(on!=null){off??=p.sec;end()}continue}
      let rows;try{const r=await fetch(hudUrl(`${id}_${p.i}`),{credentials:'same-origin'}),d=await r.json();rows=Array.isArray(d)?d:d.frames}catch{continue}
      if(!alive)return
      for(const r of rows||[]){const m=r[17];if(!m)continue;const s=p.sec+r[0];if(s>duration)break
        if(m.enabled&&on==null){on=s;events.push({s,k:'op',t:'주행 보조 켜짐'})}else if(m.enabled)off=null;else if(on!=null){off??=s;if(s-off>2)end()}
        const a=String(m.alertType||'').split('/')[0];if(ALERT[a]){const l=events.findLast(e=>e.a===a);if(!l||s-l.e>4)events.push({s,e:s,a,k:a==='userBookmark'?'mark':WARN.has(a)?'warn':'drive',t:ALERT[a]});else l.e=s}}
      marks();await new Promise(r=>setTimeout(r,60))}
    if(!alive)return
    if(off!=null)end();if(on!=null)spans.push([on,duration]);events.sort((a,b)=>a.s-b.s);marks();q('#evBtn span').textContent=`이벤트 ${events.length}`;scanning='done'}
  if(have.size&&parts.length<=30)setTimeout(()=>alive&&scan(),1200)
  q('#evBtn').onclick=()=>{
    const N={all:'전체',op:'주행 보조',drive:'차선·회전',warn:'알림',mark:'북마크'};if(!scanning&&have.size)scan()
    const s=sheet('이벤트','<div class="filters"></div><div class="evList"></div>',{side:true,onClose:()=>clearInterval(tm)});let f='all',seen=-1
    const draw=()=>{const a=[...events].sort((x,y)=>x.s-y.s);$('.filters',s.body).innerHTML=Object.entries(N).map(([k,l])=>{const c=k==='all'?a.length:a.filter(e=>e.k===k).length;return `<button data-f="${k}" class="${k===f?'on':''}" ${c||k==='all'?'':'disabled'}>${l} ${c}</button>`}).join('')
      const z=a.filter(e=>f==='all'||e.k===f);$('.evList',s.body).innerHTML=z.map(e=>`<button data-s="${e.s}"><i class="${e.k}"></i><time>${clock(e.s)}</time><span>${esc(e.t)}</span></button>`).join('')+(scanning&&scanning!=='done'?wait(2):z.length?'':empty('list','이벤트가 없어요'));seen=events.length+String(scanning)}
    draw();const tm=setInterval(()=>{if(seen!==events.length+String(scanning))draw()},500)
    s.body.onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.f){f=b.dataset.f;draw()}else{s.close();seek(+b.dataset.s-2);play(true)}}}

  /* 조작 */
  q('#pick').onclick=()=>pickTrip(open,t.id);q('#play').onclick=q('#bigPlay').onclick=()=>play(!playing);q('#back').onclick=()=>seek(sec-10);q('#fwd').onclick=()=>seek(sec+10)
  q('#screen').onclick=e=>{if(!e.target.closest('button'))play(!playing)}
  bindSeg(el,'rate',k=>{rate=+k;v.playbackRate=rate;if(dev)q('#rateB').textContent=k+'×'})
  if(dev){q('#toTrips').onclick=()=>{if(day)S.day=day;go('trips')};q('#rateB').onclick=()=>{const R=[1,2,4,8],n=R[(R.indexOf(rate)+1)%4];q(`.seg[data-seg=rate] [data-k="${n}"]`)?.click()}}
  q('#full').onclick=()=>document.fullscreenElement?document.exitFullscreen():q('#screen').requestFullscreen?.()
  for(const tr of [q('#track'),dev&&q('#spdT')].filter(Boolean)){const at=e=>{const r=tr.getBoundingClientRect();seek((e.clientX-r.left)/r.width*duration)};tr.onpointerdown=e=>{tr.setPointerCapture(e.pointerId);at(e);tr.onpointermove=at};tr.onpointerup=tr.onpointercancel=()=>{tr.onpointermove=null}}
  const keys=e=>{if($('dialog[open]')||e.target.closest?.('input,select')||e.code==='Space'&&e.target.closest?.('button,a'))return;if(e.code==='Space'){e.preventDefault();play(!playing)}else if(e.code==='ArrowLeft'||e.code==='ArrowRight'){e.preventDefault();seek(sec+(e.code==='ArrowLeft'?-10:10))}}
  const hide=()=>{if(document.hidden&&playing)play(false)};addEventListener('keydown',keys);document.addEventListener('visibilitychange',hide)
  const themed=()=>base.setStyle({color:css('--accent')});addEventListener('themechange',themed)
  // 영상 조각을 기다리는 동안 표시한다. 잠깐 걸리는 것은 보이지 않게 한다.
  let late=0;const buf=setInterval(()=>{const w=have.has(part?.i)&&!v.error&&(v.seeking||v.readyState<(playing?3:2));late=w?late+1:0;q('#buf').hidden=late<2},150)
  sync(true);raf=requestAnimationFrame(tick)
  return()=>{alive=false;clearInterval(buf);cancelAnimationFrame(raf);hud?.close();np&&np.close();unfit?.();drop(v);drop(standby);map.remove();removeEventListener('keydown',keys);removeEventListener('themechange',themed);document.removeEventListener('visibilitychange',hide)}
}
