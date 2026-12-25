// Pone en el EXIF de las fotos ya guardadas la fecha de su día en la galería.
// Uso: node scripts/fechas-exif.mjs [--ver]   (--ver solo muestra lo que cambiaría)
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setPhotoDate } from '../js/exif-date.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMAGES = path.join(ROOT, 'images');
const BASE_YEAR = 2027; // el mismo que en server.mjs
const DRY = process.argv.includes('--ver');
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre'];

const list = (dir) => fs.readdir(dir).catch((err) => {
  if (err.code === 'ENOENT') return [];
  throw err;
});
const iso = (year, month, day) => new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);

const jobs = [];
const years = (await list(IMAGES)).filter((n) => /^\d{4}$/.test(n)).map(Number).filter((y) => y > BASE_YEAR);
for (const year of [BASE_YEAR, ...years]) {
  const dir = year === BASE_YEAR ? IMAGES : path.join(IMAGES, String(year));
  for (const sub of ['', 'thumbs', 'og']) {
    for (const name of await list(path.join(dir, sub))) {
      const m = name.match(/^(\d{4})\.(webp|jpe?g)$/i);
      if (m && Number(m[1]) >= 1 && Number(m[1]) <= 366) {
        jobs.push([path.join(dir, sub, name), iso(year, 0, Number(m[1]))]);
      }
    }
  }
}
for (const name of await list(path.join(ROOT, 'data', 'originales'))) {
  const m = name.match(/^(\d\d)-([a-z]+)-(\d{4})\.jpg$/);
  if (m && MONTHS.includes(m[2])) {
    jobs.push([path.join(ROOT, 'data', 'originales', name), iso(Number(m[3]), MONTHS.indexOf(m[2]), Number(m[1]))]);
  }
}
for (const name of await list(path.join(ROOT, 'data', 'vistas'))) {
  const m = name.match(/^(\d{4})-(\d{4})\.jpg$/);
  if (m) jobs.push([path.join(ROOT, 'data', 'vistas', name), iso(Number(m[1]), 0, Number(m[2]))]);
}

let changed = 0;
for (const [file, date] of jobs) {
  const label = path.relative(ROOT, file);
  try {
    const before = await fs.readFile(file);
    const after = setPhotoDate(before, date);
    if (before.equals(after)) continue;
    changed += 1;
    console.log(`${label} → ${date}`);
    if (DRY) continue;
    // Se escribe aparte y se renombra: un corte no deja la foto a medias
    const { mode, uid, gid, atime, mtime } = await fs.stat(file);
    const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${Date.now().toString(16).padStart(12, '0')}.tmp`);
    await fs.writeFile(tmp, after, { mode });
    await fs.chown(tmp, uid, gid);
    await fs.utimes(tmp, atime, mtime);
    await fs.rename(tmp, file);
  } catch (err) {
    process.exitCode = 1;
    console.error(`${label}: ${err.message}`);
  }
}
console.log(`${changed} de ${jobs.length} archivos ${DRY ? 'cambiarían' : 'actualizados'}.`);
