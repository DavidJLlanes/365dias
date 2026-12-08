/**
 * Maqueta · Bloques
 * Los días del año en un único InstancedMesh, como una maqueta de arquitecto:
 *  - cada día con foto es un bloque de yeso con la copia de la foto en la tapa;
 *  - la altura sale de la luz de la foto, por "plantas" (más luz, más alto);
 *  - los días pasados sin foto son losetas bajas de madera de balsa;
 *  - los días futuros apenas asoman sobre la mesa.
 * La altura se anima en la CPU (365 números) y la textura de yeso es procedural.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { BLOCK_D, BLOCK_W, cellOf } from './layout.js?v=37';
import { ATLAS_SIZE, PAD, STRIDE_X, STRIDE_Y, ThumbAtlas } from './materials.js?v=37';

const FLOOR = 0.125; //       altura de una "planta"
const H_PENDING = 0.25; //    foto aún sin analizar
const H_EMPTY = 0.09; //      día pasado sin foto (balsa)
const H_FUTURE = 0.025; //    día que aún no ha llegado
const HOVER_LIFT = 0.09;
const INSET = 0.94; //        la copia ocupa el 94 % de la tapa (margen de yeso igual en proporción)

export function heightForLight(light) {
  const h = 0.25 + Math.pow(Math.min(1, Math.max(0, light)), 1.1) * 1.4;
  return Math.round(h / FLOOR) * FLOOR;
}

const easeOutBack = (k) => {
  const c1 = 0.9;
  const c3 = c1 + 1;
  const m = k - 1;
  return 1 + c3 * m * m * m + c1 * m * m;
};

export class BlockField {
  constructor(year, total) {
    this.year = year;
    this.total = total;
    this.atlas = new ThumbAtlas();

    this.pos = new Float32Array(total * 2);
    this.target = new Float32Array(total).fill(H_PENDING);
    this.from = new Float32Array(total).fill(0);
    this.cur = new Float32Array(total).fill(-1);
    this.t0 = new Float32Array(total).fill(-100);
    this.dur = new Float32Array(total).fill(1);
    this.extra = new Float32Array(total);

    const geometry = new RoundedBoxGeometry(BLOCK_W, 1, BLOCK_D, 2, 0.016);
    geometry.translate(0, 0.5, 0);
    this.aThumb = new THREE.InstancedBufferAttribute(new Float32Array(total * 3), 3);
    this.aKind = new THREE.InstancedBufferAttribute(new Float32Array(total), 1);
    const aDay = new THREE.InstancedBufferAttribute(new Float32Array(total), 1);
    this.aThumb.setUsage(THREE.DynamicDrawUsage);
    this.aKind.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aThumb', this.aThumb);
    geometry.setAttribute('aKind', this.aKind);
    geometry.setAttribute('aDay', aDay);

    this.uniforms = {
      uAtlas: { value: this.atlas.texture },
      uSelected: { value: -1 },
      uLift: { value: 0 },
      uPlaster: { value: new THREE.Color('#efebe4') },
      uBalsa: { value: new THREE.Color('#dcc6a2') }
    };
    const material = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.94, metalness: 0 });
    material.onBeforeCompile = (shader) => this.patch(shader);
    material.customProgramCacheKey = () => 'maqueta-blocks';

    this.mesh = new THREE.InstancedMesh(geometry, material, total);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const m = new THREE.Matrix4();
    for (let d = 1; d <= total; d++) {
      const i = d - 1;
      const { x, z } = cellOf(year, d);
      this.pos[i * 2] = x;
      this.pos[i * 2 + 1] = z;
      m.makeTranslation(x, 0, z);
      this.mesh.setMatrixAt(i, m);
      aDay.array[i] = d;
      const { cx, cy } = ThumbAtlas.cellOf(d);
      this.aThumb.array[i * 3] = cx;
      this.aThumb.array[i * 3 + 1] = cy;
    }

    this.box = new THREE.Box3();
    this.hit = new THREE.Vector3();
  }

  patch(shader) {
    Object.assign(shader.uniforms, this.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', /* glsl */`#include <common>
        attribute vec3 aThumb;
        attribute float aKind;
        attribute float aDay;
        varying vec3 vMqLocal;
        varying vec3 vMqNormal;
        varying vec3 vMqWorld;
        varying vec3 vMqThumb;
        varying float vMqKind;
        varying float vMqDay;`)
      .replace('#include <begin_vertex>', /* glsl */`#include <begin_vertex>
        vMqLocal = position;
        vMqNormal = normal;
        vMqThumb = aThumb;
        vMqKind = aKind;
        vMqDay = aDay;
        vMqWorld = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */`#include <common>
        uniform sampler2D uAtlas;
        uniform float uSelected;
        uniform float uLift;
        uniform vec3 uPlaster;
        uniform vec3 uBalsa;
        varying vec3 vMqLocal;
        varying vec3 vMqNormal;
        varying vec3 vMqWorld;
        varying vec3 vMqThumb;
        varying float vMqKind;
        varying float vMqDay;
        float mqHash(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }
        float mqNoise(vec3 x) {
          vec3 i = floor(x);
          vec3 f = fract(x);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(mqHash(i), mqHash(i + vec3(1, 0, 0)), f.x),
                         mix(mqHash(i + vec3(0, 1, 0)), mqHash(i + vec3(1, 1, 0)), f.x), f.y),
                     mix(mix(mqHash(i + vec3(0, 0, 1)), mqHash(i + vec3(1, 0, 1)), f.x),
                         mix(mqHash(i + vec3(0, 1, 1)), mqHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
        }`)
      .replace('#include <map_fragment>', /* glsl */`
        float mqPhoto = 0.0;
        {
          // Yeso: grano fino y alguna mancha muy suave, distinto en cada bloque
          float fine = mqNoise(vMqWorld * 46.0);
          float soft = mqNoise(vMqWorld * 7.0 + vMqDay * 3.7);
          vec3 plaster = uPlaster * (0.955 + 0.035 * fine + 0.03 * soft);
          // Balsa: veta larga a lo largo del bloque
          float vein = sin(vMqWorld.x * 70.0 + mqNoise(vMqWorld * vec3(4.0, 4.0, 0.6)) * 9.0);
          vec3 balsa = uBalsa * (0.9 + 0.07 * vein + 0.05 * fine);
          vec3 base = mix(plaster, balsa, vMqKind);

          // Copia de la foto en la tapa
          float top = step(0.5, vMqNormal.y) * step(0.999, vMqLocal.y);
          vec2 uvTop = vec2(vMqLocal.x / ${BLOCK_W.toFixed(4)} + 0.5, vMqLocal.z / ${BLOCK_D.toFixed(4)} + 0.5);
          vec2 q = (uvTop - 0.5) / ${INSET.toFixed(3)} + 0.5;
          vec2 edge = min(q, 1.0 - q);
          float fw = max(fwidth(q.x), fwidth(q.y)) * 1.2;
          float inside = smoothstep(0.0, fw, min(edge.x, edge.y));
          vec2 cell = vMqThumb.xy * vec2(${STRIDE_X}.0, ${STRIDE_Y}.0) + ${PAD}.0;
          vec2 auv = (cell + clamp(q, 0.0, 1.0) * vec2(${STRIDE_X - PAD * 2}.0, ${STRIDE_Y - PAD * 2}.0)) / ${ATLAS_SIZE}.0;
          vec3 photo = texture2D(uAtlas, auv).rgb;
          float sel = 1.0 - step(0.5, abs(vMqDay - uSelected));
          mqPhoto = top * inside * vMqThumb.z * (1.0 - sel * uLift);
          // Sombra finísima alrededor de la copia: se lee como papel apoyado en el yeso
          float rim = top * vMqThumb.z * (1.0 - inside) * (1.0 - smoothstep(0.0, fw * 3.0, -min(edge.x, edge.y)));
          base *= 1.0 - rim * 0.18 * (1.0 - sel * uLift);
          // Donde estaba la copia queda una huella apenas más clara
          base *= 1.0 + top * inside * vMqThumb.z * sel * uLift * 0.04;
          diffuseColor.rgb = mix(base, photo, mqPhoto);
        }`)
      .replace('#include <roughnessmap_fragment>', /* glsl */`#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.48, mqPhoto);
        roughnessFactor = mix(roughnessFactor, 0.78, vMqKind * (1.0 - mqPhoto));`);
  }

  /* ---------------------------------------------------------------- Estado de cada día */

  animateTo(i, h, t, delay = 0, dur = 0.9) {
    const now = this.cur[i] < 0 ? 0 : this.cur[i];
    if (Math.abs(this.target[i] - h) < 1e-4 && this.t0[i] > -50) return;
    this.from[i] = now;
    this.target[i] = h;
    // Si aún no le ha llegado la ola de la entrada, la espera
    this.t0[i] = Math.max(t + delay, this.t0[i] > t ? this.t0[i] : -Infinity);
    this.dur[i] = dur;
  }

  setLight(day, light, t) {
    const i = day - 1;
    this.aKind.array[i] = 0;
    this.aKind.needsUpdate = true;
    this.animateTo(i, heightForLight(light), t, 0.05 + Math.random() * 0.25, 1.1);
  }

  setThumb(day, image) {
    this.atlas.draw(day, image);
    this.aThumb.array[(day - 1) * 3 + 2] = 1;
    this.aThumb.needsUpdate = true;
  }

  markEmpty(day, isFuture, t) {
    const i = day - 1;
    this.aKind.array[i] = isFuture ? 0 : 1;
    this.aKind.needsUpdate = true;
    this.aThumb.array[i * 3 + 2] = 0;
    this.aThumb.needsUpdate = true;
    this.animateTo(i, isFuture ? H_FUTURE : H_EMPTY, t, 0, 0.6);
  }

  /** Al abrir: los bloques se levantan en ola desde la semana que se mira. */
  replayRise(t, row) {
    for (let d = 1; d <= this.total; d++) {
      const i = d - 1;
      const r = Math.abs(cellOf(this.year, d).row - row);
      this.from[i] = 0;
      this.cur[i] = 0;
      this.t0[i] = t + 0.25 + Math.min(r, 14) * 0.055 + (d % 7) * 0.018;
      this.dur[i] = 1.15;
    }
  }

  heightOf(day) {
    const i = day - 1;
    return Math.max(0.01, this.cur[i]) + this.extra[i];
  }

  topOf(day, out = new THREE.Vector3()) {
    const i = day - 1;
    return out.set(this.pos[i * 2], this.heightOf(day), this.pos[i * 2 + 1]);
  }

  /** Avanza las alturas. extraFor(día) devuelve el realce (ratón o latido). */
  update(t, hoverDay, hoverAmt, selected, pulse) {
    const arr = this.mesh.instanceMatrix.array;
    let dirty = false;
    for (let i = 0; i < this.total; i++) {
      const k = Math.min(1, Math.max(0, (t - this.t0[i]) / this.dur[i]));
      const h = k <= 0 ? this.from[i] : this.from[i] + (this.target[i] - this.from[i]) * easeOutBack(k);
      const day = i + 1;
      let extra = 0;
      if (day === hoverDay) extra += hoverAmt * HOVER_LIFT;
      if (day === selected) extra += pulse;
      const total = Math.max(0.006, h) + extra;
      if (Math.abs(arr[i * 16 + 5] - total) > 1e-5) {
        arr[i * 16 + 5] = total;
        dirty = true;
      }
      this.cur[i] = h;
      this.extra[i] = extra;
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Día bajo el rayo (caja exacta de cada bloque, sin recorrer triángulos). */
  pick(ray) {
    let best = null;
    let bestD = Infinity;
    for (let i = 0; i < this.total; i++) {
      const x = this.pos[i * 2];
      const z = this.pos[i * 2 + 1];
      const h = Math.max(0.03, this.cur[i] + this.extra[i]);
      this.box.min.set(x - BLOCK_W / 2, 0, z - BLOCK_D / 2);
      this.box.max.set(x + BLOCK_W / 2, h, z + BLOCK_D / 2);
      if (ray.intersectBox(this.box, this.hit)) {
        const d = this.hit.distanceToSquared(ray.origin);
        if (d < bestD) {
          bestD = d;
          best = i + 1;
        }
      }
    }
    return best;
  }

  dispose() {
    this.atlas.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
