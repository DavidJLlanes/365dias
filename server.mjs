import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { setPhotoDate } from './js/exif-date.js';
import { createAutoBackup } from './backup.mjs';
import { createRedes, RedesError } from './redes.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = __dirname;
const IMAGES_DIR = path.join(ROOT_DIR, 'images');
const DATA_DIR = path.join(ROOT_DIR, 'data');
// Las 4 versiones de cada foto: data/fotos/AAAA/MM-mes/DD-MM-AAAA-version.ext (nunca se sirven por su ruta)
const FOTOS = path.join(DATA_DIR, 'fotos');
const VIEWS = path.join(DATA_DIR, 'vistas');
const STATS_PATH = path.join(DATA_DIR, 'stats.json');
const SCHEDULE_PATH = path.join(DATA_DIR, 'schedule.json');
const PROYECTO_PATH = path.join(DATA_DIR, 'proyecto.json');
const RECORTES_PATH = path.join(DATA_DIR, 'recortes.json');
const VENTA_PATH = path.join(DATA_DIR, 'venta.json');
const PROYECTO_PHOTO = path.join(IMAGES_DIR, 'proyecto.webp');
const PROYECTO_DEFAULT_PHOTO = path.join(IMAGES_DIR, 'proyecto-retrato.webp');
const INDEX_PATH = path.join(ROOT_DIR, 'index.html');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number.parseInt(process.env.PORT || '8080', 10);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const IS_LOOPBACK_HOST = ['127.0.0.1', '::1', 'localhost'].includes(HOST);
// Sin contraseña, /admin solo se permite en local (HOST de loopback y fuera de producción).
const ADMIN_LOCKED = !ADMIN_PASSWORD && (IS_PRODUCTION || !IS_LOOPBACK_HOST);
const SITE_NAME = '365Fotos.es';
const SITE_URL = (process.env.SITE_URL || 'https://365fotos.es').replace(/\/+$/, '');
const TIME_ZONE = process.env.TZ_SITE || 'Europe/Madrid';
// Copia automática tras cada cambio en las fotos. En local (sin contraseña) solo si se indica BACKUP_DIR.
const BACKUP_DIR = process.env.BACKUP_DIR || (ADMIN_PASSWORD ? '/var/backups/365fotos' : '');
const autoBackup = createAutoBackup({ root: ROOT_DIR, dir: BACKUP_DIR, timeZone: TIME_ZONE });
// 2027 es el primer año: sus fotos viven en images/. Los siguientes, en images/AAAA/.
const BASE_YEAR = 2027;
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MAX_VARIANT_BYTES = 2 * 1024 * 1024;
const MAX_CAPTION_CHARS = 280;
const MAX_PROYECTO_CHARS = 4000;
const DEFAULT_PROYECTO_TEXT = [
  'Llevo más de quince años mirando el mundo a través de una cámara.',
  'Empecé por curiosidad y, con el tiempo, la fotografía me hizo más atento y más paciente, pendiente de la luz y de aquello que casi nadie se detiene a mirar.',
  '365Fotos nace de una idea sencilla: una fotografía cada día, durante un año entero. Cada imagen se cuelga en esta sala el día que le corresponde, hasta cerrar el círculo.',
  'No es un archivo ni un catálogo. Es un diario hecho de luz.'
].join('\n\n');
const SUPPORTED_EXTS = ['.webp', '.jpg', '.jpeg', '.png'];
const MONTHS_SHORT = [
  'ene', 'feb', 'mar', 'abr', 'may', 'jun',
  'jul', 'ago', 'sep', 'oct', 'nov', 'dic'
];
const MONTHS_LONG = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];
const DEFAULT_DESCRIPTION = 'Una fotografía cada día durante un año, colgada en una galería virtual.';
const OG_ALT = '365Fotos.es. Una foto cada día durante un año. Galería fotográfica personal de David.';
const IMAGE_TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.wasm': 'application/wasm'
};

/* --------------------------------------------------------------------------
   Años, días y rutas
   -------------------------------------------------------------------------- */

function daysInYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
}

function yearDirAbs(year) {
  return year === BASE_YEAR ? IMAGES_DIR : path.join(IMAGES_DIR, String(year));
}

function yearDirRel(year) {
  return year === BASE_YEAR ? 'images' : `images/${year}`;
}

function pad4(n) {
  return String(n).padStart(4, '0');
}

/** Carpeta del mes: data/fotos/2027/01-enero */
function monthDir(year, monthIndex) {
  return path.join(FOTOS, String(year), `${String(monthIndex + 1).padStart(2, '0')}-${MONTHS_LONG[monthIndex].toLowerCase()}`);
}

/** Archivo de una versión (original, venta, descarga o galeria): 03-01-2027-original.jpg */
function photoFile(year, day, version, ext = '.jpg') {
  const { isoDate, monthIndex } = formatDayInfo(year, day);
  return path.join(monthDir(year, monthIndex), `${isoDate.split('-').reverse().join('-')}-${version}${ext}`);
}

const VERSION_RE = /^(\d\d)-(\d\d)-(\d{4})-(original|venta|descarga|galeria)(\.(?:webp|jpe?g|png))$/;

// Medidas del cuadro que se descarga (downloadLayout en js/cards.js). Una copia guardada con otras es de un
// marco anterior: no se sirve, y el panel la vuelve a preparar
const DOWNLOAD_SIZE = { width: 960, height: 1280 };

async function isCurrentDownload(file) {
  const size = await jpegSize(file).catch(() => null);
  return size?.width === DOWNLOAD_SIZE.width && size.height === DOWNLOAD_SIZE.height;
}

/** Contenido de una carpeta. Solo está vacía si no existe: un fallo de permisos o de disco no es «no hay fotos». */
async function readDir(dir) {
  try {
    return await fsp.readdir(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

/** Versiones guardadas de un año: { original: { día: {...} }, venta, descarga, galeria }. */
async function listVersions(year) {
  const out = { original: {}, venta: {}, descarga: {}, galeria: {} };
  for (let month = 0; month < 12; month++) {
    const dir = monthDir(year, month);
    for (const entry of await readDir(dir)) {
      const m = entry.match(VERSION_RE);
      if (!m || Number(m[3]) !== year || Number(m[2]) !== month + 1) continue;
      const day = Math.round((Date.UTC(year, month, Number(m[1])) - Date.UTC(year, 0, 1)) / 86400000) + 1;
      const [, , , , version, ext] = m;
      if (!isValidDay(year, day) || path.basename(photoFile(year, day, version, ext)) !== entry) continue;
      // Prioriza .webp si coexistieran extensiones
      if (out[version][day] && ext !== '.webp') continue;
      const stat = await fsp.stat(path.join(dir, entry));
      if (version === 'descarga' && !await isCurrentDownload(path.join(dir, entry))) continue;
      out[version][day] = { ext, mtime: Math.round(stat.mtimeMs), size: stat.size };
    }
  }
  return out;
}

function formatDayInfo(year, dayIndex) {
  const date = new Date(Date.UTC(year, 0, dayIndex));
  const dayOfMonth = date.getUTCDate();
  const monthIndex = date.getUTCMonth();
  const monthShort = MONTHS_SHORT[monthIndex];
  const monthPadded = String(monthIndex + 1).padStart(2, '0');
  const dayPadded = String(dayOfMonth).padStart(2, '0');
  return {
    dayNumber: dayIndex,
    monthIndex,
    dayOfMonth,
    date,
    isoDate: `${year}-${monthPadded}-${dayPadded}`,
    dayLabel: `Día ${dayIndex}`,
    dateLabel: `${dayOfMonth} ${monthShort}`,
    fullLabel: `Día ${dayIndex} · ${dayOfMonth} ${monthShort}`
  };
}

function todayParts() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const get = (t) => Number.parseInt(parts.find((p) => p.type === t).value, 10);
  return { year: get('year'), month: get('month'), day: get('day') };
}

function todayIso() {
  const { year, month, day } = todayParts();
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getTodayDayIndex(year) {
  const t = todayParts();
  const diff = Math.round((Date.UTC(t.year, t.month - 1, t.day) - Date.UTC(year, 0, 1)) / 86400000) + 1;
  // Antes del año se muestra el día 1; después, el último día.
  return Math.max(1, Math.min(daysInYear(year), diff));
}

/* Años en disco: se cachean unos segundos para no leer la carpeta en cada foto servida. */
let yearsCache = { at: 0, years: [] };
const YEARS_CACHE_MS = 10000;

function invalidateYearsCache() {
  yearsCache.at = 0;
}

/** Años que existen en disco (images/AAAA/) además del primero. */
function yearsOnDisk() {
  if (Date.now() - yearsCache.at < YEARS_CACHE_MS) return yearsCache.years;
  const years = [];
  try {
    for (const entry of fs.readdirSync(IMAGES_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^\d{4}$/.test(entry.name)) continue;
      const y = Number.parseInt(entry.name, 10);
      if (y > BASE_YEAR && y < 2200) years.push(y);
    }
  } catch {
    // Sin carpeta de imágenes todavía
  }
  yearsCache = { at: Date.now(), years };
  return years;
}

/** Años que el panel puede gestionar: desde 2027 hasta el año en curso (o el último con fotos). */
function adminYears() {
  const last = Math.max(BASE_YEAR, todayParts().year, ...yearsOnDisk());
  const years = [];
  for (let y = BASE_YEAR; y <= last; y++) years.push(y);
  return years;
}

function isKnownYear(year) {
  return Number.isInteger(year) && adminYears().includes(year);
}

function isValidDay(year, day) {
  return Number.isInteger(day) && day >= 1 && day <= daysInYear(year);
}

/* --------------------------------------------------------------------------
   Manifests por año (fotos, miniaturas, imágenes para compartir y textos)
   -------------------------------------------------------------------------- */

const manifests = new Map();

/* La lista viva se guarda en data/, fuera de git: así ningún despliegue la pisa. El público la recibe
   de la memoria en /images/manifest.json; el images/manifest.json del repositorio es un hueco vacío que
   no se lee ni se escribe, y sigue versionado para que «git checkout -- images/manifest.json» no falle. */
function manifestFile(year) {
  return path.join(DATA_DIR, `manifest-${year}.json`);
}

/* Publicación programada: data/schedule.json guarda, por año y día, cuándo se publica cada foto (ms). */
let schedule = null;

async function loadSchedule() {
  if (!schedule) schedule = await readJsonFile(SCHEDULE_PATH, {});
  return schedule;
}

async function setPublishAt(year, day, publishAt) {
  // Se trabaja sobre una copia: si la escritura falla, lo que hay en memoria sigue igual que el disco
  const data = structuredClone(await loadSchedule());
  const key = String(year);
  // Quien llama ya ha validado que la hora es futura: aquí solo se guarda o se quita
  if (publishAt) {
    data[key] = data[key] || {};
    data[key][day] = publishAt;
  } else if (data[key]) {
    delete data[key][day];
    if (Object.keys(data[key]).length === 0) delete data[key];
  }
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await writeJsonAtomic(SCHEDULE_PATH, data);
  schedule = data;
}

async function getPublishAt(year, day) {
  const data = await loadSchedule();
  const t = Number(data[String(year)]?.[day]);
  return Number.isFinite(t) && t > 0 ? t : null;
}

/** Escribe JSON en un temporal y lo renombra: un corte a mitad no deja el archivo roto. */
async function writeJsonAtomic(filePath, data, pretty = true) {
  // Empieza por punto: nunca se sirve al público aunque esté en images/
  const tmp = tempPathFor(filePath);
  try {
    await fsp.writeFile(tmp, JSON.stringify(data, null, pretty ? 2 : 0) + '\n', filePath === pushFile ? { encoding: 'utf8', mode: 0o600 } : 'utf8');
    await fsp.rename(tmp, filePath);
  } catch (err) {
    await fsp.unlink(tmp).catch(() => {});
    throw err;
  }
}

function tempPathFor(finalPath) {
  return path.join(path.dirname(finalPath), `.${path.basename(finalPath)}.${crypto.randomBytes(6).toString('hex')}.tmp`);
}

/** Borra temporales que quedaran de un corte (luz, reinicio) a mitad de una escritura. */
async function cleanStaleTempFiles() {
  const dirs = [ROOT_DIR, DATA_DIR, IMAGES_DIR, VIEWS];
  for (const y of adminYears()) for (let m = 0; m < 12; m++) dirs.push(monthDir(y, m));
  for (const y of yearsOnDisk()) dirs.push(path.join(IMAGES_DIR, String(y)));
  for (const d of [...dirs]) dirs.push(path.join(d, 'thumbs'), path.join(d, 'og'));
  for (const dir of dirs) {
    let entries = [];
    try {
      entries = await fsp.readdir(dir);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (/^\..+\.[0-9a-f]{8,12}\.tmp$/.test(name) || /\.json\.\d+\.[0-9a-f]{8}\.tmp$/.test(name)) {
        await fsp.unlink(path.join(dir, name)).catch(() => {});
      }
    }
  }
}

/* Los cambios del panel se aplican de uno en uno para que dos peticiones a la vez no se pisen. */
let writeQueue = Promise.resolve();
function serialized(task) {
  const run = writeQueue.then(task, task);
  writeQueue = run.catch(() => {});
  return run;
}

async function readJsonFile(filePath, fallback) {
  try {
    return JSON.parse(await fsp.readFile(filePath, 'utf8'));
  } catch (err) {
    // Si existe y no se puede leer, seguir como si estuviera vacío acabaría por sobrescribirlo
    if (err.code && err.code !== 'ENOENT') throw err;
    return fallback;
  }
}

async function listDayFiles(dir, exts) {
  const out = {};
  for (const entry of await readDir(dir)) {
    const ext = path.extname(entry).toLowerCase();
    if (!exts.includes(ext)) continue;
    const base = path.basename(entry, ext);
    if (!/^\d{4}$/.test(base)) continue;
    const day = Number.parseInt(base, 10);
    // Prioriza .webp si coexistieran extensiones
    if (out[day] && ext !== '.webp') continue;
    const stat = await fsp.stat(path.join(dir, entry));
    out[day] = { entry, mtime: Math.round(stat.mtimeMs), size: stat.size };
  }
  return out;
}

/* Los escaneos de un mismo año van en fila: uno lento que leyó la carpeta antes de una subida
   no puede acabar después y pisar el manifest con la foto nueva ausente. */
const scanQueues = new Map();

function scanAndSyncManifest(year) {
  const prev = scanQueues.get(year) || Promise.resolve();
  const run = prev.then(() => scanAndSyncManifestNow(year), () => scanAndSyncManifestNow(year));
  const tail = run.catch(() => {});
  scanQueues.set(year, tail);
  tail.then(() => {
    if (scanQueues.get(year) === tail) scanQueues.delete(year);
  });
  return run;
}

async function scanAndSyncManifestNow(year) {
  const dir = yearDirAbs(year);
  const rel = yearDirRel(year);
  const total = daysInYear(year);
  await fsp.mkdir(dir, { recursive: true });
  if (year !== BASE_YEAR) invalidateYearsCache();

  const versions = await listVersions(year);
  const photos = versions.galeria;
  const thumbs = await listDayFiles(path.join(dir, 'thumbs'), ['.webp']);
  const ogs = await listDayFiles(path.join(dir, 'og'), ['.jpg']);
  const captions = await readJsonFile(path.join(dir, 'captions.json'), {});
  const views = new Set(await readDir(VIEWS));
  const crops = await readJsonFile(RECORTES_PATH, {});
  const picks = await readJsonFile(tourFile(year), {});
  const yearSchedule = (await loadSchedule())[String(year)] || {};
  const now = Date.now();

  const filesByDay = {};
  const timestampsByDay = {};
  const sizesByDay = {};
  const thumbsByDay = {};
  const ogByDay = {};
  const captionsByDay = {};
  const availableDays = [];
  // Fotos subidas que aún esperan su hora: el panel las ve, el público no
  const pending = new Map();

  for (let d = 1; d <= total; d++) {
    const p = photos[d];
    if (!p) continue;
    const publishAt = Number(yearSchedule[d]);
    if (Number.isFinite(publishAt) && publishAt > now) pending.set(d, publishAt);
    availableDays.push(d);
    filesByDay[d] = `${rel}/${pad4(d)}${p.ext}`; // dirección pública; el archivo está en data/fotos/
    timestampsByDay[d] = p.mtime;
    sizesByDay[d] = p.size;
    // Una variante más antigua que la foto ya no le corresponde
    if (thumbs[d] && thumbs[d].mtime >= p.mtime - 1000) {
      thumbsByDay[d] = `${rel}/thumbs/${thumbs[d].entry}?v=${thumbs[d].mtime}`;
    }
    if (ogs[d] && ogs[d].mtime >= p.mtime - 1000) {
      ogByDay[d] = `${rel}/og/${ogs[d].entry}?v=${ogs[d].mtime}`;
    }
    if (typeof captions[d] === 'string' && captions[d].trim()) {
      captionsByDay[d] = captions[d].trim();
    }
  }

  const customShadow = fs.existsSync(path.join(IMAGES_DIR, 'shadow.png'));
  const full = {
    year,
    totalDays: total,
    mode: availableDays.length > 0 ? 'custom' : 'placeholder',
    extension: 'webp',
    availableDays,
    // Sin recorte guardado, la copia es de antes y lleva la foto entera: no se publica
    fullDays: availableDays.filter(d => crops[year + '-' + d] && views.has(viewName(year, d))),
    tourDays: availableDays.filter(d => picks[d] === true),
    filesByDay,
    timestampsByDay,
    thumbsByDay,
    ogByDay,
    captionsByDay,
    customShadow,
    updatedAt: new Date().toISOString()
  };

  // Versión pública: sin las fotos programadas que aún no han llegado a su hora
  const manifest = { ...full };
  if (pending.size > 0) {
    const omit = (obj) => Object.fromEntries(Object.entries(obj).filter(([d]) => !pending.has(Number(d))));
    manifest.availableDays = availableDays.filter((d) => !pending.has(d));
    manifest.mode = manifest.availableDays.length > 0 ? 'custom' : 'placeholder';
    manifest.fullDays = full.fullDays.filter(d => !pending.has(d));
    manifest.tourDays = full.tourDays.filter(d => !pending.has(d));
    manifest.filesByDay = omit(filesByDay);
    manifest.timestampsByDay = omit(timestampsByDay);
    manifest.thumbsByDay = omit(thumbsByDay);
    manifest.ogByDay = omit(ogByDay);
    manifest.captionsByDay = omit(captionsByDay);
  }

  // Un día programado cuenta como nuevo desde que aparece en el manifest público.
  const before = manifests.get(year)?.manifest;
  // Sin lista guardada no se sabe qué es nuevo: cada foto conserva su hora programada o la de su archivo,
  // y no se envían avisos ni cuenta como recién publicada en redes.
  const previous = before || await readJsonFile(manifestFile(year), {});
  const published = manifest.availableDays.filter(d => !previous.filesByDay?.[d]);
  manifest.publishedByDay = {};
  for (const d of manifest.availableDays) {
    manifest.publishedByDay[d] = previous.publishedByDay?.[d] ||
      (published.includes(d) && previous.filesByDay ? now : Math.max(Number(yearSchedule[d]) || 0, timestampsByDay[d]));
  }
  if (manifest.availableDays.length === total) {
    manifest.reflection = (await readJsonFile(reflectionFile(year), {})).text || '';
  }
  await writeJsonAtomic(manifestFile(year), manifest);
  const entry = { manifest, full, sizesByDay, pending, versions };
  manifests.set(year, entry);
  if (published.length && previous.filesByDay) queuePush();
  return entry;
}

async function getManifest(year) {
  if (!manifests.has(year)) await scanAndSyncManifest(year);
  return manifests.get(year);
}

/** Años con fotos que se muestran al público (el primero siempre). */
async function publicYears() {
  const years = [];
  for (const y of adminYears()) {
    const { manifest } = await getManifest(y);
    if (y === BASE_YEAR || manifest.availableDays.length > 0) years.push(y);
  }
  return years;
}

async function defaultPublicYear() {
  const years = await publicYears();
  for (let i = years.length - 1; i >= 0; i--) {
    const { manifest } = await getManifest(years[i]);
    if (manifest.availableDays.length > 0) return years[i];
  }
  return BASE_YEAR;
}

/* --------------------------------------------------------------------------
   Utilidades HTTP
   -------------------------------------------------------------------------- */

function safeEqual(a, b) {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/* Freno a la fuerza bruta: tras demasiados fallos de contraseña desde una IP, espera. */
const AUTH_MAX_FAILS = 10;
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_FAILS_ALL = 200; // tope global por si la IP viene falseada en las cabeceras
const authFails = new Map();
// IPs que han entrado bien hace poco: el tope global (pensado para IPs falseadas) no las deja fuera
const TRUSTED_IP_MS = 30 * 24 * 60 * 60 * 1000;
const trustedIps = new Map();

/** Una conexión IPv6 dispone de millones de direcciones: se cuenta su red (/64), no cada una. */
function ipKey(ip) {
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1];
  if (!net.isIPv6(ip)) return ip;
  const [head, tail] = ip.split('%')[0].split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const end = tail ? tail.split(':') : [];
    while (groups.length + end.length < 8) groups.push('0');
    groups.push(...end);
  }
  return groups.slice(0, 4).map((g) => Number.parseInt(g, 16).toString(16)).join(':') + '::/64';
}

function clientIp(req) {
  return ipKey(realIp(req));
}

function realIp(req) {
  const remote = req.socket.remoteAddress || '';
  // Detrás de nginx (conexión local) la IP real llega en X-Real-IP o al final de X-Forwarded-For
  if (/^(?:127\.|::1$|::ffff:127\.)/.test(remote)) {
    const real = String(req.headers['x-real-ip'] || '').trim();
    if (real) return real;
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',').map((v) => v.trim()).filter(Boolean);
    if (fwd.length) return fwd[fwd.length - 1];
  }
  return remote;
}

function activeFails(key) {
  const entry = authFails.get(key);
  if (!entry) return 0;
  if (Date.now() - entry.first > AUTH_WINDOW_MS) {
    authFails.delete(key);
    return 0;
  }
  return entry.count;
}

function isTrustedIp(ip) {
  const at = trustedIps.get(ip);
  return Boolean(at && Date.now() - at < TRUSTED_IP_MS);
}

function authBlocked(ip) {
  if (activeFails(ip) >= AUTH_MAX_FAILS) return true;
  return activeFails('*') >= AUTH_MAX_FAILS_ALL && !isTrustedIp(ip);
}

function noteAuthFail(ip) {
  const now = Date.now();
  for (const key of [ip, '*']) {
    const entry = authFails.get(key);
    if (!entry || now - entry.first > AUTH_WINDOW_MS) authFails.set(key, { first: now, count: 1 });
    else entry.count++;
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of authFails) if (now - entry.first > AUTH_WINDOW_MS) authFails.delete(ip);
  for (const [ip, at] of trustedIps) if (now - at > TRUSTED_IP_MS) trustedIps.delete(ip);
}, AUTH_WINDOW_MS).unref();

/** Rechaza cambios del panel lanzados desde otra web (el navegador reenvía la contraseña guardada). */
function isCrossSiteWrite(req) {
  const method = req.method || 'GET';
  if (method === 'GET' || method === 'HEAD') return false;
  const site = req.headers['sec-fetch-site'];
  if (site) return site !== 'same-origin' && site !== 'none';
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const o = new URL(origin);
    return o.origin !== new URL(SITE_URL).origin && o.host !== req.headers.host;
  } catch {
    return true;
  }
}

/* --------------------------------------------------------------------------
   Content-Security-Policy: solo se ejecuta código servido por este dominio.
   Los pocos bloques en línea de las plantillas (importmap, aviso file://, estilo de
   offline.html) se permiten por su hash SHA-256, calculado aquí a partir de los propios
   archivos: si cambian con un git pull, el hash se recalcula sin reiniciar.
   -------------------------------------------------------------------------- */
const CSP_FILES = ['index.html', 'admin.html', 'admin-login.html', 'offline.html'].map((f) => path.join(ROOT_DIR, f));
const cspInline = { checkedAt: 0, mtimes: '', scripts: [], styles: [] };

function sha256Source(text) {
  return `'sha256-${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}'`;
}

/** Hashes de los <script> ejecutables y <style> en línea de las plantillas (sin el bloque SEO). */
function collectInlineHashes(html, scripts, styles) {
  const clean = html.replace(/<!--SEO:START-->[\s\S]*?<!--SEO:END-->/, '');
  for (const m of clean.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1];
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const type = (attrs.match(/\btype\s*=\s*["']?([^"'\s>]+)/i) || [])[1];
    // Los bloques de datos (JSON, JSON-LD) no se ejecutan y la CSP no los mira
    if (type && /json/i.test(type)) continue;
    scripts.add(sha256Source(m[2]));
  }
  for (const m of clean.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) styles.add(sha256Source(m[1]));
}

let cspRefresh = null;

/** Las visitas simultáneas esperan a la misma lectura: ninguna sale con la CSP a medias. */
function refreshCspInline() {
  if (cspRefresh) return cspRefresh;
  if (Date.now() - cspInline.checkedAt < 2000) return Promise.resolve();
  cspRefresh = readCspInline().finally(() => {
    cspInline.checkedAt = Date.now();
    cspRefresh = null;
  });
  return cspRefresh;
}

async function readCspInline() {
  const stats = await Promise.all(CSP_FILES.map((f) => fsp.stat(f).then((s) => s.mtimeMs).catch(() => 0)));
  const mtimes = stats.join('|');
  if (mtimes === cspInline.mtimes) return;
  const scripts = new Set();
  const styles = new Set();
  for (const f of CSP_FILES) {
    const html = await fsp.readFile(f, 'utf8').catch(() => '');
    collectInlineHashes(html, scripts, styles);
  }
  cspInline.mtimes = mtimes;
  cspInline.scripts = [...scripts];
  cspInline.styles = [...styles];
}

function buildCsp(isHttps, isAdminPage = false) {
  // wasm-unsafe-eval: el codificador WebP en WebAssembly del panel (no permite eval de JS).
  // Solo en /admin (tras contraseña) se añade unsafe-eval: heic2any genera funciones con
  // new Function() dentro de su worker y sin ello las fotos HEIC del iPhone no se leen.
  const evalSource = isAdminPage ? "'wasm-unsafe-eval' 'unsafe-eval'" : "'wasm-unsafe-eval'";
  const directives = [
    "default-src 'self'",
    `script-src 'self' ${evalSource} ${cspInline.scripts.join(' ')}`.trim(),
    `style-src 'self' ${cspInline.styles.join(' ')}`.trim(),
    // data:/blob: para miniaturas, vistas previas y texturas generadas en el navegador
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self' data: blob:",
    // heic2any convierte en un worker creado desde un blob:
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'"
  ];
  if (isHttps) directives.push('upgrade-insecure-requests');
  return directives.join('; ');
}

function setSecurityHeaders(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy', buildCsp(req.headers['x-forwarded-proto'] === 'https'));
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  }
}

/* Sesión del panel: tras entrar con la contraseña, el servidor deja una cookie firmada que dura
   un año. Así la app de la pantalla de inicio del iPhone (que no guarda la autenticación HTTP
   Basic entre aperturas) solo pide la contraseña la primera vez. La firma depende de
   ADMIN_PASSWORD: si cambias la contraseña, todas las sesiones abiertas caducan. */
const SESSION_COOKIE = 'admin_session';
const SESSION_MAX_AGE_S = 365 * 24 * 60 * 60;

function sessionKey() {
  return crypto.createHash('sha256').update(`365fotos-admin-session:${ADMIN_PASSWORD}`, 'utf8').digest();
}

function signSession(exp) {
  return crypto.createHmac('sha256', sessionKey()).update(`v1.${exp}`).digest('base64url');
}

function createSessionToken() {
  const exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_S;
  return `v1.${exp}.${signSession(exp)}`;
}

function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return '';
}

function hasValidSession(req) {
  const m = /^v1\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(readCookie(req, SESSION_COOKIE));
  if (!m) return false;
  const exp = Number(m[1]);
  if (exp * 1000 < Date.now()) return false;
  const expected = Buffer.from(signSession(exp));
  const given = Buffer.from(m[2]);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

function sessionCookie(req, value, maxAge) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted ? '; Secure' : '';
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}

/* Estreno: hasta las 00:00 del 1 de enero de 2027 (hora peninsular) solo se ve la portada.
   Con la sesión del panel abierta se puede seguir entrando en la sala para probarla. */
const OPENING = Date.UTC(2026, 11, 31, 23);

/** 'abierta' (ya se estrenó), 'previa' (aún no, pero es el autor) o 'cerrada'. */
function openingState(req) {
  if (Date.now() >= OPENING) return 'abierta';
  return ADMIN_PASSWORD && hasValidSession(req) ? 'previa' : 'cerrada';
}

function markTrusted(ip) {
  authFails.delete(ip);
  if (trustedIps.size < 50 || trustedIps.has(ip)) trustedIps.set(ip, Date.now());
}

async function serveLoginPage(req, res, { status = 200, error = false } = {}) {
  let html = await fsp.readFile(path.join(ROOT_DIR, 'admin-login.html'), 'utf8');
  if (error) html = html.replace('<p class="error" role="alert" hidden>', '<p class="error" role="alert">');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  sendText(res, status, req.method === 'HEAD' ? '' : html, 'text/html; charset=utf-8');
}

function sendTooManyAttempts(res) {
  res.writeHead(429, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': String(AUTH_WINDOW_MS / 1000) });
  res.end('Demasiados intentos. Prueba de nuevo en unos minutos.');
}

/** POST /admin/login: comprueba la contraseña del formulario y deja la cookie de sesión. */
async function handleAdminLogin(req, res) {
  if (ADMIN_LOCKED || !ADMIN_PASSWORD) {
    res.writeHead(303, { Location: '/admin' });
    res.end();
    return;
  }
  if (isCrossSiteWrite(req)) {
    sendText(res, 403, 'Petición rechazada: origen no permitido.');
    return;
  }
  const ip = clientIp(req);
  if (authBlocked(ip)) {
    sendTooManyAttempts(res);
    return;
  }
  const body = await readRequestBody(req, 8 * 1024);
  // Otra vez tras recibir el cuerpo: muchas peticiones a la vez pasaban todas la primera comprobación
  if (authBlocked(ip)) {
    sendTooManyAttempts(res);
    return;
  }
  const pass = new URLSearchParams(body.toString('utf8')).get('password') || '';
  if (!safeEqual(pass, ADMIN_PASSWORD)) {
    noteAuthFail(ip);
    await serveLoginPage(req, res, { status: 401, error: true });
    return;
  }
  markTrusted(ip);
  res.writeHead(303, {
    Location: '/admin',
    'Set-Cookie': sessionCookie(req, createSessionToken(), SESSION_MAX_AGE_S),
    'Cache-Control': 'no-store'
  });
  res.end();
}

/** POST /admin/logout: borra la cookie de este dispositivo. */
function handleAdminLogout(req, res) {
  if (isCrossSiteWrite(req)) {
    sendText(res, 403, 'Petición rechazada: origen no permitido.');
    return;
  }
  res.writeHead(303, { Location: '/admin', 'Set-Cookie': sessionCookie(req, '', 0), 'Cache-Control': 'no-store' });
  res.end();
}

async function checkAdminAuth(req, res, isPage = false) {
  if (ADMIN_LOCKED) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Panel desactivado: define ADMIN_PASSWORD para usar /admin fuera de local.');
    return false;
  }
  if (isCrossSiteWrite(req)) {
    sendText(res, 403, 'Petición rechazada: origen no permitido.');
    return false;
  }
  if (!ADMIN_PASSWORD) return true;
  if (hasValidSession(req)) return true;
  const ip = clientIp(req);
  if (authBlocked(ip)) {
    sendTooManyAttempts(res);
    return false;
  }
  // HTTP Basic se sigue aceptando (curl, scripts), pero ya no se pide: el navegador ve el formulario
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Basic ')) {
    const decoded = Buffer.from(auth.slice(6), 'base64').toString('utf8');
    const sepIndex = decoded.indexOf(':');
    const pass = sepIndex >= 0 ? decoded.slice(sepIndex + 1) : '';
    if (safeEqual(pass, ADMIN_PASSWORD)) {
      markTrusted(ip);
      return true;
    }
    noteAuthFail(ip);
  }
  if (isPage && (req.method === 'GET' || req.method === 'HEAD')) {
    await serveLoginPage(req, res);
    return false;
  }
  sendText(res, 401, 'Sesión caducada: vuelve a abrir el panel e introduce la contraseña.');
  return false;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function sendText(res, status, body, type = 'text/plain; charset=utf-8', cache = 'no-store') {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': cache,
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readRequestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    // Si el tamaño declarado ya pasa del límite, se rechaza sin recibir nada (el 413 llega al panel)
    const declared = Number.parseInt(req.headers['content-length'] || '', 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      reject(Object.assign(new Error('Archivo demasiado grande'), { statusCode: 413, closeConnection: true }));
      return;
    }
    const chunks = [];
    let total = 0;

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Archivo demasiado grande'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      resolve(Buffer.concat(chunks));
    });

    req.on('error', reject);
  });
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isValidWebpBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
}

function isValidJpegBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 4 &&
    buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

/* --------------------------------------------------------------------------
   API del panel
   -------------------------------------------------------------------------- */

function yearFromQuery(reqUrl) {
  const raw = reqUrl.searchParams.get('year');
  if (raw === null) return BASE_YEAR;
  return Number.parseInt(raw, 10);
}

async function handleApiPhotosList(res, year) {
  const { full: manifest, sizesByDay, pending, versions } = await scanAndSyncManifest(year);
  const total = manifest.totalDays;
  const crops = await readJsonFile(RECORTES_PATH, {});
  const occupied = new Set(manifest.availableDays);

  let nextEmptyDay = null;
  for (let d = 1; d <= total; d++) {
    if (!occupied.has(d)) {
      nextEmptyDay = d;
      break;
    }
  }

  const photos = [];
  for (let d = 1; d <= total; d++) {
    const { date, ...info } = formatDayInfo(year, d);
    const file = manifest.filesByDay[d] || null;
    const updatedAt = manifest.timestampsByDay[d] || null;
    photos.push({
      day: d,
      ...info,
      hasPhoto: Boolean(file),
      file,
      url: file ? adminImageUrl(`${file}?v=${updatedAt || 1}`, pending.has(d)) : null,
      thumbUrl: manifest.thumbsByDay[d] ? adminImageUrl(manifest.thumbsByDay[d], pending.has(d)) : null,
      crop: crops[year + '-' + d] || null,
      hasThumb: Boolean(manifest.thumbsByDay[d]),
      hasOg: Boolean(manifest.ogByDay[d]),
      original: versions.original[d] ? path.basename(photoFile(year, d, 'original')) : null,
      hasSale: Boolean(versions.venta[d]),
      hasDownload: Boolean(versions.descarga[d]),
      tour: manifest.tourDays.includes(d),
      caption: manifest.captionsByDay[d] || '',
      sizeBytes: sizesByDay[d] || 0,
      updatedAt,
      publishAt: pending.get(d) || null
    });
  }

  sendJson(res, 200, {
    year,
    years: adminYears(),
    totalDays: total,
    uploadedCount: manifest.availableDays.length,
    nextEmptyDay: nextEmptyDay || 1,
    todayDay: getTodayDayIndex(year),
    reflection: (await readJsonFile(reflectionFile(year), {})).text || '',
    scheduledCount: pending.size,
    timeZone: TIME_ZONE,
    photos
  });
}

async function removeIfExists(filePath) {
  try {
    await fsp.unlink(filePath);
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }
}

async function removeDayVariants(year, day) {
  const dir = yearDirAbs(year);
  await removeIfExists(path.join(dir, 'thumbs', `${pad4(day)}.webp`));
  await removeIfExists(path.join(dir, 'og', `${pad4(day)}.jpg`));
}

/** Las copias con marco salen de la foto y del recorte: si cambian, el panel las vuelve a preparar. */
async function removeFramed(year, day) {
  await removeIfExists(photoFile(year, day, 'venta'));
  await removeIfExists(photoFile(year, day, 'descarga'));
}

function tourFile(year) {
  return path.join(DATA_DIR, 'paseo-' + year + '.json');
}

async function writeTourPick(year, day, selected) {
  const file = tourFile(year);
  const picks = await readJsonFile(file, {});
  if (!selected && !picks[day]) return;
  if (selected) picks[day] = true;
  else delete picks[day];
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await writeJsonAtomic(file, picks);
}

async function writeCaption(year, day, text) {
  const file = path.join(yearDirAbs(year), 'captions.json');
  const captions = await readJsonFile(file, {});
  if (text) captions[day] = text;
  else delete captions[day];
  await writeJsonAtomic(file, captions);
}

function parsePublishAt(value) {
  const t = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(t) && t > 0 ? t : null;
}

const EXPIRED_SCHEDULE_ERROR = 'La hora programada ya ha pasado. Elige una futura o usa «Publicar ahora». No se ha cambiado nada.';

/**
 * Modo de publicación pedido por el panel. Sin valor → publicar ahora.
 * Con valor → programar: tiene que ser una fecha válida y futura, o se rechaza
 * (nunca se convierte en publicación inmediata).
 */
function readPublishMode(raw) {
  if (raw === undefined || raw === null || raw === '') return { publishAt: null };
  const t = parsePublishAt(raw);
  if (!t) return { error: 'Fecha de publicación no válida.', status: 400 };
  if (t <= Date.now()) return { error: EXPIRED_SCHEDULE_ERROR, status: 409 };
  return { publishAt: t };
}

/** Escribe un archivo en un temporal del mismo directorio, con fsync, y devuelve su ruta. */
async function writeTempFile(finalPath, data) {
  const tmp = tempPathFor(finalPath);
  const fh = await fsp.open(tmp, 'wx');
  try {
    await fh.writeFile(data);
    await fh.sync();
  } catch (err) {
    await fh.close().catch(() => {});
    await removeIfExists(tmp).catch(() => {});
    throw err;
  } finally {
    await fh.close().catch(() => {});
  }
  return tmp;
}

/** Escribe un archivo entero de una vez: o queda el nuevo o el anterior, nunca uno a medias. */
async function writeFileAtomic(finalPath, data) {
  const tmp = await writeTempFile(finalPath, data);
  try {
    await fsp.rename(tmp, finalPath);
  } catch (err) {
    await removeIfExists(tmp).catch(() => {});
    throw err;
  }
}

function viewName(year, day) {
  return year + '-' + pad4(day) + '.jpg';
}

// Un envío contiene JPG privado, JPG público (sin los metadatos de la cámara) y recorte WebP.
// Los bloques caben incluso tras un proxy con un límite de 1 MiB por solicitud.
const uploads = new Map();
const MiB = 1024 * 1024;

async function receivePhotoChunk(body, res, year, day, params) {
  const offset = Number(params.get('offset'));
  let id = params.get('id');
  let session = uploads.get(id);
  if (!id && offset === 0) {
    const original = Number(params.get('original'));
    const view = Number(params.get('view'));
    const crop = Number(params.get('crop'));
    if (![original, view, crop].every(n => Number.isSafeInteger(n) && n > 0) ||
        original > 128 * MiB || view > 24 * MiB || crop > MAX_UPLOAD_BYTES) {
      return sendJson(res, 413, { error: 'El original supera 128 MiB o una variante es demasiado grande.' });
    }
    if (!body.length || body.length > original + view + crop) {
      return sendJson(res, 400, { error: 'Tamaño de bloque no válido.' });
    }
    await fsp.mkdir(DATA_DIR, { recursive: true });
    if (uploads.size >= 8) return sendJson(res, 429, { error: 'Hay demasiadas subidas en curso.' });
    id = crypto.randomBytes(16).toString('hex');
    session = { year, day, original, view, total: original + view + crop,
      offset: 0, file: tempPathFor(path.join(DATA_DIR, 'upload')), publishAt: params.get('publishAt'),
      crop: readCrop(params.get('recorte')) };
    uploads.set(id, session);
  }
  if (!session || session.year !== year || session.day !== day || offset !== session.offset ||
      !body.length || offset + body.length > session.total) {
    return sendJson(res, 409, { error: 'Subida incompleta o caducada. Vuelve a enviar la foto.' });
  }
  clearTimeout(session.timer);
  session.timer = null;
  const discard = async () => {
    uploads.delete(id);
    await removeIfExists(session.file).catch(() => {});
  };
  try {
    await fsp.writeFile(session.file, body, { flag: offset ? 'a' : 'wx', mode: 0o600 });
    session.offset += body.length;
    if (session.offset < session.total) {
      session.timer = setTimeout(discard, 15 * 60 * 1000);
      session.timer.unref();
      res.partialUpload = true;
      return sendJson(res, 200, { id, offset: session.offset });
    }
    const bytes = await fsp.readFile(session.file);
    const split = session.original + session.view;
    const original = bytes.subarray(0, session.original);
    const view = bytes.subarray(session.original, split);
    if (bytes.length !== session.total || ![original, view].every(b =>
        isValidJpegBuffer(b) && b.includes(Buffer.from([0xff, 0xda])) && b.includes(Buffer.from([0xff, 0xd9])))) {
      return sendJson(res, 400, { error: 'JPG incompleto o no válido.' });
    }
    await handleApiPhotoUpload(bytes.subarray(split), res, year, day, session.publishAt, { original, view, crop: session.crop });
  } finally {
    if (!session.timer || session.offset >= session.total) await discard();
  }
}

/** Recorte de la galería en fracciones del original ya girado: con él se prepara el archivo que se vende. */
function readCrop(value) {
  let crop = value;
  if (typeof value === 'string') { try { crop = JSON.parse(value); } catch { return null; } }
  const { rotation, x, y, w, h } = crop || {};
  if (![0, 90, 180, 270].includes(rotation) || ![x, y, w, h].every(Number.isFinite)) return null;
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1.0001 || y + h > 1.0001) return null;
  return { rotation, x, y, w, h };
}

async function cropOf(year, day) {
  return (await readJsonFile(RECORTES_PATH, {}))[year + '-' + day] || null;
}

async function writeCrop(year, day, crop) {
  const crops = await readJsonFile(RECORTES_PATH, {});
  const key = year + '-' + day;
  if (!crop && !crops[key]) return;
  if (crop) crops[key] = crop;
  else delete crops[key];
  await writeJsonAtomic(RECORTES_PATH, crops);
}

async function handleApiPhotoUpload(body, res, year, day, rawPublishAt, copies = null) {
  if (!isValidWebpBuffer(body)) {
    sendJson(res, 400, { error: 'Formato inválido: la imagen debe enviarse en WebP.' });
    return;
  }

  // La fecha EXIF es la del día de la galería, aunque la foto se hiciera o se suba otro día
  const { isoDate } = formatDayInfo(year, day);
  try {
    body = setPhotoDate(body, isoDate);
    if (copies) {
      copies = { ...copies, original: setPhotoDate(copies.original, isoDate), view: setPhotoDate(copies.view, isoDate) };
    }
  } catch {
    return sendJson(res, 400, { error: 'La foto está dañada: no se pudo escribir la fecha. No se ha cambiado nada.' });
  }

  const filename = `${pad4(day)}.webp`;
  const finalPath = photoFile(year, day, 'galeria', '.webp');
  await fsp.mkdir(path.dirname(finalPath), { recursive: true });

  const originalPath = photoFile(year, day, 'original');
  const viewPath = path.join(VIEWS, viewName(year, day));
  if (!copies && fs.existsSync(originalPath)) {
    return sendJson(res, 409, { error: 'Actualiza el panel para conservar el original antes de sustituir la foto.' });
  }

  // Prepara todas las versiones antes de sustituir ninguna. Conserva los archivos
  // anteriores mediante enlaces locales hasta confirmar el último cambio de nombre.
  const files = [];
  if (copies) {
    await fsp.mkdir(VIEWS, { recursive: true });
    files.push([originalPath, copies.original], [viewPath, copies.view]);
  }
  files.push([finalPath, body]);
  const staged = [];
  const previousPublishAt = await getPublishAt(year, day);
  let scheduled = false;
  try {
    for (const [file, bytes] of files) {
      const entry = { file, tmp: await writeTempFile(file, bytes) };
      staged.push(entry);
      const backup = tempPathFor(file);
      try {
        await fsp.link(file, backup);
        entry.backup = backup;
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
    const mode = readPublishMode(rawPublishAt);
    if (mode.error) return sendJson(res, mode.status, { error: mode.error });
    await setPublishAt(year, day, mode.publishAt);
    scheduled = true;
    for (const entry of staged) {
      await fsp.rename(entry.tmp, entry.file);
      entry.installed = true;
    }
  } catch (err) {
    for (const entry of staged.reverse()) {
      if (!entry.installed) continue;
      if (entry.backup) await fsp.rename(entry.backup, entry.file);
      else await removeIfExists(entry.file);
    }
    if (scheduled) await setPublishAt(year, day, previousPublishAt);
    throw err;
  } finally {
    for (const entry of staged) {
      await removeIfExists(entry.tmp).catch(() => {});
      if (entry.backup) await removeIfExists(entry.backup).catch(() => {});
    }
  }

  await writeCrop(year, day, copies?.crop || null);

  // Solo con la nueva en su sitio se quitan otras extensiones y las variantes de la anterior
  for (const ext of SUPPORTED_EXTS) {
    if (ext !== '.webp') await removeIfExists(photoFile(year, day, 'galeria', ext)).catch(() => {});
  }
  await removeFramed(year, day);
  await removeDayVariants(year, day).catch(() => {});

  const { full: manifest, sizesByDay, pending } = await scanAndSyncManifest(year);
  const updatedAt = manifest.timestampsByDay[day] || Date.now();

  sendJson(res, 200, {
    ok: true,
    year,
    day,
    file: `${yearDirRel(year)}/${filename}`,
    url: adminImageUrl(`${yearDirRel(year)}/${filename}?v=${updatedAt}`, pending.has(day)),
    sizeBytes: sizesByDay[day] || body.length,
    updatedAt,
    publishAt: pending.get(day) || null,
    uploadedCount: manifest.availableDays.length
  });
}

/* Copias con marco (venta y descarga): las prepara el panel y llegan por bloques, sin EXIF.
   La de venta puede pesar decenas de MB: se escribe según llega, sin pasar entera por la memoria. */
const MAX_FRAMED_BYTES = { venta: 256 * MiB, descarga: 8 * MiB };
const framedUploads = new Map();

async function receiveFramedChunk(body, res, year, day, kind, params) {
  const offset = Number(params.get('offset'));
  let id = params.get('id');
  let session = framedUploads.get(id);
  const { full } = await getManifest(year);
  const current = Boolean(full.filesByDay[day]) && params.get('v') === String(full.timestampsByDay[day]);
  if (!id && offset === 0 && current) {
    const total = Number(params.get('total'));
    if (!Number.isSafeInteger(total) || total <= 0 || total > MAX_FRAMED_BYTES[kind]) {
      return sendJson(res, 413, { error: 'La copia con marco es demasiado grande.' });
    }
    if (framedUploads.size >= 8) return sendJson(res, 429, { error: 'Hay demasiadas subidas en curso.' });
    id = crypto.randomBytes(16).toString('hex');
    const target = photoFile(year, day, kind);
    session = { year, day, kind, total, offset: 0, target, file: tempPathFor(target) };
    framedUploads.set(id, session);
  }
  if (!session) return sendJson(res, 409, { error: 'La foto ha cambiado. Recarga el panel.' });
  clearTimeout(session.timer);
  const discard = async () => {
    clearTimeout(session.timer);
    framedUploads.delete(id);
    await removeIfExists(session.file).catch(() => {});
  };
  let waiting = false;
  try {
    if (!current || session.year !== year || session.day !== day || session.kind !== kind ||
        offset !== session.offset || !body.length || offset + body.length > session.total) {
      return sendJson(res, 409, { error: 'La foto ha cambiado o la subida se ha cortado. Recarga el panel.' });
    }
    if (offset === 0 && !isValidJpegBuffer(body)) return sendJson(res, 400, { error: 'La copia con marco debe ser JPG.' });
    await fsp.writeFile(session.file, body, { flag: offset ? 'a' : 'wx' });
    session.offset += body.length;
    if (session.offset < session.total) {
      session.timer = setTimeout(discard, 15 * 60 * 1000);
      session.timer.unref();
      waiting = true;
      res.partialUpload = true;
      return sendJson(res, 200, { id, offset: session.offset });
    }
    const { size } = await fsp.stat(session.file);
    if (size !== session.total || body.at(-2) !== 0xff || body.at(-1) !== 0xd9) {
      return sendJson(res, 400, { error: 'La copia con marco ha llegado incompleta.' });
    }
    await fsp.rename(session.file, session.target);
    await scanAndSyncManifest(year);
    sendJson(res, 200, { ok: true, year, day, kind });
  } finally {
    if (!waiting) await discard();
  }
}

async function handleApiVariantUpload(body, res, year, day, kind) {
  const { full } = await getManifest(year);
  if (!full.filesByDay[day]) {
    sendJson(res, 400, { error: 'Ese día no tiene foto.' });
    return;
  }
  const isWebp = kind === 'thumb';
  if (isWebp ? !isValidWebpBuffer(body) : !isValidJpegBuffer(body)) {
    sendJson(res, 400, { error: isWebp ? 'La miniatura debe ser WebP.' : 'La imagen para compartir debe ser JPEG.' });
    return;
  }
  try {
    body = setPhotoDate(body, formatDayInfo(year, day).isoDate);
  } catch {
    return sendJson(res, 400, { error: 'La imagen está dañada.' });
  }
  const sub = { thumb: 'thumbs', og: 'og' }[kind];
  const dir = path.join(yearDirAbs(year), sub);
  await fsp.mkdir(dir, { recursive: true });
  await writeFileAtomic(path.join(dir, `${pad4(day)}.${isWebp ? 'webp' : 'jpg'}`), body);
  await scanAndSyncManifest(year);
  sendJson(res, 200, { ok: true, year, day, kind });
}

async function handleApiCaption(body, res, year, day) {
  let text = '';
  try {
    text = String(JSON.parse(body.toString('utf8') || '{}').caption || '');
  } catch {
    sendJson(res, 400, { error: 'Texto no válido.' });
    return;
  }
  text = text.replace(/\s+/g, ' ').trim();
  if ([...text].length > MAX_CAPTION_CHARS) {
    sendJson(res, 400, { error: `Máximo ${MAX_CAPTION_CHARS} caracteres.` });
    return;
  }
  await writeCaption(year, day, text);
  await scanAndSyncManifest(year);
  sendJson(res, 200, { ok: true, year, day, caption: text });
}

async function handleApiSchedule(body, res, year, day) {
  const { full } = await getManifest(year);
  if (!full.filesByDay[day]) {
    sendJson(res, 400, { error: 'Ese día no tiene foto.' });
    return;
  }
  let raw = null;
  try {
    raw = JSON.parse(body.toString('utf8') || '{}').publishAt;
  } catch {
    sendJson(res, 400, { error: 'Fecha no válida.' });
    return;
  }
  // null → publicar ahora; un número → programar, solo si sigue siendo futuro
  const mode = readPublishMode(raw);
  if (mode.error) {
    sendJson(res, mode.status, { error: mode.error });
    return;
  }
  await setPublishAt(year, day, mode.publishAt);
  const { pending } = await scanAndSyncManifest(year);
  sendJson(res, 200, { ok: true, year, day, publishAt: pending.get(day) || null });
}

/** Todo lo que puede haber en disco de una foto, también con la organización anterior a data/fotos/. */
function allPhotoFiles(year, day) {
  const dir = yearDirAbs(year);
  const { dayOfMonth, monthIndex } = formatDayInfo(year, day);
  const oldOriginal = `${String(dayOfMonth).padStart(2, '0')}-${MONTHS_LONG[monthIndex].toLowerCase()}-${year}.jpg`;
  return [
    ...['original', 'venta', 'descarga'].map(version => photoFile(year, day, version)),
    ...SUPPORTED_EXTS.flatMap(ext => [photoFile(year, day, 'galeria', ext), path.join(dir, pad4(day) + ext)]),
    path.join(dir, 'thumbs', `${pad4(day)}.webp`),
    path.join(dir, 'og', `${pad4(day)}.jpg`),
    path.join(VIEWS, viewName(year, day)),
    path.join(DATA_DIR, 'originales', oldOriginal)
  ];
}

/** Elimina una foto para siempre: sus archivos, su texto, su programación, sus visitas y sus copias. */
async function handleApiPhotoDelete(res, year, day) {
  const files = allPhotoFiles(year, day);
  const rels = files.map(file => path.relative(ROOT_DIR, file).split(path.sep).join('/'));
  await autoBackup.removePhoto(rels, async () => {
    for (const file of files) await removeIfExists(file);
    await writeCrop(year, day, null);
    await writeCaption(year, day, '');
    await writeTourPick(year, day, false);
    await setPublishAt(year, day, null);
    delete stats.photos[`${year}/${day}`];
    statsDirty = true;
    await flushStats();
  });
  const { full: manifest } = await scanAndSyncManifest(year);
  sendJson(res, 200, {
    ok: true,
    year,
    day,
    uploadedCount: manifest.availableDays.length
  });
}

/* --------------------------------------------------------------------------
   El Proyecto: texto (data/proyecto.json) y retrato (images/proyecto.webp)
   -------------------------------------------------------------------------- */

async function readProyecto() {
  const saved = await readJsonFile(PROYECTO_PATH, {});
  const text = typeof saved.text === 'string' && saved.text.trim() ? saved.text.trim() : DEFAULT_PROYECTO_TEXT;
  let photo = null;
  try {
    const stat = await fsp.stat(PROYECTO_PHOTO);
    photo = `/images/proyecto.webp?v=${Math.round(stat.mtimeMs)}`;
  } catch {
    // Sin retrato subido desde el panel: el que va con la web
    try {
      const stat = await fsp.stat(PROYECTO_DEFAULT_PHOTO);
      photo = `/images/proyecto-retrato.webp?v=${Math.round(stat.mtimeMs)}`;
    } catch {
      // Sin retrato
    }
  }
  return { text, photo, isDefault: text === DEFAULT_PROYECTO_TEXT };
}

/* Venta: el pedido va por WhatsApp y el cobro por Bizum. El archivo a resolución original
   solo se prepara en /admin; aquí se publican el precio y las medidas, nunca el original. */

async function readVenta() {
  const saved = await readJsonFile(VENTA_PATH, {});
  return {
    whatsapp: /^\d{8,15}$/.test(saved.whatsapp) ? saved.whatsapp : '',
    price: Number(saved.price) > 0 ? Number(saved.price) : 30
  };
}

async function handleApiVenta(body, res) {
  let data;
  try { data = JSON.parse(body.toString('utf8')); } catch {}
  let whatsapp = String(data?.whatsapp ?? '').replace(/[\s().+-]/g, '').replace(/^00/, '');
  if (/^[67]\d{8}$/.test(whatsapp)) whatsapp = '34' + whatsapp;
  const price = Number(String(data?.price ?? '').trim().replace(',', '.'));
  if (whatsapp && !/^[1-9]\d{7,14}$/.test(whatsapp)) return sendJson(res, 400, { error: 'El número de WhatsApp no es válido.' });
  if (!(price > 0 && price < 10000)) return sendJson(res, 400, { error: 'El precio no es válido.' });
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await writeJsonAtomic(VENTA_PATH, { whatsapp, price: Math.round(price * 100) / 100 });
  sendJson(res, 200, await readVenta());
}

/** Copia para pantalla rehecha en el panel, ya con el recorte de la galería. */
async function handleApiView(body, res, year, day, params) {
  const { full } = await getManifest(year);
  if (!full.filesByDay[day] || params.get('v') !== String(full.timestampsByDay[day])) {
    return sendJson(res, 409, { error: 'La foto ha cambiado. Recarga el panel.' });
  }
  if (await cropOf(year, day)) return sendJson(res, 200, { ok: true });
  const crop = readCrop(params.get('recorte'));
  if (!crop || !isValidJpegBuffer(body)) return sendJson(res, 400, { error: 'Copia para pantalla no válida.' });
  await fsp.mkdir(VIEWS, { recursive: true });
  await writeFileAtomic(path.join(VIEWS, viewName(year, day)), setPhotoDate(body, formatDayInfo(year, day).isoDate));
  await writeCrop(year, day, crop);
  await scanAndSyncManifest(year);
  sendJson(res, 200, { ok: true });
}

/** Días publicados que conservan el original y el recorte de la galería. */
async function ventaDays(year) {
  const { manifest, versions } = await getManifest(year);
  return manifest.fullDays.filter(day => versions.original[day]);
}

/** Ancho y alto de un JPG, leídos de su cabecera. */
async function jpegSize(file) {
  const handle = await fsp.open(file);
  try {
    const head = Buffer.alloc(4);
    let position = 2;
    for (let i = 0; i < 200; i++) {
      const { bytesRead } = await handle.read(head, 0, 4, position);
      if (bytesRead < 4 || head[0] !== 0xff) break;
      if (head[1] === 0xff) { position++; continue; }
      const marker = head[1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        const size = Buffer.alloc(4);
        await handle.read(size, 0, 4, position + 5);
        return { width: size.readUInt16BE(2), height: size.readUInt16BE(0) };
      }
      position += 2 + head.readUInt16BE(2);
    }
  } finally {
    await handle.close();
  }
  throw new Error('JPG sin medidas: ' + path.basename(file));
}

async function handleVentaPublic(res, year, day, order) {
  const { whatsapp, price } = await readVenta();
  const days = whatsapp ? await ventaDays(year) : [];
  if (!day) return sendJson(res, 200, { price, days });
  if (!days.includes(day)) return notFound(res);
  if (order) {
    const { dayOfMonth, monthIndex } = formatDayInfo(year, day);
    const text = `Hola, David. Quiero comprar la foto del ${dayOfMonth} de ${MONTHS_LONG[monthIndex].toLowerCase()} de ${year} ` +
      `(día ${day}) en resolución original, ${price.toLocaleString('es-ES')} €.\n${SITE_URL}/${year}/${day}`;
    res.writeHead(302, { Location: `https://wa.me/${whatsapp}?text=${encodeURIComponent(text)}`, 'Cache-Control': 'no-store' });
    return res.end();
  }
  const size = await jpegSize(photoFile(year, day, 'original'));
  const { w, h } = await cropOf(year, day);
  const long = Math.max(size.width, size.height), short = Math.min(size.width, size.height);
  // El original se guarda sin girar: su sentido sale de la proporción del recorte (1000 × 1430)
  const wide = 1000 / 1430 * h / w > 1;
  sendJson(res, 200, { price, width: Math.round(w * (wide ? long : short)), height: Math.round(h * (wide ? short : long)) });
}

async function handleApiProyectoText(body, res) {
  let text = '';
  try {
    text = String(JSON.parse(body.toString('utf8') || '{}').text || '');
  } catch {
    sendJson(res, 400, { error: 'Texto no válido.' });
    return;
  }
  // Conserva los párrafos (líneas en blanco) y limpia el resto
  text = text.replace(/\r/g, '').split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n\n');
  if ([...text].length > MAX_PROYECTO_CHARS) {
    sendJson(res, 400, { error: `Máximo ${MAX_PROYECTO_CHARS} caracteres.` });
    return;
  }
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await writeJsonAtomic(PROYECTO_PATH, { text });
  sendJson(res, 200, await readProyecto());
}

async function handleApiProyectoPhoto(body, res) {
  if (!isValidWebpBuffer(body)) {
    sendJson(res, 400, { error: 'El retrato debe enviarse en WebP.' });
    return;
  }
  await fsp.mkdir(IMAGES_DIR, { recursive: true });
  await writeFileAtomic(PROYECTO_PHOTO, body);
  sendJson(res, 200, await readProyecto());
}

/** Copia de seguridad: images/ y data/ en un .tar.gz. Sin las copias de venta: pesan mucho y el panel las rehace. */
let backupRunning = false;

function handleApiBackup(res) {
  // Comprimir todas las fotos cuesta CPU: una copia a la vez
  if (backupRunning) {
    sendJson(res, 429, { error: 'Ya hay una copia de seguridad en curso.' });
    return;
  }
  backupRunning = true;
  const parts = ['images'];
  if (fs.existsSync(DATA_DIR)) parts.push('data');
  const stamp = todayIso();
  const tar = spawn('tar', ['-czf', '-', '--exclude=*.tmp', '--exclude=data/avisos.json', '--exclude=data/.secretos', '--exclude=*-venta.jpg', '-C', ROOT_DIR, ...parts], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  tar.stderr.on('data', (chunk) => {
    if (stderr.length < 2000) stderr += chunk;
  });
  res.writeHead(200, {
    'Content-Type': 'application/gzip',
    'Content-Disposition': `attachment; filename="365fotos-copia-${stamp}.tar.gz"`,
    'Cache-Control': 'no-store'
  });
  tar.stdout.pipe(res);
  // Si la descarga se corta, no deja tar trabajando
  res.on('close', () => {
    if (tar.exitCode === null) tar.kill();
  });
  // Si tar falla, la descarga se corta en vez de terminar con una copia incompleta que parece buena
  const fail = (why) => {
    console.error('Copia de seguridad fallida:', why);
    res.destroy();
  };
  tar.on('error', (err) => fail(err.message));
  tar.on('close', (code) => {
    backupRunning = false;
    if (code !== 0) fail(`tar salió con código ${code}. ${stderr.trim()}`);
  });
  tar.on('error', () => {
    backupRunning = false;
  });
}

/* --------------------------------------------------------------------------
   Estadísticas propias: sin cookies, sin IPs, solo recuentos por día y por foto
   -------------------------------------------------------------------------- */

let stats = { views: {}, photos: {} };
let statsDirty = false;

async function loadStats() {
  const loaded = await readJsonFile(STATS_PATH, null);
  if (loaded && typeof loaded === 'object') {
    stats = { views: loaded.views || {}, photos: loaded.photos || {} };
  }
}

async function flushStats() {
  if (!statsDirty) return;
  statsDirty = false;
  // Guarda unos 400 días de visitas diarias
  const keys = Object.keys(stats.views).sort();
  while (keys.length > 400) delete stats.views[keys.shift()];
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await writeJsonAtomic(STATS_PATH, stats, false);
}

setInterval(() => {
  flushStats().catch(() => {});
}, 15000).unref();

// Tope por conexión: nadie puede inflar las visitas en bucle
const MAX_HITS_PER_MINUTE = 120;
const hitLimits = new Map();
setInterval(() => hitLimits.clear(), 60000).unref();

async function handleApiHit(req, res) {
  const ip = clientIp(req);
  const hits = (hitLimits.get(ip) || 0) + 1;
  hitLimits.set(ip, hits);
  // Otras webs no pueden inflar las visitas
  if (hits > MAX_HITS_PER_MINUTE || isCrossSiteWrite(req)) {
    res.writeHead(204);
    res.end();
    return;
  }
  const body = await readRequestBody(req, 512);
  let payload = {};
  try {
    payload = JSON.parse(body.toString('utf8') || '{}') || {};
  } catch {
    // Ignora cuerpos no válidos
  }
  const ua = String(req.headers['user-agent'] || '');
  if (/bot|crawl|spider|preview|facebookexternalhit|whatsapp|slurp/i.test(ua)) {
    res.writeHead(204);
    res.end();
    return;
  }
  const year = Number.parseInt(payload.y, 10);
  const day = Number.parseInt(payload.d, 10);
  if (isKnownYear(year)) {
    if (isValidDay(year, day)) {
      const key = `${year}/${day}`;
      stats.photos[key] = (stats.photos[key] || 0) + 1;
    } else {
      const today = todayIso();
      stats.views[today] = (stats.views[today] || 0) + 1;
    }
    statsDirty = true;
  }
  res.writeHead(204);
  res.end();
}

async function handleApiStats(res) {
  const now = new Date(`${todayIso()}T12:00:00Z`);
  const sumDays = (n) => {
    let total = 0;
    for (let i = 0; i < n; i++) {
      const d = new Date(now.getTime() - i * 86400000).toISOString().slice(0, 10);
      total += stats.views[d] || 0;
    }
    return total;
  };
  const top = [];
  const sorted = Object.entries(stats.photos).sort((a, b) => b[1] - a[1]).slice(0, 5);
  for (const [key, count] of sorted) {
    const [y, d] = key.split('/').map((v) => Number.parseInt(v, 10));
    if (!isKnownYear(y) || !isValidDay(y, d)) continue;
    const { manifest } = await getManifest(y);
    const info = formatDayInfo(y, d);
    top.push({
      year: y,
      day: d,
      count,
      label: `${info.fullLabel} ${y}`,
      thumbUrl: manifest.thumbsByDay[d] ? `/${manifest.thumbsByDay[d]}` : null
    });
  }
  sendJson(res, 200, {
    today: sumDays(1),
    last7: sumDays(7),
    last30: sumDays(30),
    topPhotos: top
  });
}

/* --------------------------------------------------------------------------
   Páginas públicas: galería con vista previa al compartir, archivo, RSS, sitemap
   -------------------------------------------------------------------------- */

let indexTemplateCache = null;

async function getIndexTemplate() {
  const stat = await fsp.stat(INDEX_PATH);
  if (!indexTemplateCache || indexTemplateCache.mtime !== stat.mtimeMs) {
    indexTemplateCache = { mtime: stat.mtimeMs, html: await fsp.readFile(INDEX_PATH, 'utf8') };
  }
  return indexTemplateCache.html;
}

function absoluteUrl(relPath) {
  return `${SITE_URL}/${String(relPath).replace(/^\/+/, '')}`;
}

async function buildPageMeta(year, day, page = null, opening = 'abierta') {
  const { manifest } = await getManifest(year);
  const years = await publicYears();
  let title = `${SITE_NAME} — Una foto cada día`;
  let description = DEFAULT_DESCRIPTION;
  let image = absoluteUrl('og.jpg');
  let imageAlt = OG_ALT;
  let imageType = 'image/jpeg';
  let imageW = 1200;
  let imageH = 630;
  let urlPath = year === (await defaultPublicYear()) && !day ? '/' : `/${year}`;
  // Un día sin foto publicada sigue siendo navegable, pero no se ofrece a buscadores como fotografía
  const hasPhoto = Boolean(day && manifest.filesByDay[day]);
  const emptyDay = Boolean(day && !hasPhoto);

  if (day) {
    const info = formatDayInfo(year, day);
    urlPath = `/${year}/${day}`;
    title = `${info.dayLabel} · ${info.dateLabel} ${year} — ${SITE_NAME}`;
    description = emptyDay
      ? `${info.dayOfMonth} de ${MONTHS_LONG[info.monthIndex].toLowerCase()} de ${year}: la foto de este día aún no se ha publicado.`
      : manifest.captionsByDay[day] || `La foto del ${info.dayLabel.toLowerCase()} de ${year}: ${info.dayOfMonth} de ${MONTHS_LONG[info.monthIndex].toLowerCase()}.`;
    const imgRel = manifest.ogByDay[day]; // la foto de la galería no se enlaza: solo se ve dentro de la web
    if (imgRel) {
      image = absoluteUrl(imgRel);
      imageType = IMAGE_TYPES[path.extname(imgRel).toLowerCase()] || imageType;
      imageAlt = manifest.captionsByDay[day]
        ? `${info.dateLabel} ${year}. ${manifest.captionsByDay[day]}`
        : `Fotografía del ${info.dayOfMonth} de ${MONTHS_LONG[info.monthIndex].toLowerCase()} de ${year} en ${SITE_NAME}`;
    }
  } else if (page === 'proyecto') {
    urlPath = '/proyecto';
    title = `El Proyecto — ${SITE_NAME}`;
    description = 'Una fotografía cada día durante un año. El proyecto de David, fotógrafo en León.';
  } else if (year !== BASE_YEAR || years.length > 1) {
    title = `${year} — ${SITE_NAME}`;
  }

  const url = `${SITE_URL}${urlPath}`;
  const author = { '@type': 'Person', '@id': `${SITE_URL}/#david`, name: 'David', url: `${SITE_URL}/proyecto`,
    address: { '@type': 'PostalAddress', addressLocality: 'León', addressCountry: 'ES' } };
  const website = { '@type': 'WebSite', '@id': `${SITE_URL}/#web`, url: `${SITE_URL}/`, name: SITE_NAME,
    description: DEFAULT_DESCRIPTION, inLanguage: 'es-ES', author: { '@id': author['@id'] }, image: absoluteUrl('og.jpg') };
  let mainEntity;
  if (emptyDay) {
    mainEntity = { '@type': 'WebPage', '@id': `${url}#pagina`, url, name: title, description,
      inLanguage: 'es-ES', isPartOf: { '@id': website['@id'] } };
  } else if (day) {
    mainEntity = { '@type': 'Photograph', '@id': `${url}#foto`, url, name: title, description,
      image: { '@type': 'ImageObject', contentUrl: image, width: imageW, height: imageH, caption: imageAlt },
      dateCreated: formatDayInfo(year, day).isoDate, inLanguage: 'es-ES',
      author: { '@id': author['@id'] }, isPartOf: { '@id': `${SITE_URL}/${year}#galeria` } };
  } else if (page === 'proyecto') {
    mainEntity = { '@type': 'AboutPage', '@id': `${url}#pagina`, url, name: title, description,
      inLanguage: 'es-ES', about: { '@id': author['@id'] }, isPartOf: { '@id': website['@id'] } };
  } else {
    mainEntity = { '@type': 'ImageGallery', '@id': `${SITE_URL}/${year}#galeria`, url, name: title, description,
      inLanguage: 'es-ES', author: { '@id': author['@id'] }, isPartOf: { '@id': website['@id'] },
      primaryImageOfPage: { '@type': 'ImageObject', contentUrl: image, width: imageW, height: imageH, caption: imageAlt },
      numberOfItems: manifest.availableDays.length };
  }
  const jsonLd = { '@context': 'https://schema.org', '@graph': [website, author, mainEntity] };
  const boot = {
    year,
    day: day || null,
    years,
    totalDays: manifest.totalDays,
    page,
    opening
  };

  const tags = [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}" />`,
    `<meta name="robots" content="${emptyDay ? 'noindex, follow' : 'index, follow, max-image-preview:large'}" />`,
    `<link rel="canonical" href="${escapeHtml(url)}" />`,
    `<link rel="alternate" hreflang="es" href="${escapeHtml(url)}" />`,
    `<link rel="alternate" hreflang="x-default" href="${escapeHtml(url)}" />`,
    `<meta name="author" content="David" />`,
    `<link rel="alternate" type="application/rss+xml" title="${SITE_NAME}" href="/rss.xml" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
    `<meta property="og:type" content="${hasPhoto ? 'article' : 'website'}" />`,
    `<meta property="og:url" content="${escapeHtml(url)}" />`,
    `<meta property="og:image" content="${escapeHtml(image)}" />`,
    `<meta property="og:image:secure_url" content="${escapeHtml(image)}" />`,
    `<meta property="og:image:type" content="${imageType}" />`,
    `<meta property="og:image:width" content="${imageW}" />`,
    `<meta property="og:image:height" content="${imageH}" />`,
    `<meta property="og:image:alt" content="${escapeHtml(imageAlt)}" />`,
    `<meta property="og:locale" content="es_ES" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(image)}" />`,
    `<meta name="twitter:image:alt" content="${escapeHtml(imageAlt)}" />`,
    `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`,
    // Bloque de datos (no ejecutable): la CSP no admite scripts en línea generados por petición
    `<script type="application/json" id="boot-365">${JSON.stringify(boot).replace(/</g, '\\u003c')}</script>`
  ];
  return tags.join('\n  ');
}

async function servePage(req, res, method, year, day = null, page = null) {
  const template = await getIndexTemplate();
  const meta = await buildPageMeta(year, day, page, openingState(req));
  // Con función: un «$&» o «$'» en un pie de foto no se interpreta como patrón de reemplazo
  const html = template.replace(/<!--SEO:START-->[\s\S]*?<!--SEO:END-->/, () => meta);
  if (method === 'HEAD') {
    res.writeHead(200, { 'Content-Type': MIME_TYPES['.html'], 'Cache-Control': 'no-store' });
    res.end();
    return;
  }
  sendText(res, 200, html, MIME_TYPES['.html']);
}

async function serveArchive(res, year) {
  const { manifest } = await getManifest(year);
  const years = await publicYears();
  const byMonth = Array.from({ length: 12 }, () => []);
  for (const d of manifest.availableDays) {
    byMonth[formatDayInfo(year, d).monthIndex].push(d);
  }

  const yearNav = years.length > 1
    ? `<nav class="a-years" aria-label="Años">${years.map((y) => (
      `<a href="/archivo/${y}"${y === year ? ' aria-current="page"' : ''}>${y}</a>`
    )).join('')}</nav>`
    : '';

  const months = byMonth.map((days, m) => {
    if (days.length === 0) return '';
    const items = days.map((d) => {
      const info = formatDayInfo(year, d);
      const caption = manifest.captionsByDay[d] || '';
      const src = manifest.thumbsByDay[d] || `${manifest.filesByDay[d]}?v=${manifest.timestampsByDay[d]}`;
      const alt = caption ? `${info.fullLabel} ${year}. ${caption}` : `${info.fullLabel} ${year}`;
      return `<li><a href="/${year}/${d}" title="${escapeHtml(alt)}"><img src="/${escapeHtml(src)}" alt="${escapeHtml(alt)}" loading="lazy" width="200" height="286" /><span>${info.dayOfMonth}</span></a></li>`;
    }).join('');
    return `<section class="a-month"><h2>${MONTHS_LONG[m]}</h2><ul class="a-grid">${items}</ul></section>`;
  }).join('');

  const body = manifest.availableDays.length
    ? months
    : '<p class="a-empty">Todavía no hay fotos este año.</p>';

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <script src="/js/no-zoom.js?v=1"></script>
  <meta name="theme-color" content="#000000" />
  <title>Archivo ${year} — ${SITE_NAME}</title>
  <meta name="description" content="Todas las fotos de ${year} en ${SITE_NAME}, día a día." />
  <link rel="canonical" href="${SITE_URL}/archivo/${year}" />
  <link rel="alternate" type="application/rss+xml" title="${SITE_NAME}" href="/rss.xml" />
  <meta property="og:site_name" content="${SITE_NAME}" />
  <meta property="og:type" content="website" />
  <meta property="og:url" content="${SITE_URL}/archivo/${year}" />
  <meta property="og:title" content="Archivo ${year} — ${SITE_NAME}" />
  <meta property="og:description" content="Todas las fotos de ${year} en ${SITE_NAME}, día a día." />
  <meta property="og:locale" content="es_ES" />
  <meta property="og:image" content="${absoluteUrl('og.jpg')}" />
  <meta property="og:image:type" content="image/jpeg" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="${OG_ALT}" />
  <meta name="twitter:card" content="summary_large_image" />
  <link rel="icon" href="/favicon.ico" sizes="48x48" />
  <link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="stylesheet" href="/css/archivo.css?v=2" />
</head>
<body>
  <header class="a-top">
    <a class="a-brand" href="/">365Fotos<span>.es</span></a>
    ${yearNav}
  </header>
  <main>
    <h1 class="a-title">${year}</h1>
    <p class="a-count">${manifest.availableDays.length} / ${manifest.totalDays}</p>
    ${body}
  </main>
  <footer class="a-foot">
    <a href="/${year}">Galería</a>
    <a href="/rss.xml">RSS</a>
  </footer>
</body>
</html>
`;
  sendText(res, 200, html, MIME_TYPES['.html']);
}

async function serveRss(res) {
  const items = [];
  for (const y of (await publicYears()).reverse()) {
    const { manifest } = await getManifest(y);
    for (const d of [...manifest.availableDays].reverse()) {
      items.push({ y, d, manifest });
      if (items.length >= 30) break;
    }
    if (items.length >= 30) break;
  }

  const xmlItems = items.map(({ y, d, manifest }) => {
    const info = formatDayInfo(y, d);
    const link = `${SITE_URL}/${y}/${d}`;
    const caption = manifest.captionsByDay[d] || '';
    const img = absoluteUrl(manifest.thumbsByDay[d] || 'og.jpg');
    const pub = new Date(Date.UTC(y, 0, d, 12)).toUTCString();
    const html = `<p><a href="${link}"><img src="${img}" alt="${escapeHtml(info.fullLabel)}" /></a></p>${caption ? `<p>${escapeHtml(caption)}</p>` : ''}`;
    return `    <item>
      <title>${escapeHtml(`${info.dayLabel} · ${info.dateLabel} ${y}`)}</title>
      <link>${link}</link>
      <guid isPermaLink="true">${link}</guid>
      <pubDate>${pub}</pubDate>
      <description>${escapeHtml(html)}</description>
    </item>`;
  }).join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${SITE_NAME}</title>
    <link>${SITE_URL}/</link>
    <atom:link href="${SITE_URL}/rss.xml" rel="self" type="application/rss+xml" />
    <description>${escapeHtml(DEFAULT_DESCRIPTION)}</description>
    <language>es-es</language>
${xmlItems}
  </channel>
</rss>
`;
  sendText(res, 200, xml, 'application/rss+xml; charset=utf-8', 'public, max-age=600');
}

async function serveSitemap(res) {
  const urls = [`${SITE_URL}/`, `${SITE_URL}/proyecto`];
  for (const y of Date.now() < OPENING ? [] : await publicYears()) {
    const { manifest } = await getManifest(y);
    urls.push(`${SITE_URL}/${y}`, `${SITE_URL}/archivo/${y}`);
    for (const d of manifest.availableDays) urls.push(`${SITE_URL}/${y}/${d}`);
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u}</loc></url>`).join('\n')}
</urlset>
`;
  sendText(res, 200, xml, 'application/xml; charset=utf-8', 'public, max-age=3600');
}

function serveRobots(res) {
  sendText(res, 200, `User-agent: *\nDisallow: /admin\nDisallow: /api/\n\nSitemap: ${SITE_URL}/sitemap.xml\n`, 'text/plain; charset=utf-8', 'public, max-age=86400');
}

/* --------------------------------------------------------------------------
   Archivos estáticos
   -------------------------------------------------------------------------- */

// Solo estos archivos y carpetas son públicos; el resto (.env, .git, data/, server.mjs...) da 404.
const PUBLIC_FILES = new Set([
  'favicon.ico', 'og.jpg', 'apple-touch-icon.png', 'browserconfig.xml',
  'manifest.webmanifest', 'admin.webmanifest', 'sw.js', 'offline.html'
]);
const PUBLIC_DIRS = ['js', 'css', 'images', 'audio', 'fonts', 'icons'];

function isPublicPath(relPath) {
  const parts = relPath.split('/');
  if (parts.some((p) => p === '' || p.startsWith('.'))) return false;
  if (parts.length === 1) return PUBLIC_FILES.has(parts[0]);
  return PUBLIC_DIRS.includes(parts[0]);
}

// Librerías copiadas con la versión en la carpeta (js/vendor/three-0.171.0/...): no cambian nunca
const VERSIONED_VENDOR_RE = /[\\/]js[\\/]vendor[\\/][a-z0-9]+-\d+\.\d+\.\d+[\\/]/i;

const ADMIN_IMAGE_RE = /^images\/(?:\d{4}\/)?(?:thumbs\/|og\/)?\d{4}\.(?:webp|jpe?g|png)$/;

/** Ruta de una foto para el panel: las programadas van por la API (con contraseña). */
function adminImageUrl(rel, isPending) {
  return isPending ? `/api/admin/image?p=${encodeURIComponent(rel.split('?')[0])}&${rel.split('?')[1] || ''}` : `/${rel}`;
}

/** Fotos programadas (y sus miniaturas) no se sirven hasta su hora; los textos van solo en el manifest. */
async function isHiddenImage(relPath) {
  if (/^images\/(?:\d{4}\/)?captions\.json$/.test(relPath)) return true;
  const m = relPath.match(/^images\/(?:(\d{4})\/)?(?:thumbs\/|og\/)?(\d{4})\.[a-z]+$/i);
  if (!m) return false;
  const year = m[1] ? Number.parseInt(m[1], 10) : BASE_YEAR;
  if (!isKnownYear(year)) return false;
  const { pending } = await getManifest(year);
  return pending.has(Number.parseInt(m[2], 10));
}

const MANIFEST_RE = /^images\/(?:(\d{4})\/)?manifest\.json$/i;
const GALLERY_RE = /^images\/(?:(\d{4})\/)?(\d{4})(\.(?:webp|jpe?g|png))$/i;

/** Archivo en disco de una dirección pública. La foto de la galería conserva su dirección, pero vive en data/fotos/. */
function imagePath(relPath) {
  const m = relPath.match(GALLERY_RE);
  if (!m) return path.join(ROOT_DIR, relPath);
  const year = m[1] ? Number(m[1]) : BASE_YEAR, day = Number(m[2]);
  return isKnownYear(year) && isValidDay(year, day) ? photoFile(year, day, 'galeria', m[3].toLowerCase()) : null;
}

/** La foto de la galería solo se entrega como imagen dentro de la propia web. */
function isInPage(req) {
  const dest = req.headers['sec-fetch-dest'];
  if (dest) return dest === 'image' && req.headers['sec-fetch-site'] === 'same-origin';
  // Navegadores antiguos (Safari anterior a 16.4) no mandan esas cabeceras
  try { return new URL(req.headers.referer).host === req.headers.host; } catch { return false; }
}

/** Petición que no sale del código de la propia web (dirección abierta a mano, enlace desde fuera…). */
function isOutsideRequest(req) {
  const site = req.headers['sec-fetch-site'];
  if (site) return site !== 'same-origin' || req.headers['sec-fetch-dest'] !== 'empty';
  try { return new URL(req.headers.referer).host !== req.headers.host; } catch { return true; }
}

const PHOTO_RE = /^images\/(?:(\d{4})\/)?(?:thumbs\/)?(\d{4})\.(?:webp|jpe?g|png)$/i;

/** Una foto suelta abierta en una pestaña (o en un marco) lleva a su página: se descarga enmarcada desde allí.
    Las imágenes de og/ quedan fuera: son las de la vista previa al compartir el enlace. */
function photoPageFor(req, relPath) {
  const m = relPath.match(PHOTO_RE);
  const dest = req.headers['sec-fetch-dest'];
  if (!m || !['document', 'iframe', 'frame', 'embed', 'object'].includes(dest)) return null;
  const year = m[1] ? Number(m[1]) : BASE_YEAR, day = Number(m[2]);
  return isKnownYear(year) && isValidDay(year, day) ? `/${year}/${day}` : null;
}

async function serveStaticFile(res, absPath, method = 'GET', hasVersion = false, cacheOverride = null) {
  const normalizedRoot = path.resolve(ROOT_DIR);
  const normalizedTarget = path.resolve(absPath);
  if (!normalizedTarget.startsWith(normalizedRoot + path.sep) && normalizedTarget !== normalizedRoot) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Acceso denegado');
    return;
  }

  let fh = null;
  try {
    // Se abre primero y se mide el archivo abierto: si el panel lo sustituye o borra a la vez,
    // se sirve entero el que se abrió (antes, un borrado en ese instante tiraba el proceso)
    fh = await fsp.open(normalizedTarget, 'r');
    const stat = await fh.stat();
    if (!stat.isFile()) {
      await fh.close();
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('No encontrado');
      return;
    }

    const ext = path.extname(normalizedTarget).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const base = path.basename(normalizedTarget);
    const isNoStore = base === 'manifest.json' || base === 'captions.json' || ext === '.html'
      || ext === '.webmanifest' || base === 'sw.js';
    // Lo que lleva ?v= cambia de URL al cambiar, así que puede guardarse mucho tiempo
    const cache = cacheOverride || (isNoStore
      ? 'no-store'
      : (hasVersion || ext === '.woff2' || VERSIONED_VENDOR_RE.test(normalizedTarget)
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=3600'));

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stat.size,
      'Cache-Control': cache
    });

    if (method === 'HEAD') {
      await fh.close();
      res.end();
      return;
    }

    const stream = fh.createReadStream({ autoClose: true });
    fh = null;
    // pipeline cierra el archivo si el visitante corta la descarga y recoge los errores de lectura
    pipeline(stream, res).catch(() => {});
  } catch (err) {
    await fh?.close().catch(() => {});
    if (err?.code === 'ENOENT' || err?.code === 'EISDIR' || err?.code === 'ENOTDIR') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Archivo no encontrado');
      return;
    }
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Error interno del servidor');
  }
}

function notFound(res) {
  sendText(res, 404, 'No encontrado');
}

/* --------------------------------------------------------------------------
   Rutas
   -------------------------------------------------------------------------- */

function reflectionFile(year) {
  return path.join(DATA_DIR, 'reflexion-' + year + '.json');
}

function latestPublication() {
  let latest = null;
  for (const [year, { manifest }] of manifests) {
    for (const day of manifest.availableDays) {
      const time = manifest.publishedByDay[day];
      if (latest && (time < latest.time || (time === latest.time && year * 1000 + day < latest.year * 1000 + latest.day))) continue;
      latest = { year, day, time, label: formatDayInfo(year, day).fullLabel,
        url: '/' + year + '/' + day,
        // Miniatura: el widget del móvil la pide desde fuera de la web
        image: '/' + (manifest.thumbsByDay[day] || manifest.ogByDay[day] || 'og.jpg') };
    }
  }
  return latest;
}

// Web Push sin carga útil. El service worker consulta solo la última publicación pública.
const pushFile = path.join(DATA_DIR, 'avisos.json');
const pushLimits = new Map();
let pushState, pushTimer;
async function pushConfig() {
  if (pushState) return pushState;
  await fsp.mkdir(DATA_DIR, { recursive: true });
  try {
    pushState = JSON.parse(await fsp.readFile(pushFile, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const pub = pair.publicKey.export({ format: 'jwk' });
    const state = {
      key: Buffer.concat([Buffer.of(4), Buffer.from(pub.x, 'base64url'), Buffer.from(pub.y, 'base64url')]).toString('base64url'),
      privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }),
      endpoints: []
    };
    await writeJsonAtomic(pushFile, state);
    pushState = state;
  }
  return pushState;
}

function allowedPush(endpoint) {
  if (endpoint.length > 1024) return false;
  try {
    const u = new URL(endpoint);
    if (u.protocol !== 'https:' || u.port || u.username || u.password || u.hash || u.pathname.length < 12) return false;
    return ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com',
      'push.services.mozilla.com', 'push.apple.com', 'push.services.mozilla.org'].includes(u.hostname)
      || u.hostname.endsWith('.notify.windows.com') || u.hostname.endsWith('.push.apple.com');
  } catch { return false; }
}

async function changePush(req, res, method) {
  if (isCrossSiteWrite(req)) return sendJson(res, 403, { error: 'Origen no válido.' });
  const ip = clientIp(req);
  if ((pushLimits.get(ip) || 0) >= 20) return sendJson(res, 429, { error: 'Vuelve a intentarlo más tarde.' });
  pushLimits.set(ip, (pushLimits.get(ip) || 0) + 1);
  let endpoint;
  try { endpoint = JSON.parse((await readRequestBody(req, 4096)).toString()).endpoint; } catch {}
  if (typeof endpoint !== 'string' || !allowedPush(endpoint)) return sendJson(res, 400, { error: 'Servicio de avisos no compatible.' });
  await serialized(async () => {
    const state = await pushConfig();
    const next = new Set(state.endpoints);
    if (method === 'DELETE') next.delete(endpoint);
    else next.add(endpoint);
    if (next.size > 10000) return sendJson(res, 503, { error: 'Límite de avisos alcanzado.' });
    await writeJsonAtomic(pushFile, { ...state, endpoints: [...next] });
    state.endpoints = [...next];
    sendJson(res, 200, { ok: true });
  });
}
setInterval(() => pushLimits.clear(), 60 * 60 * 1000).unref();

function queuePush() {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => sendPush().catch(() => console.warn('No se pudieron enviar los avisos.')), 2000);
  pushTimer.unref();
}

async function sendPush() {
  if (!fs.existsSync(pushFile)) return;
  const state = await serialized(pushConfig);
  const auth = new Map(), expired = new Set();
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  async function notify(endpoint) {
    if (!allowedPush(endpoint)) return;
    const aud = new URL(endpoint).origin;
    if (!auth.has(aud)) {
      const claims = { aud, exp: Math.floor(Date.now() / 1000) + 3600, sub: SITE_URL + '/proyecto' };
      const token = encode({ typ: 'JWT', alg: 'ES256' }) + '.' + encode(claims);
      const signature = crypto.sign('sha256', Buffer.from(token), {
        key: state.privateKey, dsaEncoding: 'ieee-p1363'
      }).toString('base64url');
      auth.set(aud, 'vapid t=' + token + '.' + signature + ', k=' + state.key);
    }
    const response = await fetch(endpoint, { method: 'POST', redirect: 'error',
      headers: { Authorization: auth.get(aud), TTL: '86400', Urgency: 'normal' },
      signal: AbortSignal.timeout(10000) });
    await response.body?.cancel();
    if ([404, 410].includes(response.status)) expired.add(endpoint);
  }
  const targets = state.endpoints;
  for (let i = 0; i < targets.length; i += 8) await Promise.allSettled(targets.slice(i, i + 8).map(notify));
  if (expired.size) await serialized(async () => {
    state.endpoints = state.endpoints.filter(url => !expired.has(url));
    await writeJsonAtomic(pushFile, state);
  });
}

/* --------------------------------------------------------------------------
   Redes (Instagram y Threads por Buffer): ver redes.mjs
   -------------------------------------------------------------------------- */

const redes = createRedes({
  dataDir: DATA_DIR,
  siteUrl: SITE_URL,
  writeJsonAtomic,
  readJsonFile,
  listYears: async () => adminYears(),
  listPublicDays: async (year) => (await getManifest(year)).manifest.availableDays,
  // Sale el cuadro 3:4 que ya prepara el panel para la descarga (versión «descarga»)
  getPhoto: async (year, day) => {
    if (!isKnownYear(year) || !isValidDay(year, day)) return null;
    const { manifest, full, pending, versions } = await getManifest(year);
    if (!full.filesByDay[day]) return { exists: false };
    const made = versions.descarga[day];
    const t = todayParts();
    return {
      exists: true,
      isPublic: !pending.has(day),
      // Una foto de hoy que se sustituye tras activar la automática también cuenta como nueva (el día y la red se envían una sola vez)
      moment: Math.max(manifest.publishedByDay?.[day] || 0, full.timestampsByDay[day] || 0),
      daysAgo: Math.round((Date.UTC(t.year, t.month - 1, t.day) - Date.UTC(year, 0, day)) / 86400000),
      caption: full.captionsByDay[day] || '',
      imagePath: photoFile(year, day, 'descarga'),
      imageFresh: Boolean(made) && made.mtime >= (full.timestampsByDay[day] || 0) - 1000
    };
  }
});

function readJsonBody(body) {
  try {
    const data = JSON.parse(body.toString('utf8') || '{}');
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

/** Rutas /api/admin/redes…: devuelve true si la ha atendido. */
async function handleRedesAdmin(req, res, pathname, method, reqUrl) {
  if (!pathname.startsWith('/api/admin/redes')) return false;
  const bad = () => sendJson(res, 400, { error: 'Datos no válidos.' });
  try {
    if (pathname === '/api/admin/redes' && method === 'GET') {
      sendJson(res, 200, await redes.getStatus());
    } else if (pathname === '/api/admin/redes/ajustes' && method === 'PUT') {
      const data = readJsonBody(await readRequestBody(req, 8 * 1024));
      if (!data) return bad(), true;
      await redes.updateSettings(data);
      sendJson(res, 200, await redes.getStatus());
    } else if (pathname === '/api/admin/redes/cuenta' && method === 'POST') {
      const data = readJsonBody(await readRequestBody(req, 2 * 1024));
      if (!data) return bad(), true;
      await redes.setAccount(String(data.apiKey || ''));
      sendJson(res, 200, await redes.getStatus());
    } else if (pathname === '/api/admin/redes/cuenta' && method === 'DELETE') {
      await redes.removeAccount();
      sendJson(res, 200, await redes.getStatus());
    } else if ((pathname === '/api/admin/redes/prueba' || pathname === '/api/admin/redes/publicar') && method === 'POST') {
      const data = readJsonBody(await readRequestBody(req, 1024));
      if (!data) return bad(), true;
      const year = Number.parseInt(data.year, 10), day = Number.parseInt(data.day, 10);
      if (!isKnownYear(year) || !isValidDay(year, day)) return sendJson(res, 400, { error: 'Día no válido.' }), true;
      const networks = Array.isArray(data.networks) ? data.networks.map(String) : [];
      if (pathname.endsWith('/prueba')) await redes.startTest(year, day, networks);
      else await redes.publishNow(year, day, networks, { confirmTest: data.confirmTest === true });
      sendJson(res, 202, await redes.getStatus());
    } else if (pathname === '/api/admin/redes/prueba' && method === 'DELETE') {
      await redes.forgetTest(String(reqUrl.searchParams.get('id') || ''));
      sendJson(res, 200, await redes.getStatus());
    } else if (pathname === '/api/admin/redes/reintentar' && method === 'POST') {
      const data = readJsonBody(await readRequestBody(req, 1024));
      if (!data) return bad(), true;
      await redes.retry(Number.parseInt(data.year, 10), Number.parseInt(data.day, 10), String(data.network || ''));
      sendJson(res, 200, await redes.getStatus());
    } else {
      sendJson(res, 405, { error: 'Método no permitido' });
    }
  } catch (err) {
    if (err?.statusCode) throw err;
    if (err instanceof RedesError) sendJson(res, 400, { error: err.message });
    else {
      console.error('[redes]', err?.message);
      sendJson(res, 500, { error: 'Error interno en redes.' });
    }
  }
  return true;
}

const server = http.createServer(async (req, res) => {
  try {
    await refreshCspInline();
  } catch {
    // Sin hashes nuevos se sigue con los últimos calculados
  }
  setSecurityHeaders(req, res);
  try {
    let reqUrl;
    let pathname;
    try {
      reqUrl = new URL(req.url || '/', 'http://localhost');
      pathname = decodeURIComponent(reqUrl.pathname);
      if (pathname.includes('\0')) throw new Error('Ruta no válida');
    } catch {
      sendText(res, 400, 'Ruta no válida');
      return;
    }
    const method = req.method || 'GET';

    // Rutas protegidas bajo /admin y /api/admin
    if (pathname === '/admin' || pathname === '/admin/' || pathname === '/admin.html' || pathname.startsWith('/api/admin')) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      if (!(await checkAdminAuth(req, res, !pathname.startsWith('/api/')))) return;
    }

    if (pathname === '/admin/login' && method === 'POST') {
      await handleAdminLogin(req, res);
      return;
    }
    if (pathname === '/admin/logout' && method === 'POST') {
      handleAdminLogout(req, res);
      return;
    }
    if (pathname.startsWith('/api/')) res.setHeader('X-Robots-Tag', 'noindex');

    if (pathname === '/admin/') {
      res.writeHead(302, { Location: '/admin' });
      res.end();
      return;
    }

    if (pathname === '/admin' && (method === 'GET' || method === 'HEAD')) {
      res.setHeader('Content-Security-Policy', buildCsp(req.headers['x-forwarded-proto'] === 'https', true));
      await serveStaticFile(res, path.join(ROOT_DIR, 'admin.html'), method);
      return;
    }

    if (pathname.startsWith('/api/admin/')) {
      if (pathname === '/api/admin/stats' && method === 'GET') {
        await handleApiStats(res);
        return;
      }
      if (pathname === '/api/admin/backup' && method === 'GET') {
        handleApiBackup(res);
        return;
      }
      if (pathname === '/api/admin/backup/estado' && method === 'GET') return sendJson(res, 200, autoBackup.status());
      if (pathname === '/api/admin/venta') {
        if (method === 'PUT') {
          const body = await readRequestBody(req, 1024);
          await serialized(() => handleApiVenta(body, res));
          return;
        }
        if (method === 'GET') return sendJson(res, 200, await readVenta());
      }
      if (pathname === '/api/admin/proyecto' && (method === 'PUT' || method === 'POST')) {
        const body = await readRequestBody(req, 32 * 1024);
        await serialized(() => handleApiProyectoText(body, res));
        return;
      }
      if (pathname === '/api/admin/proyecto/foto') {
        if (method === 'PUT' || method === 'POST') {
          const body = await readRequestBody(req, MAX_UPLOAD_BYTES);
          await serialized(() => handleApiProyectoPhoto(body, res));
          return;
        }
        if (method === 'DELETE') {
          await serialized(async () => {
            await removeIfExists(PROYECTO_PHOTO);
            sendJson(res, 200, await readProyecto());
          });
          return;
        }
      }

      // Fotos programadas: el público no las ve hasta su hora, el panel sí
      if (pathname === '/api/admin/image' && (method === 'GET' || method === 'HEAD')) {
        const rel = String(reqUrl.searchParams.get('p') || '');
        if (!ADMIN_IMAGE_RE.test(rel)) {
          notFound(res);
          return;
        }
        const file = imagePath(rel);
        if (!file) return notFound(res);
        await serveStaticFile(res, file, method, false, 'private, no-store');
        return;
      }

      const year = yearFromQuery(reqUrl);
      if (!isKnownYear(year)) {
        sendJson(res, 400, { error: 'Año no válido.' });
        return;
      }

      if (await handleRedesAdmin(req, res, pathname, method, reqUrl)) return;

      if (pathname === '/api/admin/reflexion' && method === 'PUT') {
        const raw = await readRequestBody(req, 8192);
        let text;
        try { text = JSON.parse(raw.toString()).text; } catch {}
        if (typeof text !== 'string' || text.length > 1200) return sendJson(res, 400, { error: 'Máximo 1200 caracteres.' });
        await serialized(async () => {
          await fsp.mkdir(DATA_DIR, { recursive: true });
          await writeJsonAtomic(reflectionFile(year), { text: text.trim() });
          await scanAndSyncManifest(year);
          sendJson(res, 200, { ok: true });
        });
        return;
      }

      if (pathname === '/api/admin/photos' && method === 'GET') {
        await handleApiPhotosList(res, year);
        return;
      }

      const photoMatch = pathname.match(/^\/api\/admin\/photos\/(\d+)(?:\/(thumb|og|caption|schedule|tour|original|venta|descarga|bundle|vista))?$/);
      if (photoMatch) {
        const day = Number.parseInt(photoMatch[1], 10);
        const sub = photoMatch[2] || null;
        if (!isValidDay(year, day)) {
          sendJson(res, 400, { error: `Día fuera de rango (1..${daysInYear(year)}).` });
          return;
        }
        // Los bloques intermedios de una subida (con id) aún no han cambiado ninguna foto
        if (method !== 'GET' && method !== 'HEAD') {
          res.on('finish', () => { if (res.statusCode === 200 && !res.partialUpload) autoBackup.request(); });
        }
        // El cuerpo se recibe antes de entrar en la cola: una subida lenta desde el móvil
        // no deja esperando al resto de cambios del panel
        if (sub === 'vista' && method === 'GET') {
          return await serveStaticFile(res, path.join(VIEWS, viewName(year, day)), method, false, 'private, no-store');
        }
        if (sub === 'vista' && method === 'PUT') {
          const body = await readRequestBody(req, 4 * MiB);
          await serialized(() => handleApiView(body, res, year, day, reqUrl.searchParams));
          return;
        }
        if (['original', 'venta', 'descarga'].includes(sub) && (method === 'GET' || method === 'HEAD')) {
          const file = photoFile(year, day, sub);
          if (fs.existsSync(file)) res.setHeader('Content-Disposition', 'attachment; filename="' + path.basename(file) + '"');
          await serveStaticFile(res, file, method, false, 'private, no-store');
          return;
        }
        if ((sub === 'venta' || sub === 'descarga') && method === 'POST') {
          const body = await readRequestBody(req, MiB);
          await serialized(() => receiveFramedChunk(body, res, year, day, sub, reqUrl.searchParams));
          return;
        }
        if (sub === 'bundle' && method === 'POST') {
          const body = await readRequestBody(req, MiB);
          await serialized(() => receivePhotoChunk(body, res, year, day, reqUrl.searchParams));
          return;
        }
        if (!sub && (method === 'POST' || method === 'PUT')) {
          const body = await readRequestBody(req, MAX_UPLOAD_BYTES);
          await serialized(() => handleApiPhotoUpload(body, res, year, day, reqUrl.searchParams.get('publishAt')));
          return;
        }
        if (sub === 'tour' && method === 'PUT') {
          const body = await readRequestBody(req, 256);
          let selected;
          try { selected = JSON.parse(body.toString('utf8'))?.selected; } catch {}
          if (typeof selected !== 'boolean') {
            sendJson(res, 400, { error: 'Selección no válida.' });
            return;
          }
          await serialized(async () => {
            const { full } = await getManifest(year);
            if (!full.filesByDay[day]) {
              sendJson(res, 404, { error: 'Este día no tiene fotografía.' });
              return;
            }
            await writeTourPick(year, day, selected);
            await scanAndSyncManifest(year);
            sendJson(res, 200, { ok: true, selected });
          });
          return;
        }
        if (sub === 'schedule' && (method === 'POST' || method === 'PUT')) {
          const body = await readRequestBody(req, 1024);
          await serialized(() => handleApiSchedule(body, res, year, day));
          return;
        }
        if (!sub && method === 'DELETE') {
          await serialized(() => handleApiPhotoDelete(res, year, day));
          return;
        }
        if ((sub === 'thumb' || sub === 'og') && (method === 'POST' || method === 'PUT')) {
          const body = await readRequestBody(req, MAX_VARIANT_BYTES);
          await serialized(() => handleApiVariantUpload(body, res, year, day, sub));
          return;
        }
        if (sub === 'caption' && (method === 'POST' || method === 'PUT')) {
          const body = await readRequestBody(req, 4096);
          await serialized(() => handleApiCaption(body, res, year, day));
          return;
        }
      }
      sendJson(res, 405, { error: 'Método no permitido' });
      return;
    }

    // Imagen para Buffer: enlace temporal (30 min) con un código largo que solo existe mientras se envía
    const redesImg = pathname.match(/^\/api\/redes\/img\/([A-Za-z0-9_-]{20,64})\.jpg$/);
    if (redesImg && (method === 'GET' || method === 'HEAD')) {
      const file = redes.resolveLink(redesImg[1]);
      if (!file) return notFound(res);
      await serveStaticFile(res, file, method, false, 'private, no-store');
      return;
    }

    if (pathname === '/api/ultima' && method === 'GET') return sendJson(res, 200, { photo: latestPublication() });
    if (pathname === '/api/avisos') {
      if (method === 'GET') {
        const { key } = await serialized(pushConfig);
        return sendJson(res, 200, { key });
      }
      if (method === 'POST' || method === 'DELETE') return await changePush(req, res, method);
    }
    const viewMatch = pathname.match(/^\/api\/vista\/(\d{4})\/(\d{1,3})\.jpg$/);
    if (viewMatch && (method === 'GET' || method === 'HEAD')) {
      const year = Number(viewMatch[1]), day = Number(viewMatch[2]);
      if (!isKnownYear(year) || !isValidDay(year, day)) return notFound(res);
      // La foto grande solo se entrega como imagen dentro de la propia web. Un navegador antiguo
      // que no mande estas cabeceras se queda con la versión del cuadro.
      if (req.headers['sec-fetch-dest'] !== 'image' || req.headers['sec-fetch-site'] !== 'same-origin') return notFound(res);
      await serialized(async () => {
        const { manifest } = await getManifest(year);
        if (!manifest.fullDays.includes(day)) return notFound(res);
        await serveStaticFile(res, path.join(VIEWS, viewName(year, day)), method, false, 'private, no-store');
      });
      return;
    }

    // Única versión que se descarga: la pide el botón de la web. Abrir la dirección lleva a la foto.
    const freeMatch = pathname.match(/^\/api\/descarga\/(\d{4})\/(\d{1,3})$/);
    if (freeMatch && (method === 'GET' || method === 'HEAD')) {
      const year = Number(freeMatch[1]), day = Number(freeMatch[2]);
      if (!isKnownYear(year) || !isValidDay(year, day)) return notFound(res);
      if (isOutsideRequest(req)) {
        res.writeHead(302, { Location: `/${year}/${day}`, 'Cache-Control': 'no-store' });
        return res.end();
      }
      await serialized(async () => {
        const { manifest, versions } = await getManifest(year);
        // 204: aún sin preparar (o sin publicar); la web enmarca la foto en el momento
        if (!manifest.filesByDay[day] || !versions.descarga[day]) {
          res.writeHead(204, { 'Cache-Control': 'no-store' });
          return res.end();
        }
        await serveStaticFile(res, photoFile(year, day, 'descarga'), method, false, 'private, no-store');
      });
      return;
    }

    const ventaMatch = pathname.match(/^\/api\/venta\/(\d{4})(?:\/(\d{1,3})(\/whatsapp)?)?$/);
    if (ventaMatch && (method === 'GET' || method === 'HEAD')) {
      const year = Number(ventaMatch[1]), day = ventaMatch[2] ? Number(ventaMatch[2]) : null;
      if (!isKnownYear(year) || (day !== null && !isValidDay(year, day))) return notFound(res);
      await serialized(() => handleVentaPublic(res, year, day, Boolean(ventaMatch[3])));
      return;
    }

    if (pathname === '/api/proyecto' && (method === 'GET' || method === 'HEAD')) {
      sendJson(res, 200, await readProyecto());
      return;
    }

    if (pathname === '/api/hit' && method === 'POST') {
      await handleApiHit(req, res);
      return;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      sendText(res, 405, 'Método no permitido');
      return;
    }

    if (pathname === '/' || pathname === '/index.html') {
      await servePage(req, res, method, await defaultPublicYear());
      return;
    }

    // Antes del estreno, los enlaces a la sala y al archivo llevan a la portada
    if (/^\/(?:\d{4}|archivo)(?:\/|$)/.test(pathname) && openingState(req) === 'cerrada') {
      res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }

    const pageMatch = pathname.match(/^\/(\d{4})(?:\/(\d{1,3}))?\/?$/);
    if (pageMatch) {
      const year = Number.parseInt(pageMatch[1], 10);
      const day = pageMatch[2] ? Number.parseInt(pageMatch[2], 10) : null;
      // Enlaces antiguos con un año anterior al primero (p. ej. /2026/13) van al primer año
      if (year >= 2000 && year < BASE_YEAR) {
        res.writeHead(301, { Location: day ? `/${BASE_YEAR}/${day}` : `/${BASE_YEAR}` });
        res.end();
        return;
      }
      if (!isKnownYear(year) || (day !== null && !isValidDay(year, day))) {
        notFound(res);
        return;
      }
      await servePage(req, res, method, year, day);
      return;
    }

    if (pathname === '/proyecto' || pathname === '/proyecto/') {
      await servePage(req, res, method, await defaultPublicYear(), null, 'proyecto');
      return;
    }

    const archiveMatch = pathname.match(/^\/archivo(?:\/(\d{4}))?\/?$/);
    if (archiveMatch) {
      const year = archiveMatch[1] ? Number.parseInt(archiveMatch[1], 10) : await defaultPublicYear();
      if (!isKnownYear(year)) {
        notFound(res);
        return;
      }
      await serveArchive(res, year);
      return;
    }

    if (pathname === '/rss.xml' || pathname === '/feed') {
      await serveRss(res);
      return;
    }
    if (pathname === '/sitemap.xml') {
      await serveSitemap(res);
      return;
    }
    if (pathname === '/robots.txt') {
      serveRobots(res);
      return;
    }

    // Nombres antiguos y los que algunos navegadores piden por su cuenta
    const legacy = {
      '/og.png': '/og.jpg',
      '/favicon.svg': '/icons/icon-512.png',
      '/apple-touch-icon-precomposed.png': '/apple-touch-icon.png',
      '/site.webmanifest': '/manifest.webmanifest'
    };
    if (legacy[pathname] && (method === 'GET' || method === 'HEAD')) {
      res.writeHead(301, { Location: legacy[pathname], 'Cache-Control': 'public, max-age=86400' });
      res.end();
      return;
    }

    const relPath = pathname.replace(/^\/+/, '');
    if (!isPublicPath(relPath) || (await isHiddenImage(relPath))) {
      notFound(res);
      return;
    }
    const listMatch = relPath.match(MANIFEST_RE);
    if (listMatch) {
      const year = listMatch[1] ? Number(listMatch[1]) : BASE_YEAR;
      if (!isKnownYear(year)) return notFound(res);
      sendJson(res, 200, (await getManifest(year)).manifest);
      return;
    }
    if (PHOTO_RE.test(relPath)) res.setHeader('Vary', 'Sec-Fetch-Dest');
    const photoPage = photoPageFor(req, relPath);
    if (photoPage) {
      res.writeHead(302, { Location: photoPage, 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    if (GALLERY_RE.test(relPath)) {
      const file = imagePath(relPath);
      if (!file || !isInPage(req)) return notFound(res);
      // «private»: solo la guarda el navegador, nunca un proxy intermedio que la serviría sin mirar quién la pide
      await serveStaticFile(res, file, method, false,
        reqUrl.searchParams.has('v') ? 'private, max-age=31536000, immutable' : 'private, no-store');
      return;
    }
    await serveStaticFile(res, path.join(ROOT_DIR, relPath), method, reqUrl.searchParams.has('v'));
  } catch (err) {
    const status = err?.statusCode || 500;
    // Los errores internos (rutas de disco, etc.) van al log, no al visitante
    if (!err?.statusCode) console.error(err);
    if (!res.headersSent) {
      if (err?.closeConnection) res.setHeader('Connection', 'close');
      sendJson(res, status, { error: err?.statusCode ? err.message : 'Error interno del servidor' });
    } else {
      res.end();
    }
  }
});

/** Mueve un archivo sin pisar nunca otro: si el destino ya existe y es distinto, deja los dos donde están. */
async function moveWithoutOverwrite(from, to) {
  await fsp.mkdir(path.dirname(to), { recursive: true });
  try {
    await fsp.link(from, to); // mismo archivo con dos nombres: no se copia ni se pierde nada
  } catch (err) {
    if (err.code !== 'EEXIST') {
      // Otro disco, o uno sin enlaces: copia aparte y se comprueba antes de darla por buena
      const { atime, mtime } = await fsp.stat(from);
      const tmp = tempPathFor(to);
      try {
        await fsp.copyFile(from, tmp);
        await fsp.utimes(tmp, atime, mtime);
        if (!fs.existsSync(to)) await fsp.rename(tmp, to);
      } finally { await removeIfExists(tmp); }
    }
    const [a, b] = await Promise.all([from, to].map(file => fsp.readFile(file)));
    if (!a.equals(b)) return false;
  }
  await fsp.unlink(from);
  return true;
}

/** Pasa a data/fotos/ las fotos guardadas con la organización anterior (images/ y data/originales/). */
async function organizePhotos() {
  const jobs = [];
  for (const year of [BASE_YEAR, ...yearsOnDisk()]) {
    for (const name of await fsp.readdir(yearDirAbs(year)).catch(() => [])) {
      const m = name.match(/^(\d{4})(\.(?:webp|jpe?g|png))$/i);
      if (m && isValidDay(year, Number(m[1]))) {
        jobs.push([path.join(yearDirAbs(year), name), photoFile(year, Number(m[1]), 'galeria', m[2].toLowerCase())]);
      }
    }
  }
  const before = path.join(DATA_DIR, 'originales');
  for (const name of await fsp.readdir(before).catch(() => [])) {
    const m = name.match(/^(\d\d)-([a-z]+)-(\d{4})\.jpg$/);
    const month = m ? MONTHS_LONG.findIndex(label => label.toLowerCase() === m[2]) : -1;
    if (month < 0) continue;
    const year = Number(m[3]);
    const day = Math.round((Date.UTC(year, month, Number(m[1])) - Date.UTC(year, 0, 1)) / 86400000) + 1;
    if (isValidDay(year, day)) jobs.push([path.join(before, name), photoFile(year, day, 'original')]);
  }
  let moved = 0;
  for (const [from, to] of jobs) {
    try {
      if (await moveWithoutOverwrite(from, to)) moved++;
      else console.warn(`Sin mover: ya hay otra versión de ${path.relative(ROOT_DIR, from)} en ${path.relative(ROOT_DIR, to)}.`);
    } catch (err) {
      console.error(`Sin mover: ${path.relative(ROOT_DIR, from)} (${err.message}).`);
    }
  }
  if (jobs.length) console.log(`Fotos organizadas por año y mes en data/fotos/: ${moved} de ${jobs.length}.`);
  await fsp.rmdir(before).catch(() => {}); // solo se borra si ha quedado vacía
}

// Originales con GPS, teléfono y claves de avisos: solo para el usuario del servidor
await fsp.mkdir(DATA_DIR, { recursive: true });
await fsp.chmod(DATA_DIR, 0o700).catch((err) => console.warn(`No se pudieron cerrar los permisos de data/: ${err.message}`));

await organizePhotos();

// Sincroniza los manifests al arrancar para reflejar cualquier foto ya existente
for (const year of adminYears()) {
  await scanAndSyncManifest(year);
}
await loadStats();
await cleanStaleTempFiles();

// Publicación programada: cuando llega la hora de una foto, se rehace el manifest público
setInterval(() => {
  const now = Date.now();
  for (const [year, { pending }] of manifests) {
    for (const t of pending.values()) {
      if (t <= now) {
        scanAndSyncManifest(year).catch(() => {});
        break;
      }
    }
  }
}, 15000).unref();

const shutdown = () => {
  flushStats().finally(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// Redes: la cola corre aparte; si falla, la web no se entera
redes.start();

server.listen(PORT, HOST, () => {
  console.log(`Servidor ${SITE_NAME} activo en http://${HOST}:${PORT}`);
  autoBackup.request(); // copia las fotos que ya había y lo que quedara a medias en un reinicio
  if (ADMIN_LOCKED) {
    console.warn('AVISO: /admin está desactivado porque falta ADMIN_PASSWORD fuera de local.');
  } else {
    console.log(`Panel de administración disponible en http://${HOST}:${PORT}/admin`);
  }
});
