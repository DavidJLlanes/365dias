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
    this.zoomBar = this.root.querySelector('.pv-zoom');
    this.pointers = new Map();
    this.bindZoom();

    this.closeBtn.addEventListener('click', () => {
      this.audio?.playEffect('click');
      this.close();
    });
    window.addEventListener('keydown', (e) => {
      if (this.state === 'closed') return;
      if (['+', '=', '-', '0'].includes(e.key) && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        this.zoomTo(e.key === '0' ? 1 : this.scale * (e.key === '-' ? 0.67 : 1.5));
      }
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.close();
      }
    }, true);
    window.addEventListener('resize', () => {
      if (this.state === 'open') this.resetZoom();
    });
  }

  bindZoom() {
    this.zoomBar.addEventListener('click', e => {
      const action = e.target.dataset.zoom;
      if (action) this.zoomTo(action === 'fit' ? 1 : this.scale * (action === 'in' ? 1.5 : 1 / 1.5));
    });
    this.bindZoomImage();
  }

  useFullImage(high) {
    // Reutiliza el elemento decodificado para evitar otra descarga con no-store.
    high.className = this.img.className;
    high.alt = this.img.alt;
    high.draggable = false;
    this.img.replaceWith(high);
    this.img = high;
    this.bindZoomImage();
  }

  bindZoomImage() {
    this.img.addEventListener('wheel', e => {
      e.preventDefault();
      this.zoomTo(this.scale * Math.exp(-e.deltaY * 0.002), e.clientX, e.clientY);
    }, { passive: false });
    this.img.addEventListener('dblclick', e => this.zoomTo(this.scale > 1 ? 1 : 2, e.clientX, e.clientY));
    const measure = () => {
      const [a, b = a] = this.pointers.values();
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) };
    };
    this.img.addEventListener('pointerdown', e => {
      if (this.state !== 'open' || e.button !== 0) return;
      this.img.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    this.img.addEventListener('pointermove', e => {
      if (!this.pointers.has(e.pointerId)) return;
      const prev = measure();
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const now = measure();
      const factor = prev.distance ? now.distance / prev.distance : 1;
      this.zoomTo(this.scale * factor, prev.x, prev.y, now.x - prev.x, now.y - prev.y);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      this.img.addEventListener(type, e => this.pointers.delete(e.pointerId));
    }
  }

  resetZoom() {
    this.pointers.clear();
    this.scale = 1;
    this.zoomBar.querySelector('[data-zoom=fit]').textContent = '100 %';
    this.placeAt(this.targetRect());
  }

  zoomTo(value, x = innerWidth / 2, y = innerHeight / 2, dx = 0, dy = 0) {
    if (this.state !== 'open') return;
    const base = this.targetRect();
    const rect = this.img.getBoundingClientRect();
    const next = Math.min(8, Math.max(1, value));
    const factor = next / this.scale;
    this.scale = next;
    const width = base.width * next, height = base.height * next;
    const bound = (v, size, viewport) => Math.min(0, Math.max(viewport - size, v));
    this.placeAt({
      width, height,
      left: width <= innerWidth ? (innerWidth - width) / 2 : bound(x + dx - (x - rect.left) * factor, width, innerWidth),
      top: next === 1 ? base.top : height <= innerHeight ? (innerHeight - height) / 2 : bound(y + dy - (y - rect.top) * factor, height, innerHeight)
    });
    this.zoomBar.querySelector('[data-zoom=fit]').textContent = Math.round(next * 100) + ' %';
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

  async open(day, src, full = null) {
    if (this.state !== 'closed') return;
    this.state = 'opening';
    this.day = day;
    const request = this.request = {};
    let high = full ? new Image() : null;
    if (high) high.src = full;
    const ready = high ? high.decode().then(() => true, () => false) : Promise.resolve(false);

    if (this.img.getAttribute('src') !== src) {
      this.img.src = src;
    }
    // Espera a tener la imagen decodificada (con un tope) para no dar un salto
    try {
      await Promise.race([this.img.decode(), new Promise((r) => setTimeout(r, 450))]);
    } catch {
      // Se anima igualmente
    }
    if (this.state !== 'opening' || this.request !== request) return;

    if (high && high.complete && high.naturalWidth) {
      this.useFullImage(high);
      high = null;
    }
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
      this.resetZoom();
      this.zoomBar.hidden = false;
      if (high) ready.then(ok => {
        if (!ok || this.request !== request || this.state !== 'open') return;
        const zoom = this.scale;
        this.useFullImage(high);
        this.resetZoom();
        if (zoom > 1) this.zoomTo(zoom);
      });
      this.closeBtn.focus({ preventScroll: true });
    }
  }

  async close() {
    if (this.state === 'closed' || this.state === 'closing') return;
    this.request = null;
    this.zoomBar.hidden = true;
    this.pointers.clear();
    if (this.root.hidden) {
      this.state = 'closed';
      return;
    }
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
    this.img.removeAttribute('src');
    this.root.inert = true;
    this.root.setAttribute('aria-hidden', 'true');
    this.onClosed?.(this.day);
  }
}
