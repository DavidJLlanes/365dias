// Un despliegue (git checkout + git pull, con o sin reinicio) no vacía la galería, no avisa de nuevo
// y no hace que una foto antigua cuente como recién publicada.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = await fs.mkdtemp(path.join(os.tmpdir(), '365-despliegue-'));
const repo = path.join(dir, 'repo');
const web = path.join(dir, 'web');
const stub = path.join(web, 'images/manifest.json');
const saved = path.join(web, 'data/manifest-2027.json');
const PORT = 8125;
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=p', '-c', 'user.email=p@localhost', ...args], { cwd, stdio: 'pipe' });
// El comando de siempre: cada paso debe salir bien o el despliegue se corta
const deploy = () => { git(web, 'checkout', '--', 'images/manifest.json'); git(web, 'pull', 'origin', 'main'); };
const commit = async (name) => {
  await fs.writeFile(path.join(repo, name), name);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', name);
};
const list = async () => (await fetch(`http://127.0.0.1:${PORT}/images/manifest.json`)).json();

let server;
async function start() {
  server = spawn(process.execPath, ['server.mjs'], { cwd: web, stdio: ['ignore', 'pipe', 'inherit'],
    env: { PATH: process.env.PATH, PORT, BACKUP_DIR: '' } });
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (c) => { if (String(c).includes('activo')) resolve(); });
    server.once('close', () => reject(new Error('El servidor no arranca')));
  });
}
async function stop() {
  const closed = new Promise((resolve) => server.once('close', resolve));
  server.kill();
  await closed;
}

try {
  await fs.mkdir(path.join(repo, 'images'), { recursive: true });
  for (const name of ['server.mjs', 'backup.mjs', 'redes.mjs', 'package.json', 'index.html', 'admin.html', 'admin-login.html',
    'offline.html', 'js', '.gitignore', 'images/manifest.json']) {
    await fs.cp(path.join(root, name), path.join(repo, name), { recursive: true });
  }
  git(repo, 'init', '-qb', 'main');
  await commit('uno.txt');
  git(dir, 'clone', '-q', repo, web);

  // Dos fotos de hace tiempo y la lista que el servidor anterior dejó escrita en el archivo versionado
  const month = path.join(web, 'data/fotos/2027/01-enero');
  await fs.mkdir(month, { recursive: true });
  const old = [Date.now() - 2 * 86400000, Date.now() - 86400000].map(Math.round);
  for (const d of [1, 2]) {
    const file = path.join(month, `0${d}-01-2027-galeria.webp`);
    await fs.writeFile(file, 'foto');
    await fs.utimes(file, old[d - 1] / 1000, old[d - 1] / 1000);
  }
  await fs.writeFile(stub, '{"availableDays":[1,2]}');

  // Primer despliegue del arreglo: aún no existe data/manifest-2027.json
  await commit('dos.txt');
  deploy();
  await start();
  const first = await list();
  assert.deepEqual(first.availableDays, [1, 2]);
  for (const d of [1, 2]) assert.ok(Math.abs(first.publishedByDay[d] - old[d - 1]) < 1000, 'conserva su fecha, no «ahora»');

  // Despliegue sin reinicio
  await commit('tres.txt');
  deploy();
  assert.deepEqual(await list(), first);
  assert.equal(git(web, 'status', '--porcelain').toString(), '', 'el servidor no toca nada versionado');

  // Despliegue con reinicio, incluso con la lista guardada perdida
  for (const lost of [false, true]) {
    await stop();
    if (lost) await fs.rm(saved);
    deploy();
    await start();
    const again = await list();
    assert.deepEqual(again.availableDays, [1, 2]);
    assert.deepEqual(again.publishedByDay, first.publishedByDay);
  }

  // Una foto que llega con la web parada sí es nueva
  await stop();
  await fs.writeFile(path.join(month, '03-01-2027-galeria.webp'), 'foto');
  await fs.utimes(path.join(month, '03-01-2027-galeria.webp'), old[0] / 1000, old[0] / 1000);
  const before = Date.now();
  await start();
  const last = await list();
  assert.deepEqual(last.availableDays, [1, 2, 3]);
  assert.ok(last.publishedByDay[3] >= before);
  assert.equal(last.publishedByDay[1], first.publishedByDay[1]);
  console.log('Despliegue: todo correcto');
} finally {
  server?.kill();
  await fs.rm(dir, { recursive: true, force: true });
}
