import { openCards, picture, framedDownload, saveFile, savesWithSheet } from './cards.js?v=60';
import { framedOriginal } from './sale-photo.js?v=9';
import { RedesPanel } from './admin-redes.js?v=2';
import { matchCrop } from './crop-match.js?v=1';
import { GALLERY_CONFIG, BASE_YEAR, formatDayInfo, setGalleryYear, stepDayByDays } from '/js/config.js?v=42';
import { isImageFile, decodeImageFile, canvasToWebp } from '/js/image-codec.js?v=2';
import { copyExif } from '/js/exif-date.js?v=1';

const OUT_W = GALLERY_CONFIG.photoExportWidth || 1000;
const OUT_H = GALLERY_CONFIG.photoExportHeight || 1430;
const WEBP_QUALITY = GALLERY_CONFIG.photoWebpQuality || 0.8;
// Miniatura para la vista cenital y el archivo, e imagen para compartir en redes
const THUMB_W = 200;
const THUMB_H = 286;
const VIEW_SIDE = 2000; // copia para pantalla: lejos del original, que es lo que se vende
const DELETE_WARNING = 'Se borrará para siempre: la foto, el original, su texto, sus visitas y todas sus copias del servidor. No se puede deshacer.';
const SALE_LABEL = 'Descargar copia de venta';
const OG_W = 1200;
const OG_H = 630;

/**
 * Lee la respuesta del servidor como JSON. Si llega otra cosa (página de error de nginx por
 * tamaño, servidor reiniciándose...), devuelve un error legible en vez de «Unexpected token <».
 */
async function readJson(res) {
  const text = await res.text().catch(() => '');
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    if (res.status === 413) return { error: 'El archivo supera el tamaño que admite el servidor.' };
    if (res.status === 401 || res.status === 403) return { error: 'Sesión caducada: cierra y vuelve a abrir el panel para entrar de nuevo.' };
    if (res.status === 429) return { error: 'Demasiados intentos. Espera unos minutos.' };
    if (res.status >= 500) return { error: `El servidor no responde ahora mismo (error ${res.status}). Prueba en un momento.` };
    return { error: `Respuesta inesperada del servidor (${res.status}).` };
  }
}

async function canvasJpeg(width, height, quality, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No hay memoria para preparar el JPG completo.');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = 'high';
    draw(ctx);
    const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (jpeg?.type !== 'image/jpeg') throw new Error('No se pudo crear el JPG completo. Prueba con un JPEG original.');
    return jpeg;
  } finally {
    canvas.width = canvas.height = 1;
  }
}

const sizeOf = image => ({ width: image.naturalWidth || image.width, height: image.naturalHeight || image.height });

/** Copia para ampliar en la web: solo el recorte de la galería. La foto entera no sale del servidor. */
function viewJpeg(image, area, quality) {
  const { width, height } = sizeOf(image);
  const turned = area.rotation % 180 !== 0;
  const fullW = turned ? height : width, fullH = turned ? width : height;
  const scale = Math.min(1, VIEW_SIDE / Math.max(area.w * fullW, area.h * fullH));
  const w = Math.round(area.w * fullW * scale), h = Math.round(area.h * fullH * scale);
  return canvasJpeg(w, h, quality, ctx => {
    ctx.translate((0.5 - area.x) * fullW * scale, (0.5 - area.y) * fullH * scale);
    ctx.rotate(area.rotation * Math.PI / 180);
    ctx.drawImage(image, -width * scale / 2, -height * scale / 2, width * scale, height * scale);
  });
}

async function uploadBundle(url, source, image, area, crop, progress) {
  const header = new Uint8Array(await source.slice(0, 3).arrayBuffer());
  const jpeg = header[0] === 255 && header[1] === 216 && header[2] === 255;
  let original = source;
  if (!jpeg) {
    // Convertir a JPG pierde los datos de la cámara: se copian de la foto de partida
    const { width, height } = sizeOf(image);
    const converted = await canvasJpeg(width, height, 1, ctx => ctx.drawImage(image, 0, 0, width, height));
    const [from, to] = await Promise.all([source, converted].map(async b => new Uint8Array(await b.arrayBuffer())));
    original = new Blob([copyExif(from, to)], { type: 'image/jpeg' });
  }
  const view = await viewJpeg(image, area, 0.94);
  const bundle = new Blob([original, view, crop]);
  const params = new URLSearchParams({ original: original.size, view: view.size, crop: crop.size,
    recorte: JSON.stringify(area) });
  const chunk = 896 * 1024;
  for (let offset = 0; offset < bundle.size; offset += chunk) {
    params.set('offset', offset);
    const res = await fetch(url + '&' + params, {
      method: 'POST', body: bundle.slice(offset, offset + chunk, 'application/octet-stream')
    });
    const data = await readJson(res);
    if (!res.ok) throw new Error(data.error || 'No se pudo guardar el original.');
    if (data.ok && offset + chunk >= bundle.size) return data;
    if (!data.id || data.offset !== offset + chunk) throw new Error('Subida incompleta. Inténtalo de nuevo.');
    params.set('id', data.id);
    progress(Math.floor(100 * data.offset / bundle.size));
  }
  throw new Error('Falta la confirmación del servidor.');
}

/** Guarda en el servidor una copia con marco (venta o descarga), en bloques que caben tras cualquier proxy. */
async function uploadFramed(kind, { year, day, updatedAt }, file, progress) {
  const params = new URLSearchParams({ year, v: updatedAt, total: file.size });
  const chunk = 896 * 1024;
  for (let offset = 0; offset < file.size; offset += chunk) {
    params.set('offset', offset);
    const res = await fetch(`/api/admin/photos/${day}/${kind}?${params}`, {
      method: 'POST', body: file.slice(offset, offset + chunk, 'application/octet-stream')
    });
    const data = await readJson(res);
    if (!res.ok) throw new Error(data.error || 'No se pudo guardar la copia con marco.');
    if (data.ok) return;
    params.set('id', data.id);
    progress?.(Math.floor(100 * data.offset / file.size));
  }
  throw new Error('Falta la confirmación del servidor.');
}

class AdminApp {
  constructor() {
    this.photos = [];
    this.nextEmptyDay = 1;
    this.todayDay = 1;
    this.selectedDay = 1;

    // Estado del recortador
    this.sourceImage = null; // HTMLImageElement | ImageBitmap
    this.sourceWidth = 0;
    this.sourceHeight = 0;
    this.rotation = 0; // 0, 90, 180, 270
    this.zoomPercent = 100; // 100..400 relativo a cobertura total (cover)
    this.panX = 0; // En coordenadas de exportación (OUT_W x OUT_H)
    this.panY = 0;
    this.isPanning = false;
    this.lastPointer = { x: 0, y: 0 };
    this.previewUrl = null;
    this.previewTimer = null;
    this.deleteConfirmDay = null;
    this.deleteConfirmTimer = null;
    this.toastTimer = null;
    this.isUploading = false;
    this.year = this.readYearFromUrl();
    this.years = [BASE_YEAR];
    this.deletePhotoConfirm = false;
    this.deletePhotoTimer = null;
    this.variantsRunning = false;
    setGalleryYear(this.year);

    this.ending = document.getElementById('ending-text');
    this.endingSave = document.getElementById('ending-save');
    this.saleBtn = document.getElementById('download-sale');
    this.saleBtn.onclick = () => this.downloadSale();
    this.originalLink = document.getElementById('download-original');
    this.originalLink.onclick = e => {
      if (!savesWithSheet()) return; // el navegador descarga el enlace él solo
      e.preventDefault();
      this.downloadOriginal();
    };
    this.cards = document.getElementById('admin-cards');
    this.cards.onclick = () => {
      const photo = this.getSelectedPhotoInfo();
      if (!photo?.hasPhoto) return;
      openCards({ year: this.year, day: photo.day,
        src: photo.url, plain: true });
    };
    this.ending.oninput = () => { this.endingSave.disabled = false; };
    this.endingSave.onclick = async () => {
      const year = this.year;
      this.endingSave.disabled = true;
      try {
        const res = await fetch(this.apiUrl('/api/admin/reflexion'), { method: 'PUT',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: this.ending.value }) });
        if (!res.ok) throw new Error();
        this.showToast('Reflexión de ' + year + ' guardada', 'ok');
      } catch {
        if (this.year === year) this.endingSave.disabled = false;
        this.showToast('No se pudo guardar la reflexión', 'error');
      }
    };
    this.bindElements();
    this.bindEvents();
    this.loadPhotos(true).then(() => this.completePhotos());
    this.loadStats();
    this.watchBackup();
    this.loadProyecto();
    this.initSaleSettings();
  }

  readYearFromUrl() {
    const y = Number.parseInt(new URLSearchParams(window.location.search).get('year') || '', 10);
    return Number.isInteger(y) && y >= BASE_YEAR ? y : new Date().getFullYear() < BASE_YEAR ? BASE_YEAR : new Date().getFullYear();
  }

  apiUrl(pathname) {
    return `${pathname}?year=${this.year}`;
  }

  bindElements() {
    this.statsCountEl = document.getElementById('stats-count');
    this.statsProgressFillEl = document.getElementById('stats-progress-fill');

    this.studioSectionEl = document.getElementById('studio-section');
    this.selectedDayTitleEl = document.getElementById('selected-day-title');
    this.selectedDayStatusEl = document.getElementById('selected-day-status');
    this.prevDayBtn = document.getElementById('prev-day-btn');
    this.nextDayBtn = document.getElementById('next-day-btn');
    this.daySelectEl = document.getElementById('day-select');
    this.jumpNextEmptyBtn = document.getElementById('jump-next-empty-btn');
    this.jumpTodayBtn = document.getElementById('jump-today-btn');

    this.cropFrameBezelEl = document.getElementById('crop-frame-bezel');
    this.cropViewportEl = document.getElementById('crop-viewport');
    this.cropCanvasEl = document.getElementById('crop-canvas');
    this.cropCtx = this.cropCanvasEl.getContext('2d');
    this.cropGridEl = document.getElementById('crop-grid');
    this.cropEmptyStateEl = document.getElementById('crop-empty-state');
    this.existingBgPreviewEl = document.getElementById('existing-bg-preview');
    this.existingBgImgEl = document.getElementById('existing-bg-img');
    this.dropTitleEl = document.getElementById('drop-title');
    this.chooseFileBtn = document.getElementById('choose-file-btn');
    this.editExistingBtn = document.getElementById('edit-existing-btn');
    this.photoFileInputEl = document.getElementById('photo-file-input');

    this.zoomSliderEl = document.getElementById('zoom-slider');
    this.zoomValueEl = document.getElementById('zoom-value');
    this.zoomOutBtn = document.getElementById('zoom-out-btn');
    this.zoomInBtn = document.getElementById('zoom-in-btn');
    this.rotateLeftBtn = document.getElementById('rotate-left-btn');
    this.rotateRightBtn = document.getElementById('rotate-right-btn');
    this.resetCropBtn = document.getElementById('reset-crop-btn');
    this.toggleGridBtn = document.getElementById('toggle-grid-btn');

    this.miniPreviewImgEl = document.getElementById('mini-preview-img');
    this.miniPreviewEmptyEl = document.getElementById('mini-preview-empty');
    this.exportMetaEl = document.getElementById('export-meta');
    this.resolutionNoteEl = document.getElementById('resolution-note');
    this.replaceFileBtn = document.getElementById('replace-file-btn');
    this.uploadBtn = document.getElementById('upload-btn');

    this.monthFilterEl = document.getElementById('month-filter');
    this.statusFilterEl = document.getElementById('status-filter');
    this.daySearchEl = document.getElementById('day-search');
    this.daysGridEl = document.getElementById('days-grid');
    this.toastEl = document.getElementById('toast');

    this.yearSelectEl = document.getElementById('year-select');
    this.tourPick = document.getElementById('tour-pick');
    this.captionBlockEl = document.getElementById('caption-block');
    this.captionInputEl = document.getElementById('caption-input');
    this.captionCountEl = document.getElementById('caption-count');
    this.captionSaveBtn = document.getElementById('caption-save-btn');
    this.deletePhotoBtn = document.getElementById('delete-photo-btn');
    this.variantsStatusEl = document.getElementById('variants-status');
    this.statTodayEl = document.getElementById('stat-today');
    this.stat7El = document.getElementById('stat-7');
    this.stat30El = document.getElementById('stat-30');
    this.statTopEl = document.getElementById('stat-top');

    this.publishModeEl = document.getElementById('publish-mode');
    this.publishAtEl = document.getElementById('publish-at');
    this.publishStateEl = document.getElementById('publish-state');
    this.publishSaveBtn = document.getElementById('publish-save-btn');
    this.publishNowBtn = document.getElementById('publish-now-btn');

    this.proyectoImgEl = document.getElementById('proyecto-photo-img');
    this.proyectoEmptyEl = document.getElementById('proyecto-photo-empty');
    this.proyectoPhotoBtn = document.getElementById('proyecto-photo-btn');
    this.proyectoPhotoDelBtn = document.getElementById('proyecto-photo-del');
    this.proyectoPhotoInput = document.getElementById('proyecto-photo-input');
    this.proyectoTextEl = document.getElementById('proyecto-text-input');
    this.proyectoSaveBtn = document.getElementById('proyecto-text-save');

    // Mostrar cuadrícula activa por defecto cuando haya imagen
    this.cropGridEl.classList.add('is-visible');
  }

  bindEvents() {
    this.prevDayBtn.addEventListener('click', () => {
      this.selectDay(stepDayByDays(this.selectedDay, -1));
    });

    this.nextDayBtn.addEventListener('click', () => {
      this.selectDay(stepDayByDays(this.selectedDay, 1));
    });

    this.daySelectEl.addEventListener('change', () => {
      const day = Number.parseInt(this.daySelectEl.value, 10);
      if (Number.isInteger(day)) this.selectDay(day);
    });

    this.jumpNextEmptyBtn.addEventListener('click', () => {
      this.selectDay(this.nextEmptyDay || 1);
    });

    this.jumpTodayBtn.addEventListener('click', () => {
      this.selectDay(this.todayDay || 1);
    });

    this.chooseFileBtn.addEventListener('click', () => this.photoFileInputEl.click());
    this.replaceFileBtn.addEventListener('click', () => this.photoFileInputEl.click());

    this.editExistingBtn.addEventListener('click', async () => {
      const photo = this.getSelectedPhotoInfo();
      if (photo?.original) {
        try {
          const res = await fetch(this.apiUrl(`/api/admin/photos/${photo.day}/original`), { cache: 'no-store' });
          if (!res.ok) throw new Error();
          const source = await res.blob();
          if (photo === this.getSelectedPhotoInfo()) await this.loadImageFile(source);
        } catch {
          this.showToast('No se pudo abrir el original.', 'error');
        }
      } else if (photo?.url) {
        this.loadImageFromUrl(photo.url);
      }
    });

    this.photoFileInputEl.addEventListener('change', () => {
      const file = this.photoFileInputEl.files?.[0];
      if (file) this.loadImageFile(file);
      this.photoFileInputEl.value = '';
    });

    // Arrastrar y soltar en el visor
    ['dragenter', 'dragover'].forEach((evt) => {
      this.cropFrameBezelEl.addEventListener(evt, (e) => {
        e.preventDefault();
        this.cropFrameBezelEl.classList.add('is-dragover');
      });
    });

    ['dragleave', 'drop'].forEach((evt) => {
      this.cropFrameBezelEl.addEventListener(evt, (e) => {
        e.preventDefault();
        this.cropFrameBezelEl.classList.remove('is-dragover');
      });
    });

    this.cropFrameBezelEl.addEventListener('drop', (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (isImageFile(file)) {
        this.loadImageFile(file);
      }
    });

    // Pegar imagen con Ctrl+V
    window.addEventListener('paste', (e) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (!isImageFile(file)) continue;
          if (file) {
            this.loadImageFile(file);
            break;
          }
        }
      }
    });

    // Interacción del recortador (arrastrar para encuadrar)
    this.cropViewportEl.addEventListener('pointerdown', (e) => {
      if (!this.sourceImage || e.button > 0) return;
      e.preventDefault();
      this.isPanning = true;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.cropViewportEl.classList.add('is-panning');
      this.cropViewportEl.setPointerCapture(e.pointerId);
    });

    this.cropViewportEl.addEventListener('pointermove', (e) => {
      if (!this.isPanning || !this.sourceImage) return;
      const rect = this.cropViewportEl.getBoundingClientRect();
      if (!rect.width) return;

      const scaleToExport = OUT_W / rect.width;
      const dx = (e.clientX - this.lastPointer.x) * scaleToExport;
      const dy = (e.clientY - this.lastPointer.y) * scaleToExport;
      this.lastPointer = { x: e.clientX, y: e.clientY };

      this.panX += dx;
      this.panY += dy;
      this.clampPan();
      this.renderCropperCanvas();
      this.schedulePreviewUpdate();
    });

    const stopPan = () => {
      if (!this.isPanning) return;
      this.isPanning = false;
      this.cropViewportEl.classList.remove('is-panning');
    };
    this.cropViewportEl.addEventListener('pointerup', stopPan);
    this.cropViewportEl.addEventListener('pointercancel', stopPan);

    // Zoom con rueda del ratón sobre el visor
    this.cropViewportEl.addEventListener(
      'wheel',
      (e) => {
        if (!this.sourceImage) return;
        e.preventDefault();
        const step = e.deltaY < 0 ? 12 : -12;
        this.setZoomPercent(this.zoomPercent + step);
      },
      { passive: false }
    );

    // Controles de zoom, rotación y reinicio
    this.zoomSliderEl.addEventListener('input', () => {
      this.setZoomPercent(Number(this.zoomSliderEl.value));
    });

    this.zoomOutBtn.addEventListener('click', () => this.setZoomPercent(this.zoomPercent - 15));
    this.zoomInBtn.addEventListener('click', () => this.setZoomPercent(this.zoomPercent + 15));

    this.rotateLeftBtn.addEventListener('click', () => {
      this.rotation = (this.rotation + 270) % 360;
      this.clampPan();
      this.renderCropperCanvas();
      this.schedulePreviewUpdate();
    });

    this.rotateRightBtn.addEventListener('click', () => {
      this.rotation = (this.rotation + 90) % 360;
      this.clampPan();
      this.renderCropperCanvas();
      this.schedulePreviewUpdate();
    });

    this.resetCropBtn.addEventListener('click', () => {
      this.zoomPercent = 100;
      this.panX = 0;
      this.panY = 0;
      this.zoomSliderEl.value = '100';
      this.zoomValueEl.textContent = '100%';
      this.renderCropperCanvas();
      this.schedulePreviewUpdate();
    });

    this.toggleGridBtn.addEventListener('click', () => {
      const visible = this.cropGridEl.classList.toggle('is-visible');
      this.toggleGridBtn.classList.toggle('is-active', visible);
      this.toggleGridBtn.setAttribute('aria-pressed', visible ? 'true' : 'false');
    });

    this.uploadBtn.addEventListener('click', () => this.uploadCroppedPhoto());

    this.yearSelectEl.addEventListener('change', () => {
      const y = Number.parseInt(this.yearSelectEl.value, 10);
      if (!Number.isInteger(y) || y === this.year) return;
      this.year = setGalleryYear(y);
      const url = new URL(window.location.href);
      url.searchParams.set('year', String(y));
      window.history.replaceState(null, '', url);
      this.clearCropper();
      this.loadPhotos(true).then(() => this.completePhotos());
    });

    this.captionInputEl.addEventListener('input', () => {
      const len = [...this.captionInputEl.value].length;
      this.captionCountEl.textContent = `${len} / 280`;
      const current = this.getSelectedPhotoInfo()?.caption || '';
      this.captionSaveBtn.disabled = this.captionInputEl.value.trim() === current;
    });

    this.tourPick.addEventListener('change', async () => {
      const day = this.selectedDay;
      const year = this.year;
      const selected = this.tourPick.checked;
      this.tourPick.disabled = true;
      try {
        const res = await fetch(this.apiUrl(`/api/admin/photos/${day}/tour`), {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ selected })
        });
        const data = await readJson(res);
        if (!res.ok) throw new Error(data.error || 'No se pudo guardar la selección');
        if (this.year === year && this.photos[day - 1]) this.photos[day - 1].tour = data.selected;
        this.showToast(`Día ${day} ${selected ? 'añadido al' : 'retirado del'} paseo`, 'ok');
      } catch (err) {
        this.showToast(err.message, 'error');
      } finally {
        this.tourPick.disabled = false;
        this.tourPick.checked = Boolean(this.getSelectedPhotoInfo()?.tour);
      }
    });
    this.captionSaveBtn.addEventListener('click', () => this.saveCaption());

    // Publicación programada
    const onPublishChange = () => {
      if (this.publishModeEl.value === 'schedule' && !this.publishAtEl.value) {
        this.publishAtEl.value = this.defaultPublishValue(this.selectedDay);
      }
      if (this.publishModeEl.value === 'schedule' && this.publishAtEl.value) {
        // La hora elegida se recuerda para las siguientes fotos
        const hhmm = this.publishAtEl.value.slice(11, 16);
        if (/^\d{2}:\d{2}$/.test(hhmm)) localStorage.setItem('365-publish-time', hhmm);
      }
      this.syncPublishControls(true);
    };
    this.publishModeEl.addEventListener('change', onPublishChange);
    this.publishAtEl.addEventListener('change', onPublishChange);
    this.publishSaveBtn.addEventListener('click', () => this.saveSchedule());
    this.publishNowBtn.addEventListener('click', () => this.publishNow());

    // El Proyecto
    this.proyectoPhotoBtn.addEventListener('click', () => this.proyectoPhotoInput.click());
    this.proyectoPhotoInput.addEventListener('change', () => {
      const file = this.proyectoPhotoInput.files?.[0];
      this.proyectoPhotoInput.value = '';
      if (file) this.uploadProyectoPhoto(file);
    });
    this.proyectoPhotoDelBtn.addEventListener('click', () => this.deleteProyectoPhoto());
    this.proyectoTextEl.addEventListener('input', () => {
      this.proyectoSaveBtn.disabled = false;
    });
    this.proyectoSaveBtn.addEventListener('click', () => this.saveProyectoText());

    this.deletePhotoBtn.addEventListener('click', () => {
      const day = this.selectedDay;
      if (this.deletePhotoConfirm) {
        clearTimeout(this.deletePhotoTimer);
        this.resetDeletePhotoBtn();
        this.deleteDayPhoto(day);
        return;
      }
      this.deletePhotoConfirm = true;
      this.deletePhotoBtn.classList.add('is-confirming');
      this.deletePhotoBtn.textContent = 'Pulsa otra vez para borrar para siempre';
      this.showToast(DELETE_WARNING, 'error', 8000);
      clearTimeout(this.deletePhotoTimer);
      this.deletePhotoTimer = setTimeout(() => this.resetDeletePhotoBtn(), 8000);
    });

    // Filtros del gestor
    this.monthFilterEl.addEventListener('change', () => this.renderDaysGrid());
    this.statusFilterEl.addEventListener('change', () => this.renderDaysGrid());
    this.daySearchEl.addEventListener('input', () => this.renderDaysGrid());

    window.addEventListener('resize', () => {
      if (this.sourceImage) this.renderCropperCanvas();
    });
  }

  async loadPhotos(selectInitialDay = false) {
    try {
      const res = await fetch(this.apiUrl('/api/admin/photos'), { cache: 'no-store' });
      if (!res.ok) throw new Error('No se pudo cargar la lista de días');
      const data = await readJson(res);

      this.year = setGalleryYear(data.year || this.year);
      this.years = Array.isArray(data.years) && data.years.length ? data.years : [this.year];
      if (!this.years.includes(this.year)) this.years.push(this.year);
      this.renderYearSelect();

      this.photos = data.photos || [];
      this.redes?.onPhotos();
      if (this.endingYear !== this.year || this.endingSave.disabled) {
        this.endingYear = this.year;
        this.ending.value = data.reflection || '';
        this.endingSave.disabled = true;
        document.getElementById('ending-title').textContent = 'El final de ' + this.year;
      }
      this.nextEmptyDay = data.nextEmptyDay || 1;
      this.todayDay = data.todayDay || 1;

      this.populateDaySelect();
      this.updateStats(data.uploadedCount || 0);

      if (selectInitialDay) {
        this.selectDay(this.nextEmptyDay);
      } else {
        this.updateSelectedDayUI();
      }

      this.renderDaysGrid();
    } catch (err) {
      this.showToast(err.message || 'Error al conectar con /api/admin/photos', 'error');
    }
  }

  renderYearSelect() {
    this.yearSelectEl.innerHTML = '';
    for (const y of this.years) {
      const opt = document.createElement('option');
      opt.value = String(y);
      opt.textContent = String(y);
      this.yearSelectEl.appendChild(opt);
    }
    this.yearSelectEl.value = String(this.year);
    this.yearSelectEl.hidden = this.years.length < 2;
  }

  resetDeletePhotoBtn() {
    this.deletePhotoConfirm = false;
    this.deletePhotoBtn.classList.remove('is-confirming');
    this.deletePhotoBtn.textContent = 'Eliminar foto';
  }

  async saveCaption() {
    const day = this.selectedDay;
    const caption = this.captionInputEl.value.trim();
    this.captionSaveBtn.disabled = true;
    try {
      const res = await fetch(this.apiUrl(`/api/admin/photos/${day}/caption`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ caption })
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || 'No se pudo guardar el texto');
      const photo = this.photos[day - 1];
      if (photo) photo.caption = data.caption;
      this.showToast(caption ? `Texto del Día ${day} guardado` : `Texto del Día ${day} borrado`, 'ok');
    } catch (err) {
      this.captionSaveBtn.disabled = false;
      this.showToast(err.message || 'Error al guardar el texto', 'error');
    }
  }

  async loadStats() {
    try {
      const res = await fetch('/api/admin/stats', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await readJson(res);
      this.statTodayEl.textContent = String(data.today ?? 0);
      this.stat7El.textContent = String(data.last7 ?? 0);
      this.stat30El.textContent = String(data.last30 ?? 0);
      this.statTopEl.innerHTML = '';
      for (const item of data.topPhotos || []) {
        const li = document.createElement('li');
        if (item.thumbUrl) {
          const img = document.createElement('img');
          img.src = item.thumbUrl;
          img.alt = '';
          li.appendChild(img);
        }
        const label = document.createElement('a');
        label.href = `/${item.year}/${item.day}`;
        label.target = '_blank';
        label.rel = 'noopener';
        label.textContent = item.label;
        const count = document.createElement('span');
        count.className = 'count';
        count.textContent = `${item.count}`;
        li.append(label, count);
        this.statTopEl.appendChild(li);
      }
    } catch {
      // Sin estadísticas no pasa nada
    }
  }

  /** Sigue la copia automática hasta que termina. Avisa si falla: la foto está guardada, pero sin copia. */
  async watchBackup() {
    if (this.watchingBackup) return;
    this.watchingBackup = true;
    const el = document.getElementById('backup-status');
    try {
      for (;;) {
        const res = await fetch('/api/admin/backup/estado', { cache: 'no-store' });
        if (!res.ok) return;
        const { enabled, running, lastAt, error } = await readJson(res);
        el.classList.toggle('is-error', Boolean(error) && !running);
        if (!enabled) el.textContent = 'La copia automática está desactivada en este servidor.';
        else if (running) el.textContent = 'Copiando las fotos nuevas…';
        else if (error) el.textContent = 'La última copia automática ha fallado. ' + error;
        else if (lastAt) el.textContent = 'Última copia automática: ' + new Date(lastAt).toLocaleString('es-ES', { dateStyle: 'long', timeStyle: 'short' });
        if (!running) {
          if (error) this.showToast('La copia automática ha fallado. ' + error, 'error');
          return;
        }
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
    } catch {
      // Sin conexión se queda el último estado conocido
    } finally {
      this.watchingBackup = false;
    }
  }

  /** Dibuja la foto ya recortada (1000 × 1430) en un lienzo del tamaño indicado. */
  renderVariantBlob(image, kind) {
    return new Promise((resolve) => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (kind === 'thumb') {
        canvas.width = THUMB_W;
        canvas.height = THUMB_H;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(image, 0, 0, THUMB_W, THUMB_H);
        canvasToWebp(canvas, 0.8).then(resolve, () => resolve(null));
        return;
      }
      // Imagen para compartir: la foto centrada sobre negro, con fecha y marca discretas
      canvas.width = OG_W;
      canvas.height = OG_H;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, OG_W, OG_H);
      const h = OG_H - 64;
      const w = Math.round(h * (OUT_W / OUT_H));
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image, Math.round((OG_W - w) / 2), 32, w, h);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
      ctx.font = '400 18px "Helvetica Neue", Helvetica, Inter, Arial, sans-serif';
      ctx.textBaseline = 'bottom';
      ctx.textAlign = 'left';
      const info = formatDayInfo(this.variantDay || 1);
      ctx.fillText(`${info.dayLabel} · ${info.dateLabel} ${this.year}`, 40, OG_H - 32);
      ctx.textAlign = 'right';
      ctx.fillText('365Fotos.es', OG_W - 40, OG_H - 32);
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.86);
    });
  }

  async uploadVariants(day, image, kinds = ['thumb', 'og']) {
    this.variantDay = day;
    for (const kind of kinds) {
      const blob = await this.renderVariantBlob(image, kind);
      if (!blob) continue;
      const res = await fetch(this.apiUrl(`/api/admin/photos/${day}/${kind}`), {
        method: 'POST',
        headers: { 'Content-Type': kind === 'og' ? 'image/jpeg' : 'image/webp' },
        body: blob
      });
      if (!res.ok) throw new Error('No se pudo guardar la miniatura');
    }
  }

  loadImageElement(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('No se pudo leer la foto'));
      img.src = url;
    });
  }

  /** Completa lo que le falte a cada foto: miniaturas, recorte y copias con marco. */
  async completePhotos() {
    await this.backfillVariants();
    await this.recoverCrops();
    await this.backfillFramed();
  }

  /** Copias con marco que falten en el servidor. Si se cierra el panel, sigue la próxima vez que se abra. */
  async backfillFramed() {
    if (this.framing) return;
    this.framing = true;
    const tried = new Set();
    const status = this.variantsStatusEl;
    let saved = 0, failed = 0;
    try {
      for (;;) {
        // Con una subida en marcha, espera: preparar dos fotos grandes a la vez agota la memoria del móvil
        while (this.isUploading) await new Promise(resolve => setTimeout(resolve, 500));
        const { year } = this;
        let kind;
        const photo = this.photos.find(p => {
          if (!p.hasPhoto) return false;
          kind = [!p.hasDownload && 'descarga', !p.hasSale && p.original && p.crop && 'venta']
            .find(k => k && !tried.has([year, p.day, p.updatedAt, k].join()));
          return Boolean(kind);
        });
        if (!photo) break;
        tried.add([year, photo.day, photo.updatedAt, kind].join());
        const label = `${photo.dateLabel}: copia de ${kind}`;
        status.hidden = false;
        status.textContent = `Preparando ${label}…`;
        try {
          await this.saveFramed(kind, photo, year, text => { status.textContent = `${label} · ${text}`; });
          saved++;
        } catch (err) {
          console.warn(label, err);
          failed++;
        }
      }
      if (failed) this.showToast('Faltan copias con marco. Se prepararán al volver a abrir el panel.', 'error');
      else if (saved) this.showToast('Copias con marco guardadas en el servidor.', 'ok');
    } finally {
      status.hidden = true;
      this.framing = false;
    }
  }

  /** Prepara una copia con marco y la guarda en el servidor. */
  async saveFramed(kind, photo, year, progress) {
    const { day, updatedAt } = photo;
    let file;
    if (kind === 'descarga') {
      file = await framedDownload({ src: photo.url, year, day });
    } else {
      const res = await fetch(`/api/admin/photos/${day}/original?year=${year}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('No se pudo abrir el original.');
      ({ blob: file } = await framedOriginal({
        original: await res.blob(), crop: photo.crop, year, day,
        progress: percent => progress(`enmarcando ${percent} %`)
      }));
    }
    await uploadFramed(kind, { year, day, updatedAt }, file, percent => progress(`guardando ${percent} %`));
    // La lista puede haberse recargado mientras tanto
    const listed = this.year === year ? this.photos[day - 1] : null;
    for (const item of [photo, listed]) {
      if (item?.updatedAt === updatedAt) item[kind === 'venta' ? 'hasSale' : 'hasDownload'] = true;
    }
  }

  /** Fotos subidas antes de guardar el recorte: se deduce del original y se rehace la copia para pantalla. */
  async recoverCrops() {
    if (this.recovering) return;
    this.recovering = true;
    const { year } = this;
    const failed = [];
    const status = this.variantsStatusEl;
    let done = 0;
    try {
      const pending = this.photos.filter(p => p.hasPhoto && p.original && !p.crop);
      for (const { day, url, updatedAt } of pending) {
        if (this.year !== year) break;
        status.hidden = false;
        status.textContent = `Recortando copias para pantalla… ${done} / ${pending.length}`;
        done++;
        await new Promise(resolve => setTimeout(resolve, 30)); // deja pintar el aviso
        const [original, shown] = await Promise.all([picture(`/api/admin/photos/${day}/original?year=${year}`), picture(url)]);
        const { error, ...crop } = matchCrop(original, shown);
        if (error > 10) { failed.push(day); continue; }
        // Cabe en una sola petición aunque nginx limite el cuerpo a 1 MiB
        let view;
        for (const quality of [0.94, 0.9, 0.85, 0.8, 0.7, 0.6]) {
          view = await viewJpeg(original, crop, quality);
          if (view.size < 960 * 1024) break;
        }
        const params = new URLSearchParams({ year, v: updatedAt, recorte: JSON.stringify(crop) });
        const res = await fetch(`/api/admin/photos/${day}/vista?${params}`, {
          method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: view
        });
        if (!res.ok) throw new Error((await readJson(res)).error);
        const photo = this.year === year && this.photos.find(p => p.day === day);
        if (photo) photo.crop = crop;
      }
      if (done) this.updateSelectedDayUI();
      if (failed.length) this.showToast(`Vuelve a recortar desde el original: día ${failed.join(', ')}.`, 'error');
    } catch (err) {
      this.showToast(err.message || 'No se pudieron recortar las copias para pantalla.', 'error');
    } finally {
      status.hidden = true;
      this.recovering = false;
    }
  }

  /** Crea las miniaturas e imágenes para compartir que falten (fotos subidas antes). */
  async backfillVariants() {
    if (this.variantsRunning) return;
    const year = this.year;
    const missing = this.photos.filter((p) => p.hasPhoto && (!p.hasThumb || !p.hasOg));
    if (missing.length === 0) return;
    this.variantsRunning = true;
    let done = 0;
    const status = this.variantsStatusEl;
    status.hidden = false;
    try {
      for (const p of missing) {
        if (this.year !== year) break;
        status.textContent = `Preparando miniaturas… ${done} / ${missing.length}`;
        try {
          const img = await this.loadImageElement(p.url);
          const kinds = [];
          if (!p.hasThumb) kinds.push('thumb');
          if (!p.hasOg) kinds.push('og');
          await this.uploadVariants(p.day, img, kinds);
          p.hasThumb = true;
          p.hasOg = true;
        } catch {
          // Se reintentará la próxima vez que se abra el panel
        }
        done++;
      }
      status.textContent = `Miniaturas listas (${done}).`;
      setTimeout(() => {
        status.hidden = true;
      }, 4000);
    } finally {
      this.variantsRunning = false;
    }
  }

  populateDaySelect() {
    if (this.daySelectEl.options.length !== this.photos.length) {
      this.daySelectEl.innerHTML = '';
      for (const p of this.photos) {
        const opt = document.createElement('option');
        opt.value = String(p.day);
        opt.textContent = p.hasPhoto ? `${p.fullLabel} ✓` : p.fullLabel;
        this.daySelectEl.appendChild(opt);
      }
    } else {
      for (let i = 0; i < this.photos.length; i++) {
        const p = this.photos[i];
        const opt = this.daySelectEl.options[i];
        if (opt) opt.textContent = p.hasPhoto ? `${p.fullLabel} ✓` : p.fullLabel;
      }
    }
    this.daySelectEl.value = String(this.selectedDay);
  }

  updateStats(uploadedCount) {
    const total = GALLERY_CONFIG.totalDays;
    this.daySelectEl.setAttribute('aria-label', `Seleccionar día de ${this.year}`);
    this.statsCountEl.textContent = `${uploadedCount} / ${total}`;
    const pct = Math.min(100, Math.round((uploadedCount / total) * 100));
    this.statsProgressFillEl.style.width = `${pct}%`;

    this.jumpNextEmptyBtn.textContent = `Siguiente libre (Día ${this.nextEmptyDay})`;
  }

  getSelectedPhotoInfo() {
    return this.photos[this.selectedDay - 1] || null;
  }

  selectDay(day) {
    this.selectedDay = Math.max(1, Math.min(GALLERY_CONFIG.totalDays, day));
    this.daySelectEl.value = String(this.selectedDay);
    this.updateSelectedDayUI();
    this.highlightSelectedCard();
  }

  updateSelectedDayUI() {
    const info = this.getSelectedPhotoInfo();
    if (!info) return;

    this.selectedDayTitleEl.textContent = this.years.length > 1 ? `${info.fullLabel} ${this.year}` : info.fullLabel;
    this.resetDeletePhotoBtn();
    this.cards.hidden = !info.hasPhoto;
    this.deletePhotoBtn.hidden = !info.hasPhoto && !info.original;
    const link = this.originalLink;
    link.hidden = !info.original;
    if (info.original) {
      link.href = this.apiUrl(`/api/admin/photos/${info.day}/original`);
      link.download = info.original;
      link.textContent = 'Descargar ' + info.original;
    } else link.removeAttribute('href');
    this.saleBtn.hidden = !info.original || !info.crop;
    if (!this.saleBtn.disabled) this.saleBtn.textContent = SALE_LABEL;
    this.editExistingBtn.textContent = info.original ? 'Recortar desde el original' : 'Recortar foto actual';
    this.tourPick.checked = Boolean(info.tour);
    this.captionBlockEl.hidden = !info.hasPhoto;
    this.captionInputEl.value = info.caption || '';
    this.captionCountEl.textContent = `${[...(info.caption || '')].length} / 280`;
    this.captionSaveBtn.disabled = true;

    this.resetPublishControls(info);

    if (info.hasPhoto && info.publishAt) {
      this.selectedDayStatusEl.textContent = `Programada · ${this.formatPublishAt(info.publishAt)}`;
      this.selectedDayStatusEl.className = 'status-badge is-scheduled';
    } else if (info.hasPhoto) {
      this.selectedDayStatusEl.textContent = 'Con foto subida';
      this.selectedDayStatusEl.className = 'status-badge is-filled';
    }

    if (info.hasPhoto) {
      this.uploadBtn.textContent = `Actualizar foto del ${info.dayLabel} · ${info.dateLabel}`;
      this.dropTitleEl.textContent = 'Cambiar foto de este marco';
      this.existingBgImgEl.src = info.url;
      this.existingBgPreviewEl.hidden = false;
      this.editExistingBtn.hidden = false;
    } else {
      this.selectedDayStatusEl.textContent = 'Marco vacío';
      this.selectedDayStatusEl.className = 'status-badge is-empty';
      this.uploadBtn.textContent = `Guardar foto en el ${info.dayLabel} · ${info.dateLabel}`;
      this.dropTitleEl.textContent = 'Arrastra una foto aquí';
      this.existingBgPreviewEl.hidden = true;
      this.editExistingBtn.hidden = !info.original;
    }
  }

  /** En la app del iPhone: trae el archivo privado y abre la hoja de guardar. Si el iPhone pide
      otro toque porque ha tardado, el archivo se queda listo para el siguiente. */
  async saveWithSheet(url, name, version) {
    const key = url + '#' + version;
    if (this.readyFile?.key !== key) {
      this.readyFile = null;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('No se pudo abrir el archivo.');
      this.readyFile = { key, file: new File([await res.blob()], name, { type: 'image/jpeg' }) };
    }
    if (await saveFile(this.readyFile.file)) {
      this.readyFile = null;
      return true;
    }
    this.showToast('Archivo listo. Toca el botón otra vez para guardarlo.', 'ok');
    return false;
  }

  async downloadOriginal() {
    const info = this.getSelectedPhotoInfo();
    const link = this.originalLink;
    if (!info?.original || this.savingOriginal) return;
    this.savingOriginal = true;
    const label = link.textContent;
    link.textContent = 'Preparando…';
    try {
      await this.saveWithSheet(this.apiUrl(`/api/admin/photos/${info.day}/original`), info.original, info.updatedAt);
    } catch (err) {
      this.showToast(err.message || 'No se pudo descargar el original.', 'error');
    } finally {
      this.savingOriginal = false;
      if (link.textContent === 'Preparando…') link.textContent = label; // puede haber cambiado de día
    }
  }

  /** Copia para el comprador: el recorte de la galería a tamaño completo, con marco y firma, sin EXIF. */
  async downloadSale() {
    const info = this.getSelectedPhotoInfo();
    if (!info?.original || !info.crop || this.saleBtn.disabled) return;
    const { year } = this;
    this.saleBtn.disabled = true;
    try {
      if (!info.hasSale) {
        this.saleBtn.textContent = 'Enmarcando…';
        await this.saveFramed('venta', info, year, text => { this.saleBtn.textContent = text[0].toUpperCase() + text.slice(1); });
      }
      const url = `/api/admin/photos/${info.day}/venta?year=${year}`;
      if (savesWithSheet()) {
        this.saleBtn.textContent = 'Preparando…';
        const name = info.original.replace(/-original\.\w+$/, '-venta.jpg');
        if (await this.saveWithSheet(url, name, info.updatedAt)) this.showToast('En WhatsApp, envíala como documento.', 'ok');
        return;
      }
      const link = document.createElement('a');
      link.href = url;
      link.download = '';
      document.body.appendChild(link);
      link.click();
      link.remove();
      this.showToast('En WhatsApp, envíala como documento.', 'ok');
    } catch (err) {
      this.showToast(err.message || 'No se pudo preparar la copia de venta.', 'error');
    } finally {
      this.saleBtn.disabled = false;
      this.saleBtn.textContent = SALE_LABEL;
    }
  }

  highlightSelectedCard() {
    const cards = this.daysGridEl.querySelectorAll('.day-card');
    cards.forEach((card) => {
      const cardDay = Number.parseInt(card.dataset.day || '0', 10);
      card.classList.toggle('is-selected', cardDay === this.selectedDay);
    });
  }

  async loadImageFile(file) {
    if (this.isUploading) return;
    try {
      const loaded = await decodeImageFile(file);
      const w = loaded.naturalWidth || loaded.width;
      const h = loaded.naturalHeight || loaded.height;
      this.setLoadedSource(loaded, w, h, file);
    } catch {
      this.showToast('No se pudo leer ese archivo de imagen.', 'error');
    }
  }

  async loadImageFromUrl(url) {
    try {
      const img = await this.decodeImageViaTag(url);
      this.setLoadedSource(img, img.naturalWidth, img.naturalHeight);
    } catch {
      this.showToast('No se pudo cargar la foto actual para recortar.', 'error');
    }
  }

  decodeImageViaTag(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });
  }

  setLoadedSource(img, width, height, file = null) {
    this.sourceFile = file;
    // Con una foto nueva, la programación se guarda junto con ella
    this.publishSaveBtn.hidden = true;
    if (this.sourceImage && typeof this.sourceImage.close === 'function') {
      this.sourceImage.close();
    }
    this.sourceImage = img;
    this.updatePublishNowBtn();
    this.sourceWidth = width;
    this.sourceHeight = height;
    this.rotation = 0;
    this.zoomPercent = 100;
    this.panX = 0;
    this.panY = 0;

    this.cropEmptyStateEl.hidden = true;
    this.cropViewportEl.classList.add('has-image');
    this.replaceFileBtn.hidden = false;

    this.zoomSliderEl.disabled = false;
    this.zoomSliderEl.value = '100';
    this.zoomValueEl.textContent = '100%';
    this.rotateLeftBtn.disabled = false;
    this.rotateRightBtn.disabled = false;
    this.resetCropBtn.disabled = false;
    this.uploadBtn.disabled = false;

    this.renderCropperCanvas();
    this.updateResolutionHint();
    this.schedulePreviewUpdate(true);
  }

  clearCropper() {
    if (this.sourceImage && typeof this.sourceImage.close === 'function') {
      this.sourceImage.close();
    }
    this.sourceImage = null;
    this.sourceFile = null;
    this.sourcePyramid = null;
    this.sourceWidth = 0;
    this.sourceHeight = 0;
    this.rotation = 0;
    this.zoomPercent = 100;
    this.panX = 0;
    this.panY = 0;

    this.cropCtx.clearRect(0, 0, this.cropCanvasEl.width, this.cropCanvasEl.height);
    this.cropEmptyStateEl.hidden = false;
    this.cropViewportEl.classList.remove('has-image', 'is-panning');
    this.replaceFileBtn.hidden = true;

    this.zoomSliderEl.disabled = true;
    this.zoomSliderEl.value = '100';
    this.zoomValueEl.textContent = '100%';
    this.rotateLeftBtn.disabled = true;
    this.rotateRightBtn.disabled = true;
    this.resetCropBtn.disabled = true;
    this.uploadBtn.disabled = true;
    this.updatePublishNowBtn();

    if (this.previewUrl) {
      URL.revokeObjectURL(this.previewUrl);
      this.previewUrl = null;
    }
    this.miniPreviewImgEl.hidden = true;
    this.miniPreviewImgEl.removeAttribute('src');
    this.miniPreviewEmptyEl.hidden = false;
    this.exportMetaEl.textContent = `Salida: ${OUT_W} × ${OUT_H} px · WebP 80%`;
    this.resolutionNoteEl.hidden = true;
  }

  getRotatedDimensions() {
    const swap = this.rotation % 180 !== 0;
    return {
      rw: swap ? this.sourceHeight : this.sourceWidth,
      rh: swap ? this.sourceWidth : this.sourceHeight
    };
  }

  getCurrentScale() {
    const { rw, rh } = this.getRotatedDimensions();
    if (!rw || !rh) return 1;
    const minScale = Math.max(OUT_W / rw, OUT_H / rh);
    return minScale * (this.zoomPercent / 100);
  }

  /** Recorte elegido, en fracciones de la foto ya girada: permite repetirlo sobre el original. */
  getCropArea() {
    const { rw, rh } = this.getRotatedDimensions();
    const scale = this.getCurrentScale();
    const w = Math.min(1, OUT_W / (rw * scale)), h = Math.min(1, OUT_H / (rh * scale));
    const place = (size, pan, total) => 0.5 - (size / 2 + pan) / (total * scale);
    return {
      rotation: this.rotation, w, h,
      x: Math.max(0, Math.min(1 - w, place(OUT_W, this.panX, rw))),
      y: Math.max(0, Math.min(1 - h, place(OUT_H, this.panY, rh)))
    };
  }

  clampPan() {
    const { rw, rh } = this.getRotatedDimensions();
    const scale = this.getCurrentScale();
    const drawW = rw * scale;
    const drawH = rh * scale;
    const maxPanX = Math.max(0, (drawW - OUT_W) / 2);
    const maxPanY = Math.max(0, (drawH - OUT_H) / 2);

    this.panX = Math.max(-maxPanX, Math.min(maxPanX, this.panX));
    this.panY = Math.max(-maxPanY, Math.min(maxPanY, this.panY));
  }

  setZoomPercent(nextZoom) {
    if (!this.sourceImage) return;
    const clamped = Math.max(100, Math.min(400, Math.round(nextZoom)));
    const prevScale = this.getCurrentScale();
    this.zoomPercent = clamped;
    const newScale = this.getCurrentScale();

    if (prevScale > 0) {
      const ratio = newScale / prevScale;
      this.panX *= ratio;
      this.panY *= ratio;
    }

    this.clampPan();
    this.zoomSliderEl.value = String(clamped);
    this.zoomValueEl.textContent = `${clamped}%`;
    this.renderCropperCanvas();
    this.updateResolutionHint();
    this.schedulePreviewUpdate();
  }

  /** Reduce la foto a mitades hasta acercarse al tamaño final: nitidez sin dientes de sierra en cualquier navegador. */
  getScaledSource(drawW) {
    if (!this.sourcePyramid || this.sourcePyramid.src !== this.sourceImage) {
      this.sourcePyramid = { src: this.sourceImage, levels: [{ img: this.sourceImage, w: this.sourceWidth, h: this.sourceHeight }] };
    }
    const levels = this.sourcePyramid.levels;
    let level = levels[0];
    for (let i = 1; ; i++) {
      if (level.w / 2 < drawW) return level.img;
      if (!levels[i]) {
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(level.w / 2));
        c.height = Math.max(1, Math.round(level.h / 2));
        const cx = c.getContext('2d');
        cx.imageSmoothingEnabled = true;
        cx.imageSmoothingQuality = 'high';
        cx.drawImage(level.img, 0, 0, c.width, c.height);
        levels[i] = { img: c, w: c.width, h: c.height };
      }
      level = levels[i];
    }
  }

  drawCroppedToContext(ctx, targetW, targetH) {
    const scaleFactor = targetW / OUT_W;
    const imgScale = this.getCurrentScale();

    ctx.clearRect(0, 0, targetW, targetH);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate((OUT_W / 2 + this.panX) * scaleFactor, (OUT_H / 2 + this.panY) * scaleFactor);
    ctx.rotate((this.rotation * Math.PI) / 180);

    const drawW = this.sourceWidth * imgScale * scaleFactor;
    const drawH = this.sourceHeight * imgScale * scaleFactor;
    ctx.drawImage(this.getScaledSource(drawW), -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();
  }

  renderCropperCanvas() {
    if (!this.sourceImage) return;
    const rect = this.cropViewportEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const canvasW = Math.round(rect.width * dpr);
    const canvasH = Math.round(rect.height * dpr);

    if (this.cropCanvasEl.width !== canvasW || this.cropCanvasEl.height !== canvasH) {
      this.cropCanvasEl.width = canvasW;
      this.cropCanvasEl.height = canvasH;
    }

    this.drawCroppedToContext(this.cropCtx, canvasW, canvasH);
  }

  updateResolutionHint() {
    if (!this.sourceImage) {
      this.resolutionNoteEl.hidden = true;
      return;
    }
    const scale = this.getCurrentScale();
    const effectiveSrcW = Math.round(OUT_W / scale);
    const effectiveSrcH = Math.round(OUT_H / scale);

    if (effectiveSrcW < 650 || effectiveSrcH < 930) {
      this.resolutionNoteEl.textContent = `Aviso: el área recortada tiene ${effectiveSrcW} × ${effectiveSrcH} px originales (se recomienda ≥ 700 × 1000 px para máxima nitidez).`;
      this.resolutionNoteEl.hidden = false;
    } else {
      this.resolutionNoteEl.hidden = true;
    }
  }

  schedulePreviewUpdate(immediate = false) {
    clearTimeout(this.previewTimer);
    if (immediate) {
      this.generateWebpBlob().then((blob) => this.applyPreviewBlob(blob));
      return;
    }
    this.previewTimer = setTimeout(async () => {
      const blob = await this.generateWebpBlob();
      this.applyPreviewBlob(blob);
    }, 110);
  }

  applyPreviewBlob(blob) {
    if (!blob || !this.sourceImage) return;
    if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
    this.previewUrl = URL.createObjectURL(blob);
    this.miniPreviewImgEl.src = this.previewUrl;
    this.miniPreviewImgEl.hidden = false;
    this.miniPreviewEmptyEl.hidden = true;

    const kb = Math.max(1, Math.round(blob.size / 1024));
    this.exportMetaEl.textContent = `Salida: ${OUT_W} × ${OUT_H} px · WebP 80% · ${kb} KB`;
  }

  async generateWebpBlob() {
    if (!this.sourceImage) return null;
    const offscreen = document.createElement('canvas');
    offscreen.width = OUT_W;
    offscreen.height = OUT_H;
    const ctx = offscreen.getContext('2d');
    this.drawCroppedToContext(ctx, OUT_W, OUT_H);
    return canvasToWebp(offscreen, WEBP_QUALITY);
  }

  async uploadCroppedPhoto() {
    if (!this.sourceImage || this.isUploading) return;
    const scheduleError = this.getScheduleError();
    if (scheduleError) {
      this.showToast(scheduleError, 'error');
      return;
    }
    this.isUploading = true;
    this.uploadBtn.disabled = true;
    const prevLabel = this.uploadBtn.textContent;
    this.uploadBtn.textContent = 'Preparando fotografía…';
    this.yearSelectEl.disabled = true;
    const source = this.sourceFile;
    const image = this.sourceImage;
    const area = this.getCropArea();

    const targetDay = this.selectedDay;
    const wasEmpty = !this.getSelectedPhotoInfo()?.hasPhoto;
    // El modo se fija al pulsar: si era «programar», nunca acaba como publicación inmediata
    const publishAt = this.getPublishAt();

    try {
      const blob = await this.generateWebpBlob();
      if (!blob) throw new Error('No se pudo generar la imagen WebP.');
      // Preparar la foto lleva tiempo: si la hora ha vencido mientras tanto, no se envía
      if (publishAt && publishAt <= Date.now()) {
        throw new Error('La hora programada ha pasado mientras se preparaba la foto. Elige una futura o usa «Publicar ahora».');
      }

      const path = '/api/admin/photos/' + targetDay + (source ? '/bundle' : '');
      const uploadUrl = this.apiUrl(path) + (publishAt ? '&publishAt=' + publishAt : '');
      let result;
      if (source) {
        result = await uploadBundle(uploadUrl, source, image, area, blob, percent => {
          this.uploadBtn.textContent = 'Guardando original y copias · ' + percent + ' %';
        });
      } else {
        // Las fotos antiguas solo tienen el recorte. No inventar un original.
        const res = await fetch(uploadUrl, {
          method: 'POST', headers: { 'Content-Type': 'image/webp' }, body: blob
        });
        result = await readJson(res);
        if (!res.ok) throw new Error(result.error || 'Error al guardar la fotografía');
      }

      // Miniatura e imagen para compartir a partir de la misma foto recortada
      let bitmap = null;
      try {
        bitmap = await createImageBitmap(blob);
        await this.uploadVariants(targetDay, bitmap);
      } catch {
        // Si falla, se generan solas la próxima vez que se abra el panel
      } finally {
        bitmap?.close?.();
      }

      const kb = Math.max(1, Math.round((result.sizeBytes || blob.size) / 1024));
      this.clearCropper();
      await this.loadPhotos(false);

      this.completePhotos().finally(() => this.watchBackup());
      this.watchBackup();

      // Si el marco estaba vacío, avanza al siguiente libre a partir del 1 de enero
      if (wasEmpty) {
        this.selectDay(this.nextEmptyDay || targetDay);
      } else {
        this.selectDay(targetDay);
      }

      this.showToast(
        result.publishAt
          ? `Día ${targetDay} programado · ${this.formatPublishAt(result.publishAt)}`
          : `Día ${targetDay} guardado (${kb} KB WebP)`,
        'ok'
      );
    } catch (err) {
      this.uploadBtn.disabled = false;
      this.uploadBtn.textContent = prevLabel;
      this.showToast(err.message || 'Error al subir la fotografía', 'error');
    } finally {
      this.yearSelectEl.disabled = false;
      this.isUploading = false;
    }
  }

  async deleteDayPhoto(day) {
    try {
      const res = await fetch(this.apiUrl(`/api/admin/photos/${day}`), { method: 'DELETE' });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || 'No se pudo eliminar');

      this.deleteConfirmDay = null;
      await this.loadPhotos(false);
      this.showToast(`Día ${day} borrado de la web y de las copias`, 'ok');
      this.watchBackup();
    } catch (err) {
      this.showToast(err.message || 'Error al eliminar la fotografía', 'error');
    }
  }

  renderDaysGrid() {
    const monthVal = this.monthFilterEl.value;
    const statusVal = this.statusFilterEl.value;
    const query = this.daySearchEl.value.trim().toLowerCase();

    const filtered = this.photos.filter((p) => {
      if (monthVal !== 'all' && p.monthIndex !== Number(monthVal)) return false;
      if (statusVal === 'uploaded' && !p.hasPhoto) return false;
      if (statusVal === 'empty' && p.hasPhoto) return false;
      if (statusVal === 'scheduled' && !p.publishAt) return false;
      if (query) {
        const hay = `${p.day} ${p.dayLabel} ${p.dateLabel} ${p.isoDate}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    const frag = document.createDocumentFragment();

    for (const p of filtered) {
      const card = document.createElement('article');
      card.className = p.publishAt ? 'day-card is-scheduled' : 'day-card';
      card.dataset.day = String(p.day);
      if (p.day === this.selectedDay) card.classList.add('is-selected');

      const frame = document.createElement('div');
      frame.className = 'day-card-frame';
      frame.title = p.hasPhoto ? `Cambiar ${p.fullLabel}` : `Subir foto al ${p.fullLabel}`;

      if (p.hasPhoto && p.url) {
        const img = document.createElement('img');
        img.src = p.thumbUrl || p.url;
        img.alt = p.fullLabel;
        img.loading = 'lazy';
        frame.appendChild(img);
      } else {
        const emptyBox = document.createElement('div');
        emptyBox.className = 'day-card-placeholder';
        emptyBox.innerHTML = `<strong>${String(p.day).padStart(3, '0')}</strong><span>${p.dateLabel}</span>`;
        frame.appendChild(emptyBox);
      }

      frame.addEventListener('click', () => {
        this.focusDayInStudio(p.day, !p.hasPhoto);
      });

      const meta = document.createElement('div');
      meta.className = 'day-card-meta';
      const labelEl = document.createElement('span');
      labelEl.className = 'day-card-label';
      labelEl.textContent = p.fullLabel;
      const sizeEl = document.createElement('span');
      sizeEl.className = 'day-card-size';
      sizeEl.textContent = p.publishAt
        ? this.formatPublishAt(p.publishAt)
        : (p.hasPhoto && p.sizeBytes ? `${Math.round(p.sizeBytes / 1024)} KB` : 'Vacío');
      if (p.publishAt) {
        sizeEl.classList.add('is-scheduled');
        sizeEl.title = 'Programada';
      }
      meta.append(labelEl, sizeEl);

      const actions = document.createElement('div');
      actions.className = 'day-card-actions';

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = p.hasPhoto ? 'btn btn-secondary btn-sm' : 'btn btn-primary btn-sm';
      mainBtn.textContent = p.hasPhoto ? 'Cambiar' : 'Subir';
      mainBtn.addEventListener('click', () => {
        this.focusDayInStudio(p.day, !p.hasPhoto);
      });
      actions.appendChild(mainBtn);

      if (p.hasPhoto) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        const isConfirming = this.deleteConfirmDay === p.day;
        delBtn.className = isConfirming ? 'btn btn-danger btn-sm' : 'btn btn-ghost btn-sm';
        delBtn.textContent = isConfirming ? 'Borrar para siempre' : 'Eliminar';
        delBtn.addEventListener('click', () => {
          if (this.deleteConfirmDay === p.day) {
            clearTimeout(this.deleteConfirmTimer);
            this.deleteDayPhoto(p.day);
          } else {
            this.deleteConfirmDay = p.day;
            this.showToast(DELETE_WARNING, 'error', 8000);
            this.renderDaysGrid();
            clearTimeout(this.deleteConfirmTimer);
            this.deleteConfirmTimer = setTimeout(() => {
              this.deleteConfirmDay = null;
              this.renderDaysGrid();
            }, 8000);
          }
        });
        actions.appendChild(delBtn);
      }

      card.append(frame, meta, actions);
      frag.appendChild(card);
    }

    this.daysGridEl.innerHTML = '';
    this.daysGridEl.appendChild(frag);
  }

  focusDayInStudio(day, openPickerDirectly = false) {
    this.clearCropper();
    this.selectDay(day);
    this.studioSectionEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (openPickerDirectly) {
      this.photoFileInputEl.click();
    }
  }

  /* ---------- Publicación programada ---------- */

  /** Fecha del día en el año, a la hora de publicación recordada (09:00 por defecto), para datetime-local. */
  defaultPublishValue(day) {
    const date = new Date(Date.UTC(this.year, 0, day));
    const hhmm = localStorage.getItem('365-publish-time') || '09:00';
    const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(date.getUTCDate()).padStart(2, '0');
    return `${this.year}-${mm}-${dd}T${hhmm}`;
  }

  toLocalInputValue(ms) {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  formatPublishAt(ms) {
    const d = new Date(ms);
    const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getDate()} ${months[d.getMonth()]} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  /** Con «Programada» elegida, la fecha tiene que existir y ser futura: nunca se publica por descuido. */
  getScheduleError() {
    if (this.publishModeEl.value !== 'schedule') return null;
    if (!this.publishAtEl.value) return 'Elige fecha y hora de publicación, o cambia a «Al guardar».';
    const t = new Date(this.publishAtEl.value).getTime();
    if (!Number.isFinite(t)) return 'La fecha de publicación no es válida.';
    if (t <= Date.now()) return 'Esa hora ya ha pasado. Elige una futura, o usa «Publicar ahora».';
    return null;
  }

  /** «Programada» → ms de la fecha elegida (el servidor rechaza si ya pasó); «Al guardar» → null. */
  getPublishAt() {
    if (this.publishModeEl.value !== 'schedule' || !this.publishAtEl.value) return null;
    const t = new Date(this.publishAtEl.value).getTime();
    return Number.isFinite(t) ? t : null;
  }

  resetPublishControls(info) {
    if (info.publishAt) {
      this.publishModeEl.value = 'schedule';
      this.publishAtEl.value = this.toLocalInputValue(info.publishAt);
    } else {
      // Un día que aún no ha llegado se programa solo para su fecha; los pasados se publican al guardar
      const def = this.defaultPublishValue(info.day);
      const isFuture = new Date(def).getTime() > Date.now();
      this.publishModeEl.value = !info.hasPhoto && isFuture ? 'schedule' : 'now';
      this.publishAtEl.value = isFuture ? def : '';
    }
    this.publishSnapshot = `${this.publishModeEl.value}|${this.publishAtEl.value}`;
    this.syncPublishControls(false);
  }

  syncPublishControls(changed) {
    const info = this.getSelectedPhotoInfo();
    const scheduled = this.publishModeEl.value === 'schedule';
    this.publishAtEl.disabled = !scheduled;
    const t = scheduled && this.publishAtEl.value ? new Date(this.publishAtEl.value).getTime() : null;
    const past = t !== null && t <= Date.now();
    this.publishStateEl.textContent = !scheduled ? 'Inmediata' : past ? 'Hora ya pasada' : t ? this.formatPublishAt(t) : 'Sin fecha';
    // Con foto ya subida y sin foto nueva en el recortador, la programación se guarda aparte
    const dirty = changed && `${this.publishModeEl.value}|${this.publishAtEl.value}` !== this.publishSnapshot;
    this.publishSaveBtn.hidden = !(info?.hasPhoto && !this.sourceImage && dirty);
    this.updatePublishNowBtn();
  }

  /** «Publicar ahora»: con foto nueva en el recortador, la sube sin programar; si no, quita la programación. */
  updatePublishNowBtn() {
    const info = this.getSelectedPhotoInfo();
    const show = this.sourceImage
      ? this.publishModeEl.value === 'schedule'
      : Boolean(info?.hasPhoto && info.publishAt);
    this.publishNowBtn.hidden = !show;
  }

  async publishNow() {
    this.publishModeEl.value = 'now';
    this.syncPublishControls(false);
    if (this.sourceImage) {
      await this.uploadCroppedPhoto();
      return;
    }
    await this.saveSchedule();
  }

  async saveSchedule() {
    const day = this.selectedDay;
    const scheduleError = this.getScheduleError();
    if (scheduleError) {
      this.showToast(scheduleError, 'error');
      return;
    }
    const publishAt = this.getPublishAt();
    this.publishSaveBtn.disabled = true;
    try {
      const res = await fetch(this.apiUrl(`/api/admin/photos/${day}/schedule`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ publishAt })
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || 'No se pudo programar');
      await this.loadPhotos(false);
      this.showToast(data.publishAt ? `Día ${day} programado · ${this.formatPublishAt(data.publishAt)}` : `Día ${day} publicado`, 'ok');
    } catch (err) {
      this.showToast(err.message || 'Error al programar', 'error');
    } finally {
      this.publishSaveBtn.disabled = false;
    }
  }

  /* ---------- El Proyecto ---------- */

  renderProyecto(data) {
    if (!data) return;
    if (data.photo) {
      this.proyectoImgEl.src = data.photo;
      this.proyectoImgEl.hidden = false;
      this.proyectoEmptyEl.hidden = true;
    } else {
      this.proyectoImgEl.hidden = true;
      this.proyectoEmptyEl.hidden = false;
    }
    // Solo se puede quitar el retrato subido desde aquí (el de serie vuelve a verse)
    this.proyectoPhotoDelBtn.hidden = !(data.photo && data.photo.startsWith('/images/proyecto.webp'));
    this.proyectoTextEl.value = data.text || '';
    this.proyectoSaveBtn.disabled = true;
  }

  async loadProyecto() {
    try {
      const res = await fetch('/api/proyecto', { cache: 'no-store' });
      if (res.ok) this.renderProyecto(await readJson(res));
    } catch {
      // Sin conexión: se intenta la próxima vez
    }
  }

  /** Precio y WhatsApp de la venta. Sin número, la web no enseña la opción de comprar. */
  initSaleSettings() {
    const phone = document.getElementById('sale-whatsapp');
    const price = document.getElementById('sale-price');
    const save = document.getElementById('sale-save');
    const show = data => {
      phone.value = data.whatsapp ? '+' + data.whatsapp : '';
      price.value = data.price;
      document.getElementById('sale-state').textContent = data.whatsapp ? 'A la venta' : 'Oculta: falta el número';
      save.disabled = true;
    };
    phone.oninput = price.oninput = () => { save.disabled = false; };
    save.onclick = async () => {
      save.disabled = true;
      try {
        const res = await fetch('/api/admin/venta', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ whatsapp: phone.value, price: price.value })
        });
        const data = await readJson(res);
        if (!res.ok) throw new Error(data.error || 'No se pudo guardar');
        show(data);
        this.showToast(data.whatsapp ? 'Venta activada en la web' : 'Venta oculta en la web', 'ok');
      } catch (err) {
        save.disabled = false;
        this.showToast(err.message || 'No se pudo guardar', 'error');
      }
    };
    fetch('/api/admin/venta', { cache: 'no-store' }).then(async res => { if (res.ok) show(await readJson(res)); }).catch(() => {});
  }

  async saveProyectoText() {
    this.proyectoSaveBtn.disabled = true;
    try {
      const res = await fetch('/api/admin/proyecto', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: this.proyectoTextEl.value })
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || 'No se pudo guardar');
      this.renderProyecto(data);
      this.showToast('Texto de El Proyecto guardado', 'ok');
    } catch (err) {
      this.proyectoSaveBtn.disabled = false;
      this.showToast(err.message || 'Error al guardar el texto', 'error');
    }
  }

  async uploadProyectoPhoto(file) {
    try {
      const bitmap = await decodeImageFile(file);
      // Lado mayor a 1200 px como mucho, en WebP
      const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close?.();
      const blob = await canvasToWebp(canvas, 0.88);
      if (!blob) throw new Error('No se pudo preparar el retrato.');
      const res = await fetch('/api/admin/proyecto/foto', {
        method: 'PUT',
        headers: { 'Content-Type': 'image/webp' },
        body: blob
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || 'No se pudo subir el retrato');
      this.renderProyecto(data);
      this.showToast('Retrato actualizado', 'ok');
    } catch (err) {
      this.showToast(err.message || 'Error al subir el retrato', 'error');
    }
  }

  async deleteProyectoPhoto() {
    try {
      const res = await fetch('/api/admin/proyecto/foto', { method: 'DELETE' });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || 'No se pudo quitar');
      this.renderProyecto(data);
      this.showToast('Retrato quitado', 'ok');
    } catch (err) {
      this.showToast(err.message || 'Error al quitar el retrato', 'error');
    }
  }

  showToast(message, type = 'ok', ms = 3600) {
    clearTimeout(this.toastTimer);
    this.toastEl.textContent = message;
    this.toastEl.className = `toast ${type === 'error' ? 'is-error' : 'is-ok'}`;
    this.toastEl.hidden = false;
    this.toastTimer = setTimeout(() => {
      this.toastEl.hidden = true;
    }, ms);
  }
}

const app = new AdminApp();
app.redes = new RedesPanel(app);
