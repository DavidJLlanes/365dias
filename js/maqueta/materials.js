/**
 * Maqueta · Materiales
 * - Mesa de roble claro: veta dibujada una vez en un canvas (sin descargas).
 * - Atlas con las miniaturas de los 365 días en una sola textura.
 * Todo se genera en el navegador: la vista no descarga ninguna textura extra.
 */
import * as THREE from 'three';

/* ------------------------------------------------------------------ Ruido */

function hash(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function valueNoise(x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi);
  const b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1);
  const d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x, y, octaves = 4) {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x * f, y * f) * amp;
    f *= 2;
    amp *= 0.5;
  }
  return sum;
}

/* ------------------------------------------------------------------ Mesa */

/**
 * Roble claro en tablas largas: la veta corre a lo largo (eje V de la textura).
 * Devuelve el color y un mapa de rugosidad (la veta abierta brilla menos).
 */
export function createWoodTextures(size = 512) {
  const color = document.createElement('canvas');
  color.width = size;
  color.height = size;
  const rough = document.createElement('canvas');
  rough.width = size;
  rough.height = size;
  const cg = color.getContext('2d');
  const rg = rough.getContext('2d');
  const ci = cg.createImageData(size, size);
  const ri = rg.createImageData(size, size);

  const PLANKS = 4;
  const base = [226, 212, 190];
  const dark = [196, 176, 146];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const plank = Math.floor(u * PLANKS);
      const pu = u * PLANKS - plank;
      const seed = plank * 17.3;
      // Veta: anillos estirados a lo largo, deformados por ruido. El ruido se toma sobre un
      // círculo en V para que la textura se repita sin costura a lo largo de la mesa.
      const ang = v * Math.PI * 2;
      const cx = Math.cos(ang) * 0.9;
      const sy = Math.sin(ang) * 0.9;
      const warp = (fbm(u * 3 + seed + cx, sy + seed, 3) - 0.5) * 0.7;
      const ring = 0.5 + 0.5 * Math.sin((pu * 5 + warp + seed) * Math.PI * 2);
      const fine = fbm(u * 120 + seed + cx * 3, sy * 3, 2);
      const grain = Math.pow(ring, 3) * 0.32 + fine * 0.22;
      const tone = 0.92 + hash(plank, 3.1) * 0.12;
      // Junta entre tablas, apenas marcada
      const joint = Math.min(1, Math.min(pu, 1 - pu) * size / PLANKS / 1.6);
      const k = Math.min(1, grain);
      const i = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) {
        const val = (base[c] + (dark[c] - base[c]) * k) * tone * (0.72 + 0.28 * joint);
        ci.data[i + c] = Math.max(0, Math.min(255, val));
      }
      ci.data[i + 3] = 255;
      const r = 150 + k * 70 + (1 - joint) * 30;
      ri.data[i] = r;
      ri.data[i + 1] = r;
      ri.data[i + 2] = r;
      ri.data[i + 3] = 255;
    }
  }
  cg.putImageData(ci, 0, 0);
  rg.putImageData(ri, 0, 0);

  const map = new THREE.CanvasTexture(color);
  map.colorSpace = THREE.SRGBColorSpace;
  const roughnessMap = new THREE.CanvasTexture(rough);
  for (const t of [map, roughnessMap]) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
  }
  return { map, roughnessMap };
}

/* ------------------------------------------------------------------ Atlas */

export const ATLAS_SIZE = 2048;
export const ATLAS_COLS = 24;
/* Celda de 84 × 118 con 2 px de margen que repite el borde de la foto */
export const STRIDE_X = 84;
export const STRIDE_Y = 118;
export const PAD = 2;

export class ThumbAtlas {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = ATLAS_SIZE;
    this.canvas.height = ATLAS_SIZE;
    this.ctx = this.canvas.getContext('2d');
    this.ctx.fillStyle = '#e9e3d8';
    this.ctx.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.generateMipmaps = true;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.flipY = false;
    this.timer = 0;
  }

  static cellOf(day) {
    const i = day - 1;
    return { cx: i % ATLAS_COLS, cy: Math.floor(i / ATLAS_COLS) };
  }

  draw(day, source) {
    const { cx, cy } = ThumbAtlas.cellOf(day);
    const x = cx * STRIDE_X;
    const y = cy * STRIDE_Y;
    this.ctx.drawImage(source, x, y, STRIDE_X, STRIDE_Y);
    this.ctx.drawImage(source, x + PAD, y + PAD, STRIDE_X - PAD * 2, STRIDE_Y - PAD * 2);
    // La textura se sube a la GPU por tandas, no foto a foto
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = 0;
      this.texture.needsUpdate = true;
    }, 220);
  }

  dispose() {
    clearTimeout(this.timer);
    this.texture.dispose();
  }
}

/* ------------------------------------------------------------------ Sombra de contacto */

/** Mancha difusa para la sombra que deja la copia al levantarse del bloque. */
export function softShadowTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 6, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.22)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
