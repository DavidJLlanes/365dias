import * as THREE from 'three';
import { GALLERY_CONFIG } from './config.js?v=42';

/**
 * Iluminación de museo: carril de techo, 365 proyectores de diseño y la luz que
 * cada uno proyecta en la pared.
 *
 * La mancha de luz de la pared NO es una textura pintada a mano: se calcula por
 * píxel en un shader a partir de la posición, la orientación y la apertura de
 * cada foco. El cono volumétrico usa exactamente la misma geometría, de modo que
 * foco, haz y mancha de la pared coinciden siempre al milímetro.
 */

const TWO_PI = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);

/** Geometría compartida por los focos, la luz de la pared y el haz volumétrico. */
export function getSpotlightRig() {
  const s = GALLERY_CONFIG.spotlights;
  const wallRadius = GALLERY_CONFIG.ringRadius + GALLERY_CONFIG.wallOffset;
  const railRadius = wallRadius - s.wallGap;
  const k = s.fixtureScale;
  const pivotY = s.railY - s.pivotDrop * k;

  // Dirección del haz en el espacio local del foco (+Z = hacia la pared)
  const aim = new THREE.Vector3(0, s.aimY - pivotY, s.wallGap).normalize();
  const lensOffset = s.lensOffset * k;

  return {
    count: GALLERY_CONFIG.totalDays,
    scale: k,
    wallRadius,
    railRadius,
    railY: s.railY,
    pivotY,
    aim,
    lensOffset,
    tanX: Math.tan(THREE.MathUtils.degToRad(s.beamHalfAngleX)),
    tanY: Math.tan(THREE.MathUtils.degToRad(s.beamHalfAngleY)),
    floorY: GALLERY_CONFIG.floorY
  };
}

/** Une geometrías (ya transformadas) en una sola, sin depender de los addons de three. */
function mergeGeometries(parts) {
  const positions = [];
  const normals = [];
  for (const part of parts) {
    const g = part.index ? part.toNonIndexed() : part;
    positions.push(...g.attributes.position.array);
    normals.push(...g.attributes.normal.array);
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return merged;
}

function place(geo, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0 } = {}, extra = null) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(1, 1, 1)
  );
  if (extra) m.premultiply(extra);
  geo.applyMatrix4(m);
  return geo;
}

/** Entorno reflejado (procedural) para que el negro satinado y el champán brillen. */
function createStudioEnvironment(renderer) {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0.0, '#d9d3c6');
  sky.addColorStop(0.42, '#9a958b');
  sky.addColorStop(0.5, '#5c5953');
  sky.addColorStop(1.0, '#1c1b19');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // Bandas cálidas que simulan las manchas de luz de la galería reflejadas
  for (let i = 0; i < 10; i++) {
    const x = (i + 0.5) * (w / 10);
    const g = ctx.createRadialGradient(x, h * 0.56, 2, x, h * 0.56, 26);
    g.addColorStop(0, 'rgba(255, 246, 224, 0.9)');
    g.addColorStop(1, 'rgba(255, 246, 224, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - 30, h * 0.56 - 30, 60, 60);
  }

  // Softbox cenital
  const top = ctx.createLinearGradient(0, 0, 0, h * 0.18);
  top.addColorStop(0, 'rgba(255, 252, 244, 1)');
  top.addColorStop(1, 'rgba(255, 252, 244, 0)');
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, w, h * 0.18);

  const tex = new THREE.CanvasTexture(canvas);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;

  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(tex).texture;
  pmrem.dispose();
  tex.dispose();
  return env;
}

/**
 * Construye el foco en su espacio local:
 *  - origen en el eje del carril, +Y arriba, +Z hacia la pared, X a lo largo del carril.
 * Devuelve una geometría por material.
 */
function buildFixtureGeometries(rig) {
  const s = GALLERY_CONFIG.spotlights;
  const headQuat = new THREE.Quaternion().setFromUnitVectors(UP, rig.aim);
  const headMatrix = new THREE.Matrix4().compose(
    new THREE.Vector3(0, -s.pivotDrop, 0),
    headQuat,
    new THREE.Vector3(1, 1, 1)
  );

  // --- Negro satinado: adaptador, tija, horquilla y cuerpo ---
  const black = [];

  // Adaptador al carril (cápsula alargada a lo largo del carril)
  black.push(place(new THREE.CapsuleGeometry(0.024, 0.1, 4, 12), { y: -0.026, rz: Math.PI / 2 }));
  // Tija
  black.push(place(new THREE.CylinderGeometry(0.0075, 0.0075, 0.08, 12), { y: -0.085 }));
  // Horquilla: puente superior y brazos laterales que abrazan el cuerpo
  const yokeTop = -0.125;
  const yokeHalf = 0.06;
  black.push(place(new THREE.BoxGeometry(yokeHalf * 2 + 0.012, 0.01, 0.026), { y: yokeTop }));
  black.push(place(new THREE.BoxGeometry(0.008, s.pivotDrop + yokeTop + 0.02, 0.026), {
    x: -yokeHalf,
    y: (yokeTop - s.pivotDrop) / 2 - 0.005
  }));
  black.push(place(new THREE.BoxGeometry(0.008, s.pivotDrop + yokeTop + 0.02, 0.026), {
    x: yokeHalf,
    y: (yokeTop - s.pivotDrop) / 2 - 0.005
  }));

  // Cuerpo torneado (perfil de revolución) con trasera redondeada y boca ligeramente abocinada
  const profile = [
    [0.0, -0.112],
    [0.036, -0.112],
    [0.043, -0.109],
    [0.0465, -0.103],
    [0.047, -0.096],
    [0.047, -0.03],
    [0.0445, -0.026],
    [0.0445, -0.018],
    [0.047, -0.014],
    [0.047, 0.07],
    [0.05, 0.096],
    [0.051, 0.112],
    [0.046, 0.114],
    [0.041, 0.1]
  ].map(([r, y]) => new THREE.Vector2(r, y));
  black.push(place(new THREE.LatheGeometry(profile, 32), {}, headMatrix));

  // --- Champán cepillado: aro frontal, anillo trasero y pomos de giro ---
  const champagne = [];
  champagne.push(place(new THREE.TorusGeometry(0.0485, 0.0034, 6, 40), { y: 0.113, rx: Math.PI / 2 }, headMatrix));
  champagne.push(place(new THREE.TorusGeometry(0.0462, 0.0022, 5, 40), { y: -0.022, rx: Math.PI / 2 }, headMatrix));
  champagne.push(place(new THREE.CylinderGeometry(0.0115, 0.0115, 0.008, 14), { x: -yokeHalf - 0.008, y: -s.pivotDrop, rz: Math.PI / 2 }));
  champagne.push(place(new THREE.CylinderGeometry(0.0115, 0.0115, 0.008, 14), { x: yokeHalf + 0.008, y: -s.pivotDrop, rz: Math.PI / 2 }));
  champagne.push(place(new THREE.CylinderGeometry(0.012, 0.012, 0.005, 14), { y: -0.0495 }));

  // --- Interior antideslumbrante (negro profundo) ---
  const baffle = [];
  baffle.push(place(new THREE.CylinderGeometry(0.041, 0.034, 0.045, 24, 1, true), { y: 0.078 }, headMatrix));

  // --- Lente cálida ---
  const lens = place(new THREE.CircleGeometry(0.033, 24), { y: s.lensOffset - 0.003, rx: -Math.PI / 2 }, headMatrix);
  const lensGlow = place(new THREE.CircleGeometry(0.07, 24), { y: 0.117, rx: -Math.PI / 2 }, headMatrix);

  // --- Versión ligera para los focos lejanos (unos pocos píxeles en pantalla) ---
  const lowBlack = mergeGeometries([
    place(new THREE.BoxGeometry(0.15, 0.048, 0.048), { y: -0.026 }),
    place(new THREE.CylinderGeometry(0.0075, 0.0075, 0.08, 4), { y: -0.085 }),
    place(new THREE.CylinderGeometry(0.048, 0.048, 0.226, 8), { y: 0.001 }, headMatrix)
  ]);
  const lowLens = place(new THREE.CircleGeometry(0.04, 8), { y: 0.116, rx: -Math.PI / 2 }, headMatrix);

  return {
    lowBlack,
    lowLens,
    black: mergeGeometries(black),
    champagne: mergeGeometries(champagne),
    baffle: mergeGeometries(baffle),
    lens,
    lensGlow
  };
}

function createLensGlowTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(255, 248, 228, 1)');
  g.addColorStop(0.42, 'rgba(255, 238, 205, 0.55)');
  g.addColorStop(0.7, 'rgba(255, 230, 190, 0.12)');
  g.addColorStop(1.0, 'rgba(255, 230, 190, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Carril de techo de perfil rectangular con ranura central. */
function buildTrack(rig) {
  const s = GALLERY_CONFIG.spotlights;
  const segs = 720;
  const halfW = s.trackWidth / 2;
  const h = s.trackHeight;
  const group = new THREE.Group();

  const mat = new THREE.MeshStandardMaterial({
    color: 0x151413,
    metalness: 0.55,
    roughness: 0.38,
    transparent: true
  });
  const slotMat = new THREE.MeshBasicMaterial({ color: 0x050505, transparent: true });

  const inner = new THREE.Mesh(new THREE.CylinderGeometry(rig.railRadius - halfW, rig.railRadius - halfW, h, segs, 1, true), mat);
  inner.material.side = THREE.DoubleSide;
  const outer = new THREE.Mesh(new THREE.CylinderGeometry(rig.railRadius + halfW, rig.railRadius + halfW, h, segs, 1, true), mat);
  inner.position.y = rig.railY + h / 2;
  outer.position.y = rig.railY + h / 2;

  const bottom = new THREE.Mesh(new THREE.RingGeometry(rig.railRadius - halfW, rig.railRadius + halfW, segs, 1), mat);
  bottom.rotation.x = Math.PI / 2;
  bottom.position.y = rig.railY;

  const slot = new THREE.Mesh(new THREE.RingGeometry(rig.railRadius - 0.006, rig.railRadius + 0.006, segs, 1), slotMat);
  slot.rotation.x = Math.PI / 2;
  slot.position.y = rig.railY - 0.0008;

  group.add(inner, outer, bottom, slot);
  return { group, materials: [mat, slotMat] };
}

const RIG_UNIFORM_GLSL = /* glsl */ `
  uniform float uCount;
  uniform float uRailRadius;
  uniform float uPivotY;
  uniform float uWallRadius;
  uniform float uFloorY;
  uniform vec2 uAim;        // (vertical, hacia la pared) en el espacio local del foco
  uniform float uLensOffset;
  uniform vec2 uTanHalf;    // tangente de la semiapertura (horizontal, vertical)
`;

/** Luz que cada foco proyecta sobre la pared, calculada por píxel. */
function buildWallWash(rig, intensity) {
  const s = GALLERY_CONFIG.spotlights;
  const uniforms = {
    uCount: { value: rig.count },
    uRailRadius: { value: rig.railRadius },
    uPivotY: { value: rig.pivotY },
    uWallRadius: { value: rig.wallRadius },
    uFloorY: { value: rig.floorY },
    uAim: { value: new THREE.Vector2(rig.aim.y, rig.aim.z) },
    uLensOffset: { value: rig.lensOffset },
    uTanHalf: { value: new THREE.Vector2(rig.tanX, rig.tanY) },
    uColor: { value: new THREE.Color(s.color) },
    uIntensity: { value: intensity },
    uOpacity: { value: 1 },
    uFogDensity: { value: 0 }
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${RIG_UNIFORM_GLSL}
      uniform vec3 uColor;
      uniform float uIntensity;
      uniform float uOpacity;
      uniform float uFogDensity;
      varying vec3 vWorld;

      const float TWO_PI = 6.28318530718;

      float spotAt(float idx, vec3 p, vec3 nOutP) {
        float a = idx / uCount * TWO_PI;
        vec3 nOut = vec3(sin(a), 0.0, -cos(a));
        vec3 tangent = vec3(cos(a), 0.0, sin(a));
        vec3 dir = normalize(nOut * uAim.y + vec3(0.0, uAim.x, 0.0));
        vec3 upB = normalize(cross(tangent, dir));
        vec3 origin = nOut * uRailRadius + vec3(0.0, uPivotY, 0.0) + dir * uLensOffset;

        vec3 L = p - origin;
        float along = dot(L, dir);
        if (along <= 0.0) return 0.0;

        vec2 t = vec2(dot(L, tangent), dot(L, upB)) / along;
        float e = length(t / uTanHalf);

        // Perfil del haz: centro suave, penumbra amplia y borde limpio
        float beam = 1.0 - smoothstep(0.45, 1.0, e);
        beam *= beam;
        beam *= 0.82 + 0.18 * (1.0 - smoothstep(0.0, 0.6, e));

        float dist2 = dot(L, L);
        float lambert = max(dot(normalize(L), nOutP), 0.0);
        // Caída con la distancia suavizada (evita un punto quemado justo encima del marco)
        return beam * lambert / (0.8 + dist2);
      }

      void main() {
        vec3 p = vWorld;
        float ang = atan(p.x, -p.z);
        if (ang < 0.0) ang += TWO_PI;
        float idx = floor(ang / TWO_PI * uCount + 0.5);
        vec3 nOutP = normalize(vec3(p.x, 0.0, p.z));

        float light = spotAt(idx, p, nOutP)
                    + spotAt(idx - 1.0, p, nOutP)
                    + spotAt(idx + 1.0, p, nOutP);

        // Leve desvanecido al pie del muro para fundirse con el zócalo
        light *= smoothstep(uFloorY, uFloorY + 0.9, p.y);

        float fogDepth = distance(cameraPosition, p);
        float fog = exp(-uFogDensity * uFogDensity * fogDepth * fogDepth);

        vec3 col = uColor * light * uIntensity * fog * uOpacity;
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });

  const height = rig.railY - rig.floorY;
  const geo = new THREE.CylinderGeometry(rig.wallRadius - 0.02, rig.wallRadius - 0.02, height, 1024, 1, true);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = rig.floorY + height / 2;
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;
  return { mesh, material: mat };
}

/** Haz volumétrico muy tenue: misma apertura que la luz de la pared. */
function buildBeamVolumes(rig, matrices) {
  const s = GALLERY_CONFIG.spotlights;
  const length = 9;
  const radial = 20;
  const rings = 6;
  const geo = new THREE.CylinderGeometry(1, 1, 1, radial, rings, true);
  const pos = geo.attributes.position;
  const along = new Float32Array(pos.count);
  const edgeScale = s.volumeEdge;
  for (let i = 0; i < pos.count; i++) {
    const u = 0.5 - pos.getY(i); // 0 en la lente, 1 al final
    const d = u * length;
    along[i] = d;
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setXYZ(i, x * (0.03 + d * rig.tanX * edgeScale), s.lensOffset + d, z * (0.03 + d * rig.tanY * edgeScale));
  }
  geo.setAttribute('aAlong', new THREE.BufferAttribute(along, 1));
  geo.computeVertexNormals();

  const headQuat = new THREE.Quaternion().setFromUnitVectors(UP, rig.aim);
  // En el espacio de la cabeza, Z local debe coincidir con el eje "vertical" del haz
  geo.applyMatrix4(new THREE.Matrix4().compose(
    new THREE.Vector3(0, -s.pivotDrop, 0),
    headQuat,
    new THREE.Vector3(1, 1, 1)
  ));

  const uniforms = {
    uWallRadius: { value: rig.wallRadius },
    uFloorY: { value: rig.floorY },
    uColor: { value: new THREE.Color(s.color) },
    uStrength: { value: s.volumeStrength },
    uOpacity: { value: 1 }
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute float aAlong;
      varying vec3 vWorld;
      varying vec3 vNormalW;
      varying float vAlong;
      void main() {
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vAlong = aAlong;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uWallRadius;
      uniform float uFloorY;
      uniform vec3 uColor;
      uniform float uStrength;
      uniform float uOpacity;
      varying vec3 vWorld;
      varying vec3 vNormalW;
      varying float vAlong;
      void main() {
        float r = length(vWorld.xz);
        if (r > uWallRadius - 0.02 || vWorld.y < uFloorY) discard;
        vec3 V = normalize(cameraPosition - vWorld);
        float facing = abs(dot(normalize(vNormalW), V));
        float soft = pow(facing, 2.2);
        float nearLens = 1.0 - smoothstep(0.0, 1.6, vAlong);
        float nearWall = smoothstep(0.0, 0.35, uWallRadius - r);
        float a = soft * (0.3 + 0.7 * nearLens) * nearWall * uStrength * uOpacity;
        gl_FragColor = vec4(uColor * a, 1.0);
      }
    `
  });

  const mesh = new THREE.InstancedMesh(geo, mat, matrices.length);
  matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
  mesh.instanceMatrix.needsUpdate = true;
  mesh.renderOrder = 4;
  mesh.frustumCulled = false;
  return { mesh, material: mat };
}

/**
 * Crea todo el sistema de iluminación y devuelve un controlador para la escena.
 */
export function createGallerySpotlights(scene, renderer, options = {}) {
  const s = GALLERY_CONFIG.spotlights;
  const rig = getSpotlightRig();
  const env = createStudioEnvironment(renderer);

  const blackMat = new THREE.MeshStandardMaterial({
    color: 0x121212,
    metalness: 0.62,
    roughness: 0.34,
    envMap: env,
    envMapIntensity: 0.9,
    side: THREE.DoubleSide,
    transparent: true
  });
  const champagneMat = new THREE.MeshStandardMaterial({
    color: 0xd6bf8e,
    metalness: 1.0,
    roughness: 0.28,
    envMap: env,
    envMapIntensity: 1.25,
    transparent: true
  });
  const baffleMat = new THREE.MeshBasicMaterial({ color: 0x070707, side: THREE.DoubleSide, transparent: true });
  const lensMat = new THREE.MeshBasicMaterial({ color: 0xfff4dc, transparent: true });
  const lensGlowMat = new THREE.MeshBasicMaterial({
    map: createLensGlowTexture(),
    color: 0xfff0d2,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });

  const geos = buildFixtureGeometries(rig);

  // Matrices de cada foco (giro alrededor de Y para mirar a su cuadro)
  const matrices = [];
  const dummy = new THREE.Object3D();
  for (let i = 0; i < rig.count; i++) {
    const a = (i / rig.count) * TWO_PI;
    dummy.position.set(rig.railRadius * Math.sin(a), rig.railY, -rig.railRadius * Math.cos(a));
    dummy.rotation.set(0, Math.PI - a, 0);
    dummy.scale.setScalar(rig.scale);
    dummy.updateMatrix();
    matrices.push(dummy.matrix.clone());
  }

  // Nivel de detalle: sólo los focos cercanos usan el modelo completo
  const nearCapacity = s.detailedRange * 2 + 1;
  const instanced = (geo, mat, capacity, order = 0) => {
    const mesh = new THREE.InstancedMesh(geo, mat, capacity);
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    return mesh;
  };
  const nearMeshes = [
    instanced(geos.black, blackMat, nearCapacity),
    instanced(geos.champagne, champagneMat, nearCapacity),
    instanced(geos.baffle, baffleMat, nearCapacity),
    instanced(geos.lens, lensMat, nearCapacity),
    instanced(geos.lensGlow, lensGlowMat, nearCapacity, 6)
  ];
  const farMeshes = [
    instanced(geos.lowBlack, blackMat, rig.count),
    instanced(geos.lowLens, lensMat, rig.count)
  ];

  const fixtureGroup = new THREE.Group();
  fixtureGroup.add(...nearMeshes, ...farMeshes);

  let lodCenter = null;
  const applyLod = (center) => {
    if (center === lodCenter) return;
    lodCenter = center;
    let near = 0;
    let far = 0;
    for (let i = 0; i < rig.count; i++) {
      let d = Math.abs(i - center);
      d = Math.min(d, rig.count - d);
      const isNear = center >= 0 && d <= s.detailedRange;
      if (isNear) {
        for (const m of nearMeshes) m.setMatrixAt(near, matrices[i]);
        near++;
      } else {
        for (const m of farMeshes) m.setMatrixAt(far, matrices[i]);
        far++;
      }
    }
    for (const m of nearMeshes) {
      m.count = near;
      m.instanceMatrix.needsUpdate = true;
    }
    for (const m of farMeshes) {
      m.count = far;
      m.instanceMatrix.needsUpdate = true;
    }
  };
  applyLod(-1);

  const track = buildTrack(rig);
  const wash = buildWallWash(rig, s.wallIntensity * (options.wallIntensityScale ?? 1));
  const volumes = buildBeamVolumes(rig, matrices);

  scene.add(track.group, fixtureGroup, wash.mesh, volumes.mesh);

  const fadeMaterials = [
    { mat: blackMat, base: 1 },
    { mat: champagneMat, base: 1 },
    { mat: baffleMat, base: 1 },
    { mat: lensMat, base: 1 },
    { mat: lensGlowMat, base: 0.85 },
    ...track.materials.map((mat) => ({ mat, base: 1 }))
  ];
  const groups = [track.group, fixtureGroup, wash.mesh, volumes.mesh];

  return {
    rig,
    setLight(color) {
      wash.material.uniforms.uColor.value.copy(color);
      volumes.material.uniforms.uColor.value.copy(color);
    },
    /**
     * fade: 1 = sala visible, 0 = oculto (vista cenital).
     * camPos: posición de la cámara, para elegir qué focos se dibujan con todo detalle.
     */
    update(fade, fogDensity, camPos) {
      const visible = fade > 0.01;
      for (const g of groups) g.visible = visible;
      if (!visible) return;

      if (camPos) {
        const r = Math.hypot(camPos.x, camPos.z);
        if (r < rig.railRadius - s.detailedDistance) {
          applyLod(-1);
        } else {
          let ang = Math.atan2(camPos.x, -camPos.z);
          if (ang < 0) ang += TWO_PI;
          applyLod(Math.round((ang / TWO_PI) * rig.count) % rig.count);
        }
      }
      for (const { mat, base } of fadeMaterials) {
        mat.opacity = base * fade;
        // Sólido opaco en la sala, transparente sólo durante el fundido
        const solid = fade > 0.995;
        if (mat.depthWrite !== solid && mat !== lensGlowMat) mat.depthWrite = solid;
      }
      wash.material.uniforms.uOpacity.value = fade;
      wash.material.uniforms.uFogDensity.value = fogDensity;
      volumes.material.uniforms.uOpacity.value = fade;
    }
  };
}
