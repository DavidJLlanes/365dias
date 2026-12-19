import { GALLERY_CONFIG, yearImagesBase } from './config.js?v=42';

// La lista pública y el calendario funcionan también sin Three.js.
export class PhotoCatalog {
  constructor() {
    this.manifest = { mode: 'placeholder', extension: 'webp', availableDays: [] };
    this.total = GALLERY_CONFIG.totalDays;
  }

  getFullImageSrc(day) { return this.getImageUrlForDay(day); }

  manifestUrl() {
    return `${yearImagesBase()}/manifest.json`;
  }

  async init() {
    this.total = GALLERY_CONFIG.totalDays;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    try {
      const res = await fetch(this.manifestUrl(), { cache: 'no-store', signal: controller.signal });
      if (res.ok) {
        this.manifest = await res.json();
      }
    } catch {
      // Mantiene modo marcador de posición
    } finally {
      clearTimeout(timer);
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

  getImageUrlForDay(dayIndex, manifest = this.manifest) {
    const padded = String(dayIndex).padStart(4, '0');
    const ts = manifest?.timestampsByDay?.[dayIndex] || '';
    const suffix = ts ? `?v=${ts}` : '';
    const ext = manifest?.extension || 'webp';

    if (manifest?.filesByDay?.[dayIndex]) {
      return `/${manifest.filesByDay[dayIndex]}${suffix}`;
    }
    if (manifest?.mode === 'all') {
      return `${yearImagesBase()}/${padded}.${ext}${suffix}`;
    }
    if (
      manifest?.mode === 'custom' &&
      Array.isArray(manifest.availableDays) &&
      manifest.availableDays.includes(dayIndex)
    ) {
      return `${yearImagesBase()}/${padded}.${ext}${suffix}`;
    }
    return null;
  }

  getThumbUrlForDay(dayIndex) {
    const thumb = this.manifest?.thumbsByDay?.[dayIndex];
    return thumb ? `/${thumb}` : null;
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
          this.getImageUrlForDay(d, prev) !== this.getImageUrlForDay(d, next) ||
          prev.thumbsByDay?.[d] !== next.thumbsByDay?.[d]
        ) {
          changedDays.push(d);
          this.disposeDay?.(d);
        }
      }

      this.manifest = next;
      return changedDays;
    } catch {
      return [];
    }
  }

}
