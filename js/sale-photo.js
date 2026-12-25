import { fullFrameSize, paintFrame, picture } from './cards.js?v=53';
import { JpegStrips } from './jpeg-strips.js?v=1';

const STRIP = 512;

/** El recorte de la galería sobre el original, con todos sus píxeles, y el marco alrededor. JPG sin EXIF. */
export async function framedOriginal({ original, crop, year, day, progress }) {
  const url = URL.createObjectURL(original);
  const canvas = document.createElement('canvas');
  try {
    const [image, signature] = await Promise.all([
      picture(url), picture('/icons/firma-david.webp?v=1'),
      document.fonts?.load('400 36px Inter').catch(() => {})
    ]);
    const { rotation } = crop;
    const turned = rotation % 180 !== 0;
    const full = { width: turned ? image.height : image.width, height: turned ? image.width : image.height };
    const photo = { width: Math.round(crop.w * full.width), height: Math.round(crop.h * full.height) };
    const left = Math.min(Math.round(crop.x * full.width), full.width - photo.width);
    const above = Math.min(Math.round(crop.y * full.height), full.height - photo.height);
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
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.beginPath();
        ctx.rect(x, y - top, photo.width, photo.height);
        ctx.clip();
        ctx.translate(x - left + full.width / 2, y - top - above + full.height / 2);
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
