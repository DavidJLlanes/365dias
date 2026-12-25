import { setPhotoDate, setTiffDate, copyExif } from '../js/exif-date.js';
import assert from 'node:assert/strict';

const count = (b, s) => Buffer.from(b).toString('latin1').split(s).length - 1;
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xda, 0, 2, 7, 7, 0xff, 0xd9]);

// Sin EXIF: se añade la fecha y la imagen no cambia
const dated = Buffer.from(setPhotoDate(jpeg, '2027-01-01'));
assert.equal(count(dated, '2027:01:01 12:00:00'), 2);
assert(dated.subarray(-8).equals(jpeg.subarray(-8)));

// Otro día: mismo tamaño, solo cambia el día, y el Buffer recibido queda intacto
const copy = Buffer.from(dated);
const moved = Buffer.from(setPhotoDate(dated, '2027-01-03'));
assert(dated.equals(copy));
assert.equal(moved.length, dated.length);
assert.equal(count(moved, '2027:01:03 12:00:00'), 2);
assert.equal([...moved].filter((b, i) => b !== dated[i]).length, 2);
assert(moved.equals(Buffer.from(setPhotoDate(moved, '2027-01-03'))));

// WebP simple de 1000 × 1430: pasa a formato extendido con las mismas medidas
const vp8 = Buffer.alloc(18);
vp8.write('VP8 ');
vp8.writeUInt32LE(10, 4);
vp8.writeUInt16LE(1000, 14);
vp8.writeUInt16LE(1430, 16);
const webp = Buffer.concat([Buffer.from('RIFF\x1a\0\0\0WEBP', 'latin1'), vp8]);
const out = Buffer.from(setPhotoDate(webp, '2028-02-29'));
assert.equal(out.toString('latin1', 12, 16), 'VP8X');
assert.equal(out[20], 8);
assert.equal(out.readUIntLE(24, 3), 999);
assert.equal(out.readUIntLE(27, 3), 1429);
assert.equal(out.readUInt32LE(4), out.length - 8);
assert.equal(count(out, '2028:02:29 12:00:00'), 2);

// Al convertir un PNG a JPEG se conserva su EXIF; uno dañado no impide guardar
const tiff = setTiffDate(null, '2027-01-01');
const png = Buffer.alloc(20 + tiff.length);
png.write('\x89PNG', 'latin1');
png.writeUInt32BE(tiff.length, 8);
png.write('eXIf', 12);
png.set(tiff, 16);
assert.equal(count(copyExif(png, jpeg), '2027:01:01 12:00:00'), 2);
png.fill(255, 16);
assert.equal(copyExif(png, jpeg), jpeg);

console.log('OK: fecha EXIF en JPEG y WebP, resto de la foto intacto, copia del EXIF al convertir');
