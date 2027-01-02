import { PhotoStars } from "./photo-stars.js?v=44";
import { GALLERY_CONFIG, formatDayInfo } from './config.js?v=42';

/**
 * Controlador del anillo punteado del loader y de los elementos HUD de 365Fotos.es
 */
export class GalleryUI {
  constructor(audioEngine, callbacks = {}) {
    this.audio = audioEngine;
    this.callbacks = callbacks;

    this.loaderOverlay = document.getElementById('loader-overlay');
    this.starfieldCanvas = document.getElementById('starfield-canvas');
    this.photoStars = new PhotoStars(GALLERY_CONFIG.year, GALLERY_CONFIG.totalDays);
    this.introOverlay = document.getElementById('intro-overlay');
    this.introEnterBtn = document.getElementById('intro-enter-btn');
    this.siteLogo = document.getElementById('site-logo');

    this.minimapBtn = document.getElementById('minimap');
    this.roomBtn = document.getElementById('room-toggle');
    this.minimapPulseRing = document.getElementById('minimap-pulse-ring');
    this.minimapBadgeL1 = this.minimapBtn.querySelector('.badge-l1');
    this.minimapBadgeL2 = this.minimapBtn.querySelector('.badge-l2');
    this.minimapMarker = document.getElementById('minimap-marker');
    this.minimapCone = document.getElementById('minimap-cone');

    this.dayOpenBtn = document.getElementById('day-open');
    this.dayDigitsEl = document.getElementById('day-digits');
    this.counterDateWhisper = document.getElementById('counter-date-whisper');
    this.navFirstDayBtn = document.getElementById('nav-first-day');
    this.navPrevMonthBtn = document.getElementById('nav-prev-month');
    this.navPrevDayBtn = document.getElementById('nav-prev-day');
    this.navNextDayBtn = document.getElementById('nav-next-day');
    this.navNextMonthBtn = document.getElementById('nav-next-month');
    this.audioToggleBtn = document.getElementById('audio-toggle');

    this.detailUi = document.getElementById('detail-ui');
    this.dpLabelInner = this.detailUi.querySelector('.dp-label-inner');
    this.dpDayEl = this.detailUi.querySelector('.dp-label-day');
    this.dpDateEl = this.detailUi.querySelector('.dp-label-date');
    this.dpPrevBtn = this.detailUi.querySelector('.dp-nav.prev');
    this.dpNextBtn = this.detailUi.querySelector('.dp-nav.next');
    this.dpCloseBtn = this.detailUi.querySelector('.dp-close-btn');
    this.dpCursorEl = this.detailUi.querySelector('.dp-cursor');
    this.dpCaptionEl = this.detailUi.querySelector('.dp-caption');
    this.dpShareBtn = this.detailUi.querySelector('.dp-enviar');
    this.introYearsEl = document.getElementById('intro-years');

    this.topdownUi = document.getElementById('topdown-ui');
    this.tdlTextWrap = document.getElementById('tdl-text-wrap');
    this.tdlBarRow = this.topdownUi.querySelector('.tdl-bar-row');
    this.tdlBarFill = document.getElementById('tdl-bar-fill');
    this.tdlPercent = document.getElementById('tdl-percent');
    this.topdownCloseBtn = this.topdownUi.querySelector('.topdown-close-btn');
    this.topdownHoverPill = document.getElementById('topdown-hover-pill');

    this.loaderRaf = null;
    this.lastCounterText = '';
    this.topdownPromptShown = false;

    this.initCounter('1');
    this.bindEvents();
    this.bindContemplation();
  }

  bindContemplation() {
    let timer;
    const body = document.body;
    this.wake = (event) => {
      // El primer toque recupera la interfaz sin abrir el cuadro bajo el dedo.
      if (event?.type === 'pointerdown' && body.classList.contains('contemplating')) {
        // En la sala completa ese mismo gesto ya puede girar la mirada.
        if (body.classList.contains('room-view')) event.wokeInterface = true;
        else event.stopPropagation();
      }
      body.classList.remove('contemplating');
      clearTimeout(timer);
      if (!body.classList.contains('hud-visible')) return;
      timer = setTimeout(() => {
        if (body.classList.contains('hud-visible') &&
            !document.querySelector('dialog[open], #calendar.is-open, #topdown-ui.is-active, #photo-viewer:not([hidden]), #proyecto:not([hidden]), button:focus-visible, a:focus-visible')) {
          body.classList.add('contemplating');
        }
      }, 5000);
    };
    for (const event of ['pointermove', 'pointerdown', 'pointerup', 'wheel', 'keydown', 'keyup', 'focusin', 'focusout']) {
      window.addEventListener(event, this.wake, { passive: true, capture: true });
    }
  }

  /** Enlaces discretos a cada año en la portada (solo si hay más de uno). */
  setYears(years = [], currentYear) {
    if (!this.introYearsEl) return;
    if (years.length < 2) {
      this.introYearsEl.hidden = true;
      return;
    }
    this.introYearsEl.innerHTML = '';
    for (const y of years) {
      const a = document.createElement('a');
      a.href = `/${y}`;
      a.textContent = String(y);
      if (y === currentYear) a.setAttribute('aria-current', 'page');
      this.introYearsEl.appendChild(a);
    }
    this.introYearsEl.hidden = false;
  }

  /** Cambia un momento el texto del botón de compartir (p. ej. "Enlace copiado"). */
  flashShareLabel(text) {
    if (!this.dpShareBtn) return;
    clearTimeout(this.shareLabelTimer);
    this.dpShareBtn.textContent = text;
    this.shareLabelTimer = setTimeout(() => {
      this.dpShareBtn.textContent = 'Compartir';
    }, 1800);
  }

  setCaption(text) {
    if (!this.dpCaptionEl) return;
    this.dpCaptionEl.textContent = text || '';
    this.dpCaptionEl.hidden = !text;
  }

  startStarfieldAnimation() {
    cancelAnimationFrame(this.loaderRaf);
    const canvas = this.starfieldCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const ringStars = [];
    const ringCount = 620;
    for (let i = 0; i < ringCount; i++) {
      const angle = (i / ringCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.08;
      const spread = (Math.random() - 0.5) * 95;
      ringStars.push({
        angle,
        spread,
        size: 0.7 + Math.random() * 1.4,
        phase: Math.random() * Math.PI * 2,
        speed: 0.0014 + Math.random() * 0.0018,
        baseAlpha: 0.22 + Math.random() * 0.55
      });
    }

    const skyStars = [];
    const skyCount = 260;
    for (let i = 0; i < skyCount; i++) {
      skyStars.push({
        nx: Math.random(),
        ny: Math.random(),
        size: 0.6 + Math.random() * 1.3,
        phase: Math.random() * Math.PI * 2,
        speed: 0.001 + Math.random() * 0.002,
        baseAlpha: 0.12 + Math.random() * 0.45
      });
    }

    const render = (t) => {
      this.loaderRaf = requestAnimationFrame(render);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      // Avance en perspectiva con paralaje hasta que se disuelve la portada.
      const progress = this.flightStart == null ? 0 : Math.min(1, Math.max(0, (t - this.flightStart) / 1800));
      const travel = progress * progress * 0.98;
      // Estrellas repartidas por todo el cielo
      for (const s of skyStars) {
        const twinkle = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(t * s.speed + s.phase));
        const alpha = s.baseAlpha * twinkle;
        ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
        const zoom = 1 / (1 - travel * (0.25 + 0.74 * s.baseAlpha / 0.57));
        const size = s.size * Math.sqrt(zoom);
        ctx.fillRect((0.5 + (s.nx - 0.5) * zoom) * w, (0.5 + (s.ny - 0.5) * zoom) * h, size, size);
      }

      // Anillo principal de estrellas centelleantes
      const cx = w / 2;
      const cy = h / 2;
      const minDim = Math.min(w, h);
      const baseR = minDim * 0.40;
      const spreadScale = minDim * 0.0014;
      for (const d of ringStars) {
        const a = d.angle + t * 0.000035;
        const zoom = 1 / (1 - travel * (0.85 + d.spread * 0.003));
        const r = (baseR + d.spread * spreadScale) * zoom;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * d.speed + d.phase));
        const alpha = d.baseAlpha * twinkle;
        ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
        ctx.fillRect(x, y, d.size * zoom, d.size * zoom);
      }

      this.photoStars.draw(ctx, w, h, t, travel);
      ctx.restore();
    };

    this.loaderRaf = requestAnimationFrame(render);
  }

  blurIfFocusedInside(container) {
    if (!container) return;
    const active = document.activeElement;
    if (active && typeof active.blur === 'function' && container.contains(active)) {
      active.blur();
    }
  }

  playIntroSequence() {
    this.loaderOverlay.classList.add('is-hidden');
    this.introOverlay.inert = false;
    this.introOverlay.setAttribute('aria-hidden', 'false');
    this.introOverlay.classList.remove('is-hidden');
    clearTimeout(this.hudTimer);
    document.body.classList.remove('hud-visible');
    this.flightStart = null;
    this.wake();
    // Repite la aparición lenta de la marca cada vez que se vuelve a la portada
    this.introOverlay.classList.remove('is-playing');
    void this.introOverlay.offsetWidth;
    this.introOverlay.classList.add('is-playing');
    document.getElementById('cine-veil')?.classList.add('is-lifted');
    this.startStarfieldAnimation();
  }

  enterGallery() {
    this.audio.playEffect('click');
    this.audio.startAmbient();

    this.blurIfFocusedInside(this.introOverlay);
    this.introOverlay.inert = true;
    this.introOverlay.setAttribute('aria-hidden', 'true');
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) this.flightStart = performance.now();
    this.introOverlay.classList.add('is-hidden');
    // El HUD aparece cuando la cámara ya ha entrado en la sala
    clearTimeout(this.hudTimer);
    this.hudTimer = setTimeout(() => {
      document.body.classList.add('hud-visible');
      this.wake();
    }, 1500);

    setTimeout(() => {
      if (this.introOverlay.classList.contains('is-hidden')) {
        cancelAnimationFrame(this.loaderRaf);
      }
    }, 2700);

    this.callbacks.onEnterGallery?.();
  }

  bindEvents() {
    this.introEnterBtn.addEventListener('click', () => {
      this.enterGallery();
    });

    this.siteLogo.addEventListener('click', () => {
      this.audio.playEffect('click');
      this.hideDetail();
      this.hideTopDown();
      this.callbacks.onReturnToIntro?.();
      this.playIntroSequence();
    });

    this.minimapBtn.addEventListener('mouseenter', () => {
      this.audio.playEffect('hover');
    });

    this.minimapBtn.addEventListener('click', () => {
      this.audio.playEffect('attention');
      this.triggerMinimapPulse();
      this.callbacks.onToggleTopDown?.();
    });

    this.roomBtn?.addEventListener('click', () => {
      this.audio.playEffect('click');
      this.callbacks.onToggleRoom?.();
    });

    this.audioToggleBtn.addEventListener('click', () => {
      const active = this.audio.toggleMute();
      this.audioToggleBtn.classList.toggle('eq-on', active);
      this.audioToggleBtn.setAttribute('aria-label', active ? 'Silenciar' : 'Activar sonido');
    });

    this.dpPrevBtn.addEventListener('click', () => {
      this.audio.playEffect('click');
      this.callbacks.onDetailPrev?.();
    });

    this.dpNextBtn.addEventListener('click', () => {
      this.audio.playEffect('click');
      this.callbacks.onDetailNext?.();
    });

    this.dpShareBtn?.addEventListener('click', () => {
      this.audio.playEffect('click');
      this.callbacks.onShare?.();
    });

    this.dpCloseBtn.addEventListener('click', () => {
      this.audio.playEffect('click');
      this.callbacks.onDetailClose?.();
    });

    this.topdownCloseBtn.addEventListener('click', () => {
      this.audio.playEffect('click');
      this.callbacks.onTopDownClose?.();
    });

    this.dayOpenBtn?.addEventListener('click', () => {
      this.audio.playEffect('click');
      this.callbacks.onOpenDay?.();
    });

    this.navFirstDayBtn?.addEventListener('click', () => {
      this.audio.playEffect('click');
      this.callbacks.onFirstDay?.();
    });

    this.navPrevMonthBtn?.addEventListener('click', () => {
      this.audio.playEffect('click');
      this.callbacks.onStepMonth?.(-1);
    });

    this.navPrevDayBtn?.addEventListener('click', () => {
      this.audio.playEffect('click');
      this.callbacks.onStepDay?.(-1);
    });

    this.navNextDayBtn?.addEventListener('click', () => {
      this.audio.playEffect('click');
      this.callbacks.onStepDay?.(1);
    });

    this.navNextMonthBtn?.addEventListener('click', () => {
      this.audio.playEffect('click');
      this.callbacks.onStepMonth?.(1);
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.detailUi.classList.contains('is-active')) return;
      this.dpCursorEl.style.left = `${e.clientX}px`;
      this.dpCursorEl.style.top = `${e.clientY}px`;
      const overButton = Boolean(e.target.closest('button'));
      this.dpCursorEl.classList.toggle('is-visible', !overButton);
    });
  }

  initCounter(text) {
    this.lastCounterText = text;
    this.dayDigitsEl.innerHTML = '';
    for (const ch of text) {
      const slot = document.createElement('span');
      slot.className = 'digit-slot';
      const roller = document.createElement('span');
      roller.className = 'digit-roller';
      for (let d = 0; d <= 9; d++) {
        const s = document.createElement('span');
        s.textContent = String(d);
        roller.appendChild(s);
      }
      roller.style.transform = `translateY(${-Number(ch) * 20}px)`;
      slot.appendChild(roller);
      this.dayDigitsEl.appendChild(slot);
    }
  }

  showDateWhisper(dayIndex, persistent = false) {
    if (!this.counterDateWhisper) return;
    const info = formatDayInfo(dayIndex);
    this.counterDateWhisper.textContent = info.dateLabel;
    this.counterDateWhisper.classList.add('is-visible');
    clearTimeout(this.whisperTimer);
    if (!persistent) {
      this.whisperTimer = setTimeout(() => {
        this.counterDateWhisper.classList.remove('is-visible');
      }, 1700);
    }
  }

  hideDateWhisper() {
    clearTimeout(this.whisperTimer);
    this.counterDateWhisper?.classList.remove('is-visible');
  }

  updateDayCounter(dayIndex, showDateHint = false) {
    const str = String(dayIndex);
    if (showDateHint) {
      this.showDateWhisper(dayIndex, this.topdownUi.classList.contains('is-active'));
    }
    if (str === this.lastCounterText) return;
    this.dayOpenBtn?.setAttribute('aria-label', `Abrir la foto del día ${str}`);

    if (str.length !== this.lastCounterText.length) {
      this.initCounter(str);
      return;
    }

    this.lastCounterText = str;
    const rollers = this.dayDigitsEl.querySelectorAll('.digit-roller');
    [...str].forEach((ch, idx) => {
      const roller = rollers[idx];
      if (roller) {
        roller.style.transform = `translateY(${-Number(ch) * 20}px)`;
      }
    });
  }

  updateMinimap({ normX, normZ, yaw }) {
    const mapRadius = 45;
    const mx = 74 + normX * mapRadius;
    const mz = 74 + normZ * mapRadius;
    this.minimapMarker.setAttribute('transform', `translate(${mx.toFixed(2)}, ${mz.toFixed(2)})`);

    // yaw = 0 apunta hacia -Z (arriba en SVG = 0 deg), yaw positivo rota antihorario
    const deg = (-yaw * 180) / Math.PI;
    this.minimapCone.setAttribute('transform', `rotate(${deg.toFixed(1)})`);
  }

  showDetail(dayIndex, isStep = false, caption = '') {
    const info = formatDayInfo(dayIndex);

    if (isStep && this.detailUi.classList.contains('is-active')) {
      this.dpLabelInner.classList.add('is-switching');
      clearTimeout(this.labelSwitchTimer);
      this.labelSwitchTimer = setTimeout(() => {
        this.dpDayEl.textContent = info.dayLabel;
        this.dpDateEl.textContent = info.dateLabel;
        this.setCaption(caption);
        this.dpLabelInner.classList.remove('is-switching');
      }, 150);
      return;
    }

    this.dpLabelInner.classList.remove('is-switching');
    this.dpDayEl.textContent = info.dayLabel;
    this.dpDateEl.textContent = info.dateLabel;
    this.setCaption(caption);
    this.detailUi.inert = false;
    this.detailUi.classList.add('is-active');
    this.detailUi.setAttribute('aria-hidden', 'false');
  }

  hideDetail() {
    this.blurIfFocusedInside(this.detailUi);
    this.detailUi.inert = true;
    this.detailUi.classList.remove('is-active');
    this.detailUi.setAttribute('aria-hidden', 'true');
    this.dpCursorEl.classList.remove('is-visible');
  }

  setRoomView(active) {
    document.body.classList.toggle('room-view', active);
    const label = active ? 'Volver al día de hoy' : 'Ver toda la sala';
    this.roomBtn?.setAttribute('aria-label', label);
    this.roomBtn?.setAttribute('title', label);
  }

  triggerMinimapPulse() {
    if (!this.minimapPulseRing) return;
    this.minimapPulseRing.classList.remove('is-pulsing');
    // Forzar reinicio de animación SVG
    void this.minimapPulseRing.getBoundingClientRect();
    this.minimapPulseRing.classList.add('is-pulsing');
  }

  setTopDownRadius(radiusPx) {
    if (!radiusPx || !this.topdownUi) return;
    this.topdownUi.style.setProperty('--td-r', `${radiusPx.toFixed(1)}px`);
  }

  showTopDown(initialPercent = 0, radiusPx = null) {
    clearTimeout(this.topdownRevealTimer);
    clearTimeout(this.topdownTextTimer);
    if (radiusPx) this.setTopDownRadius(radiusPx);

    this.topdownPromptShown = false;
    this.latestTopDownPercent = initialPercent;
    this.tdlTextWrap.innerHTML = '';
    this.tdlPercent.classList.remove('is-done');
    this.tdlBarRow?.classList.remove('is-done', 'is-revealed');
    this.topdownCloseBtn?.classList.remove('is-revealed');

    this.minimapBtn.classList.add('is-topdown');
    if (this.minimapBadgeL1) this.minimapBadgeL1.textContent = 'VOLVER';
    if (this.minimapBadgeL2) this.minimapBadgeL2.textContent = 'GALERÍA';

    this.topdownUi.inert = false;
    this.topdownUi.classList.add('is-active');
    this.topdownUi.setAttribute('aria-hidden', 'false');
    this.updateTopDownProgress(initialPercent);

    // Coreografía escalonada: dejar ver el despegue 3D y luego abrir línea, texto y X
    this.topdownRevealTimer = setTimeout(() => {
      if (!this.topdownUi.classList.contains('is-active')) return;
      this.tdlBarRow?.classList.add('is-revealed');
      this.topdownCloseBtn?.classList.add('is-revealed');
      this.tryRevealTopDownPrompt();
    }, 520);
  }

  updateTopDownProgress(percent) {
    const pct = Math.max(0, Math.min(100, Math.round(percent)));
    this.latestTopDownPercent = pct;
    this.tdlBarFill.style.transform = `scaleX(${(pct / 100).toFixed(4)})`;
    this.tdlPercent.textContent = `${pct}%`;

    if (pct >= 100) {
      this.tryRevealTopDownPrompt();
    }
  }

  tryRevealTopDownPrompt() {
    if (
      this.topdownPromptShown ||
      this.latestTopDownPercent < 100 ||
      !this.tdlBarRow?.classList.contains('is-revealed')
    ) {
      return;
    }
    this.topdownPromptShown = true;
    this.topdownTextTimer = setTimeout(() => {
      if (!this.topdownUi.classList.contains('is-active')) return;
      this.tdlPercent.classList.add('is-done');
      this.tdlBarRow?.classList.add('is-done');
      this.revealTopDownPrompt('Encuentra el día que quieres ver.');
    }, 280);
  }

  revealTopDownPrompt(message) {
    this.tdlTextWrap.innerHTML = '';
    const chars = [...message];
    chars.forEach((char, idx) => {
      const span = document.createElement('span');
      span.className = 'tdl-char';
      span.textContent = char === ' ' ? '\u00A0' : char;
      this.tdlTextWrap.appendChild(span);
      setTimeout(() => {
        span.classList.add('is-visible');
      }, 30 + idx * 18);
    });
  }

  hideTopDown() {
    clearTimeout(this.topdownRevealTimer);
    clearTimeout(this.topdownTextTimer);
    this.tdlBarRow?.classList.remove('is-revealed');
    this.topdownCloseBtn?.classList.remove('is-revealed');
    this.blurIfFocusedInside(this.topdownUi);
    this.topdownUi.inert = true;
    this.topdownUi.classList.remove('is-active');
    this.topdownUi.setAttribute('aria-hidden', 'true');

    this.minimapBtn.classList.remove('is-topdown');
    if (this.minimapBadgeL1) this.minimapBadgeL1.textContent = 'VISTA';
    if (this.minimapBadgeL2) this.minimapBadgeL2.textContent = 'CENITAL';

    this.hideDateWhisper();
    this.updateTopDownHover(null);
  }

  updateTopDownHover(hoverInfo) {
    if (!hoverInfo) {
      this.topdownHoverPill.classList.remove('is-visible');
      return;
    }
    this.topdownHoverPill.textContent = hoverInfo.info.fullLabel;
    this.topdownHoverPill.style.left = `${hoverInfo.x}px`;
    this.topdownHoverPill.style.top = `${hoverInfo.y}px`;
    this.topdownHoverPill.classList.add('is-visible');
  }
}
