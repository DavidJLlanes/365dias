import * as THREE from 'three';
import { GALLERY_CONFIG as cfg } from './config.js?v=42';

// Luz local del visitante, estaciones del hemisferio norte. Las fotos mantienen su color.
export function roomLight(date) {
  const hour = date.getHours() + date.getMinutes() / 60;
  const sun = Math.cos((hour - 13) * Math.PI / 12);
  const day = THREE.MathUtils.smoothstep(sun, -0.3, 0.6);
  const tint = new THREE.Color(0xffdfbe).lerp(new THREE.Color(0xfffaf3), day);
  const season = Math.floor(((date.getMonth() + 1) % 12) / 3);
  const accent = [0xd3e5ff, 0xe6ffdb, 0xffefcf, 0xffbc8e][season];
  return tint.lerp(new THREE.Color(accent), 0.24).multiplyScalar(0.82 + day * 0.23);
}

// Una sola textura de 120 x 152 para toda la sala. Las celdas vacías son transparentes.
export function createReflections() {
  const canvas = document.createElement('canvas');
  canvas.width = 120;
  canvas.height = 152;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  const map = new THREE.CanvasTexture(canvas);
  map.flipY = false;
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = false;
  map.minFilter = THREE.LinearFilter;
  return {
    map,
    set(day, image) {
      const x = ((day - 1) % 20) * 6;
      const y = Math.floor((day - 1) / 20) * 8;
      ctx.clearRect(x, y, 6, 8);
      if (image) ctx.drawImage(image, x, y, 6, 8);
      map.needsUpdate = true;
    }
  };
}

// Reflejo del carril en el cristal. Se anula al mirar el cuadro de frente.
export function museumGlass(shader) {
  shader.vertexShader = 'varying vec3 vEye;\n' + shader.vertexShader.replace(
    '#include <project_vertex>',
    `#include <project_vertex>
    vEye = (cameraPosition - modelMatrix[3].xyz) * mat3(modelMatrix);`
  );
  shader.fragmentShader = 'varying vec3 vEye;\n' + shader.fragmentShader.replace(
    '#include <map_fragment>',
    `#include <map_fragment>
    #ifdef USE_MAP
      vec3 eye = normalize(vEye);
      float rim = smoothstep(0.05, 0.65, 1.0 - eye.z);
      float band = vMapUv.x + 0.24 * vMapUv.y - 0.58 - eye.x * 0.48;
      float gleam = exp(-band * band * 52.0);
      diffuseColor.rgb += vec3(1.0, 0.94, 0.82) * rim * (0.006 + 0.035 * gleam);
    #endif`
  );
}

export function createDust(rig) {
  const positions = [];
  for (let i = 0; i < rig.count; i++) {
    const angle = i * Math.PI * 2 / rig.count;
    for (let j = 0; j < 20; j++) {
      const drop = (0.14 + Math.random() * 0.76) * (rig.pivotY - cfg.spotlights.aimY);
      const radius = rig.railRadius + drop * rig.aim.z / -rig.aim.y - 0.16 - Math.random() * 0.24;
      const a = angle + (Math.random() - 0.5) * drop * rig.tanX / radius;
      positions.push(radius * Math.sin(a), rig.pivotY - drop, -radius * Math.cos(a));
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { time: { value: 0 }, tint: { value: new THREE.Color() } },
    vertexShader: `
      uniform float time;
      varying float strength;
      void main() {
        float phase = position.x * 3.7 + position.y * 19.2;
        vec3 p = position + 0.09 * vec3(sin(phase + time * 0.4), cos(phase + time * 0.6), sin(phase - time * 0.3));
        vec4 mv = modelViewMatrix * vec4(p, 1.);
        strength = (1. - smoothstep(5., 18., -mv.z)) * (0.09 + 0.065 * sin(phase + time));
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(19. / max(1., -mv.z), 1., 3.5);
      }`,
    fragmentShader: `
      uniform vec3 tint;
      varying float strength;
      void main() {
        gl_FragColor = vec4(tint, strength * (1. - smoothstep(0., 0.5, length(gl_PointCoord - 0.5))));
      }`
  });
  return new THREE.Points(geo, mat);
}
