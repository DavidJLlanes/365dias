/**
 * Cursor propio de 365Fotos.es: un punto blanco que, sobre una foto, se rodea de un
 * aro fino que le sigue con algo de inercia. Solo con ratón (en táctil no se muestra).
 */
const LINK_SELECTOR = 'button, a, [role="button"], input, select, label, summary';
const PHOTO_SELECTOR = '.cal-m-tile';

export function initCustomCursor() {
  const root = document.getElementById('cursor');
  if (!root) return;
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
  if (!finePointer.matches) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const dot = root.querySelector('.cursor-dot');
  const ring = root.querySelector('.cursor-ring');
  document.documentElement.classList.add('has-cursor');
  root.classList.add('is-out');

  let x = -100;
  let y = -100;
  let rx = -100;
  let ry = -100;
  let lastTime = performance.now();
  let state = '';
  let target = null;
  let rafId = 0;

  const stateFor = (el) => {
    if (!el || el.nodeType !== 1) return '';
    if (el.tagName === 'CANVAS') return el.dataset.hover === 'photo' ? 'photo' : '';
    if (el.closest(PHOTO_SELECTOR)) return 'photo';
    if (el.closest(LINK_SELECTOR)) return 'link';
    return '';
  };

  const setState = (next) => {
    if (next === state) return;
    state = next;
    if (state) root.dataset.state = state;
    else delete root.dataset.state;
  };

  const tick = (now) => {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    // El aro alcanza al punto con una inercia suave, igual a cualquier frecuencia de pantalla
    const k = 1 - Math.exp(-dt * 13);
    rx += (x - rx) * k;
    ry += (y - ry) * k;
    dot.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    ring.style.transform = `translate3d(${rx.toFixed(2)}px, ${ry.toFixed(2)}px, 0)`;
    // La galería cambia su estado de "sobre una foto" sin mover el ratón (al acercarse, al girar)
    if (target) setState(stateFor(target));
    rafId = requestAnimationFrame(tick);
  };

  window.addEventListener('pointermove', (e) => {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    x = e.clientX;
    y = e.clientY;
    if (root.classList.contains('is-out')) {
      rx = x;
      ry = y;
      root.classList.remove('is-out');
    }
    target = e.target;
    setState(stateFor(target));
  }, { passive: true });

  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') root.classList.add('is-pressed');
  });
  window.addEventListener('pointerup', () => root.classList.remove('is-pressed'));
  document.documentElement.addEventListener('mouseleave', () => root.classList.add('is-out'));
  window.addEventListener('blur', () => root.classList.add('is-out'));

  rafId = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(rafId);
}
