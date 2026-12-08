/**
 * Terreno de luz · Disposición
 * Cada día ocupa una celda de una rejilla de 7 columnas (lunes a domingo) por semanas,
 * y el año avanza hacia el fondo (eje -Z). Todo en unidades de mundo: 1 = una celda.
 */

export const COLUMNS = 7;
export const CELL = 1;
export const PRISM_SIZE = 0.78;
/** Ancho de la rejilla de prismas, centrada en X = 0. */
export const GRID_WIDTH = COLUMNS * CELL;

/** Días del año en UTC: 1 = 1 de enero. */
export function dateOfDay(year, day) {
  return new Date(Date.UTC(year, 0, day));
}

export function monthOfDay(year, day) {
  return dateOfDay(year, day).getUTCMonth();
}

export function daysInYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
}

/** Lunes = 0 ... domingo = 6 */
function weekdayOf(year, day) {
  return (dateOfDay(year, day).getUTCDay() + 6) % 7;
}

/** Posición (x, z) del centro de la celda de un día. */
export function cellOf(year, day) {
  const jan1 = weekdayOf(year, 1);
  const index = day - 1 + jan1;
  const row = Math.floor(index / COLUMNS);
  const col = index % COLUMNS;
  return {
    row,
    col,
    x: (col - (COLUMNS - 1) / 2) * CELL,
    z: -row * CELL
  };
}

export function rowCount(year) {
  return cellOf(year, daysInYear(year)).row + 1;
}

/**
 * Posición del año en [0, 1] para una Z del mundo (0 = principio de enero, 1 = final de diciembre).
 * Sirve para saber en qué estación cae cualquier punto del paisaje.
 */
export function yearPhaseAtZ(z, rows) {
  return Math.min(1, Math.max(0, -z / Math.max(1, rows - 1)));
}
