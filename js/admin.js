import { GALLERY_CONFIG, BASE_YEAR, formatDayInfo, setGalleryYear, stepDayByDays } from '/js/config.js?v=23';

const OUT_W = GALLERY_CONFIG.photoExportWidth || 1000;
const OUT_H = GALLERY_CONFIG.photoExportHeight || 1430;
const WEBP_QUALITY = GALLERY_CONFIG.photoWebpQuality || 0.8;
// Miniatura para la vista cenital y el archivo, e imagen para compartir en redes
const THUMB_W = 200;
const THUMB_H = 286;
const OG_W = 1200;
const OG_H = 630;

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

    this.bindElements();
    this.bindEvents();
    this.loadPhotos(true).then(() => this.backfillVariants());
    this.loadStats();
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

    this.editExistingBtn.addEventListener('click', () => {
      const photo = this.getSelectedPhotoInfo();
      if (photo?.url) {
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
      if (file && file.type.startsWith('image/')) {
        this.loadImageFile(file);
      }
    });

    // Pegar imagen con Ctrl+V
    window.addEventListener('paste', (e) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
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
      this.loadPhotos(true).then(() => this.backfillVariants());
    });

    this.captionInputEl.addEventListener('input', () => {
      const len = [...this.captionInputEl.value].length;
      this.captionCountEl.textContent = `${len} / 280`;
      const current = this.getSelectedPhotoInfo()?.caption || '';
      this.captionSaveBtn.disabled = this.captionInputEl.value.trim() === current;
    });

    this.captionSaveBtn.addEventListener('click', () => this.saveCaption());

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
      this.deletePhotoBtn.textContent = 'Pulsa otra vez para eliminar';
      clearTimeout(this.deletePhotoTimer);
      this.deletePhotoTimer = setTimeout(() => this.resetDeletePhotoBtn(), 3500);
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
      const data = await res.json();

      this.year = setGalleryYear(data.year || this.year);
      this.years = Array.isArray(data.years) && data.years.length ? data.years : [this.year];
      if (!this.years.includes(this.year)) this.years.push(this.year);
      this.renderYearSelect();

      this.photos = data.photos || [];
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
      const data = await res.json();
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
      const data = await res.json();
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
        canvas.toBlob((b) => resolve(b), 'image/webp', 0.8);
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
        headers: { 'Content-Type': kind === 'thumb' ? 'image/webp' : 'image/jpeg' },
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
    this.deletePhotoBtn.hidden = !info.hasPhoto;
    this.captionBlockEl.hidden = !info.hasPhoto;
    this.captionInputEl.value = info.caption || '';
    this.captionCountEl.textContent = `${[...(info.caption || '')].length} / 280`;
    this.captionSaveBtn.disabled = true;

    if (info.hasPhoto) {
      this.selectedDayStatusEl.textContent = 'Con foto subida';
      this.selectedDayStatusEl.className = 'status-badge is-filled';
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
      this.editExistingBtn.hidden = true;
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
    try {
      let loaded;
      if (typeof createImageBitmap === 'function') {
        loaded = await createImageBitmap(file, { imageOrientation: 'from-image' });
      } else {
        loaded = await this.decodeImageViaTag(URL.createObjectURL(file));
      }
      this.setLoadedSource(loaded, loaded.width, loaded.height);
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

  setLoadedSource(img, width, height) {
    if (this.sourceImage && typeof this.sourceImage.close === 'function') {
      this.sourceImage.close();
    }
    this.sourceImage = img;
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
    ctx.drawImage(this.sourceImage, -drawW / 2, -drawH / 2, drawW, drawH);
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

  generateWebpBlob() {
    return new Promise((resolve) => {
      if (!this.sourceImage) {
        resolve(null);
        return;
      }
      const offscreen = document.createElement('canvas');
      offscreen.width = OUT_W;
      offscreen.height = OUT_H;
      const ctx = offscreen.getContext('2d');
      this.drawCroppedToContext(ctx, OUT_W, OUT_H);
      offscreen.toBlob((blob) => resolve(blob), 'image/webp', WEBP_QUALITY);
    });
  }

  async uploadCroppedPhoto() {
    if (!this.sourceImage || this.isUploading) return;
    this.isUploading = true;
    this.uploadBtn.disabled = true;
    const prevLabel = this.uploadBtn.textContent;
    this.uploadBtn.textContent = 'Optimizando y subiendo WebP...';

    const targetDay = this.selectedDay;
    const wasEmpty = !this.getSelectedPhotoInfo()?.hasPhoto;

    try {
      const blob = await this.generateWebpBlob();
      if (!blob) throw new Error('No se pudo generar la imagen WebP.');

      const res = await fetch(this.apiUrl(`/api/admin/photos/${targetDay}`), {
        method: 'POST',
        headers: {
          'Content-Type': 'image/webp'
        },
        body: blob
      });

      const result = await res.json();
      if (!res.ok) {
        throw new Error(result.error || 'Error al guardar la fotografía');
      }

      // Miniatura e imagen para compartir a partir de la misma foto recortada
      try {
        const bitmap = await createImageBitmap(blob);
        await this.uploadVariants(targetDay, bitmap);
        bitmap.close?.();
      } catch {
        // Si falla, se generan solas la próxima vez que se abra el panel
      }

      const kb = Math.max(1, Math.round((result.sizeBytes || blob.size) / 1024));
      this.clearCropper();
      await this.loadPhotos(false);

      // Si el marco estaba vacío, avanza al siguiente libre a partir del 1 de enero
      if (wasEmpty) {
        this.selectDay(this.nextEmptyDay || targetDay);
      } else {
        this.selectDay(targetDay);
      }

      this.showToast(`Día ${targetDay} guardado (${kb} KB WebP)`, 'ok');
    } catch (err) {
      this.uploadBtn.disabled = false;
      this.uploadBtn.textContent = prevLabel;
      this.showToast(err.message || 'Error al subir la fotografía', 'error');
    } finally {
      this.isUploading = false;
    }
  }

  async deleteDayPhoto(day) {
    try {
      const res = await fetch(this.apiUrl(`/api/admin/photos/${day}`), { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo eliminar');

      this.deleteConfirmDay = null;
      await this.loadPhotos(false);
      this.showToast(`Foto del Día ${day} eliminada`, 'ok');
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
      if (query) {
        const hay = `${p.day} ${p.dayLabel} ${p.dateLabel} ${p.isoDate}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    const frag = document.createDocumentFragment();

    for (const p of filtered) {
      const card = document.createElement('article');
      card.className = 'day-card';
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
      sizeEl.textContent = p.hasPhoto && p.sizeBytes ? `${Math.round(p.sizeBytes / 1024)} KB` : 'Vacío';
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
        delBtn.textContent = isConfirming ? 'Confirmar' : 'Eliminar';
        delBtn.addEventListener('click', () => {
          if (this.deleteConfirmDay === p.day) {
            clearTimeout(this.deleteConfirmTimer);
            this.deleteDayPhoto(p.day);
          } else {
            this.deleteConfirmDay = p.day;
            this.renderDaysGrid();
            clearTimeout(this.deleteConfirmTimer);
            this.deleteConfirmTimer = setTimeout(() => {
              this.deleteConfirmDay = null;
              this.renderDaysGrid();
            }, 3500);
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

  showToast(message, type = 'ok') {
    clearTimeout(this.toastTimer);
    this.toastEl.textContent = message;
    this.toastEl.className = `toast ${type === 'error' ? 'is-error' : 'is-ok'}`;
    this.toastEl.hidden = false;
    this.toastTimer = setTimeout(() => {
      this.toastEl.hidden = true;
    }, 3600);
  }
}

new AdminApp();
