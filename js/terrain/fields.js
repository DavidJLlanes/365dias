/**
 * Terreno de luz · Parcelas
 * Cada día es una parcela de cultivo vista desde un dron, en un único InstancedMesh:
 *  - la luz de la foto levanta la parcela en un bancal suave (más luz, más alta)
 *    y aclara el cultivo; su tono lo tiñe un poco;
 *  - el cultivo cambia con la estación (ver field-glsl.js);
 *  - los taludes son de tierra, con hierba en primavera y verano y nieve en invierno;
 *  - al pasar el ratón o elegir el día, la foto aparece sobre su parcela.
 */
import * as THREE from 'three';
import { CELL_Z, PRISM_D, PRISM_W, cellOf, rowCount } from './layout.js?v=37';
import { FIELD_GLSL } from './field-glsl.js?v=37';
import { SEASON_GLSL } from './seasons.js?v=37';
import { ATLAS_SIZE, PAD, STRIDE_X, STRIDE_Y, ThumbAtlas } from './atlas.js?v=37';

const MIN_HEIGHT = 0.02;
const MAX_HEIGHT = 0.32;
const RISE_SECONDS = 1.25;
/** Lo que el talud sobresale por cada lado en la base. */
const BANK = 0.05;

export function heightForLight(light) {
  return 0.03 + Math.pow(light, 1.2) * (MAX_HEIGHT - 0.03);
}

/** Bancal: caja con la base más ancha que la tapa, de modo que los lados son taludes. */
function bankGeometry() {
  const g = new THREE.BoxGeometry(PRISM_W, 1, PRISM_D);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) < 0) {
      pos.setX(i, pos.getX(i) + Math.sign(pos.getX(i)) * BANK);
      pos.setZ(i, pos.getZ(i) + Math.sign(pos.getZ(i)) * BANK);
    }
  }
  g.translate(0, 0.5, 0);
  g.computeVertexNormals();
  return g;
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

export class ParcelField {
  constructor(year, total, shared, patch) {
    this.year = year;
    this.total = total;
    this.heights = new Float32Array(total + 1).fill(MIN_HEIGHT);
    this.atlas = new ThumbAtlas();

    const geometry = bankGeometry();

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
      uMirror: { value: 0 },
      uLength: { value: (rowCount(year) - 1) * CELL_Z },
      uEmpty: { value: 1 }
    };

    const make = (key, mirror) => {
      const material = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0.0 });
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
          uniform float uEmpty;
          uniform sampler2D uAtlas;
          varying float vLight;
          varying float vDay;
          varying float vTopness;
          varying vec3 vLocal;
          varying vec3 vThumb;
          varying float vUp;
          ${SEASON_GLSL}
          ${FIELD_GLSL}
          float trFieldRough = 0.92;
          uniform float uLength;
          float trPhase() { return clamp(-vTrWorld.z / max(1.0, uLength), 0.0, 1.0); }
          // Tapa de la parcela en coordenadas de imagen 0..1
          vec2 trTopUv() {
            vec2 half_ = vec2(${(PRISM_W / 2).toFixed(4)}, ${(PRISM_D / 2).toFixed(4)});
            return vec2(vLocal.x / half_.x, vLocal.z / half_.y) * 0.5 + 0.5;
          }
          float trTopMask() {
            vec2 uv = trTopUv();
            float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
            return inside * step(0.9, vUp) * step(0.995, vTopness);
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
            float isHover = 1.0 - step(0.5, abs(vDay - uHover));
            float top = trTopMask();
            vec4 w = seasonWeights(trPhase());
            float seed = trHash(vec2(floor(vDay + 0.5), 7.0));
            // Tono y luz de la foto: la luz aclara el cultivo, el tono lo tiñe un poco
            vec3 tone = diffuseColor.rgb;
            float toneLum = max(dot(tone, vec3(0.2126, 0.7152, 0.0722)), 0.02);
            vec3 crop = fieldColor(vTrWorld.xz, seed, w, trFieldRough);
            crop *= 0.62 + vLight * 0.6;
            crop = mix(crop, crop * clamp(tone / toneLum, 0.4, 2.2), 0.28);
            // Taludes de tierra: hierba en primavera y verano, nieve arriba en invierno
            vec3 bank = mix(F_SOIL_DARK * 1.3, F_GRASS * 0.9, (w.y + w.z * 0.6) * 0.8);
            bank = mix(bank, F_SNOW * 0.8, w.x * smoothstep(0.4, 1.0, vTopness) * 0.7);
            vec3 col = mix(bank, crop, top);
            // Día sin foto: barbecho pálido
            col = mix(col, mix(F_DRY, F_SNOW * 0.7, w.x * 0.6) * 0.75, uEmpty * (1.0 - vThumb.z) * step(vLight, 0.001));
            // La foto aparece sobre su parcela al pasar el ratón o al elegirla
            float reveal = top * vThumb.z * max(isSel * uFocus, isHover * uHoverAmt);
            col = mix(col, trThumb(), reveal);
            // Al elegir un día, el resto del campo se apaga un poco
            col *= mix(1.0, mix(0.55, 1.0, isSel), uFocus);
            diffuseColor.rgb = col;
          }
        `,
        fragmentRoughness: /* glsl */`
          roughnessFactor = mix(0.95, trFieldRough, trTopMask());
          roughnessFactor = mix(roughnessFactor, 0.55, uWet * 0.6);
        `,
        fragmentEmissive: /* glsl */`
          {
            float isSel = 1.0 - step(0.5, abs(vDay - uSelected));
            float top = trTopMask();
            // Leve destello del día elegido al tocarlo
            totalEmissiveRadiance += vec3(1.0, 0.95, 0.85) * isSel * uGlow * top * 0.25;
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
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
    this.depthMaterial.dispose();
    this.atlas.dispose();
  }
}

export const TOP_W = PRISM_W;
export const TOP_D = PRISM_D;
