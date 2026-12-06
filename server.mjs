import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = __dirname;
const IMAGES_DIR = path.join(ROOT_DIR, 'images');
const MANIFEST_PATH = path.join(IMAGES_DIR, 'manifest.json');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number.parseInt(process.env.PORT || '8080', 10);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const IS_LOOPBACK_HOST = ['127.0.0.1', '::1', 'localhost'].includes(HOST);
// Sin contraseña, /admin solo se permite en local (HOST de loopback y fuera de producción).
const ADMIN_LOCKED = !ADMIN_PASSWORD && (IS_PRODUCTION || !IS_LOOPBACK_HOST);
const SITE_NAME = '365Fotos.es';
const TOTAL_DAYS = 365;
const YEAR = 2026;
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const SUPPORTED_EXTS = ['.webp', '.jpg', '.jpeg', '.png'];
const MONTHS_SHORT = [
  'ene', 'feb', 'mar', 'abr', 'may', 'jun',
  'jul', 'ago', 'sep', 'oct', 'nov', 'dic'
];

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
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

function formatDayInfo(dayIndex) {
  const date = new Date(Date.UTC(YEAR, 0, dayIndex));
  const dayOfMonth = date.getUTCDate();
  const monthIndex = date.getUTCMonth();
  const monthShort = MONTHS_SHORT[monthIndex];
  const monthPadded = String(monthIndex + 1).padStart(2, '0');
  const dayPadded = String(dayOfMonth).padStart(2, '0');
  return {
    dayNumber: dayIndex,
    monthIndex,
    isoDate: `${YEAR}-${monthPadded}-${dayPadded}`,
    dayLabel: `Día ${dayIndex}`,
    dateLabel: `${dayOfMonth} ${monthShort}`,
    fullLabel: `Día ${dayIndex} · ${dayOfMonth} ${monthShort}`
  };
}

function getTodayDayIndex() {
  const now = new Date();
  const startOfYear = Date.UTC(YEAR, 0, 1);
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const diff = Math.floor((todayUtc - startOfYear) / 86400000) + 1;
  // Antes del año de la galería se muestra el día 1; después, el último día.
  return Math.max(1, Math.min(TOTAL_DAYS, diff));
}

function isValidWebpBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  return (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  );
}

async function ensureImagesDir() {
  await fsp.mkdir(IMAGES_DIR, { recursive: true });
}

async function scanAndSyncManifest() {
  await ensureImagesDir();
  const entries = await fsp.readdir(IMAGES_DIR);

  const filesByDay = {};
  const timestampsByDay = {};
  const sizesByDay = {};
  const availableDays = [];

  for (const entry of entries) {
    const ext = path.extname(entry).toLowerCase();
    if (!SUPPORTED_EXTS.includes(ext)) continue;
    const base = path.basename(entry, ext);
    if (!/^\d{4}$/.test(base)) continue;

    const day = Number.parseInt(base, 10);
    if (day < 1 || day > TOTAL_DAYS) continue;

    // Prioriza .webp si coexistieran extensiones
    if (filesByDay[day] && ext !== '.webp') continue;

    const fullPath = path.join(IMAGES_DIR, entry);
    const stat = await fsp.stat(fullPath);

    if (!filesByDay[day]) {
      availableDays.push(day);
    }
    filesByDay[day] = `images/${entry}`;
    timestampsByDay[day] = Math.round(stat.mtimeMs);
    sizesByDay[day] = stat.size;
  }

  availableDays.sort((a, b) => a - b);

  const customShadow = fs.existsSync(path.join(IMAGES_DIR, 'shadow.png'));
  const manifest = {
    mode: availableDays.length > 0 ? 'custom' : 'placeholder',
    extension: 'webp',
    availableDays,
    filesByDay,
    timestampsByDay,
    customShadow,
    updatedAt: new Date().toISOString()
  };

  await fsp.writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return { manifest, sizesByDay };
}

function safeEqual(a, b) {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function checkAdminAuth(req, res) {
  if (ADMIN_LOCKED) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Panel desactivado: define ADMIN_PASSWORD para usar /admin fuera de local.');
    return false;
  }
  if (!ADMIN_PASSWORD) return true;
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Basic ')) {
    const decoded = Buffer.from(auth.slice(6), 'base64').toString('utf8');
    const sepIndex = decoded.indexOf(':');
    const pass = sepIndex >= 0 ? decoded.slice(sepIndex + 1) : '';
    if (safeEqual(pass, ADMIN_PASSWORD)) return true;
  }
  res.writeHead(401, {
    'WWW-Authenticate': `Basic realm="${SITE_NAME} Admin"`,
    'Content-Type': 'text/plain; charset=utf-8'
  });
  res.end('Autenticación requerida para acceder a /admin.');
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

function readRequestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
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

async function handleApiPhotosList(res) {
  const { manifest, sizesByDay } = await scanAndSyncManifest();
  const occupied = new Set(manifest.availableDays);

  let nextEmptyDay = null;
  for (let d = 1; d <= TOTAL_DAYS; d++) {
    if (!occupied.has(d)) {
      nextEmptyDay = d;
      break;
    }
  }

  const photos = [];
  for (let d = 1; d <= TOTAL_DAYS; d++) {
    const info = formatDayInfo(d);
    const file = manifest.filesByDay[d] || null;
    const updatedAt = manifest.timestampsByDay[d] || null;
    photos.push({
      day: d,
      ...info,
      hasPhoto: Boolean(file),
      file,
      url: file ? `/${file}?v=${updatedAt || 1}` : null,
      sizeBytes: sizesByDay[d] || 0,
      updatedAt
    });
  }

  sendJson(res, 200, {
    year: YEAR,
    totalDays: TOTAL_DAYS,
    uploadedCount: manifest.availableDays.length,
    nextEmptyDay: nextEmptyDay || 1,
    todayDay: getTodayDayIndex(),
    photos
  });
}

async function removeDayImageFiles(day) {
  const padded = String(day).padStart(4, '0');
  for (const ext of SUPPORTED_EXTS) {
    const candidate = path.join(IMAGES_DIR, `${padded}${ext}`);
    if (fs.existsSync(candidate)) {
      await fsp.unlink(candidate);
    }
  }
}

async function handleApiPhotoUpload(req, res, day) {
  if (!Number.isInteger(day) || day < 1 || day > TOTAL_DAYS) {
    sendJson(res, 400, { error: 'Día fuera de rango (1..365).' });
    return;
  }

  const body = await readRequestBody(req, MAX_UPLOAD_BYTES);
  if (!isValidWebpBuffer(body)) {
    sendJson(res, 400, { error: 'Formato inválido: la imagen debe enviarse en WebP.' });
    return;
  }

  await ensureImagesDir();
  await removeDayImageFiles(day);

  const padded = String(day).padStart(4, '0');
  const filename = `${padded}.webp`;
  const targetPath = path.join(IMAGES_DIR, filename);
  await fsp.writeFile(targetPath, body);

  const { manifest, sizesByDay } = await scanAndSyncManifest();
  const updatedAt = manifest.timestampsByDay[day] || Date.now();

  sendJson(res, 200, {
    ok: true,
    day,
    file: `images/${filename}`,
    url: `/images/${filename}?v=${updatedAt}`,
    sizeBytes: sizesByDay[day] || body.length,
    updatedAt,
    uploadedCount: manifest.availableDays.length
  });
}

async function handleApiPhotoDelete(res, day) {
  if (!Number.isInteger(day) || day < 1 || day > TOTAL_DAYS) {
    sendJson(res, 400, { error: 'Día fuera de rango (1..365).' });
    return;
  }

  await removeDayImageFiles(day);
  const { manifest } = await scanAndSyncManifest();

  sendJson(res, 200, {
    ok: true,
    day,
    uploadedCount: manifest.availableDays.length
  });
}

// Solo estos archivos y carpetas son públicos; el resto (.env, .git, server.mjs...) da 404.
const PUBLIC_FILES = new Set(['index.html', 'favicon.ico', 'favicon.svg']);
const PUBLIC_DIRS = ['js', 'css', 'images', 'audio'];

function isPublicPath(relPath) {
  const parts = relPath.split('/');
  if (parts.some((p) => p === '' || p.startsWith('.'))) return false;
  if (parts.length === 1) return PUBLIC_FILES.has(parts[0]);
  return PUBLIC_DIRS.includes(parts[0]);
}

async function serveStaticFile(res, absPath, method = 'GET') {
  const normalizedRoot = path.resolve(ROOT_DIR);
  const normalizedTarget = path.resolve(absPath);
  if (!normalizedTarget.startsWith(normalizedRoot + path.sep) && normalizedTarget !== normalizedRoot) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Acceso denegado');
    return;
  }

  try {
    const stat = await fsp.stat(normalizedTarget);
    if (!stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('No encontrado');
      return;
    }

    const ext = path.extname(normalizedTarget).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const isNoStore =
      normalizedTarget === MANIFEST_PATH ||
      ext === '.html';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stat.size,
      'Cache-Control': isNoStore ? 'no-store' : 'public, max-age=3600'
    });

    if (method === 'HEAD') {
      res.end();
      return;
    }

    fs.createReadStream(normalizedTarget).pipe(res);
  } catch (err) {
    if (err?.code === 'ENOENT') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Archivo no encontrado');
      return;
    }
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Error interno del servidor');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    let pathname;
    try {
      pathname = decodeURIComponent(reqUrl.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Ruta no válida');
      return;
    }
    const method = req.method || 'GET';

    // Rutas protegidas bajo /admin y /api/admin
    if (pathname === '/admin' || pathname === '/admin/' || pathname === '/admin.html' || pathname.startsWith('/api/admin')) {
      if (!checkAdminAuth(req, res)) return;
    }

    if (pathname === '/admin/') {
      res.writeHead(302, { Location: '/admin' });
      res.end();
      return;
    }

    if (pathname === '/admin' && (method === 'GET' || method === 'HEAD')) {
      await serveStaticFile(res, path.join(ROOT_DIR, 'admin.html'), method);
      return;
    }

    if (pathname === '/api/admin/photos' && method === 'GET') {
      await handleApiPhotosList(res);
      return;
    }

    const photoMatch = pathname.match(/^\/api\/admin\/photos\/(\d+)$/);
    if (photoMatch) {
      const day = Number.parseInt(photoMatch[1], 10);
      if (method === 'POST' || method === 'PUT') {
        await handleApiPhotoUpload(req, res, day);
        return;
      }
      if (method === 'DELETE') {
        await handleApiPhotoDelete(res, day);
        return;
      }
      sendJson(res, 405, { error: 'Método no permitido' });
      return;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Método no permitido');
      return;
    }

    if (pathname === '/') {
      await serveStaticFile(res, path.join(ROOT_DIR, 'index.html'), method);
      return;
    }

    const relPath = pathname.replace(/^\/+/, '');
    if (!isPublicPath(relPath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('No encontrado');
      return;
    }
    await serveStaticFile(res, path.join(ROOT_DIR, relPath), method);
  } catch (err) {
    const status = err?.statusCode || 500;
    if (!res.headersSent) {
      sendJson(res, status, { error: err?.message || 'Error interno del servidor' });
    } else {
      res.end();
    }
  }
});

// Sincroniza manifest.json al arrancar para reflejar cualquier foto ya existente en /images
await scanAndSyncManifest();

server.listen(PORT, HOST, () => {
  console.log(`Servidor ${SITE_NAME} activo en http://${HOST}:${PORT}`);
  if (ADMIN_LOCKED) {
    console.warn('AVISO: /admin está desactivado porque falta ADMIN_PASSWORD fuera de local.');
  } else {
    console.log(`Panel de administración disponible en http://${HOST}:${PORT}/admin`);
  }
});
