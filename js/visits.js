import { formatDayInfo } from './config.js?v=42';
import { openCards } from './cards.js?v=56';
import { loadSale, openSale } from './sale.js?v=5';

export function birthday(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return 1 + (date - Date.UTC(year, 0, 1)) / 86400000;
}

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

export function visitHistory(year, catalog) {
  const prefix = '365fotos:' + year + ':';
  const published = () => Array.from({ length: catalog.total }, (_, i) => i + 1).filter(d => catalog.hasPhoto(d));
  const snapshot = () => Object.fromEntries(published().map(d => [d,
    catalog.manifest.publishedByDay?.[d] || catalog.getImageUrlForDay(d)]));
  const previous = read(prefix + 'visit', null);
  const favorites = new Set(read(prefix + 'favorites', []));
  let last = read(prefix + 'last', null);
  const earlier = last;
  function remember() {
    if (catalog.manifest.updatedAt || published().length) save(prefix + 'visit', snapshot());
  }
  remember();
  return {
    published, favorites, remember,
    newDays() {
      const current = snapshot();
      return previous ? published().filter(d => previous[d] !== current[d]) : [];
    },
    resume() { return [earlier, last].find(d => d && catalog.hasPhoto(d)); },
    mark(day) {
      if (!catalog.hasPhoto(day)) return;
      last = day;
      save(prefix + 'last', day);
    },
    toggle(day) {
      if (!catalog.hasPhoto(day)) return false;
      if (favorites.has(day)) favorites.delete(day);
      else favorites.add(day);
      return save(prefix + 'favorites', [...favorites]);
    }
  };
}

async function changeAlerts(button, notice) {
  if (!('Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator)) {
    notice.textContent = 'Este navegador no ofrece avisos. En iPhone, abre la web desde la pantalla de inicio.';
    return;
  }
  button.disabled = true;
  try {
    if (Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted') {
      throw new Error('Los avisos están bloqueados en los ajustes del navegador.');
    }
    const registration = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    const remove = Boolean(subscription);
    if (!subscription) {
      const { key } = await (await fetch('/api/avisos')).json();
      const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
      subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
    }
    try {
      const res = await fetch('/api/avisos', { method: remove ? 'DELETE' : 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: subscription.endpoint }) });
      if (!res.ok) throw new Error((await res.json()).error);
    } catch (error) {
      if (!remove) await subscription.unsubscribe();
      throw error;
    }
    if (remove) await subscription.unsubscribe();
    button.textContent = remove ? 'Activar avisos' : 'Desactivar avisos';
    notice.textContent = remove ? 'Avisos desactivados.' : 'Te avisaremos cuando se publique una foto.';
  } catch (error) {
    notice.textContent = error.message || 'No se pudieron cambiar los avisos.';
  } finally { button.disabled = false; }
}

export function initVisits({ wall, year, catalog, current, openDay, linkShare, refresh, finale }) {
  const el = key => document.getElementById('visit-' + key);
  const dialog = el('dialog');
  const history = visitHistory(year, catalog);
  const label = d => formatDayInfo(d).fullLabel;
  const scroll = dialog.querySelector('.pj-scroll');
  let hideTimer;
  function close() {
    clearTimeout(hideTimer);
    dialog.classList.remove('is-open');
    dialog.close();
  }
  function dismiss() {
    if (!dialog.open || hideTimer) return;
    dialog.classList.remove('is-open');
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) close();
    else hideTimer = setTimeout(close, 900);
  }
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    dismiss();
  });
  const go = d => { close(); openDay(d); };
  const message = el('notice');
  const heart = el('heart');
  const launcher = el('open');
  const hud = el('hud');
  const end = el('end');
  const list = el('photos');
  let previousMode = '';
  const buy = document.querySelector('.dp-buy');
  let forSale = new Set();
  const buyState = day => { buy.hidden = !forSale.has(day) || !catalog.hasPhoto(day); };
  const updateSale = () => loadSale(year).then(days => { forSale = days; buyState(current()); });
  buy.onclick = () => {
    const day = current();
    openSale({ year, day, crop: catalog.getImageUrlForDay(day), ...fromWall(day) });
  };
  // Compartir y Comprar sacan la foto de su cuadro en la sala
  const fromWall = day => ({ wallRect: () => wall?.rect(day), cover: covered => wall?.cover(covered) });
  function heartState(day) {
    const active = history.favorites.has(day);
    heart.hidden = !catalog.hasPhoto(day);
    heart.setAttribute('aria-pressed', String(active));
    heart.setAttribute('aria-label', active ? 'Quitar de favoritos' : 'Guardar en favoritos');
    heart.textContent = active ? '♥' : '♡';
  }
  function showList(mode) {
    previousMode = mode;
    const days = mode === 'new' ? history.newDays() : history.published().filter(d => history.favorites.has(d));
    list.replaceChildren();
    el('list-title').textContent = mode === 'new' ? 'Desde tu última visita' : 'Favoritos de este dispositivo';
    for (const day of days.reverse()) {
      const btn = document.createElement('button');
      const img = new Image();
      img.loading = 'lazy';
      img.alt = '';
      img.src = catalog.getThumbUrlForDay(day) || catalog.getImageUrlForDay(day);
      btn.append(img, formatDayInfo(day).dateLabel);
      btn.title = label(day);
      btn.onclick = () => go(day);
      list.appendChild(btn);
    }
    if (!days.length) list.textContent = mode === 'new' ? 'Estás al día.' : 'Pulsa el corazón de una foto para guardarla aquí.';
  }
  function update() {
    const days = history.published();
    const count = history.newDays().length;
    const resume = history.resume();
    el('new').textContent = 'Novedades · ' + count;
    hud.textContent = launcher.textContent = count ? 'Mi visita · ' + count : 'Mi visita';
    el('favorites').textContent = 'Favoritos · ' + days.filter(day => history.favorites.has(day)).length;
    el('resume').hidden = !resume;
    if (resume) el('resume').textContent = 'Continuar · ' + label(resume);
    el('random').disabled = !days.length;
    const unlocked = days.length === catalog.total;
    end.hidden = el('finale').hidden = !unlocked;
    el('year').textContent = year + ' · ' + days.length + ' / ' + catalog.total;
    if (previousMode && dialog.open) showList(previousMode);
    heartState(current());
    updateSale();
    history.remember();
  }
  el('new').onclick = () => showList('new');
  el('favorites').onclick = () => showList('favorites');
  el('resume').onclick = () => go(history.resume());
  el('random').onclick = () => {
    const all = history.published();
    const choices = all.length > 1 ? all.filter(d => d !== current()) : all;
    if (choices.length) go(choices[Math.floor(Math.random() * choices.length)]);
  };
  el('birthday').onsubmit = e => {
    e.preventDefault();
    const d = birthday(year, Number(el('month').value), Number(el('day').value));
    if (!d) message.textContent = 'Esa fecha no existe en ' + year + '.';
    else if (!catalog.hasPhoto(d)) message.textContent = 'Todavía no hay foto para el ' + formatDayInfo(d).dateLabel + '.';
    else go(d);
  };
  for (let m = 1; m <= 12; m++) {
    const name = new Date(2028, m - 1, 1).toLocaleString('es-ES', { month: 'long' });
    el('month').add(new Option(name, m));
  }
  heart.onclick = () => {
    const day = current();
    if (!history.toggle(day)) window.alert('El navegador no permite guardar favoritos. Solo estarán disponibles en esta pestaña.');
    heartState(day);
    update();
  };
  el('alerts').onclick = () => changeAlerts(el('alerts'), el('alert-status'));
  dialog.addEventListener('keydown', e => e.stopPropagation());
  el('close').onclick = dismiss;
  hud.hidden = false;
  hud.onclick = launcher.onclick = async () => {
    hideTimer = null;
    message.textContent = '';
    previousMode = '';
    list.replaceChildren();
    el('list-title').textContent = '';
    dialog.showModal();
    update();
    scroll.scrollTop = 0;
    void dialog.offsetWidth;
    requestAnimationFrame(() => {
      if (!dialog.open || hideTimer) return;
      dialog.classList.add('is-open');
      el('close').focus({ preventScroll: true });
    });
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration().then(r => r?.pushManager?.getSubscription()).then(sub => {
        el('alerts').textContent = sub ? 'Desactivar avisos' : 'Activar avisos';
      }).catch(() => {});
    }
    await refresh();
    update();
  };
  end.onclick = el('finale').onclick = () => {
    if (dialog.open) close();
    if (history.published().length === catalog.total) finale();
  };
  update();
  return {
    update,
    detail(day) { history.mark(day); heartState(day); buyState(day); },
    share(day) {
      openCards({ year, day, src: catalog.getImageUrlForDay(day), link: location.origin + '/' + year + '/' + day, onLink: () => linkShare(day), ...fromWall(day) });
    }
  };
}
