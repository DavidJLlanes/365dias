import { fullFrameSize, freeDownload, saveFile, openStage } from './cards.js?v=58';

/** Días a la venta. Sin número de WhatsApp en el panel, la lista llega vacía y no se enseña nada. */
export async function loadSale(year) {
  try {
    const res = await fetch('/api/venta/' + year, { cache: 'no-store' });
    if (res.ok) return new Set((await res.json()).days);
  } catch { /* sin conexión no hay venta */ }
  return new Set();
}

export async function openSale({ year, day, crop, wallRect, cover }) {
  const stage = await openStage({ year, day, src: crop, wallRect, cover, className: 'sale', title: 'Llévatela a casa', content: `
        <section>
          <div class="sale-row"><h3>Resolución original</h3><b data-price></b></div>
          <p>El encuadre de la galería, con marco y firma.<span data-size></span></p>
          <a class="lamina-btn is-main" target="_blank" rel="noopener">Pedir por WhatsApp</a>
          <p class="sale-note">Pago por Bizum. Recibes el archivo por WhatsApp.</p>
        </section>
        <section>
          <div class="sale-row"><h3>Para pantalla</h3><b>Gratis</b></div>
          <p>La misma imagen, en tamaño pequeño.<span>864 × 1230 px</span></p>
          <button data-free class="lamina-btn" type="button">Descargar</button>
          <p class="sale-note" role="status"></p>
        </section>` });
  if (!stage) return;
  const find = selector => stage.dialog.querySelector(selector);
  const status = find('[role=status]'), free = find('[data-free]'), order = find('a.lamina-btn');
  order.href = '/api/venta/' + year + '/' + day + '/whatsapp';

  let ready = null;
  let busy = false; // sin «disabled»: el foco debe seguir en el diálogo para que Escape no llegue a la sala
  free.onclick = async () => {
    if (busy) return;
    busy = true;
    status.textContent = 'Enmarcando…';
    try {
      ready ||= await freeDownload({ src: crop, year, day });
      status.textContent = '';
      if (!await saveFile(ready)) status.textContent = 'Imagen lista. Toca Descargar otra vez.';
    } catch { status.textContent = 'No se pudo preparar la imagen. Prueba de nuevo.'; }
    busy = false;
  };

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
}
