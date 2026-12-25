import { fullFrameSize, paintFrame, picture } from './cards.js?v=52';
import { JpegStrips } from './jpeg-strips.js?v=1';

const STRIP = 512;

/** El original se guarda sin girar: el giro dado en el panel se deduce de la copia para pantalla. */
function rotationOf(original, view) {
  const side = 32;
  const sample = (image, rotation) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = side;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(side / 2, side / 2);
    ctx.rotate(rotation * Math.PI / 180);
    ctx.drawImage(image, -side / 2, -side / 2, side, side);
    return ctx.getImageData(0, 0, side, side).data;
  };
  const target = sample(view, 0);
  const portrait = view.width < view.height;
  let best = 0, least = Infinity;
  for (const rotation of [0, 90, 180, 270]) {
    const w = rotation % 180 ? original.height : original.width;
    const h = rotation % 180 ? original.width : original.height;
    if (w !== h && view.width !== view.height && (w < h) !== portrait) continue;
    const error = sample(original, rotation).reduce((sum, v, i) => sum + Math.abs(v - target[i]), 0);
    if (error < least) { best = rotation; least = error; }
  }
  return best;
}

/** Foto original a tamaño completo, con el marco y la firma alrededor. JPG sin EXIF. */
export async function framedOriginal({ original, view, year, day, progress }) {
  const url = URL.createObjectURL(original);
  const canvas = document.createElement('canvas');
  try {
    const [image, small, signature] = await Promise.all([
      picture(url), picture(view), picture('/icons/firma-david.webp?v=1'),
      document.fonts?.load('400 36px Inter').catch(() => {})
    ]);
    const rotation = rotationOf(image, small);
    const turned = rotation % 180 !== 0;
    const photo = { width: turned ? image.height : image.width, height: turned ? image.width : image.height };
    const { width, height, scale } = fullFrameSize(photo);
    const jpeg = new JpegStrips(width, height);
    canvas.width = width;
    canvas.height = Math.min(STRIP, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('No hay memoria para preparar el archivo.');
    for (let top = 0; top < height; top += STRIP) {
      const rows = Math.min(STRIP, height - top);
      ctx.setTransform(scale, 0, 0, scale, 0, -top);
      paintFrame(ctx, photo, signature, year, day, scale, (x, y) => {
        // Sin escalar y en píxeles enteros: la foto conserva todos los suyos
        ctx.setTransform(1, 0, 0, 1, x + photo.width / 2, y - top + photo.height / 2);
        ctx.rotate(rotation * Math.PI / 180);
        ctx.drawImage(image, -image.width / 2, -image.height / 2);
      });
      jpeg.add(ctx.getImageData(0, 0, width, rows).data, rows);
      progress?.(Math.round(100 * (top + rows) / height));
      await new Promise(resolve => setTimeout(resolve)); // deja pintar el progreso
    }
    return { blob: jpeg.finish(), width, height };
  } finally {
    canvas.width = canvas.height = 1;
    URL.revokeObjectURL(url);
  }
}
