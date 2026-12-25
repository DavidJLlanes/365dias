import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';

/*
 * Copia automática al subir una foto. Solo copia lo nuevo o cambiado:
 *   actual/      réplica de images/ y data/ tal como están ahora
 *   anteriores/  las fotos sustituidas, en una carpeta con la fecha y hora de cada copia
 * Eliminar una foto en el panel la quita también de las dos (removePhoto).
 */
const PARTS = ['images', 'data'];
const MIN_FREE_BYTES = 1024 ** 3; // la copia nunca debe dejar sin disco a la propia web
// La copia de venta pesa mucho y el panel la rehace a partir del original
const SKIP_RE = /(^|\/)(\.[^/]*|[^/]*\.tmp|[^/]*-venta\.jpg)$/;
// Solo guardan versión anterior los originales y las fotos de la galería. Lo demás se rehace solo, y los
// JSON mezclan datos de muchos días: guardarlos dejaría rastro de una foto eliminada
const HISTORY_RE = /^data\/(fotos\/.*-(original|galeria)\.\w+|originales\/.*)$|^images\/(\d{4}\/)?\d{4}\.\w+$/;

async function listFiles(root, rel, out = new Map()) {
  for (const entry of await fsp.readdir(path.join(root, rel), { withFileTypes: true })) {
    const child = `${rel}/${entry.name}`;
    if (SKIP_RE.test(child)) continue;
    if (entry.isDirectory()) {
      await listFiles(root, child, out);
    } else if (entry.isFile()) {
      const stat = await fsp.stat(path.join(root, child)).catch(ignoreMissing);
      if (stat) out.set(child, stat);
    }
  }
  return out;
}

function ignoreMissing(err) {
  if (err.code !== 'ENOENT') throw err;
  return null;
}

async function hashFile(file) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

async function freeBytes(dir) {
  const { bavail, bsize } = await fsp.statfs(dir);
  return bavail * bsize;
}

function stampNow(timeZone) {
  return new Date().toLocaleString('sv-SE', { timeZone }).replace(' ', '_').replaceAll(':', '-');
}

/** Pone la réplica al día. Devuelve cuántos archivos ha copiado. */
export async function syncBackup(root, backupDir, timeZone = 'Europe/Madrid', signal = null) {
  const current = path.join(backupDir, 'actual');
  // Lleva los originales con GPS: solo puede leerla el usuario del servidor
  await fsp.mkdir(backupDir, { recursive: true, mode: 0o700 });
  await fsp.mkdir(current, { recursive: true, mode: 0o700 });
  await fsp.chmod(backupDir, 0o700); // mkdir no cambia los permisos de una carpeta que ya existía

  let history = null;
  const retire = async (rel) => {
    const from = path.join(current, rel);
    if (!HISTORY_RE.test(rel)) return fsp.unlink(from);
    if (!history) {
      const base = path.join(backupDir, 'anteriores', stampNow(timeZone));
      history = base;
      for (let n = 2; fs.existsSync(history); n++) history = `${base}-${n}`;
    }
    const to = path.join(history, rel);
    await fsp.mkdir(path.dirname(to), { recursive: true });
    await fsp.rename(from, to);
  };

  let copied = 0;
  for (const part of PARTS) {
    // Si falta la carpeta entera, algo va mal: no se toca lo que ya hay copiado
    if (!fs.existsSync(path.join(root, part))) continue;
    const source = await listFiles(root, part);
    await fsp.mkdir(path.join(current, part), { recursive: true });
    const saved = await listFiles(current, part);

    for (const [rel, stat] of source) {
      signal?.throwIfAborted();
      const from = path.join(root, rel);
      const to = path.join(current, rel);
      const old = saved.get(rel);
      if (old && old.size === stat.size && Math.abs(old.mtimeMs - stat.mtimeMs) < 2) continue;

      if (await freeBytes(backupDir) - stat.size < MIN_FREE_BYTES) {
        throw Object.assign(new Error('Queda menos de 1 GB libre en el disco del servidor.'), { code: 'ENOSPC' });
      }
      await fsp.mkdir(path.dirname(to), { recursive: true });
      const tmp = path.join(path.dirname(to), `.${path.basename(to)}.tmp`);
      try {
        // Si se borra a mitad, lo recogerá la copia que lanza ese borrado
        if (await fsp.copyFile(from, tmp).catch(ignoreMissing) === null) continue;
        const handle = await fsp.open(tmp, 'r+');
        try {
          await handle.utimes(stat.atime, stat.mtime);
          await handle.sync();
        } finally {
          await handle.close();
        }
        const same = old && old.size === (await fsp.stat(tmp)).size && await hashFile(tmp) === await hashFile(to);
        if (old && !same) await retire(rel);
        await fsp.rename(tmp, to);
        if (!same) copied++;
      } finally {
        await fsp.rm(tmp, { force: true });
      }
    }

    for (const rel of saved.keys()) {
      if (!source.has(rel)) await retire(rel);
    }
  }
  return copied;
}

/** Borra unos archivos de la réplica y de todas las versiones anteriores. */
export async function purgeBackup(backupDir, rels) {
  const history = path.join(backupDir, 'anteriores');
  const runs = await fsp.readdir(history).catch(ignoreMissing) || [];
  for (const base of [path.join(backupDir, 'actual'), ...runs.map(run => path.join(history, run))]) {
    for (const rel of rels) await fsp.rm(path.join(base, rel), { force: true });
  }
  // Las carpetas de fechas que se queden vacías sobran
  for (const run of runs) await removeEmptyDirs(path.join(history, run));
}

async function removeEmptyDirs(dir) {
  for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) await removeEmptyDirs(path.join(dir, entry.name));
  }
  if (!(await fsp.readdir(dir)).length) await fsp.rmdir(dir);
}

/** Lanza las copias de una en una, sin hacer esperar a la subida, y recuerda cómo fue la última. */
export function createAutoBackup({ root, dir, timeZone, delay = 3000 }) {
  const status = { enabled: Boolean(dir), running: false, lastAt: null, error: null };
  let timer = null;
  let queue = Promise.resolve();
  let abort = null;

  function exclusive(task) {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  }

  async function run() {
    status.running = true;
    abort = new AbortController();
    const { signal } = abort;
    try {
      const copied = await syncBackup(root, dir, timeZone, signal);
      status.lastAt = Date.now();
      status.error = null;
      if (copied) console.log(`Copia automática: ${copied} archivos nuevos o cambiados en ${dir}`);
    } catch (err) {
      if (signal.aborted) return; // la ha parado un borrado, que lanza otra al terminar
      status.error = err.code === 'ENOSPC' ? 'No queda espacio suficiente en el disco del servidor.'
        : ['EACCES', 'EPERM', 'EROFS'].includes(err.code) ? 'El servidor no tiene permiso para escribir en la carpeta de copias.'
          : 'No se pudo completar. El detalle está en el registro del servidor.';
      console.error('Copia automática fallida:', err);
    } finally {
      status.running = false;
      abort = null;
    }
  }

  // Espera unos segundos para juntar en una copia la foto, sus miniaturas y su texto
  function request() {
    if (!dir || timer) return;
    timer = setTimeout(() => {
      timer = null;
      exclusive(run);
    }, delay);
    timer.unref();
  }

  /**
   * Elimina unos archivos de las copias y ejecuta el borrado en la web sin ninguna copia en marcha,
   * que volvería a guardarlos. Si las copias no se pueden borrar, lanza el error y la web no se toca.
   */
  async function removePhoto(rels, removeFromWeb) {
    if (!dir) return removeFromWeb();
    abort?.abort();
    return exclusive(async () => {
      await purgeBackup(dir, rels);
      return removeFromWeb();
    });
  }

  return { request, removePhoto, status: () => ({ ...status, running: status.running || Boolean(timer) }) };
}
