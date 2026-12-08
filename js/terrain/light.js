/**
 * Terreno de luz · Luz y miniatura de cada foto
 * Carga la miniatura diminuta de cada día (o, si aún no existe, la miniatura normal),
 * la pinta en el atlas y saca dos valores:
 *  - light: brillo medio percibido, de 0 (negro) a 1 (blanco)
 *  - color: tono dominante, ponderado por saturación
 * Los valores se guardan en localStorage por URL (cambia si se resube la foto).
 */

const SAMPLE = 24;
const CONCURRENCY = 6;
const STORE_PREFIX = '365:luz:';

const storeKey = (year) => `${STORE_PREFIX}${year}`;

function readStore(year) {
  try {
    return JSON.parse(localStorage.getItem(storeKey(year)) || '{}') || {};
  } catch {
    return {};
  }
}

function writeStore(year, data) {
  try {
    localStorage.setItem(storeKey(year), JSON.stringify(data));
  } catch {
    // Sin almacenamiento: se recalcula la próxima vez
  }
}

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

export function analysePixels(data) {
  let lum = 0;
  let wr = 0;
  let wg = 0;
  let wb = 0;
  let wsum = 0;
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255;
    const g = data[i + 1] / 255;
    const b = data[i + 2] / 255;
    const y = 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
    lum += y > 0.008856 ? 1.16 * Math.cbrt(y) - 0.16 : 9.033 * y;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max > 0 ? (max - min) / max : 0;
    const w = 0.05 + sat * sat * max;
    wr += r * w;
    wg += g * w;
    wb += b * w;
    wsum += w;
    n++;
  }
  return {
    light: Math.min(1, Math.max(0, lum / Math.max(1, n))),
    color: [wr / wsum, wg / wsum, wb / wsum].map((v) => Math.round(v * 255))
  };
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

let sampler = null;
function sampleImage(img) {
  if (!sampler) {
    const canvas = document.createElement('canvas');
    canvas.width = SAMPLE;
    canvas.height = SAMPLE;
    sampler = canvas.getContext('2d', { willReadFrequently: true });
  }
  sampler.clearRect(0, 0, SAMPLE, SAMPLE);
  sampler.drawImage(img, 0, 0, SAMPLE, SAMPLE);
  return analysePixels(sampler.getImageData(0, 0, SAMPLE, SAMPLE).data);
}

/** Valores de demostración (?luz=demo): curva de luz anual con ruido. */
export function demoLight(year, day, total) {
  const phase = (day - 1) / total;
  const seed = Math.sin(day * 12.9898 + year * 78.233) * 43758.5453;
  const noise = seed - Math.floor(seed);
  const season = 0.5 - 0.5 * Math.cos((phase - 0.03) * Math.PI * 2);
  const light = Math.min(1, Math.max(0.05, 0.14 + season * 0.64 + (noise - 0.5) * 0.34));
  const palette = [[118, 140, 178], [150, 186, 128], [236, 196, 120], [206, 120, 70], [118, 140, 178]];
  const t = phase * 4;
  const i = Math.min(3, Math.floor(t));
  const f = t - i;
  const color = palette[i].map((c, k) => Math.round(c + (palette[i + 1][k] - c) * f + (noise - 0.5) * 40));
  return { light, color };
}

/** Miniatura de demostración: un degradado suave con el color del día. */
function demoThumb(value, day) {
  const c = document.createElement('canvas');
  c.width = 80;
  c.height = 114;
  const g = c.getContext('2d');
  const [r, gg, b] = value.color;
  const grad = g.createLinearGradient(0, 0, 80, 114);
  grad.addColorStop(0, `rgb(${Math.min(255, r + 60)}, ${Math.min(255, gg + 60)}, ${Math.min(255, b + 60)})`);
  grad.addColorStop(1, `rgb(${r * 0.5}, ${gg * 0.5}, ${b * 0.5})`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 80, 114);
  // Un "horizonte" distinto en cada día para que no parezcan iguales
  g.fillStyle = `rgba(0, 0, 0, ${0.15 + (day % 5) * 0.05})`;
  g.fillRect(0, 50 + (day % 7) * 6, 80, 114);
  return c;
}

/**
 * Carga luz y miniatura de cada día. onValue(day, value) y onThumb(day, imagen) se llaman
 * en cuanto cada uno está listo. Devuelve una función para cancelar.
 */
export function collectDays({ year, days, urlFor, onValue, onThumb, demo = false, total = 365 }) {
  let cancelled = false;

  if (demo) {
    for (let d = 1; d <= total; d++) {
      const v = demoLight(year, d, total);
      onValue(d, v);
      onThumb?.(d, demoThumb(v, d));
    }
    return () => {};
  }

  const store = readStore(year);
  const fresh = {};
  const queue = [];
  for (const day of days) {
    const url = urlFor(day);
    if (!url) continue;
    if (store[url]) {
      fresh[url] = store[url];
      onValue(day, store[url]);
    }
    queue.push({ day, url });
  }

  let dirty = false;
  let saveTimer = 0;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      writeStore(year, fresh);
      dirty = false;
    }, 500);
  };

  const worker = async () => {
    while (!cancelled && queue.length) {
      const { day, url } = queue.shift();
      try {
        const img = await loadImage(url);
        if (cancelled) return;
        onThumb?.(day, img);
        if (!fresh[url]) {
          const value = sampleImage(img);
          fresh[url] = value;
          dirty = true;
          onValue(day, value);
          save();
        }
      } catch {
        // Si una foto no se puede leer, su prisma se queda plano
      }
    }
  };

  for (let i = 0; i < CONCURRENCY; i++) worker();
  if (Object.keys(store).length !== Object.keys(fresh).length) save();

  return () => {
    cancelled = true;
    if (dirty) writeStore(year, fresh);
  };
}
