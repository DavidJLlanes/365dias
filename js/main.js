import { AudioEngine } from './audio.js?v=17';
import { Gallery3D } from './gallery3d.js?v=17';
import { PaintingTextureManager } from './textures.js?v=17';
import { GalleryUI } from './ui.js?v=17';

async function bootstrap() {
  const appContainer = document.getElementById('app');

  const audio = new AudioEngine();
  const textureManager = new PaintingTextureManager();

  await Promise.all([audio.init(), textureManager.init()]);

  let gallery = null;

  const ui = new GalleryUI(audio, {
    onEnterGallery: () => {
      gallery.enterGalleryFromIntro();
    },
    onReturnToIntro: () => {
      gallery.returnToIntro();
    },
    onToggleTopDown: () => {
      if (gallery.mode === 'topdown') {
        gallery.closeTopDown();
      } else {
        if (gallery.mode === 'detail') {
          ui.hideDetail();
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
      ui.hideControlsGuide();
    },
    onPaintingClick: () => {
      audio.playEffect('click');
    },
    onDetailChange: (day, isStep) => {
      ui.showDetail(day, isStep);
    },
    onDetailClose: () => {
      ui.hideDetail();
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

  ui.playIntroSequence();
}

bootstrap();
