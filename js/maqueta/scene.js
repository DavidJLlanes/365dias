/**
 * Maqueta · Escena
 * El año como una maqueta de arquitecto sobre una mesa de roble claro, con la luz de una
 * ventana que entra de lado y dibuja en la mesa el rectángulo de sus cristales. La cámara
 * es un objetivo macro: mira de cerca, con poca profundidad de campo, y recorre el año al
 * hacer scroll. Al tocar un día, la copia de la foto se despega del bloque y se pone de
 * frente. La calidad baja sola si no se llega a 60 fps.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { BLOCK_D, BLOCK_W, CELL_Z, GRID_WIDTH, rowCount, rowOfZ, zOfRow } from './layout.js?v=37';
import { BlockField } from './blocks.js?v=37';
import { createWoodTextures, softShadowTexture } from './materials.js?v=37';
import { MaquetaPostFX } from './postfx.js?v=37';
import { Spring } from './physics.js?v=37';

const FOV = 30;
const PITCH = THREE.MathUtils.degToRad(41);
const ZOOM_PITCH = THREE.MathUtils.degToRad(62);
const PRINT_W = BLOCK_W * 0.94;
const PRINT_D = BLOCK_D * 0.94;
const LIFT = 0.55;
/** Luz de ventana: desde atrás a la izquierda, baja, como a media tarde */
const SUN_DIR = new THREE.Vector3(-0.62, 0.6, -0.5).normalize();
const now = () => performance.now() / 1000;

const TIERS = [
  { pixelRatio: 1, shadows: 1024, post: false, dof: 0 },
  { pixelRatio: 1.25, shadows: 1024, post: true, dof: 1 },
  { pixelRatio: 1.5, shadows: 2048, post: true, dof: 1 },
  { pixelRatio: 1.75, shadows: 2048, post: true, dof: 2 },
  { pixelRatio: 2, shadows: 2048, post: true, dof: 2 }
];

/** Quad de pantalla → matrix3d CSS (homografía del cuadrado unidad, Heckbert). */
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

/** Marco de la ventana: solo proyecta sombra (no se dibuja). */
function createWindow() {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  const W = 13; //    hueco
  const H = 9;
  const BAR = 0.12;
  const WALL = 60;
  const add = (w, h, x, y) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.05), mat);
    m.position.set(x, y, 0);
    m.castShadow = true;
    m.renderOrder = -1;
    group.add(m);
  };
  // Pared alrededor del hueco
  add(WALL, WALL, 0, H / 2 + WALL / 2);
  add(WALL, WALL, 0, -H / 2 - WALL / 2);
  add(WALL, H, -W / 2 - WALL / 2, 0);
  add(WALL, H, W / 2 + WALL / 2, 0);
  // Cruceta y un travesaño fino: cuatro cristales grandes y dos pequeños arriba
  add(BAR, H, 0, 0);
  add(W, BAR, 0, -0.6);
  add(W, BAR * 0.7, 0, H * 0.28);
  return group;
}

export class TableScene {
  constructor(canvas, { year, total }) {
    this.canvas = canvas;
    this.year = year;
    this.total = total;
    this.rows = rowCount(year, total);

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const coarse = window.matchMedia?.('(pointer: coarse)').matches;
    this.tier = coarse ? 2 : 4;
    this.maxPixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    this.scene = new THREE.Scene();
    const paper = new THREE.Color('#e7e1d7');
    this.scene.background = paper;
    this.scene.fog = new THREE.Fog(paper, 20, 60);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.32;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 200);

    // Luz de la habitación (cielo por la ventana, rebote cálido de la madera) y el sol
    this.hemi = new THREE.HemisphereLight('#e6ecf4', '#cbb796', 1.35);
    this.sun = new THREE.DirectionalLight('#fff1dc', 3.1);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = -20; sc.right = 20; sc.top = 20; sc.bottom = -20; sc.near = 1; sc.far = 70;
    this.sun.shadow.bias = -0.0003;
    this.sun.shadow.normalBias = 0.025;
    this.sun.shadow.radius = 5;
    this.window = createWindow();
    this.scene.add(this.hemi, this.sun, this.sun.target, this.window);

    // Mesa
    const length = this.rows * CELL_Z + 120;
    const wood = createWoodTextures();
    const REPEAT = 7; // unidades por repetición de la textura
    wood.map.repeat.set(120 / REPEAT, length / REPEAT);
    wood.roughnessMap.repeat.copy(wood.map.repeat);
    this.table = new THREE.Mesh(
      new THREE.PlaneGeometry(120, length),
      new THREE.MeshStandardMaterial({ map: wood.map, roughnessMap: wood.roughnessMap, roughness: 1, metalness: 0, envMapIntensity: 0.6 })
    );
    this.table.rotation.x = -Math.PI / 2;
    this.table.position.set(0, 0, -this.rows * CELL_Z / 2);
    this.table.receiveShadow = true;
    this.wood = wood;

    this.blocks = new BlockField(year, total);
    this.blocks.atlas.texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    wood.map.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.scene.add(this.table, this.blocks.mesh);

    // Sombra suave que deja la copia al levantarse
    this.contact = new THREE.Mesh(
      new THREE.PlaneGeometry(PRINT_W * 1.5, PRINT_D * 1.4),
      new THREE.MeshBasicMaterial({ map: softShadowTexture(), transparent: true, opacity: 0, depthWrite: false, toneMapped: false })
    );
    this.contact.rotation.x = -Math.PI / 2;
    this.contact.renderOrder = 2;
    this.contact.visible = false;
    this.scene.add(this.contact);

    // Copia de la foto (invisible: solo sirve para calcular dónde va la <img>)
    this.pivot = new THREE.Group();
    this.print = new THREE.Object3D();
    this.print.scale.set(PRINT_W, PRINT_D, 1);
    this.pivot.add(this.print);
    this.scene.add(this.pivot);

    this.post = new MaquetaPostFX(this.renderer, this.scene, this.camera);

    this.progress = 0;
    this.scrollVel = 0;
    this.focus = new Spring(this.zForProgress(0), { stiffness: 60, damping: 14.5 });
    this.lean = new Spring(0, { stiffness: 70, damping: 15 });
    this.zoom = new Spring(0, { stiffness: 26, damping: 9.6 });
    this.lift = new Spring(0, { stiffness: 58, damping: 11 });
    this.pulse = new Spring(0, { stiffness: 200, damping: 13 });
    this.hoverAmt = new Spring(0, { stiffness: 220, damping: 22 });
    this.parX = new Spring(0, { stiffness: 14, damping: 7.5 });
    this.parY = new Spring(0, { stiffness: 14, damping: 7.5 });
    this.intro = new Spring(0, { stiffness: 7, damping: 5.2 });
    this.selected = null;
    this.zoomTarget = 0;
    this.hoverDay = null;
    this.printAlpha = 0;
    this.selectedTop = new THREE.Vector3();
    this.facing = new THREE.Vector3(0, Math.sin(ZOOM_PITCH), Math.cos(ZOOM_PITCH));

    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.v1 = new THREE.Vector3();
    this.v2 = new THREE.Vector3();
    this.v3 = new THREE.Vector3();
    this.v4 = new THREE.Vector3();
    this.center = new THREE.Vector3();
    this.corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

    this.running = false;
    this.paused = false;
    this.lastT = now();
    this.frameAvg = 16.7;
    this.frames = 0;
    this.lastFocusRow = -1;
    this.onFocusRow = null;
    this.onBeforeStep = null;
    this.onPrint = null;
    this.loop = this.loop.bind(this);

    this.applyTier();
    this.resize();
  }

  /* ---------------------------------------------------------------- Calidad */

  applyTier() {
    const t = TIERS[this.tier];
    this.pixelRatio = Math.min(this.maxPixelRatio, t.pixelRatio);
    if (this.sun.shadow.mapSize.x !== t.shadows) {
      this.sun.shadow.mapSize.set(t.shadows, t.shadows);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.post.enabled = t.post;
    this.post.setDepthOfField(t.dof);
  }

  adaptQuality(dt) {
    this.frameAvg = this.frameAvg * 0.95 + dt * 1000 * 0.05;
    this.frames++;
    if (this.frames < 100 || this.frames % 50 !== 0) return;
    if (this.frameAvg > 19.5 && this.tier > 0) {
      this.tier--;
      this.applyTier();
      this.resize();
      this.frameAvg = 16.7;
      this.frames = 40;
    }
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.width = w;
    this.height = h;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.post.setSize(w, h, this.pixelRatio);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const tanH = Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * this.camera.aspect;
    // En el móvil la maqueta llena el ancho; en pantallas anchas se queda en el centro
    const share = this.camera.aspect <= 1 ? 0.8 : Math.max(0.4, 0.86 - (this.camera.aspect - 1) * 0.62);
    this.distance = Math.max(GRID_WIDTH / share / 2 / tanH, 11);
    this.scene.fog.near = this.distance * 1.15;
    this.scene.fog.far = this.distance * 3.4;
  }

  /* ---------------------------------------------------------------- Scroll */

  zForProgress(p) {
    const start = zOfRow(2);
    const end = zOfRow(this.rows - 3);
    return start + (end - start) * p;
  }

  progressForRow(row) {
    const start = this.zForProgress(0);
    const end = this.zForProgress(1);
    return (zOfRow(row) - start) / (end - start);
  }

  setScroll(p, velocityRowsPerSec = 0) {
    this.progress = p;
    this.scrollVel = velocityRowsPerSec;
  }

  jumpTo(p) {
    this.progress = p;
    this.focus.set(this.zForProgress(p));
  }

  setPointer(nx, ny) {
    this.parX.target = nx;
    this.parY.target = ny;
  }

  /* ---------------------------------------------------------------- Días */

  setLight(day, value) {
    this.blocks.setLight(day, value.light, now());
  }

  setThumb(day, image) {
    this.blocks.setThumb(day, image);
  }

  markEmpty(day, isFuture) {
    this.blocks.markEmpty(day, isFuture, now());
  }

  playIntro() {
    this.intro.set(1);
    this.intro.target = 0;
    this.blocks.replayRise(now(), Math.round(rowOfZ(this.zForProgress(this.progress))));
  }

  pickDay(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    return this.blocks.pick(this.raycaster.ray);
  }

  setHover(day) {
    if (day === this.hoverDay) return;
    this.hoverDay = day;
    this.hoverAmt.set(0);
    this.hoverAmt.target = day ? 1 : 0;
  }

  isZoomed() {
    return this.zoomTarget === 1;
  }

  focusDay(day) {
    this.selected = day;
    this.zoomTarget = 1;
    this.zoom.target = 1;
    this.lift.set(0);
    this.lift.target = 1;
    this.pulse.velocity = 1.4;
    this.blocks.topOf(day, this.selectedTop);
    this.hoverDay = null;
  }

  unfocus() {
    this.zoomTarget = 0;
    this.zoom.target = 0;
    this.lift.target = 0;
  }

  hitsPhoto(clientX, clientY) {
    const r = this.photoScreenRect();
    if (!r) return false;
    const pad = 16;
    return clientX >= r.left - pad && clientX <= r.left + r.width + pad && clientY >= r.top - pad && clientY <= r.top + r.height + pad;
  }

  /** Esquinas de la copia en pantalla (px CSS): arriba-izq, arriba-dcha, abajo-dcha, abajo-izq. */
  photoQuad() {
    if (!this.selected) return null;
    this.pivot.updateMatrixWorld(true);
    const q = [];
    const pts = [[-0.5, 0.5], [0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]];
    for (let i = 0; i < 4; i++) {
      const v = this.corners[i].set(pts[i][0], pts[i][1], 0).applyMatrix4(this.print.matrixWorld).project(this.camera);
      q.push(((v.x + 1) / 2) * this.width, ((1 - v.y) / 2) * this.height);
    }
    return q;
  }

  photoScreenRect() {
    const q = this.photoQuad();
    if (!q || this.printAlpha < 0.5) return null;
    const xs = [q[0], q[2], q[4], q[6]];
    const ys = [q[1], q[3], q[5], q[7]];
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
  }

  /* ---------------------------------------------------------------- Bucle */

  start() {
    if (this.running) return;
    this.running = true;
    this.lastT = now();
    if (!this.paused) requestAnimationFrame(this.loop);
  }

  stop() {
    this.running = false;
  }

  setPaused(paused) {
    const was = this.paused;
    this.paused = paused;
    if (was && !paused && this.running) {
      this.lastT = now();
      requestAnimationFrame(this.loop);
    }
  }

  renderOnce() {
    this.post.render(this.scene, this.camera);
  }

  loop() {
    if (!this.running || this.paused) return;
    requestAnimationFrame(this.loop);
    const t = now();
    const dt = Math.min(0.05, t - this.lastT);
    this.lastT = t;
    this.adaptQuality(dt);
    this.onBeforeStep?.(dt);
    this.step(t, dt);
    this.post.render(this.scene, this.camera);
  }

  step(t, dt) {
    this.focus.target = this.zForProgress(this.progress);
    this.focus.step(dt);
    this.lean.target = THREE.MathUtils.clamp(this.scrollVel * 0.012, -0.12, 0.12);
    this.lean.step(dt);
    for (const s of [this.zoom, this.lift, this.pulse, this.hoverAmt, this.parX, this.parY, this.intro]) s.step(dt);

    const z = THREE.MathUtils.clamp(this.zoom.value, -0.04, 1.06);
    if (this.zoomTarget === 0 && this.zoom.value < 0.002 && Math.abs(this.zoom.velocity) < 0.01 && this.lift.value < 0.01) {
      this.selected = null;
    }

    // Alturas (con el realce del ratón y el latido del día elegido)
    this.blocks.update(t, this.hoverDay, this.hoverAmt.value, this.selected, this.pulse.value * 0.06);
    if (this.selected) this.selectedTop.y = this.blocks.heightOf(this.selected);

    // Cámara en un carril: se desliza muy despacio de lado, como en una toma macro
    const calm = 1 - Math.min(1, Math.max(0, z));
    const slide = (Math.sin(t * 0.13) * 0.32 + Math.sin(t * 0.051 + 1.7) * 0.18) * calm;
    const intro = this.intro.value;
    const d = this.distance * (1 + 0.55 * intro);
    const pitch = PITCH + this.lean.value * 0.4 + intro * 0.18;
    const yaw = -intro * 0.32 + this.parX.value * 0.035 + slide * 0.02;
    const fz = this.focus.value;
    const over = this.v1.set(
      Math.sin(yaw) * d * Math.cos(pitch) + this.parX.value * 0.45 + slide,
      d * Math.sin(pitch) + this.parY.value * 0.3,
      fz + Math.cos(yaw) * d * Math.cos(pitch)
    );
    const look = this.v2.set(this.parX.value * 0.18 + slide * 0.5, 0.35, fz - this.lean.value * 1.4);

    // La copia sale del bloque y se pone de frente; la cámara la encuadra
    if (this.selected) {
      const l = Math.max(0, this.lift.value);
      const k = Math.min(1, l);
      this.pivot.position.set(this.selectedTop.x, this.selectedTop.y + 0.004 + l * LIFT, this.selectedTop.z);
      const flat = -Math.PI / 2;
      const target = Math.atan2(this.facing.z, this.facing.y) - Math.PI / 2;
      this.pivot.rotation.set(flat + (target - flat) * l, 0, 0);
      this.print.scale.set(PRINT_W * (1 + 0.04 * k), PRINT_D * (1 + 0.04 * k), 1);
      this.printAlpha = Math.min(1, k * 3);
      this.blocks.uniforms.uSelected.value = this.selected;
      this.blocks.uniforms.uLift.value = Math.min(1, l * 4);

      this.contact.visible = true;
      this.contact.position.set(this.selectedTop.x + 0.05, this.selectedTop.y + 0.003, this.selectedTop.z + 0.06);
      this.contact.material.opacity = Math.min(1, k * 1.4) * 0.6;
      this.contact.scale.setScalar(1 + l * 0.35);

      if (z > 0.0001) {
        const center = this.v3.set(this.selectedTop.x, this.selectedTop.y + LIFT, this.selectedTop.z);
        const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
        const tanH = tanV * this.camera.aspect;
        // La copia ocupa ~62 % del alto o ~80 % del ancho
        const dz = Math.max(PRINT_D / 0.62 / 2 / tanV, PRINT_W / 0.8 / 2 / tanH) * 1.04;
        const zoomPos = this.v4.set(
          center.x + this.parX.value * 0.06,
          center.y + this.facing.y * dz + this.parY.value * 0.04,
          center.z + this.facing.z * dz
        );
        over.lerp(zoomPos, z);
        look.lerp(center, Math.min(1, z));
      }
    } else {
      this.printAlpha = 0;
      this.contact.visible = false;
      this.blocks.uniforms.uSelected.value = -1;
      this.blocks.uniforms.uLift.value = 0;
    }

    this.camera.position.copy(over);
    this.camera.lookAt(look);
    this.camera.updateMatrixWorld();
    this.onPrint?.(this.printAlpha > 0.001 ? this.photoQuad() : null, this.printAlpha);

    // Sol, ventana y sombras siguen a lo que se mira
    this.center.set(0, 0, fz - 2.5 * CELL_Z);
    if (this.selected && z > 0.3) this.center.lerp(this.v3.set(this.selectedTop.x, 0, this.selectedTop.z), Math.min(1, z));
    this.sun.target.position.copy(this.center);
    this.sun.position.copy(this.center).addScaledVector(SUN_DIR, 40);
    this.window.position.copy(this.center).addScaledVector(SUN_DIR, 11);
    this.window.lookAt(this.center);

    // Foco: la franja de la semana que se mira. Al acercarse, la copia (que es nítida
    // siempre, va en el DOM) se separa de una mesa cada vez más desenfocada
    const zf = Math.min(1, Math.max(0, z));
    this.post.setFocus(0.5 + 0.04 * (1 - zf), 0.09 * (1 - zf), 1.2 + 0.7 * zf);

    const row = Math.round(rowOfZ(fz));
    if (row !== this.lastFocusRow) {
      this.lastFocusRow = row;
      this.onFocusRow?.(row);
    }
  }

  dispose() {
    this.stop();
    this.blocks.dispose();
    this.table.geometry.dispose();
    this.table.material.dispose();
    this.wood.map.dispose();
    this.wood.roughnessMap.dispose();
    this.post.dispose();
    this.renderer.dispose();
  }
}
