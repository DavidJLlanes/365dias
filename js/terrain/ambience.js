/**
 * Terreno de luz · Sonido de ambiente
 * Paisaje sonoro sintetizado (sin archivos) que sigue a la estación que se mira:
 *   viento (más fuerte en invierno y otoño), lluvia con gotas en abril,
 *   pájaros en primavera, cigarras en verano y grillos en otoño.
 * Todo muy bajo. Usa el motor de audio de la web: respeta el botón de silencio y solo
 * suena si el visitante ya activó el sonido.
 */

export class Ambience {
  constructor(audio) {
    this.audio = audio;
    this.ready = false;
    this.active = false;
    this.levels = { wind: 0, rain: 0, birds: 0, cicadas: 0, crickets: 0 };
    this.nextChirp = 0;
    this.nextCricket = 0;
    this.nextDrop = 0;
  }

  build() {
    const ctx = this.audio?.ctx;
    if (!ctx || this.ready) return Boolean(this.ready);
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(this.audio.masterGain);

    // Ruido rosado en bucle: base del viento y la lluvia
    const len = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0; let b1 = 0; let b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    }
    this.noiseBuffer = buf;
    const noise = (rate = 1) => {
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.playbackRate.value = rate;
      s.start(0, Math.random() * 2);
      return s;
    };

    // Viento: ruido grave filtrado con un vaivén lento
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 420;
    windFilter.Q.value = 0.7;
    const windLfo = ctx.createOscillator();
    windLfo.frequency.value = 0.07;
    const windLfoGain = ctx.createGain();
    windLfoGain.gain.value = 220;
    windLfo.connect(windLfoGain).connect(windFilter.frequency);
    windLfo.start();
    noise(0.6).connect(windFilter).connect(this.windGain).connect(this.out);

    // Lluvia: siseo agudo
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    const rainHi = ctx.createBiquadFilter();
    rainHi.type = 'highpass';
    rainHi.frequency.value = 900;
    const rainLo = ctx.createBiquadFilter();
    rainLo.type = 'lowpass';
    rainLo.frequency.value = 7000;
    noise(1.0).connect(rainHi).connect(rainLo).connect(this.rainGain).connect(this.out);

    // Cigarras: tono agudo con un trémolo rápido
    this.cicadaGain = ctx.createGain();
    this.cicadaGain.gain.value = 0;
    const cic = ctx.createOscillator();
    cic.type = 'sawtooth';
    cic.frequency.value = 4300;
    const cicBand = ctx.createBiquadFilter();
    cicBand.type = 'bandpass';
    cicBand.frequency.value = 4800;
    cicBand.Q.value = 6;
    const trem = ctx.createGain();
    trem.gain.value = 0;
    const tremLfo = ctx.createOscillator();
    tremLfo.frequency.value = 38;
    const tremDepth = ctx.createGain();
    tremDepth.gain.value = 0.5;
    tremLfo.connect(tremDepth).connect(trem.gain);
    const slow = ctx.createOscillator();
    slow.frequency.value = 0.15;
    const slowDepth = ctx.createGain();
    slowDepth.gain.value = 0.35;
    slow.connect(slowDepth).connect(trem.gain);
    cic.connect(cicBand).connect(trem).connect(this.cicadaGain).connect(this.out);
    cic.start();
    tremLfo.start();
    slow.start();

    // Pájaros, grillos y gotas se disparan sueltos
    this.eventsGain = ctx.createGain();
    this.eventsGain.gain.value = 1;
    this.eventsGain.connect(this.out);
    this.ready = true;
    return true;
  }

  chirp(t) {
    const ctx = this.ctx;
    const notes = 2 + Math.floor(Math.random() * 4);
    const base = 2600 + Math.random() * 1800;
    for (let i = 0; i < notes; i++) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const st = t + i * (0.09 + Math.random() * 0.05);
      o.type = 'sine';
      o.frequency.setValueAtTime(base * (0.9 + Math.random() * 0.2), st);
      o.frequency.exponentialRampToValueAtTime(base * (1.2 + Math.random() * 0.4), st + 0.07);
      g.gain.setValueAtTime(0.0001, st);
      g.gain.exponentialRampToValueAtTime(0.05 * this.levels.birds, st + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, st + 0.09);
      o.connect(g).connect(this.eventsGain);
      o.start(st);
      o.stop(st + 0.12);
    }
  }

  cricket(t) {
    const ctx = this.ctx;
    for (let i = 0; i < 3; i++) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const st = t + i * 0.06;
      o.frequency.value = 4700;
      g.gain.setValueAtTime(0.0001, st);
      g.gain.exponentialRampToValueAtTime(0.025 * this.levels.crickets, st + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, st + 0.04);
      o.connect(g).connect(this.eventsGain);
      o.start(st);
      o.stop(st + 0.05);
    }
  }

  drop(t) {
    const ctx = this.ctx;
    const s = ctx.createBufferSource();
    s.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1800 + Math.random() * 2600;
    f.Q.value = 8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12 * this.levels.rain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    s.connect(f).connect(g).connect(this.eventsGain);
    s.start(t, Math.random() * 2, 0.1);
  }

  /** Activa o apaga el ambiente (al abrir o cerrar el Terreno). */
  setActive(active) {
    this.active = active;
    if (!this.audio?.isStarted || !this.audio.ctx) return;
    if (!this.build()) return;
    this.on = active;
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(active ? 1 : 0, t, active ? 1.2 : 0.4);
    // La música de la sala se aparta mientras suena el paisaje
    if (this.audio.ambientGain) {
      this.audio.ambientGain.gain.cancelScheduledValues(t);
      this.audio.ambientGain.gain.setTargetAtTime(active ? 0.06 : 0.22, t, 0.8);
    }
  }

  /** atmo: intensidades de applyAtmosphere. */
  update(atmo) {
    if (!this.active || !this.audio?.isStarted || this.audio.isMuted) return;
    if (!this.ready && !this.build()) return;
    // Si el sonido se activó con el Terreno ya abierto, entra ahora
    if (!this.on) this.setActive(true);
    const w = atmo.weights || [0, 0, 0, 0];
    const L = this.levels;
    L.wind = 0.05 + w[0] * 0.07 + w[3] * 0.05 + (atmo.wind || 0) * 0.03;
    L.rain = atmo.rain || 0;
    L.birds = w[1] * (1 - L.rain * 0.7) + w[2] * 0.25;
    L.cicadas = w[2];
    L.crickets = w[3] * 0.8;

    const t = this.ctx.currentTime;
    this.windGain.gain.setTargetAtTime(L.wind, t, 0.6);
    this.rainGain.gain.setTargetAtTime(L.rain * 0.09, t, 0.6);
    this.cicadaGain.gain.setTargetAtTime(L.cicadas * 0.006, t, 0.8);

    if (L.birds > 0.08 && t > this.nextChirp) {
      this.chirp(t + 0.02);
      this.nextChirp = t + 1.2 + Math.random() * (4 / L.birds);
    }
    if (L.crickets > 0.1 && t > this.nextCricket) {
      this.cricket(t + 0.02);
      this.nextCricket = t + 0.5 + Math.random() * 0.9;
    }
    if (L.rain > 0.15 && t > this.nextDrop) {
      this.drop(t + 0.01);
      this.nextDrop = t + 0.03 + Math.random() * (0.25 / L.rain);
    }
  }
}
