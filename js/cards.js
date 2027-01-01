const formats = [
  [null, 'Cuadro', 'cuadro'],
  [1920, 'Historia', '9x16'],
  [1440, 'Pared', 'pared'],
  [1080, '1:1', '1x1']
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
// Cuadro que se descarga: 3:4 exacto, para que Instagram lo publique entero, sin recortar el canto
const POST = { width: 2400, height: 3200, margin: 450, room: 2145 };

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

/** Medidas del cuadro que se descarga: el mismo marco, con más aire a los lados hasta llegar a 3:4. */
export function postLayout(image) {
  const { width, height, margin, room } = POST;
  const scale = Math.min(FRAME_SCALE_WIDTH / image.width, room / image.height);
  const w = Math.round(image.width * scale), h = Math.round(image.height * scale);
  return { width, height, photo: { x: Math.round((width - w) / 2), y: margin + Math.round((room - h) / 2), w, h } };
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
export function paintFrame(ctx, image, signature, year, day, scale = 1, drawPhoto = null, layout = frameLayout(image)) {
  const { width: W, height: H, photo } = layout;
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

/** Tamaño del cuadro que se descarga: la foto mide PHOTO_WIDTH de ancho. Si cambia, hay que cambiar
    DOWNLOAD_SIZE en server.mjs para que las copias guardadas se vuelvan a preparar. */
export function downloadLayout(image) {
  const { width, height, photo } = postLayout(image);
  const k = PREVIEW;
  return { width: Math.round(width * k), height: Math.round(height * k),
    photo: { x: photo.x * k, y: photo.y * k, w: Math.round(photo.w * k), h: Math.round(photo.h * k) } };
}

/** Sitio del cuadro colgado en la pared, para los formatos de redes. */
export function wallLayout(frame, height) {
  const room = height === 1920 ? [800, 1360] : height === 1440 ? [900, 1200] : [940, 940];
  const scale = Math.min(room[0] / frame.width, room[1] / frame.height);
  const w = Math.round(frame.width * scale), h = Math.round(frame.height * scale);
  return { x: Math.round((WALL_WIDTH - w) / 2), y: Math.round((height - h) / 2 - height * 0.008), w, h };
}

/** Dónde queda la foto dentro de la imagen con pared. */
export function wallPhoto(image, height) {
  const frame = frameLayout(image), at = wallLayout(frame, height), k = at.w / frame.width;
  const { x, y, w, h } = frame.photo;
  return { width: WALL_WIDTH, height, photo: { x: at.x + x * k, y: at.y + y * k, w: w * k, h: h * k } };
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

/** La web instalada en la pantalla de inicio del iPhone no admite descargas (WebKit 209407):
    allí se guarda desde la hoja del sistema, que ofrece Fotos y Archivos. */
export const savesWithSheet = () => navigator.standalone === true
  && Boolean(navigator.canShare?.({ files: [new File([''], 'foto.jpg', { type: 'image/jpeg' })] }));

/** Devuelve false si el sistema pide otro toque: pasa cuando el archivo ha tardado en prepararse. */
export async function saveFile(file) {
  if (savesWithSheet()) {
    try { await navigator.share({ files: [file] }); }
    catch (err) {
      if (err.name === 'NotAllowedError') return false;
      if (err.name !== 'AbortError') throw err;
    }
    return true;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}

function fullFrame(image, signature, year, day, size = frameLayout(image)) {
  const frame = document.createElement('canvas');
  frame.width = size.width;
  frame.height = size.height;
  paintFrame(frame.getContext('2d'), image, signature, year, day, 1, null, size);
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
  const frame = fullFrame(image, signature, year, day, postLayout(image));
  try {
    paintDownload(canvas, frame, image);
    return await cardFile(canvas, year, day, 'cuadro');
  } finally { frame.width = frame.height = canvas.width = canvas.height = 1; }
}

const PREVIEW = PHOTO_WIDTH / FRAME_SCALE_WIDTH; // la muestra, al tamaño de la descarga y no más
const EASE_MOVE = 'cubic-bezier(0.65, 0, 0.2, 1)'; // el mismo vuelo que la foto a pantalla completa
const FLIGHT_MS = 1100;
const RETURN_MS = 860;

/** Lleva el cuadro de muestra al sitio de la foto en la sala: sin marco y con su mismo tamaño. */
function onTheWall(print, photo, frame, rect) {
  const at = print.getBoundingClientRect();
  const k = at.width / frame.width;
  const scale = rect.width / (photo.w * k);
  const x = rect.left - at.left - photo.x * k * scale;
  const y = rect.top - at.top - photo.y * k * scale;
  const edge = (value, total) => ((value + 3) / total * 100).toFixed(3) + '%'; // un pelo hacia dentro: sin filo oscuro
  return {
    transform: `translate(${x}px, ${y}px) scale(${scale})`,
    clipPath: `inset(${edge(photo.y, frame.height)} ${edge(frame.width - photo.x - photo.w, frame.width)} `
      + `${edge(frame.height - photo.y - photo.h, frame.height)} ${edge(photo.x, frame.width)})`
  };
}

let opening = false;

/** Pantalla negra con el cuadro a un lado y `content` al otro. La foto sale de su cuadro en la sala,
    se enmarca por el camino y vuelve a él al cerrar. La usan Compartir y Comprar.
    `wallRect` da el sitio de la foto en pantalla y `cover` avisa de cuándo la sala queda tapada.
    `frameOf` da las medidas del marco de la muestra.
    Con `plain` (el panel, donde no hay sala) se abre y se cierra de golpe, sin capas transparentes. */
export async function openStage({ year, day, src, title, content, className = '', wallRect, cover, frameOf = frameLayout, plain = false }) {
  if (opening) return null;
  opening = true;
  const quiet = plain || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dialog = document.createElement('dialog');
  dialog.className = 'lamina ' + className + (plain ? ' is-plain' : '');
  dialog.setAttribute('aria-labelledby', 'lamina-title');
  dialog.innerHTML = `
    <div class="lamina-bg"></div>
    <div class="lamina-scroll"><div class="lamina-body">
      <div class="lamina-stage"><canvas data-print></canvas></div>
      <div class="lamina-text"><p class="lamina-eyebrow"></p><h2 id="lamina-title" tabindex="-1" autofocus></h2>${content}</div>
    </div></div>
    <button class="lamina-close" type="button" aria-label="Cerrar"><span></span><span></span></button>`;
  const print = dialog.querySelector('[data-print]');
  dialog.querySelector('h2').textContent = title;
  dialog.querySelector('.lamina-eyebrow').textContent = 'Día ' + day + ' · ' + cardCaption(year, day).split('   ')[0].toLowerCase();
  dialog.querySelector('.lamina-stage').hidden = !src;
  dialog.classList.toggle('is-link', !src);

  // El cuadro se prepara antes de abrir (con un tope) para que salga ya entero de la pared
  let layout = null;
  const sources = src ? cardSources(src) : null;
  const prepared = sources?.then(([image, signature]) => {
    const size = frameOf(image);
    print.width = Math.round(size.width * PREVIEW);
    print.height = Math.round(size.height * PREVIEW);
    const ctx = print.getContext('2d');
    ctx.scale(PREVIEW, PREVIEW);
    paintFrame(ctx, image, signature, year, day, PREVIEW, null, size);
    layout = size;
  }).catch(() => {});
  await Promise.race([prepared, new Promise(resolve => setTimeout(resolve, 450))]);

  document.body.appendChild(dialog);
  dialog.showModal();
  opening = false;

  // Movimiento y recorte van por separado: así el movimiento lo lleva el compositor y no se para
  // aunque la sala, al volver a dibujarse, tenga ocupado el hilo principal
  const run = (el, [from, to], duration, easing = EASE_MOVE) => {
    const options = { duration: quiet ? 1 : duration, easing, fill: 'both' };
    const pick = ({ clipPath, ...move }) => move;
    const parts = [el.animate([pick(from), pick(to)], options)];
    if (from.clipPath) parts.push(el.animate([{ clipPath: from.clipPath }, { clipPath: to.clipPath }], options));
    return parts;
  };
  // Lo que se ve ahora mismo y dónde está la foto dentro: es lo que vuelve a la sala al cerrar
  let shown = null;
  const show = (canvas, size) => { shown = { canvas, size }; };
  prepared?.then(() => { if (layout && !shown) show(print, layout); });
  const spot = (canvas, size) => {
    const rect = size && wallRect?.();
    return rect?.width > 0 ? onTheWall(canvas, size.photo, size, rect) : null;
  };

  let flight, closing = false;
  const from = spot(print, layout);
  if (from) flight = run(print, [{ ...from, opacity: 1 }, { transform: 'none', clipPath: 'inset(0%)', opacity: 1 }], FLIGHT_MS);
  else if (!plain) prepared?.then(() => {
    if (!closing) flight = run(print, [{ transform: 'scale(.97)', opacity: 0 }, { transform: 'none', opacity: 1 }], 900, 'cubic-bezier(0.22, 1, 0.36, 1)');
  });
  void dialog.offsetWidth; // fija el estado inicial para que el fundido arranque con el vuelo
  dialog.classList.add('is-open');
  const settled = new Promise(resolve => setTimeout(resolve, quiet ? 0 : FLIGHT_MS));
  settled.then(() => { if (!closing) cover?.(true); });

  const close = () => {
    if (closing) return;
    closing = true;
    cover?.(false); // la sala vuelve a dibujarse antes de que empiece a verse
    dialog.classList.remove('is-open');
    if (plain) return dialog.close();
    let back = null;
    const canvas = shown?.canvas;
    if (flight && canvas) {
      const now = getComputedStyle(canvas);
      // Si se cierra a mitad de un cambio de formato, sigue desde la opacidad que tenga
      const start = { transform: now.transform, opacity: now.visibility === 'hidden' ? 0 : now.opacity };
      canvas.style.visibility = 'visible';
      const clipPath = now.clipPath === 'none' ? 'inset(0%)' : now.clipPath;
      flight.forEach(part => part.cancel());
      back = spot(canvas, shown.size);
      if (back) run(canvas, [{ ...start, clipPath }, { ...back, opacity: 1 }], RETURN_MS);
      else run(canvas, [start, { transform: 'scale(.97)', opacity: 0 }], RETURN_MS);
    }
    setTimeout(() => {
      // La muestra se deshace sobre el cuadro, que ya está debajo en el mismo sitio
      if (back) canvas.animate([{ opacity: 1 }, { opacity: 0 }], { duration: quiet ? 1 : 160, fill: 'forwards' });
      setTimeout(() => dialog.close(), quiet ? 0 : 160);
    }, quiet ? 0 : RETURN_MS);
  };
  dialog.querySelector('.lamina-close').onclick = close;
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dialog.addEventListener('close', () => {
    if (!closing) cover?.(false);
    closing = true;
    for (const canvas of dialog.querySelectorAll('canvas')) canvas.width = 1;
    dialog.remove();
  });
  dialog.addEventListener('keydown', e => e.stopPropagation());
  return { dialog, print, show: (canvas, size) => show(canvas || print, size || layout), sources, settled, quiet, isClosing: () => closing };
}

export async function openCards({ year, day, src, link, onLink, wallRect, cover, plain }) {
  const stage = await openStage({ year, day, src, wallRect, cover, frameOf: postLayout, plain, title: 'Compártela', content: `
        <div class="lamina-formats" role="group" aria-label="Formato de la imagen"></div>
        <button data-download class="lamina-btn is-main" type="button">Descargar</button>
        <button data-share class="lamina-btn" type="button" hidden>Compartir imagen</button>
        <div class="lamina-links">
          <button data-link type="button">Compartir enlace</button>
          <button data-copy type="button">Copiar enlace</button>
        </div>
        <p class="lamina-note" role="status"></p>` });
  if (!stage) return;
  const { dialog, print, show, sources, settled, quiet, isClosing } = stage;
  const find = selector => dialog.querySelector(selector);
  const status = find('[role=status]'), tabs = find('.lamina-formats');
  const download = find('[data-download]'), share = find('[data-share]');

  find('[data-link]').hidden = !link || !onLink || !navigator.share;
  find('[data-link]').onclick = () => onLink?.();
  find('[data-copy]').hidden = !link;
  find('[data-copy]').onclick = async () => {
    try { await navigator.clipboard.writeText(link); status.textContent = 'Enlace copiado'; }
    catch { status.textContent = link; }
  };
  if (!src) {
    tabs.hidden = download.hidden = true;
    return;
  }
  // El cuadro ya enmarcado sí se puede guardar desde su menú; los demás formatos se pintan encima
  find('.lamina-stage').classList.add('card-proof');
  const wall = document.createElement('canvas');
  wall.dataset.wall = '';
  print.after(wall);

  // El botón está desde el principio para que nada se mueva cuando la imagen termina de prepararse
  share.hidden = !navigator.canShare?.({ files: [new File([''], 'foto.jpg', { type: 'image/jpeg' })] });
  const stored = storedDownload(year, day);
  let file = null, making = null, generation = 0;

  async function make(id, [height, , suffix]) {
    try {
      const ready = height ? null : await stored;
      const [image, signature] = await sources;
      await settled; // enmarcar a tamaño completo ocupa el procesador: nunca durante el vuelo
      if (isClosing() || id !== generation) return;
      let size;
      if (ready) {
        const url = URL.createObjectURL(ready);
        const shown = await picture(url).finally(() => URL.revokeObjectURL(url));
        size = shown;
        if (id === generation) file = ready;
      } else {
        const canvas = document.createElement('canvas');
        const frame = fullFrame(image, signature, year, day, height ? undefined : postLayout(image));
        if (height) {
          canvas.width = WALL_WIDTH;
          canvas.height = height;
          paintWall(canvas.getContext('2d'), frame, height);
          // Copia aparte para la pantalla: exportar un lienzo lo saca de la gráfica y moverlo iría a tirones
          wall.width = canvas.width;
          wall.height = canvas.height;
          wall.getContext('2d').drawImage(canvas, 0, 0);
          wall.classList.add('is-shown');
          show(wall, wallPhoto(image, height));
        } else paintDownload(canvas, frame, image);
        frame.width = frame.height = 1; // Safari tarda en soltar la memoria del lienzo
        size = { width: canvas.width, height: canvas.height };
        const made = await cardFile(canvas, year, day, suffix);
        if (id === generation) file = made;
        canvas.width = canvas.height = 1;
      }
      if (!isClosing() && id === generation) status.textContent = size.width + ' × ' + size.height + ' px';
    } catch {
      if (id === generation) status.textContent = 'No se pudo preparar la imagen. Prueba de nuevo.';
    }
  }

  async function choose(index) {
    const id = ++generation;
    const format = formats[index];
    file = null;
    [...tabs.children].forEach((tab, i) => tab.setAttribute('aria-pressed', String(i === index)));
    status.textContent = 'Enmarcando…';
    wall.classList.remove('is-shown');
    print.classList.toggle('is-hidden', Boolean(format[0]));
    if (!format[0]) show();
    // Deja terminar el fundido de salida antes de cambiar la imagen
    making = new Promise(resolve => setTimeout(resolve, id === 1 || quiet ? 0 : 320)).then(() => {
      if (!isClosing() && id === generation) return make(id, format);
    });
  }

  formats.forEach(([, label], i) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.innerHTML = '<span></span>';
    tab.firstChild.textContent = label;
    tab.onclick = () => { if (tab.getAttribute('aria-pressed') !== 'true' || !file) choose(i); };
    tabs.appendChild(tab);
  });
  download.onclick = async () => {
    const id = generation;
    await making;
    if (!file || id !== generation || isClosing()) return;
    try { if (!await saveFile(file)) status.textContent = 'Imagen lista. Toca Descargar otra vez.'; }
    catch { status.textContent = 'No se pudo guardar la imagen. Prueba de nuevo.'; }
  };
  share.onclick = async () => {
    if (!file) return; // sigue enmarcando: el aviso ya está en pantalla
    try { await navigator.share({ files: [file] }); }
    catch (err) { if (err.name !== 'AbortError') status.textContent = 'Descarga la imagen para compartirla.'; }
  };
  choose(0);
}
