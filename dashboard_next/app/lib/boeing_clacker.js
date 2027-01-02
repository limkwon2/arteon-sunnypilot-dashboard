// Boeing-style Overspeed Clacker synthesizer (Web Audio API, zero external assets).
// Produces the distinctive rapid mechanical relay "clack-clack-clack" (~8.5 Hz)
// so the Right (v2) simulator warning is instantly distinguishable from Airbus chime (Left).

export class BoeingClacker {
  constructor() {
    this._ctx = null;
    this._timer = null;
    this._active = false;
    this._pulseIdx = 0;
  }

  _ensureCtx() {
    if (!this._ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this._ctx = new AC();
    }
    if (this._ctx.state === 'suspended') {
      this._ctx.resume().catch(() => {});
    }
    return this._ctx;
  }

  _clack() {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Slight alternating pitch mimics a real mechanical solenoid clacker
    const baseFreq = (this._pulseIdx++ % 2 === 0) ? 1050 : 940;

    // 1) Sharp woody/metallic transient burst
    const osc = ctx.createOscillator();
    const gOsc = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.028);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1400, now);
    bp.Q.setValueAtTime(2.2, now);

    gOsc.gain.setValueAtTime(0.001, now);
    gOsc.gain.linearRampToValueAtTime(0.32, now + 0.002);
    gOsc.gain.exponentialRampToValueAtTime(0.001, now + 0.036);

    osc.connect(bp);
    bp.connect(gOsc);
    gOsc.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.04);

    // 2) Short crisp mechanical click (filtered noise impulse)
    const len = Math.max(1, Math.floor(ctx.sampleRate * 0.022));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.25));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;

    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(2300, now);
    hp.Q.setValueAtTime(1.4, now);

    const gNoise = ctx.createGain();
    gNoise.gain.setValueAtTime(0.28, now);
    gNoise.gain.exponentialRampToValueAtTime(0.001, now + 0.022);

    noise.connect(hp);
    hp.connect(gNoise);
    gNoise.connect(ctx.destination);
    noise.start(now);
  }

  start() {
    if (this._active) return;
    this._active = true;
    this._clack();
    // ~8.5 Hz clacker cadence (118 ms interval)
    this._timer = setInterval(() => {
      if (this._active) this._clack();
    }, 118);
  }

  stop() {
    this._active = false;
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  burst(durationMs = 900) {
    this.start();
    setTimeout(() => this.stop(), durationMs);
  }

  dispose() {
    this.stop();
    if (this._ctx) {
      this._ctx.close().catch(() => {});
      this._ctx = null;
    }
  }
}
