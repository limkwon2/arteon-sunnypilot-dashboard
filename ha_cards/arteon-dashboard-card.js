class ArteonDashboardCard extends HTMLElement {
  setConfig(config) {
    this._config = config;
  }
  set hass(hass) {
    this._hass = hass;
    if (this._mounted) return;
    this._mounted = true;
    this.style.display = 'block';
    const mount = () => {
      this.innerHTML = '<iframe src="/local/arteon_card/preview/index.html?ha=1&empty=1&date=2026-12-20&t=' + Date.now() + '" style="width:100%;height:calc(100dvh - 58px);min-height:400px;border:0;display:block;border-radius:16px;background:transparent;" allow="fullscreen"></iframe>';
      const ifr=this.querySelector('iframe');const fit=()=>{if(!ifr||!this.isConnected)return;const top=Math.max(0,Math.round(this.getBoundingClientRect().top));const vh=Math.floor(window.visualViewport?.height||window.innerHeight);const h=Math.max(400,vh-top);ifr.style.height=h+'px';};requestAnimationFrame(fit);setTimeout(fit,250);setTimeout(fit,800);window.addEventListener('resize',fit,{passive:true});if(window.visualViewport)window.visualViewport.addEventListener('resize',fit,{passive:true});
    };
    Promise.resolve(hass?.callApi?.('POST', 'sunnypilot_arteon/session')).catch(() => {}).finally(mount);
  }
  getCardSize() { return 12; }
  getGridOptions() { return { columns: 36, rows: 'auto', min_columns: 6 }; }
}
if (!customElements.get('arteon-dashboard-card')) {
  customElements.define('arteon-dashboard-card', ArteonDashboardCard);
}
window.customCards = window.customCards || [];
if (!window.customCards.some(c => c.type === 'arteon-dashboard-card')) {
  window.customCards.push({
    type: 'arteon-dashboard-card',
    name: 'Volkswagen Arteon (Dev)',
    description: 'Arteon R-Line Liquid Glass Dashboard (2026.12.19 Offline Dev)',
  });
}
