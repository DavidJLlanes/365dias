const TAU = Math.PI * 2;
const clamp = t => Math.max(0, Math.min(1, t));
const ease = t => clamp(t) ** 2 * (3 - 2 * clamp(t));
const W = 200, H = 286, COLS = 10, PAGE = 80;
const cell = i => [(i % COLS) * W, Math.floor((i % PAGE) / COLS) * H];

export function complete(catalog) {
  return [365, 366].includes(catalog.total) &&
    Array.from({ length: catalog.total }, (_, i) => i + 1).every(d => catalog.hasPhoto(d));
}

// Agrupa píxeles de tonos cercanos y conserva el color medio del grupo dominante.
export function dominant(pixels) {
  const bins = new Map();
  let best = [0, 0, 0, 1];
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const key = (r >> 6) * 16 + (g >> 6) * 4 + (b >> 6);
    if (!bins.has(key)) bins.set(key, [0, 0, 0, 0]);
    const bin = bins.get(key);
    bin[0] += r; bin[1] += g; bin[2] += b; bin[3]++;
    if (bin[3] >= best[3]) best = bin;
  }
  return 'rgb(' + best.slice(0, 3).map(v => Math.round(v / best[3])).join(',') + ')';
}

function surface(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

async function prepare(catalog, pages, colors, dialog, status) {
  const sample = surface(20, 28).getContext('2d', { willReadFrequently: true });
  let next = 0, done = 0;
  async function load() {
    while (dialog.open && next < catalog.total) {
      const i = next++, day = i + 1;
      const page = Math.floor(i / PAGE);
      pages[page] ??= surface(W * COLS, H * (PAGE / COLS));
      const ctx = pages[page].getContext('2d');
      const [x, y] = cell(i);
      const img = new Image();
      const thumb = catalog.getThumbUrlForDay(day);
      img.src = thumb || catalog.getImageUrlForDay(day);
      try {
        try { await img.decode(); }
        catch (error) {
          if (!thumb) throw error;
          img.src = catalog.getImageUrlForDay(day);
          await img.decode();
        }
        if (!dialog.open) return;
        ctx.drawImage(img, x, y, W, H);
        sample.drawImage(img, 0, 0, 20, 28);
        colors[i] = dominant(sample.getImageData(0, 0, 20, 28).data);
      } catch {
        if (!dialog.open) return;
        ctx.fillStyle = '#24221f';
        ctx.fillRect(x, y, W, H);
        ctx.fillStyle = '#ede7db';
        ctx.textAlign = 'center';
        ctx.font = '32px serif';
        ctx.fillText(String(day), x + W / 2, y + H / 2);
        colors[i] = '#655f57';
      }
      status.textContent = 'Preparando el año · ' + (++done) + ' / ' + catalog.total;
    }
  }
  await Promise.all(Array.from({ length: 5 }, load));
}

function photo(ctx, pages, i, w, h) {
  const [x, y] = cell(i);
  ctx.drawImage(pages[Math.floor(i / PAGE)], x, y, W, H, -w / 2, -h / 2, w, h);
}

// Cámara en el interior del anillo. Asciende hasta el eje vertical mientras
// los marcos se inclinan hacia arriba para seguir visibles desde el cenit.
export function projectRing(count, t, size, w, h) {
  const rise = ease((t - 1.8) / 6.6);
  const height = 0.001 + 2.9 * rise;
  const z = -0.927 * (1 - rise);
  const pitch = Math.atan2(height, 0.073 * (1 - rise));
  const sin = Math.sin(pitch), cos = Math.cos(pitch);
  const focal = size * 1.12;
  const spin = 0.052 * ease(t / 3.2) + 0.29 * rise;
  const angle = pitch;
  const frames = [];
  for (let i = 0; i < count; i++) {
    const a = i * TAU / count - spin;
    const s = Math.sin(a), c = Math.cos(a);
    const depth = height * sin + (z + c) * cos;
    if (depth < 0.025) continue;
    const k = focal / depth;
    const x = s * k, y = (height * cos - (z + c) * sin) * k;
    if (Math.abs(x) > w / 2 + k * 0.04 || Math.abs(y) > h / 2 + k * 0.04) continue;
    const scale = k * 0.0145 / W;
    frames.push({ i, x, y, depth, scale,
      a: c + s * cos * x / focal, b: s * (sin + cos * y / focal),
      c: -s * Math.sin(angle), d: Math.cos(angle) * cos + c * Math.sin(angle) * sin });
  }
  return frames.sort((a, b) => b.depth - a.depth);
}

function draw(ctx, w, h, pages, colors, t) {
  const n = colors.length, size = Math.min(w, h);
  const end = 8.5 + n / 12;
  ctx.fillStyle = '#080807';
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  if (t < 9.5) {
    for (const f of projectRing(n, t, size, w, h)) {
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.scale(f.scale, f.scale);
      ctx.transform(f.a, f.b, f.c, f.d, 0, 0);
      const light = ease((t - f.i / n * 7) / 0.8);
      ctx.globalAlpha = (0.09 + light * 0.91) * (1 - ease(t - 8.5));
      ctx.fillStyle = '#ece4d5';
      ctx.fillRect(-108, -151, 216, 302);
      photo(ctx, pages, f.i, W, H);
      ctx.restore();
    }
  }
  if (t >= 8.5 && t < end + 0.6) {
    const progress = (t - 8.5) * 12;
    const i = Math.min(n - 1, Math.floor(progress));
    const height = Math.min(h * 0.71, w * 0.95);
    const alpha = ease(t - 8.5) * (1 - ease((t - end) / 0.6));
    ctx.globalAlpha = alpha;
    photo(ctx, pages, Math.max(0, i - 1), height * W / H, height);
    ctx.globalAlpha = alpha * clamp((progress - i) * 1.6);
    photo(ctx, pages, i, height * W / H, height);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#efeadd';
    ctx.font = '13px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('DÍA  ' + String(i + 1).padStart(3, '0') + '   /   ' + n, 0, height / 2 + 34);
  }
  if (t >= end) {
    const length = Math.ceil(n * ease((t - end) / 4));
    const out = size * 0.39;
    ctx.globalAlpha = 1 - 0.8 * ease((t - end - 5) / 1.5);
    for (let i = 0; i < length; i++) {
      const a = i * TAU / n - Math.PI / 2;
      ctx.beginPath();
      ctx.arc(0, 0, out, a, a + TAU / n + 0.002);
      ctx.arc(0, 0, out * 0.75, a + TAU / n + 0.002, a, true);
      ctx.closePath();
      ctx.fillStyle = colors[i];
      ctx.fill();
    }
    if (t < end + 5.5) {
      ctx.fillStyle = '#eee9df';
      ctx.textAlign = 'center';
      ctx.font = '300 ' + Math.round(size * 0.12) + 'px "Cormorant Garamond", serif';
      ctx.fillText(String(n), 0, size * 0.035);
    }
  }
  ctx.restore();
}

export async function playFinale(year, catalog, getGallery) {
  if (!complete(catalog) || document.querySelector('#year-film')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'year-film';
  dialog.setAttribute('aria-label', 'El final de ' + year);
  dialog.innerHTML = `
    <canvas aria-hidden="true"></canvas>
    <p class="film-status"></p>
    <article hidden>
      <h2>${catalog.total} días. ${catalog.total} miradas.<br>Un instante de cada uno de ellos.</h2>
      <p></p><img src="/icons/firma-david.webp?v=1" alt="David Jiménez Llanes">
      <small>David · ${year}</small>
    </article>
    <button class="film-exit" aria-label="Cerrar">×</button>
    <nav><button class="film-pause" hidden>Pausar</button><button class="film-skip">Ir al cierre</button></nav>`;
  document.body.appendChild(dialog);
  const $ = q => dialog.querySelector(q);
  const canvas = $('canvas'), ctx = canvas.getContext('2d');
  const status = $('.film-status'), final = $('article'), pause = $('.film-pause'), skip = $('.film-skip');
  $('article p').textContent = catalog.manifest.reflection || '';
  const pages = [], colors = [];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const end = 8.5 + catalog.total / 12;
  let frame, time = reduced ? end + 4.5 : 0, last = 0, paused = false, loaded = false;
  const gallery = getGallery();
  const wasPaused = gallery.renderPaused || gallery.paused;
  gallery.setPaused(true);
  dialog.showModal();
  function paint() {
    if (!ctx || !loaded) return;
    const ratio = Math.min(2, devicePixelRatio || 1);
    const w = innerWidth, h = innerHeight;
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw(ctx, w, h, pages, colors, time);
  }
  function finish() {
    cancelAnimationFrame(frame);
    time = end + 7;
    status.hidden = pause.hidden = true;
    final.hidden = false;
    skip.textContent = loaded ? 'Volver a ver' : 'Cerrar';
    paint();
  }
  function tick(now) {
    if (!dialog.open || paused) return;
    if (last) time += Math.min(1 / 12, (now - last) / 1000);
    last = now;
    if (time >= end + 6.5) return finish();
    paint();
    frame = requestAnimationFrame(tick);
  }
  pause.onclick = () => {
    paused = !paused;
    pause.textContent = paused ? 'Continuar' : 'Pausar';
    cancelAnimationFrame(frame);
    if (!paused) { last = 0; frame = requestAnimationFrame(tick); }
  };
  skip.onclick = () => {
    if (final.hidden) return finish();
    if (!loaded) return dialog.close();
    time = last = 0;
    paused = final.hidden = true;
    pause.hidden = false;
    skip.textContent = 'Ir al cierre';
    pause.click();
  };
  $('.film-exit').onclick = () => dialog.close();
  dialog.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.code === 'Space' && !pause.hidden) { e.preventDefault(); pause.click(); }
  });
  window.addEventListener('resize', paint);
  dialog.addEventListener('close', () => {
    window.removeEventListener('resize', paint);
    cancelAnimationFrame(frame);
    for (const page of pages) if (page) page.width = 1;
    canvas.width = 1;
    dialog.remove();
    getGallery().setPaused(Boolean(wasPaused));
  }, { once: true });
  if (!ctx) return finish();
  try {
    await prepare(catalog, pages, colors, dialog, status);
    if (!dialog.open || !final.hidden) return;
    loaded = true;
    status.hidden = true;
    pause.hidden = reduced;
    frame = requestAnimationFrame(tick);
  } catch { finish(); }
}
