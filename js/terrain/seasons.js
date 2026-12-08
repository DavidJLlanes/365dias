/**
 * Terreno de luz · Estaciones y suelo
 * Pesos de estación (con fundidos suaves) y el suelo del "objeto": una losa de piedra
 * oscura bajo los prismas sobre un fondo casi negro. Lo que cambia con el año es la
 * superficie, no el decorado:
 *   invierno: escarcha y polvo de nieve con destellos
 *   primavera: piedra mojada con charcos que reflejan los prismas y ondas de lluvia
 *   verano: polvo dorado y seco
 *   otoño: hojas caídas sobre la piedra
 */
import * as THREE from 'three';
import { CELL_Z, GRID_WIDTH } from './layout.js?v=36';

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

export function createGround(rows, shared, patch) {
  const length = rows * CELL_Z + 160;
  const geometry = new THREE.PlaneGeometry(160, length, 1, 1);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, 0, -((rows - 1) * CELL_Z) / 2);

  // Transparente solo donde está mojado: deja ver el reflejo de los prismas
  const material = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.8, metalness: 0, transparent: true });
  const uniforms = {
    uLength: { value: (rows - 1) * CELL_Z },
    uHalfGrid: { value: GRID_WIDTH / 2 + 0.22 }
  };
  patch(material, shared, {
    key: 'tr-ground',
    uniforms,
    fragmentHead: /* glsl */`
      uniform float uLength;
      uniform float uHalfGrid;
      ${SEASON_GLSL}
      float trPuddle(vec2 p) {
        return smoothstep(0.42, 0.62, trFbm(p * 0.33 + 11.0));
      }
      float trLeaf(vec2 p, out vec3 tint) {
        vec2 cell = floor(p * 2.4);
        vec2 f = fract(p * 2.4) - 0.5;
        float h = trHash(cell + 41.0);
        float a = h * 6.283;
        vec2 r = mat2(cos(a), -sin(a), sin(a), cos(a)) * (f - (vec2(trHash(cell + 1.7), trHash(cell + 9.3)) - 0.5) * 0.5);
        float leaf = 1.0 - smoothstep(0.15, 0.19, length(r * vec2(1.0, 2.3)));
        tint = mix(vec3(0.42, 0.11, 0.03), vec3(0.55, 0.3, 0.05), trHash(cell + 5.0));
        return leaf * step(0.5, h);
      }
    `,
    fragmentColor: /* glsl */`
      {
        vec3 wp = vTrWorld;
        float phase = clamp(-wp.z / max(1.0, uLength), 0.0, 1.0);
        vec4 w = seasonWeights(phase);
        float n = trFbm(wp.xz * 0.6);
        float fine = trNoise(wp.xz * 7.0);

        // Fondo casi negro y losa de piedra bajo la rejilla, con un filo de luz
        float edge = abs(wp.x) - uHalfGrid;
        float slab = 1.0 - smoothstep(-0.02, 0.02, edge);
        vec3 floorCol = vec3(0.07, 0.072, 0.078) * (0.8 + n * 0.4);
        vec3 stone = vec3(0.16, 0.16, 0.165) * (0.85 + fine * 0.25 + n * 0.2);
        vec3 col = mix(floorCol, stone, slab);
        col += vec3(0.35) * (1.0 - smoothstep(0.0, 0.035, abs(edge)));

        // Invierno: escarcha y nieve fina en manchas
        float frost = smoothstep(0.45, 0.8, n + fine * 0.15) * w.x;
        col = mix(col, vec3(0.42, 0.45, 0.52), frost * 0.35);
        // Verano: polvo dorado
        col += vec3(0.03, 0.02, 0.005) * smoothstep(0.4, 0.9, n) * w.z;
        // Otoño: hojas caídas fuera de la losa (y alguna sobre ella)
        vec3 leafTint;
        float leaf = trLeaf(wp.xz, leafTint) * w.w * (1.0 - slab * 0.7);
        col = mix(col, leafTint * 0.6, leaf);

        // Mojado: más oscuro y transparente en los charcos (deja ver el reflejo)
        float puddle = trPuddle(wp.xz) * uWet;
        col *= 1.0 - uWet * 0.35;
        diffuseColor.rgb = col;
        diffuseColor.a = 1.0 - puddle * 0.72;
      }
    `,
    fragmentRoughness: /* glsl */`
      {
        vec3 wp = vTrWorld;
        float phase = clamp(-wp.z / max(1.0, uLength), 0.0, 1.0);
        vec4 w = seasonWeights(phase);
        float slab = 1.0 - smoothstep(-0.02, 0.02, abs(wp.x) - uHalfGrid);
        roughnessFactor = mix(0.85, 0.45, slab);
        roughnessFactor = mix(roughnessFactor, 0.35, w.x * smoothstep(0.45, 0.8, trFbm(wp.xz * 0.6)));
        roughnessFactor = mix(roughnessFactor, 0.08, uWet * (0.4 + 0.6 * trPuddle(wp.xz)));
      }
    `,
    fragmentEmissive: /* glsl */`
      {
        // Ondas de lluvia en los charcos y destellos de escarcha
        vec3 wp = vTrWorld;
        vec2 cell = floor(wp.xz * 1.6);
        vec2 f = fract(wp.xz * 1.6) - 0.5 - (vec2(trHash(cell), trHash(cell + 3.3)) - 0.5) * 0.6;
        float t = fract(uTime * 0.9 + trHash(cell + 7.1));
        float ring = (1.0 - smoothstep(0.0, 0.025, abs(length(f) - t * 0.45))) * (1.0 - t);
        totalEmissiveRadiance += uSunColor * ring * 0.18 * uWet * trPuddle(wp.xz);
        float phase = clamp(-wp.z / max(1.0, uLength), 0.0, 1.0);
        // Destellos de escarcha: pocos, solo donde hay nieve y cerca de la losa
        float frostMask = smoothstep(0.55, 0.85, trFbm(wp.xz * 0.6));
        float sparkle = step(0.997, trHash(floor(wp.xz * 26.0) + floor(uTime * 1.5)));
        totalEmissiveRadiance += vec3(0.6, 0.7, 0.9) * sparkle * frostMask * seasonWeights(phase).x * 0.3;
      }
    `
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.renderOrder = 1;
  return mesh;
}
