/**
 * Terreno de luz · Prismas
 * Los 365 días en un único InstancedMesh (una sola llamada de dibujo) con material
 * físico: reciben el sol, proyectan sombras y las nubes pasan por encima.
 * Altura = brillo de la foto, color = su tono dominante.
 * En la GPU: crecen desde el suelo con un pequeño rebote, se elevan al pasar el ratón
 * y el día elegido da un "latido" elástico al tocarlo.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { PRISM_SIZE, cellOf } from './layout.js?v=33';

const MIN_HEIGHT = 0.06;
const MAX_HEIGHT = 2.5;
const RISE_SECONDS = 1.35;

/** Altura de un prisma para un brillo 0..1. */
export function heightForLight(light) {
  return 0.16 + Math.pow(light, 1.15) * (MAX_HEIGHT - 0.16);
}

/* Animación de altura (la misma en el color y en la sombra) */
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
  float trRiseHeight(float target) {
    float k = clamp((uTime - aT0) / uRise, 0.0, 1.0);
    // Sube con un rebote corto al final (easeOutBack)
    float c1 = 1.35;
    float km = k - 1.0;
    float e = 1.0 + (c1 + 1.0) * km * km * km + c1 * km * km;
    float h = mix(aFrom, target, e);
    float isSel = 1.0 - step(0.5, abs(aDay - uSelected));
    float isHover = 1.0 - step(0.5, abs(aDay - uHover));
    h += isHover * uHoverAmt * 0.16;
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

    const geometry = new RoundedBoxGeometry(PRISM_SIZE, 1, PRISM_SIZE, 2, 0.045);
    geometry.translate(0, 0.5, 0);

    this.aLight = new THREE.InstancedBufferAttribute(new Float32Array(total), 1);
    this.aT0 = new THREE.InstancedBufferAttribute(new Float32Array(total).fill(-100), 1);
    this.aFrom = new THREE.InstancedBufferAttribute(new Float32Array(total).fill(MIN_HEIGHT), 1);
    this.aDay = new THREE.InstancedBufferAttribute(new Float32Array(total), 1);
    for (const a of [this.aLight, this.aT0, this.aFrom]) a.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aLight', this.aLight);
    geometry.setAttribute('aT0', this.aT0);
    geometry.setAttribute('aFrom', this.aFrom);
    geometry.setAttribute('aDay', this.aDay);

    this.uniforms = {
      uRise: { value: RISE_SECONDS },
      uSelected: { value: -1 },
      uFocus: { value: 0 },
      uHover: { value: -1 },
      uHoverAmt: { value: 0 },
      uPulse: { value: 0 }
    };

    this.material = new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.0 });
    patch(this.material, shared, {
      key: 'tr-prism',
      uniforms: this.uniforms,
      vertexHead: `${RISE_GLSL}\n varying float vLight; varying float vDay; varying float vTopness;`,
      vertexBegin: `${RISE_APPLY}\n vLight = aLight; vDay = aDay; vTopness = position.y;`,
      fragmentHead: /* glsl */`
        uniform float uSelected;
        uniform float uFocus;
        uniform float uHover;
        uniform float uHoverAmt;
        varying float vLight;
        varying float vDay;
        varying float vTopness;
      `,
      fragmentColor: /* glsl */`
        {
          float isSel = 1.0 - step(0.5, abs(vDay - uSelected));
          // Al acercarse a un día, el resto se apaga
          diffuseColor.rgb *= mix(1.0, mix(0.42, 1.08, isSel), uFocus);
          // La base del prisma se oscurece un poco: asienta el volumen en el suelo
          diffuseColor.rgb *= 0.72 + 0.28 * smoothstep(0.0, 0.6, vTopness);
        }
      `,
      fragmentEmissive: /* glsl */`
        {
          // Los días muy luminosos brillan desde dentro (el verano parece encendido)
          float isSel = 1.0 - step(0.5, abs(vDay - uSelected));
          float isHover = 1.0 - step(0.5, abs(vDay - uHover));
          float glow = pow(vLight, 3.2) * 0.55 * mix(1.0, mix(0.25, 1.4, isSel), uFocus);
          glow += isHover * uHoverAmt * 0.25;
          totalEmissiveRadiance += diffuseColor.rgb * glow * smoothstep(0.2, 1.0, vTopness);
        }
      `
    });

    this.mesh = new THREE.InstancedMesh(geometry, this.material, total);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;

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

    const color = new THREE.Color('#2a2c31');
    this.matrix = new THREE.Matrix4();
    this.cells = [];
    for (let day = 1; day <= total; day++) {
      const cell = cellOf(year, day);
      this.cells[day] = cell;
      this.aDay.setX(day - 1, day);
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

  /** Días sin foto: losas casi planas; los futuros, aún más apagados. */
  markEmpty(day, isFuture) {
    this.mesh.setColorAt(day - 1, new THREE.Color(isFuture ? '#17181b' : '#2a2c31'));
    this.mesh.instanceColor.needsUpdate = true;
  }

  /** Da luz a un día; el prisma crece desde su altura actual empezando en `startTime`. */
  setLight(day, { light, color }, startTime) {
    if (day < 1 || day > this.total) return;
    const i = day - 1;
    const c = new THREE.Color().setRGB(color[0] / 255, color[1] / 255, color[2] / 255, THREE.SRGBColorSpace);
    const hsl = {};
    c.getHSL(hsl);
    // El color se aclara o apaga con la luz real de la foto: el invierno se lee oscuro
    c.setHSL(hsl.h, Math.min(0.62, hsl.s), 0.07 + light * 0.6, THREE.SRGBColorSpace);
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
    const e = 1 + 2.35 * km * km * km + 1.35 * km * km;
    return from + (target - from) * e;
  }

  /** Hace crecer todos los prismas desde el suelo en una ola que avanza desde `fromRow`. */
  replayRise(now, delay = 0, fromRow = 0) {
    for (let day = 1; day <= this.total; day++) {
      const i = day - 1;
      const { row, col } = this.cells[day];
      this.aFrom.setX(i, MIN_HEIGHT);
      this.aT0.setX(i, now + delay + Math.min(2.2, Math.abs(row - fromRow) * 0.05) + Math.abs(col - 3) * 0.035);
    }
    this.aFrom.needsUpdate = true;
    this.aT0.needsUpdate = true;
  }

  topOf(day) {
    const { x, z } = this.cells[day];
    return new THREE.Vector3(x, this.heights[day], z);
  }

  pick(raycaster) {
    const hits = raycaster.intersectObject(this.mesh, false);
    return hits.length ? hits[0].instanceId + 1 : null;
  }

  update({ focus, selected, hover, hoverAmt, pulse }) {
    const u = this.uniforms;
    u.uFocus.value = focus;
    u.uSelected.value = selected ?? -1;
    u.uHover.value = hover ?? -1;
    u.uHoverAmt.value = hoverAmt;
    u.uPulse.value = pulse;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.depthMaterial.dispose();
  }
}
