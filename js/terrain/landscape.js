/**
 * Terreno de luz · Escena
 * El año como un objeto de diseño en penumbra: prismas de resina con su foto en la
 * tapa, sobre una losa de piedra oscura, con una única luz con carácter por estación.
 * Cámara de dron: sigue al scroll con muelles, se balancea despacio de lado a lado,
 * se inclina con la velocidad y, al tocar un día, se acerca mientras la foto sale del
 * prisma. La calidad se adapta sola para mantener los 60 fps.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CELL_Z, GRID_WIDTH, rowCount, rowOfZ, yearPhaseAtZ, zOfRow } from './layout.js?v=37';
import { ParcelField } from './fields.js?v=37';
import { createGround, seasonWeights } from './seasons.js?v=37';
import { applyAtmosphere, createSharedUniforms, patchStandardMaterial } from './atmosphere.js?v=37';
import { createSky } from './sky.js?v=37';
import { createWeather } from './weather.js?v=37';
import { createTrees } from './trees.js?v=37';
import { TerrainPostFX } from './postfx.js?v=37';
import { HeroPhoto } from './hero.js?v=37';
import { Spring } from './physics.js?v=37';

const FOV = 38;
const PITCH = THREE.MathUtils.degToRad(56);
/** Ángulo desde el que se mira la foto al salir del prisma */
const ZOOM_PITCH = THREE.MathUtils.degToRad(62);
const now = () => performance.now() / 1000;

/* Niveles de calidad: se baja de uno en uno si no se llega a 60 fps */
const TIERS = [
  { pixelRatio: 1, shadows: 0, post: false, dof: false, weather: 0.45 },
  { pixelRatio: 1.25, shadows: 1024, post: false, dof: false, weather: 0.7 },
  { pixelRatio: 1.5, shadows: 1024, post: true, dof: false, weather: 1 },
  { pixelRatio: 1.75, shadows: 2048, post: true, dof: true, weather: 1 },
  { pixelRatio: 2, shadows: 2048, post: true, dof: true, weather: 1 }
];

export class Landscape {
  constructor(canvas, { year, total }) {
    this.canvas = canvas;
    this.year = year;
    this.total = total;
    this.rows = rowCount(year);

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const coarse = window.matchMedia?.('(pointer: coarse)').matches;
    this.tier = coarse ? 3 : 4;
    this.maxPixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    this.scene = new THREE.Scene();
    // Estudio suave como entorno: reflejos de luz en aristas, resina y suelo mojado
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.15;
    pmrem.dispose();
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 400);
    this.shared = createSharedUniforms();
    this.shared.uCloudY.value = 7;

    this.hemi = new THREE.HemisphereLight('#8fa2c4', '#262a33', 1);
    this.sun = new THREE.DirectionalLight('#ffffff', 2);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = -14; sc.right = 14; sc.top = 20; sc.bottom = -20; sc.near = 1; sc.far = 90;
    this.sun.shadow.bias = -0.0018;
    this.sun.shadow.normalBias = 0.045;
    this.sun.shadow.radius = 4;
    this.scene.add(this.hemi, this.sun, this.sun.target);

    this.sky = createSky(this.shared);
    this.ground = createGround(this.rows, this.shared, patchStandardMaterial);
    this.fields = new ParcelField(year, total, this.shared, patchStandardMaterial);
    this.fields.atlas.setAnisotropy(this.renderer.capabilities.getMaxAnisotropy());
    this.weather = createWeather(this.shared);
    this.trees = createTrees(this.rows, this.shared, patchStandardMaterial);
    this.hero = new HeroPhoto(this.scene);
    this.scene.add(this.sky, this.fields.mesh, this.ground, this.trees.group, this.weather.group);

    this.post = new TerrainPostFX(this.renderer, this.scene, this.camera);

    // Estado de cámara (todo con muelles)
    this.progress = 0;
    this.scrollVel = 0;
    this.focus = new Spring(this.zForProgress(0), { stiffness: 60, damping: 14.5 });
    this.lean = new Spring(0, { stiffness: 70, damping: 15 });
    this.zoom = new Spring(0, { stiffness: 26, damping: 9.6 });
    this.lift = new Spring(0, { stiffness: 60, damping: 11 });
    this.glow = new Spring(0, { stiffness: 30, damping: 9 });
    this.pulse = new Spring(0, { stiffness: 200, damping: 12 });
    this.hoverAmt = new Spring(0, { stiffness: 220, damping: 22 });
    this.parX = new Spring(0, { stiffness: 14, damping: 7.5 });
    this.parY = new Spring(0, { stiffness: 14, damping: 7.5 });
    this.intro = new Spring(0, { stiffness: 8, damping: 5.4 });
    this.selected = null;
    this.zoomTarget = 0;
    this.hoverDay = null;
    this.selectedTop = new THREE.Vector3();
    this.facing = new THREE.Vector3(0, Math.sin(ZOOM_PITCH), Math.cos(ZOOM_PITCH));

    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.v1 = new THREE.Vector3();
    this.v2 = new THREE.Vector3();
    this.v3 = new THREE.Vector3();
    this.center = new THREE.Vector3();
    this.cornersTmp = [];
    this.atmo = {};

    this.running = false;
    this.paused = false;
    this.lastT = now();
    this.frameAvg = 16.7;
    this.frames = 0;
    this.onFocusRow = null;
    this.onAtmosphere = null;
    this.lastFocusRow = -1;
    this.loop = this.loop.bind(this);

    this.applyTier();
    this.resize();
  }

  /* ---------------------------------------------------------------- Calidad */

  applyTier() {
    const t = TIERS[this.tier];
    this.pixelRatio = Math.min(this.maxPixelRatio, t.pixelRatio);
    this.renderer.shadowMap.enabled = t.shadows > 0;
    this.sun.castShadow = t.shadows > 0;
    if (t.shadows && this.sun.shadow.mapSize.x !== t.shadows) {
      this.sun.shadow.mapSize.set(t.shadows, t.shadows);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.post.enabled = t.post;
    this.post.setDepthOfField(t.dof);
    this.weather.setQuality(t.weather);
    this.scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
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

  /* ---------------------------------------------------------------- Tamaño */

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
    const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    this.weather.setPixelScale((h * this.pixelRatio) / (2 * tanV));

    const aspect = this.camera.aspect;
    const tanH = tanV * aspect;
    // En el móvil la rejilla ocupa casi todo el ancho; en pantallas anchas se estrecha
    const share = aspect <= 1 ? 0.9 : Math.max(0.42, 0.84 - (aspect - 1) * 0.6);
    this.distance = Math.max(GRID_WIDTH / share / 2 / tanH, 9.5);
  }

  /* ---------------------------------------------------------------- Scroll */

  zForProgress(p) {
    const start = zOfRow(2.5);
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

  setLight(day, value, delay = 0) {
    this.fields.setLight(day, value, now() + delay);
  }

  setThumb(day, image) {
    this.fields.setThumb(day, image);
  }

  markEmpty(day, isFuture) {
    this.fields.markEmpty(day, isFuture);
  }

  playIntro() {
    this.intro.set(1);
    this.intro.target = 0;
    const row = Math.round(rowOfZ(this.zForProgress(this.progress)));
    this.fields.replayRise(now(), 0.35, row);
  }

  /* ---------------------------------------------------------------- Selección */

  ray(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
  }

  pickDay(clientX, clientY) {
    this.ray(clientX, clientY);
    return this.fields.pick(this.raycaster);
  }

  setHover(day) {
    if (day === this.hoverDay) return;
    this.hoverDay = day;
    this.hoverAmt.set(0);
    this.hoverAmt.target = day ? 1 : 0;
  }

  hitsPhoto(clientX, clientY) {
    const r = this.photoScreenRect();
    if (!r) return false;
    const pad = 16;
    return clientX >= r.left - pad && clientX <= r.left + r.width + pad && clientY >= r.top - pad && clientY <= r.top + r.height + pad;
  }

  isZoomed() {
    return this.zoomTarget === 1;
  }

  focusDay(day) {
    this.selected = day;
    this.zoomTarget = 1;
    this.zoom.target = 1;
    this.lift.target = 1;
    this.lift.set(0);
    this.lift.target = 1;
    this.lift.velocity = 0;
    // La luz de dentro empuja la foto: destello y latido del prisma
    this.glow.set(0);
    this.glow.velocity = 6;
    this.glow.target = 0.35;
    this.pulse.velocity = 1.6;
    this.selectedTop.copy(this.fields.topOf(day));
    this.hero.show(day, this.selectedTop);
  }

  unfocus() {
    this.zoomTarget = 0;
    this.zoom.target = 0;
    this.lift.target = 0;
    this.glow.target = 0;
    this.hero.hide();
  }

  /** Esquinas de la foto en pantalla (px CSS), o null si no hay foto fuera. */
  photoQuad() {
    // El lienzo ocupa toda la pantalla desde (0, 0)
    return this.hero.screenQuad(this.camera, { left: 0, top: 0, width: this.width, height: this.height });
  }

  /** Rectángulo de la foto en pantalla, para que la pantalla completa salga de ahí. */
  photoScreenRect() {
    const q = this.photoQuad();
    if (!q || this.hero.alpha < 0.5) return null;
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
    this.shared.uTime.value = t;
    this.onBeforeStep?.(dt);
    this.step(t, dt);
    this.post.render(this.scene, this.camera);
  }

  step(t, dt) {
    this.focus.target = this.zForProgress(this.progress);
    this.focus.step(dt);
    this.lean.target = THREE.MathUtils.clamp(this.scrollVel * 0.014, -0.14, 0.14);
    this.lean.step(dt);
    for (const s of [this.zoom, this.lift, this.glow, this.pulse, this.hoverAmt, this.parX, this.parY, this.intro]) s.step(dt);

    const z = THREE.MathUtils.clamp(this.zoom.value, -0.04, 1.06);
    if (this.zoomTarget === 0 && this.zoom.value < 0.002 && Math.abs(this.zoom.velocity) < 0.01) {
      this.selected = null;
    }

    // Vuelo de dron: balanceo lateral lento, un poco de altura y alabeo
    const calm = 1 - Math.min(1, Math.max(0, z));
    const swayX = (Math.sin(t * 0.21) * 0.42 + Math.sin(t * 0.083 + 1.3) * 0.22) * calm;
    const swayY = Math.sin(t * 0.29 + 0.6) * 0.14 * calm;
    const roll = (Math.sin(t * 0.21 + 0.9) * 0.014 + this.lean.value * 0.1) * calm;

    const intro = this.intro.value;
    const d = this.distance * (1 + 0.8 * intro);
    const pitch = PITCH + this.lean.value * 0.5 + intro * 0.22;
    const yaw = intro * 0.38 + this.parX.value * 0.03 + swayX * 0.012;
    const fz = this.focus.value;
    const over = this.v1.set(
      Math.sin(yaw) * d * Math.cos(pitch) + this.parX.value * 0.5 + swayX,
      d * Math.sin(pitch) + this.parY.value * 0.35 + swayY,
      fz + Math.cos(yaw) * d * Math.cos(pitch)
    );
    const look = this.v2.set(this.parX.value * 0.2 + swayX * 0.4, 0, fz - this.lean.value * 1.6);

    // Acercamiento: la cámara encuadra la foto que sale del prisma
    if (this.selected && z > 0.0001) {
      const photoCenter = this.v3.copy(this.selectedTop);
      photoCenter.y += 0.42;
      const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
      const tanH = tanV * this.camera.aspect;
      // La foto ocupa ~64 % del alto o ~80 % del ancho
      const dz = Math.max(1.0 / 0.64 / 2 / tanV, 0.7 / 0.8 / 2 / tanH) * 1.06;
      const ox = this.parX.value * 0.08;
      const zoomPos = new THREE.Vector3(
        photoCenter.x + ox,
        photoCenter.y + this.facing.y * dz + this.parY.value * 0.05,
        photoCenter.z + this.facing.z * dz
      );
      over.lerp(zoomPos, z);
      look.lerp(photoCenter, Math.min(1, z));
    }
    this.camera.position.copy(over);
    this.camera.lookAt(look);
    this.camera.rotateZ(roll);
    this.shared.uFogStart.value = over.distanceTo(look) * 0.7;

    // La foto que sale del prisma
    this.hero.update(this.lift.value, this.glow.value, this.facing, t);
    this.camera.updateMatrixWorld();
    this.onHero?.(this.hero.alpha > 0.001 ? this.photoQuad() : null, this.hero.alpha);

    const phase = yearPhaseAtZ(fz, this.rows);
    applyAtmosphere(phase, seasonWeights(phase), { shared: this.shared, sun: this.sun, hemi: this.hemi, renderer: this.renderer }, this.atmo);
    this.shared.uWindOffset.value.x += dt * (0.01 + this.atmo.wind * 0.03);
    this.shared.uWindOffset.value.y += dt * 0.004;

    this.fields.update({
      focus: THREE.MathUtils.clamp(z, 0, 1),
      selected: this.selected,
      hover: this.hoverDay,
      hoverAmt: this.hoverAmt.value,
      pulse: this.pulse.value * 0.08,
      glow: Math.max(0, this.glow.value),
      wet: this.atmo.wet
    });

    // Sol y sombras centrados en lo que se ve
    this.center.set(0, 0, fz - 3 * CELL_Z);
    if (this.selected && z > 0.3) this.center.lerp(this.v3.set(this.selectedTop.x, 0, this.selectedTop.z), Math.min(1, z));
    this.sun.target.position.copy(this.center);
    this.sun.position.copy(this.center).addScaledVector(this.shared.uSunDir.value, 40);

    this.sky.position.copy(this.camera.position);
    this.weather.update(this.v3.set(look.x, 0, look.z), this.atmo, z > 0.5 ? 0.5 : 0);

    // Profundidad de campo: franja nítida en el centro; al acercarse, la foto entera queda nítida
    this.post.setFocus(0.5, 0.32 + 0.18 * Math.min(1, Math.max(0, z)), 0.45);

    this.onAtmosphere?.(this.atmo);

    const row = Math.round(rowOfZ(fz));
    if (row !== this.lastFocusRow) {
      this.lastFocusRow = row;
      this.onFocusRow?.(row);
    }
  }

  dispose() {
    this.stop();
    this.fields.dispose();
    this.ground.geometry.dispose();
    this.ground.material.dispose();
    this.weather.dispose();
    this.trees.dispose();
    this.post.dispose();
    this.renderer.dispose();
  }
}
