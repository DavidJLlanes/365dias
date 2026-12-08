/**
 * Terreno de luz · Física de movimiento
 * Muelles de segundo orden y un scroll propio con inercia y rebote elástico en los bordes
 * (como el de iOS). Todo se integra a pasos fijos de 1/240 s: igual de suave a 60 o 120 Hz.
 */

const STEP = 1 / 240;

/** Muelle amortiguado. Con damping < 2·√stiffness rebota un poco antes de asentarse. */
export class Spring {
  constructor(value = 0, { stiffness = 120, damping = 20 } = {}) {
    this.value = value;
    this.target = value;
    this.velocity = 0;
    this.stiffness = stiffness;
    this.damping = damping;
  }

  set(value) {
    this.value = value;
    this.target = value;
    this.velocity = 0;
  }

  configure(stiffness, damping) {
    this.stiffness = stiffness;
    this.damping = damping;
  }

  step(dt) {
    let left = Math.min(dt, 0.1);
    while (left > 1e-6) {
      const h = Math.min(STEP, left);
      const a = -this.stiffness * (this.value - this.target) - this.damping * this.velocity;
      this.velocity += a * h;
      this.value += this.velocity * h;
      left -= h;
    }
    return this.value;
  }

  get settled() {
    return Math.abs(this.value - this.target) < 1e-4 && Math.abs(this.velocity) < 1e-3;
  }
}

/** Resistencia elástica más allá del borde: cuanto más se tira, menos avanza. */
function rubber(overshoot, dimension) {
  const c = 0.55;
  return (1 - 1 / ((overshoot * c) / dimension + 1)) * dimension;
}

/**
 * Scroll con inercia y rebote.
 *  - Arrastre 1:1 dentro de los límites y elástico fuera de ellos.
 *  - Al soltar sigue con la velocidad del dedo y frena poco a poco (inercia).
 *  - Si sale del borde, vuelve con un muelle que rebota ligeramente.
 *  - La rueda del ratón se amortigua con un muelle y también rebota en los extremos.
 */
export class ScrollPhysics {
  constructor({ max = 1000, viewport = 800 } = {}) {
    this.max = max;
    this.viewport = viewport;
    this.pos = 0;
    this.vel = 0;
    this.mode = 'idle'; // idle | drag | momentum | spring
    this.spring = new Spring(0, { stiffness: 170, damping: 23 });
    this.samples = [];
    this.wheelTimer = 0;
    this.decay = 2.15; // cuanto menor, más se desliza
  }

  setBounds(max, viewport) {
    this.max = Math.max(0, max);
    this.viewport = viewport;
    if (this.mode === 'idle') this.pos = Math.min(this.max, Math.max(0, this.pos));
  }

  get progress() {
    return this.max > 0 ? this.pos / this.max : 0;
  }

  clampTarget(p) {
    return Math.min(this.max, Math.max(0, p));
  }

  /* ---------------- Arrastre */

  pointerDown(y, t) {
    this.mode = 'drag';
    this.dragStartY = y;
    // Si se coge en pleno rebote, el desplazamiento elástico se convierte en posición "cruda"
    this.dragStartPos = this.unrubber(this.pos);
    this.vel = 0;
    this.samples = [{ y, t }];
  }

  unrubber(p) {
    const dim = this.viewport * 0.5;
    if (p < 0) {
      const r = Math.min(-p, dim * 0.999);
      return -((dim / (dim - r) - 1) * dim) / 0.55;
    }
    if (p > this.max) {
      const r = Math.min(p - this.max, dim * 0.999);
      return this.max + ((dim / (dim - r) - 1) * dim) / 0.55;
    }
    return p;
  }

  pointerMove(y, t) {
    if (this.mode !== 'drag') return;
    const raw = this.dragStartPos + (this.dragStartY - y);
    const dim = this.viewport * 0.5;
    if (raw < 0) this.pos = -rubber(-raw, dim);
    else if (raw > this.max) this.pos = this.max + rubber(raw - this.max, dim);
    else this.pos = raw;
    this.samples.push({ y, t });
    while (this.samples.length > 2 && t - this.samples[0].t > 100) this.samples.shift();
  }

  pointerUp(t) {
    if (this.mode !== 'drag') return;
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    const span = (last.t - first.t) / 1000;
    let v = span > 0.008 && t - last.t < 90 ? (first.y - last.y) / span : 0;
    v = Math.max(-9000, Math.min(9000, v));
    this.release(v);
  }

  release(v) {
    if (this.pos < 0 || this.pos > this.max) {
      this.toSpring(this.clampTarget(this.pos), v, 170, 23);
    } else {
      this.mode = 'momentum';
      this.vel = v;
    }
  }

  /* ---------------- Rueda y saltos */

  wheel(dy) {
    if (this.mode !== 'spring' || !this.wheeling) {
      this.spring.value = this.pos;
      this.spring.velocity = this.mode === 'momentum' ? this.vel : 0;
      this.spring.target = this.pos;
    }
    this.mode = 'spring';
    this.wheeling = true;
    this.spring.configure(130, 22);
    // Puede pasarse un poco del borde; al parar la rueda vuelve con rebote
    this.spring.target = Math.min(this.max + 70, Math.max(-70, this.spring.target + dy));
    clearTimeout(this.wheelTimer);
    this.wheelTimer = setTimeout(() => {
      this.wheeling = false;
      const t = this.clampTarget(this.spring.target);
      if (t !== this.spring.target) this.toSpring(t, this.spring.velocity, 160, 18);
    }, 140);
  }

  /** Lleva el scroll a una posición con un muelle suave (al tocar un mes, al abrir...). */
  scrollTo(p, { animate = true } = {}) {
    const target = this.clampTarget(p);
    if (!animate) {
      this.pos = target;
      this.vel = 0;
      this.mode = 'idle';
      return;
    }
    this.toSpring(target, this.mode === 'momentum' ? this.vel : 0, 48, 13.5);
  }

  toSpring(target, velocity, stiffness, damping) {
    this.mode = 'spring';
    this.wheeling = false;
    this.spring.value = this.pos;
    this.spring.velocity = velocity;
    this.spring.target = target;
    this.spring.configure(stiffness, damping);
  }

  stop() {
    if (this.mode === 'momentum') this.mode = 'idle';
  }

  /* ---------------- Integración */

  step(dt) {
    const prev = this.pos;
    if (this.mode === 'momentum') {
      let left = Math.min(dt, 0.1);
      while (left > 1e-6) {
        const h = Math.min(STEP, left);
        this.vel *= Math.exp(-this.decay * h);
        this.pos += this.vel * h;
        left -= h;
        if (this.pos < 0 || this.pos > this.max) {
          // Choca con el borde: entra en el muelle con la velocidad que llevaba (rebote)
          this.toSpring(this.clampTarget(this.pos), this.vel * 0.55, 210, 19);
          break;
        }
      }
      if (this.mode === 'momentum' && Math.abs(this.vel) < 6) this.mode = 'idle';
    } else if (this.mode === 'spring') {
      this.spring.step(dt);
      this.pos = this.spring.value;
      if (!this.wheeling && this.spring.settled) {
        this.pos = this.spring.target;
        this.mode = 'idle';
      }
    }
    if (this.mode === 'spring' || this.mode === 'idle') this.vel = dt > 0 ? (this.pos - prev) / dt : 0;
    else if (dt > 0) this.vel = this.vel * 0.7 + ((this.pos - prev) / dt) * 0.3;
    return this.pos;
  }
}
