import * as THREE from 'three';
import { GALLERY_CONFIG, formatDayInfo, yearImagesBase } from './config.js?v=41';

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
export function createPlaceholderPaintingTexture(dayIndex, scale = 1) {
  const width = 320;
  const height = 458;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  // Safari en iPhone limita la memoria total de los canvas: si se agota, color liso
  if (!ctx) {
    const flat = new THREE.DataTexture(new Uint8Array([235, 231, 222, 255]), 1, 1);
    flat.colorSpace = THREE.SRGBColorSpace;
    flat.needsUpdate = true;
    return flat;
  }
  ctx.scale(canvas.width / width, canvas.height / height);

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
  // Una vez en la GPU, el canvas ya no hace falta: se libera para no agotar la memoria
  // de canvas del móvil al cargar los 365 cuadros (vista cenital)
  texture.onUpdate = () => {
    texture.onUpdate = null;
    canvas.width = 1;
    canvas.height = 1;
  };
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
  ctx.font = 'italic 300 76px "Cormorant Garamond", Garamond, "Times New Roman", serif';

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
 * Administra la carga de imágenes reales desde /images (o /images/AAAA) o la generación
 * de tarjetas numeradas. Cada día puede cargarse en miniatura (vista cenital y fondo)
 * o a resolución completa (cuadros cercanos a la cámara).
 */
export class PaintingTextureManager {
  constructor() {
    this.manifest = { mode: 'placeholder', extension: 'webp', availableDays: [] };
    this.loader = new THREE.TextureLoader();
    this.cache = new Map(); // clave `${día}:${calidad}`
    this.pending = new Map();
    this.loadedDays = new Set();
    this.epochs = new Map();
    this.total = GALLERY_CONFIG.totalDays;
    this.onProgressCallbacks = [];
  }

  get loadedCount() {
    return this.loadedDays.size;
  }

  manifestUrl() {
    return `${yearImagesBase()}/manifest.json`;
  }

  async init() {
    this.total = GALLERY_CONFIG.totalDays;
    try {
      const res = await fetch(this.manifestUrl(), { cache: 'no-store' });
      if (res.ok) {
        this.manifest = await res.json();
      }
    } catch {
      // Mantiene modo marcador de posición
    }
  }

  hasPhoto(dayIndex) {
    return Boolean(this.getImageUrlForDay(dayIndex));
  }

  /** Último día con foto subida (o null si el año está vacío). */
  getLatestDay() {
    const days = this.manifest?.availableDays;
    if (!Array.isArray(days) || days.length === 0) return null;
    return Math.max(...days);
  }

  getCaption(dayIndex) {
    return this.manifest?.captionsByDay?.[dayIndex] || '';
  }

  getImageUrlForDay(dayIndex) {
    const padded = String(dayIndex).padStart(4, '0');
    const ts = this.manifest?.timestampsByDay?.[dayIndex] || '';
    const suffix = ts ? `?v=${ts}` : '';
    const ext = this.manifest?.extension || 'webp';

    if (this.manifest?.filesByDay?.[dayIndex]) {
      return `/${this.manifest.filesByDay[dayIndex]}${suffix}`;
    }
    if (this.manifest?.mode === 'all') {
      return `${yearImagesBase()}/${padded}.${ext}${suffix}`;
    }
    if (
      this.manifest?.mode === 'custom' &&
      Array.isArray(this.manifest.availableDays) &&
      this.manifest.availableDays.includes(dayIndex)
    ) {
      return `${yearImagesBase()}/${padded}.${ext}${suffix}`;
    }
    return null;
  }

  getThumbUrlForDay(dayIndex) {
    const thumb = this.manifest?.thumbsByDay?.[dayIndex];
    return thumb ? `/${thumb}` : null;
  }

  /** Imagen a resolución completa para la pantalla completa (URL de la foto o la tarjeta del día). */
  getFullImageSrc(dayIndex) {
    const url = this.getImageUrlForDay(dayIndex);
    if (url) return url;
    // Tarjeta nueva: las de la sala liberan su canvas al subir a la GPU
    const tex = createPlaceholderPaintingTexture(dayIndex);
    const src = typeof tex.image?.toDataURL === 'function' ? tex.image.toDataURL('image/png') : '';
    tex.dispose();
    return src;
  }

  disposeDay(dayIndex) {
    this.epochs.set(dayIndex, (this.epochs.get(dayIndex) || 0) + 1);
    for (const q of ['thumb', 'full']) {
      const key = `${dayIndex}:${q}`;
      const cached = this.cache.get(key);
      if (cached) {
        cached.dispose();
        this.cache.delete(key);
      }
      this.pending.delete(key);
    }
    this.loadedDays.delete(dayIndex);
  }

  async syncManifestChanges() {
    const prev = this.manifest || {};
    try {
      const res = await fetch(this.manifestUrl(), { cache: 'no-store' });
      if (!res.ok) return [];
      const next = await res.json();

      const changedDays = [];
      for (let d = 1; d <= this.total; d++) {
        if (
          prev.filesByDay?.[d] !== next.filesByDay?.[d] ||
          prev.timestampsByDay?.[d] !== next.timestampsByDay?.[d] ||
          prev.thumbsByDay?.[d] !== next.thumbsByDay?.[d] ||
          prev.mode !== next.mode
        ) {
          changedDays.push(d);
          this.disposeDay(d);
        }
      }

      this.manifest = next;
      return changedDays;
    } catch {
      return [];
    }
  }

  onProgress(cb) {
    this.onProgressCallbacks.push(cb);
  }

  notifyProgress() {
    const pct = this.getProgressPercent();
    this.onProgressCallbacks.forEach((cb) => cb(pct, this.loadedCount, this.total));
  }

  /**
   * Carga la textura de un día. quality = 'thumb' usa la miniatura si existe;
   * si no la hay, usa la imagen completa.
   */
  loadDayTexture(dayIndex, quality = 'full') {
    const fullUrl = this.getImageUrlForDay(dayIndex);
    const thumbUrl = this.getThumbUrlForDay(dayIndex);
    // Sin foto, el marcador también tiene versión pequeña (vista cenital y cuadros lejanos)
    const q = quality === 'thumb' && (thumbUrl || !fullUrl) ? 'thumb' : 'full';
    const key = `${dayIndex}:${q}`;

    if (this.cache.has(key)) {
      return Promise.resolve(this.cache.get(key));
    }
    if (this.pending.has(key)) {
      return this.pending.get(key);
    }

    const url = q === 'thumb' ? thumbUrl : fullUrl;
    const epoch = this.epochs.get(dayIndex) || 0;
    let promise = null;
    const done = (tex, resolve) => {
      // Si el día cambió mientras cargaba (foto sustituida), esta textura ya no vale:
      // se libera en vez de quedarse en la caché tapando a la nueva
      if ((this.epochs.get(dayIndex) || 0) !== epoch) {
        tex.dispose();
        resolve(tex);
        return;
      }
      this.cache.set(key, tex);
      this.loadedDays.add(dayIndex);
      this.notifyProgress();
      resolve(tex);
    };

    promise = new Promise((resolve) => {
      if (!url) {
        done(createPlaceholderPaintingTexture(dayIndex, q === 'thumb' ? 0.5 : 1), resolve);
        return;
      }

      this.loader.load(
        url,
        (tex) => {
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.anisotropy = 4;
          done(tex, resolve);
        },
        undefined,
        () => {
          // Si falla la carga de la imagen, vuelve al marcador de posición numerado
          done(createPlaceholderPaintingTexture(dayIndex), resolve);
        }
      );
    }).finally(() => {
      if (this.pending.get(key) === promise) this.pending.delete(key);
    });

    this.pending.set(key, promise);
    return promise;
  }

  /** Libera la versión en miniatura cuando ya está la completa. */
  releaseThumb(dayIndex) {
    const key = `${dayIndex}:thumb`;
    const cached = this.cache.get(key);
    if (cached) {
      cached.dispose();
      this.cache.delete(key);
    }
  }

  /** Textura completa en caché de un día (o null). */
  peekFull(dayIndex) {
    return this.cache.get(`${dayIndex}:full`) || null;
  }

  /** Libera la versión completa (memoria de GPU) cuando el cuadro vuelve a la miniatura. */
  releaseFull(dayIndex) {
    const key = `${dayIndex}:full`;
    const cached = this.cache.get(key);
    if (cached) {
      cached.dispose();
      this.cache.delete(key);
    }
  }

  getProgressPercent() {
    return Math.min(100, Math.round((this.loadedCount / this.total) * 100));
  }

  loadShadowTexture() {
    if (this.manifest?.customShadow) {
      return this.loader.load('/images/shadow.png', undefined, undefined, () => {});
    }
    return createShadowTexture();
  }
}
