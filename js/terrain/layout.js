/**
 * Terreno de luz · Disposición
 * Cada día ocupa una celda de una rejilla de 7 columnas (lunes a domingo) por semanas,
 * y el año avanza hacia el fondo (eje -Z).
 * Las celdas tienen la proporción de las fotos (100 : 143, vertical vista desde la cámara),
 * así la miniatura de la tapa de cada prisma encaja sin recortes.
 */

export const COLUMNS = 7;
/** Tapa de cada prisma: ancho (X) y fondo (Z) con la proporción de las fotos. */
export const PRISM_W = 0.7;
export const PRISM_D = 1.0;
/** Paso entre celdas: la junta es igual en los dos sentidos. */
export const GAP = 0.16;
export const CELL_X = PRISM_W + GAP;
export const CELL_Z = PRISM_D + GAP;
/** Ancho de la rejilla de prismas, centrada en X = 0. */
export const GRID_WIDTH = COLUMNS * CELL_X;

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
    x: (col - (COLUMNS - 1) / 2) * CELL_X,
    z: -row * CELL_Z
  };
}

export function rowCount(year) {
  return cellOf(year, daysInYear(year)).row + 1;
}

/** Z del mundo de una fila (puede ser fraccionaria). */
export function zOfRow(row) {
  return -row * CELL_Z;
}

export function rowOfZ(z) {
  return -z / CELL_Z;
}

/** Fase del año en [0, 1] para una Z del mundo (0 = principio de enero, 1 = final de diciembre). */
export function yearPhaseAtZ(z, rows) {
  return Math.min(1, Math.max(0, rowOfZ(z) / Math.max(1, rows - 1)));
}
