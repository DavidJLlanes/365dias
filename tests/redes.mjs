// Publicación en Instagram y Threads por Buffer, contra un Buffer simulado.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'redes-'));
const KEY = 'clave-secreta-de-prueba-1234567890';
const calls = [];
let mode = 'ok'; // ok | rechazo | limite | corte
let sentDueAt = Date.now() - 20 * 60 * 1000;
let verdict = 'sent';

// Buffer simulado
const buffer = http.createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const json = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (req.headers.authorization !== `Bearer ${KEY}`) return json(401, { errors: [{ message: 'no', extensions: { code: 'UNAUTHORIZED' } }] });
  if (req.url === '/subir') {
    const { url, metadata } = JSON.parse(body);
    calls.push({ kind: 'subida', url, metadata });
    if (mode === 'limite') return json(429, {});
    const img = await fetch(url);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/jpeg');
    return json(200, { id: 'asset' + calls.length, status: 'ready' });
  }
  const q = JSON.parse(body).query;
  if (q.includes('organizations')) return json(200, { data: { account: { organizations: [{ id: 'org1', name: 'David' }] } } });
  if (q.includes('channels(')) return json(200, { data: { channels: [
    { id: 'chIG', name: '365fotos.es', service: 'instagram', isDisconnected: false },
    { id: 'chTH', name: '365fotos.es', service: 'threads', isDisconnected: false }] } });
  if (q.includes('createPost')) {
    calls.push({ kind: 'post', q });
    if (mode === 'corte') return req.socket.destroy();
    if (mode === 'rechazo') return json(200, { data: { createPost: { message: 'Instagram no admite esta imagen' } } });
    return json(200, { data: { createPost: { post: { id: 'post' + calls.length, status: 'scheduled', dueAt: new Date(sentDueAt).toISOString() } } } });
  }
  if (q.includes('posts(')) {
    const wanted = q.includes('[error]') ? 'error' : 'sent';
    const id = calls.filter((c) => c.kind === 'post').map((c, i) => 'post' + (calls.indexOf(c) + 1));
    const edges = wanted === verdict ? id.map((x) => ({ node: { id: x, status: wanted, error: wanted === 'error' ? { message: 'Instagram lo rechazó' } : null } })) : [];
    return json(200, { data: { posts: { edges } } });
  }
  return json(400, {});
}).listen(0, '127.0.0.1');
await new Promise((r) => buffer.once('listening', r));
const base = `http://127.0.0.1:${buffer.address().port}`;

process.env.BUFFER_API_URL = base;
process.env.BUFFER_UPLOADS_URL = `${base}/subir`;
process.env.BUFFER_SECRETS_FILE = path.join(tmp, 'privado', 'buffer.json');
delete process.env.BUFFER_API_KEY;
const { createRedes } = await import('../redes.mjs');

// La web simulada: solo sirve el enlace temporal
const image = path.join(tmp, 'foto.jpg');
await fsp.writeFile(image, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0xff, 0xd9]));
let redes;
const site = http.createServer(async (req, res) => {
  const file = redes.resolveLink(req.url.match(/^\/api\/redes\/img\/([A-Za-z0-9_-]+)\.jpg$/)?.[1]);
  if (!file) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'image/jpeg' });
  res.end(await fsp.readFile(file));
}).listen(0, '127.0.0.1');
await new Promise((r) => site.once('listening', r));

const photos = new Map();
const put = (day, extra = {}) => photos.set(day, { exists: true, isPublic: true, moment: Date.now(), daysAgo: 0,
  caption: '', imagePath: image, imageFresh: true, ...extra });
const make = () => createRedes({
  dataDir: path.join(tmp, 'data'), siteUrl: `http://127.0.0.1:${site.address().port}`,
  writeJsonAtomic: async (f, d) => fsp.writeFile(f, JSON.stringify(d)), 
  readJsonFile: async (f, d) => { try { return JSON.parse(await fsp.readFile(f, 'utf8')); } catch { return d; } },
  getPhoto: async (y, d) => photos.get(d) || { exists: false },
  listYears: async () => [2027], listPublicDays: async () => [...photos.keys()]
});
const posts = () => calls.filter((c) => c.kind === 'post');

try {
  redes = make();

  // Conectar: una clave mala no se guarda ni se repite en el mensaje
  await assert.rejects(redes.setAccount('otra-clave-que-no-vale-1234567890'), (e) => !e.message.includes('otra-clave'));
  assert.equal((await redes.getStatus()).connected, false);
  await redes.setAccount(KEY);
  let status = await redes.getStatus();
  assert.equal(status.connected, true);
  assert.deepEqual(status.channels, { ig: '365fotos.es', threads: '365fotos.es' });
  assert.ok(!JSON.stringify(status).includes(KEY), 'la clave no sale nunca al panel');
  assert.equal((await fsp.stat(process.env.BUFFER_SECRETS_FILE)).mode & 0o777, 0o600);
  assert.equal((await fsp.readFile(path.join(tmp, 'data', 'redes.json')).catch(() => '')).includes(KEY), false);

  // Si la clave no se puede guardar en disco, no queda como conectada
  {
    const saved = process.env.BUFFER_SECRETS_FILE;
    await fsp.writeFile(path.join(tmp, 'archivo'), 'x');
    process.env.BUFFER_SECRETS_FILE = path.join(tmp, 'archivo', 'no', 'buffer.json');
    const malo = make();
    await assert.rejects(malo.setAccount(KEY), /no puede guardarla/);
    assert.equal((await malo.getStatus()).connected, false);
    process.env.BUFFER_SECRETS_FILE = saved;
  }

  // Activar la automática y reiniciar no pierde la clave
  await redes.updateSettings({ auto: true, ig: true, threads: true, captionEnabled: true, captionTemplate: '{fecha}' });
  redes = make();
  assert.equal((await redes.getStatus()).connected, true, 'la clave sigue tras activar y reiniciar');
  await redes.updateSettings({ auto: false });
  redes = make();
  assert.equal((await redes.getStatus()).connected, true);

  // Desactivada por defecto: una foto pública de hoy no sale sola
  put(10, { moment: Date.now() - 1000 });
  await redes.tick();
  assert.equal(posts().length, 0);

  // Al activarla solo cuentan las fotos públicas a partir de ahora
  await assert.rejects(redes.updateSettings({ auto: true, captionTemplate: 'x'.repeat(1001) }), /pie/);
  await redes.updateSettings({ auto: true });
  await redes.tick();
  assert.equal(posts().length, 0, 'la foto anterior a la activación no se publica');
  put(11, { moment: Date.now() + 5 });                 // hoy
  put(12, { moment: Date.now() + 5, daysAgo: 5 });     // un día pasado subido ahora
  put(13, { moment: Date.now() + 5, isPublic: false }); // aún programada
  put(14, { moment: Date.now() + 5, imageFresh: false }); // imagen 3:4 sin preparar
  await redes.tick();
  await redes.tick();
  assert.equal(posts().length, 2);
  const ig = posts().find((c) => c.q.includes('chIG')), th = posts().find((c) => c.q.includes('chTH'));
  assert.ok(ig.q.includes('instagram: { type: post, shouldShareToFeed: true }'));
  assert.ok(!th.q.includes('instagram'));
  assert.ok(ig.q.includes('customScheduled') && ig.q.includes('text: "11 de enero de 2027"') && !ig.q.includes('365Fotos.es'));
  const up = calls.find((c) => c.kind === 'subida');
  assert.equal(up.metadata.filename, '365Fotos-11-01-2027.jpg');
  assert.equal(up.metadata.organizationId, 'org1');

  // Sin duplicados, ni tras reiniciar
  await redes.tick();
  redes = make();
  await redes.tick();
  assert.equal(posts().length, 2);

  // La imagen 3:4 sin preparar: espera en cola y sale cuando existe
  let st = await redes.getStatus();
  assert.equal(st.items.find((i) => i.day === 14 && i.network === 'ig').status, 'pendiente');
  assert.equal(posts().length, 2);
  photos.get(14).imageFresh = true;
  const file0 = path.join(tmp, 'data', 'redes.json');
  const saved0 = JSON.parse(await fsp.readFile(file0, 'utf8'));
  for (const net of ['ig', 'threads']) saved0.posts['2027']['14'][net].nextAt = Date.now() - 1;
  await fsp.writeFile(file0, JSON.stringify(saved0));
  redes = make();
  await redes.tick();
  await redes.tick();
  assert.equal(posts().length, 4);

  // Confirmación: Buffer dice que se publicó
  sentDueAt = Date.now() - 20 * 60 * 1000;
  await redes.tick();
  status = await redes.getStatus();
  assert.equal(status.items.filter((i) => i.status === 'enviada').length + status.items.filter((i) => i.status === 'publicada').length, 4);

  // Publicar una foto concreta: queda anotada y no se repite
  put(20, { moment: Date.now() - 86400000 * 3, daysAgo: 3 });
  await redes.publishNow(2027, 20, ['threads']);
  await assert.rejects(redes.publishNow(2027, 20, ['threads']), /Ya está/);
  await redes.tick();
  assert.equal(posts().length, 5);
  put(21, { isPublic: false });
  await assert.rejects(redes.publishNow(2027, 21, ['ig']), /aún no es pública/);
  await assert.rejects(redes.startTest(2027, 21, ['ig']), /aún no es pública/);

  // Prueba: envía, pero no toca el estado de la foto
  const before = JSON.stringify((await redes.getStatus()).items);
  await redes.startTest(2027, 20, ['ig']);
  for (let i = 0; i < 50 && (await redes.getStatus()).tests[0].status === 'en curso'; i++) await new Promise((r) => setTimeout(r, 50));
  for (let i = 0; i < 50 && (await redes.getStatus()).tests[0].status === 'publicando'; i++) await new Promise((r) => setTimeout(r, 50));
  status = await redes.getStatus();
  assert.equal(status.tests[0].status, 'enviada');
  assert.equal(JSON.stringify(status.items), before);

  // Una foto que ya salió como prueba no se publica a ciegas ni la repite la automática
  await assert.rejects(redes.publishNow(2027, 20, ['ig']), /ya salió como prueba en Instagram/);
  assert.equal((await redes.getStatus()).items.filter((i) => i.day === 20 && i.network === 'ig').length, 0);
  const sent = posts().length;
  put(20, { moment: Date.now() + 5, daysAgo: 0 });
  await redes.tick();
  assert.equal(posts().length, sent, 'la automática no repite lo probado');
  assert.equal((await redes.getStatus()).items.filter((i) => i.day === 20 && i.network === 'ig').length, 0);
  put(20, { moment: Date.now() - 86400000 * 3, daysAgo: 3 });

  // Buffer rechaza la foto: error claro y sin reintento automático
  mode = 'rechazo';
  put(30, { moment: Date.now() + 5 });
  await redes.tick();
  await redes.tick();
  status = await redes.getStatus();
  const bad = status.items.find((i) => i.day === 30 && i.network === 'ig');
  assert.equal(bad.status, 'error');
  assert.match(bad.error, /Instagram no admite/);
  assert.ok(status.warnings.some((w) => w.includes('día 30')));
  const n = posts().length;
  await redes.tick();
  assert.equal(posts().length, n);

  // Límite de Buffer al subir la imagen: reintenta más tarde, sin crear nada
  mode = 'limite';
  put(31, { moment: Date.now() + 5 });
  await redes.tick();
  status = await redes.getStatus();
  const waiting = status.items.find((i) => i.day === 31 && i.network === 'ig');
  assert.equal(waiting.status, 'pendiente');
  assert.ok(waiting.nextAt > Date.now());
  assert.equal(posts().length, n);

  // Corte de red al crear la publicación: pudo salir, así que NUNCA se repite solo
  mode = 'corte';
  put(32, { moment: Date.now() + 5 });
  await redes.tick();
  await redes.tick();
  status = await redes.getStatus();
  const cut = status.items.find((i) => i.day === 32 && i.network === 'ig');
  assert.equal(cut.status, 'error');
  assert.match(cut.error, /Puede que se haya enviado/);
  const m = posts().length;
  await redes.tick();
  assert.equal(posts().length, m);

  // Reintentar es decisión de David
  mode = 'ok';
  await redes.retry(2027, 30, 'ig');
  await redes.tick();
  assert.ok(['enviada', 'publicada'].includes((await redes.getStatus()).items.find((i) => i.day === 30 && i.network === 'ig').status));

  // Reinicio en mitad de un envío: queda en error, no se repite
  const file = path.join(tmp, 'data', 'redes.json');
  const saved = JSON.parse(await fsp.readFile(file, 'utf8'));
  saved.posts['2027']['30'].threads = { status: 'publicando' };
  await fsp.writeFile(file, JSON.stringify(saved));
  redes = make();
  assert.equal((await redes.getStatus()).items.find((i) => i.day === 30 && i.network === 'threads').status, 'error');

  // Los enlaces temporales: solo los conocidos
  assert.equal(redes.resolveLink('inventado'), null);

  // Desconectar borra la clave y apaga la automática
  // Sin confirmación de Buffer pasado mucho tiempo: «sin confirmar», nunca «publicada»
  {
    const keepDue = sentDueAt;
    sentDueAt = Date.now() - 4 * 3600 * 1000;
    verdict = 'nada';
    put(40, { moment: Date.now() - 86400000 * 3, daysAgo: 3 });
    await redes.publishNow(2027, 40, ['threads']);
    await redes.tick();
    await redes.tick();
    let it = (await redes.getStatus()).items.find((i) => i.day === 40);
    assert.equal(it.status, 'sin confirmar');
    assert.match(it.note, /antes de reintentar/);
    assert.ok((await redes.getStatus()).warnings.some((w) => w.includes('día 40')));
    verdict = 'sent';
    await redes.tick();
    it = (await redes.getStatus()).items.find((i) => i.day === 40);
    assert.equal(it.status, 'publicada', 'si Buffer lo confirma más tarde, pasa a publicada');
    sentDueAt = keepDue;
    // Confirmando, lo probado sí se puede publicar
    put(41, { moment: Date.now() - 86400000 * 3, daysAgo: 3 });
    await redes.startTest(2027, 41, ['ig']);
    for (let i = 0; i < 80 && (await redes.getStatus()).tests[0].status !== 'enviada'; i++) await new Promise((r) => setTimeout(r, 50));
    await assert.rejects(redes.publishNow(2027, 41, ['ig']), /ya salió como prueba/);
    await redes.publishNow(2027, 41, ['ig'], { confirmTest: true });
    assert.ok((await redes.getStatus()).items.some((i) => i.day === 41 && i.network === 'ig'));
  }

  await redes.removeAccount();
  status = await redes.getStatus();
  assert.equal(status.connected, false);
  assert.equal(status.settings.auto, false);
  await assert.rejects(fsp.stat(process.env.BUFFER_SECRETS_FILE));
  console.log('redes: todo correcto');
} finally {
  buffer.close();
  site.close();
  await fsp.rm(tmp, { recursive: true, force: true });
}
