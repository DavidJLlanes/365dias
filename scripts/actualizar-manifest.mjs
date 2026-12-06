import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Regenera images/manifest.json con el mismo formato que server.mjs.
// Útil si subes fotos a /images a mano sin pasar por /admin.
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const imagesDir = path.join(rootDir, 'images');
const manifestPath = path.join(imagesDir, 'manifest.json');
const supportedExts = ['.webp', '.jpg', '.jpeg', '.png'];
const totalDays = 365;

const filesByDay = {};
const timestampsByDay = {};

for (const entry of fs.readdirSync(imagesDir)) {
  const ext = path.extname(entry).toLowerCase();
  if (!supportedExts.includes(ext)) continue;
  const base = path.basename(entry, ext);
  if (!/^\d{4}$/.test(base)) continue;
  const day = Number.parseInt(base, 10);
  if (day < 1 || day > totalDays) continue;
  // Prioriza .webp si coexistieran extensiones
  if (filesByDay[day] && ext !== '.webp') continue;
  filesByDay[day] = `images/${entry}`;
  timestampsByDay[day] = Math.round(fs.statSync(path.join(imagesDir, entry)).mtimeMs);
}

const availableDays = Object.keys(filesByDay).map(Number).sort((a, b) => a - b);
const customShadow = fs.existsSync(path.join(imagesDir, 'shadow.png'));

const manifest = {
  mode: availableDays.length > 0 ? 'custom' : 'placeholder',
  extension: 'webp',
  availableDays,
  filesByDay,
  timestampsByDay,
  customShadow,
  updatedAt: new Date().toISOString()
};

fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`Manifest actualizado: ${availableDays.length} imagen(es) detectada(s).`);
