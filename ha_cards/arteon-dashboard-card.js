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
      this.innerHTML = '<iframe src="/local/arteon_card/preview/index.html?ha=1&empty=1&date=2026-12-20&t=' + Date.now() + '" style="width:100%;height:calc(100dvh - 58px - env(safe-area-inset-bottom, 0px));min-height:520px;border:0;display:block;border-radius:16px;background:transparent;" allow="fullscreen"></iframe>';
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
