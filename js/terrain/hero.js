/**
 * Terreno de luz · La foto sale del prisma
 * Al tocar un día, su foto se despega de la tapa: sube despacio, se inclina hasta quedar
 * de frente a la cámara y deja debajo un resplandor cálido, como si la luz de dentro del
 * prisma la empujara.
 *
 * La foto en sí es una <img> del DOM colocada con una transformación en perspectiva
 * (matrix3d) que encaja exactamente en las cuatro esquinas del plano 3D. Así se ve con
 * sus colores reales y nítida (sin el tono ni el desenfoque del paisaje), y la pantalla
 * completa sale justo de ese rectángulo.
 */
import * as THREE from 'three';
import { TOP_D, TOP_W } from './fields.js?v=37';

const LIFT = 0.42;
/* Tamaño CSS de la <img> antes de transformarla (proporción 100 : 143) */
export const HERO_CSS_W = 500;
export const HERO_CSS_H = 715;

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255, 236, 205, 1)');
  grad.addColorStop(0.35, 'rgba(255, 214, 160, 0.45)');
  grad.addColorStop(1, 'rgba(255, 200, 140, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Homografía del cuadrado unidad a un cuadrilátero (Heckbert). Devuelve matrix3d CSS. */
export function quadToMatrix3d(q, w, h) {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = q;
  const dx1 = x1 - x2; const dx2 = x3 - x2; const dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2; const dy2 = y3 - y2; const dy3 = y0 - y1 + y2 - y3;
  let a; let b; let c; let d; let e; let f; let g; let hh;
  if (Math.abs(dx3) < 1e-9 && Math.abs(dy3) < 1e-9) {
    a = x1 - x0; b = x2 - x1; c = x0; d = y1 - y0; e = y2 - y1; f = y0; g = 0; hh = 0;
  } else {
    const det = dx1 * dy2 - dx2 * dy1;
    g = (dx3 * dy2 - dx2 * dy3) / det;
    hh = (dx1 * dy3 - dx3 * dy1) / det;
    a = x1 - x0 + g * x1; b = x3 - x0 + hh * x3; c = x0;
    d = y1 - y0 + g * y1; e = y3 - y0 + hh * y3; f = y0;
  }
  const m = [a / w, d / w, 0, g / w, b / h, e / h, 0, hh / h, 0, 0, 1, 0, c, f, 0, 1];
  return `matrix3d(${m.map((v) => (Math.abs(v) < 1e-12 ? 0 : +v.toFixed(9))).join(',')})`;
}

export class HeroPhoto {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.visible = false;
    // Marco invisible con el tamaño de la foto: solo sirve para calcular sus esquinas
    this.pivot = new THREE.Group();
    this.frame = new THREE.Object3D();
    this.pivot.add(this.frame);

    this.glow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: glowTexture(), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })
    );
    this.glow.rotation.x = -Math.PI / 2;
    this.glow.renderOrder = 28;

    this.group.add(this.glow, this.pivot);
    scene.add(this.group);
    this.base = new THREE.Vector3();
    this.day = null;
    this.alpha = 0;
    this.tmp = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  }

  show(day, top) {
    this.day = day;
    this.base.copy(top);
    this.group.visible = true;
  }

  hide() {
    this.day = null;
  }

  /** lift: 0 = pegada a la tapa, 1 = suelta y de frente a la cámara (muelle). */
  update(lift, glow, facing, t) {
    if (!this.group.visible) {
      this.alpha = 0;
      return;
    }
    const l = Math.max(0, lift);
    const k = Math.min(1, l);
    const s = 1 + 0.05 * k;
    this.frame.scale.set(TOP_W * s, TOP_D * s, 1);
    this.group.position.copy(this.base);
    this.pivot.position.set(0, 0.004 + l * LIFT + Math.sin(t * 1.2) * 0.01 * k, 0);
    const flat = -Math.PI / 2;
    const target = Math.atan2(facing.z, facing.y) - Math.PI / 2;
    this.pivot.rotation.set(flat + (target - flat) * l, 0, 0);
    this.alpha = Math.min(1, k * 2.5);

    this.glow.position.y = 0.01;
    this.glow.scale.setScalar(1.5 + glow * 0.8);
    this.glow.material.opacity = Math.max(0, glow) * 0.85;

    if (lift <= 0.002 && glow <= 0.01 && !this.day) {
      this.group.visible = false;
      this.alpha = 0;
    }
  }

  /** Esquinas en pantalla (px CSS): arriba-izq, arriba-dcha, abajo-dcha, abajo-izq. */
  screenQuad(camera, rect) {
    if (!this.group.visible) return null;
    this.pivot.updateMatrixWorld(true);
    const q = [];
    const pts = [[-0.5, 0.5], [0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]];
    for (let i = 0; i < 4; i++) {
      const v = this.tmp[i].set(pts[i][0], pts[i][1], 0).applyMatrix4(this.frame.matrixWorld).project(camera);
      q.push(rect.left + ((v.x + 1) / 2) * rect.width, rect.top + ((1 - v.y) / 2) * rect.height);
    }
    return q;
  }
}
