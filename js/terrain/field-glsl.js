/**
 * Terreno de luz · Cultivos (GLSL compartido)
 * Una parcela de campo vista desde un dron, pintada en el shader: surcos, cereal,
 * colza, trigo, rastrojo, tierra arada y nieve. La usan las parcelas de los días
 * y el campo que rodea la rejilla, así todo el paisaje habla el mismo idioma.
 *
 * Necesita NOISE_GLSL (trHash, trNoise, trFbm) y uTime ya declarados.
 * Colores en espacio lineal.
 */

export const FIELD_GLSL = /* glsl */`
  const vec3 F_SOIL = vec3(0.16, 0.1, 0.055);
  const vec3 F_SOIL_DARK = vec3(0.075, 0.048, 0.028);
  const vec3 F_SNOW = vec3(0.78, 0.81, 0.86);
  const vec3 F_SPROUT = vec3(0.11, 0.23, 0.035);
  const vec3 F_GRASS = vec3(0.085, 0.17, 0.04);
  const vec3 F_COLZA = vec3(0.72, 0.56, 0.02);
  const vec3 F_WHEAT = vec3(0.6, 0.43, 0.15);
  const vec3 F_STUBBLE = vec3(0.47, 0.37, 0.2);
  const vec3 F_DRY = vec3(0.3, 0.26, 0.12);

  /* Surcos: rayas paralelas con una dirección propia de cada parcela */
  float fieldRows(vec2 p, float seed, float freq) {
    float k = floor(seed * 4.0);
    float a = k < 1.0 ? 0.0 : (k < 2.0 ? 1.5708 : (k < 3.0 ? 0.42 : -0.42));
    vec2 d = vec2(cos(a), sin(a));
    float s = dot(p, d) * freq + trNoise(p * 0.9 + seed * 9.0) * 0.12;
    // Sin dientes de sierra: de lejos los surcos se funden en su tono medio
    float aa = 1.0 - smoothstep(0.06, 0.2, fwidth(s));
    return 0.5 + 0.5 * sin(s * 6.2832) * aa;
  }

  /*
   * Color de una parcela.
   *  p: posición en el mundo (xz), seed: 0..1 propio de la parcela,
   *  w: pesos de estación [invierno, primavera, verano, otoño].
   *  rough (salida): rugosidad del material.
   */
  vec3 fieldColor(vec2 p, float seed, vec4 w, out float rough) {
    float v = fract(seed * 7.13 + 0.17);
    float rows = fieldRows(p, seed, 4.5);
    float n = trFbm(p * 0.9 + seed * 13.0);
    float grain = (trNoise(p * 7.0) - 0.5) * 0.12;

    // Invierno: tierra con cereal de invierno apenas nacido y nieve en manchas
    vec3 win = mix(F_SOIL_DARK, F_SOIL, rows * 0.7 + n * 0.3);
    win = mix(win, F_SPROUT * 0.7, step(v, 0.45) * rows * 0.45);
    float snow = smoothstep(0.42, 0.7, n + seed * 0.1);
    snow *= 0.82 + rows * 0.18; // algo más de nieve en el fondo de los surcos
    win = mix(win, F_SNOW * (0.9 + grain), snow * 0.92);

    // Primavera: colza amarilla, cereal verde en hileras o prado
    vec3 spr;
    if (v < 0.22) spr = mix(F_COLZA * 0.8, F_COLZA, n) * (0.9 + grain);
    else if (v < 0.78) spr = mix(F_SOIL * 0.9, F_SPROUT * 1.15, 0.55 + 0.45 * rows);
    else spr = F_GRASS * (0.75 + n * 0.5);

    // Verano: trigo que ondula con el viento, rastrojo cosechado o hierba seca
    float wave = trFbm(p * 0.55 + vec2(uTime * 0.22, uTime * 0.08));
    vec3 sum;
    if (v < 0.55) sum = F_WHEAT * (0.82 + wave * 0.32 + grain * 0.6);
    else if (v < 0.85) sum = mix(F_STUBBLE * 0.78, F_STUBBLE, rows) * (0.92 + grain);
    else sum = F_DRY * (0.8 + n * 0.4);

    // Otoño: tierra recién arada, rastrojo o el verde que vuelve a nacer
    vec3 aut;
    if (v < 0.5) aut = mix(F_SOIL_DARK * 0.85, F_SOIL * 1.12, rows);
    else if (v < 0.8) aut = mix(F_STUBBLE * 0.55, F_STUBBLE * 0.75, rows) * (0.9 + n * 0.2);
    else aut = mix(F_SOIL, F_SPROUT, 0.45 * rows + 0.2);

    vec3 col = win * w.x + spr * w.y + sum * w.z + aut * w.w;
    col *= 1.0 + grain * 0.5;
    rough = mix(0.93, 0.62, snow * w.x);
    return col;
  }
`;
