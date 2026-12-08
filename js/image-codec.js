/* Lectura de fotos en cualquier formato habitual y codificación a WebP.
   - Lee JPG, PNG, WebP, GIF, BMP, AVIF, TIFF (según navegador) y HEIC/HEIF del iPhone.
   - Codifica a WebP con el lienzo del navegador; donde el navegador no sabe
     (Safari devuelve PNG), usa el codificador libwebp en WebAssembly (js/vendor/webp). */

const HEIC_EXT = /\.(heic|heif)$/i;
const IMAGE_EXT = /\.(jpe?g|jfif|png|webp|gif|bmp|avif|tiff?|heic|heif)$/i;

/** ¿Parece una imagen? (en Windows los HEIC llegan sin tipo MIME) */
export function isImageFile(file) {
  if (!file) return false;
  return (file.type || '').startsWith('image/') || IMAGE_EXT.test(file.name || '');
}

async function looksLikeHeic(file) {
  if (/image\/hei[cf]/i.test(file.type || '') || HEIC_EXT.test(file.name || '')) return true;
  try {
    const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const brand = String.fromCharCode(...head.slice(4, 12));
    return /^ftyp(heic|heix|hevc|hevx|heim|heis|mif1|msf1)/.test(brand);
  } catch {
    return false;
  }
}

function decodeViaTag(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      // Ya decodificada: el enlace al archivo (decenas de MB en el móvil) puede soltarse
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('No se pudo leer la imagen'));
    };
    img.src = url;
  });
}

async function decodeBlob(blob) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch {
      // Algunos navegadores solo saben vía <img>
    }
  }
  return decodeViaTag(blob);
}

let heicLoader = null;
function loadHeicConverter() {
  if (window.heic2any) return Promise.resolve(window.heic2any);
  if (!heicLoader) {
    heicLoader = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/js/vendor/heic2any/heic2any.min.js';
      s.onload = () => resolve(window.heic2any);
      s.onerror = () => {
        heicLoader = null;
        reject(new Error('No se pudo cargar el lector HEIC'));
      };
      document.head.appendChild(s);
    });
  }
  return heicLoader;
}

/**
 * Lee un archivo de imagen y devuelve algo dibujable en un canvas
 * (ImageBitmap o <img>) con la orientación EXIF ya aplicada.
 */
export async function decodeImageFile(file) {
  try {
    return await decodeBlob(file);
  } catch (err) {
    if (!(await looksLikeHeic(file))) throw err;
  }
  // HEIC/HEIF en navegadores que no lo leen (Chrome, Firefox, Edge)
  const heic2any = await loadHeicConverter();
  const converted = await heic2any({ blob: file, toType: 'image/png' });
  return decodeBlob(Array.isArray(converted) ? converted[0] : converted);
}

let wasmEncoder = null;
async function encodeWithWasm(canvas, quality) {
  if (!wasmEncoder) {
    wasmEncoder = import('/js/vendor/webp/encode.js').then((m) => m.default);
    // Si falla la descarga (cobertura), el siguiente intento vuelve a probar
    wasmEncoder.catch(() => {
      wasmEncoder = null;
    });
  }
  const encode = await wasmEncoder;
  const ctx = canvas.getContext('2d');
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const buffer = await encode(data, { quality: Math.round(quality * 100) });
  return new Blob([buffer], { type: 'image/webp' });
}

/** Convierte un canvas a WebP con la calidad indicada (0-1). */
export async function canvasToWebp(canvas, quality = 0.8) {
  const native = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
  if (native && native.type === 'image/webp') return native;
  return encodeWithWasm(canvas, quality);
}
