import { formatDayInfo, stepDayByDays, stepDayByMonths } from './config.js?v=42';

// Una sala de fotografías sin canvas ni dependencias de WebGL.
export class Gallery2D {
  constructor(container, catalog, callbacks) {
    this.catalog = catalog;
    this.callbacks = callbacks;
    this.mode = 'intro';
    this.activeDay = catalog.getLatestDay() || 1;
    this.keys = new Set();
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.cache = new Map();
    document.body.classList.add('flat-gallery');
    container.setAttribute('aria-label', 'Galería fotográfica de 365Fotos.es');
    container.innerHTML = `
      <section class="flat-room" hidden>
        <button class="flat-prev" aria-label="Fotografía anterior">‹</button>
        <figure>
          <button class="flat-frame" type="button"></button>
          <figcaption aria-live="polite"></figcaption>
        </figure>
        <button class="flat-next" aria-label="Fotografía siguiente">›</button>
      </section>`;
    this.room = container.firstElementChild;
    this.frame = this.room.querySelector('.flat-frame');
    this.label = this.room.querySelector('figcaption');
    this.room.querySelector('.flat-prev').onclick = () => this.stepDetail(-1);
    this.room.querySelector('.flat-next').onclick = () => this.stepDetail(1);
    this.frame.onclick = () => {
      if (this.mode === 'gallery') this.openDetail(this.activeDay);
      else if (catalog.hasPhoto(this.activeDay)) callbacks.onPaintingFullscreen(this.activeDay);
    };
    let start;
    this.room.addEventListener('touchstart', e => {
      start = e.touches.length === 1 ? e.touches[0] : null;
    }, { passive: true });
    this.room.addEventListener('touchend', e => {
      if (!start) return;
      const dx = e.changedTouches[0].clientX - start.clientX;
      const dy = e.changedTouches[0].clientY - start.clientY;
      if (Math.abs(dx) > Math.max(50, Math.abs(dy))) {
        if (e.cancelable) e.preventDefault();
        this.stepDetail(dx < 0 ? 1 : -1);
      }
      start = null;
    }, { passive: false });
    window.addEventListener('keydown', e => {
      if (this.mode === 'intro' || this.paused || this.touring || e.defaultPrevented ||
          e.altKey || e.ctrlKey || e.metaKey || document.querySelector('#tour[open], #calendar.is-open, #photo-viewer:not([hidden])')) return;
      if (e.key === 'ArrowLeft') this.stepDetail(-1);
      else if (e.key === 'ArrowRight') this.stepDetail(1);
      else if (e.key === 'Escape') this.closeDetail();
      else return;
      e.preventDefault();
    });
  }

  ensureDayLoaded(day) {
    const url = this.catalog.getImageUrlForDay(day);
    if (!url) return;
    if (this.cache.has(url)) return this.cache.get(url);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => this.callbacks.onPhotoLoaded(day, img);
    img.onerror = () => {
      this.cache.delete(url);
      if (this.frame.contains(img)) this.showMessage('No se pudo cargar la foto');
    };
    img.src = url;
    this.cache.set(url, img);
    if (this.cache.size > 6) this.cache.delete(this.cache.keys().next().value);
    return img;
  }

  isDayReady(day) {
    return day !== this.activeDay || !this.frame.querySelector('img') || this.frame.firstChild.complete;
  }

  adjacent(delta) {
    for (let i = 1; i <= this.catalog.total; i++) {
      const day = stepDayByDays(this.activeDay, i * delta);
      if (this.catalog.hasPhoto(day)) return day;
    }
    return stepDayByDays(this.activeDay, delta);
  }

  showMessage(message) {
    const title = document.createElement('strong');
    title.textContent = formatDayInfo(this.activeDay).dayLabel;
    const note = document.createElement('span');
    note.textContent = message;
    this.frame.replaceChildren(title, note);
  }

  show(day, detail, step = false) {
    this.activeDay = day;
    this.mode = detail ? 'detail' : 'gallery';
    this.room.hidden = false;
    this.frame.disabled = false;
    this.room.classList.toggle('is-detail', detail);
    const info = formatDayInfo(day);
    const img = this.ensureDayLoaded(day);
    if (img) {
      img.alt = this.catalog.getCaption(day) || info.fullLabel;
      this.frame.replaceChildren(img);
      if (!this.reducedMotion.matches && img.animate) {
        img.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: this.touring ? 900 : 350 });
      }
      this.frame.setAttribute('aria-label', (detail ? 'Ampliar ' : 'Ver ') + info.fullLabel);
    } else {
      this.showMessage('Aún sin fotografía');
      this.frame.disabled = detail;
      this.frame.setAttribute('aria-label', info.fullLabel + ', sin fotografía');
    }
    this.label.textContent = info.fullLabel + ' · ' + info.year;
    this.callbacks.onDayChange(day);
    if (detail) this.callbacks.onDetailChange(day, step);
    if (!navigator.connection?.saveData) {
      this.ensureDayLoaded(this.adjacent(1));
      this.ensureDayLoaded(this.adjacent(-1));
    }
  }

  enterGalleryFromIntro(day) { this.show(day, false); }
  returnToIntro() { this.room.hidden = true; this.mode = 'intro'; this.paused = false; }
  openDetail(day, step = false) { this.show(day, true, step); }
  showDayFromCalendar(day) { this.openDetail(day); }
  closeDetail() {
    if (this.mode !== 'detail') return;
    this.show(this.activeDay, false);
    this.callbacks.onDetailClose();
  }
  stepDetail(delta) { this.show(this.adjacent(delta), this.mode === 'detail', true); }
  openActiveDay() { if (this.mode === 'gallery') this.openDetail(this.activeDay); }
  goToDay(day) { if (this.mode !== 'intro') this.show(day, this.mode === 'detail', true); }
  stepByDays(delta) { this.show(stepDayByDays(this.activeDay, delta), this.mode === 'detail', true); }
  stepByMonths(delta) { this.show(stepDayByMonths(this.activeDay, delta), this.mode === 'detail', true); }
  getPaintingScreenRect() { return (this.frame.querySelector('img') || this.frame).getBoundingClientRect(); }
  setPaused(value) { this.paused = value; }
  reloadChangedDays(days) {
    if (this.mode !== 'intro' && days.includes(this.activeDay)) this.show(this.activeDay, this.mode === 'detail');
  }
}
