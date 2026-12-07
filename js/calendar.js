import { GALLERY_CONFIG } from './config.js?v=26';

const MONTHS = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];
const WEEKDAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

// Misma curva que el resto de la web; solo se animan transform y opacity (compositor, 60fps)
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

function dayOfYear(year, month, date) {
  return Math.round((Date.UTC(year, month, date) - Date.UTC(year, 0, 1)) / 86400000) + 1;
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

/** Columnas vacías antes del día 1 (semana de lunes a domingo). */
function mondayOffset(year, month) {
  return (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
}

function monthOfDay(year, day) {
  return new Date(Date.UTC(year, 0, day)).getUTCMonth();
}

function animate(el, keyframes, options) {
  if (!el?.animate) return null;
  return el.animate(keyframes, {
    duration: reducedMotion() ? 1 : options.duration,
    delay: reducedMotion() ? 0 : (options.delay || 0),
    easing: options.easing || EASE,
    fill: options.fill || 'both'
  });
}

/**
 * Vistas de año y de mes sobre la sala, con el selector Sala · Mes · Año de la base.
 */
export class CalendarView {
  constructor({ textureManager, audio, getActiveDay, onOpen, onClose, onPickDay } = {}) {
    this.textures = textureManager;
    this.audio = audio;
    this.getActiveDay = getActiveDay || (() => 1);
    this.onOpen = onOpen;
    this.onClose = onClose;
    this.onPickDay = onPickDay;

    this.view = 'sala';
    this.month = 0;
    this.year = GALLERY_CONFIG.year;

    this.switchEl = document.getElementById('view-switch');
    this.switchBtns = [...this.switchEl.querySelectorAll('button[data-view]')];
    this.indicator = this.switchEl.querySelector('.vs-indicator');
    this.root = document.getElementById('calendar');
    this.yearPane = this.root.querySelector('.cal-year');
    this.monthPane = this.root.querySelector('.cal-month');

    this.monthTitle = this.monthPane.querySelector('.cal-m-name');
    this.monthYear = this.monthPane.querySelector('.cal-m-year');
    this.monthGridWrap = this.monthPane.querySelector('.cal-m-gridwrap');
    this.monthPrev = this.monthPane.querySelector('.cal-m-prev');
    this.monthNext = this.monthPane.querySelector('.cal-m-next');

    this.bind();
    requestAnimationFrame(() => this.moveIndicator(false));
  }

  bind() {
    for (const btn of this.switchBtns) {
      btn.addEventListener('click', () => {
        this.audio?.playEffect('click');
        this.setView(btn.dataset.view);
      });
    }

    this.monthPrev.addEventListener('click', () => this.stepMonth(-1));
    this.monthNext.addEventListener('click', () => this.stepMonth(1));
    this.monthPane.querySelector('.cal-m-year').addEventListener('click', () => {
      this.audio?.playEffect('click');
      this.setView('ano');
    });

    // Delegación: un único listener por vista
    this.yearPane.addEventListener('click', (e) => {
      const block = e.target.closest('[data-month]');
      if (!block) return;
      this.audio?.playEffect('click');
      this.setView('mes', { month: Number(block.dataset.month) });
    });
    this.monthGridWrap.addEventListener('click', (e) => {
      const tile = e.target.closest('[data-day]');
      if (!tile) return;
      this.audio?.playEffect('click');
      this.pickDay(Number(tile.dataset.day));
    });

    window.addEventListener('keydown', (e) => {
      if (this.view === 'sala' || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        this.setView('sala');
      } else if (this.view === 'mes' && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
        e.preventDefault();
        this.stepMonth(e.code === 'ArrowLeft' ? -1 : 1);
      }
    });

    // Deslizar en el móvil para cambiar de mes
    let startX = null;
    let startY = 0;
    this.monthPane.addEventListener('touchstart', (e) => {
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    }, { passive: true });
    this.monthPane.addEventListener('touchend', (e) => {
      if (startX === null) return;
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      startX = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) this.stepMonth(dx < 0 ? 1 : -1);
    }, { passive: true });

    window.addEventListener('resize', () => this.moveIndicator(false));
    document.fonts?.ready?.then(() => this.moveIndicator(false));
    // Si la fuente llega tarde o cambia el tamaño de una palabra, la línea se vuelve a medir
    if ('ResizeObserver' in window) {
      const ro = new ResizeObserver(() => this.moveIndicator(false));
      for (const b of this.switchBtns) ro.observe(b.querySelector('span') || b);
    }
    document.fonts?.addEventListener?.('loadingdone', () => this.moveIndicator(false));
  }

  /** Línea fina bajo la opción activa: solo transform, se desliza entre opciones. */
  moveIndicator(animated = true) {
    const active = this.switchBtns.find((b) => b.dataset.view === this.view);
    if (!active || !this.indicator) return;
    const label = active.querySelector('span') || active;
    const host = this.switchEl.getBoundingClientRect();
    const r = label.getBoundingClientRect();
    if (!r.width) return;
    this.indicator.style.transition = animated ? '' : 'none';
    this.indicator.style.transform = `translateX(${(r.left - host.left).toFixed(2)}px) scaleX(${r.width.toFixed(2)})`;
    if (!animated) {
      void this.indicator.offsetWidth;
      this.indicator.style.transition = '';
    }
  }

  /** Muestra u oculta el selector (solo dentro de la sala, no en la portada). */
  setSwitchVisible(visible) {
    this.switchEl.classList.toggle('is-visible', visible);
    this.switchEl.inert = !visible;
    if (visible) requestAnimationFrame(() => this.moveIndicator(false));
  }

  isOpen() {
    return this.view !== 'sala';
  }

  setView(next, { month } = {}) {
    if (!['sala', 'mes', 'ano'].includes(next)) return;
    const prev = this.view;
    if (next === 'mes') {
      this.month = Number.isInteger(month) ? month : (prev === 'sala' ? monthOfDay(this.year, this.getActiveDay()) : this.month);
    }
    if (next === prev) return;

    this.view = next;
    for (const b of this.switchBtns) {
      const on = b.dataset.view === next;
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('is-active', on);
    }
    this.moveIndicator(true);

    if (next === 'sala') {
      this.close();
      return;
    }

    if (prev === 'sala') {
      this.year = GALLERY_CONFIG.year;
      this.open(next);
      return;
    }

    // Entre mes y año: el año se "acerca" al mes y el mes se "aleja" al año
    if (next === 'mes') {
      this.renderMonth();
      this.swapPanes(this.yearPane, this.monthPane, 1.06, 0.95);
    } else {
      this.renderYear();
      this.swapPanes(this.monthPane, this.yearPane, 0.95, 1.06);
    }
  }

  open(view) {
    this.onOpen?.();
    document.body.classList.add('cal-open');
    this.root.inert = false;
    this.root.setAttribute('aria-hidden', 'false');

    const pane = view === 'mes' ? this.monthPane : this.yearPane;
    const other = view === 'mes' ? this.yearPane : this.monthPane;
    if (view === 'mes') this.renderMonth(); else this.renderYear();
    this.setPaneState(other, false);
    this.setPaneState(pane, true);

    this.fadeAnim?.cancel();
    this.root.classList.add('is-open');
    this.fadeAnim = animate(this.root, [{ opacity: 0 }, { opacity: 1 }], { duration: 520 });
    animate(pane, [
      { opacity: 0, transform: 'translateY(14px) scale(0.985)' },
      { opacity: 1, transform: 'none' }
    ], { duration: 760, delay: 90 });
    this.staggerIn(pane, 140);
    this.fadeAnim?.finished.then(() => {
      if (this.view !== 'sala') this.onCovered?.();
    }).catch(() => {});
  }

  close() {
    this.onClose?.();
    document.body.classList.remove('cal-open');
    this.root.setAttribute('aria-hidden', 'true');
    this.root.inert = true;
    this.fadeAnim?.cancel();
    this.fadeAnim = animate(this.root, [{ opacity: 1 }, { opacity: 0 }], { duration: 560 });
    const current = [this.yearPane, this.monthPane].find((p) => p.classList.contains('is-active'));
    if (current) {
      animate(current, [{ transform: 'none' }, { transform: 'scale(1.03)' }], { duration: 560 });
    }
    this.fadeAnim?.finished.then(() => {
      if (this.view === 'sala') this.root.classList.remove('is-open');
    }).catch(() => {});
  }

  /** Va al día elegido en la sala (vista de detalle) y oculta el calendario. */
  pickDay(day) {
    this.onPickDay?.(day);
    this.setView('sala');
  }

  setPaneState(pane, active) {
    pane.getAnimations?.().forEach((a) => a.cancel());
    pane.classList.toggle('is-active', active);
    pane.inert = !active;
    pane.setAttribute('aria-hidden', String(!active));
  }

  swapPanes(from, to, fromScale, toStartScale) {
    from.getAnimations?.().forEach((a) => a.cancel());
    to.getAnimations?.().forEach((a) => a.cancel());
    from.inert = true;
    from.setAttribute('aria-hidden', 'true');
    to.inert = false;
    to.setAttribute('aria-hidden', 'false');
    to.classList.add('is-active');

    const out = animate(from, [
      { opacity: 1, transform: 'none' },
      { opacity: 0, transform: `scale(${fromScale})` }
    ], { duration: 420 });
    animate(to, [
      { opacity: 0, transform: `scale(${toStartScale})` },
      { opacity: 1, transform: 'none' }
    ], { duration: 640, delay: 80 });
    this.staggerIn(to, 120);
    out?.finished.then(() => {
      if (!to.classList.contains('is-active') || from === to) return;
      from.classList.remove('is-active');
    }).catch(() => {});
  }

  /** Entrada escalonada de meses o casillas (como mucho ~0,4 s en total). */
  staggerIn(pane, baseDelay = 0) {
    const items = pane.querySelectorAll('.cal-stagger');
    const step = Math.min(28, 420 / Math.max(1, items.length));
    items.forEach((el, i) => {
      animate(el, [
        { opacity: 0, transform: 'translateY(8px)' },
        { opacity: 1, transform: 'none' }
      ], { duration: 620, delay: baseDelay + i * step });
    });
  }

  stepMonth(delta) {
    if (this.view !== 'mes') return;
    this.audio?.playEffect('click');
    this.month = (this.month + delta + 12) % 12;
    const old = this.monthGridWrap.querySelector('.cal-m-grid');
    const fresh = this.buildMonthGrid();
    this.monthGridWrap.appendChild(fresh);
    this.updateMonthHeader(delta);

    if (old) {
      old.classList.add('is-leaving');
      const outAnim = animate(old, [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: `translateX(${-36 * delta}px)` }
      ], { duration: 380 });
      const remove = () => old.remove();
      if (outAnim) outAnim.finished.then(remove, remove); else remove();
    }
    animate(fresh, [
      { opacity: 0, transform: `translateX(${44 * delta}px)` },
      { opacity: 1, transform: 'none' }
    ], { duration: 620, delay: 40 });
  }

  updateMonthHeader(delta = 0) {
    this.monthTitle.textContent = MONTHS[this.month];
    this.monthYear.textContent = String(this.year);
    if (delta) {
      animate(this.monthTitle, [
        { opacity: 0, transform: `translateX(${14 * delta}px)` },
        { opacity: 1, transform: 'none' }
      ], { duration: 520 });
    }
  }

  dayState(day) {
    const hasPhoto = this.textures.hasPhoto(day);
    const thumb = hasPhoto ? this.textures.getThumbUrlForDay(day) : null;
    return { hasPhoto, thumb };
  }

  todayIndex() {
    const now = new Date();
    if (now.getFullYear() !== this.year) return now.getFullYear() > this.year ? Infinity : 0;
    return dayOfYear(this.year, now.getMonth(), now.getDate());
  }

  renderYear() {
    const year = this.year;
    const today = this.todayIndex();
    const active = this.getActiveDay();
    let photos = 0;

    const frag = document.createDocumentFragment();
    for (let m = 0; m < 12; m++) {
      const block = document.createElement('button');
      block.type = 'button';
      block.className = 'cal-y-month cal-stagger';
      block.dataset.month = String(m);
      block.setAttribute('aria-label', `${MONTHS[m]} ${year}`);

      const name = document.createElement('span');
      name.className = 'cal-y-name';
      name.textContent = MONTHS[m];
      block.appendChild(name);

      const grid = document.createElement('span');
      grid.className = 'cal-y-grid';
      const offset = mondayOffset(year, m);
      for (let i = 0; i < offset; i++) grid.appendChild(document.createElement('i'));

      const n = daysInMonth(year, m);
      for (let d = 1; d <= n; d++) {
        const day = dayOfYear(year, m, d);
        const cell = document.createElement('i');
        const { hasPhoto, thumb } = this.dayState(day);
        cell.className = 'cal-y-day';
        if (hasPhoto) {
          photos++;
          cell.classList.add('has-photo');
          if (thumb) cell.style.backgroundImage = `url("${thumb}")`;
        } else if (day > today) {
          cell.classList.add('is-future');
        }
        if (day === active) cell.classList.add('is-current');
        grid.appendChild(cell);
      }
      block.appendChild(grid);
      frag.appendChild(block);
    }

    const months = this.yearPane.querySelector('.cal-y-months');
    months.replaceChildren(frag);
    this.yearPane.querySelector('.cal-y-title').textContent = String(year);
    this.yearPane.querySelector('.cal-y-count').textContent =
      `${photos} / ${GALLERY_CONFIG.totalDays}`;
  }

  renderMonth() {
    this.updateMonthHeader(0);
    const grid = this.buildMonthGrid();
    this.monthGridWrap.replaceChildren(grid);
  }

  buildMonthGrid() {
    const year = this.year;
    const m = this.month;
    const today = this.todayIndex();
    const active = this.getActiveDay();

    const wrap = document.createElement('div');
    wrap.className = 'cal-m-grid';

    for (const w of WEEKDAYS) {
      const h = document.createElement('span');
      h.className = 'cal-m-wd';
      h.textContent = w;
      wrap.appendChild(h);
    }
    const offset = mondayOffset(year, m);
    for (let i = 0; i < offset; i++) {
      const gap = document.createElement('span');
      gap.className = 'cal-m-empty';
      wrap.appendChild(gap);
    }

    const n = daysInMonth(year, m);
    for (let d = 1; d <= n; d++) {
      const day = dayOfYear(year, m, d);
      const { hasPhoto, thumb } = this.dayState(day);
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'cal-m-tile cal-stagger';
      tile.dataset.day = String(day);
      tile.setAttribute('aria-label', `${d} de ${MONTHS[m].toLowerCase()} · Día ${day}`);
      if (day === active) tile.classList.add('is-current');
      if (!hasPhoto && day > today) tile.classList.add('is-future');

      if (hasPhoto) {
        tile.classList.add('has-photo');
        const img = document.createElement('img');
        img.alt = '';
        img.decoding = 'async';
        img.loading = 'lazy';
        img.draggable = false;
        img.src = thumb || this.textures.getImageUrlForDay(day);
        img.addEventListener('load', () => img.classList.add('is-loaded'), { once: true });
        tile.appendChild(img);
      }
      const num = document.createElement('span');
      num.className = 'cal-m-num';
      num.textContent = String(d);
      tile.appendChild(num);
      wrap.appendChild(tile);
    }
    return wrap;
  }
}
