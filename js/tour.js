import { formatDayInfo } from './config.js?v=42';

export function tourDays(textures, year, route, month) {
  const picks = new Set(textures.manifest.tourDays || []);
  const days = [];
  for (let d = 1; d <= textures.total; d++) {
    if (!textures.hasPhoto(d)) continue;
    if (route === 'author' && !picks.has(d)) continue;
    if (route === 'month' && new Date(Date.UTC(year, 0, d)).getUTCMonth() !== month) continue;
    days.push(d);
  }
  if (route === 'week') return days.filter(day => day > days[days.length - 1] - 7);
  if (route === 'random') {
    for (let i = days.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [days[i], days[j]] = [days[j], days[i]];
    }
  }
  return days;
}

export function initTour(gallery, textures, year, refresh) {
  const el = name => document.getElementById('tour-' + name);
  const dialog = document.getElementById('tour');
  const route = el('route'), month = el('month'), speed = el('speed');
  const form = el('form'), bar = el('bar'), toggle = el('toggle');
  const submit = form.querySelector('[type=submit]');
  const names = new Intl.DateTimeFormat('es-ES', { month: 'long', timeZone: 'UTC' });
  for (let i = 0; i < 12; i++) {
    const name = names.format(Date.UTC(year, i, 1));
    month.add(new Option(name[0].toUpperCase() + name.slice(1), i));
  }

  let days = [], index = 0, paused = false, frame, hideTimer, remaining, last;
  const selection = () => tourDays(textures, year, route.value, Number(month.value));
  function preview() {
    month.parentElement.hidden = route.value !== 'month';
    const list = selection();
    submit.disabled = !list.length;
    const count = list.length === 1 ? '1 fotografía' : list.length + ' fotografías';
    el('count').textContent = list.length
      ? count + ' · ' + (route.value === 'week' ? 'hasta el ' + formatDayInfo(list.at(-1)).dateLabel + ' de ' : '') + year
      : route.value === 'author' ? 'El autor aún no ha seleccionado fotografías.' : 'Todavía no hay fotos publicadas en este recorrido.';
  }
  form.addEventListener('change', preview);
  el('open').onclick = async () => {
    if (gallery.mode !== 'gallery' || dialog.open || gallery.isFlightControlled) return;
    gallery.keys.clear();
    gallery.isDragging = false;
    month.value = new Date(Date.UTC(year, 0, gallery.activeDay)).getUTCMonth();
    dialog.showModal();
    // Una entrada desde un enlace puede seguir viajando hacia su foto.
    if (gallery.isTransitioning) gallery.killActiveTween();
    preview();
    await refresh();
    if (dialog.open && !gallery.touring) preview();
  };

  function showBar() {
    if (!gallery.touring) return;
    dialog.classList.remove('quiet');
    clearTimeout(hideTimer);
    if (!paused) hideTimer = setTimeout(() => dialog.classList.add('quiet'), 3400);
  }

  function finish() {
    clearTimeout(hideTimer);
    cancelAnimationFrame(frame);
    if (gallery.touring) {
      gallery.touring = false;
      gallery.closeDetail();
    }
    dialog.close();
    dialog.classList.remove('quiet', 'playing');
    document.body.classList.remove('tour-playing');
    form.hidden = false;
    bar.hidden = true;
  }

  function updatePause() {
    toggle.textContent = paused ? 'Reanudar' : 'Pausar';
    gallery.activeCamTween?.paused(paused || document.hidden);
    last = performance.now();
    showBar();
  }

  function move(to) {
    index = (to + days.length) % days.length;
    while (days.length && !textures.hasPhoto(days[index])) {
      days.splice(index, 1);
      if (index >= days.length) index = 0;
    }
    if (!days.length) return finish();
    const day = days[index];
    const distance = Math.abs(day - gallery.activeDay);
    const gap = Math.min(distance, textures.total - distance);
    const duration = gallery.reducedMotion.matches ? 0 :
      Math.min(5, 1.4 + Math.sqrt(gap) * 0.35) * Math.sqrt(Number(speed.value) / 7);
    gallery.openDetail(day, false, paused ? 0 : duration);
    const next = days[(index + 1) % days.length];
    if (days.length > 1) gallery.ensureDayLoaded(next);
    el('position').textContent = formatDayInfo(day).dateLabel + '  ·  ' + (index + 1) + ' / ' + days.length;
    remaining = Number(speed.value) * 1000;
    last = performance.now();
  }

  // El tiempo de observación empieza cuando la cámara y la textura están listas.
  function tick(now) {
    if (!gallery.touring) return;
    if (!textures.hasPhoto(days[index])) move(index);
    if (!gallery.touring) return;
    if (!paused && !document.hidden && !gallery.isTransitioning) {
      // Un salto largo puede expulsar la textura del conjunto de máxima calidad.
      if (!gallery.isDayReady(days[index])) {
        gallery.ensureDayLoaded(days[index]);
        last = now;
      }
      remaining -= Math.max(0, now - last);
      if (remaining <= 0) {
        if (index + 1 === days.length && !el('loop').checked) return finish();
        move(index + 1);
      }
    }
    last = now;
    if (gallery.touring) frame = requestAnimationFrame(tick);
  }

  form.onsubmit = event => {
    event.preventDefault();
    days = selection();
    if (!days.length) return preview();
    gallery.touring = true;
    paused = false;
    form.hidden = true;
    bar.hidden = false;
    dialog.classList.add('playing');
    document.body.classList.add('tour-playing');
    el('prev').disabled = el('next').disabled = days.length === 1;
    toggle.textContent = 'Pausar';
    toggle.focus();
    move(0);
    showBar();
    if (gallery.touring) frame = requestAnimationFrame(tick);
  };
  toggle.onclick = () => { paused = !paused; updatePause(); };
  el('prev').onclick = () => move(index - 1);
  el('next').onclick = () => move(index + 1);
  el('stop').onclick = form.querySelector('.tour-close').onclick = finish;
  dialog.oncancel = event => { event.preventDefault(); finish(); };
  dialog.addEventListener('pointermove', showBar);
  dialog.addEventListener('pointerdown', showBar);
  dialog.addEventListener('focusin', showBar);
  dialog.addEventListener('keydown', event => {
    event.stopPropagation();
    if (!gallery.touring) return;
    showBar();
    if (event.code === 'ArrowLeft') el('prev').click();
    else if (event.code === 'ArrowRight') el('next').click();
    else if (event.code === 'Space') toggle.click();
    else return;
    event.preventDefault();
  });
  document.addEventListener('visibilitychange', () => {
    if (gallery.touring) updatePause();
  });
  // Si se pierde WebGL, el mismo paseo continúa en la sala 2D.
  return nextGallery => { gallery = nextGallery; };
}
