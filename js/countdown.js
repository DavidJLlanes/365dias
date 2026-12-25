import { readBoot } from './config.js?v=42';

/**
 * Cuenta atrás de la portada hasta el estreno: las 00:00 del 1 de enero de 2027 en España.
 * El bloque nace oculto en index.html; a partir de esa hora no vuelve a mostrarse.
 * Mientras tanto «Entrar» y «Mi visita» están desactivados, salvo con la sesión de /admin
 * (el servidor lo indica en «opening» y además cierra los enlaces directos).
 */
const OPENING = Date.UTC(2026, 11, 31, 23); // medianoche peninsular (UTC+1)

const root = document.getElementById('countdown');
const units = [
  ['days', 86400, Infinity, 'día', 'días'],
  ['hours', 3600, 24, 'hora', 'horas'],
  ['minutes', 60, 60, 'min', 'min'],
  ['seconds', 1, 60, 'seg', 'seg']
].map(([name, size, wrap, one, many]) => {
  const cell = root?.querySelector(`[data-unit="${name}"]`);
  return { size, wrap, one, many, value: cell?.querySelector('b'), label: cell?.querySelector('span'), shown: -1 };
});

const { opening } = readBoot();
const doors = ['intro-enter-btn', 'visit-open'].map(id => document.getElementById(id)).filter(Boolean);

function lock(closed) {
  for (const button of doors) button.disabled = closed;
  // Los mandos de la sala están detrás de la portada: que tampoco se alcancen con el tabulador
  for (const id of ['minimap', 'day-counter', 'site-logo']) document.getElementById(id).inert = closed;
}

/** Pinta lo que falta y devuelve false cuando ya ha llegado la hora. */
function paint() {
  const left = Math.ceil((OPENING - Date.now()) / 1000);
  if (left <= 0) return false;
  for (const unit of units) {
    const n = Math.floor(left / unit.size) % unit.wrap;
    if (n === unit.shown) continue;
    unit.shown = n;
    unit.value.textContent = unit.wrap === Infinity ? n : String(n).padStart(2, '0');
    unit.label.textContent = n === 1 ? unit.one : unit.many;
  }
  return true;
}

/** Se desvanece y cede su hueco, sin que la portada dé un salto. */
async function leave() {
  const { height } = root.getBoundingClientRect();
  const gap = parseFloat(getComputedStyle(root.parentElement).rowGap) || 0;
  if (height && root.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const easing = 'cubic-bezier(0.22, 1, 0.36, 1)';
    try {
      await root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 1600, easing, fill: 'forwards' }).finished;
      await root.animate(
        [{ height: `${height}px`, marginBottom: '0px' }, { height: '0px', marginBottom: `${-gap}px` }],
        { duration: 1400, easing, fill: 'forwards' }
      ).finished;
    } catch {
      // Animación cancelada: se oculta igualmente
    }
  }
  root.remove();
}

function tick() {
  if (!paint()) {
    lock(false);
    leave();
    return;
  }
  // Justo después de cada cambio de segundo
  setTimeout(tick, ((OPENING - Date.now()) % 1000 + 1000) % 1000 + 10);
}

if (root && opening !== 'abierta' && Date.now() < OPENING) {
  if (opening === 'cerrada') {
    lock(true);
    document.getElementById('startup-archive')?.remove();
  }
  root.hidden = false;
  tick();
}
