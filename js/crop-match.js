/**
 * Encuentra qué parte de la foto entera se eligió para la galería, comparando ambas imágenes.
 * Solo hace falta con las fotos subidas antes de que el recorte se guardara.
 */
function gray(image, w, h, region) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  if (region) ctx.drawImage(image, region.x, region.y, region.w, region.h, 0, 0, w, h);
  else ctx.drawImage(image, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114;
  return out;
}

/** Reduce a mitades: comparar a tamaños muy distintos sin promediar da falsos errores. */
function halve(image, targetW) {
  let current = image;
  while (current.width / 2 >= targetW) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(current.width / 2);
    canvas.height = Math.round(current.height / 2);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(current, 0, 0, canvas.width, canvas.height);
    current = canvas;
  }
  return current;
}

function match(full, crop) {
  const ratio = crop.height / crop.width;
  const wide = Math.min(1, full.height / ratio / full.width); // ancho del recorte sin zoom, en fracción
  const high = wide * full.width * ratio / full.height;

  // Búsqueda gruesa por todas las posiciones y ampliaciones
  const tw = 20, th = Math.round(tw * ratio), target = gray(halve(crop, tw), tw, th);
  const found = [];
  for (let zoom = 1; zoom <= 4.08; zoom *= 1.035) {
    const w = Math.max(tw, Math.round(tw * zoom / wide)), h = Math.max(th, Math.round(th * zoom / high));
    const scene = gray(halve(full, w), w, h);
    let best = Infinity, bx = 0, by = 0;
    for (let y = 0; y <= h - th; y++) {
      for (let x = 0; x <= w - tw; x++) {
        let sum = 0;
        for (let j = 0; j < th && sum < best; j++) {
          for (let i = 0; i < tw; i++) sum += Math.abs(scene[(y + j) * w + x + i] - target[j * tw + i]);
        }
        if (sum < best) { best = sum; bx = x; by = y; }
      }
    }
    found.push({ error: best, zoom, x: bx / w, y: by / h });
  }
  found.sort((a, b) => a.error - b.error);

  // Ajuste fino de las mejores: posición y ampliación a la vez, con más detalle cada vez
  const refine = (start, size, step, end) => {
    const w = size, h = Math.round(size * ratio), goal = gray(halve(crop, size), w, h);
    const measure = c => {
      const cw = wide / c.zoom, ch = high / c.zoom;
      const x = Math.max(0, Math.min(1 - cw, c.x)), y = Math.max(0, Math.min(1 - ch, c.y));
      const source = halve(full, size / cw);
      const pixels = gray(source, w, h, { x: x * source.width, y: y * source.height, w: cw * source.width, h: ch * source.height });
      let sum = 0;
      for (let i = 0; i < pixels.length; i++) sum += Math.abs(pixels[i] - goal[i]);
      return { x, y, zoom: c.zoom, error: sum / pixels.length };
    };
    let best = measure(start);
    while (step > end) {
      let better = null;
      const cw = wide / best.zoom, ch = high / best.zoom;
      const moves = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => ({ ...best, x: best.x + dx * step * cw, y: best.y + dy * step * ch }));
      for (const factor of [1 + step, 1 / (1 + step)]) {
        const zoom = Math.max(1, Math.min(4, best.zoom * factor));
        // Ampliar desde el centro, para no arrastrar la posición
        moves.push({ zoom, x: best.x + (cw - wide / zoom) / 2, y: best.y + (ch - high / zoom) / 2 });
      }
      for (const move of moves) {
        const tried = measure(move);
        if (tried.error < (better || best).error) better = tried;
      }
      if (better) best = better;
      else step /= 2;
    }
    return best;
  };
  const near = found.slice(0, 4).map(c => refine(c, 64, 0.04, 0.004)).sort((a, b) => a.error - b.error);
  const best = refine(near[0], 320, 0.004, 0.0004);
  // El panel solo amplía en porcentajes enteros
  const zoom = Math.max(1, Math.round(best.zoom * 100) / 100), w = wide / zoom, h = high / zoom;
  const place = (start, before, after) => Math.max(0, Math.min(1 - after, start + (before - after) / 2));
  return { x: place(best.x, wide / best.zoom, w), y: place(best.y, high / best.zoom, h), w, h, error: best.error };
}

/** Devuelve { rotation, x, y, w, h }, en fracciones de la foto ya girada, y el error medio (0-255). */
export function matchCrop(original, crop) {
  const scale = Math.min(1, 1600 / Math.max(original.width, original.height));
  const width = Math.round(original.width * scale), height = Math.round(original.height * scale);
  let best = null;
  for (const rotation of [0, 90, 180, 270]) {
    const turned = rotation % 180 !== 0;
    const canvas = document.createElement('canvas');
    canvas.width = turned ? height : width;
    canvas.height = turned ? width : height;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(rotation * Math.PI / 180);
    ctx.drawImage(original, -width / 2, -height / 2, width, height);
    const found = { rotation, ...match(canvas, crop) };
    if (!best || found.error < best.error) best = found;
    if (best.error < 4) break;
  }
  return best;
}
