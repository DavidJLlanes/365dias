/**
 * Terreno de luz · Escena
 * Renderizador propio (no toca la sala), sol con sombras, cielo, nubes, tiempo y una
 * cámara movida por muelles: sigue al scroll con un ligero retraso, se inclina con la
 * velocidad, responde al puntero con paralaje y se acerca a un día con un leve rebote.
 * La calidad se adapta sola para mantener los 60 fps.
 */
import * as THREE from 'three';
import { GRID_WIDTH, rowCount, yearPhaseAtZ } from './layout.js?v=33';
import { PrismField } from './prisms.js?v=33';
import { createSeasonLayers, seasonWeights } from './seasons.js?v=33';
import { applyAtmosphere, createSharedUniforms, patchStandardMaterial } from './atmosphere.js?v=33';
import { createSky } from './sky.js?v=33';
import { createClouds } from './clouds.js?v=33';
import { createWeather } from './weather.js?v=33';
import { TerrainPostFX } from './postfx.js?v=33';
import { Spring } from './physics.js?v=33';

const FOV = 40;
const PITCH = THREE.MathUtils.degToRad(47);
const ZOOM_PITCH = THREE.MathUtils.degToRad(13);
const CARD_HEIGHT = 1.3;
const CLOUD_Y = 5.8;
const now = () => performance.now() / 1000;

/* Niveles de calidad: se baja de uno en uno si no se llega a 60 fps */
const TIERS = [
  { pixelRatio: 1, shadows: 0, bloom: false, weather: 0.45 },
  { pixelRatio: 1.25, shadows: 1024, bloom: false, weather: 0.7 },
  { pixelRatio: 1.5, shadows: 1024, bloom: true, weather: 1 },
  { pixelRatio: 2, shadows: 2048, bloom: true, weather: 1 }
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
    this.tier = coarse ? 2 : 3;
    this.maxPixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 400);
    this.shared = createSharedUniforms();
    this.shared.uCloudY.value = CLOUD_Y;

    // Luces: cielo/suelo y el sol, que proyecta sombras
    this.hemi = new THREE.HemisphereLight('#9db7c9', '#1f2a1c', 1);
    this.sun = new THREE.DirectionalLight('#ffffff', 2);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = -15; sc.right = 15; sc.top = 22; sc.bottom = -22; sc.near = 1; sc.far = 90;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.sun.shadow.radius = 3;
    this.scene.add(this.hemi, this.sun, this.sun.target);

    const patch = patchStandardMaterial;
    this.sky = createSky(this.shared);
    this.layers = createSeasonLayers(this.rows, this.shared, patch);
    this.prisms = new PrismField(year, total, this.shared, patch);
    this.clouds = createClouds(this.shared);
    this.weather = createWeather(this.shared);
    this.scene.add(this.sky, this.layers.ground, this.layers.trees, this.prisms.mesh, this.clouds.mesh, this.weather.group);

    this.createCard();
    this.post = new TerrainPostFX(this.renderer, this.scene, this.camera);

    // Estado de cámara (todo con muelles)
    this.progress = 0;
    this.scrollVel = 0;
    this.focus = new Spring(this.zForProgress(0), { stiffness: 64, damping: 15 });
    this.lean = new Spring(0, { stiffness: 90, damping: 16 });
    this.zoom = new Spring(0, { stiffness: 34, damping: 10.2 });
    this.cardScale = new Spring(0, { stiffness: 190, damping: 13 });
    this.pulse = new Spring(0, { stiffness: 260, damping: 9 });
    this.hoverAmt = new Spring(0, { stiffness: 220, damping: 20 });
    this.parX = new Spring(0, { stiffness: 18, damping: 8 });
    this.parY = new Spring(0, { stiffness: 18, damping: 8 });
    this.intro = new Spring(0, { stiffness: 10, damping: 6.2 });
    this.selected = null;
    this.zoomTarget = 0;
    this.hoverDay = null;
    this.selectedCenter = new THREE.Vector3();
    this.cardAspect = 0.7;

    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.v1 = new THREE.Vector3();
    this.v2 = new THREE.Vector3();
    this.v3 = new THREE.Vector3();
    this.center = new THREE.Vector3();
    this.atmo = {};

    this.running = false;
    this.paused = false;
    this.lastT = now();
    this.frameAvg = 16.7;
    this.frames = 0;
    this.onFocusRow = null;
    this.lastFocusRow = -1;
    this.loop = this.loop.bind(this);

    this.applyTier();
    this.resize();
  }

  /* ---------------------------------------------------------------- Tarjeta */

  createCard() {
    this.card = new THREE.Group();
    this.cardPaper = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ color: '#f3efe7', transparent: true, opacity: 0, toneMapped: false })
    );
    this.cardPhoto = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, toneMapped: false })
    );
    this.cardPhoto.position.z = 0.002;
    this.cardPaper.castShadow = true;
    this.card.add(this.cardPaper, this.cardPhoto);
    this.card.visible = false;
    this.card.renderOrder = 20;
    this.scene.add(this.card);
    this.textureLoader = new THREE.TextureLoader();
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
    this.post.enabled = t.bloom;
    this.weather.setQuality(t.weather);
    // Los materiales tienen que recompilar si cambian las sombras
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

    // En el móvil la rejilla ocupa ~86 % del ancho; en pantallas anchas se estrecha
    const aspect = this.camera.aspect;
    const tanH = tanV * aspect;
    const share = aspect <= 1 ? 0.86 : Math.max(0.4, 0.82 - (aspect - 1) * 0.6);
    // Siempre por encima de las nubes, para mirar a través de ellas
    this.distance = Math.max(GRID_WIDTH / share / 2 / tanH, 12.5);
  }

  /* ---------------------------------------------------------------- Scroll */

  zForProgress(p) {
    const start = -3;
    const end = -(this.rows - 3);
    return start + (end - start) * p;
  }

  progressForRow(row) {
    const start = this.zForProgress(0);
    const end = this.zForProgress(1);
    return (-row - start) / (end - start);
  }

  /** p puede salirse de 0..1 durante el rebote elástico: la cámara lo sigue. */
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

  /* ---------------------------------------------------------------- Luz de los días */

  setLight(day, value, delay = 0) {
    this.prisms.setLight(day, value, now() + delay);
  }

  markEmpty(day, isFuture) {
    this.prisms.markEmpty(day, isFuture);
  }

  /** Entrada: la cámara baja girando mientras los prismas crecen en ola desde el centro. */
  playIntro() {
    this.intro.set(1);
    this.intro.target = 0;
    const row = Math.round(-this.zForProgress(this.progress));
    this.prisms.replayRise(now(), 0.35, row);
  }

  /* ---------------------------------------------------------------- Selección */

  ray(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
  }

  pickDay(clientX, clientY) {
    this.ray(clientX, clientY);
    return this.prisms.pick(this.raycaster);
  }

  setHover(day) {
    if (day === this.hoverDay) return;
    this.hoverDay = day;
    this.hoverAmt.set(0);
    this.hoverAmt.target = day ? 1 : 0;
  }

  hitsCard(clientX, clientY) {
    if (!this.card.visible) return false;
    const r = this.cardScreenRect();
    if (!r) return false;
    const pad = 14;
    return clientX >= r.left - pad && clientX <= r.left + r.width + pad && clientY >= r.top - pad && clientY <= r.top + r.height + pad;
  }

  isZoomed() {
    return this.zoomTarget === 1;
  }

  focusDay(day, imageUrl) {
    this.selected = day;
    this.zoomTarget = 1;
    this.zoom.target = 1;
    this.pulse.velocity = 2.4; // latido elástico del prisma
    const top = this.prisms.topOf(day);
    this.selectedCenter.set(top.x, top.y + 0.32 + CARD_HEIGHT / 2, top.z);
    this.card.visible = false;
    this.cardScale.set(0);
    this.cardPhoto.material.opacity = 0;
    this.cardPaper.material.opacity = 0;

    const token = (this.cardToken = Symbol('card'));
    if (!imageUrl) return;
    this.textureLoader.load(imageUrl, (tex) => {
      if (this.cardToken !== token) {
        tex.dispose();
        return;
      }
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      this.cardPhoto.material.map?.dispose();
      this.cardPhoto.material.map = tex;
      this.cardPhoto.material.needsUpdate = true;
      this.cardAspect = tex.image.width / tex.image.height || 0.7;
      this.card.visible = true;
    });
  }

  unfocus() {
    this.zoomTarget = 0;
    this.zoom.target = 0;
  }

  /** Rectángulo de la foto en pantalla (px CSS), para que la pantalla completa salga de ahí. */
  cardScreenRect() {
    if (!this.card.visible) return null;
    this.card.updateMatrixWorld(true);
    const r = this.canvas.getBoundingClientRect();
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const [x, y] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
      this.v1.set(x, y, 0).applyMatrix4(this.cardPhoto.matrixWorld).project(this.camera);
      const sx = r.left + ((this.v1.x + 1) / 2) * r.width;
      const sy = r.top + ((1 - this.v1.y) / 2) * r.height;
      minX = Math.min(minX, sx); maxX = Math.max(maxX, sx);
      minY = Math.min(minY, sy); maxY = Math.max(maxY, sy);
    }
    return { left: minX, top: minY, width: maxX - minX, height: maxY - minY };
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

  /** Un fotograma inmediato (para que la pantalla completa vuelva sobre la imagen correcta). */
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
    // Muelles
    this.focus.target = this.zForProgress(this.progress);
    this.focus.step(dt);
    this.lean.target = THREE.MathUtils.clamp(this.scrollVel * 0.018, -0.16, 0.16);
    this.lean.step(dt);
    this.zoom.step(dt);
    this.pulse.step(dt);
    this.hoverAmt.step(dt);
    this.parX.step(dt);
    this.parY.step(dt);
    this.intro.step(dt);
    this.cardScale.target = this.zoom.value > 0.45 && this.zoomTarget === 1 ? 1 : 0;
    this.cardScale.step(dt);

    const z = THREE.MathUtils.clamp(this.zoom.value, -0.05, 1.08);
    if (this.zoomTarget === 0 && this.zoom.value < 0.002 && Math.abs(this.zoom.velocity) < 0.01) {
      this.card.visible = false;
      this.selected = null;
    }

    // Pose a vista de pájaro: se inclina un poco con la velocidad del scroll
    const intro = this.intro.value;
    const d = this.distance * (1 + 0.85 * intro);
    const pitch = PITCH + this.lean.value * 0.6 + intro * 0.25;
    const yaw = intro * 0.42 + this.parX.value * 0.035;
    const fz = this.focus.value;
    const over = this.v1.set(
      Math.sin(yaw) * d * Math.cos(pitch) + this.parX.value * 0.6,
      d * Math.sin(pitch) + this.parY.value * 0.4,
      fz + Math.cos(yaw) * d * Math.cos(pitch)
    );
    const look = this.v2.set(this.parX.value * 0.25, 0, fz - this.lean.value * 2.0);

    // Pose de acercamiento a la foto (con paralaje propio)
    if (this.selected && z > 0.0001) {
      const c = this.selectedCenter;
      const cardW = CARD_HEIGHT * this.cardAspect;
      const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
      const tanH = tanV * this.camera.aspect;
      const dz = Math.max(CARD_HEIGHT / 0.5 / 2 / tanV, cardW / 0.74 / 2 / tanH);
      const orbit = this.parX.value * 0.22;
      const zoomPos = this.v3.set(
        c.x + Math.sin(orbit) * dz * Math.cos(ZOOM_PITCH),
        c.y + dz * Math.sin(ZOOM_PITCH) + this.parY.value * 0.15,
        c.z + Math.cos(orbit) * dz * Math.cos(ZOOM_PITCH)
      );
      over.lerp(zoomPos, z);
      look.lerp(c, Math.min(1, z));
    }
    this.camera.position.copy(over);
    this.camera.lookAt(look);
    this.shared.uFogStart.value = over.distanceTo(look) * 0.75;
    // Ligero alabeo al desplazarse deprisa
    this.camera.rotateZ(this.lean.value * 0.12 * (1 - Math.min(1, z)));

    // Tarjeta flotante: aparece con rebote y flota
    if (this.card.visible) {
      const s = Math.max(0, this.cardScale.value);
      const a = Math.min(1, s * 1.4);
      this.cardPhoto.material.opacity = a;
      this.cardPaper.material.opacity = a;
      const h = CARD_HEIGHT;
      const w = h * this.cardAspect;
      const border = 0.06;
      this.cardPhoto.scale.set(w, h, 1);
      this.cardPaper.scale.set(w + border * 2, h + border * 2, 1);
      this.card.scale.setScalar(0.6 + 0.4 * s);
      this.card.position.copy(this.selectedCenter);
      this.card.position.y += Math.sin(t * 1.1) * 0.035 - (1 - s) * 0.3;
      this.card.quaternion.copy(this.camera.quaternion);
      this.card.rotateY(this.parX.value * -0.08 + Math.sin(t * 0.7) * 0.015);
      this.card.rotateX(this.parY.value * 0.05);
    }

    // Prismas
    this.prisms.update({
      focus: THREE.MathUtils.clamp(z, 0, 1),
      selected: this.selected,
      hover: this.hoverDay,
      hoverAmt: this.hoverAmt.value,
      pulse: this.pulse.value * 0.12
    });

    // Clima de la estación que se está mirando
    const phase = yearPhaseAtZ(fz, this.rows);
    applyAtmosphere(seasonWeights(phase), { shared: this.shared, sun: this.sun, hemi: this.hemi, renderer: this.renderer }, this.atmo);
    this.shared.uWindOffset.value.x += dt * (0.01 + this.atmo.wind * 0.03);
    this.shared.uWindOffset.value.y += dt * 0.004;

    // Sol y sombras centrados en lo que se ve
    this.center.set(0, 0, fz - 3);
    if (this.selected && z > 0.3) this.center.lerp(this.v3.set(this.selectedCenter.x, 0, this.selectedCenter.z), Math.min(1, z));
    this.sun.target.position.copy(this.center);
    this.sun.position.copy(this.center).addScaledVector(this.shared.uSunDir.value, 40);

    this.sky.position.copy(this.camera.position);
    this.clouds.follow(this.camera.position.x, this.camera.position.z, CLOUD_Y);
    this.weather.update(this.v3.set(look.x, 0, look.z), this.atmo, 0);

    // Fila central, para el rótulo del mes
    const row = Math.round(-fz);
    if (row !== this.lastFocusRow) {
      this.lastFocusRow = row;
      this.onFocusRow?.(row);
    }
  }

  dispose() {
    this.stop();
    this.prisms.dispose();
    this.layers.dispose();
    this.weather.dispose();
    this.post.dispose();
    this.cardPhoto.material.map?.dispose();
    this.renderer.dispose();
  }
}
