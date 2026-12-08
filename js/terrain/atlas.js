/**
 * Terreno de luz · Atlas de miniaturas
 * Las 365 miniaturas diminutas (80 × 114) en una sola textura de 2048 × 2048.
 * Así la tapa de cada prisma muestra su foto con una única textura y una única
 * llamada de dibujo. La textura se sube a la GPU por tandas, no foto a foto.
 */
import * as THREE from 'three';

export const ATLAS_SIZE = 2048;
export const ATLAS_COLS = 24;
/* Celda con 1 px de margen alrededor (evita que se mezclen fotos vecinas al alejarse) */
export const STRIDE_X = 84;
export const STRIDE_Y = 118;
export const PAD = 2;

export class ThumbAtlas {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = ATLAS_SIZE;
    this.canvas.height = ATLAS_SIZE;
    this.ctx = this.canvas.getContext('2d');
    this.ctx.fillStyle = '#000000';
    this.ctx.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.generateMipmaps = true;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.flipY = false;
    this.dirty = false;
    this.timer = 0;
  }

  /** Posición de la celda de un día (en celdas). */
  static cellOf(day) {
    const i = day - 1;
    return { cx: i % ATLAS_COLS, cy: Math.floor(i / ATLAS_COLS) };
  }

  draw(day, source) {
    const { cx, cy } = ThumbAtlas.cellOf(day);
    const x = cx * STRIDE_X;
    const y = cy * STRIDE_Y;
    // Se dibuja un poco más grande que la celda útil: el margen repite el borde de la foto
    this.ctx.drawImage(source, x, y, STRIDE_X, STRIDE_Y);
    this.ctx.drawImage(source, x + PAD, y + PAD, STRIDE_X - PAD * 2, STRIDE_Y - PAD * 2);
    this.schedule();
  }

  schedule() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = 0;
      this.texture.needsUpdate = true;
    }, 220);
  }

  setAnisotropy(n) {
    this.texture.anisotropy = n;
  }

  dispose() {
    clearTimeout(this.timer);
    this.texture.dispose();
  }
}
