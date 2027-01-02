// Arranca una copia del servidor en una carpeta temporal y comprueba sus defensas.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), '365-seguridad-'));
const port = 8123;
const web = path.join(dir, 'web');
const backup = path.join(dir, 'copias');
await fs.mkdir(web);
for (const name of ['server.mjs', 'backup.mjs', 'redes.mjs', 'package.json', 'index.html', 'admin.html', 'admin-login.html', 'offline.html', 'js']) {
  await fs.cp(path.join(root, name), path.join(web, name), { recursive: true });
}
// Carpetas anteriores con permisos abiertos
for (const d of [path.join(web, 'data'), backup]) await fs.mkdir(d, { mode: 0o755 });

const server = spawn(process.execPath, ['server.mjs'], {
  cwd: web, env: { ...process.env, PORT: port, HOST: '127.0.0.1', ADMIN_PASSWORD: 'prueba', BACKUP_DIR: backup }, stdio: ['ignore', 'pipe', 'inherit']
});
const url = `http://127.0.0.1:${port}`;

const connect = () => new Promise((resolve, reject) => {
  const socket = net.connect(port, '127.0.0.1', () => resolve(socket));
  socket.on('error', reject);
});
const statusOf = (socket) => new Promise((resolve) => {
  let data = '';
  socket.on('data', (chunk) => { data += chunk; });
  socket.on('close', () => resolve(Number(data.split(' ')[1])));
});
async function rawGet(target) {
  const socket = await connect();
  const status = statusOf(socket);
  socket.write(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
  return status;
}
const login = (password, ip) => fetch(`${url}/admin/login`, {
  method: 'POST', redirect: 'manual', headers: { 'x-real-ip': ip }, body: new URLSearchParams({ password })
});

try {
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (chunk) => { if (String(chunk).includes('activo')) resolve(); });
    server.on('exit', () => reject(new Error('El servidor no arrancó')));
  });

  // 60 contraseñas a la vez: ni una más de las 10 permitidas
  const sockets = await Promise.all(Array.from({ length: 60 }, connect));
  const answers = sockets.map(statusOf);
  for (const s of sockets) {
    s.write('POST /admin/login HTTP/1.1\r\nHost: x\r\nX-Real-IP: 192.0.2.9\r\nConnection: close\r\nContent-Length: 12\r\n\r\n');
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
  for (const s of sockets) s.write('password=abc');
  const statuses = await Promise.all(answers);
  assert.equal(statuses.filter((s) => s === 401).length, 10);
  assert.equal(statuses.filter((s) => s === 429).length, 50);

  // Cambiar de dirección dentro de la misma red IPv6 no da intentos nuevos
  for (let i = 1; i <= 10; i++) assert.equal((await login('mal', `2001:db8::${i}`)).status, 401);
  assert.equal((await login('mal', '2001:db8:0:0:ffff::1')).status, 429);
  assert.equal((await login('mal', '2001:db8:0:1::1')).status, 401);

  // La contraseña buena entra y la sesión abre el panel
  const good = await login('prueba', '192.0.2.10');
  assert.equal(good.status, 303);
  const cookie = good.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(`${url}/api/admin/photos`, { headers: { cookie } })).status, 200);
  assert.equal((await fetch(`${url}/api/admin/photos`)).status, 401);

  // Antes del estreno la sala y el archivo llevan a la portada, salvo con la sesión del panel
  if (Date.now() < Date.UTC(2026, 11, 31, 23)) {
    const visit = (target, headers = {}) => fetch(url + target, { redirect: 'manual', headers });
    for (const target of ['/2027', '/2027/1', '/2027/1/', '/archivo', '/archivo/2027']) {
      const closed = await visit(target);
      assert.equal(closed.status, 302, target);
      assert.equal(closed.headers.get('location'), '/', target);
      assert.equal((await visit(target, { cookie })).status, 200, target);
    }
    assert.match(await (await visit('/')).text(), /"opening":"cerrada"/);
    assert.match(await (await visit('/', { cookie })).text(), /"opening":"previa"/);
    assert.equal((await visit('/2027', { cookie: 'admin_session=v1.9999999999.' + 'A'.repeat(43) })).status, 302);
  }

  // Direcciones mal formadas: error del visitante, no del servidor
  for (const target of ['//', 'http://[', '/js/%00']) assert.equal(await rawGet(target), 400, target);
  for (const target of ['/data/venta.json', '/server.mjs', '/js/..%2fserver.mjs']) assert.equal(await rawGet(target), 404, target);

  // Visitas: tope por conexión y cuerpos raros sin error
  const hit = (body, ip) => fetch(`${url}/api/hit`, { method: 'POST', headers: { 'x-real-ip': ip }, body });
  assert.equal((await hit('null', '192.0.2.11')).status, 204);
  for (let i = 0; i < 130; i++) await hit('{"y":2027}', '192.0.2.12');
  const stats = await (await fetch(`${url}/api/admin/stats`, { headers: { cookie } })).json();
  assert.equal(stats.today, 120);

  // Carpetas privadas cerradas aunque ya existieran abiertas
  for (let i = 0; i < 50 && (await fs.stat(backup)).mode & 0o077; i++) await new Promise((resolve) => setTimeout(resolve, 200));
  for (const d of [path.join(web, 'data'), backup]) assert.equal((await fs.stat(d)).mode & 0o777, 0o700, d);
  console.log('Seguridad: todo correcto');
} finally {
  server.kill();
  await new Promise((resolve) => server.once('close', resolve));
  await fs.rm(dir, { recursive: true, force: true });
}
