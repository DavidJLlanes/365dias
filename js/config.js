/**
 * Configuración global de la galería 365Fotos.es
 */
export const SITE_TITLE = '365Fotos.es';

export const GALLERY_CONFIG = {
  siteName: '365Fotos.es',
  totalDays: 365,
  year: 2027,

  // Geometría del anillo circular 3D
  ringRadius: 162.65,
  paintingWidth: 2.0,
  paintingHeight: 2.86,
  frameDepth: 0.08,
  frameBorder: 0.075,
  // Marco de museo (js/frames.js): moldura grafito con filete de metal y passe-partout
  frame: {
    mat: 0.13,             // ancho del passe-partout alrededor de la foto
    moulding: 0.055,       // ancho frontal de la moldura
    projection: 0.075,     // cuánto sobresale la moldura por delante de la foto
    lip: 0.012,            // filete de metal en el borde interior de la moldura
    bevel: 0.01,           // bisel a 45° del passe-partout
    bodyColor: '#141312',
    metalColor: '#b49a74',
    matColor: '#efebe3',
    bevelColor: '#fbf9f4',
    shadowSpread: 0.34,    // penumbra de la sombra en la pared
    shadowDrop: 0.12,      // la sombra cae hacia abajo (los focos están arriba)
    shadowOpacity: 0.5
  },
  paintingCenterY: 0.0,
  wallOffset: 0.16, // la pared está 0.16 por detrás de la cara del cuadro
  floorY: -4.2,

  // Techo alto: lamas de madera, ranura LED perimetral y claraboya central.
  // El carril de focos sigue a la altura de antes, colgado con varillas.
  architecture: {
    ceilingY: 14.0,          // ~7 m de altura libre (la vista está a 4,2 sobre el suelo)
    coveWidth: 0.9,          // ranura de luz entre el techo y la pared
    coveColor: '#ffe2b3',
    coveWallGlow: 0.55,
    oculusRadius: 9.0,       // claraboya sobre el centro de la sala
    skylightColor: '#fff6e6',
    slatPitch: 0.62,         // paso de las lamas concéntricas
    rodEvery: 5,             // una varilla de cuelgue cada N focos
    rodColor: '#151413'
  },

  // Postproceso (js/postfx.js). Se puede apagar con ?fx=0 para comparar.
  postfx: {
    enabled: true,
    bloomStrength: 0.6,    // brillo suave alrededor de las luces
    bloomRadius: 0.55,
    bloomThreshold: 1.08, // solo lo que pasa del blanco (las fotos nunca brillan)
    focusBlurPx: 9,        // desenfoque del fondo al acercarse a una foto
    vignette: 0.32,
    grain: 0.02
  },

  // Acabado de pared y suelo: 'noche' | 'calida' | 'piedra' (se puede probar con ?acabado=)
  finish: 'noche',

  // Focos de museo: carril de techo, proyectores orientables y su luz en la pared.
  // La luz de la pared se calcula a partir de estos mismos valores, así que foco,
  // haz y mancha de luz coinciden siempre.
  spotlights: {
    railY: 3.18,          // altura del carril (cuelga del techo con varillas)
    wallGap: 1.3,         // distancia del carril a la pared
    fixtureScale: 1.9,    // tamaño del proyector (el modelo está en unidades base)
    pivotDrop: 0.2,       // del carril al eje de giro (unidades base del modelo)
    lensOffset: 0.06,     // del eje de giro a la lente (unidades base del modelo)
    aimY: 0.3,            // punto de la pared al que apunta cada foco
    beamHalfAngleX: 30,   // semiapertura horizontal (grados)
    beamHalfAngleY: 34,   // semiapertura vertical (grados)
    color: '#fff0d6',
    wallIntensity: 5.8,
    volumeStrength: 0.05,
    volumeEdge: 0.8,
    detailedRange: 22,     // focos a cada lado de la cámara con el modelo completo
    detailedDistance: 45,  // más lejos del muro que esto, todos usan el modelo ligero
    trackWidth: 0.09,
    trackHeight: 0.055
  },

  // Exportación exacta del recorte para cada marco (relación 2.0 : 2.86 = 100 : 143)
  photoExportWidth: 1000,
  photoExportHeight: 1430,
  photoWebpQuality: 0.8,

  // Distancias de cámara
  centerOffsetRadius: 11.5,
  wallViewDistance: 6.2,
  detailViewDistance: 4.95,
  topDownHeight: 430,

  // Texto que aparece en 3D sobre el primer cuadro
  openingTitle: 'El comienzo',

  // Nombres de meses en español (cortos para fechas y minimapa)
  monthsShort: [
    'ene', 'feb', 'mar', 'abr', 'may', 'jun',
    'jul', 'ago', 'sep', 'oct', 'nov', 'dic'
  ],
  cardinalMonths: {
    top: 'Ene',
    right: 'Abr',
    bottom: 'Jul',
    left: 'Oct'
  }
};

/** Primer año de la galería: sus fotos están en /images; los siguientes, en /images/AAAA. */
export const BASE_YEAR = 2027;

export function daysInYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
}

/** Carpeta pública de las fotos de un año. */
export function yearImagesBase(year = GALLERY_CONFIG.year) {
  return year === BASE_YEAR ? '/images' : `/images/${year}`;
}

/** Cambia el año activo (número de días incluido) antes de construir la galería o el panel. */
export function setGalleryYear(year) {
  const y = Number.isInteger(year) && year >= BASE_YEAR ? year : BASE_YEAR;
  GALLERY_CONFIG.year = y;
  GALLERY_CONFIG.totalDays = daysInYear(y);
  return y;
}

/**
 * Convierte el índice de día (1..365) a etiqueta legible en español.
 */
export function formatDayInfo(dayIndex, year = GALLERY_CONFIG.year) {
  const clamped = Math.max(1, Math.min(GALLERY_CONFIG.totalDays, dayIndex));
  const date = new Date(Date.UTC(year, 0, clamped));
  const dayOfMonth = date.getUTCDate();
  const monthName = GALLERY_CONFIG.monthsShort[date.getUTCMonth()];
  return {
    year,
    dayNumber: clamped,
    dayLabel: `Día ${clamped}`,
    dateLabel: `${dayOfMonth} ${monthName}`,
    fullLabel: `Día ${clamped} · ${dayOfMonth} ${monthName}`
  };
}

/**
 * Avanza o retrocede un número de días dentro del año (1..365) de forma circular.
 */
export function stepDayByDays(dayIndex, dayDelta) {
  const total = GALLERY_CONFIG.totalDays;
  return ((dayIndex - 1 + dayDelta) % total + total) % total + 1;
}

/**
 * Avanza o retrocede por meses manteniendo el día del mes (acotado al fin de mes).
 */
export function stepDayByMonths(dayIndex, monthDelta, year = GALLERY_CONFIG.year) {
  const clamped = Math.max(1, Math.min(GALLERY_CONFIG.totalDays, dayIndex));
  const currentDate = new Date(Date.UTC(year, 0, clamped));
  const currentMonth = currentDate.getUTCMonth();
  const currentDayOfMonth = currentDate.getUTCDate();

  const targetMonth = ((currentMonth + monthDelta) % 12 + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(year, targetMonth + 1, 0)).getUTCDate();
  const targetDayOfMonth = Math.min(currentDayOfMonth, daysInTargetMonth);

  const targetDate = Date.UTC(year, targetMonth, targetDayOfMonth);
  const jan1 = Date.UTC(year, 0, 1);
  const resultDay = Math.round((targetDate - jan1) / 86400000) + 1;
  return Math.max(1, Math.min(GALLERY_CONFIG.totalDays, resultDay));
}

let bootCache = null;
/** Datos que el servidor deja en la página (año, día, página) como bloque JSON no ejecutable. */
export function readBoot() {
  if (bootCache) return bootCache;
  try {
    const el = document.getElementById('boot-365');
    bootCache = el ? JSON.parse(el.textContent || '{}') || {} : {};
  } catch {
    bootCache = {};
  }
  return bootCache;
}
