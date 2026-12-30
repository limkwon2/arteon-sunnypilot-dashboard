class SunnyPilotArteonCard extends HTMLElement {
  setConfig(config) {
    this._config = config || {};
  }

  set hass(hass) {
    this._hass = hass;
    if (this._mounted) return;
    this._mounted = true;
    this.style.display = 'block';
    const mount = () => {
      this.innerHTML = '<iframe src="/local/sunnypilot_arteon/preview/index.html?mode=live&t=' + Date.now() + '" style="width:100%;height:calc(100dvh - 58px);min-height:400px;border:0;display:block;border-radius:16px;background:transparent;" allow="fullscreen"></iframe>';
      const ifr=this.querySelector('iframe');const fit=()=>{if(!ifr||!this.isConnected)return;const top=Math.max(0,Math.round(this.getBoundingClientRect().top));const vh=Math.floor(window.visualViewport?.height||window.innerHeight);const h=Math.max(400,vh-top);ifr.style.height=h+'px';};requestAnimationFrame(fit);setTimeout(fit,250);setTimeout(fit,800);window.addEventListener('resize',fit,{passive:true});if(window.visualViewport)window.visualViewport.addEventListener('resize',fit,{passive:true});
    };
    Promise.resolve(hass?.callApi?.('POST', 'sunnypilot_arteon/session')).catch(() => {}).finally(mount);
    if (!window._spTermListenerAttached) {
      window._spTermListenerAttached = true;
      window.addEventListener('message', (ev) => {
        if (ev?.data?.type === 'sp-open-terminal') {
          this._openTerminal();
        }
      });
    }
  }

  async _openTerminal() {
    const realHass = this._hass;
    if (!realHass?.connection) {
      alert('Home Assistant WebSocket 연결을 찾을 수 없습니다.');
      return;
    }
    document.getElementById('spTermModal')?.remove();
    const modal = document.createElement('div');
    modal.id = 'spTermModal';
    modal.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.72);display:flex;align-items:center;justify-content:center;padding:16px;';
    modal.innerHTML = `
      <div style="width:min(860px,100%);background:#0b1220;color:#e2e8f0;border:1px solid #334155;border-radius:14px;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,0.55);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:#111827;border-bottom:1px solid #1e293b;">
          <div style="display:flex;align-items:center;gap:10px;font-size:13px;font-weight:700;">
            <span>콤마4 원격 터미널 (Reverse WSS)</span>
            <span id="spTermState" style="font-size:11px;padding:2px 8px;border-radius:999px;background:#1e293b;color:#94a3b8;">2차 PIN 인증 대기</span>
          </div>
          <div style="display:flex;gap:6px;">
            <button id="spTermCtrlC" type="button" style="background:#334155;color:#f8fafc;border:0;border-radius:6px;padding:4px 10px;font-size:12px;cursor:pointer;">Ctrl+C</button>
            <button id="spTermClose" type="button" style="background:#dc2626;color:#fff;border:0;border-radius:6px;padding:4px 10px;font-size:12px;cursor:pointer;">닫기</button>
          </div>
        </div>
        <div id="spTermAuthBar" style="display:flex;gap:8px;align-items:center;padding:10px 14px;background:#0f172a;border-bottom:1px solid #1e293b;">
          <span style="font-size:12px;color:#94a3b8;white-space:nowrap;">2차 PIN:</span>
          <input id="spTermPin" type="password" inputmode="numeric" autocomplete="off" placeholder="PIN 입력" style="flex:1;background:#090d16;color:#f8fafc;border:1px solid #334155;border-radius:8px;padding:7px 10px;font-size:12.5px;font-family:inherit;outline:none;" />
          <button id="spTermUnlock" type="button" style="background:#059669;color:#fff;border:0;border-radius:8px;padding:7px 14px;font-size:12.5px;font-weight:700;cursor:pointer;">인증 후 연결</button>
        </div>
        <pre id="spTermOut" style="margin:0;padding:12px 14px;height:360px;overflow:auto;font-size:12px;line-height:1.45;white-space:pre-wrap;word-break:break-all;background:#090d16;color:#e2e8f0;"></pre>
        <div id="spTermCmdBar" style="display:none;gap:8px;padding:10px 12px;background:#111827;border-top:1px solid #1e293b;">
          <input id="spTermIn" type="text" placeholder="명령어 입력 후 Enter (예: ps -ef | grep sunnypilot)" style="flex:1;background:#0f172a;color:#f8fafc;border:1px solid #334155;border-radius:8px;padding:8px 10px;font-size:12.5px;font-family:inherit;outline:none;" />
          <button id="spTermSend" type="button" style="background:#2563eb;color:#fff;border:0;border-radius:8px;padding:8px 14px;font-size:12.5px;font-weight:700;cursor:pointer;">실행</button>
        </div>
      </div>`;
    document.body.appendChild(modal);

    const outEl = modal.querySelector('#spTermOut');
    const stateEl = modal.querySelector('#spTermState');
    const inEl = modal.querySelector('#spTermIn');
    const pinEl = modal.querySelector('#spTermPin');
    const authBar = modal.querySelector('#spTermAuthBar');
    const cmdBar = modal.querySelector('#spTermCmdBar');
    const unlockBtn = modal.querySelector('#spTermUnlock');
    const stripAnsi = (s) => String(s || '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
    const appendOut = (txt) => {
      outEl.textContent += stripAnsi(txt);
      if (outEl.textContent.length > 40000) outEl.textContent = outEl.textContent.slice(-30000);
      outEl.scrollTop = outEl.scrollHeight;
    };

    let unsub = null;
    const cleanup = async () => {
      try { await realHass.callWS({ type: 'sunnypilot_arteon/terminal/release' }); } catch {}
      try { if (typeof unsub === 'function') unsub(); } catch {}
      modal.remove();
    };
    modal.querySelector('#spTermClose').onclick = cleanup;
    modal.querySelector('#spTermCtrlC').onclick = () => {
      realHass.callWS({ type: 'sunnypilot_arteon/terminal/input', message: { type: 'stdin', data: '\x03' } }).catch(() => {});
    };
    const sendCmd = () => {
      const cmd = inEl.value;
      inEl.value = '';
      realHass.callWS({ type: 'sunnypilot_arteon/terminal/input', message: { type: 'stdin', data: cmd + '\n' } })
        .catch((e) => appendOut(`\n[오류] ${e?.message || e}\n`));
    };
    modal.querySelector('#spTermSend').onclick = sendCmd;
    inEl.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); sendCmd(); }
    });

    const doAcquire = async () => {
      const pin = pinEl.value.trim();
      if (!pin) {
        appendOut('[안내] 2차 PIN을 입력하세요.\n');
        pinEl.focus();
        return;
      }
      unlockBtn.disabled = true;
      try {
        await realHass.callWS({ type: 'sunnypilot_arteon/terminal/acquire', pin, cols: 100, rows: 28 });
        authBar.style.display = 'none';
        cmdBar.style.display = 'flex';
        pinEl.value = '';
        inEl.focus();
      } catch (err) {
        stateEl.textContent = '인증/연결 실패';
        stateEl.style.color = '#f87171';
        appendOut(`[차단] ${err?.message || err}\n`);
      } finally {
        unlockBtn.disabled = false;
      }
    };
    unlockBtn.onclick = doAcquire;
    pinEl.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); doAcquire(); }
    });

    try {
      unsub = await realHass.connection.subscribeMessage((ev) => {
        if (ev.type === 'state') {
          stateEl.textContent = ev.device_connected ? (ev.parked ? (ev.session_open ? '연결됨 · 인증 완료' : '연결됨 · PIN 대기') : '주행중 차단') : '오프라인(대기)';
          stateEl.style.color = ev.device_connected && ev.parked ? '#4ade80' : '#f87171';
          if (!ev.session_open && cmdBar.style.display === 'flex') {
            cmdBar.style.display = 'none';
            authBar.style.display = 'flex';
          }
        } else if (ev.type === 'stdout') {
          appendOut(ev.data);
        } else if (ev.type === 'error') {
          appendOut(`\n[오류] ${ev.message || ''}\n`);
        } else if (ev.type === 'exit') {
          appendOut(`\n[세션 종료: code=${ev.code}]\n`);
        }
      }, { type: 'sunnypilot_arteon/terminal/subscribe' });
      appendOut('2차 PIN 인증 후 연결됩니다.\n');
      pinEl.focus();
    } catch (err) {
      stateEl.textContent = '연결 실패';
      stateEl.style.color = '#f87171';
      appendOut(`[연결 실패] ${err?.message || err}\n장치 연결 상태를 확인하세요.\n`);
    }
  }

  getCardSize() {
    return 12;
  }
}

if (!customElements.get('sunnypilot-arteon-card')) {
  customElements.define('sunnypilot-arteon-card', SunnyPilotArteonCard);
}
