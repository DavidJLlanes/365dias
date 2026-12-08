/**
 * Terreno de luz · Estaciones
 * Suelo, árboles y partículas del paisaje. Todo se genera por código (sin texturas)
 * y cambia de estación según la posición en el año, con fundidos suaves entre ellas:
 *   invierno: escarcha, abetos nevados y nieve fina
 *   primavera: verdes tiernos, flores y pétalos a la deriva
 *   verano: verdes hondos, tierra dorada y polvo de luz que sube
 *   otoño: copas de óxido y hojas que caen
 * La animación va entera en los shaders: la CPU no toca nada por fotograma.
 */
import * as THREE from 'three';
import { GRID_WIDTH } from './layout.js?v=32';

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

/** La misma función en GLSL, para que suelo y partículas cambien igual que en JS. */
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
export function mixSeasons(weights, palette, target = new THREE.Color()) {
  target.setRGB(0, 0, 0);
  const tmp = new THREE.Color();
  weights.forEach((w, i) => {
    tmp.set(palette[i]);
    target.r += tmp.r * w;
    target.g += tmp.g * w;
    target.b += tmp.b * w;
  });
  return target;
}

/** Fondo y niebla: el invierno es más frío y oscuro, el verano algo más cálido y claro. */
export const SKY = ['#06080d', '#070a09', '#0e0c08', '#0b0807'];

/* Generador pseudoaleatorio con semilla: el paisaje es siempre el mismo */
function rng(seed) {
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

function createGround(rows) {
  const length = rows + 80;
  const geometry = new THREE.PlaneGeometry(90, length, 1, 1);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, 0, -(rows - 1) / 2);

  const material = new THREE.ShaderMaterial({
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uRows: { value: rows },
      uHalfGrid: { value: GRID_WIDTH / 2 + 0.25 }
    },
    vertexShader: /* glsl */`
      #include <fog_pars_vertex>
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vec4 mvPosition = viewMatrix * world;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */`
      #include <fog_pars_fragment>
      uniform float uRows;
      uniform float uHalfGrid;
      varying vec3 vWorld;
      ${SEASON_GLSL}
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p); vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
      }
      void main() {
        float phase = clamp(-vWorld.z / max(1.0, uRows - 1.0), 0.0, 1.0);
        vec4 w = seasonWeights(phase);
        vec3 winter = vec3(0.060, 0.072, 0.098);
        vec3 spring = vec3(0.046, 0.074, 0.050);
        vec3 summer = vec3(0.098, 0.082, 0.046);
        vec3 autumn = vec3(0.088, 0.054, 0.036);
        vec3 col = winter * w.x + spring * w.y + summer * w.z + autumn * w.w;

        // Textura suave del terreno
        float n = noise(vWorld.xz * 0.35) * 0.6 + noise(vWorld.xz * 1.7) * 0.4;
        col *= 0.8 + n * 0.4;

        // Escarcha en invierno: velos claros y suaves
        float frost = smoothstep(0.55, 0.9, noise(vWorld.xz * 2.6 + 3.0) * 0.7 + noise(vWorld.xz * 9.0) * 0.3) * w.x;
        col = mix(col, vec3(0.19, 0.22, 0.27), frost * 0.4);

        // Flores diminutas en primavera: puntos redondos dispersos
        vec2 cell = floor(vWorld.xz * 3.0);
        vec2 local = fract(vWorld.xz * 3.0) - 0.5 - (vec2(hash(cell + 3.1), hash(cell + 7.7)) - 0.5) * 0.6;
        float bloom = step(0.9, hash(cell + 17.0)) * (1.0 - smoothstep(0.05, 0.09, length(local))) * w.y;
        col = mix(col, vec3(0.42, 0.3, 0.34), bloom);

        // Tierra dorada en verano y hojarasca en otoño
        col += vec3(0.03, 0.022, 0.0) * smoothstep(0.4, 0.9, n) * w.z;
        col = mix(col, vec3(0.16, 0.07, 0.03), smoothstep(0.6, 0.9, noise(vWorld.xz * 2.2 + 9.0)) * w.w * 0.6);

        // Zócalo bajo los prismas: un poco más oscuro y liso, con un filo de luz
        float edge = abs(vWorld.x) - uHalfGrid;
        float plinth = 1.0 - smoothstep(-0.05, 0.05, edge);
        col = mix(col, col * 0.55, plinth);
        col += vec3(0.05) * (1.0 - smoothstep(0.0, 0.06, abs(edge)));

        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = -1;
  return mesh;
}

/* ------------------------------------------------------------------ Árboles */

const TREE_PALETTE = {
  conifer: ['#c9d3df', '#3f6a4a', '#2b4a33', '#41503a'],
  crown: ['#8b95a3', '#9fc58a', '#3f6b3a', '#c46a2c']
};
const BLOSSOM = new THREE.Color('#e8b9c8');

function createTrees(rows, count) {
  const rand = rng(365);
  const coniferGeo = new THREE.ConeGeometry(0.42, 1.5, 6, 1);
  coniferGeo.translate(0, 0.75, 0);
  const crownGeo = new THREE.IcosahedronGeometry(0.46, 0);
  crownGeo.scale(1, 1.2, 1);
  crownGeo.translate(0, 0.86, 0);
  const trunkGeo = new THREE.CylinderGeometry(0.05, 0.07, 0.5, 5, 1);
  trunkGeo.translate(0, 0.25, 0);

  const material = new THREE.MeshLambertMaterial({ flatShading: true, fog: true });
  const conifers = new THREE.InstancedMesh(coniferGeo, material, count);
  const crowns = new THREE.InstancedMesh(crownGeo, material, count);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: '#2a2018', fog: true }), count);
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
    // Más densos cerca del borde de la rejilla y cada vez más dispersos hacia fuera
    const x = side * (GRID_WIDTH / 2 + 0.9 + rand() ** 1.6 * 16);
    const z = 6 - rand() * (rows + 16);
    const phase = Math.min(1, Math.max(0, -z / (rows - 1)));
    const w = seasonWeights(phase);
    const isConifer = rand() < 0.22 + w[0] * 0.6;
    const size = 0.65 + rand() * 0.75;

    p.set(x, 0, z);
    q.setFromAxisAngle(up, rand() * Math.PI * 2);
    s.set(size, size * (0.85 + rand() * 0.4), size);
    m.compose(p, q, s);

    if (isConifer) {
      mixSeasons(w, TREE_PALETTE.conifer, color);
      conifers.setMatrixAt(nc, m);
      conifers.setColorAt(nc, color);
      nc++;
    } else {
      mixSeasons(w, TREE_PALETTE.crown, color);
      // Algunos árboles en flor en primavera; en invierno las copas se quedan casi sin color
      if (rand() < w[1] * 0.45) color.lerp(BLOSSOM, 0.65);
      color.offsetHSL(0, 0, (rand() - 0.5) * 0.06);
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
  }

  const group = new THREE.Group();
  group.add(conifers, crowns, trunks);
  return group;
}

/* ------------------------------------------------------------------ Partículas */

function createParticles(rows, count) {
  const rand = rng(2027);
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (rand() - 0.5) * 26;
    positions[i * 3 + 1] = rand() * 7;
    positions[i * 3 + 2] = 8 - rand() * (rows + 20);
    seeds[i * 4] = rand();
    seeds[i * 4 + 1] = rand();
    seeds[i * 4 + 2] = rand();
    seeds[i * 4 + 3] = rand();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uRows: { value: rows },
      uPixelRatio: { value: 1 },
      uScale: { value: 1 }
    },
    vertexShader: /* glsl */`
      uniform float uTime;
      uniform float uRows;
      uniform float uPixelRatio;
      uniform float uScale;
      attribute vec4 aSeed;
      varying vec4 vW;
      varying float vAlpha;
      varying float vAngle;
      ${SEASON_GLSL}
      void main() {
        float phase = clamp(-position.z / max(1.0, uRows - 1.0), 0.0, 1.0);
        vec4 w = seasonWeights(phase);
        vW = w;

        float H = 7.0;
        float t = uTime * (0.7 + aSeed.x * 0.6);
        // Nieve y hojas caen, los pétalos flotan, el polvo de luz sube
        float vy = -0.34 * w.x - 0.1 * w.y + 0.07 * w.z - 0.2 * w.w;
        float sway = 0.12 * w.x + 0.45 * w.y + 0.22 * w.z + 0.6 * w.w;
        vec3 p = position;
        p.y = mod(position.y + vy * t + aSeed.y * H, H);
        p.x += sin(t * (0.6 + aSeed.z) + aSeed.w * 6.28) * sway + w.y * sin(t * 0.13 + aSeed.z * 6.28) * 0.9;
        p.z += cos(t * (0.5 + aSeed.w) + aSeed.z * 6.28) * sway * 0.6;

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;

        float size = 0.05 * w.x + 0.07 * w.y + 0.045 * w.z + 0.11 * w.w;
        size *= 0.7 + aSeed.w * 0.6;
        gl_PointSize = size * uScale * uPixelRatio / max(0.5, -mv.z);

        // Aparece y desaparece en los extremos de su recorrido, y se apaga a lo lejos
        float edge = smoothstep(0.0, 0.8, p.y) * (1.0 - smoothstep(H - 1.4, H, p.y));
        float far = 1.0 - smoothstep(16.0, 30.0, -mv.z);
        float twinkle = mix(1.0, 0.55 + 0.45 * sin(uTime * 2.0 + aSeed.x * 40.0), w.z);
        vAlpha = edge * far * twinkle * (0.55 + 0.45 * aSeed.z);
        vAngle = aSeed.x * 6.28 + t * (0.6 * w.w + 0.25 * w.y) * (aSeed.y - 0.5) * 4.0;
      }
    `,
    fragmentShader: /* glsl */`
      varying vec4 vW;
      varying float vAlpha;
      varying float vAngle;
      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float c = cos(vAngle);
        float s = sin(vAngle);
        vec2 r = vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y);
        // Punto suave (nieve, polvo) o lámina alargada (pétalo, hoja)
        float dot_ = 1.0 - smoothstep(0.18, 0.5, length(uv));
        float leaf = 1.0 - smoothstep(0.32, 0.46, length(r * vec2(1.0, 2.1)));
        float shape = mix(dot_, leaf, clamp(vW.y + vW.w, 0.0, 1.0));
        vec3 col = vec3(0.86, 0.9, 1.0) * vW.x
                 + vec3(0.96, 0.8, 0.86) * vW.y
                 + vec3(1.0, 0.84, 0.5) * vW.z
                 + vec3(0.86, 0.42, 0.16) * vW.w;
        float a = shape * vAlpha;
        if (a < 0.01) discard;
        gl_FragColor = vec4(col, a);
        #include <colorspace_fragment>
      }
    `
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

/** Monta las capas de estación. `quality` 1 = completo, 0.5 = móvil justo. */
export function createSeasonLayers(rows, { quality = 1 } = {}) {
  const ground = createGround(rows);
  const trees = createTrees(rows, Math.round(420 * Math.max(0.6, quality)));
  const particles = createParticles(rows, 2200);
  const full = 2200;
  particles.geometry.setDrawRange(0, Math.round(full * quality));
  return {
    ground,
    trees,
    particles,
    setQuality(q) {
      particles.geometry.setDrawRange(0, Math.round(full * q));
    },
    setPixelRatio(pr, viewportHeight) {
      particles.material.uniforms.uPixelRatio.value = pr;
      particles.material.uniforms.uScale.value = viewportHeight;
    },
    update(time) {
      particles.material.uniforms.uTime.value = time;
    },
    dispose() {
      for (const o of [ground, particles]) {
        o.geometry.dispose();
        o.material.dispose();
      }
      trees.children.forEach((m) => {
        m.geometry.dispose();
        m.material.dispose();
      });
    }
  };
}
