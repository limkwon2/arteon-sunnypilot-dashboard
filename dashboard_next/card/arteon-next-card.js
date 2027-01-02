// 아테온 새 디자인 카드. 기존 아테온 카드와 따로 등록한다.
const VERSION='20270102-10',SESSION_MS=3*3600e3
class ArteonNextCard extends HTMLElement{
  setConfig(c){this._config=c||{}}
  set hass(h){this._hass=h;if(!this._built)this._build()}
  // 동시에 여러 번 부르면 하나로 합친다.
  _session(){return this._asking||=this._hass.callApi('POST','sunnypilot_arteon/session').catch(e=>console.warn('arteon-next session',e)).finally(()=>{this._asking=null;this._at=Date.now()})}
  _build(){
    this._built=true;this.style.display='block';this._wait=this._loading();this.replaceChildren(this._wait)
    // HA가 처음 뜰 때는 로그인 확인이 늦다. 기다리지 않고 화면부터 연다. 아직 확인 전이면 화면이 다시 요청한다.
    this._session()
    const f=this._frame=document.createElement('iframe');f.title='Arteon';f.allow='fullscreen; autoplay'
    f.style.cssText='width:100%;height:calc(100dvh - 56px);border:0;display:block;background:transparent'
    f.src=`/local/arteon_next/${VERSION}/index.html`
    // 화면이 뜰 때까지 비어 보이지 않게 한다.
    const w=this._wait||this._loading();f.addEventListener('load',()=>{w.style.opacity=0;setTimeout(()=>w.remove(),300)},{once:true})
    this.style.position='relative';this.replaceChildren(f,w);this._fit();setTimeout(()=>this._fit(),300);setTimeout(()=>this._fit(),1000)
  }
  _loading(){const w=document.createElement('div');w.setAttribute('role','status');w.ariaLabel='불러오는 중';w.style.cssText='position:absolute;inset:0;min-height:60vh;display:grid;place-items:center;pointer-events:none;transition:opacity .25s'
    w.innerHTML='<svg width="38" height="38" viewBox="0 0 38 38" fill="none" stroke="var(--primary-color,#3d7bfd)" stroke-width="4" stroke-linecap="round"><circle cx="19" cy="19" r="16" opacity=".2"/><path d="M19 3a16 16 0 0 1 16 16"><animateTransform attributeName="transform" type="rotate" from="0 19 19" to="360 19 19" dur=".9s" repeatCount="indefinite"/></path></svg>';return w}
  _fit(){const f=this._frame;if(!f||!this.isConnected)return;const t=Math.max(0,Math.round(this.getBoundingClientRect().top)),h=Math.floor(visualViewport?.height||innerHeight);f.style.height=Math.max(400,h-t)+'px'}
  connectedCallback(){
    if(this._off)return
    const fit=()=>this._fit(),msg=async e=>{
      if(!this._frame||e.source!==this._frame.contentWindow||e.origin!==location.origin)return
      if(e.data?.type==='arteon-terminal'){
        // 터미널 창은 기존 카드의 것을 그대로 쓴다.
        await Promise.race([customElements.whenDefined('sunnypilot-arteon-card'),new Promise(r=>setTimeout(r,4000))])
        const C=customElements.get('sunnypilot-arteon-card');if(C?.prototype._openTerminal)C.prototype._openTerminal.call(this);else e.source.postMessage({type:'arteon-terminal-none'},e.origin)
      }else if(e.data?.type==='arteon-session'){await this._session();this._at=Date.now();e.source.postMessage({type:'arteon-session'},e.origin)}}
    const wake=()=>{if(!document.hidden&&this._at&&Date.now()-this._at>SESSION_MS){this._at=Date.now();this._session()}}
    addEventListener('resize',fit);visualViewport?.addEventListener('resize',fit);addEventListener('message',msg);document.addEventListener('visibilitychange',wake);const t=setInterval(wake,6e5)
    this._off=()=>{removeEventListener('resize',fit);visualViewport?.removeEventListener('resize',fit);removeEventListener('message',msg);document.removeEventListener('visibilitychange',wake);clearInterval(t)}
    requestAnimationFrame(fit)
  }
  disconnectedCallback(){this._off?.();this._off=null}
  getCardSize(){return 12}
}
// 다른 카드가 브라우저의 카드 등록부를 새것으로 바꾸면 먼저 한 등록이 사라진다. 처음 1분 동안 사라졌는지 보고 다시 등록한다.
const register=()=>{if(!customElements.get('arteon-next-card'))try{customElements.define('arteon-next-card',ArteonNextCard)}catch(e){console.warn('arteon-next',e)}}
register()
const again=setInterval(register,100);setTimeout(()=>clearInterval(again),6e4)
