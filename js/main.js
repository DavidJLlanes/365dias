import { initTour } from './tour.js?v=47';
import { AudioEngine } from './audio.js?v=42';
import { PhotoCatalog } from './catalog.js?v=47';
import { Gallery2D } from './gallery2d.js?v=63';
import { GalleryUI } from './ui.js?v=63';
import { CalendarView } from './calendar.js?v=42';
import { PhotoViewer } from './viewer.js?v=46';
import { initCustomCursor } from './cursor.js?v=42';
import { ProjectPage } from './proyecto.js?v=42';
import { GALLERY_CONFIG, SITE_TITLE, formatDayInfo, setGalleryYear, readBoot } from './config.js?v=42';

// Las fotos se descargan enmarcadas desde «Compartir»: ni menú de guardar ni arrastrar.
// La tarjeta ya enmarcada (.card-proof) sí se puede guardar desde su menú.
for (const type of ['contextmenu', 'dragstart']) {
  document.addEventListener(type, e => {
    if (e.target.closest?.('img, canvas, #photo-viewer, .cal-m-tile') && !e.target.closest('.card-proof')) e.preventDefault();
  });
}

/** Año y día pedidos: los da el servidor en el bloque #boot-365 o se leen de la ruta /AAAA/N. */
function readRoute() {
  const boot = readBoot();
  const m = window.location.pathname.match(/^\/(\d{4})(?:\/(\d{1,3}))?\/?$/);
  const year = Number(boot.year) || (m ? Number(m[1]) : GALLERY_CONFIG.year);
  const day = boot.day ? Number(boot.day) : (m && m[2] ? Number(m[2]) : null);
  const years = Array.isArray(boot.years) && boot.years.length ? boot.years : [year];
  return { year, day, years };
}

/** Recuento anónimo de visitas (sin cookies ni datos personales). */
function sendHit(payload) {
  if (window.location.protocol === 'file:') return;
  try {
    const body = JSON.stringify(payload);
    if (navigator.sendBeacon) {
      navigator.sendBeacon('/api/hit', new Blob([body], { type: 'application/json' }));
    } else {
      fetch('/api/hit', { method: 'POST', body, keepalive: true }).catch(() => {});
    }
  } catch {
    // Sin estadísticas no pasa nada
  }
}

// Three y sus extensiones se descargan únicamente si hay un contexto WebGL 2 útil.
async function graphics() {
  let timer;
  try {
    const params = new URLSearchParams(location.search);
    if (params.get('modo') === '2d') return null;
    const lite = matchMedia('(pointer: coarse)').matches || navigator.deviceMemory <= 4 ||
      navigator.connection?.saveData || params.get('modo') === 'eco';
    // Solo se renuncia al suavizado de bordes si el equipo va justo: en los móviles actuales cuesta muy poco
    const weak = navigator.deviceMemory <= 4 || navigator.connection?.saveData || params.get('modo') === 'eco';
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', {
      antialias: !weak, powerPreference: lite ? 'low-power' : 'high-performance'
    });
    if (!context || context.isContextLost()) return null;
    const modules = await Promise.race([
      Promise.all([import('./gallery3d.js?v=63'), import('./textures.js?v=47')]),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), 6000); })
    ]);
    if (!modules || context.isContextLost()) return null;
    return { Gallery3D: modules[0].Gallery3D, textures: new modules[1].PaintingTextureManager(), canvas, context, lite };
  } catch (error) {
    console.warn('Se usará la sala 2D.', error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function bootstrap() {
  const appContainer = document.getElementById('app');
  const route = readRoute();
  const year = setGalleryYear(route.year);
  let pendingDay = route.day && route.day <= GALLERY_CONFIG.totalDays ? route.day : null;
  const baseTitle = document.title;
  const countedPhotos = new Set();

  const setRoute = (day) => {
    const nextPath = day ? `/${year}/${day}` : `/${year}`;
    if (window.location.pathname !== nextPath && window.location.protocol !== 'file:') {
      window.history.replaceState(null, '', nextPath);
    }
    if (day) {
      const info = formatDayInfo(day);
      document.title = `${info.dayLabel} · ${info.dateLabel} ${year} — ${SITE_TITLE}`;
    } else {
      document.title = baseTitle;
    }
  };

  const audio = new AudioEngine();
  const catalog = new PhotoCatalog();
  const engines = graphics();

  initCustomCursor();
  // El Proyecto no depende de la sala: se abre al momento si se entra por /proyecto
  new ProjectPage({ audio });

  // La serif del título 3D se dibuja en un canvas: hay que tenerla cargada antes (máx. 1,5 s)
  const fontsReady = document.fonts
    ? Promise.race([
      Promise.all([
        document.fonts.load('300 68px "Cormorant Garamond"'),
        document.fonts.load('italic 300 68px "Cormorant Garamond"')
      ]),
      new Promise((resolve) => setTimeout(resolve, 1500))
    ]).catch(() => {})
    : Promise.resolve();

  audio.init().catch(() => {});
  const [engine] = await Promise.all([engines, catalog.init()]);
  const textureManager = engine?.textures || catalog;
  textureManager.manifest = catalog.manifest;
  if (engine) await fontsReady;

  let gallery = null;
  let calendar = null;
  let viewer = null;
  let visits = null;

  /** Hoy (hora peninsular, la de las publicaciones). En otro año, su última foto. */
  const homeDay = () => {
    const [y, m, d] = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date()).split('-').map(Number);
    if (y !== year) return textureManager.getLatestDay() || 1;
    return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86400000) + 1;
  };

  const ui = new GalleryUI(audio, {
    onEnterGallery: () => {
      const target = pendingDay || textureManager.getLatestDay() || 1;
      try {
        gallery.enterGalleryFromIntro(target, { openDetail: Boolean(pendingDay) });
      } catch (error) {
        fallback(error);
        gallery.enterGalleryFromIntro(target, { openDetail: Boolean(pendingDay) });
      }
      if (pendingDay && gallery instanceof Gallery2D) gallery.openDetail(target);
      pendingDay = null;
      calendar.setSwitchVisible(true);
    },
    onReturnToIntro: () => {
      document.body.classList.remove('direct-entry');
      calendar.setView('sala');
      calendar.setSwitchVisible(false);
      gallery.returnToIntro();
      setRoute(null);
    },
    onShare: () => visits ? visits.share(gallery.activeDay) : shareLink(gallery.activeDay),
    onToggleTopDown: () => {
      if (calendar.isOpen()) return;
      if (gallery.mode === 'topdown') {
        gallery.closeTopDown();
      } else {
        if (gallery.mode === 'detail') {
          ui.hideDetail();
          setRoute(null);
        }
        gallery.openTopDown();
      }
    },
    onToggleRoom: () => {
      gallery.toggleRoomView?.(homeDay());
    },
    onOpenDay: () => {
      gallery.openActiveDay();
    },
    onFirstDay: () => {
      gallery.goToDay(1);
    },
    onDetailPrev: () => {
      gallery.stepDetail(-1);
    },
    onDetailNext: () => {
      gallery.stepDetail(1);
    },
    onDetailClose: () => {
      gallery.closeDetail();
    },
    onTopDownClose: () => {
      gallery.closeTopDown();
    },
    onStepDay: (deltaDays) => {
      gallery.stepByDays(deltaDays);
    },
    onStepMonth: (deltaMonths) => {
      gallery.stepByMonths(deltaMonths);
    }
  });

  const shareLink = async day => {
      const info = formatDayInfo(day);
      const url = `${window.location.origin}/${year}/${day}`;
      const title = `${info.dayLabel} · ${info.dateLabel} ${year} — ${SITE_TITLE}`;
      if (navigator.share) {
        try {
          await navigator.share({ title, url });
        } catch {
          // Compartir cancelado
        }
        return;
      }
      try {
        await navigator.clipboard.writeText(url);
        ui.flashShareLabel('Enlace copiado');
      } catch {
        ui.flashShareLabel(url);
      }
    };
  ui.photoStars.sync(textureManager);
  const callbacks = {
    onPhotoLoaded: (day, image) => ui.photoStars.tint(day, image),
    onDayChange: (day) => {
      ui.updateDayCounter(day);
    },
    onDayStep: (day) => {
      ui.updateDayCounter(day, true);
    },
    onMinimapUpdate: (state) => {
      ui.updateMinimap(state);
    },
    onUserMove: () => {
    },
    onRoomChange: (active) => {
      ui.setRoomView(active);
    },
    onPaintingClick: () => {
      audio.playEffect('click');
    },
    onPaintingFullscreen: (day) => {
      if (viewer.isOpen()) return;
      audio.playEffect('click');
      const full = textureManager.manifest.fullDays?.includes(day)
        ? '/api/vista/' + year + '/' + day + '.jpg' : null;
      viewer.open(day, textureManager.getFullImageSrc(day), full);
    },
    onDetailChange: (day, isStep) => {
      visits?.detail(day);
      if (!gallery.touring) ui.showDetail(day, isStep, textureManager.getCaption(day));
      setRoute(day);
      if (!countedPhotos.has(day) && textureManager.hasPhoto(day)) {
        countedPhotos.add(day);
        sendHit({ y: year, d: day });
      }
    },
    onDetailClose: () => {
      ui.hideDetail();
      setRoute(null);
    },
    onTopDownOpen: (circleRadiusPx) => {
      ui.showTopDown(textureManager.getProgressPercent(), circleRadiusPx);
      gallery.ensureAllLoaded((pct) => {
        ui.updateTopDownProgress(pct);
      });
    },
    onTopDownResize: (circleRadiusPx) => {
      ui.setTopDownRadius(circleRadiusPx);
    },
    onTopDownClose: () => {
      ui.hideTopDown();
    },
    onTopDownHover: (hoverInfo) => {
      ui.updateTopDownHover(hoverInfo);
    }
  };

  let switchTour;
  const fallback = error => {
    if (gallery instanceof Gallery2D) return;
    if (error) console.warn('Cambio a sala 2D.', error);
    const previous = gallery;
    const day = previous?.activeDay || 1;
    const mode = previous?.mode || 'intro';
    try { previous?.destroy(); } catch (err) { console.warn(err); }
    ui.setRoomView(false);
    if (mode === 'topdown') {
      ui.hideTopDown();
      setRoute(null);
    }
    gallery = new Gallery2D(appContainer, textureManager, callbacks);
    if (mode === 'intro' && !navigator.connection?.saveData) {
      const first = pendingDay || textureManager.getLatestDay();
      if (first) gallery.ensureDayLoaded(first);
    }
    gallery.touring = previous?.touring || false;
    switchTour?.(gallery);
    if (mode !== 'intro') gallery.show(day, mode === 'detail');
    if (viewer?.isOpen() || calendar?.isOpen()) gallery.setPaused(true);
  };
  if (engine) {
    try {
      gallery = new engine.Gallery3D(appContainer, textureManager, callbacks, {
        canvas: engine.canvas, context: engine.context, lite: engine.lite,
        initialDay: pendingDay || textureManager.getLatestDay() || 1,
        onFailure: fallback
      });
    } catch (error) {
      fallback(error);
    }
  } else fallback();

  viewer = new PhotoViewer({
    audio,
    getSourceRect: (day) => gallery.getPaintingScreenRect(day),
    onOpen: () => {
      // La sala deja de dibujarse mientras la tapa la foto
      gallery.setPaused(true);
    },
    onBeforeClose: () => {
      gallery.setPaused(false);
    }
  });

  calendar = new CalendarView({
    textureManager,
    audio,
    getActiveDay: () => gallery.activeDay,
    onOpen: () => {
      if (gallery.mode === 'detail') gallery.closeDetail();
      else if (gallery.mode === 'topdown') gallery.closeTopDown();
    },
    onClose: () => {
      gallery.setPaused(false);
    },
    onPickDay: (day) => {
      gallery.setPaused(false);
      gallery.showDayFromCalendar(day);
    }
  });
  // La sala deja de dibujarse solo cuando el calendario la tapa por completo
  calendar.onCovered = () => gallery.setPaused(true);

  let refreshing = false;
  const refreshGalleryIfChanged = async () => {
    if (refreshing) return;
    refreshing = true;
    const changedDays = await textureManager.syncManifestChanges().finally(() => { refreshing = false; });
    ui.photoStars.sync(textureManager);
    visits?.update();
    if (changedDays.length > 0 && gallery) {
      gallery.reloadChangedDays(changedDays);
    }
  };

  // Una portada abierta también recibe las publicaciones programadas.
  setInterval(() => {
    if (!document.hidden && gallery.mode === 'intro' && !ui.introOverlay.inert) refreshGalleryIfChanged();
  }, 60000);

  window.addEventListener('focus', refreshGalleryIfChanged);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      refreshGalleryIfChanged();
    }
  });

  switchTour = initTour(gallery, textureManager, year, refreshGalleryIfChanged);
  ui.setYears(route.years, year);
  if (pendingDay) {
    // Un enlace compartido lleva al cuadro, sin vuelo, clic ni reproducción de audio.
    const day = pendingDay;
    pendingDay = null;
    ui.introOverlay.inert = true;
    ui.introOverlay.setAttribute('aria-hidden', 'true');
    ui.introOverlay.classList.add('is-hidden');
    document.getElementById('cine-veil').classList.add('is-lifted');
    document.body.classList.add('hud-visible', 'direct-entry');
    calendar.setSwitchVisible(true);
    ui.wake();
    if (gallery instanceof Gallery2D) gallery.openDetail(day);
    else {
      try {
        gallery.focusDayOnWall(day, false);
        gallery.openDetail(day, false, 0);
      } catch (error) {
        fallback(error);
        gallery.openDetail(day);
      }
    }
  } else ui.playIntroSequence();
  document.getElementById('startup-archive')?.remove();
  sendHit({ y: year });
  // Las herramientas de visita no bloquean la entrada a la sala.
  if (document.getElementById('visit-open')) import('./visits.js?v=60').then(({ initVisits }) => {
    visits = initVisits({
      year, catalog: textureManager, current: () => gallery.activeDay, linkShare: shareLink,
      // Compartir saca la foto de su cuadro; tapada del todo, la sala deja de dibujarse
      wall: { rect: day => gallery.getPaintingScreenRect(day), cover: covered => gallery.setPaused(covered) },
      refresh: refreshGalleryIfChanged,
      openDay(day) {
        calendar.setView('sala');
        gallery.setPaused(false);
        if (gallery.mode === 'intro') {
          pendingDay = day;
          ui.enterGallery();
        } else gallery.showDayFromCalendar(day);
      },
      async finale() {
        try {
          const { playFinale } = await import('./finale.js?v=48');
          await playFinale(year, textureManager, () => gallery);
        } catch (error) {
          console.warn(error);
          window.alert('No se pudo abrir el final del año. Vuelve a intentarlo.');
        }
      }
    });
    if (gallery.mode === 'detail') visits.detail(gallery.activeDay);
    document.getElementById('visit-open').hidden = false;
  }).catch(error => console.warn('Mi visita no está disponible.', error));
}

bootstrap().catch(error => {
  console.error('Error de inicio de la galería', error);
  document.getElementById('startup-archive')?.classList.add('immediate');
});
