// Posiciones de baja discrepancia para todo el año, independientes del orden de subida.
// Se reserva el centro para la marca y el borde inferior para «El Proyecto».
export function positions(year, total) {
  const result = [];
  for (let i = 1; result.length < total; i++) {
    const n = year * 1000 + i;
    const x = (n * 0.7548776662466927) % 1;
    const y = (n * 0.5698402909980532) % 1;
    if (Math.abs(x - 0.5) < 0.39 && Math.abs(y - 0.5) < 0.17) continue;
    result.push({
      x: 0.035 + x * 0.93, y: 0.05 + y * 0.85,
      phase: n * 2.4, depth: 0.65 + 0.32 * ((n * 0.618034) % 1)
    });
  }
  return result;
}

// El tono más frecuente, sin teñir las fotos en blanco y negro.
export function dominantHue(pixels) {
  const bins = new Uint16Array(12);
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const max = Math.max(r, g, b);
    const delta = max - Math.min(r, g, b);
    if (pixels[i + 3] < 128 || delta < 22 || max < 40) continue;
    const hue = max === r ? (g - b) / delta
      : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
    bins[(Math.round(hue * 2) + 12) % 12]++;
  }
  const peak = Math.max(...bins);
  return peak < 3 ? null : bins.indexOf(peak) * 30;
}

function makeGlow(hue) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const color = hue == null ? '215 25%' : hue + ' 90%';
  const glow = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  glow.addColorStop(0, '#fff');
  glow.addColorStop(0.13, '#fff');
  glow.addColorStop(0.22, 'hsl(' + color + ' 84% / 0.76)');
  glow.addColorStop(0.45, 'hsl(' + color + ' 75% / 0.22)');
  glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 64, 64);
  return canvas;
}

export class PhotoStars {
  constructor(year, total) {
    this.slots = positions(year, total);
    this.stars = new Map();
    this.glows = new Map();
    this.still = matchMedia('(prefers-reduced-motion: reduce)');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 12;
    this.sample = canvas.getContext('2d', { willReadFrequently: true });
  }

  sync(textures) {
    for (let day = 1; day <= this.slots.length; day++) {
      const url = textures.getImageUrlForDay(day);
      if (!url) this.stars.delete(day);
      else if (this.stars.get(day)?.url !== url) {
        this.stars.set(day, { ...this.slots[day - 1], url, hue: null, sampled: false });
      }
    }
  }

  // Reutiliza la imagen que la galería ya ha descargado.
  tint(day, image) {
    const star = this.stars.get(day);
    if (!star || star.sampled || !this.sample) return;
    star.sampled = true;
    try {
      this.sample.clearRect(0, 0, 12, 12);
      this.sample.drawImage(image, 0, 0, 12, 12);
      star.hue = dominantHue(this.sample.getImageData(0, 0, 12, 12).data);
    } catch {
      // Si no se pueden leer los píxeles, conserva el halo blanco.
      star.hue = null;
    }
  }

  draw(ctx, w, h, time, travel) {
    if (!this.stars.size) return;
    const base = Math.min(28, Math.max(19, Math.min(w, h) * 0.031));
    for (const star of this.stars.values()) {
      if (!this.glows.has(star.hue)) this.glows.set(star.hue, makeGlow(star.hue));
      const zoom = 1 / (1 - travel * star.depth);
      const x = w * (0.5 + (star.x - 0.5) * zoom);
      const y = h * (0.5 + (star.y - 0.5) * zoom);
      const pulse = this.still.matches ? 1 : 1 + 0.09 * Math.sin(time * 0.0016 + star.phase);
      const size = base * pulse * Math.sqrt(zoom);
      ctx.drawImage(this.glows.get(star.hue), x - size / 2, y - size / 2, size, size);
    }
  }
}
