/**
 * Terreno de luz · Vista
 * Capa a pantalla completa que se abre desde el selector Sala · Mes · Año · Terreno.
 * - Scroll propio con inercia y rebote elástico (dedo, rueda y teclado).
 * - Raíl a la derecha con los meses: se toca o se arrastra para saltar por el año.
 * - Un toque en un prisma acerca la cámara y la foto flota encima; otro toque la abre a
 *   pantalla completa con el visor de siempre (misma X).
 * - Con ratón: el prisma bajo el puntero se eleva y la cámara sigue al puntero (paralaje).
 */
import { GALLERY_CONFIG } from '../config.js?v=36';
import { Landscape } from './landscape.js?v=36';
import { collectDays } from './light.js?v=36';
import { Ambience } from './ambience.js?v=36';
import { cellOf, monthOfDay, rowCount } from './layout.js?v=36';
import { ScrollPhysics } from './physics.js?v=36';
import { HERO_CSS_H, HERO_CSS_W, quadToMatrix3d } from './hero.js?v=36';

const MONTHS = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const ROW_PX = 72; //   recorrido de scroll por semana
const TAP_MOVE = 9;
const TAP_MS = 550;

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
  const ticks = MONTHS.map((m, i) => `<button type="button" class="tr-tick" data-month="${i}" aria-label="${m}"><i></i></button>`).join('');
  root.innerHTML = `
    <canvas class="tr-canvas" aria-hidden="true"></canvas>
    <div class="tr-touch"></div>
    <div class="tr-vignette" aria-hidden="true"></div>
    <img class="tr-hero" alt="" decoding="async" draggable="false" width="${HERO_CSS_W}" height="${HERO_CSS_H}" />
    <header class="tr-head" aria-live="polite">
      <span class="tr-title"></span>
      <span class="tr-sub"></span>
    </header>
    <nav class="tr-rail" aria-label="Meses">
      <span class="tr-rail-line"></span>
      ${ticks}
      <span class="tr-rail-dot"></span>
    </nav>
    <button class="dp-close-btn tr-close" type="button" aria-label="Volver al terreno">
      <span class="close-line l1"></span>
      <span class="close-line l2"></span>
    </button>
  `;
  // Justo antes del selector de vista, para quedar por debajo de él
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
    this.scroll = new ScrollPhysics();
    this.ambience = new Ambience(audio);
    this.lastMonth = -1;

    this.root = buildDom();
    this.canvas = this.root.querySelector('.tr-canvas');
    this.touch = this.root.querySelector('.tr-touch');
    this.head = this.root.querySelector('.tr-head');
    this.title = this.root.querySelector('.tr-title');
    this.sub = this.root.querySelector('.tr-sub');
    this.rail = this.root.querySelector('.tr-rail');
    this.railDot = this.root.querySelector('.tr-rail-dot');
    this.closeBtn = this.root.querySelector('.tr-close');
    this.heroImg = this.root.querySelector('.tr-hero');

    this.bind();
  }

  isOpen() {
    return this.state !== 'closed';
  }

  zoomed() {
    return Boolean(this.landscape?.isZoomed());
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
      this.pointerParallax(e);
      if (!down) {
        if (e.pointerType === 'mouse') this.hover(e.clientX, e.clientY);
        return;
      }
      if (e.pointerId !== down.id) return;
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > TAP_MOVE) down.moved = true;
      if (!this.zoomed()) {
        this.scroll.pointerMove(e.clientY, e.timeStamp);
        if (down.moved) this.landscape?.setHover(null);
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
      if (e.pointerType === 'mouse') {
        this.landscape?.setHover(null);
        this.landscape?.setPointer(0, 0);
      }
    });

    // Rueda: amortiguada y con rebote en los extremos
    this.root.addEventListener('wheel', (e) => {
      if (this.state !== 'open') return;
      e.preventDefault();
      if (this.zoomed()) return;
      const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? window.innerHeight : 1;
      this.scroll.wheel(e.deltaY * unit * 1.1);
    }, { passive: false });

    // Raíl de meses: tocar para saltar, arrastrar para recorrer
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
      if (!this.landscape || this.state === 'closed') return;
      this.landscape.resize();
      this.layoutScroll();
    });
  }

  pointerParallax(e) {
    if (!this.landscape || e.pointerType !== 'mouse') return;
    const nx = (e.clientX / window.innerWidth) * 2 - 1;
    const ny = (e.clientY / window.innerHeight) * 2 - 1;
    this.landscape.setPointer(nx, -ny);
  }

  hover(x, y) {
    if (!this.landscape || this.zoomed()) return;
    const day = this.landscape.pickDay(x, y);
    const ok = day && this.canOpen(day) ? day : null;
    this.landscape.setHover(ok);
    this.touch.classList.toggle('is-pointing', Boolean(ok));
  }

  tap(x, y) {
    const ls = this.landscape;
    if (!ls) return;
    if (this.zoomed()) {
      if (ls.hitsPhoto(x, y)) {
        this.audio?.playEffect('click');
        this.landscape.renderOnce();
        this.onFullscreen?.(ls.selected);
        return;
      }
      const day = ls.pickDay(x, y);
      if (day && day !== ls.selected && this.canOpen(day)) this.focus(day);
      else {
        this.audio?.playEffect('click');
        this.unfocus();
      }
      return;
    }
    // Un toque mientras el año aún se desliza solo lo detiene
    if (Math.abs(this.scroll.vel) > 220) return;
    const day = ls.pickDay(x, y);
    if (day && this.canOpen(day)) this.focus(day);
  }

  canOpen(day) {
    return this.demo || this.textures.hasPhoto(day);
  }

  /* ---------------------------------------------------------------- Día */

  focus(day) {
    this.audio?.playEffect('click');
    this.scroll.stop();
    this.landscape.setHover(null);
    this.loadHero(day);
    this.landscape.focusDay(day);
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
    img.src = quick;
    if (full && full !== quick) {
      const pre = new Image();
      pre.decoding = 'async';
      pre.src = full;
      pre.decode().then(() => {
        if (this.heroToken === token) img.src = full;
      }).catch(() => {});
    }
  }

  /** Coloca la <img> de la foto sobre su plano 3D (lo llama el paisaje cada fotograma). */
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
    img.style.transform = quadToMatrix3d(quad, HERO_CSS_W, HERO_CSS_H);
  }

  unfocus() {
    if (!this.zoomed()) return;
    this.landscape.unfocus();
    this.root.classList.remove('is-zoomed');
    this.lastMonth = -1;
    this.updateMonth(this.landscape.lastFocusRow);
  }

  getPhotoScreenRect(day) {
    if (!this.landscape || this.landscape.selected !== day) return null;
    return this.landscape.photoScreenRect();
  }

  setPaused(paused) {
    this.landscape?.setPaused(paused);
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
    this.rail.querySelectorAll('.tr-tick').forEach((t, i) => t.classList.toggle('is-active', i === month));
  }

  layoutScroll() {
    this.scroll.setBounds(this.rows * ROW_PX, window.innerHeight);
    const r = this.rail.getBoundingClientRect();
    this.railTop = r.top;
    this.railHeight = r.height;
    // Coloca cada mes en el raíl según la semana en que empieza
    this.rail.querySelectorAll('.tr-tick').forEach((tick, m) => {
      const day = Math.round((Date.UTC(this.year, m, 1) - Date.UTC(this.year, 0, 1)) / 86400000) + 1;
      const p = Math.min(1, Math.max(0, this.landscape.progressForRow(cellOf(this.year, day).row)));
      tick.style.top = `${(p * 100).toFixed(3)}%`;
    });
  }

  scrubTo(clientY, animate) {
    const r = this.rail.getBoundingClientRect();
    let p = (clientY - r.top) / r.height;
    p = Math.min(1, Math.max(0, p));
    if (animate) {
      // Al tocar cerca de un mes, va a su principio
      const ticks = [...this.rail.querySelectorAll('.tr-tick')];
      const near = ticks.map((t) => parseFloat(t.style.top) / 100).reduce((best, v) => (Math.abs(v - p) < Math.abs(best - p) ? v : best), p);
      if (Math.abs(near - p) < 0.04) p = near;
    }
    this.scroll.scrollTo(p * this.scroll.max, { animate });
    if (!animate) this.landscape.setScroll(p, 0);
  }

  /** Avanza la física una vez por fotograma (lo llama el bucle del paisaje). */
  stepPhysics(dt) {
    const pos = this.scroll.step(dt);
    const p = this.scroll.max > 0 ? pos / this.scroll.max : 0;
    this.landscape.setScroll(p, this.scroll.vel / ROW_PX);
    // Punto del raíl (solo transform: va en el compositor)
    const clamped = Math.min(1, Math.max(0, p));
    this.railDot.style.transform = `translate(-50%, ${(clamped * (this.railHeight || 0)).toFixed(2)}px)`;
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
    this.cancelLight = collectDays({
      year: this.year,
      total: this.total,
      days,
      demo: this.demo,
      // La miniatura diminuta (80 × 114) si existe; si no, la normal
      urlFor: (d) => this.miniUrl(d) || this.textures.getThumbUrlForDay(d) || this.textures.getImageUrlForDay(d),
      onValue: (d, value) => this.landscape.setLight(d, value, 0.2),
      onThumb: (d, img) => this.landscape.setThumb(d, img)
    });
  }

  miniUrl(day) {
    const mini = this.textures.manifest?.minisByDay?.[day];
    return mini ? `/${mini}` : null;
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
    this.landscape.onFocusRow = (row) => this.updateMonth(row);
    this.landscape.onBeforeStep = (dt) => this.stepPhysics(dt);
    this.landscape.onAtmosphere = (atmo) => this.ambience.update(atmo);
    this.landscape.onHero = (quad, alpha) => this.placeHero(quad, alpha);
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
    const ls = this.landscape;
    ls.resize();
    this.layoutScroll();
    ls.unfocus();
    ls.zoom.set(0);
    ls.lift.set(0);
    ls.glow.set(0);
    ls.selected = null;
    this.placeHero(null, 0);
    this.lastMonth = -1;
    this.loadLight();

    // Empieza en el día que se estaba viendo en la sala
    const day = Math.max(1, Math.min(this.total, this.getActiveDay() || 1));
    const p = Math.min(1, Math.max(0, ls.progressForRow(cellOf(this.year, day).row)));
    this.scroll.scrollTo(p * this.scroll.max, { animate: false });
    ls.jumpTo(p);
    ls.playIntro();
    ls.setPaused(false);
    ls.start();
    this.ambience.setActive(true);

    this.fade?.cancel();
    this.fade = animate(this.root, [{ opacity: 0 }, { opacity: 1 }], { duration: 700 });
    animate(this.head, [
      { opacity: 0, transform: 'translateY(10px)' },
      { opacity: 1, transform: 'none' }
    ], { duration: 1000, delay: 500 });
    // Al terminar se suelta la animación para que el CSS pueda ocultar el raíl al acercarse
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
    document.body.classList.remove('terrain-open');
    this.root.inert = true;
    this.root.setAttribute('aria-hidden', 'true');
    this.cancelLight?.();
    this.cancelLight = null;
    this.ambience.setActive(false);

    this.fade?.cancel();
    this.fade = animate(this.root, [{ opacity: 1 }, { opacity: 0 }], { duration: 560 });
    const done = () => {
      if (this.state !== 'closing') return;
      this.state = 'closed';
      this.root.classList.remove('is-open', 'is-zoomed');
      this.landscape?.stop();
      this.placeHero(null, 0);
    };
    if (this.fade) this.fade.finished.then(done, done); else done();
  }
}
