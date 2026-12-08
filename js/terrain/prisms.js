/**
 * Terreno de luz · Prismas
 * Los 365 días en un único InstancedMesh. Cada prisma es un bloque de resina mate:
 *  - la tapa es la miniatura de la foto (del atlas), como una copia brillante;
 *  - los laterales toman el tono de la foto y dejan pasar su luz, más hacia arriba;
 *  - la altura es el brillo de la foto.
 * En la GPU: crecen con un rebote corto, se elevan al pasar el ratón y el día elegido
 * se ilumina por dentro al tocarlo. Una copia invertida hace de reflejo en el suelo mojado.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { PRISM_D, PRISM_W, cellOf } from './layout.js?v=36';
import { ATLAS_SIZE, PAD, STRIDE_X, STRIDE_Y, ThumbAtlas } from './atlas.js?v=36';

const MIN_HEIGHT = 0.05;
const MAX_HEIGHT = 2.3;
const RISE_SECONDS = 1.25;
const BEVEL = 0.03;

export function heightForLight(light) {
  return 0.14 + Math.pow(light, 1.15) * (MAX_HEIGHT - 0.14);
}

const RISE_GLSL = /* glsl */`
  uniform float uTime;
  uniform float uRise;
  uniform float uSelected;
  uniform float uHover;
  uniform float uHoverAmt;
  uniform float uPulse;
  attribute float aLight;
  attribute float aT0;
  attribute float aFrom;
  attribute float aDay;
  attribute vec3 aThumb; // celda del atlas (x, y) y si tiene miniatura (z)
  float trRiseHeight(float target) {
    float k = clamp((uTime - aT0) / uRise, 0.0, 1.0);
    float c1 = 1.1;
    float km = k - 1.0;
    float e = 1.0 + (c1 + 1.0) * km * km * km + c1 * km * km;
    float h = mix(aFrom, target, e);
    float isSel = 1.0 - step(0.5, abs(aDay - uSelected));
    float isHover = 1.0 - step(0.5, abs(aDay - uHover));
    h += isHover * uHoverAmt * 0.12;
    h *= 1.0 + isSel * uPulse;
    return max(h, 0.02);
  }
`;
const RISE_APPLY = /* glsl */`
  {
    float target = instanceMatrix[1][1];
    float h = trRiseHeight(target);
    transformed.y *= h / max(target, 0.0001);
  }
`;

export class PrismField {
  constructor(year, total, shared, patch) {
    this.year = year;
    this.total = total;
    this.heights = new Float32Array(total + 1).fill(MIN_HEIGHT);
    this.atlas = new ThumbAtlas();

    const geometry = new RoundedBoxGeometry(PRISM_W, 1, PRISM_D, 2, BEVEL);
    geometry.translate(0, 0.5, 0);

    this.aLight = new THREE.InstancedBufferAttribute(new Float32Array(total), 1);
    this.aT0 = new THREE.InstancedBufferAttribute(new Float32Array(total).fill(-100), 1);
    this.aFrom = new THREE.InstancedBufferAttribute(new Float32Array(total).fill(MIN_HEIGHT), 1);
    this.aDay = new THREE.InstancedBufferAttribute(new Float32Array(total), 1);
    this.aThumb = new THREE.InstancedBufferAttribute(new Float32Array(total * 3), 3);
    for (const a of [this.aLight, this.aT0, this.aFrom, this.aThumb]) a.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aLight', this.aLight);
    geometry.setAttribute('aT0', this.aT0);
    geometry.setAttribute('aFrom', this.aFrom);
    geometry.setAttribute('aDay', this.aDay);
    geometry.setAttribute('aThumb', this.aThumb);
    this.geometry = geometry;

    this.uniforms = {
      uRise: { value: RISE_SECONDS },
      uSelected: { value: -1 },
      uFocus: { value: 0 },
      uHover: { value: -1 },
      uHoverAmt: { value: 0 },
      uPulse: { value: 0 },
      uGlow: { value: 0 },
      uAtlas: { value: this.atlas.texture },
      uMirror: { value: 0 }
    };

    const make = (key, mirror) => {
      const material = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.0 });
      patch(material, shared, {
        key,
        uniforms: this.uniforms,
        vertexHead: `${RISE_GLSL}\n varying float vLight; varying float vDay; varying float vTopness; varying vec3 vLocal; varying vec3 vThumb; varying float vUp;`,
        vertexBegin: `${RISE_APPLY}\n vLight = aLight; vDay = aDay; vTopness = position.y; vLocal = position; vThumb = aThumb; vUp = normal.y;`,
        fragmentHead: /* glsl */`
          uniform float uSelected;
          uniform float uFocus;
          uniform float uHover;
          uniform float uHoverAmt;
          uniform float uGlow;
          uniform float uMirror;
          uniform sampler2D uAtlas;
          varying float vLight;
          varying float vDay;
          varying float vTopness;
          varying vec3 vLocal;
          varying vec3 vThumb;
          varying float vUp;
          // Zona plana de la tapa (sin el bisel) en coordenadas de imagen 0..1
          vec2 trTopUv() {
            vec2 half_ = vec2(${(PRISM_W / 2 - BEVEL).toFixed(4)}, ${(PRISM_D / 2 - BEVEL).toFixed(4)});
            return vec2(vLocal.x / half_.x, vLocal.z / half_.y) * 0.5 + 0.5;
          }
          float trTopMask() {
            vec2 uv = trTopUv();
            float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
            return inside * step(0.9, vUp) * step(0.995, vTopness) * vThumb.z;
          }
          vec3 trThumb() {
            vec2 uv = clamp(trTopUv(), 0.0, 1.0);
            vec2 px = vThumb.xy * vec2(${STRIDE_X}.0, ${STRIDE_Y}.0) + ${PAD}.0 + uv * vec2(${STRIDE_X - PAD * 2}.0, ${STRIDE_Y - PAD * 2}.0);
            return texture2D(uAtlas, px / ${ATLAS_SIZE}.0).rgb;
          }
        `,
        fragmentColor: /* glsl */`
          {
            float isSel = 1.0 - step(0.5, abs(vDay - uSelected));
            float top = trTopMask();
            vec3 resin = diffuseColor.rgb * (0.55 + 0.45 * smoothstep(0.0, 0.8, vTopness));
            diffuseColor.rgb = mix(resin, trThumb(), top);
            diffuseColor.rgb *= mix(1.0, mix(0.35, 1.05, isSel), uFocus);
            diffuseColor.rgb *= 1.0 - uMirror * 0.55;
          }
        `,
        fragmentRoughness: /* glsl */`
          // La tapa es una copia satinada; los lados, resina mate (más brillante si llueve)
          roughnessFactor = mix(0.62, 0.32, trTopMask());
          roughnessFactor = mix(roughnessFactor, 0.18, uWet * 0.8);
        `,
        fragmentEmissive: /* glsl */`
          {
            float isSel = 1.0 - step(0.5, abs(vDay - uSelected));
            float isHover = 1.0 - step(0.5, abs(vDay - uHover));
            float top = trTopMask();
            // La luz de la foto atraviesa la resina: más fuerte arriba y en los días luminosos
            float through = pow(vLight, 2.2) * 0.42 * smoothstep(0.1, 1.0, vTopness) * (1.0 - top);
            float focus = mix(1.0, mix(0.25, 1.3, isSel), uFocus);
            totalEmissiveRadiance += diffuseColor.rgb * through * focus;
            // La miniatura se ve en la penumbra: tiene algo de luz propia
            totalEmissiveRadiance += diffuseColor.rgb * top * 0.5 * focus;
            totalEmissiveRadiance += diffuseColor.rgb * isHover * uHoverAmt * 0.3;
            // Destello del día elegido al tocarlo
            totalEmissiveRadiance += vec3(1.0, 0.92, 0.8) * isSel * uGlow * (0.35 + 0.65 * vTopness);
            totalEmissiveRadiance *= 1.0 - uMirror * 0.6;
          }
        `
      });
      material.userData.mirror = mirror;
      return material;
    };

    this.material = make('tr-prism', false);
    this.mesh = new THREE.InstancedMesh(geometry, this.material, total);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 0;

    // Reflejo en el suelo mojado: la misma rejilla invertida bajo el suelo
    this.mirrorUniforms = { ...this.uniforms, uMirror: { value: 1 } };
    const mirrorMat = make('tr-prism-mirror', true);
    const prevCompile = mirrorMat.onBeforeCompile;
    mirrorMat.onBeforeCompile = (shader, r) => {
      prevCompile(shader, r);
      shader.uniforms.uMirror = this.mirrorUniforms.uMirror;
    };
    this.mirror = new THREE.InstancedMesh(geometry, mirrorMat, total);
    this.mirror.instanceMatrix = this.mesh.instanceMatrix;
    this.mirror.frustumCulled = false;
    this.mirror.scale.y = -1;
    this.mirror.renderOrder = -1;
    this.mirror.visible = false;

    // Sombra con la misma animación de altura
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    depth.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { uTime: shared.uTime }, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${RISE_GLSL}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n${RISE_APPLY}`);
    };
    depth.customProgramCacheKey = () => 'tr-prism-depth';
    this.mesh.customDepthMaterial = depth;
    this.depthMaterial = depth;

    const color = new THREE.Color('#3a3d42');
    this.matrix = new THREE.Matrix4();
    this.cells = [];
    for (let day = 1; day <= total; day++) {
      const cell = cellOf(year, day);
      this.cells[day] = cell;
      this.aDay.setX(day - 1, day);
      const { cx, cy } = ThumbAtlas.cellOf(day);
      this.aThumb.setXYZ(day - 1, cx, cy, 0);
      this.setMatrix(day, MIN_HEIGHT);
      this.mesh.setColorAt(day - 1, color);
    }
    this.mirror.instanceColor = this.mesh.instanceColor;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor.needsUpdate = true;
  }

  setMatrix(day, height) {
    const { x, z } = this.cells[day];
    this.matrix.makeScale(1, height, 1);
    this.matrix.setPosition(x, 0, z);
    this.mesh.setMatrixAt(day - 1, this.matrix);
    this.heights[day] = height;
  }

  markEmpty(day, isFuture) {
    this.mesh.setColorAt(day - 1, new THREE.Color(isFuture ? '#26282c' : '#3a3d42'));
    this.mesh.instanceColor.needsUpdate = true;
  }

  /** Pinta la miniatura del día en el atlas y la activa en su tapa. */
  setThumb(day, image) {
    this.atlas.draw(day, image);
    this.aThumb.setZ(day - 1, 1);
    this.aThumb.needsUpdate = true;
  }

  setLight(day, { light, color }, startTime) {
    if (day < 1 || day > this.total) return;
    const i = day - 1;
    const c = new THREE.Color().setRGB(color[0] / 255, color[1] / 255, color[2] / 255, THREE.SRGBColorSpace);
    const hsl = {};
    c.getHSL(hsl);
    c.setHSL(hsl.h, Math.min(0.42, hsl.s), 0.06 + light * 0.56, THREE.SRGBColorSpace);
    this.mesh.setColorAt(i, c);
    this.aLight.setX(i, light);
    this.aFrom.setX(i, this.currentHeight(day, startTime));
    this.aT0.setX(i, startTime);
    this.setMatrix(day, heightForLight(light));
    this.mesh.instanceColor.needsUpdate = true;
    this.aLight.needsUpdate = true;
    this.aFrom.needsUpdate = true;
    this.aT0.needsUpdate = true;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  currentHeight(day, now) {
    const i = day - 1;
    const t0 = this.aT0.getX(i);
    const from = this.aFrom.getX(i);
    const target = this.heights[day];
    const k = Math.min(1, Math.max(0, (now - t0) / RISE_SECONDS));
    const km = k - 1;
    const e = 1 + 2.1 * km * km * km + 1.1 * km * km;
    return from + (target - from) * e;
  }

  replayRise(now, delay = 0, fromRow = 0) {
    for (let day = 1; day <= this.total; day++) {
      const i = day - 1;
      const { row, col } = this.cells[day];
      this.aFrom.setX(i, MIN_HEIGHT);
      this.aT0.setX(i, now + delay + Math.min(2.0, Math.abs(row - fromRow) * 0.045) + Math.abs(col - 3) * 0.03);
    }
    this.aFrom.needsUpdate = true;
    this.aT0.needsUpdate = true;
  }

  /** Centro de la tapa y su tamaño útil (zona plana). */
  topOf(day) {
    const { x, z } = this.cells[day];
    return new THREE.Vector3(x, this.heights[day], z);
  }

  pick(raycaster) {
    const hits = raycaster.intersectObject(this.mesh, false);
    return hits.length ? hits[0].instanceId + 1 : null;
  }

  update({ focus, selected, hover, hoverAmt, pulse, glow, wet }) {
    const u = this.uniforms;
    u.uFocus.value = focus;
    u.uSelected.value = selected ?? -1;
    u.uHover.value = hover ?? -1;
    u.uHoverAmt.value = hoverAmt;
    u.uPulse.value = pulse;
    u.uGlow.value = glow;
    this.mirror.visible = wet > 0.03;
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
    this.mirror.material.dispose();
    this.depthMaterial.dispose();
    this.atlas.dispose();
  }
}

export const TOP_W = PRISM_W - BEVEL * 2;
export const TOP_D = PRISM_D - BEVEL * 2;
