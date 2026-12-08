/**
 * Terreno de luz · Estaciones y suelo
 * Pesos de estación (con fundidos suaves) y el campo que rodea las parcelas:
 * senderos de hierba, caminos de tierra y un mosaico de fincas hasta el horizonte.
 */
import * as THREE from 'three';
import { CELL_Z, GRID_WIDTH } from './layout.js?v=37';
import { FIELD_GLSL } from './field-glsl.js?v=37';

/* Centros de cada estación en la fase del año (0 = 1 de enero) y anchura del fundido */
const CENTERS = [0.04, 0.3, 0.56, 0.81];
const SPREAD = 0.085;

/** Pesos [invierno, primavera, verano, otoño] para una fase del año; suman 1. */
export function seasonWeights(phase) {
  const w = CENTERS.map((c) => {
    let d = Math.abs(phase - c);
    d = Math.min(d, 1 - d);
    return Math.exp(-(d * d) / (2 * SPREAD * SPREAD));
  });
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((v) => v / sum);
}

/** La misma función en GLSL. */
export const SEASON_GLSL = /* glsl */`
  vec4 seasonWeights(float p) {
    vec4 c = vec4(${CENTERS.map((c) => c.toFixed(3)).join(', ')});
    vec4 d = abs(vec4(p) - c);
    d = min(d, 1.0 - d);
    vec4 w = exp(-(d * d) / ${(2 * SPREAD * SPREAD).toFixed(5)});
    return w / (w.x + w.y + w.z + w.w);
  }
`;

/** Mezcla una paleta de 4 colores (uno por estación) con los pesos. */
const tmpColor = new THREE.Color();
export function mixSeasons(weights, palette, target = new THREE.Color()) {
  target.setRGB(0, 0, 0);
  weights.forEach((w, i) => {
    tmpColor.set(palette[i]);
    target.r += tmpColor.r * w;
    target.g += tmpColor.g * w;
    target.b += tmpColor.b * w;
  });
  return target;
}

/* Generador pseudoaleatorio con semilla */
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ Suelo */

/**
 * El campo alrededor y entre las parcelas: senderos de tierra con hierba entre los días,
 * un camino a cada lado de la rejilla y, más allá, un mosaico de fincas que llega hasta
 * la bruma del horizonte. Las fincas usan los mismos cultivos que los días.
 */
export function createGround(rows, shared, patch) {
  const length = rows * CELL_Z + 220;
  const geometry = new THREE.PlaneGeometry(220, length, 1, 1);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, 0, -((rows - 1) * CELL_Z) / 2);

  const material = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, metalness: 0 });
  const uniforms = {
    uLength: { value: (rows - 1) * CELL_Z },
    uHalfGrid: { value: GRID_WIDTH / 2 }
  };
  patch(material, shared, {
    key: 'tr-ground',
    uniforms,
    fragmentHead: /* glsl */`
      uniform float uLength;
      uniform float uHalfGrid;
      ${SEASON_GLSL}
      ${FIELD_GLSL}
      float trRough = 0.95;
      float trPuddle(vec2 p) { return smoothstep(0.5, 0.66, trFbm(p * 0.7 + 11.0)); }
      /* Camino de tierra a ambos lados de la rejilla (0 fuera, 1 dentro) */
      float trRoad(vec2 p) {
        float d = abs(abs(p.x) - (uHalfGrid + 0.55));
        return 1.0 - smoothstep(0.2, 0.26, d + trNoise(p * 3.0) * 0.03);
      }
    `,
    fragmentColor: /* glsl */`
      {
        vec2 p = vTrWorld.xz;
        float phase = clamp(-p.y / max(1.0, uLength), 0.0, 1.0);
        vec4 w = seasonWeights(phase);
        float n = trFbm(p * 0.8);
        float fine = trNoise(p * 30.0);

        // Hierba de linde (sendero entre parcelas y bordes): verde, seca en verano, nevada en invierno
        vec3 grass = F_GRASS * (0.8 + n * 0.4);
        grass = mix(grass, F_DRY * 0.9, w.z * 0.6);
        grass = mix(grass, F_DRY * 0.55 + F_GRASS * 0.35, w.x * 0.7);
        grass = mix(grass, F_GRASS * 0.7 + F_SOIL * 0.4, w.w * 0.5);
        grass = mix(grass, F_SNOW * (0.85 + fine * 0.1), w.x * smoothstep(0.45, 0.7, n) * 0.85);
        vec3 col = grass;

        // Mosaico de fincas fuera de la rejilla, con lindes de seto
        float outside = smoothstep(uHalfGrid + 0.85, uHalfGrid + 1.05, abs(p.x));
        vec2 warp = vec2(trNoise(p * 0.08), trNoise(p * 0.08 + 5.0)) * 2.4;
        vec2 size = vec2(3.4, 4.6);
        vec2 q = (p + warp) / size;
        vec2 id = floor(q);
        vec2 f = fract(q);
        float seed = trHash(id + 3.1);
        float rough;
        vec3 farm = fieldColor(p, seed, w, rough);
        farm *= 0.85 + trHash(id + 7.7) * 0.3;
        float border = min(min(f.x, 1.0 - f.x) * size.x, min(f.y, 1.0 - f.y) * size.y);
        float hedge = 1.0 - smoothstep(0.06, 0.14, border);
        vec3 hedgeCol = mix(F_GRASS * 0.55, F_SOIL_DARK, w.x * 0.6 + w.w * 0.3);
        farm = mix(farm, hedgeCol, hedge);
        col = mix(col, farm, outside);
        trRough = mix(0.95, rough, outside * (1.0 - hedge));

        // Camino de tierra con rodadas y charcos cuando llueve
        float road = trRoad(p);
        float ruts = 1.0 - smoothstep(0.02, 0.05, abs(abs(abs(p.x) - (uHalfGrid + 0.55)) - 0.09));
        vec3 dirt = vec3(0.3, 0.24, 0.16) * (0.85 + n * 0.25 + fine * 0.08) * (1.0 - ruts * 0.18);
        dirt = mix(dirt, F_SNOW * 0.9, w.x * smoothstep(0.35, 0.6, n) * 0.8);
        dirt *= 1.0 - uWet * 0.3;
        col = mix(col, dirt, road);
        float puddle = trPuddle(p) * uWet * road;
        col = mix(col, col * 0.45, puddle);
        trRough = mix(trRough, 0.95, road);
        trRough = mix(trRough, 0.06, puddle);

        diffuseColor.rgb = col;
      }
    `,
    fragmentRoughness: /* glsl */`
      roughnessFactor = trRough;
    `,
    fragmentEmissive: /* glsl */`
      {
        // Ondas de lluvia en los charcos del camino
        vec2 p = vTrWorld.xz;
        vec2 cell = floor(p * 3.0);
        vec2 f = fract(p * 3.0) - 0.5 - (vec2(trHash(cell), trHash(cell + 3.3)) - 0.5) * 0.6;
        float t = fract(uTime * 0.9 + trHash(cell + 7.1));
        float ring = (1.0 - smoothstep(0.0, 0.03, abs(length(f) - t * 0.45))) * (1.0 - t);
        totalEmissiveRadiance += uSunColor * ring * 0.12 * uWet * trPuddle(p) * trRoad(p);
      }
    `
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}
