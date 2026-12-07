/**
 * Motor de audio de 365Fotos.es
 * Reproduce MP3 reales si audio/manifest.json tiene useExternalFiles: true,
 * o sintetiza un ambiente minimalista mediante Web Audio API como respaldo.
 */
// Las rutas del manifest son relativas a la raíz del sitio (la página puede estar en /2027/123)
function absolutePath(p) {
  return /^(\/|https?:)/.test(p) ? p : `/${p}`;
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.ambientGain = null;
    this.isMuted = false;
    this.isStarted = false;
    this.useExternal = false;
    this.manifest = null;
    this.externalAudio = {};
    this.synthNodes = [];
  }

  async init() {
    try {
      const res = await fetch('/audio/manifest.json', { cache: 'no-store' });
      if (res.ok) {
        this.manifest = await res.json();
        this.useExternal = Boolean(this.manifest?.useExternalFiles);
      }
    } catch {
      this.useExternal = false;
    }
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.isMuted ? 0 : 0.7;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  startAmbient() {
    if (this.isStarted) {
      if (this.ctx?.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    this.isStarted = true;

    if (this.useExternal && this.manifest?.files) {
      this.startExternalAmbient();
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx) return;

    this.ambientGain = ctx.createGain();
    this.ambientGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    this.ambientGain.gain.exponentialRampToValueAtTime(0.22, ctx.currentTime + 2.8);
    this.ambientGain.connect(this.masterGain);

    // Pad armónico minimalista (acorde suspendido cálido en Re)
    const freqs = [146.83, 220.0, 293.66, 329.63, 440.0];
    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      const voiceGain = ctx.createGain();

      osc.type = idx % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.value = freq;

      voiceGain.gain.value = idx === 0 ? 0.14 : 0.055 / (idx * 0.65);

      lfo.type = 'sine';
      lfo.frequency.value = 0.045 + idx * 0.017;
      lfoGain.gain.value = voiceGain.gain.value * 0.45;

      lfo.connect(lfoGain);
      lfoGain.connect(voiceGain.gain);
      osc.connect(voiceGain);
      voiceGain.connect(this.ambientGain);

      osc.start();
      lfo.start();
      this.synthNodes.push(osc, lfo);
    });

    // Aire sutil de sala de galería (ruido filtrado muy suave)
    const bufferSize = ctx.sampleRate * 3;
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      data[i] = (lastOut + 0.02 * white) / 1.02;
      lastOut = data[i];
      data[i] *= 1.6;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 340;

    const airGain = ctx.createGain();
    airGain.gain.value = 0.045;

    noise.connect(filter);
    filter.connect(airGain);
    airGain.connect(this.ambientGain);
    noise.start();
    this.synthNodes.push(noise);
  }

  startExternalAmbient() {
    const files = this.manifest.files;
    ['ambient', 'air'].forEach((key) => {
      if (!files[key]) return;
      const audio = new Audio(absolutePath(files[key]));
      audio.loop = true;
      audio.volume = key === 'ambient' ? 0.42 : 0.2;
      audio.muted = this.isMuted;
      audio.play().catch(() => {});
      this.externalAudio[key] = audio;
    });
  }

  playEffect(type = 'click') {
    if (this.isMuted) return;

    if (this.useExternal && this.manifest?.files?.[type]) {
      const sfx = new Audio(absolutePath(this.manifest.files[type]));
      sfx.volume = type === 'hover' ? 0.25 : 0.45;
      sfx.play().catch(() => {});
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx) return;

    if (type === 'attention') {
      this.playTick(0.05, 1650, 0.9);
      return;
    }
    // Clic discreto: un golpe seco y corto, como el de un interruptor de buena calidad
    this.playTick(type === 'hover' ? 0.016 : 0.042, type === 'hover' ? 3200 : 2400, 1);
  }

  /** Ruido filtrado de unos 30 ms con un tono muy breve debajo. */
  playTick(level, freq, pitch) {
    const ctx = this.ctx;
    const now = ctx.currentTime;

    if (!this.tickBuffer) {
      const len = Math.floor(ctx.sampleRate * 0.05);
      this.tickBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = this.tickBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.006));
      }
    }

    const noise = ctx.createBufferSource();
    noise.buffer = this.tickBuffer;
    noise.playbackRate.value = pitch;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = freq;
    band.Q.value = 1.4;
    const noiseGain = ctx.createGain();
    noiseGain.gain.value = level * 3;
    noise.connect(band);
    band.connect(noiseGain);
    noiseGain.connect(this.masterGain);
    noise.start(now);

    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * 0.5 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.32 * pitch, now + 0.03);
    oscGain.gain.setValueAtTime(0.0001, now);
    oscGain.gain.linearRampToValueAtTime(level * 0.5, now + 0.002);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
    osc.connect(oscGain);
    oscGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  toggleMute() {
    this.isMuted = !this.isMuted;

    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.linearRampToValueAtTime(this.isMuted ? 0 : 0.7, now + 0.22);
    }

    Object.values(this.externalAudio).forEach((audio) => {
      audio.muted = this.isMuted;
    });

    if (!this.isMuted && !this.isStarted) {
      this.startAmbient();
    }

    return !this.isMuted;
  }
}
