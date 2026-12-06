import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const imagesDir = path.join(rootDir, 'images');
const manifestPath = path.join(imagesDir, 'manifest.json');
const supportedExts = ['.webp', '.jpg', '.jpeg', '.png'];

const filesByDay = {};
const availableDays = [];

for (const entry of fs.readdirSync(imagesDir)) {
  const ext = path.extname(entry).toLowerCase();
  if (!supportedExts.includes(ext)) continue;
  const base = path.basename(entry, ext);
  if (/^\d{4}$/.test(base)) {
    const day = Number.parseInt(base, 10);
    if (day >= 1 && day <= 366) {
      availableDays.push(day);
      filesByDay[day] = `images/${entry}`;
    }
  }
}

availableDays.sort((a, b) => a - b);

const customShadow = fs.existsSync(path.join(imagesDir, 'shadow.png'));

const manifest = {
  mode: availableDays.length > 0 ? 'custom' : 'placeholder',
  extension: 'webp',
  availableDays,
  filesByDay,
  customShadow,
  updatedAt: new Date().toISOString()
};

fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`Manifest actualizado: ${availableDays.length} imagen(es) detectada(s).`);
