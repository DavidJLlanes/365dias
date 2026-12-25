const formats = [
  [null, 'Cuadro', 'cuadro'],
  [1920, 'Historia · 9:16', '9x16'],
  [1350, 'Publicación · 4:5', '4x5'],
  [1080, 'Cuadrada · 1:1', '1x1']
];

// Zona con trazo de la firma: el archivo lleva mucho margen transparente alrededor.
const SIGNATURE = { x: 70, y: 165, width: 1920, height: 400 };

const FRAME_WIDTH = 2160;
const EDGE = 26;      // canto marfil
const MARGIN = 330;   // aire entre el canto y la foto
const FOOT = 600;     // espacio para la firma y la fecha
export const FRAME_SCALE_WIDTH = FRAME_WIDTH - 2 * MARGIN; // ancho de la foto a escala 1
const WALL_WIDTH = 1080;
const PHOTO_WIDTH = 600; // ancho de la foto en la descarga del cuadro

export function picture(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo cargar la imagen.'));
    img.src = url;
  });
}

function gradient(ctx, x0, y0, x1, y1, from, to) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, from);
  g.addColorStop(1, to);
  return g;
}

function side(ctx, points, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  for (const [x, y] of points) ctx.lineTo(x, y);
  ctx.closePath();
  ctx.fill();
}

/** Texto centrado con las letras separadas (Safari no admite letterSpacing en canvas). */
function spacedText(ctx, text, center, y, spacing) {
  const letters = [...text];
  const widths = letters.map(letter => ctx.measureText(letter).width);
  let x = center - (widths.reduce((a, b) => a + b, 0) + spacing * (letters.length - 1)) / 2;
  ctx.textAlign = 'left';
  letters.forEach((letter, i) => {
    ctx.fillText(letter, x, y);
    x += widths[i] + spacing;
  });
}

/** Textura muy leve: da cuerpo al negro y evita bandas en los degradados al guardar en JPG. */
function grain(ctx, x, y, w, h, alpha) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 256;
  const tctx = tile.getContext('2d');
  const data = tctx.createImageData(256, 256);
  for (let i = 0; i < data.data.length; i += 4) {
    data.data[i] = data.data[i + 1] = data.data[i + 2] = Math.random() * 255;
    data.data[i + 3] = alpha;
  }
  tctx.putImageData(data, 0, 0);
  ctx.fillStyle = ctx.createPattern(tile, 'repeat');
  ctx.fillRect(x, y, w, h);
}

/** Medidas del cuadro: la foto entra entera, con su proporción. */
export function frameLayout(image) {
  const w = FRAME_SCALE_WIDTH;
  const h = Math.round(w * image.height / image.width);
  return { width: FRAME_WIDTH, height: h + MARGIN + FOOT, photo: { x: MARGIN, y: MARGIN, w, h } };
}

/** Medidas del archivo a resolución original: la foto con todos sus píxeles y el marco alrededor. */
export function fullFrameSize(photo) {
  const layout = frameLayout(photo), scale = photo.width / FRAME_SCALE_WIDTH;
  return { width: Math.round(layout.width * scale), height: Math.round(layout.height * scale), scale };
}

export function cardCaption(year, day) {
  const date = new Date(Date.UTC(year, 0, day))
    .toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const total = new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1 ? 366 : 365;
  return `${date.toUpperCase()}   ·   ${String(day).padStart(3, '0')} / ${total}`;
}

/** Marco Flotante: caja negra con canto marfil, la foto suspendida dentro y la firma debajo.
    Con otra escala, quien llama prepara la transformación del lienzo y puede colocar la foto él mismo. */
export function paintFrame(ctx, image, signature, year, day, scale = 1, drawPhoto = null) {
  const { width: W, height: H, photo } = frameLayout(image);
  const e = EDGE;
  ctx.imageSmoothingQuality = 'high';

  side(ctx, [[0, 0], [W, 0], [W - e, e], [e, e]], gradient(ctx, 0, 0, 0, e, '#f8f3e6', '#efe8d8'));
  side(ctx, [[0, 0], [e, e], [e, H - e], [0, H]], gradient(ctx, 0, 0, e, 0, '#f1eadb', '#e6decc'));
  side(ctx, [[W, 0], [W, H], [W - e, H - e], [W - e, e]], gradient(ctx, W, 0, W - e, 0, '#e9e1d0', '#dcd3c0'));
  side(ctx, [[0, H], [e, H - e], [W - e, H - e], [W, H]], gradient(ctx, 0, H, 0, H - e, '#d9d0bd', '#e4dccb'));

  const back = ctx.createRadialGradient(W / 2, H * 0.3, 100, W / 2, H * 0.42, H * 0.72);
  back.addColorStop(0, '#35322e');
  back.addColorStop(0.55, '#23211e');
  back.addColorStop(1, '#141312');
  ctx.fillStyle = back;
  ctx.fillRect(e, e, W - 2 * e, H - 2 * e);
  grain(ctx, e, e, W - 2 * e, H - 2 * e, 8);

  // Sombra del canto hacia el fondo de la caja
  const dark = 'rgba(0,0,0,.62)', clear = 'rgba(0,0,0,0)';
  ctx.fillStyle = gradient(ctx, 0, e, 0, e + 120, dark, clear);
  ctx.fillRect(e, e, W - 2 * e, 120);
  ctx.fillStyle = gradient(ctx, e, 0, e + 80, 0, dark, clear);
  ctx.fillRect(e, e, 80, H - 2 * e);
  ctx.fillStyle = gradient(ctx, W - e, 0, W - e - 55, 0, dark, clear);
  ctx.fillRect(W - e - 55, e, 55, H - 2 * e);

  const { x, y, w, h } = photo;
  for (const [blur, drop, alpha] of [[150, 95, 0.75], [45, 34, 0.6], [10, 8, 0.5]]) {
    ctx.save();
    ctx.shadowColor = `rgba(0,0,0,${alpha})`;
    ctx.shadowBlur = blur * scale; // las sombras no siguen la escala del lienzo
    ctx.shadowOffsetY = drop * scale;
    ctx.fillStyle = '#000';
    ctx.fillRect(x + 3, y + 3, w - 6, h - 6);
    ctx.restore();
  }
  if (drawPhoto) {
    ctx.save();
    drawPhoto(Math.round(x * scale), Math.round(y * scale));
    ctx.restore();
  } else ctx.drawImage(image, x, y, w, h);
  ctx.fillStyle = 'rgba(255,250,240,.35)';
  ctx.fillRect(x, y, w, 2);

  const s = SIGNATURE, sw = 920, sh = sw * s.height / s.width;
  ctx.drawImage(signature, s.x, s.y, s.width, s.height, (W - sw) / 2, y + h + 155, sw, sh);
  ctx.font = '400 36px Inter, sans-serif';
  ctx.fillStyle = '#b8b0a1';
  spacedText(ctx, cardCaption(year, day), W / 2, y + h + 455, 8);
}

/** Tamaño del cuadro que se descarga: la foto mide PHOTO_WIDTH de ancho. */
export function downloadLayout(image) {
  const { width, height, photo } = frameLayout(image);
  const k = PHOTO_WIDTH / photo.w;
  return { width: Math.round(width * k), height: Math.round(height * k),
    photo: { x: photo.x * k, y: photo.y * k, w: PHOTO_WIDTH, h: Math.round(photo.h * k) } };
}

/** Sitio del cuadro colgado en la pared, para los formatos de redes. */
export function wallLayout(frame, height) {
  const room = height === 1920 ? [800, 1360] : height === 1350 ? [900, 1170] : [940, 940];
  const scale = Math.min(room[0] / frame.width, room[1] / frame.height);
  const w = Math.round(frame.width * scale), h = Math.round(frame.height * scale);
  return { x: Math.round((WALL_WIDTH - w) / 2), y: Math.round((height - h) / 2 - height * 0.008), w, h };
}

export function paintWall(ctx, frame, height) {
  const W = WALL_WIDTH;
  const { x, y, w, h } = wallLayout(frame, height);
  ctx.fillStyle = '#1d1b18';
  ctx.fillRect(0, 0, W, height);
  const light = ctx.createRadialGradient(W / 2, height * 0.29, 0, W / 2, height * 0.36, height * 0.65);
  light.addColorStop(0, '#a3988a');
  light.addColorStop(0.28, '#7a7166');
  light.addColorStop(0.6, '#433e37');
  light.addColorStop(1, '#1d1b18');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, W, height);
  grain(ctx, 0, 0, W, height, 9);
  for (const [blur, drop, alpha] of [[95, 75, 0.5], [30, 23, 0.42], [7, 5, 0.4]]) {
    ctx.save();
    ctx.shadowColor = `rgba(8,6,3,${alpha})`;
    ctx.shadowBlur = blur;
    ctx.shadowOffsetY = drop;
    ctx.fillStyle = '#000';
    ctx.fillRect(x + 2, y + 2, w - 4, h - 4);
    ctx.restore();
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(frame, x, y, w, h);
}

export function saveFile(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

function fullFrame(image, signature, year, day) {
  const size = frameLayout(image);
  const frame = document.createElement('canvas');
  frame.width = size.width;
  frame.height = size.height;
  paintFrame(frame.getContext('2d'), image, signature, year, day);
  return frame;
}

function paintDownload(canvas, frame, image) {
  const out = downloadLayout(image), p = out.photo;
  canvas.width = out.width;
  canvas.height = out.height;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(frame, 0, 0, out.width, out.height);
  ctx.drawImage(image, p.x, p.y, p.w, p.h); // directa del original: más nítida
}

/** 365Fotos-03-01-2027.jpg: la fecha en orden español, como en el servidor. */
function cardName(year, day, suffix) {
  const [y, m, d] = new Date(Date.UTC(year, 0, day)).toISOString().slice(0, 10).split('-');
  return `365Fotos-${d}-${m}-${y}${suffix === 'cuadro' ? '' : '-' + suffix}.jpg`;
}

async function cardFile(canvas, year, day, suffix) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.96));
  if (!blob) throw new Error('No se pudo crear la imagen.');
  return new File([blob], cardName(year, day, suffix), { type: blob.type });
}

const cardSources = src => Promise.all([
  picture(src),
  picture('/icons/firma-david.webp?v=1'),
  document.fonts?.load('400 36px Inter').catch(() => {})
]);

/** Versión descargable guardada en el servidor, o null si el panel aún no la ha preparado. */
async function storedDownload(year, day) {
  try {
    const res = await fetch('/api/descarga/' + year + '/' + day, { cache: 'no-store' });
    if (res.status !== 200) return null;
    return new File([await res.blob()], cardName(year, day, 'cuadro'), { type: 'image/jpeg' });
  } catch { return null; }
}

/** La descarga gratis, sin abrir el diálogo de compartir. */
export async function freeDownload(photo) {
  return await storedDownload(photo.year, photo.day) || framedDownload(photo);
}

/** Enmarca la foto de la galería al tamaño de la descarga. El panel guarda el resultado en el servidor. */
export async function framedDownload({ src, year, day }) {
  const [image, signature] = await cardSources(src);
  const canvas = document.createElement('canvas');
  const frame = fullFrame(image, signature, year, day);
  try {
    paintDownload(canvas, frame, image);
    return await cardFile(canvas, year, day, 'cuadro');
  } finally { frame.width = frame.height = canvas.width = canvas.height = 1; }
}

export function openCards({ year, day, src, link, onLink }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'fotos-dialog cards-dialog';
  dialog.setAttribute('aria-label', 'Compartir fotografía');
  dialog.innerHTML = `
    <button class="fd-close" aria-label="Cerrar">×</button>
    <small>365Fotos.es · Día ${day}</small>
    <h2>Compartir fotografía</h2>
    <div class="card-layout">
      <div class="card-proof"><canvas width="864" height="1230"></canvas></div>
      <div class="card-options">
        <label>Formato<select aria-label="Formato de la imagen"></select></label>
        <p role="status"></p>
        <button data-download class="fd-primary" disabled>Descargar</button>
        <button data-share hidden>Compartir imagen</button>
        <button data-link>Compartir enlace</button>
        <button data-copy>Copiar enlace</button>
      </div>
    </div>`;
  document.body.appendChild(dialog);
  const find = selector => dialog.querySelector(selector);
  const canvas = find('canvas'), select = find('select'), status = find('[role=status]');
  const download = find('[data-download]'), share = find('[data-share]');
  formats.forEach(([, label], i) => select.add(new Option(label, i)));
  select.value = '0';
  find('.fd-close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => { canvas.width = 1; dialog.remove(); });
  dialog.addEventListener('keydown', e => e.stopPropagation());
  find('[data-link]').hidden = !link || !onLink || !navigator.share;
  find('[data-link]').onclick = () => onLink?.();
  find('[data-copy]').hidden = !link;
  find('[data-copy]').onclick = async () => {
    try { await navigator.clipboard.writeText(link); status.textContent = 'Enlace copiado'; }
    catch { window.prompt('Copia este enlace', link); }
  };
  dialog.showModal();
  if (!src) {
    find('.card-proof').hidden = select.parentElement.hidden = download.hidden = true;
    return;
  }
  const sources = cardSources(src);
  const stored = storedDownload(year, day);
  let file, generation = 0;
  const offer = made => {
    file = made;
    status.textContent = canvas.width + ' × ' + canvas.height + ' px';
    download.disabled = false;
    share.hidden = !navigator.canShare?.({ files: [file] });
  };
  async function render() {
    const id = ++generation;
    const [height, , suffix] = formats[Number(select.value)];
    status.textContent = 'Enmarcando…';
    download.disabled = true;
    share.hidden = true;
    try {
      const ready = height ? null : await stored;
      const [image, signature] = await sources;
      if (!dialog.open || id !== generation) return;
      if (ready) {
        const url = URL.createObjectURL(ready);
        const shown = await picture(url).finally(() => URL.revokeObjectURL(url));
        if (!dialog.open || id !== generation) return;
        canvas.width = shown.width;
        canvas.height = shown.height;
        canvas.getContext('2d').drawImage(shown, 0, 0);
        offer(ready);
        return;
      }
      const frame = fullFrame(image, signature, year, day);
      if (height) {
        canvas.width = WALL_WIDTH;
        canvas.height = height;
        paintWall(canvas.getContext('2d'), frame, height);
      } else paintDownload(canvas, frame, image);
      frame.width = frame.height = 1; // Safari tarda en soltar la memoria del lienzo
      const made = await cardFile(canvas, year, day, suffix);
      if (!dialog.open || id !== generation) return;
      offer(made);
    } catch { status.textContent = 'No se pudo preparar la imagen. Prueba de nuevo.'; }
  }
  download.onclick = () => saveFile(file);
  share.onclick = async () => {
    try { await navigator.share({ files: [file] }); }
    catch (err) { if (err.name !== 'AbortError') status.textContent = 'Descarga la imagen para compartirla.'; }
  };
  select.onchange = render;
  render();
}
