/**
 * Maqueta · Disposición
 * Cada día es un bloque en una rejilla de 7 columnas (lunes a domingo) por semanas, y el
 * año avanza hacia el fondo de la mesa (eje -Z). La planta de cada bloque tiene la
 * proporción de las fotos (100 : 143), así la copia de la tapa encaja sin recortes.
 */

export const COLUMNS = 7;
/** Planta de cada bloque: ancho (X) y fondo (Z). */
export const BLOCK_W = 0.7;
export const BLOCK_D = 1.0;
/** Calle entre bloques, igual en los dos sentidos. */
export const GAP = 0.2;
export const CELL_X = BLOCK_W + GAP;
export const CELL_Z = BLOCK_D + GAP;
export const GRID_WIDTH = COLUMNS * CELL_X;

export const MONTHS = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

export function dateOfDay(year, day) {
  return new Date(Date.UTC(year, 0, day));
}

export function monthOfDay(year, day) {
  return dateOfDay(year, day).getUTCMonth();
}

/** Lunes = 0 ... domingo = 6 */
function weekdayOf(year, day) {
  return (dateOfDay(year, day).getUTCDay() + 6) % 7;
}

/** Centro (x, z) de la celda de un día. */
export function cellOf(year, day) {
  const index = day - 1 + weekdayOf(year, 1);
  const row = Math.floor(index / COLUMNS);
  const col = index % COLUMNS;
  return {
    row,
    col,
    x: (col - (COLUMNS - 1) / 2) * CELL_X,
    z: -row * CELL_Z
  };
}

export function rowCount(year, total) {
  return cellOf(year, total).row + 1;
}

export const zOfRow = (row) => -row * CELL_Z;
export const rowOfZ = (z) => -z / CELL_Z;
