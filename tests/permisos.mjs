// Una carpeta que no se puede leer no debe confundirse con una galería sin fotos.
// Necesita ejecutarse como root: arranca el servidor con un usuario sin privilegios.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncBackup } from '../backup.mjs';

if (process.getuid?.() !== 0) {
  console.log('Omitida: hay que ejecutarla como root.');
  process.exit(0);
}
const root = fileURLToPath(new URL('..', import.meta.url));
const NOBODY = 65534;
const dir = await fs.mkdtemp(path.join(os.tmpdir(), '365-permisos-'));
const web = path.join(dir, 'web');
const backup = path.join(dir, 'copias');
await fs.mkdir(web);
await fs.chmod(dir, 0o755);
for (const name of ['server.mjs', 'backup.mjs', 'redes.mjs', 'package.json', 'index.html', 'admin.html', 'admin-login.html', 'offline.html', 'js']) {
  await fs.cp(path.join(root, name), path.join(web, name), { recursive: true });
}
const month = path.join(web, 'data/fotos/2027/01-enero');
const photo = path.join(month, '01-01-2027-galeria.webp');
const manifest = path.join(web, 'data/manifest-2027.json');
await fs.mkdir(month, { recursive: true });
await fs.mkdir(path.join(web, 'images'));
await fs.mkdir(backup);
await fs.writeFile(photo, 'foto');
const chownAll = async (target) => {
  await fs.chown(target, NOBODY, NOBODY);
  for (const e of await fs.readdir(target, { withFileTypes: true })) {
    if (e.isDirectory()) await chownAll(path.join(target, e.name));
    else await fs.chown(path.join(target, e.name), NOBODY, NOBODY);
  }
};
for (const d of ['data', 'images']) await chownAll(path.join(web, d));
await fs.chown(backup, NOBODY, NOBODY);

/** Arranca la web sin privilegios. Devuelve true si llega a funcionar. */
async function start() {
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: web, uid: NOBODY, gid: NOBODY, stdio: ['ignore', 'pipe', 'ignore'],
    env: { PATH: process.env.PATH, PORT: 8124, ADMIN_PASSWORD: 'prueba', BACKUP_DIR: backup }
  });
  const closed = new Promise((resolve) => server.once('close', resolve));
  const ok = await new Promise((resolve) => {
    server.stdout.on('data', (chunk) => { if (String(chunk).includes('activo')) resolve(true); });
    server.once('close', () => resolve(false));
  });
  server.kill();
  await closed;
  return ok;
}

try {
  assert.equal(await start(), true);
  const before = await fs.readFile(manifest, 'utf8');
  assert.deepEqual(JSON.parse(before).availableDays, [1]);

  // Copia con la foto y, después, carpeta del mes cerrada para el usuario de la web
  await syncBackup(web, backup);
  const saved = path.join(backup, 'actual/data/fotos/2027/01-enero/01-01-2027-galeria.webp');
  assert.equal(await fs.readFile(saved, 'utf8'), 'foto');
  await chownAll(backup);
  await fs.chown(month, 0, 0);
  await fs.chmod(month, 0o700);

  assert.equal(await start(), false, 'no debe arrancar como si no hubiera fotos');
  assert.equal(await fs.readFile(manifest, 'utf8'), before, 'el manifest no se vacía');

  // La copia, con el mismo usuario, falla sin retirar ni borrar nada
  const copy = spawn(process.execPath, ['--input-type=module', '-e',
    `import { syncBackup } from ${JSON.stringify(path.join(web, 'backup.mjs'))}; await syncBackup(${JSON.stringify(web)}, ${JSON.stringify(backup)});`
  ], { uid: NOBODY, gid: NOBODY, stdio: 'ignore' });
  assert.notEqual(await new Promise((resolve) => copy.once('close', resolve)), 0);
  assert.equal(await fs.readFile(saved, 'utf8'), 'foto');
  await assert.rejects(fs.access(path.join(backup, 'anteriores')));

  // Un JSON ilegible tampoco cuenta como vacío
  await fs.chmod(month, 0o755);
  const schedule = path.join(web, 'data/schedule.json');
  await fs.writeFile(schedule, '{}', { mode: 0o600 });
  assert.equal(await start(), false);
  await fs.rm(schedule);
  assert.equal(await start(), true);
  console.log('Permisos: todo correcto');
} finally {
  await fs.rm(dir, { recursive: true, force: true });
}
