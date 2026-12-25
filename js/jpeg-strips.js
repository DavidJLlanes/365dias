/**
 * Codificador JPG por franjas: el lienzo de un iPhone no admite una foto de 50 megapíxeles entera.
 * JPG base, color sin submuestreo (4:4:4) y sin metadatos.
 */
const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63
];
// Tablas del estándar (ITU T.81, anexo K), en orden natural
const LUMA = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99
];
const CHROMA = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
  ...new Array(32).fill(99)
];
const hex = text => text.match(/../g).map(pair => parseInt(pair, 16));
const range = n => Array.from({ length: n }, (_, i) => i);
const DC_LUMA = [[0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], range(12)];
const DC_CHROMA = [[0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0], range(12)];
const AC_LUMA = [[0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125], hex(
  '01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a' +
  '434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aa' +
  'b2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa')];
const AC_CHROMA = [[0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 119], hex(
  '000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a' +
  '434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aa' +
  'b2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9fa')];

function codes([counts, symbols]) {
  const code = new Uint32Array(256), size = new Uint8Array(256);
  let next = 0, k = 0;
  counts.forEach((count, i) => {
    for (let j = 0; j < count; j++, k++) {
      code[symbols[k]] = next++;
      size[symbols[k]] = i + 1;
    }
    next <<= 1;
  });
  return { code, size };
}

const COS = Float32Array.from({ length: 64 }, (_, i) => {
  const u = i >> 3, x = i & 7;
  return Math.cos((2 * x + 1) * u * Math.PI / 16) * (u ? 0.5 : Math.SQRT1_2 / 2);
});

export class JpegStrips {
  constructor(width, height, quality = 95) {
    this.width = width;
    this.height = height;
    this.rows = 0;
    this.parts = [];
    this.last = [0, 0, 0];
    this.bits = 0;
    this.pending = 0;
    const factor = quality < 50 ? 5000 / quality : 200 - quality * 2;
    const scale = table => table.map(v => Math.max(1, Math.min(255, Math.floor((v * factor + 50) / 100))));
    const luma = scale(LUMA), chroma = scale(CHROMA);
    this.inverse = [luma, chroma].map(table => Float32Array.from(table, v => 1 / v));
    this.dc = [codes(DC_LUMA), codes(DC_CHROMA)];
    this.ac = [codes(AC_LUMA), codes(AC_CHROMA)];
    this.block = new Float32Array(64);
    this.temp = new Float32Array(64);
    this.quantized = new Int32Array(64);

    const u16 = n => [n >> 8, n & 255];
    const segment = (marker, data) => [0xff, marker, ...u16(data.length + 2), ...data];
    const zigzag = table => ZIGZAG.map(i => table[i]);
    this.parts.push(new Uint8Array([
      0xff, 0xd8,
      // 300 puntos por pulgada: la medida de impresión que verá el laboratorio
      ...segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, ...u16(300), ...u16(300), 0, 0]),
      ...segment(0xdb, [0, ...zigzag(luma), 1, ...zigzag(chroma)]),
      ...segment(0xc0, [8, ...u16(height), ...u16(width), 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1]),
      ...segment(0xc4, [[0x00, DC_LUMA], [0x10, AC_LUMA], [0x01, DC_CHROMA], [0x11, AC_CHROMA]]
        .flatMap(([id, [counts, symbols]]) => [id, ...counts, ...symbols])),
      ...segment(0xda, [3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0])
    ]));
  }

  put(code, size) {
    this.bits = (this.bits << size) | code;
    this.pending += size;
    while (this.pending >= 8) {
      this.pending -= 8;
      const byte = (this.bits >> this.pending) & 255;
      this.out[this.length++] = byte;
      if (byte === 255) this.out[this.length++] = 0;
    }
    this.bits &= (1 << this.pending) - 1;
  }

  encode(component) {
    const { block, temp, quantized } = this;
    const table = component ? 1 : 0, inverse = this.inverse[table], dc = this.dc[table], ac = this.ac[table];
    for (let y = 0; y < 64; y += 8) {
      for (let u = 0; u < 8; u++) {
        const c = u * 8;
        temp[y + u] = block[y] * COS[c] + block[y + 1] * COS[c + 1] + block[y + 2] * COS[c + 2] + block[y + 3] * COS[c + 3] +
          block[y + 4] * COS[c + 4] + block[y + 5] * COS[c + 5] + block[y + 6] * COS[c + 6] + block[y + 7] * COS[c + 7];
      }
    }
    let end = 0;
    for (let k = 0; k < 64; k++) {
      const i = ZIGZAG[k], u = i & 7, c = i & 56;
      const v = (temp[u] * COS[c] + temp[u + 8] * COS[c + 1] + temp[u + 16] * COS[c + 2] + temp[u + 24] * COS[c + 3] +
        temp[u + 32] * COS[c + 4] + temp[u + 40] * COS[c + 5] + temp[u + 48] * COS[c + 6] + temp[u + 56] * COS[c + 7]) * inverse[i];
      const q = v < 0 ? Math.ceil(v - 0.5) : Math.floor(v + 0.5);
      quantized[k] = q;
      if (q) end = k;
    }
    const diff = quantized[0] - this.last[component];
    this.last[component] = quantized[0];
    let size = 32 - Math.clz32(Math.abs(diff));
    this.put(dc.code[size], dc.size[size]);
    if (size) this.put(diff < 0 ? diff + (1 << size) - 1 : diff, size);
    let run = 0;
    for (let k = 1; k <= end; k++) {
      const v = quantized[k];
      if (!v) { run++; continue; }
      for (; run > 15; run -= 16) this.put(ac.code[0xf0], ac.size[0xf0]);
      size = 32 - Math.clz32(Math.abs(v));
      const symbol = run << 4 | size;
      this.put(ac.code[symbol], ac.size[symbol]);
      this.put(v < 0 ? v + (1 << size) - 1 : v, size);
      run = 0;
    }
    if (end < 63) this.put(ac.code[0], ac.size[0]);
  }

  /** Añade filas RGBA. Todas las franjas, salvo la última, deben tener un alto múltiplo de 8. */
  add(rgba, rows) {
    const { width, block } = this;
    if (this.rows % 8 || this.rows + rows > this.height) throw new Error('Franja fuera de lugar.');
    this.out = new Uint8Array(Math.ceil(width / 8) * Math.ceil(rows / 8) * 3 * 420 + 16);
    this.length = 0;
    for (let top = 0; top < rows; top += 8) {
      for (let left = 0; left < width; left += 8) {
        for (let component = 0; component < 3; component++) {
          const r = component === 0 ? 0.299 : component === 1 ? -0.168736 : 0.5;
          const g = component === 0 ? 0.587 : component === 1 ? -0.331264 : -0.418688;
          const b = component === 0 ? 0.114 : component === 1 ? 0.5 : -0.081312;
          const shift = component === 0 ? 128 : 0;
          for (let y = 0; y < 8; y++) {
            const line = Math.min(top + y, rows - 1) * width;
            for (let x = 0; x < 8; x++) {
              const p = (line + Math.min(left + x, width - 1)) * 4;
              block[y * 8 + x] = rgba[p] * r + rgba[p + 1] * g + rgba[p + 2] * b - shift;
            }
          }
          this.encode(component);
        }
      }
    }
    this.rows += rows;
    this.parts.push(this.out.slice(0, this.length));
    this.out = null;
  }

  finish() {
    if (this.rows !== this.height) throw new Error('Faltan franjas.');
    this.out = new Uint8Array(8);
    this.length = 0;
    if (this.pending) this.put((1 << (8 - this.pending)) - 1, 8 - this.pending);
    this.parts.push(this.out.slice(0, this.length), new Uint8Array([0xff, 0xd9]));
    return new Blob(this.parts, { type: 'image/jpeg' });
  }
}
