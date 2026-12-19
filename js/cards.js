const formats = [
  [1920, 'Historia · 9:16', '9x16'],
  [1350, 'Publicación · 4:5', '4x5'],
  [1080, 'Cuadrada · 1:1', '1x1']
];

function picture(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo cargar la imagen.'));
    img.src = url;
  });
}

export function paintCard(ctx, image, signature, year, day, height) {
  const width = 1080;
  const story = height === 1920;
  const top = story ? 248 : 135;
  const bottom = height - (story ? 368 : 225);
  const mid = (top + bottom) / 2;
  const scale = Math.min(952 / image.width, (bottom - top) / image.height);
  const w = Math.round(image.width * scale), h = Math.round(image.height * scale);
  const stamp = new Date(Date.UTC(year, 0, day));
  const date = stamp.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  ctx.fillStyle = '#0b0b0a';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#f4f0e8';
  ctx.textAlign = 'left';
  ctx.font = '500 52px "Cormorant Garamond", serif';
  ctx.fillText('365Fotos.es', 64, top - 48);
  ctx.textAlign = 'right';
  ctx.font = '400 24px Inter, sans-serif';
  ctx.fillStyle = '#d7c3a2';
  ctx.fillText('DÍA   ' + String(day).padStart(3, '0'), width - 64, top - 52);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, (width - w) / 2, mid - h / 2, w, h);
  ctx.fillStyle = '#968771';
  ctx.fillRect(64, bottom + 36, width - 128, 1);
  ctx.fillStyle = '#f4f0e8';
  ctx.textAlign = 'left';
  ctx.font = '300 43px "Cormorant Garamond", serif';
  ctx.fillText(date, 64, bottom + 127, 535);
  const sw = 390, sh = sw * signature.height / signature.width;
  ctx.drawImage(signature, width - 48 - sw, bottom + 112 - sh / 2, sw, sh);
}

export function openCards({ year, day, src, fallback, link, onLink }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'fotos-dialog cards-dialog';
  dialog.setAttribute('aria-label', 'Compartir fotografía');
  dialog.innerHTML = `
    <button class="fd-close" aria-label="Cerrar">×</button>
    <small>365Fotos.es · Día ${day}</small>
    <h2>Compartir fotografía</h2>
    <div class="card-layout">
      <div class="card-proof"><canvas width="1080" height="1350"></canvas></div>
      <div class="card-options">
        <label>Formato<select aria-label="Formato de tarjeta"></select></label>
        <p role="status"></p>
        <button data-download class="fd-primary" disabled>Descargar JPG</button>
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
  select.value = '1';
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
  const sources = Promise.all([
    picture(src).catch(err => { if (fallback && fallback !== src) return picture(fallback); throw err; }),
    picture('/icons/firma-david.webp?v=1'),
    ...['500 52px "Cormorant Garamond"', '300 43px "Cormorant Garamond"', '400 24px Inter'].map(font =>
      document.fonts?.load(font).catch(() => {}))
  ]);
  let file, generation = 0;
  async function render() {
    const id = ++generation;
    const [height, , suffix] = formats[Number(select.value)];
    status.textContent = 'Preparando tarjeta…';
    download.disabled = true;
    share.hidden = true;
    try {
      const [image, signature] = await sources;
      if (!dialog.open || id !== generation) return;
      canvas.height = height;
      paintCard(canvas.getContext('2d'), image, signature, year, day, height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.96));
      if (!dialog.open || id !== generation) return;
      if (!blob) throw new Error();
      file = new File([blob], '365Fotos-' + year + '-' + String(day).padStart(3, '0') + '-' + suffix + '.jpg', { type: blob.type });
      status.textContent = '1080 × ' + height + ' px';
      download.disabled = false;
      share.hidden = !navigator.canShare?.({ files: [file] });
    } catch { status.textContent = 'No se pudo generar la tarjeta. Prueba de nuevo.'; }
  }
  download.onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  };
  share.onclick = async () => {
    try { await navigator.share({ files: [file] }); }
    catch (err) { if (err.name !== 'AbortError') status.textContent = 'Descarga la imagen para compartirla.'; }
  };
  select.onchange = render;
  render();
}
