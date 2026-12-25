import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAutoBackup, purgeBackup, syncBackup } from '../backup.mjs';

const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'copia-'));
const root = path.join(tmp, 'web'), dir = path.join(tmp, 'copias');
const ORIGINAL = 'data/fotos/2027/01-enero/03-01-2027-original.jpg';
const write = async (rel, text) => {
  await fsp.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await fsp.writeFile(path.join(root, rel), text);
};
const saved = rel => fsp.readFile(path.join(dir, rel), 'utf8').catch(() => null);
const history = async () => (await fsp.readdir(path.join(dir, 'anteriores')).catch(() => [])).sort();

try {
  await write(ORIGINAL, 'uno');
  await write(ORIGINAL.replace('original', 'venta'), 'venta');
  await write('images/thumbs/0003.webp', 'mini');
  await write('data/.upload.abc.tmp', 'a medias');
  assert.equal(await syncBackup(root, dir), 2); // las fotos que ya había, sin venta ni temporales
  assert.equal(await saved('actual/' + ORIGINAL), 'uno');
  assert.equal(await syncBackup(root, dir), 0);

  // Misma foto con otra fecha de archivo: ni se copia ni se guarda como anterior
  await fsp.utimes(path.join(root, ORIGINAL), new Date(), new Date(Date.now() + 60000));
  assert.equal(await syncBackup(root, dir), 0);
  assert.deepEqual(await history(), []);

  await write(ORIGINAL, 'dos!');
  await write('images/thumbs/0003.webp', 'mini 2');
  assert.equal(await syncBackup(root, dir), 2);
  assert.equal(await saved('actual/' + ORIGINAL), 'dos!');
  let runs = await history();
  assert.equal(runs.length, 1);
  assert.equal(await saved(`anteriores/${runs[0]}/${ORIGINAL}`), 'uno');
  assert.equal(await saved(`anteriores/${runs[0]}/images/thumbs/0003.webp`), null);

  // Borrado por error: sigue en anteriores, en otra carpeta aunque sea en el mismo segundo
  await fsp.unlink(path.join(root, ORIGINAL));
  await syncBackup(root, dir);
  runs = await history();
  assert.equal(runs.length, 2);
  assert.equal(await saved(`anteriores/${runs[1]}/${ORIGINAL}`), 'dos!');

  // Eliminar la foto en el panel la quita de la réplica y de todas las anteriores, y solo esa
  const OTHER = ORIGINAL.replaceAll('03-01', '04-01');
  for (const text of ['otra', 'otra 2']) { await write(OTHER, text); await syncBackup(root, dir); }
  await write(ORIGINAL, 'tres');
  await syncBackup(root, dir);
  await purgeBackup(dir, [ORIGINAL]);
  runs = await history();
  assert.equal(await saved('actual/' + ORIGINAL), null);
  assert.equal(runs.length, 1);
  assert.equal(await saved(`anteriores/${runs[0]}/${OTHER}`), 'otra');
  assert.equal(await saved('actual/' + OTHER), 'otra 2');

  // Eliminar con una copia en marcha: la para, y ni la copia ni la web conservan la foto
  await fsp.rm(dir, { recursive: true });
  for (let i = 0; i < 300; i++) await write(`data/fotos/relleno/${i}.jpg`, 'x'.repeat(1000));
  const auto = createAutoBackup({ root, dir, delay: 1 });
  auto.request();
  await new Promise(resolve => setTimeout(resolve, 60));
  await auto.removePhoto([ORIGINAL], () => fsp.unlink(path.join(root, ORIGINAL)));
  auto.request();
  while (auto.status().running) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(auto.status().error, null);
  assert.equal(await saved('actual/' + ORIGINAL), null);
  assert.equal(await saved('actual/data/fotos/relleno/299.jpg'), 'x'.repeat(1000));
  assert.deepEqual(await history(), []);

  // Si desaparece la carpeta entera, la copia no se toca
  await fsp.rm(path.join(root, 'images'), { recursive: true });
  await syncBackup(root, dir);
  assert.equal(await saved('actual/images/thumbs/0003.webp'), 'mini 2');

  // Un destino imposible deja constancia del error sin lanzar nada
  await fsp.writeFile(path.join(tmp, 'archivo'), '');
  console.error = () => {};
  const broken = createAutoBackup({ root, dir: path.join(tmp, 'archivo', 'x'), delay: 1 });
  broken.request();
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.ok(broken.status().error);
  assert.equal(broken.status().running, false);
  await assert.rejects(broken.removePhoto([ORIGINAL], () => assert.fail('no debe tocar la web')));
  console.log('OK: copia inicial, solo cambios, anteriores, eliminación definitiva y fallos');
} finally {
  await fsp.rm(tmp, { recursive: true, force: true });
}
