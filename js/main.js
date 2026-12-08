import { AudioEngine } from './audio.js?v=36';
import { Gallery3D } from './gallery3d.js?v=36';
import { PaintingTextureManager } from './textures.js?v=36';
import { GalleryUI } from './ui.js?v=36';
import { CalendarView } from './calendar.js?v=37';
import { PhotoViewer } from './viewer.js?v=36';
import { TerrainView } from './terrain/terrain-view.js?v=36';
import { MaquetaView } from './maqueta/maqueta-view.js?v=37';
import { initCustomCursor } from './cursor.js?v=36';
import { ProjectPage } from './proyecto.js?v=36';
import { GALLERY_CONFIG, SITE_TITLE, formatDayInfo, setGalleryYear } from './config.js?v=36';

/** Año y día pedidos: los da el servidor en window.__365__ o se leen de la ruta /AAAA/N. */
function readRoute() {
  const boot = window.__365__ || {};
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
  const textureManager = new PaintingTextureManager();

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

  await Promise.all([audio.init(), textureManager.init(), fontsReady]);

  let gallery = null;
  let calendar = null;
  let viewer = null;
  let terrain = null;
  let maqueta = null;

  const ui = new GalleryUI(audio, {
    onEnterGallery: () => {
      // Entra en la foto enlazada o, si no, en la última foto subida
      const target = pendingDay || textureManager.getLatestDay() || 1;
      gallery.enterGalleryFromIntro(target, { openDetail: Boolean(pendingDay) });
      pendingDay = null;
      calendar.setSwitchVisible(true);
    },
    onReturnToIntro: () => {
      calendar.setView('sala');
      calendar.setSwitchVisible(false);
      gallery.returnToIntro();
      setRoute(null);
    },
    onShare: async () => {
      const day = gallery.activeDay;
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
    },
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

  gallery = new Gallery3D(appContainer, textureManager, {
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
    onPaintingClick: () => {
      audio.playEffect('click');
    },
    onPaintingFullscreen: (day) => {
      if (viewer.isOpen()) return;
      audio.playEffect('click');
      viewer.open(day, textureManager.getFullImageSrc(day));
    },
    onDetailChange: (day, isStep) => {
      ui.showDetail(day, isStep, textureManager.getCaption(day));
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
  });

  viewer = new PhotoViewer({
    audio,
    getSourceRect: (day) => {
      if (maqueta.isOpen()) return maqueta.getPhotoScreenRect(day);
      return terrain.isOpen() ? terrain.getPhotoScreenRect(day) : gallery.getPaintingScreenRect(day);
    },
    onOpen: () => {
      // La sala (o el terreno, o la maqueta) deja de dibujarse mientras la tapa la foto
      gallery.setPaused(true);
      terrain.setPaused(true);
      maqueta.setPaused(true);
    },
    onBeforeClose: () => {
      if (maqueta.isOpen()) maqueta.setPaused(false);
      else if (terrain.isOpen()) terrain.setPaused(false);
      else gallery.setPaused(false);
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

  // Terreno de luz: vista independiente, se abre desde el mismo selector
  terrain = new TerrainView({
    textureManager,
    audio,
    getActiveDay: () => gallery.activeDay,
    onFullscreen: (day) => {
      if (viewer.isOpen()) return;
      viewer.open(day, textureManager.getFullImageSrc(day));
    },
    onCovered: () => gallery.setPaused(true)
  });
  calendar.onEnterTerrain = () => {
    if (gallery.mode === 'detail') gallery.closeDetail();
    else if (gallery.mode === 'topdown') gallery.closeTopDown();
    terrain.open();
  };
  calendar.onLeaveTerrain = (next) => {
    terrain.close();
    if (next === 'sala') gallery.setPaused(false);
  };

  // Maqueta: otra vista independiente (js/maqueta/), mismo selector y mismo visor
  maqueta = new MaquetaView({
    textureManager,
    audio,
    getConfig: () => GALLERY_CONFIG,
    getActiveDay: () => gallery.activeDay,
    onFullscreen: (day) => {
      if (viewer.isOpen()) return;
      viewer.open(day, textureManager.getFullImageSrc(day));
    },
    onCovered: () => gallery.setPaused(true)
  });
  calendar.onEnterMaqueta = () => {
    if (gallery.mode === 'detail') gallery.closeDetail();
    else if (gallery.mode === 'topdown') gallery.closeTopDown();
    maqueta.open();
  };
  calendar.onLeaveMaqueta = (next) => {
    maqueta.close();
    if (next === 'sala') gallery.setPaused(false);
  };

  const refreshGalleryIfChanged = async () => {
    const changedDays = await textureManager.syncManifestChanges();
    if (changedDays.length > 0 && gallery) {
      gallery.reloadChangedDays(changedDays);
    }
  };

  window.addEventListener('focus', refreshGalleryIfChanged);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      refreshGalleryIfChanged();
    }
  });

  ui.setYears(route.years, year);
  ui.playIntroSequence();
  sendHit({ y: year });
}

bootstrap();
