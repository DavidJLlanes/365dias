/**
 * Terreno de luz · Tiempo
 * Partículas alrededor de lo que mira la cámara, con la intensidad de cada fenómeno
 * mezclada según la estación:
 *   nieve (copos con desenfoque cerca de la cámara), lluvia (trazos inclinados por el viento),
 *   pétalos y hojas (giran sobre sí mismos al caer), polen y polvo de luz (suben despacio).
 * Más los rayos de sol que atraviesan el aire en primavera y verano.
 * Todo se mueve en la GPU; la CPU solo cambia unos pocos uniformes por fotograma.
 */
import * as THREE from 'three';
import { rng } from './seasons.js?v=33';

const BOX = new THREE.Vector3(30, 11, 36);

/* Cada tipo: cantidad, velocidad de caída, vaivén, tamaño, color y forma */
const KINDS = {
  snow: { count: 1600, fall: 0.9, sway: 0.35, size: 0.075, color: '#eef3ff', shape: 0, spin: 0 },
  rain: { count: 1400, fall: 11, sway: 0.0, size: 0.5, color: '#b9c6d6', shape: 1, spin: 0 },
  petals: { count: 520, fall: 0.45, sway: 0.9, size: 0.12, color: '#f6cfdc', shape: 2, spin: 2.2 },
  pollen: { count: 700, fall: -0.16, sway: 0.4, size: 0.05, color: '#ffe3a1', shape: 3, spin: 0 },
  leaves: { count: 620, fall: 0.75, sway: 1.3, size: 0.17, color: '#d0682a', shape: 2, spin: 3.2 }
};

function createKind(name, spec, shared, seed) {
  const rand = rng(seed);
  const n = spec.count;
  const pos = new Float32Array(n * 3);
  const seeds = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = rand();
    pos[i * 3 + 1] = rand();
    pos[i * 3 + 2] = rand();
    seeds[i * 4] = rand();
    seeds[i * 4 + 1] = rand();
    seeds[i * 4 + 2] = rand();
    seeds[i * 4 + 3] = rand();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));

  const uniforms = {
    uTime: shared.uTime,
    uWind: shared.uWind,
    uSunColor: shared.uSunColor,
    uCenter: { value: new THREE.Vector3() },
    uBox: { value: BOX },
    uIntensity: { value: 0 },
    uPixelScale: { value: 800 },
    uFall: { value: spec.fall },
    uSway: { value: spec.sway },
    uSize: { value: spec.size },
    uSpin: { value: spec.spin },
    uColor: { value: new THREE.Color(spec.color) }
  };

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: spec.shape === 3 ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms,
    defines: { SHAPE: spec.shape },
    vertexShader: /* glsl */`
      uniform float uTime;
      uniform float uWind;
      uniform vec3 uCenter;
      uniform vec3 uBox;
      uniform float uPixelScale;
      uniform float uFall;
      uniform float uSway;
      uniform float uSize;
      uniform float uSpin;
      uniform float uIntensity;
      attribute vec4 aSeed;
      varying float vAlpha;
      varying float vAngle;
      varying float vFlip;
      varying float vSlant;
      void main() {
        float t = uTime;
        float speed = 0.75 + aSeed.x * 0.5;
        vec3 local = position * uBox;
        // Caída, viento y vaivén
        local.y -= uFall * speed * t;
        local.x += uWind * (0.6 + uFall * 0.12) * t * speed;
        local.x += sin(t * (0.7 + aSeed.z) + aSeed.w * 6.283) * uSway;
        local.z += cos(t * (0.5 + aSeed.y) + aSeed.z * 6.283) * uSway * 0.6;
        // Caja que acompaña a la cámara: lo que sale por un lado entra por el otro
        vec3 rel = mod(local - uCenter + uBox * 0.5, uBox) - uBox * 0.5;
        vec3 p = uCenter + rel;
        p.y = rel.y + uBox.y * 0.5;

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float size = uSize * (0.6 + aSeed.w * 0.8);
        gl_PointSize = size * uPixelScale / max(0.6, -mv.z);

        // Aparece y desaparece en los bordes de la caja y a lo lejos
        vec3 e = abs(rel) / (uBox * 0.5);
        float edge = (1.0 - smoothstep(0.75, 1.0, e.x)) * (1.0 - smoothstep(0.75, 1.0, e.z)) * (1.0 - smoothstep(0.85, 1.0, e.y));
        float far = 1.0 - smoothstep(20.0, 34.0, -mv.z);
        // Solo una parte de las partículas según la intensidad de la estación
        float on = step(aSeed.z, uIntensity);
        vAlpha = edge * far * on * (0.55 + 0.45 * aSeed.y);
        float spin = t * uSpin * (aSeed.x - 0.5) * 2.0 + aSeed.y * 6.283;
        vAngle = spin;
        vFlip = abs(cos(t * uSpin * 0.7 * (0.5 + aSeed.w) + aSeed.z * 6.283));
        vSlant = uWind * 0.06;
        #if SHAPE == 3
          vAlpha *= 0.5 + 0.5 * sin(t * 1.7 + aSeed.x * 40.0);
        #endif
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      uniform vec3 uSunColor;
      varying float vAlpha;
      varying float vAngle;
      varying float vFlip;
      varying float vSlant;
      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float a = 0.0;
        vec3 col = uColor * mix(vec3(1.0), uSunColor, 0.25);
        #if SHAPE == 0
          // Copo: disco suave
          a = 1.0 - smoothstep(0.12, 0.5, length(uv));
        #elif SHAPE == 1
          // Gota: trazo fino inclinado por el viento
          float x = uv.x + uv.y * vSlant;
          a = (1.0 - smoothstep(0.0, 0.035, abs(x))) * (1.0 - smoothstep(0.2, 0.5, abs(uv.y)));
          a *= 0.55;
        #elif SHAPE == 2
          // Pétalo u hoja: lámina que gira y se voltea; el envés más oscuro
          float c = cos(vAngle); float s = sin(vAngle);
          vec2 r = vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y);
          r.x /= max(0.18, vFlip);
          a = 1.0 - smoothstep(0.3, 0.42, length(r * vec2(1.0, 1.9)));
          col *= 0.7 + 0.3 * vFlip;
        #else
          // Polen y polvo de luz: punto brillante con halo
          float d = length(uv);
          a = (1.0 - smoothstep(0.0, 0.5, d)) * 0.6 + (1.0 - smoothstep(0.0, 0.12, d)) * 0.6;
        #endif
        a *= vAlpha;
        if (a < 0.01) discard;
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 8;
  points.visible = false;
  return { name, points, uniforms };
}

/* Rayos de sol: planos alargados, aditivos, en la dirección de la luz */
function createShafts(shared) {
  const count = 7;
  const geometry = new THREE.PlaneGeometry(1, 1, 1, 1);
  geometry.translate(0, 0.5, 0);
  const offsets = new Float32Array(count * 3);
  const rand = rng(77);
  for (let i = 0; i < count; i++) {
    offsets[i * 3] = (rand() - 0.5) * 18;
    offsets[i * 3 + 1] = (rand() - 0.5) * 22;
    offsets[i * 3 + 2] = rand();
  }
  const inst = new THREE.InstancedBufferGeometry().copy(geometry);
  inst.instanceCount = count;
  inst.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunColor: shared.uSunColor,
      uCenter: { value: new THREE.Vector3() },
      uIntensity: { value: 0 }
    },
    vertexShader: /* glsl */`
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uCenter;
      attribute vec3 aOffset;
      varying vec2 vUv;
      varying float vSeed;
      void main() {
        vUv = uv;
        vSeed = aOffset.z;
        vec3 dir = normalize(uSunDir);
        vec3 side = normalize(cross(dir, vec3(0.0, 0.0, 1.0)));
        float width = 0.8 + aOffset.z * 1.6;
        float len = 16.0;
        vec3 base = uCenter + vec3(aOffset.x + sin(uTime * 0.05 + aOffset.z * 6.0) * 1.5, 0.0, aOffset.y);
        vec3 p = base + side * (position.x * width) + dir * (position.y * len);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uSunColor;
      uniform float uIntensity;
      uniform float uTime;
      varying vec2 vUv;
      varying float vSeed;
      void main() {
        float across = 1.0 - smoothstep(0.0, 0.5, abs(vUv.x - 0.5));
        float along = smoothstep(0.0, 0.15, vUv.y) * (1.0 - smoothstep(0.35, 1.0, vUv.y));
        float breathe = 0.6 + 0.4 * sin(uTime * 0.35 + vSeed * 20.0);
        float a = across * across * along * breathe * uIntensity * 0.07;
        gl_FragColor = vec4(uSunColor * a, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  const mesh = new THREE.Mesh(inst, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 9;
  return { mesh, uniforms: material.uniforms };
}

export function createWeather(shared) {
  const kinds = Object.entries(KINDS).map(([name, spec], i) => createKind(name, spec, shared, 1000 + i * 17));
  const shafts = createShafts(shared);
  const group = new THREE.Group();
  kinds.forEach((k) => group.add(k.points));
  group.add(shafts.mesh);
  let quality = 1;

  return {
    group,
    setQuality(q) {
      quality = q;
    },
    setPixelScale(px) {
      kinds.forEach((k) => { k.uniforms.uPixelScale.value = px; });
    },
    /** intensities: { snow, rain, petals, pollen, leaves, shafts } de applyAtmosphere */
    update(center, intensities, reduce = 0) {
      for (const k of kinds) {
        const v = Math.min(1, (intensities[k.name] || 0) * quality) * (1 - reduce);
        k.uniforms.uIntensity.value = v;
        k.uniforms.uCenter.value.copy(center);
        k.points.visible = v > 0.01;
      }
      shafts.uniforms.uIntensity.value = (intensities.shafts || 0) * (1 - reduce * 0.5);
      shafts.uniforms.uCenter.value.copy(center);
      shafts.mesh.visible = shafts.uniforms.uIntensity.value > 0.01;
    },
    dispose() {
      kinds.forEach((k) => {
        k.points.geometry.dispose();
        k.points.material.dispose();
      });
      shafts.mesh.geometry.dispose();
      shafts.mesh.material.dispose();
    }
  };
}
