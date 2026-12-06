import * as THREE from 'three';
import { GALLERY_CONFIG, formatDayInfo } from './config.js?v=13';

/**
 * Generador determinista de números pseudoaleatorios por día,
 * para dar un matiz sutil y único a cada tarjeta numerada de marcador de posición.
 */
function seededRandom(seed) {
  let x = Math.sin(seed * 9301 + 49297) * 233280;
  return x - Math.floor(x);
}

let cachedGrainCanvas = null;

function getGrainCanvas() {
  if (cachedGrainCanvas) return cachedGrainCanvas;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const gCtx = c.getContext('2d');
  gCtx.fillStyle = 'rgba(25, 22, 18, 0.025)';
  for (let i = 0; i < 65; i++) {
    const gx = seededRandom(i * 17 + 3) * 64;
    const gy = seededRandom(i * 31 + 9) * 64;
    gCtx.fillRect(gx, gy, 1.2, 1.2);
  }
  cachedGrainCanvas = c;
  return c;
}

/**
 * Crea una textura de tarjeta numerada elegante de marcador de posición.
 */
export function createPlaceholderPaintingTexture(dayIndex) {
  const width = 320;
  const height = 458;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  const info = formatDayInfo(dayIndex);
  const padded = String(dayIndex).padStart(3, '0');

  // Fondo papel archival cálido
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, '#f5f2eb');
  bgGrad.addColorStop(1, '#eae5da');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Grano sutil de papel (patrón pre-cacheado de alto rendimiento)
  const grainPattern = ctx.createPattern(getGrainCanvas(), 'repeat');
  if (grainPattern) {
    ctx.fillStyle = grainPattern;
    ctx.fillRect(0, 0, width, height);
  }

  // Trazo minimalista generativo (tinta sumi + acento dorado) para diferenciar cada día
  const r1 = seededRandom(dayIndex * 3 + 1);
  const r2 = seededRandom(dayIndex * 5 + 2);
  const r3 = seededRandom(dayIndex * 7 + 3);

  ctx.save();
  ctx.translate(width * 0.5, height * 0.44);

  // Anillo o trazo orgánico sutil de fondo
  ctx.strokeStyle = 'rgba(20, 20, 20, 0.11)';
  ctx.lineWidth = 10 + r1 * 14;
  ctx.lineCap = 'round';
  ctx.beginPath();
  const radius = 58 + r2 * 36;
  const startAngle = r1 * Math.PI * 2;
  const endAngle = startAngle + Math.PI * (0.9 + r3 * 1.15);
  ctx.arc(0, 0, radius, startAngle, endAngle);
  ctx.stroke();

  // Pincelada dorada muy delicada
  ctx.strokeStyle = 'rgba(182, 143, 58, 0.28)';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(-68 + r2 * 30, 42 - r1 * 55);
  ctx.quadraticCurveTo(r3 * 40 - 20, -25, 64 - r1 * 24, -48 + r2 * 60);
  ctx.stroke();
  ctx.restore();

  // Marco interior tipo paspartú
  ctx.strokeStyle = 'rgba(20, 20, 20, 0.14)';
  ctx.lineWidth = 1;
  ctx.strokeRect(18, 18, width - 36, height - 36);

  // Cabecera superior izquierda / derecha
  ctx.fillStyle = 'rgba(20, 20, 20, 0.48)';
  ctx.font = '400 11px "Helvetica Neue", Helvetica, Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('365Fotos.es', 32, 42);

  ctx.textAlign = 'right';
  ctx.fillText(`${dayIndex} / ${GALLERY_CONFIG.totalDays}`, width - 32, 42);

  // Número protagonista centrado
  ctx.fillStyle = 'rgba(18, 18, 18, 0.86)';
  ctx.font = '300 68px "Helvetica Neue", Helvetica, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(padded, width * 0.5, height * 0.48);

  // Línea divisoria mínima
  ctx.strokeStyle = 'rgba(20, 20, 20, 0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(width * 0.5 - 24, height * 0.59);
  ctx.lineTo(width * 0.5 + 24, height * 0.59);
  ctx.stroke();

  // Fecha y pie
  ctx.fillStyle = 'rgba(20, 20, 20, 0.72)';
  ctx.font = '500 15px "Helvetica Neue", Helvetica, Arial, sans-serif';
  ctx.fillText(info.dateLabel.toUpperCase(), width * 0.5, height * 0.65);

  ctx.fillStyle = 'rgba(20, 20, 20, 0.36)';
  ctx.font = '400 10px "Helvetica Neue", Helvetica, Arial, sans-serif';
  ctx.fillText('MARCADOR DE POSICIÓN', width * 0.5, height - 36);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Crea la textura suave de sombra proyectada debajo de cada cuadro.
 */
export function createShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createRadialGradient(128, 128, 10, 128, 128, 124);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.36)');
  grad.addColorStop(0.5, 'rgba(0, 0, 0, 0.15)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Crea una textura de bokeh circular suave para las partículas de luz.
 */
export function createBokehTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255, 252, 240, 1)');
  grad.addColorStop(0.28, 'rgba(255, 246, 214, 0.85)');
  grad.addColorStop(0.55, 'rgba(255, 238, 185, 0.25)');
  grad.addColorStop(1, 'rgba(255, 238, 185, 0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Crea una textura de resplandor vertical/horizontal para el pilar central de luz.
 */
export function createPillarGlowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createRadialGradient(128, 128, 4, 128, 128, 126);
  grad.addColorStop(0, 'rgba(255, 255, 250, 1)');
  grad.addColorStop(0.32, 'rgba(255, 250, 232, 0.72)');
  grad.addColorStop(0.68, 'rgba(245, 237, 212, 0.18)');
  grad.addColorStop(1, 'rgba(245, 237, 212, 0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createFloorTileOverlayTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#aba79f';
  ctx.fillRect(0, 0, size, size);

  const grain = ctx.createPattern(getGrainCanvas(), 'repeat');
  if (grain) {
    ctx.fillStyle = grain;
    ctx.fillRect(0, 0, size, size);
  }

  // Juntas arquitectónicas finas de losas de hormigón pulido
  ctx.strokeStyle = 'rgba(48, 45, 40, 0.14)';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, size - 1, size - 1);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.beginPath();
  ctx.moveTo(1.5, 1.5);
  ctx.lineTo(size - 1, 1.5);
  ctx.moveTo(1.5, 1.5);
  ctx.lineTo(1.5, size - 1);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(54, 54);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function createGalleryFloorTexture() {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;
  const maxR = size / 2;

  // Base de microcemento pulido de museo
  const radGrad = ctx.createRadialGradient(cx, cy, 8, cx, cy, maxR);
  radGrad.addColorStop(0.0, '#d8d4ca');
  radGrad.addColorStop(0.14, '#bdb9b0');
  radGrad.addColorStop(0.65, '#a8a49c');
  radGrad.addColorStop(0.92, '#9a968e');
  radGrad.addColorStop(0.985, '#b6b2aa');
  radGrad.addColorStop(1.0, '#8d8981');
  ctx.fillStyle = radGrad;
  ctx.fillRect(0, 0, size, size);

  // Grano pétreo sutil
  const grain = ctx.createPattern(getGrainCanvas(), 'repeat');
  if (grain) {
    ctx.fillStyle = grain;
    ctx.fillRect(0, 0, size, size);
  }

  // Juntas arquitectónicas concéntricas y radiales del suelo de galería
  ctx.strokeStyle = 'rgba(42, 40, 36, 0.08)';
  ctx.lineWidth = 1;
  [0.24, 0.48, 0.72, 0.88, 0.965].forEach((ratio) => {
    ctx.beginPath();
    ctx.arc(cx, cy, maxR * ratio, 0, Math.PI * 2);
    ctx.stroke();
  });

  ctx.strokeStyle = 'rgba(42, 40, 36, 0.06)';
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (maxR * 0.12), cy + Math.sin(a) * (maxR * 0.12));
    ctx.lineTo(cx + Math.cos(a) * maxR, cy + Math.sin(a) * maxR);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function createGalleryCeilingTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;
  const maxR = size / 2;

  ctx.clearRect(0, 0, size, size);
  const grad = ctx.createRadialGradient(cx, cy, maxR * 0.82, cx, cy, maxR);
  grad.addColorStop(0.0, 'rgba(130, 127, 120, 0)');
  grad.addColorStop(0.18, 'rgba(126, 123, 116, 0.85)');
  grad.addColorStop(0.65, 'rgba(116, 113, 106, 0.96)');
  grad.addColorStop(0.92, 'rgba(156, 152, 144, 0.98)');
  grad.addColorStop(1.0, 'rgba(110, 107, 100, 1)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createSpotBeamTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, 'rgba(255, 250, 234, 0.36)');
  grad.addColorStop(0.25, 'rgba(255, 248, 230, 0.16)');
  grad.addColorStop(0.65, 'rgba(255, 246, 226, 0.04)');
  grad.addColorStop(1.0, 'rgba(255, 246, 226, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Crea una textura repetible de pared circular con bañadores parabólicos de museo
 * alineados con precisión bajo cada foco (cero sobreexposición).
 */
export function createGalleryWallTexture() {
  const width = 512;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // 1. Base arquitectónica gris piedra cálido / greige mate
  const vGrad = ctx.createLinearGradient(0, 0, 0, height);
  vGrad.addColorStop(0.0, '#7f7c75');
  vGrad.addColorStop(0.32, '#848078');
  vGrad.addColorStop(0.56, '#8d8980');
  vGrad.addColorStop(0.76, '#8e8a81');
  vGrad.addColorStop(0.8, '#6a6760');
  vGrad.addColorStop(1.0, '#58554f');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, width, height);

  // 2. Vetas orgánicas de estuco / cal mineral (limewash) con envoltura horizontal sin costuras
  for (let i = 0; i < 84; i++) {
    const cx = seededRandom(i * 13 + 7) * width;
    const cy = 120 + seededRandom(i * 29 + 11) * 310;
    const rx = 24 + seededRandom(i * 41 + 3) * 58;
    const ry = 18 + seededRandom(i * 53 + 19) * 44;
    const isLight = i % 2 === 0;
    const alpha = 0.018 + seededRandom(i * 67 + 5) * 0.022;

    for (const offsetX of [-width, 0, width]) {
      const px = cx + offsetX;
      if (px + rx < 0 || px - rx > width) continue;
      ctx.save();
      ctx.translate(px, cy);
      ctx.scale(1, ry / rx);
      const cloud = ctx.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx);
      cloud.addColorStop(0, isLight ? `rgba(242, 238, 228, ${alpha})` : `rgba(68, 65, 59, ${alpha})`);
      cloud.addColorStop(0.65, isLight ? `rgba(235, 230, 220, ${(alpha * 0.45).toFixed(4)})` : `rgba(74, 71, 65, ${(alpha * 0.45).toFixed(4)})`);
      cloud.addColorStop(1, 'rgba(136, 133, 126, 0)');
      ctx.fillStyle = cloud;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // 3. Grano mineral fino de cal mate
  const grainPattern = ctx.createPattern(getGrainCanvas(), 'repeat');
  if (grainPattern) {
    ctx.fillStyle = grainPattern;
    ctx.fillRect(0, 0, width, height);
  }

  // 4. Parábola esculpida de luz (nace exactamente bajo el foco en y=294 y baña el cuadro)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(256, 294);
  ctx.quadraticCurveTo(372, 314, 452, 408);
  ctx.lineTo(60, 408);
  ctx.quadraticCurveTo(140, 314, 256, 294);
  ctx.closePath();

  const scallopGrad = ctx.createRadialGradient(256, 326, 14, 256, 344, 206);
  scallopGrad.addColorStop(0.0, 'rgba(246, 242, 232, 0.72)');
  scallopGrad.addColorStop(0.38, 'rgba(230, 226, 216, 0.46)');
  scallopGrad.addColorStop(0.76, 'rgba(198, 194, 185, 0.15)');
  scallopGrad.addColorStop(1.0, 'rgba(141, 137, 128, 0)');
  ctx.filter = 'blur(10px)';
  ctx.fillStyle = scallopGrad;
  ctx.fill();
  ctx.restore();

  // Punto cálido superior justo donde incide el haz del foco (y=302)
  const hotGrad = ctx.createRadialGradient(256, 304, 4, 256, 308, 72);
  hotGrad.addColorStop(0.0, 'rgba(255, 251, 240, 0.42)');
  hotGrad.addColorStop(0.55, 'rgba(245, 240, 228, 0.14)');
  hotGrad.addColorStop(1.0, 'rgba(228, 224, 214, 0)');
  ctx.fillStyle = hotGrad;
  ctx.fillRect(160, 270, 192, 76);

  // 5. Máscara alfa superior suave para fundirse sin línea con la atmósfera
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  const alphaMask = ctx.createLinearGradient(0, 0, 0, height);
  alphaMask.addColorStop(0.0, 'rgba(0, 0, 0, 0)');
  alphaMask.addColorStop(0.14, 'rgba(0, 0, 0, 0.5)');
  alphaMask.addColorStop(0.32, 'rgba(0, 0, 0, 1)');
  alphaMask.addColorStop(1.0, 'rgba(0, 0, 0, 1)');
  ctx.fillStyle = alphaMask;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(GALLERY_CONFIG.totalDays, 1);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Crea la textura del título luminoso sobre el cuadro 1 ("El comienzo").
 */
export function createOpeningTitleTexture(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '500 68px "Helvetica Neue", Helvetica, Inter, Arial, sans-serif';

  ctx.shadowColor = 'rgba(255, 255, 255, 0.95)';
  ctx.shadowBlur = 24;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);
  ctx.shadowBlur = 8;
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Administra la carga de imágenes reales desde /images o la generación de tarjetas numeradas.
 */
export class PaintingTextureManager {
  constructor() {
    this.manifest = { mode: 'placeholder', extension: 'webp', availableDays: [] };
    this.loader = new THREE.TextureLoader();
    this.cache = new Map();
    this.pending = new Map();
    this.loadedCount = 0;
    this.total = GALLERY_CONFIG.totalDays;
    this.onProgressCallbacks = [];
  }

  async init() {
    try {
      const res = await fetch('./images/manifest.json', { cache: 'no-store' });
      if (res.ok) {
        this.manifest = await res.json();
      }
    } catch {
      // Mantiene modo marcador de posición
    }
  }

  getImageUrlForDay(dayIndex) {
    const padded = String(dayIndex).padStart(4, '0');
    const ts = this.manifest?.timestampsByDay?.[dayIndex] || '';
    const suffix = ts ? `?v=${ts}` : '';

    if (this.manifest?.filesByDay?.[dayIndex]) {
      return `./${this.manifest.filesByDay[dayIndex]}${suffix}`;
    }
    if (this.manifest?.mode === 'all') {
      const ext = this.manifest.extension || 'webp';
      return `./images/${padded}.${ext}${suffix}`;
    }
    if (
      this.manifest?.mode === 'custom' &&
      Array.isArray(this.manifest.availableDays) &&
      this.manifest.availableDays.includes(dayIndex)
    ) {
      const ext = this.manifest.extension || 'webp';
      return `./images/${padded}.${ext}${suffix}`;
    }
    return null;
  }

  async syncManifestChanges() {
    const prevFiles = this.manifest?.filesByDay || {};
    const prevTimestamps = this.manifest?.timestampsByDay || {};
    const prevMode = this.manifest?.mode;

    try {
      const res = await fetch('./images/manifest.json', { cache: 'no-store' });
      if (!res.ok) return [];
      const nextManifest = await res.json();
      const nextFiles = nextManifest?.filesByDay || {};
      const nextTimestamps = nextManifest?.timestampsByDay || {};
      const nextMode = nextManifest?.mode;

      const changedDays = [];
      for (let d = 1; d <= this.total; d++) {
        if (
          prevFiles[d] !== nextFiles[d] ||
          prevTimestamps[d] !== nextTimestamps[d] ||
          prevMode !== nextMode
        ) {
          changedDays.push(d);
          const cached = this.cache.get(d);
          if (cached) {
            cached.dispose();
            this.cache.delete(d);
            this.loadedCount = Math.max(0, this.loadedCount - 1);
          }
          this.pending.delete(d);
        }
      }

      this.manifest = nextManifest;
      return changedDays;
    } catch {
      return [];
    }
  }

  onProgress(cb) {
    this.onProgressCallbacks.push(cb);
  }

  notifyProgress() {
    const pct = Math.min(100, Math.round((this.loadedCount / this.total) * 100));
    this.onProgressCallbacks.forEach((cb) => cb(pct, this.loadedCount, this.total));
  }

  loadDayTexture(dayIndex) {
    if (this.cache.has(dayIndex)) {
      return Promise.resolve(this.cache.get(dayIndex));
    }
    if (this.pending.has(dayIndex)) {
      return this.pending.get(dayIndex);
    }

    const url = this.getImageUrlForDay(dayIndex);
    const promise = new Promise((resolve) => {
      if (!url) {
        const tex = createPlaceholderPaintingTexture(dayIndex);
        this.cache.set(dayIndex, tex);
        this.loadedCount += 1;
        this.notifyProgress();
        resolve(tex);
        return;
      }

      this.loader.load(
        url,
        (tex) => {
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.anisotropy = 4;
          this.cache.set(dayIndex, tex);
          this.loadedCount += 1;
          this.notifyProgress();
          resolve(tex);
        },
        undefined,
        () => {
          // Si falla la carga de la imagen, vuelve al marcador de posición numerado
          const fallback = createPlaceholderPaintingTexture(dayIndex);
          this.cache.set(dayIndex, fallback);
          this.loadedCount += 1;
          this.notifyProgress();
          resolve(fallback);
        }
      );
    }).finally(() => {
      this.pending.delete(dayIndex);
    });

    this.pending.set(dayIndex, promise);
    return promise;
  }

  getProgressPercent() {
    return Math.min(100, Math.round((this.loadedCount / this.total) * 100));
  }

  loadShadowTexture() {
    if (this.manifest?.customShadow) {
      return this.loader.load('./images/shadow.png', undefined, undefined, () => {});
    }
    return createShadowTexture();
  }
}
