/**
 * Terreno de luz · Árboles
 * A escala real, vistos desde un dron: hileras de chopos junto a los caminos, alguna
 * encina suelta en las lindes entre parcelas y sotos en las fincas de alrededor.
 * Dos InstancedMesh (copas y troncos). La copa cambia con la estación en la GPU:
 * los chopos brotan en primavera, amarillean en otoño y se quedan casi desnudos en
 * invierno; las encinas siguen verdes todo el año. El viento las mece un poco.
 */
import * as THREE from 'three';
import { CELL_X, CELL_Z, COLUMNS, GRID_WIDTH } from './layout.js?v=38';
import { SEASON_GLSL, rng } from './seasons.js?v=38';

const POPLAR = 1;
const OAK = 0;

function canopyGeometry() {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const pos = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Copa irregular: abultada arriba, algo plana abajo
    const lump = 1 + Math.sin(v.x * 5.1 + v.z * 3.7) * 0.08 + Math.sin(v.y * 6.3 + v.x * 2.1) * 0.07;
    v.multiplyScalar(lump);
    if (v.y < 0) v.y *= 0.65;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.translate(0, 1, 0);
  g.computeVertexNormals();
  return g;
}

/** Lista de árboles: { x, z, kind, r (radio de copa), h (alto de copa), t (tronco) } */
function plantTrees(rows) {
  const rand = rng(2027);
  const length = (rows - 1) * CELL_Z;
  const half = GRID_WIDTH / 2;
  const trees = [];

  // Hileras de chopos al otro lado de los caminos
  for (const side of [-1, 1]) {
    let z = 18;
    while (z > -length - 30) {
      z -= 0.32 + rand() * 0.2;
      if (rand() < 0.08) { z -= 1.5 + rand() * 3; continue; } // huecos en la hilera
      trees.push({ x: side * (half + 0.95 + rand() * 0.08), z, kind: POPLAR, r: 0.09 + rand() * 0.03, h: 0.32 + rand() * 0.1, t: 0.06 });
    }
  }

  // Alguna encina suelta en los cruces de los senderos entre parcelas
  for (let row = -1; row < rows; row++) {
    for (let c = 0; c <= COLUMNS; c++) {
      if (rand() > 0.07) continue;
      const x = -half + c * CELL_X - 0.08 + (rand() - 0.5) * 0.04;
      const z = -row * CELL_Z - CELL_Z / 2 + (rand() - 0.5) * 0.3;
      trees.push({ x, z, kind: OAK, r: 0.08 + rand() * 0.04, h: 0.08, t: 0.03 });
    }
  }

  // Sotos y árboles sueltos en las fincas de alrededor
  for (let i = 0; i < 170; i++) {
    const side = rand() < 0.5 ? -1 : 1;
    const cx = side * (half + 2 + Math.pow(rand(), 1.4) * 38);
    const cz = 20 - rand() * (length + 60);
    const n = 1 + Math.floor(rand() * rand() * 9);
    const kind = rand() < 0.35 ? POPLAR : OAK;
    for (let k = 0; k < n; k++) {
      const x = cx + (rand() - 0.5) * 0.9 * Math.sqrt(n);
      if (Math.abs(x) < half + 1.3) continue;
      const z = cz + (rand() - 0.5) * 0.9 * Math.sqrt(n);
      trees.push(kind === POPLAR
        ? { x, z, kind, r: 0.09 + rand() * 0.04, h: 0.3 + rand() * 0.12, t: 0.06 }
        : { x, z, kind, r: 0.09 + rand() * 0.07, h: 0.09 + rand() * 0.04, t: 0.03 });
    }
  }
  return trees;
}

export function createTrees(rows, shared, patch) {
  const trees = plantTrees(rows);
  const count = trees.length;
  const group = new THREE.Group();
  const uniforms = { uLength: { value: (rows - 1) * CELL_Z } };

  const aKind = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
  const aSeed = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
  const canopyGeo = canopyGeometry();
  canopyGeo.setAttribute('aKind', aKind);
  canopyGeo.setAttribute('aSeed', aSeed);

  const SEASON_VERTEX = /* glsl */`
    uniform float uLength;
    attribute float aKind;
    attribute float aSeed;
    varying float vKind;
    varying float vSeed;
    varying vec4 vSeason;
    ${SEASON_GLSL}
  `;
  // Copas: el chopo pierde la hoja en invierno (copa más rala y pequeña) y el viento las mece
  const CANOPY_BEGIN = /* glsl */`
    {
      vKind = aKind; vSeed = aSeed;
      float iz = instanceMatrix[3].z;
      vec4 w = seasonWeights(clamp(-iz / max(1.0, uLength), 0.0, 1.0));
      vSeason = w;
      float bare = aKind * (w.x * 0.9 + w.w * 0.15);
      transformed.xz *= 1.0 - bare * 0.45;
      transformed.y = mix(transformed.y, transformed.y * 0.85 + 0.15, bare * 0.4);
      float sway = sin(uTime * (1.1 + aSeed * 0.6) + aSeed * 30.0) * 0.06 * uWind * transformed.y;
      transformed.x += sway;
    }
  `;
  const canopyMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
  patch(canopyMat, shared, {
    key: 'tr-canopy',
    uniforms: { ...uniforms, uWind: shared.uWind },
    vertexHead: `${SEASON_VERTEX}\n uniform float uWind;\n uniform float uTime;`,
    vertexBegin: CANOPY_BEGIN,
    fragmentHead: /* glsl */`
      varying float vKind;
      varying float vSeed;
      varying vec4 vSeason;
    `,
    fragmentColor: /* glsl */`
      {
        vec4 w = vSeason;
        float leaf = trNoise(vTrWorld.xz * 60.0 + vTrWorld.y * 40.0);
        // Encina: verde oscuro todo el año
        vec3 oak = vec3(0.045, 0.075, 0.03) * (0.8 + vSeed * 0.4);
        // Chopo: ramas desnudas, brote tierno, verde pleno y amarillo de otoño
        vec3 poplar = vec3(0.13, 0.11, 0.09) * w.x
          + vec3(0.16, 0.3, 0.05) * w.y
          + vec3(0.08, 0.17, 0.035) * w.z
          + mix(vec3(0.6, 0.42, 0.05), vec3(0.42, 0.22, 0.04), vSeed) * w.w;
        vec3 col = mix(oak, poplar, vKind);
        col *= 0.7 + leaf * 0.5;
        // Escarcha en las copas en invierno
        col = mix(col, vec3(0.7, 0.73, 0.78), w.x * 0.25 * smoothstep(0.4, 1.0, vNormal.y));
        diffuseColor.rgb = col;
      }
    `
  });
  const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, count);

  const trunkGeo = new THREE.CylinderGeometry(0.12, 0.18, 1, 5, 1, true);
  trunkGeo.translate(0, 0.5, 0);
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#2a2219', roughness: 0.95 });
  patch(trunkMat, shared, { key: 'tr-trunk' });
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const rand = rng(77);
  trees.forEach((t, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * Math.PI * 2);
    p.set(t.x, t.t * 0.6, t.z);
    s.set(t.r, t.kind === POPLAR ? t.h / 2 : t.h, t.r);
    m.compose(p, q, s);
    canopies.setMatrixAt(i, m);
    p.set(t.x, 0, t.z);
    s.set(t.r * 0.25, t.t + (t.kind === POPLAR ? t.h * 0.3 : t.h * 0.5), t.r * 0.25);
    m.compose(p, q, s);
    trunks.setMatrixAt(i, m);
    aKind.setX(i, t.kind);
    aSeed.setX(i, rand());
  });

  for (const mesh of [canopies, trunks]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  canopies.receiveShadow = false;

  return {
    group,
    dispose() {
      canopyGeo.dispose();
      trunkGeo.dispose();
      canopyMat.dispose();
      trunkMat.dispose();
    }
  };
}
