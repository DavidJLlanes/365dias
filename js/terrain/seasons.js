/**
 * Terreno de luz · Estaciones
 * Suelo y árboles del paisaje, con materiales iluminados por el sol (sombras reales,
 * sombras de nubes y bruma). Todo se genera por código y cambia de estación según su
 * posición en el año, con fundidos suaves:
 *   invierno: nieve en el suelo y en las copas
 *   primavera: prado tierno y árboles en flor
 *   verano: hierba dorada y verdes hondos
 *   otoño: hojarasca y copas de óxido
 * Los árboles se mecen con el viento en la GPU.
 */
import * as THREE from 'three';
import { GRID_WIDTH } from './layout.js?v=33';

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

/* Generador pseudoaleatorio con semilla: el paisaje es siempre el mismo */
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

function createGround(rows, shared, patch) {
  const length = rows + 120;
  const geometry = new THREE.PlaneGeometry(140, length, 1, 1);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, 0, -(rows - 1) / 2);

  const material = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.92, metalness: 0 });
  patch(material, shared, {
    key: 'tr-ground',
    uniforms: { uRows: { value: rows }, uHalfGrid: { value: GRID_WIDTH / 2 + 0.3 } },
    fragmentHead: /* glsl */`
      uniform float uRows;
      uniform float uHalfGrid;
      ${SEASON_GLSL}
    `,
    fragmentColor: /* glsl */`
      {
        vec3 wp = vTrWorld;
        float phase = clamp(-wp.z / max(1.0, uRows - 1.0), 0.0, 1.0);
        vec4 w = seasonWeights(phase);
        float n = trFbm(wp.xz * 0.45);
        float fine = trNoise(wp.xz * 6.0);

        // Invierno: nieve con huellas de viento
        vec3 snow = mix(vec3(0.55, 0.6, 0.68), vec3(0.86, 0.89, 0.95), smoothstep(0.3, 0.75, n));
        // Primavera: prado con flores pequeñas
        vec3 meadow = mix(vec3(0.05, 0.11, 0.035), vec3(0.11, 0.2, 0.06), n);
        vec2 cell = floor(wp.xz * 3.2);
        vec2 local = fract(wp.xz * 3.2) - 0.5 - (vec2(trHash(cell + 3.1), trHash(cell + 7.7)) - 0.5) * 0.6;
        float flower = step(0.88, trHash(cell + 17.0)) * (1.0 - smoothstep(0.045, 0.075, length(local)));
        meadow = mix(meadow, mix(vec3(0.75, 0.55, 0.62), vec3(0.85, 0.82, 0.6), trHash(cell)), flower);
        // Verano: hierba seca y dorada
        vec3 straw = mix(vec3(0.2, 0.15, 0.06), vec3(0.36, 0.28, 0.11), n) * (0.85 + fine * 0.3);
        // Otoño: hojarasca
        vec3 litter = mix(vec3(0.14, 0.06, 0.025), vec3(0.32, 0.13, 0.04), smoothstep(0.35, 0.8, trFbm(wp.xz * 1.7 + 9.0)));

        vec3 col = snow * w.x + meadow * w.y + straw * w.z + litter * w.w;

        // Zócalo de piedra oscura bajo los prismas, con un filo claro
        float edge = abs(wp.x) - uHalfGrid;
        float plinth = 1.0 - smoothstep(-0.04, 0.04, edge);
        vec3 stone = vec3(0.045, 0.047, 0.05) * (0.85 + fine * 0.3);
        col = mix(col, stone, plinth);
        col += vec3(0.08) * (1.0 - smoothstep(0.0, 0.05, abs(edge)));
        diffuseColor.rgb = col;
      }
    `
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

/* ------------------------------------------------------------------ Árboles */

const TREE_PALETTE = {
  conifer: ['#304638', '#2f5a3a', '#244330', '#34442f'],
  crown: ['#5a5046', '#7fae63', '#2f5c2c', '#c0581e']
};
const BLOSSOM = new THREE.Color('#f0c2d2');

function treeMaterial(shared, patch, key, rows) {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, flatShading: true });
  patch(material, shared, {
    key,
    uniforms: { uRowsT: { value: rows } },
    vertexHead: /* glsl */`
      uniform float uTime;
      uniform float uWind;
      varying float vLocalY;
    `,
    vertexBegin: /* glsl */`
      vLocalY = position.y;
      #ifdef USE_INSTANCING
        vec2 base = instanceMatrix[3].xz;
      #else
        vec2 base = vec2(0.0);
      #endif
      // Vaivén con el viento: más arriba, más se mueve; ráfagas que recorren el paisaje
      float gust = 0.55 + 0.45 * sin(uTime * 0.7 + base.x * 0.21 + base.y * 0.13);
      float sway = sin(uTime * (1.4 + uWind) + base.x * 1.7 + base.y * 0.9) * (0.03 + uWind * 0.07) * gust;
      transformed.x += sway * position.y * position.y;
      transformed.z += sway * 0.4 * position.y * position.y;
    `,
    fragmentHead: /* glsl */`
      uniform float uRowsT;
      varying float vLocalY;
      ${SEASON_GLSL}
    `,
    fragmentColor: /* glsl */`
      {
        float phase = clamp(-vTrWorld.z / max(1.0, uRowsT - 1.0), 0.0, 1.0);
        vec4 w = seasonWeights(phase);
        // Nieve en la parte de arriba de las copas en invierno
        float cap = smoothstep(0.55, 0.95, vLocalY / 1.4 + trNoise(vTrWorld.xz * 9.0) * 0.3);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.84, 0.9), w.x * max(cap, 0.35));
      }
    `
  });
  return material;
}

function createTrees(rows, count, shared, patch) {
  const rand = rng(365);
  const coniferGeo = new THREE.ConeGeometry(0.42, 1.55, 7, 3);
  coniferGeo.translate(0, 0.8, 0);
  const crownGeo = new THREE.IcosahedronGeometry(0.46, 1);
  crownGeo.scale(1, 1.15, 1);
  crownGeo.translate(0, 0.9, 0);
  const trunkGeo = new THREE.CylinderGeometry(0.045, 0.07, 0.55, 6, 1);
  trunkGeo.translate(0, 0.27, 0);

  const coniferMat = treeMaterial(shared, patch, 'tr-conifer', rows);
  const crownMat = treeMaterial(shared, patch, 'tr-crown', rows);
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#2a1f17', roughness: 0.95 });
  patch(trunkMat, shared, { key: 'tr-trunk' });

  const conifers = new THREE.InstancedMesh(coniferGeo, coniferMat, count);
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, count);
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
  let nc = 0;
  let nr = 0;

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const color = new THREE.Color();
  const up = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < count; i++) {
    const side = rand() < 0.5 ? -1 : 1;
    // Bosquecillos: más densos cerca de la rejilla y cada vez más dispersos hacia fuera
    const x = side * (GRID_WIDTH / 2 + 1.0 + rand() ** 1.5 * 22);
    const z = 10 - rand() * (rows + 24);
    const phase = Math.min(1, Math.max(0, -z / (rows - 1)));
    const w = seasonWeights(phase);
    const isConifer = rand() < 0.25 + w[0] * 0.55;
    const size = 0.7 + rand() * 0.85;

    p.set(x, 0, z);
    q.setFromAxisAngle(up, rand() * Math.PI * 2);
    s.set(size, size * (0.85 + rand() * 0.45), size);
    m.compose(p, q, s);

    if (isConifer) {
      mixSeasons(w, TREE_PALETTE.conifer, color);
      color.offsetHSL(0, 0, (rand() - 0.5) * 0.05);
      conifers.setMatrixAt(nc, m);
      conifers.setColorAt(nc, color);
      nc++;
    } else {
      mixSeasons(w, TREE_PALETTE.crown, color);
      if (rand() < w[1] * 0.5) color.lerp(BLOSSOM, 0.7);
      if (w[3] > 0.3) color.offsetHSL((rand() - 0.5) * 0.05, 0, (rand() - 0.5) * 0.1);
      color.offsetHSL(0, 0, (rand() - 0.5) * 0.05);
      crowns.setMatrixAt(nr, m);
      crowns.setColorAt(nr, color);
      trunks.setMatrixAt(nr, m);
      nr++;
    }
  }
  conifers.count = nc;
  crowns.count = nr;
  trunks.count = nr;
  for (const mesh of [conifers, crowns, trunks]) {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  }

  const group = new THREE.Group();
  group.add(conifers, crowns, trunks);
  return group;
}

/** Suelo y árboles. `patch` es patchStandardMaterial de atmosphere.js. */
export function createSeasonLayers(rows, shared, patch) {
  const ground = createGround(rows, shared, patch);
  const trees = createTrees(rows, 520, shared, patch);
  return {
    ground,
    trees,
    dispose() {
      ground.geometry.dispose();
      ground.material.dispose();
      trees.children.forEach((mesh) => {
        mesh.geometry.dispose();
        mesh.material.dispose();
      });
    }
  };
}
