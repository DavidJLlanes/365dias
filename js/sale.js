import { cardCaption, fullFrameSize, paintFrame, frameLayout, picture, freeDownload, saveFile } from './cards.js?v=52';
import { formatDayInfo } from './config.js?v=42';

const PREVIEW = 0.5; // la muestra no necesita más: el archivo completo solo sale del panel

/** Días a la venta. Sin número de WhatsApp en el panel, la lista llega vacía y no se enseña nada. */
export async function loadSale(year) {
  try {
    const res = await fetch('/api/venta/' + year, { cache: 'no-store' });
    if (res.ok) return new Set((await res.json()).days);
  } catch { /* sin conexión no hay venta */ }
  return new Set();
}

export function openSale({ year, day, crop }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'pj sale';
  dialog.setAttribute('aria-labelledby', 'sale-title');
  dialog.innerHTML = `
    <div class="pj-scroll"><div class="sale-body">
      <div class="sale-photo pj-reveal"><canvas></canvas></div>
      <div class="sale-text pj-reveal">
        <p class="pj-eyebrow"></p>
        <h2 id="sale-title">Llévatela a casa</h2>
        <section>
          <div class="sale-row"><h3>Resolución original</h3><b data-price></b></div>
          <p>La foto entera, con marco y firma.<span data-size></span></p>
          <a class="sale-btn is-main" target="_blank" rel="noopener">Pedir por WhatsApp</a>
          <p class="sale-note">Pago por Bizum. Recibes el archivo por WhatsApp.</p>
        </section>
        <section>
          <div class="sale-row"><h3>Para pantalla</h3><b>Gratis</b></div>
          <p>El recorte de la exposición, con marco y firma.<span>864 × 1230 px</span></p>
          <button class="sale-btn" type="button">Descargar</button>
          <p class="sale-note" role="status"></p>
        </section>
      </div>
    </div></div>
    <button class="pj-close" type="button" aria-label="Cerrar" autofocus>
      <span class="pj-close-line"></span><span class="pj-close-line"></span>
    </button>`;
  document.body.appendChild(dialog);
  const find = selector => dialog.querySelector(selector);
  const canvas = find('canvas'), status = find('[role=status]'), free = find('button.sale-btn');
  const { dayLabel } = formatDayInfo(day);
  find('.pj-eyebrow').textContent = dayLabel + ' · ' + cardCaption(year, day).split('   ')[0].toLowerCase();
  const order = find('a.sale-btn');
  order.href = '/api/venta/' + year + '/' + day + '/whatsapp';

  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    dialog.classList.remove('is-open');
    setTimeout(() => dialog.close(), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 700);
  };
  find('.pj-close').onclick = close;
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dialog.addEventListener('close', () => { canvas.width = 1; dialog.remove(); });
  dialog.addEventListener('keydown', e => e.stopPropagation());

  let busy = false; // sin «disabled»: el foco debe seguir en el diálogo para que Escape no llegue a la sala
  free.onclick = async () => {
    if (busy) return;
    busy = true;
    status.textContent = 'Enmarcando…';
    try {
      saveFile(await freeDownload({ src: crop, year, day }));
      status.textContent = '';
    } catch { status.textContent = 'No se pudo preparar la imagen. Prueba de nuevo.'; }
    busy = false;
  };

  dialog.showModal();
  requestAnimationFrame(() => requestAnimationFrame(() => dialog.classList.add('is-open')));

  (async () => {
    const res = await fetch('/api/venta/' + year + '/' + day, { cache: 'no-store' });
    if (!res.ok) throw new Error();
    const { price, width, height } = await res.json();
    find('[data-price]').textContent = price.toLocaleString('es-ES') + ' €';
    const size = fullFrameSize({ width, height });
    const cm = px => Math.round(px / 300 * 2.54); // a 300 puntos por pulgada
    find('[data-size]').textContent = `${size.width} × ${size.height} px · hasta ${cm(size.width)} × ${cm(size.height)} cm impresa`;
  })().catch(() => {
    order.hidden = true;
    find('.sale-note').textContent = 'Esta foto no está a la venta ahora mismo.';
  });

  (async () => {
    const [image, signature] = await Promise.all([
      picture('/api/vista/' + year + '/' + day + '.jpg').catch(() => picture(crop)),
      picture('/icons/firma-david.webp?v=1'),
      document.fonts?.load('400 36px Inter').catch(() => {})
    ]);
    if (!dialog.open) return;
    const { width, height } = frameLayout(image);
    canvas.width = Math.round(width * PREVIEW);
    canvas.height = Math.round(height * PREVIEW);
    const ctx = canvas.getContext('2d');
    ctx.scale(PREVIEW, PREVIEW);
    paintFrame(ctx, image, signature, year, day, PREVIEW);
    canvas.classList.toggle('is-wide', width > height);
    canvas.classList.add('is-ready');
  })().catch(() => {});
}
