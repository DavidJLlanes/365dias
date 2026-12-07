/**
 * Foto a pantalla completa sobre fondo negro.
 * La foto sale exactamente del cuadro de la sala y crece hasta llenar la pantalla
 * (solo transform y opacity, en el compositor: 60fps), y vuelve al cuadro al cerrar.
 */
const EASE_MOVE = 'cubic-bezier(0.65, 0, 0.2, 1)';
const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export class PhotoViewer {
  constructor({ audio, getSourceRect, onOpen, onBeforeClose, onClosed } = {}) {
    this.audio = audio;
    this.getSourceRect = getSourceRect;
    this.onOpen = onOpen;
    this.onBeforeClose = onBeforeClose;
    this.onClosed = onClosed;

    this.root = document.getElementById('photo-viewer');
    this.bg = this.root.querySelector('.pv-bg');
    this.img = this.root.querySelector('.pv-img');
    this.closeBtn = this.root.querySelector('.pv-close');

    this.day = null;
    this.state = 'closed'; // 'closed' | 'opening' | 'open' | 'closing'
    this.anims = [];

    this.closeBtn.addEventListener('click', () => {
      this.audio?.playEffect('click');
      this.close();
    });
    window.addEventListener('keydown', (e) => {
      if (this.state === 'closed') return;
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.close();
      }
    }, true);
    window.addEventListener('resize', () => {
      if (this.state === 'open') this.placeAt(this.targetRect());
    });
  }

  isOpen() {
    return this.state !== 'closed';
  }

  /** Zona donde cabe la foto: toda la pantalla menos un margen y el hueco de la X. */
  targetRect() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const side = vw < 640 ? 0 : 28;
    const top = vw < 640 ? 0 : 28;
    const bottom = vw < 640 ? 104 : 116;
    const boxW = vw - side * 2;
    const boxH = vh - top - bottom;
    const ratio = (this.img.naturalWidth || 100) / (this.img.naturalHeight || 143);
    let width = boxW;
    let height = width / ratio;
    if (height > boxH) {
      height = boxH;
      width = height * ratio;
    }
    // Centrada en la pantalla si cabe; si no, centrada en su caja
    const centeredTop = (vh - height) / 2;
    const topPx = centeredTop + height <= vh - bottom ? Math.max(top, centeredTop) : top + (boxH - height) / 2;
    return { left: (vw - width) / 2, top: topPx, width, height };
  }

  placeAt(rect) {
    const s = this.img.style;
    s.left = `${rect.left}px`;
    s.top = `${rect.top}px`;
    s.width = `${rect.width}px`;
    s.height = `${rect.height}px`;
  }

  /** Transformación que lleva la foto de su sitio final al rectángulo indicado. */
  transformTo(from, to) {
    const sx = from.width / to.width;
    const sy = from.height / to.height;
    return `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${sx}, ${sy})`;
  }

  stopAnims() {
    for (const a of this.anims) a.cancel();
    this.anims = [];
  }

  run(el, keyframes, duration, easing, delay = 0) {
    const a = el.animate(keyframes, {
      duration: reducedMotion() ? 1 : duration,
      delay: reducedMotion() ? 0 : delay,
      easing,
      fill: 'both'
    });
    this.anims.push(a);
    return a;
  }

  async open(day, src) {
    if (this.state !== 'closed') return;
    this.state = 'opening';
    this.day = day;

    if (this.img.getAttribute('src') !== src) {
      this.img.src = src;
    }
    // Espera a tener la imagen decodificada (con un tope) para no dar un salto
    try {
      await Promise.race([this.img.decode(), new Promise((r) => setTimeout(r, 450))]);
    } catch {
      // Se anima igualmente
    }
    if (this.state !== 'opening') return;

    const to = this.targetRect();
    const from = this.getSourceRect?.(day) || {
      left: to.left + to.width * 0.1,
      top: to.top + to.height * 0.1,
      width: to.width * 0.8,
      height: to.height * 0.8
    };

    this.placeAt(to);
    this.stopAnims();
    this.root.hidden = false;
    this.root.inert = false;
    this.root.setAttribute('aria-hidden', 'false');
    this.root.classList.add('is-open');

    this.run(this.img, [
      { transform: this.transformTo(from, to) },
      { transform: 'none' }
    ], 980, EASE_MOVE);
    this.run(this.bg, [{ opacity: 0 }, { opacity: 1 }], 760, EASE_OUT);
    this.run(this.closeBtn, [
      { opacity: 0, transform: 'translate(-50%, -50%) scale(0.86)' },
      { opacity: 0.85, transform: 'translate(-50%, -50%) scale(1)' }
    ], 700, EASE_OUT, 520);

    // La sala está quieta en el detalle: se congela ya para dejar toda la GPU a la transición
    this.onOpen?.(day);
    try {
      await this.anims[0].finished;
    } catch {
      return;
    }
    if (this.state === 'opening') {
      this.state = 'open';
      this.closeBtn.focus({ preventScroll: true });
    }
  }

  async close() {
    if (this.state === 'closed' || this.state === 'closing') return;
    this.state = 'closing';
    // La sala vuelve a dibujarse antes de que empiece a verse
    this.onBeforeClose?.(this.day);

    const current = this.img.getBoundingClientRect();
    const to = this.targetRect();
    const back = this.getSourceRect?.(this.day);
    this.stopAnims();
    this.placeAt(to);

    const startT = this.transformTo(current, to);
    const endKey = back
      ? { transform: this.transformTo(back, to), opacity: 1 }
      : { transform: 'scale(0.92)', opacity: 0 };
    const move = this.run(this.img, [{ transform: startT, opacity: 1 }, endKey], 860, EASE_MOVE);
    this.run(this.bg, [{ opacity: 1 }, { opacity: 0 }], 720, 'cubic-bezier(0.45, 0, 0.55, 1)', 80);
    this.run(this.closeBtn, [{ opacity: 0.85 }, { opacity: 0 }], 260, EASE_OUT);
    // Al final la foto desaparece sobre el cuadro, que ya está debajo en el mismo sitio
    this.run(this.img, [{ opacity: 1 }, { opacity: 0 }], 160, 'linear', 860);

    try {
      await move.finished;
      await new Promise((r) => setTimeout(r, reducedMotion() ? 0 : 170));
    } catch {
      // Cancelada
    }
    if (this.state !== 'closing') return;
    this.stopAnims();
    this.state = 'closed';
    this.root.classList.remove('is-open');
    this.root.hidden = true;
    this.root.inert = true;
    this.root.setAttribute('aria-hidden', 'true');
    this.onClosed?.(this.day);
  }
}
