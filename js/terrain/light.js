/**
 * Terreno de luz · Luz de cada foto
 * Lee una miniatura de cada foto (24 × 24 px) y saca dos cosas:
 *  - light: brillo medio percibido, de 0 (negro) a 1 (blanco)
 *  - color: tono dominante, ponderado por saturación para que no lo apaguen los grises
 * Se guarda en localStorage por URL de la foto (la URL lleva ?v= y cambia si se resube),
 * así que cada foto se analiza una sola vez por navegador.
 */

const SAMPLE = 24;
const CONCURRENCY = 6;
const STORE_PREFIX = '365:luz:';

function storeKey(year) {
  return `${STORE_PREFIX}${year}`;
}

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

/** Analiza los píxeles RGBA de la muestra. */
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
    // Luminancia relativa y luego L* (0..1), que es como el ojo percibe el brillo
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

/**
 * Valores de demostración (?luz=demo): una curva de luz anual con ruido,
 * para ver el paisaje antes de que haya fotos subidas.
 */
export function demoLight(year, day, total) {
  const phase = (day - 1) / total;
  const seed = Math.sin(day * 12.9898 + year * 78.233) * 43758.5453;
  const noise = seed - Math.floor(seed);
  const season = 0.5 - 0.5 * Math.cos((phase - 0.03) * Math.PI * 2);
  const light = Math.min(1, Math.max(0.04, 0.12 + season * 0.66 + (noise - 0.5) * 0.34));
  const palette = [
    [118, 140, 178], // invierno: azules fríos
    [150, 186, 128], // primavera: verdes
    [236, 196, 120], // verano: oro
    [206, 120, 70], //  otoño: óxido
    [118, 140, 178]
  ];
  const t = phase * 4;
  const i = Math.min(3, Math.floor(t));
  const f = t - i;
  const color = palette[i].map((c, k) => Math.round(c + (palette[i + 1][k] - c) * f + (noise - 0.5) * 40));
  return { light, color };
}

/**
 * Pide la luz de todos los días con foto. onValue(day, value) se llama en cuanto
 * cada uno está listo (al momento los que ya estaban guardados).
 * Devuelve una función para cancelar.
 */
export function collectLight({ year, days, urlFor, onValue, demo = false, total = 365 }) {
  let cancelled = false;

  if (demo) {
    for (let d = 1; d <= total; d++) onValue(d, demoLight(year, d, total));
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
    } else {
      queue.push({ day, url });
    }
  }

  let dirty = false;
  let saveTimer = 0;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      // Solo se guardan las fotos que siguen existiendo
      writeStore(year, fresh);
      dirty = false;
    }, 400);
  };

  const worker = async () => {
    while (!cancelled && queue.length) {
      const { day, url } = queue.shift();
      try {
        const img = await loadImage(url);
        if (cancelled) return;
        const value = sampleImage(img);
        fresh[url] = value;
        dirty = true;
        onValue(day, value);
        save();
      } catch {
        // Si una foto no se puede leer, su prisma se queda plano
      }
    }
  };

  for (let i = 0; i < CONCURRENCY; i++) worker();
  if (!queue.length && Object.keys(store).length !== Object.keys(fresh).length) writeStore(year, fresh);

  return () => {
    cancelled = true;
    if (dirty) writeStore(year, fresh);
  };
}
