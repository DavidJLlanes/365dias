/**
 * Terreno de luz · Prismas
 * Los 365 días en un único InstancedMesh (una sola llamada de dibujo).
 * Altura = brillo de la foto, color = su tono dominante.
 * Cada prisma crece desde el suelo en la GPU (aT0 = instante de arranque), sin tocar la CPU.
 */
import * as THREE from 'three';
import { PRISM_SIZE, cellOf } from './layout.js?v=32';

const MIN_HEIGHT = 0.06;
const MAX_HEIGHT = 2.5;
const RISE_SECONDS = 1.6;

/** Altura de un prisma para un brillo 0..1 (curva suave: los medios tonos ya se notan). */
export function heightForLight(light) {
  return 0.16 + Math.pow(light, 1.15) * (MAX_HEIGHT - 0.16);
}

export class PrismField {
  constructor(year, total) {
    this.year = year;
    this.total = total;
    this.heights = new Float32Array(total + 1).fill(MIN_HEIGHT);
    this.hasLight = new Uint8Array(total + 1);

    const geometry = new THREE.BoxGeometry(PRISM_SIZE, 1, PRISM_SIZE);
    geometry.translate(0, 0.5, 0);

    this.aColor = new THREE.InstancedBufferAttribute(new Float32Array(total * 3), 3);
    this.aLight = new THREE.InstancedBufferAttribute(new Float32Array(total), 1);
    this.aT0 = new THREE.InstancedBufferAttribute(new Float32Array(total).fill(-100), 1);
    this.aFrom = new THREE.InstancedBufferAttribute(new Float32Array(total).fill(MIN_HEIGHT), 1);
    this.aDay = new THREE.InstancedBufferAttribute(new Float32Array(total), 1);
    for (const a of [this.aColor, this.aLight, this.aT0, this.aFrom]) a.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aColor', this.aColor);
    geometry.setAttribute('aLight', this.aLight);
    geometry.setAttribute('aT0', this.aT0);
    geometry.setAttribute('aFrom', this.aFrom);
    geometry.setAttribute('aDay', this.aDay);

    this.material = new THREE.ShaderMaterial({
      fog: true,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uTime: { value: 0 },
        uRise: { value: RISE_SECONDS },
        uSelected: { value: -1 },
        uFocus: { value: 0 },
        uToday: { value: 0 }
      },
      vertexShader: /* glsl */`
        #include <fog_pars_vertex>
        uniform float uTime;
        uniform float uRise;
        attribute vec3 aColor;
        attribute float aLight;
        attribute float aT0;
        attribute float aFrom;
        attribute float aDay;
        varying vec3 vColor;
        varying float vLight;
        varying float vY;
        varying float vTop;
        varying float vShade;
        varying float vDay;
        varying float vHeight;
        void main() {
          // Altura final en la matriz de la instancia; la GPU anima desde aFrom
          float target = instanceMatrix[1][1];
          float k = clamp((uTime - aT0) / uRise, 0.0, 1.0);
          k = 1.0 - pow(1.0 - k, 4.0);
          float h = mix(aFrom, target, k);
          vec3 p = position;
          p.y *= h / max(target, 0.0001);

          vec4 world = modelMatrix * instanceMatrix * vec4(p, 1.0);
          vec4 mvPosition = viewMatrix * world;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>

          vColor = aColor;
          vLight = aLight;
          vY = position.y;
          vTop = step(0.5, normal.y);
          vDay = aDay;
          vHeight = h;
          // Luz fija desde arriba a la izquierda: las caras laterales se distinguen
          vec3 L = normalize(vec3(-0.45, 0.8, 0.4));
          vShade = 0.42 + 0.58 * max(dot(normal, L), 0.0);
        }
      `,
      fragmentShader: /* glsl */`
        #include <fog_pars_fragment>
        uniform float uSelected;
        uniform float uFocus;
        varying vec3 vColor;
        varying float vLight;
        varying float vY;
        varying float vTop;
        varying float vShade;
        varying float vDay;
        varying float vHeight;
        void main() {
          vec3 base = vColor;
          // Caras: la tapa recibe la luz de la foto; los lados se oscurecen hacia la base
          vec3 side = base * vShade * (0.28 + 0.72 * vY);
          vec3 top = base * (0.7 + 0.5 * vLight);
          vec3 col = mix(side, top, vTop);
          // Brillo propio de los días luminosos (el verano parece encendido)
          col += base * vTop * pow(vLight, 3.0) * 0.35;
          // Filo superior sutil
          col += vec3(0.06) * smoothstep(0.96, 1.0, vY) * (1.0 - vTop);

          // Al acercarse a un día, el resto se apaga un poco
          float isSel = 1.0 - step(0.5, abs(vDay - uSelected));
          col *= mix(1.0, mix(0.38, 1.15, isSel), uFocus);

          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }
      `
    });

    this.mesh = new THREE.InstancedMesh(geometry, this.material, total);
    this.mesh.frustumCulled = false;

    const color = new THREE.Color();
    this.matrix = new THREE.Matrix4();
    this.cells = [];
    for (let day = 1; day <= total; day++) {
      const i = day - 1;
      const cell = cellOf(year, day);
      this.cells[day] = cell;
      this.aDay.setX(i, day);
      this.setMatrix(day, MIN_HEIGHT);
      color.set('#1b1d22');
      this.aColor.setXYZ(i, color.r, color.g, color.b);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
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
    const color = new THREE.Color(isFuture ? '#121317' : '#1d1f25');
    this.aColor.setXYZ(day - 1, color.r, color.g, color.b);
    this.aColor.needsUpdate = true;
  }

  /** Da luz a un día; el prisma crece desde su altura actual empezando en `startTime`. */
  setLight(day, { light, color }, startTime) {
    if (day < 1 || day > this.total) return;
    const i = day - 1;
    const c = new THREE.Color().setRGB(color[0] / 255, color[1] / 255, color[2] / 255, THREE.SRGBColorSpace);
    // El color se aclara o apaga con la luz real de la foto, para que el invierno se lea oscuro
    const hsl = {};
    c.getHSL(hsl);
    c.setHSL(hsl.h, Math.min(0.62, hsl.s), 0.08 + light * 0.6, THREE.SRGBColorSpace);
    this.aColor.setXYZ(i, c.r, c.g, c.b);
    this.aLight.setX(i, light);
    this.aFrom.setX(i, this.currentHeight(day, startTime));
    this.aT0.setX(i, startTime);
    this.setMatrix(day, heightForLight(light));
    this.hasLight[day] = 1;
    this.aColor.needsUpdate = true;
    this.aLight.needsUpdate = true;
    this.aFrom.needsUpdate = true;
    this.aT0.needsUpdate = true;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Altura que se está dibujando ahora mismo (para encadenar animaciones sin saltos). */
  currentHeight(day, now) {
    const i = day - 1;
    const t0 = this.aT0.getX(i);
    const from = this.aFrom.getX(i);
    const target = this.heights[day];
    let k = Math.min(1, Math.max(0, (now - t0) / RISE_SECONDS));
    k = 1 - (1 - k) ** 4;
    return from + (target - from) * k;
  }

  /** Hace crecer todos los prismas desde el suelo en una ola que avanza por el año. */
  replayRise(now, delay = 0) {
    for (let day = 1; day <= this.total; day++) {
      const i = day - 1;
      this.aFrom.setX(i, MIN_HEIGHT);
      this.aT0.setX(i, now + delay + this.cells[day].row * 0.045 + this.cells[day].col * 0.02);
    }
    this.aFrom.needsUpdate = true;
    this.aT0.needsUpdate = true;
  }

  topOf(day) {
    const { x, z } = this.cells[day];
    return new THREE.Vector3(x, this.heights[day], z);
  }

  /** Día bajo un rayo (o null). */
  pick(raycaster) {
    const hits = raycaster.intersectObject(this.mesh, false);
    return hits.length ? hits[0].instanceId + 1 : null;
  }

  update(time, focus, selected) {
    const u = this.material.uniforms;
    u.uTime.value = time;
    u.uFocus.value = focus;
    u.uSelected.value = selected ?? -1;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
