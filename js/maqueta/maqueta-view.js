/**
 * Maqueta · Vista
 * Capa a pantalla completa que se abre desde el selector Sala · Mes · Año · Terreno · Maqueta.
 * - Scroll propio con inercia y rebote (dedo, rueda y teclado) para recorrer el año.
 * - Raíl de meses a la derecha: se toca o se arrastra para saltar.
 * - Un toque en un bloque acerca la cámara y la copia de la foto se levanta de frente;
 *   otro toque la abre a pantalla completa con el visor de siempre (misma X).
 */
import { TableScene, quadToMatrix3d } from './scene.js?v=37';
import { collectDays } from './light.js?v=37';
import { MONTHS, cellOf, monthOfDay, rowCount } from './layout.js?v=37';
import { ScrollPhysics } from './physics.js?v=37';

const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const ROW_PX = 74; //  recorrido de scroll por semana
const TAP_MOVE = 9;
const TAP_MS = 550;
/* Tamaño CSS de la <img> antes de transformarla (proporción 100 : 143) */
const HERO_W = 500;
const HERO_H = 715;

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
function animate(el, keyframes, { duration, delay = 0, easing = EASE } = {}) {
  if (!el?.animate) return null;
  return el.animate(keyframes, {
    duration: reducedMotion() ? 1 : duration,
    delay: reducedMotion() ? 0 : delay,
    easing,
    fill: 'both'
  });
}

function buildDom() {
  const root = document.createElement('section');
  root.id = 'maqueta';
  root.setAttribute('aria-label', 'Maqueta');
  root.setAttribute('aria-hidden', 'true');
  root.inert = true;
  const ticks = MONTHS.map((m, i) => `<button type="button" class="mq-tick" data-month="${i}" aria-label="${m}"><i></i></button>`).join('');
  root.innerHTML = `
    <canvas class="mq-canvas" aria-hidden="true"></canvas>
    <div class="mq-touch"></div>
    <div class="mq-light" aria-hidden="true"></div>
    <img class="mq-hero" alt="" decoding="async" draggable="false" width="${HERO_W}" height="${HERO_H}" />
    <header class="mq-head" aria-live="polite">
      <span class="mq-title"></span>
      <span class="mq-sub"></span>
    </header>
    <nav class="mq-rail" aria-label="Meses">
      <span class="mq-rail-line"></span>
      ${ticks}
      <span class="mq-rail-dot"></span>
    </nav>
    <button class="dp-close-btn mq-close" type="button" aria-label="Volver a la maqueta">
      <span class="close-line l1"></span>
      <span class="close-line l2"></span>
    </button>
  `;
  // Justo antes del selector de vista, para quedar por debajo de él
  const anchor = document.getElementById('view-switch');
  anchor.parentNode.insertBefore(root, anchor);
  return root;
}

export class MaquetaView {
  constructor({ textureManager, audio, getConfig, getActiveDay, onFullscreen, onCovered } = {}) {
    // Año y número de días llegan de fuera: así esta vista no depende de la versión de config.js
    this.getConfig = getConfig;
    this.textures = textureManager;
    this.audio = audio;
    this.getActiveDay = getActiveDay || (() => 1);
    this.onFullscreen = onFullscreen;
    this.onCovered = onCovered;

    this.demo = new URLSearchParams(window.location.search).get('luz') === 'demo';
    this.state = 'closed'; // 'closed' | 'open' | 'closing'
    this.table = null;
    this.cancelLight = null;
    this.scroll = new ScrollPhysics();
    this.lastMonth = -1;

    this.root = buildDom();
    this.canvas = this.root.querySelector('.mq-canvas');
    this.touch = this.root.querySelector('.mq-touch');
    this.head = this.root.querySelector('.mq-head');
    this.title = this.root.querySelector('.mq-title');
    this.sub = this.root.querySelector('.mq-sub');
    this.rail = this.root.querySelector('.mq-rail');
    this.railDot = this.root.querySelector('.mq-rail-dot');
    this.closeBtn = this.root.querySelector('.mq-close');
    this.heroImg = this.root.querySelector('.mq-hero');

    this.bind();
  }

  isOpen() {
    return this.state !== 'closed';
  }

  zoomed() {
    return Boolean(this.table?.isZoomed());
  }

  /* ---------------------------------------------------------------- Eventos */

  bind() {
    const el = this.touch;
    let down = null;

    el.addEventListener('pointerdown', (e) => {
      if (down) return;
      el.setPointerCapture?.(e.pointerId);
      down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, moved: false };
      if (!this.zoomed()) this.scroll.pointerDown(e.clientY, e.timeStamp);
    });
    el.addEventListener('pointermove', (e) => {
      if (this.table && e.pointerType === 'mouse') {
        this.table.setPointer((e.clientX / window.innerWidth) * 2 - 1, -((e.clientY / window.innerHeight) * 2 - 1));
      }
      if (!down) {
        if (e.pointerType === 'mouse') this.hover(e.clientX, e.clientY);
        return;
      }
      if (e.pointerId !== down.id) return;
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > TAP_MOVE) down.moved = true;
      if (!this.zoomed()) {
        this.scroll.pointerMove(e.clientY, e.timeStamp);
        if (down.moved) this.table?.setHover(null);
      }
    });
    const up = (e, cancelled) => {
      if (!down || e.pointerId !== down.id) return;
      const tap = !cancelled && !down.moved && performance.now() - down.t < TAP_MS;
      down = null;
      this.scroll.pointerUp(e.timeStamp);
      if (tap) this.tap(e.clientX, e.clientY);
    };
    el.addEventListener('pointerup', (e) => up(e, false));
    el.addEventListener('pointercancel', (e) => up(e, true));
    el.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse') return;
      this.table?.setHover(null);
      this.table?.setPointer(0, 0);
    });

    this.root.addEventListener('wheel', (e) => {
      if (this.state !== 'open') return;
      e.preventDefault();
      if (this.zoomed()) return;
      const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? window.innerHeight : 1;
      this.scroll.wheel(e.deltaY * unit * 1.1);
    }, { passive: false });

    let railDrag = null;
    this.rail.addEventListener('pointerdown', (e) => {
      if (this.zoomed()) return;
      railDrag = { id: e.pointerId, moved: false, y: e.clientY };
      this.rail.setPointerCapture?.(e.pointerId);
      e.preventDefault();
    });
    this.rail.addEventListener('pointermove', (e) => {
      if (!railDrag || e.pointerId !== railDrag.id) return;
      if (Math.abs(e.clientY - railDrag.y) > 4) railDrag.moved = true;
      if (railDrag.moved) this.scrubTo(e.clientY, false);
    });
    this.rail.addEventListener('pointerup', (e) => {
      if (!railDrag || e.pointerId !== railDrag.id) return;
      const moved = railDrag.moved;
      railDrag = null;
      if (!moved) {
        this.audio?.playEffect('click');
        this.scrubTo(e.clientY, true);
      }
    });
    this.rail.addEventListener('pointercancel', () => { railDrag = null; });

    this.closeBtn.addEventListener('click', () => {
      this.audio?.playEffect('click');
      this.unfocus();
    });

    window.addEventListener('keydown', (e) => {
      if (this.state !== 'open' || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.code === 'Escape' && this.zoomed()) {
        // Primero se aleja del día; la vista la cierra el selector
        e.preventDefault();
        e.stopImmediatePropagation();
        this.unfocus();
        return;
      }
      if (this.zoomed()) return;
      const step = { ArrowDown: ROW_PX * 2, ArrowUp: -ROW_PX * 2, PageDown: ROW_PX * 8, PageUp: -ROW_PX * 8, Space: ROW_PX * 8 }[e.code];
      if (step) {
        e.preventDefault();
        this.scroll.wheel(e.shiftKey && e.code === 'Space' ? -step : step);
      }
    }, true);

    window.addEventListener('resize', () => {
      if (!this.table || this.state === 'closed') return;
      this.table.resize();
      this.layoutScroll();
    });
  }

  hover(x, y) {
    if (!this.table || this.zoomed()) return;
    const day = this.table.pickDay(x, y);
    const ok = day && this.canOpen(day) ? day : null;
    this.table.setHover(ok);
    this.touch.classList.toggle('is-pointing', Boolean(ok));
  }

  tap(x, y) {
    const tb = this.table;
    if (!tb) return;
    if (this.zoomed()) {
      if (tb.hitsPhoto(x, y)) {
        this.audio?.playEffect('click');
        tb.renderOnce();
        this.onFullscreen?.(tb.selected);
        return;
      }
      const day = tb.pickDay(x, y);
      if (day && day !== tb.selected && this.canOpen(day)) this.focus(day);
      else {
        this.audio?.playEffect('click');
        this.unfocus();
      }
      return;
    }
    // Un toque mientras el año aún se desliza solo lo detiene
    if (Math.abs(this.scroll.vel) > 220) return;
    const day = tb.pickDay(x, y);
    if (day && this.canOpen(day)) this.focus(day);
  }

  canOpen(day) {
    return this.demo || this.textures.hasPhoto(day);
  }

  /* ---------------------------------------------------------------- Día */

  focus(day) {
    this.audio?.playEffect('click');
    this.scroll.stop();
    this.table.setHover(null);
    this.loadHero(day);
    this.table.focusDay(day);
    this.root.classList.add('is-zoomed');
    const date = new Date(Date.UTC(this.year, 0, day));
    this.setHeader(`${date.getUTCDate()} ${MONTHS[date.getUTCMonth()].toLowerCase()}`, `Día ${day}`, 0);
  }

  /** Miniatura al momento y la foto completa en cuanto esté decodificada (sin salto). */
  loadHero(day) {
    const img = this.heroImg;
    const token = (this.heroToken = Symbol('hero'));
    const full = this.textures.getFullImageSrc(day);
    const quick = this.textures.getThumbUrlForDay(day) || this.miniUrl(day) || full;
    if (quick) img.src = quick;
    else img.removeAttribute('src');
    if (full && full !== quick) {
      const pre = new Image();
      pre.decoding = 'async';
      pre.src = full;
      pre.decode().then(() => {
        if (this.heroToken === token) img.src = full;
      }).catch(() => {});
    }
  }

  /** Coloca la <img> sobre la copia 3D (lo llama la escena en cada fotograma). */
  placeHero(quad, alpha) {
    const img = this.heroImg;
    if (!quad || alpha <= 0.001) {
      if (this.heroShown) {
        img.style.opacity = '0';
        img.style.visibility = 'hidden';
        this.heroShown = false;
      }
      return;
    }
    if (!this.heroShown) {
      img.style.visibility = 'visible';
      this.heroShown = true;
    }
    img.style.opacity = alpha.toFixed(3);
    img.style.transform = quadToMatrix3d(quad, HERO_W, HERO_H);
  }

  unfocus() {
    if (!this.zoomed()) return;
    this.table.unfocus();
    this.root.classList.remove('is-zoomed');
    this.lastMonth = -1;
    this.updateMonth(this.table.lastFocusRow);
  }

  getPhotoScreenRect(day) {
    if (!this.table || this.table.selected !== day) return null;
    return this.table.photoScreenRect();
  }

  setPaused(paused) {
    this.table?.setPaused(paused);
  }

  /* ---------------------------------------------------------------- Rótulo y raíl */

  setHeader(title, sub, dir) {
    if (this.title.textContent === title && this.sub.textContent === sub) return;
    this.title.textContent = title;
    this.sub.textContent = sub;
    animate(this.head, [
      { opacity: 0, transform: `translateY(${dir * 8}px)` },
      { opacity: 1, transform: 'none' }
    ], { duration: 560 });
  }

  updateMonth(row) {
    if (this.root.classList.contains('is-zoomed')) return;
    const jan1 = cellOf(this.year, 1).col;
    const day = Math.min(this.total, Math.max(1, row * 7 - jan1 + 4));
    const month = monthOfDay(this.year, day);
    if (month === this.lastMonth) return;
    const dir = this.lastMonth < 0 ? 0 : (month > this.lastMonth ? 1 : -1);
    this.lastMonth = month;
    this.setHeader(MONTHS[month], String(this.year), dir);
    this.rail.querySelectorAll('.mq-tick').forEach((t, i) => t.classList.toggle('is-active', i === month));
  }

  layoutScroll() {
    this.scroll.setBounds(this.rows * ROW_PX, window.innerHeight);
    const r = this.rail.getBoundingClientRect();
    this.railHeight = r.height;
    this.rail.querySelectorAll('.mq-tick').forEach((tick, m) => {
      const day = Math.round((Date.UTC(this.year, m, 1) - Date.UTC(this.year, 0, 1)) / 86400000) + 1;
      const p = Math.min(1, Math.max(0, this.table.progressForRow(cellOf(this.year, day).row)));
      tick.style.top = `${(p * 100).toFixed(3)}%`;
    });
  }

  scrubTo(clientY, animated) {
    const r = this.rail.getBoundingClientRect();
    let p = Math.min(1, Math.max(0, (clientY - r.top) / r.height));
    if (animated) {
      // Al tocar cerca de un mes, va a su principio
      const near = [...this.rail.querySelectorAll('.mq-tick')]
        .map((t) => parseFloat(t.style.top) / 100)
        .reduce((best, v) => (Math.abs(v - p) < Math.abs(best - p) ? v : best), p);
      if (Math.abs(near - p) < 0.04) p = near;
    }
    this.scroll.scrollTo(p * this.scroll.max, { animate: animated });
    if (!animated) this.table.setScroll(p, 0);
  }

  stepPhysics(dt) {
    const pos = this.scroll.step(dt);
    const p = this.scroll.max > 0 ? pos / this.scroll.max : 0;
    this.table.setScroll(p, this.scroll.vel / ROW_PX);
    const clamped = Math.min(1, Math.max(0, p));
    this.railDot.style.transform = `translate(-50%, ${(clamped * (this.railHeight || 0)).toFixed(2)}px)`;
  }

  /* ---------------------------------------------------------------- Luz de cada foto */

  todayIndex() {
    const today = new Date();
    if (today.getFullYear() !== this.year) return today.getFullYear() > this.year ? Infinity : 0;
    return Math.round((Date.UTC(this.year, today.getMonth(), today.getDate()) - Date.UTC(this.year, 0, 1)) / 86400000) + 1;
  }

  loadLight() {
    this.cancelLight?.();
    const today = this.todayIndex();
    const days = [];
    for (let d = 1; d <= this.total; d++) {
      if (this.textures.hasPhoto(d)) days.push(d);
      else if (!this.demo) this.table.markEmpty(d, d > today);
    }
    this.cancelLight = collectDays({
      year: this.year,
      total: this.total,
      days,
      demo: this.demo,
      urlFor: (d) => this.miniUrl(d) || this.textures.getThumbUrlForDay(d) || this.textures.getImageUrlForDay(d),
      onValue: (d, value) => this.table.setLight(d, value),
      onThumb: (d, img) => this.table.setThumb(d, img)
    });
  }

  miniUrl(day) {
    const mini = this.textures.manifest?.minisByDay?.[day];
    return mini ? `/${mini}` : null;
  }

  /* ---------------------------------------------------------------- Abrir / cerrar */

  ensureTable() {
    const { year, totalDays: total } = this.getConfig();
    if (this.table && this.year === year && this.total === total) return;
    this.table?.dispose();
    this.year = year;
    this.total = total;
    this.rows = rowCount(year, total);
    this.table = new TableScene(this.canvas, { year, total });
    this.table.onFocusRow = (row) => this.updateMonth(row);
    this.table.onBeforeStep = (dt) => this.stepPhysics(dt);
    this.table.onPrint = (quad, alpha) => this.placeHero(quad, alpha);
  }

  open() {
    if (this.state === 'open') return;
    this.state = 'open';
    this.root.classList.add('is-open');
    this.root.classList.remove('is-zoomed');
    document.body.classList.add('maqueta-open');
    this.root.inert = false;
    this.root.setAttribute('aria-hidden', 'false');

    this.ensureTable();
    const tb = this.table;
    tb.resize();
    this.layoutScroll();
    tb.unfocus();
    tb.zoom.set(0);
    tb.lift.set(0);
    tb.selected = null;
    this.placeHero(null, 0);
    this.lastMonth = -1;
    tb.lastFocusRow = -1;

    // Empieza en el día que se estaba viendo en la sala
    const day = Math.max(1, Math.min(this.total, this.getActiveDay() || 1));
    const p = Math.min(1, Math.max(0, tb.progressForRow(cellOf(this.year, day).row)));
    this.scroll.scrollTo(p * this.scroll.max, { animate: false });
    tb.jumpTo(p);
    tb.playIntro();
    this.loadLight();
    tb.setPaused(false);
    tb.start();

    this.fade?.cancel();
    this.fade = animate(this.root, [{ opacity: 0 }, { opacity: 1 }], { duration: 700 });
    animate(this.head, [
      { opacity: 0, transform: 'translateY(10px)' },
      { opacity: 1, transform: 'none' }
    ], { duration: 1000, delay: 500 });
    const railIn = animate(this.rail, [
      { opacity: 0, transform: 'translate(8px, -50%)' },
      { opacity: 1, transform: 'translate(0, -50%)' }
    ], { duration: 900, delay: 900 });
    railIn?.finished.then(() => railIn.cancel()).catch(() => {});
    this.fade?.finished.then(() => {
      if (this.state === 'open') this.onCovered?.();
    }).catch(() => {});
  }

  close() {
    if (this.state !== 'open') return;
    this.state = 'closing';
    document.body.classList.remove('maqueta-open');
    this.root.inert = true;
    this.root.setAttribute('aria-hidden', 'true');
    this.cancelLight?.();
    this.cancelLight = null;

    this.fade?.cancel();
    this.fade = animate(this.root, [{ opacity: 1 }, { opacity: 0 }], { duration: 560 });
    const done = () => {
      if (this.state !== 'closing') return;
      this.state = 'closed';
      this.root.classList.remove('is-open', 'is-zoomed');
      this.table?.stop();
      this.placeHero(null, 0);
    };
    if (this.fade) this.fade.finished.then(done, done); else done();
  }
}
