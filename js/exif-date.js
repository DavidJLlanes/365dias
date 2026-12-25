/* Fecha EXIF de las fotos (JPEG y WebP), sin dependencias. Lo usan el servidor y el panel.
   Solo cambia el día de la toma. La hora, la cámara, el objetivo, el GPS y el resto
   de metadatos quedan como estaban, y la imagen no se vuelve a comprimir. */

const DATE_TIME = 0x0132;
const ORIENTATION = 0x0112;
const EXIF_IFD = 0x8769;
const DATE_ORIGINAL = 0x9003;
const DATE_DIGITIZED = 0x9004;
const ASCII = 2;
const SHORT = 3;
const LONG = 4;
const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0, 0]; // «Exif\0\0»
const MAX_JPEG_TIFF = 65535 - 2 - EXIF_HEADER.length;
const XMP_HEADER = 'http://ns.adobe.com/xap/1.0/\0';
// Sin hora conocida se usa el mediodía: ninguna zona horaria lo lleva a otro día
const DEFAULT_TIME = '12:00:00';

const viewOf = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const text = (b, start, end) => String.fromCharCode(...b.subarray(start, end));
const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/* ---------- Bloque TIFF (el contenido del EXIF) ---------- */

function openTiff(tiff) {
  const order = tiff.length >= 8 ? text(tiff, 0, 2) : '';
  if (order !== 'II' && order !== 'MM') throw new Error('EXIF no válido');
  const view = viewOf(tiff);
  const le = order === 'II';
  if (view.getUint16(2, le) !== 42) throw new Error('EXIF no válido');
  return { view, le };
}

function readIfd(tiff, offset) {
  const { view, le } = openTiff(tiff);
  const count = view.getUint16(offset, le);
  const end = offset + 2 + count * 12;
  if (offset < 8 || end > tiff.length) throw new Error('EXIF no válido');
  const entries = new Map();
  for (let at = offset + 2; at < end; at += 12) {
    entries.set(view.getUint16(at, le), {
      at, type: view.getUint16(at + 2, le), count: view.getUint32(at + 4, le), value: view.getUint32(at + 8, le)
    });
  }
  // Algunos programas omiten el enlace final cuando el directorio cierra el bloque
  return { offset, end, entries, next: end + 4 <= tiff.length ? view.getUint32(end, le) : 0 };
}

const firstIfd = (tiff) => {
  const { view, le } = openTiff(tiff);
  return readIfd(tiff, view.getUint32(4, le));
};

/** Copia un directorio al final del bloque con entradas nuevas; nada de lo anterior se mueve. */
function appendIfd(tiff, ifd, additions) {
  const { le } = openTiff(tiff);
  const entries = [];
  for (const [tag, e] of ifd?.entries || []) entries.push({ tag, raw: tiff.subarray(e.at, e.at + 12) });
  entries.push(...additions);
  entries.sort((a, b) => a.tag - b.tag);

  const base = tiff.length + (tiff.length % 2);
  let dataAt = base + 2 + entries.length * 12 + 4;
  const out = new Uint8Array(dataAt + additions.reduce((n, a) => n + (a.ascii?.length || 0), 0));
  out.set(tiff);
  const view = viewOf(out);
  view.setUint16(base, entries.length, le);
  entries.forEach((entry, i) => {
    const at = base + 2 + i * 12;
    if (entry.raw) {
      out.set(entry.raw, at);
      return;
    }
    view.setUint16(at, entry.tag, le);
    view.setUint16(at + 2, entry.ascii ? ASCII : LONG, le);
    view.setUint32(at + 4, entry.ascii ? entry.ascii.length : 1, le);
    view.setUint32(at + 8, entry.ascii ? dataAt : entry.long, le);
    if (entry.ascii) {
      out.set(entry.ascii, dataAt);
      dataAt += entry.ascii.length;
    }
  });
  view.setUint32(base + 2 + entries.length * 12, ifd?.next || 0, le);
  return { tiff: out, offset: base };
}

/** Bloque EXIF con el día pedido (AAAA-MM-DD). Con `source` a null, crea uno mínimo. */
export function setTiffDate(source, isoDate) {
  const day = isoDate.replaceAll('-', ':');
  let tiff = source
    ? source.slice()
    : Uint8Array.of(0x49, 0x49, 42, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  const { le } = openTiff(tiff);
  const ifd0 = firstIfd(tiff);
  const pointer = ifd0.entries.get(EXIF_IFD);
  const exif = pointer ? readIfd(tiff, pointer.value) : null;

  let time = null;
  const missing = [];
  const patch = (ifd, tag) => {
    const e = ifd?.entries.get(tag);
    if (!e || e.type !== ASCII || e.count < 19 || e.value + 19 > tiff.length) return false;
    const old = text(tiff, e.value, e.value + 19);
    if (/^\d{4}:\d\d:\d\d \d\d:\d\d:\d\d$/.test(old)) {
      time ||= old.slice(11);
      if (old.startsWith(day)) return true;
      tiff.set(ascii(day), e.value);
    } else {
      tiff.set(ascii(`${day} ${DEFAULT_TIME}`), e.value);
    }
    return true;
  };
  for (const tag of [DATE_ORIGINAL, DATE_DIGITIZED]) if (!patch(exif, tag)) missing.push(tag);
  patch(ifd0, DATE_TIME);
  if (!missing.length) return tiff;

  const value = ascii(`${day} ${time || DEFAULT_TIME}\0`);
  // Una entrada con formato incorrecto se sustituye, no se duplica
  for (const tag of missing) exif?.entries.delete(tag);
  const added = appendIfd(tiff, exif, missing.map((tag) => ({ tag, ascii: value })));
  tiff = added.tiff;
  if (pointer) {
    viewOf(tiff).setUint32(pointer.at + 8, added.offset, le);
    return tiff;
  }
  const root = appendIfd(tiff, ifd0, [{ tag: EXIF_IFD, long: added.offset }]);
  viewOf(root.tiff).setUint32(4, root.offset, le);
  return root.tiff;
}

/** Si el bloque está dañado no se puede conservar: se crea uno solo con la fecha. */
function datedTiff(tiff, isoDate, max = Infinity) {
  if (tiff) {
    try {
      const out = setTiffDate(tiff, isoDate);
      if (out.length <= max) return out;
    } catch {
      // EXIF ilegible
    }
  }
  return setTiffDate(null, isoDate);
}

/** XMP repite la fecha de la toma y algunos programas la prefieren: mismo cambio, misma longitud. */
function patchXmp(bytes, start, end, isoDate) {
  const xmp = new TextDecoder('latin1').decode(bytes.subarray(start, end));
  const re = /((?:exif:DateTimeOriginal|xmp:CreateDate|photoshop:DateCreated)(?:\s*=\s*["']|>))\d{4}-\d\d-\d\d/g;
  for (const m of xmp.matchAll(re)) bytes.set(ascii(isoDate), start + m.index + m[1].length);
}

/* ---------- JPEG ---------- */

function* jpegSegments(bytes) {
  const view = viewOf(bytes);
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) return;
    const end = at + 2 + view.getUint16(at + 2);
    if (end > bytes.length || end < at + 4) return;
    yield { marker, start: at, data: at + 4, end };
    at = end;
  }
}

function findJpegExif(bytes) {
  for (const s of jpegSegments(bytes)) {
    if (s.marker === 0xe1 && text(bytes, s.data, s.data + 6) === 'Exif\0\0') return s;
  }
  return null;
}

/** Pone este bloque EXIF en el JPEG, en lugar del que tuviera. */
function putJpegTiff(bytes, tiff) {
  let from = 2;
  let to = 2;
  const current = findJpegExif(bytes);
  if (current) {
    from = current.start;
    to = current.end;
  } else {
    const first = jpegSegments(bytes).next().value;
    if (first?.marker === 0xe0) from = to = first.end; // tras la cabecera JFIF
  }
  const length = 2 + EXIF_HEADER.length + tiff.length;
  const head = Uint8Array.of(0xff, 0xe1, length >> 8, length & 255, ...EXIF_HEADER);
  return concat([bytes.subarray(0, from), head, tiff, bytes.subarray(to)]);
}

function setJpegDate(bytes, isoDate) {
  const s = findJpegExif(bytes);
  const old = s && bytes.subarray(s.data + 6, s.end);
  const out = putJpegTiff(bytes, datedTiff(old, isoDate, MAX_JPEG_TIFF));
  for (const x of jpegSegments(out)) {
    if (x.marker === 0xe1 && text(out, x.data, x.data + XMP_HEADER.length) === XMP_HEADER) {
      patchXmp(out, x.data + XMP_HEADER.length, x.end, isoDate);
    }
  }
  return out;
}

/* ---------- WebP ---------- */

function webpChunks(bytes) {
  const view = viewOf(bytes);
  const chunks = [];
  let at = 12;
  while (at + 8 <= bytes.length) {
    const size = view.getUint32(at + 4, true);
    if (at + 8 + size > bytes.length) throw new Error('WebP incompleto');
    chunks.push({ id: text(bytes, at, at + 4), data: bytes.subarray(at + 8, at + 8 + size) });
    at += 8 + size + (size % 2);
  }
  return chunks;
}

const stripExifHeader = (b) => (text(b, 0, 6) === 'Exif\0\0' ? b.subarray(6) : b);

function webpHeader(chunks) {
  const image = chunks.find((c) => c.id === 'VP8 ' || c.id === 'VP8L');
  if (!image) throw new Error('WebP no válido');
  const view = viewOf(image.data);
  let width;
  let height;
  let alpha = false;
  if (image.id === 'VP8 ') {
    width = view.getUint16(6, true) & 0x3fff;
    height = view.getUint16(8, true) & 0x3fff;
  } else {
    const bits = view.getUint32(1, true);
    width = (bits & 0x3fff) + 1;
    height = ((bits >>> 14) & 0x3fff) + 1;
    alpha = Boolean((bits >>> 28) & 1);
  }
  const data = new Uint8Array(10);
  data[0] = alpha ? 0x10 : 0;
  const v = viewOf(data);
  v.setUint16(4, (width - 1) & 0xffff, true);
  v.setUint16(7, (height - 1) & 0xffff, true);
  return { id: 'VP8X', data };
}

function setWebpDate(bytes, isoDate) {
  let chunks = webpChunks(bytes);
  if (chunks[0]?.id === 'VP8X') chunks[0].data = chunks[0].data.slice();
  else chunks.unshift(webpHeader(chunks));
  chunks[0].data[0] |= 0x08; // «lleva EXIF»

  const old = chunks.find((c) => c.id === 'EXIF');
  const exif = { id: 'EXIF', data: datedTiff(old && stripExifHeader(old.data), isoDate) };
  chunks = chunks.filter((c) => c.id !== 'EXIF');
  const xmpAt = chunks.findIndex((c) => c.id === 'XMP ');
  chunks.splice(xmpAt < 0 ? chunks.length : xmpAt, 0, exif);

  const parts = [new Uint8Array(12)];
  for (const { id, data } of chunks) {
    const head = new Uint8Array(8);
    head.set(ascii(id));
    viewOf(head).setUint32(4, data.length, true);
    let body = data;
    if (id === 'XMP ') {
      body = data.slice();
      patchXmp(body, 0, body.length, isoDate);
    }
    parts.push(head, body);
    if (data.length % 2) parts.push(new Uint8Array(1));
  }
  const out = concat(parts);
  out.set(ascii('RIFF'));
  viewOf(out).setUint32(4, out.length - 8, true);
  out.set(ascii('WEBP'), 8);
  return out;
}

const isJpeg = (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const isWebp = (b) => text(b, 0, 4) === 'RIFF' && text(b, 8, 12) === 'WEBP';

/** Devuelve la foto (JPEG o WebP) con el día pedido, AAAA-MM-DD, en su EXIF. */
export function setPhotoDate(photo, isoDate) {
  // En Node, slice() de un Buffer no copia: como Uint8Array, la foto recibida no se modifica
  const bytes = new Uint8Array(photo.buffer, photo.byteOffset, photo.byteLength);
  if (isJpeg(bytes)) return setJpegDate(bytes, isoDate);
  if (isWebp(bytes)) return setWebpDate(bytes, isoDate);
  throw new Error('Formato sin fecha EXIF');
}

/* ---------- Conservar el EXIF al convertir a JPEG ---------- */

function* boxes(bytes, start, end) {
  const view = viewOf(bytes);
  for (let at = start; at + 8 <= end;) {
    let size = view.getUint32(at);
    let head = 8;
    if (size === 1) {
      size = Number(view.getBigUint64(at + 8));
      head = 16;
    }
    if (size === 0) size = end - at;
    if (size < head || at + size > end) return;
    yield { type: text(bytes, at + 4, at + 8), data: at + head, end: at + size };
    at += size;
  }
}

/** EXIF de un HEIC/HEIF/AVIF: elemento «Exif» del índice (iinf) y su posición (iloc). */
function heifTiff(bytes) {
  const view = viewOf(bytes);
  const meta = [...boxes(bytes, 0, bytes.length)].find((b) => b.type === 'meta');
  if (!meta) return null;
  const inner = [...boxes(bytes, meta.data + 4, meta.end)];
  const iinf = inner.find((b) => b.type === 'iinf');
  const iloc = inner.find((b) => b.type === 'iloc');
  if (!iinf || !iloc) return null;

  let exifId = null;
  for (const b of boxes(bytes, iinf.data + (bytes[iinf.data] ? 8 : 6), iinf.end)) {
    const version = bytes[b.data];
    if (b.type !== 'infe' || version < 2) continue;
    const typeAt = b.data + (version === 2 ? 8 : 10);
    if (text(bytes, typeAt, typeAt + 4) === 'Exif') {
      exifId = version === 2 ? view.getUint16(b.data + 4) : view.getUint32(b.data + 4);
    }
  }
  if (exifId === null) return null;

  const version = bytes[iloc.data];
  const sizes = view.getUint16(iloc.data + 4);
  let at = iloc.data + 6;
  const read = (n) => {
    let value = 0;
    for (let i = 0; i < n; i++) value = value * 256 + bytes[at++];
    return value;
  };
  const wide = version === 2 ? 4 : 2;
  const items = read(wide);
  for (let i = 0; i < items; i++) {
    const id = read(wide);
    const method = version ? read(2) & 15 : 0;
    read(2);
    const base = read((sizes >> 4) & 15);
    const extents = read(2);
    const parts = [];
    for (let e = 0; e < extents; e++) {
      if (version) read(sizes & 15);
      const offset = base + read((sizes >> 12) & 15);
      const length = read((sizes >> 8) & 15);
      parts.push(bytes.subarray(offset, offset + length));
    }
    if (id !== exifId) continue;
    if (method !== 0) return null;
    const item = concat(parts);
    return item.subarray(4 + viewOf(item).getUint32(0));
  }
  return null;
}

function pngTiff(bytes) {
  const view = viewOf(bytes);
  for (let at = 8; at + 12 <= bytes.length;) {
    const size = view.getUint32(at);
    if (text(bytes, at + 4, at + 8) === 'eXIf') return bytes.subarray(at + 8, at + 8 + size);
    at += 12 + size;
  }
  return null;
}

/**
 * Copia el EXIF de una foto HEIC, AVIF, PNG o WebP al JPEG creado a partir de ella.
 * La conversión ya deja la imagen derecha, así que la orientación pasa a normal.
 */
export function copyExif(source, jpeg) {
  try {
    let tiff = null;
    if (text(source, 4, 8) === 'ftyp') tiff = heifTiff(source);
    else if (text(source, 1, 4) === 'PNG') tiff = pngTiff(source);
    else if (isWebp(source)) tiff = webpChunks(source).find((c) => c.id === 'EXIF')?.data;
    if (!tiff) return jpeg;
    tiff = stripExifHeader(tiff).slice();
    const turn = firstIfd(tiff).entries.get(ORIENTATION);
    if (turn?.type === SHORT) viewOf(tiff).setUint16(turn.at + 8, 1, openTiff(tiff).le);
    return tiff.length <= MAX_JPEG_TIFF ? putJpegTiff(jpeg, tiff) : jpeg;
  } catch {
    return jpeg; // sin EXIF legible la foto se guarda igual
  }
}
