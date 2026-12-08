/**
 * Terreno de luz · Vista
 * Capa a pantalla completa que se abre desde el selector Sala · Mes · Año · Terreno.
 * - El scroll (nativo, con inercia en el móvil) mueve la cámara por el año.
 * - Un toque en un prisma acerca la cámara y hace flotar su foto encima.
 * - Otro toque en la foto la abre a pantalla completa (el visor de siempre, misma X).
 * Solo se animan transform y opacity en el DOM; el paisaje va en su propio WebGL.
 */
import { GALLERY_CONFIG, formatDayInfo } from '../config.js?v=32';
import { Landscape } from './landscape.js?v=32';
import { collectLight } from './light.js?v=32';
import { cellOf, monthOfDay, rowCount } from './layout.js?v=32';

const MONTHS = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const ROW_PX = 46; // recorrido de scroll por semana
const TAP_MOVE = 9;
const TAP_MS = 600;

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
  root.id = 'terrain';
  root.setAttribute('aria-label', 'Terreno de luz');
  root.setAttribute('aria-hidden', 'true');
  root.inert = true;
  root.innerHTML = `
    <canvas class="tr-canvas" aria-hidden="true"></canvas>
    <div class="tr-scroll"><div class="tr-track"></div></div>
    <header class="tr-head" aria-live="polite">
      <span class="tr-title"></span>
      <span class="tr-sub"></span>
    </header>
    <button class="dp-close-btn tr-close" type="button" aria-label="Volver al terreno">
      <span class="close-line l1"></span>
      <span class="close-line l2"></span>
    </button>
  `;
  // Va justo antes del selector de vista para quedar por debajo de él
  const anchor = document.getElementById('view-switch');
  anchor.parentNode.insertBefore(root, anchor);
  return root;
}

export class TerrainView {
  constructor({ textureManager, audio, getActiveDay, onFullscreen, onCovered } = {}) {
    this.textures = textureManager;
    this.audio = audio;
    this.getActiveDay = getActiveDay || (() => 1);
    this.onFullscreen = onFullscreen;
    this.onCovered = onCovered;

    this.demo = new URLSearchParams(window.location.search).get('luz') === 'demo';
    this.state = 'closed'; // 'closed' | 'open' | 'closing'
    this.landscape = null;
    this.cancelLight = null;

    this.root = buildDom();
    this.canvas = this.root.querySelector('.tr-canvas');
    this.scroller = this.root.querySelector('.tr-scroll');
    this.track = this.root.querySelector('.tr-track');
    this.title = this.root.querySelector('.tr-title');
    this.sub = this.root.querySelector('.tr-sub');
    this.closeBtn = this.root.querySelector('.tr-close');

    this.bind();
  }

  isOpen() {
    return this.state !== 'closed';
  }

  /* ---------------------------------------------------------------- Eventos */

  bind() {
    this.scroller.addEventListener('scroll', () => this.syncScroll(), { passive: true });

    let down = null;
    this.scroller.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
    }, { passive: true });
    this.scroller.addEventListener('pointerup', (e) => {
      if (!down || down.id !== e.pointerId) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const quick = performance.now() - down.t < TAP_MS;
      down = null;
      if (moved < TAP_MOVE && quick) this.tap(e.clientX, e.clientY);
    });
    this.scroller.addEventListener('pointercancel', () => { down = null; });

    this.closeBtn.addEventListener('click', () => {
      this.audio?.playEffect('click');
      this.unfocus();
    });

    // Escape: primero se aleja del día; la vista la cierra el selector
    window.addEventListener('keydown', (e) => {
      if (this.state !== 'open' || e.code !== 'Escape' || !this.landscape?.isZoomed()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.unfocus();
    }, true);

    window.addEventListener('resize', () => {
      if (!this.landscape || this.state === 'closed') return;
      this.landscape.resize();
      this.layoutTrack();
    });
  }

  tap(x, y) {
    const ls = this.landscape;
    if (!ls) return;
    if (ls.isZoomed()) {
      if (ls.hitsCard(x, y)) {
        this.audio?.playEffect('click');
        this.onFullscreen?.(ls.selected);
        return;
      }
      const day = ls.pickDay(x, y);
      if (day && day !== ls.selected && this.canOpen(day)) {
        this.focus(day);
      } else {
        this.audio?.playEffect('click');
        this.unfocus();
      }
      return;
    }
    const day = ls.pickDay(x, y);
    if (day && this.canOpen(day)) this.focus(day);
  }

  canOpen(day) {
    return this.demo || this.textures.hasPhoto(day);
  }

  /* ---------------------------------------------------------------- Día */

  focus(day) {
    this.audio?.playEffect('click');
    this.landscape.focusDay(day, this.textures.getFullImageSrc(day));
    this.root.classList.add('is-zoomed');
    const info = formatDayInfo(day, this.year);
    const date = new Date(Date.UTC(this.year, 0, day));
    this.setHeader(`${date.getUTCDate()} ${MONTHS[date.getUTCMonth()].toLowerCase()}`, info.dayLabel, 0);
  }

  unfocus() {
    if (!this.landscape?.isZoomed()) return;
    this.landscape.unfocus();
    this.root.classList.remove('is-zoomed');
    this.lastMonth = -1;
    this.updateMonth(this.landscape.lastFocusDay);
  }

  /** Rectángulo de la foto flotante (para que la pantalla completa salga y vuelva ahí). */
  getPhotoScreenRect(day) {
    if (!this.landscape || this.landscape.selected !== day) return null;
    return this.landscape.cardScreenRect();
  }

  setPaused(paused) {
    this.landscape?.setPaused(paused);
  }

  /* ---------------------------------------------------------------- Rótulo */

  setHeader(title, sub, dir) {
    if (this.title.textContent === title && this.sub.textContent === sub) return;
    this.title.textContent = title;
    this.sub.textContent = sub;
    animate(this.root.querySelector('.tr-head'), [
      { opacity: 0, transform: `translateY(${dir * 6}px)` },
      { opacity: 1, transform: 'none' }
    ], { duration: 520 });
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
  }

  /* ---------------------------------------------------------------- Scroll */

  layoutTrack() {
    this.track.style.height = `${this.scroller.clientHeight + this.rows * ROW_PX}px`;
  }

  syncScroll() {
    if (!this.landscape) return;
    const max = this.scroller.scrollHeight - this.scroller.clientHeight;
    this.landscape.setProgress(max > 0 ? this.scroller.scrollTop / max : 0);
  }

  scrollToDay(day) {
    const ls = this.landscape;
    const row = cellOf(this.year, day).row;
    const start = ls.zForProgress(0);
    const end = ls.zForProgress(1);
    const p = Math.min(1, Math.max(0, (-row - start) / (end - start)));
    const max = this.scroller.scrollHeight - this.scroller.clientHeight;
    this.scroller.scrollTop = p * max;
    ls.setProgress(p);
    ls.focusZ = ls.zForProgress(p);
  }

  /* ---------------------------------------------------------------- Luz */

  todayIndex() {
    const now = new Date();
    if (now.getFullYear() !== this.year) return now.getFullYear() > this.year ? Infinity : 0;
    return Math.round((Date.UTC(this.year, now.getMonth(), now.getDate()) - Date.UTC(this.year, 0, 1)) / 86400000) + 1;
  }

  loadLight() {
    this.cancelLight?.();
    const today = this.todayIndex();
    const days = [];
    for (let d = 1; d <= this.total; d++) {
      if (this.textures.hasPhoto(d)) days.push(d);
      else if (!this.demo) this.landscape.markEmpty(d, d > today);
    }
    this.cancelLight = collectLight({
      year: this.year,
      total: this.total,
      days,
      demo: this.demo,
      urlFor: (d) => this.textures.getThumbUrlForDay(d) || this.textures.getImageUrlForDay(d),
      onValue: (d, value) => this.landscape.setLight(d, value, 0.2)
    });
  }

  /* ---------------------------------------------------------------- Abrir / cerrar */

  ensureLandscape() {
    const year = GALLERY_CONFIG.year;
    const total = GALLERY_CONFIG.totalDays;
    if (this.landscape && this.year === year && this.total === total) return;
    this.landscape?.dispose();
    this.year = year;
    this.total = total;
    this.rows = rowCount(year);
    this.landscape = new Landscape(this.canvas, { year, total });
    this.landscape.onFocusDay = (row) => this.updateMonth(row);
  }

  open() {
    if (this.state === 'open') return;
    this.state = 'open';
    this.root.classList.add('is-open');
    this.root.classList.remove('is-zoomed');
    document.body.classList.add('terrain-open');
    this.root.inert = false;
    this.root.setAttribute('aria-hidden', 'false');

    this.ensureLandscape();
    this.landscape.resize();
    this.layoutTrack();
    this.landscape.zoom = { value: 0, from: 0, to: 0, t0: 0 };
    this.landscape.selected = null;
    this.landscape.card.visible = false;
    this.lastMonth = -1;
    this.loadLight();
    this.scrollToDay(Math.max(1, Math.min(this.total, this.getActiveDay() || 1)));
    this.landscape.playIntro();
    this.landscape.setPaused(false);
    this.landscape.start();

    this.fade?.cancel();
    this.fade = animate(this.root, [{ opacity: 0 }, { opacity: 1 }], { duration: 640 });
    animate(this.root.querySelector('.tr-head'), [
      { opacity: 0, transform: 'translateY(10px)' },
      { opacity: 1, transform: 'none' }
    ], { duration: 900, delay: 350 });
    this.fade?.finished.then(() => {
      if (this.state === 'open') this.onCovered?.();
    }).catch(() => {});
  }

  close() {
    if (this.state !== 'open') return;
    this.state = 'closing';
    document.body.classList.remove('terrain-open');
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
      this.landscape?.stop();
    };
    if (this.fade) this.fade.finished.then(done, done); else done();
  }
}
