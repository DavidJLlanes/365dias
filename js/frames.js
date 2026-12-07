import * as THREE from 'three';
import { GALLERY_CONFIG } from './config.js?v=30';

/**
 * Marco de museo de 365Fotos.es
 *
 * Una sola geometría compartida por los 365 cuadros (una llamada de dibujo por cuadro):
 *   sombra suave sobre la pared · moldura lacada en grafito · fino filete de metal
 *   champán · passe-partout blanco roto con su bisel de alma blanca hacia la foto.
 * La luz se calcula en el shader con la misma dirección que los focos del techo,
 * así que el filete brilla arriba y la sombra cae hacia abajo, como en una sala real.
 */

// Tipos de pieza (atributo aKind)
const K_BODY = 0;     // moldura lacada
const K_METAL = 1;    // filete de metal
const K_MAT = 2;      // passe-partout
const K_BEVEL = 3;    // bisel del passe-partout (alma blanca)
const K_INNER = 4;    // pared interior de la moldura (en sombra)

export function getFrameMetrics() {
  const f = GALLERY_CONFIG.frame;
  const w = GALLERY_CONFIG.paintingWidth;
  const h = GALLERY_CONFIG.paintingHeight;
  return {
    outerWidth: w + 2 * (f.mat + f.moulding),
    outerHeight: h + 2 * (f.mat + f.moulding)
  };
}

/**
 * Construye la geometría como anillos de cuatro trapecios entre dos rectángulos
 * (semiancho, semialto, z). `facing`: +1 mira hacia fuera, -1 hacia dentro, 0 plano.
 */
function buildFrameGeometry() {
  const f = GALLERY_CONFIG.frame;
  const hw = GALLERY_CONFIG.paintingWidth / 2;
  const hh = GALLERY_CONFIG.paintingHeight / 2;

  const zArt = 0.006;                 // la foto
  const zMat = zArt + f.bevel;        // cara del passe-partout (bisel a 45°)
  const zFront = f.projection;        // cara delantera de la moldura
  const zBack = -GALLERY_CONFIG.wallOffset + 0.008;

  const matHalfW = hw + f.mat;
  const matHalfH = hh + f.mat;
  const outHalfW = matHalfW + f.moulding;
  const outHalfH = matHalfH + f.moulding;
  const edge = 0.007;                 // canto redondeado exterior

  const positions = [];
  const normals = [];
  const kinds = [];
  const uvs = [];

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const hint = new THREE.Vector3();

  const pushQuad = (p0, p1, p2, p3, kind, hintVec) => {
    a.subVectors(p1, p0);
    b.subVectors(p3, p0);
    n.crossVectors(a, b).normalize();
    if (n.dot(hintVec) < 0) n.negate();
    for (const p of [p0, p1, p2, p0, p2, p3]) {
      positions.push(p.x, p.y, p.z);
      normals.push(n.x, n.y, n.z);
      kinds.push(kind);
      uvs.push(0, 0);
    }
  };

  // Anillo entre el rectángulo A (z1) y el B (z2)
  const ring = (aw, ah, z1, bw, bh, z2, kind, facing) => {
    const A = [
      new THREE.Vector3(-aw, -ah, z1), new THREE.Vector3(aw, -ah, z1),
      new THREE.Vector3(aw, ah, z1), new THREE.Vector3(-aw, ah, z1)
    ];
    const B = [
      new THREE.Vector3(-bw, -bh, z2), new THREE.Vector3(bw, -bh, z2),
      new THREE.Vector3(bw, bh, z2), new THREE.Vector3(-bw, bh, z2)
    ];
    const sideDirs = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const [dx, dy] = sideDirs[i];
      hint.set(dx * facing, dy * facing, facing === 0 ? 1 : 0.6);
      pushQuad(A[i], A[j], B[j], B[i], kind, hint);
    }
  };

  // Moldura: costado exterior, canto, cara frontal, filete metálico e interior
  ring(outHalfW, outHalfH, zBack, outHalfW, outHalfH, zFront - edge, K_BODY, 1);
  ring(outHalfW, outHalfH, zFront - edge, outHalfW - edge, outHalfH - edge, zFront, K_BODY, 1);
  ring(outHalfW - edge, outHalfH - edge, zFront, matHalfW + f.lip, matHalfH + f.lip, zFront, K_BODY, 0);
  ring(matHalfW + f.lip, matHalfH + f.lip, zFront, matHalfW, matHalfH, zFront - f.lip, K_METAL, -1);
  ring(matHalfW, matHalfH, zFront - f.lip, matHalfW, matHalfH, zMat, K_INNER, -1);

  // Passe-partout y su bisel hacia la foto
  ring(matHalfW, matHalfH, zMat, hw + f.bevel, hh + f.bevel, zMat, K_MAT, 0);
  ring(hw + f.bevel, hh + f.bevel, zMat, hw, hh, zArt, K_BEVEL, -1);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('aKind', new THREE.Float32BufferAttribute(kinds, 1));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeBoundingSphere();
  return { geo, outHalfW, outHalfH };
}

function buildFrameMaterial() {
  const f = GALLERY_CONFIG.frame;
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uBody: { value: new THREE.Color(f.bodyColor) },
      uMetal: { value: new THREE.Color(f.metalColor) },
      uMat: { value: new THREE.Color(f.matColor) },
      uBevel: { value: new THREE.Color(f.bevelColor) },
      uLightColor: { value: new THREE.Color(GALLERY_CONFIG.spotlights.color) },
      uMatHalf: {
        value: new THREE.Vector2(GALLERY_CONFIG.paintingWidth / 2 + f.mat, GALLERY_CONFIG.paintingHeight / 2 + f.mat)
      }
    },
    vertexShader: /* glsl */ `
      attribute float aKind;
      varying float vKind;
      varying vec3 vWorldN;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      varying vec2 vUv;
      void main() {
        vKind = aKind;
        vUv = uv;
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uBody;
      uniform vec3 uMetal;
      uniform vec3 uMat;
      uniform vec3 uBevel;
      uniform vec3 uLightColor;
      uniform vec2 uMatHalf;
      varying float vKind;
      varying vec3 vWorldN;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      varying vec2 vUv;

      void main() {
        int kind = int(vKind + 0.5);

        vec3 N = normalize(vWorldN);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(cameraPosition - vWorldPos);
        // Los focos cuelgan delante y por encima de cada cuadro, hacia el centro de la sala
        vec2 inward = -normalize(vWorldPos.xz);
        vec3 L = normalize(vec3(inward.x * 0.62, 0.78, inward.y * 0.62));
        vec3 H = normalize(L + V);
        float ndl = max(dot(N, L), 0.0);
        float ndh = max(dot(N, H), 0.0);
        float fres = pow(1.0 - max(dot(N, V), 0.0), 4.0);

        vec3 col;
        if (kind == 1) {
          // Metal cepillado champán: reflejo nítido y un fondo cálido
          float spec = pow(ndh, 60.0) * 2.2 + pow(ndh, 12.0) * 0.35;
          col = uMetal * (0.32 + 0.7 * ndl) + uLightColor * spec + uMetal * fres * 0.6;
        } else if (kind == 0) {
          // Laca grafito satinada
          float spec = pow(ndh, 48.0) * 0.5 + fres * 0.08;
          col = uBody * (0.45 + 0.9 * ndl) + uLightColor * spec;
        } else if (kind == 4) {
          col = uBody * (0.25 + 0.5 * ndl);
        } else if (kind == 2) {
          // Passe-partout: la luz del foco cae desde arriba y muere suavemente hacia abajo
          float t = clamp(vLocalPos.y / uMatHalf.y * 0.5 + 0.5, 0.0, 1.0);
          float grad = mix(0.8, 1.0, smoothstep(0.0, 1.0, t));
          // Sombra que proyecta la moldura sobre el passe-partout (arriba y a los lados)
          float dEdge = min(uMatHalf.x - abs(vLocalPos.x), (uMatHalf.y - vLocalPos.y) * 0.8);
          float lip = mix(0.7, 1.0, smoothstep(0.0, 0.07, dEdge));
          col = uMat * grad * lip;
        } else {
          col = uBevel * (0.78 + 0.3 * ndl);
        }

        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `
  });
}

let shared = null;

/** Devuelve la geometría y el material compartidos por todos los marcos. */
export function getSharedFrame() {
  if (!shared) {
    const { geo, outHalfW, outHalfH } = buildFrameGeometry();
    shared = { geometry: geo, material: buildFrameMaterial(), outHalfW, outHalfH };
  }
  return shared;
}

/** Crea el marco (moldura, filete y passe-partout) de un cuadro. */
export function createFrameMesh() {
  const { geometry, material } = getSharedFrame();
  return new THREE.Mesh(geometry, material);
}

/**
 * Sombras suaves de todos los marcos sobre la pared, en una sola llamada de dibujo.
 * Se dibujan después de la luz de los focos (renderOrder 3) para oscurecerla de verdad.
 * `groups`: los grupos de cada cuadro (posición y giro sobre la pared).
 */
export function createFrameShadows(groups) {
  const f = GALLERY_CONFIG.frame;
  const { outHalfW, outHalfH } = getSharedFrame();
  const sx = outHalfW + f.shadowSpread;
  const sy = outHalfH + f.shadowSpread;
  const geo = new THREE.PlaneGeometry(sx * 2, sy * 2);
  // Entre la luz de la pared (0,02 delante del muro) y el marco
  geo.translate(0, -f.shadowDrop, -GALLERY_CONFIG.wallOffset + 0.03);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uHalf: { value: new THREE.Vector2(outHalfW, outHalfH) },
      uSoft: { value: f.shadowSpread },
      uDrop: { value: f.shadowDrop },
      uOpacity: { value: f.shadowOpacity }
    },
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main() {
        vP = position.xy;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec2 uHalf;
      uniform float uSoft;
      uniform float uDrop;
      uniform float uOpacity;
      varying vec2 vP;
      float sdBox(vec2 p, vec2 b) {
        vec2 d = abs(p) - b;
        return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
      }
      void main() {
        // Penumbra amplia que cae hacia abajo, más densa pegada al marco
        float d = sdBox(vP - vec2(0.0, -uDrop), uHalf);
        float s = 1.0 - smoothstep(-0.05, uSoft, d);
        s = s * s * (3.0 - 2.0 * s);
        gl_FragColor = vec4(0.0, 0.0, 0.0, s * uOpacity);
      }
    `
  });

  const mesh = new THREE.InstancedMesh(geo, mat, groups.length);
  groups.forEach((g, i) => {
    g.updateMatrix();
    mesh.setMatrixAt(i, g.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return mesh;
}
