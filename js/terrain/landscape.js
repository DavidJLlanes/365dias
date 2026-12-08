/**
 * Terreno de luz · Escena
 * Renderizador propio (no toca la sala), cámara a vista de pájaro que recorre el año
 * con el scroll, acercamiento suave a un día y bucle de dibujo con calidad adaptativa.
 */
import * as THREE from 'three';
import { GRID_WIDTH, rowCount, yearPhaseAtZ } from './layout.js?v=32';
import { PrismField } from './prisms.js?v=32';
import { createSeasonLayers, mixSeasons, seasonWeights, SKY } from './seasons.js?v=32';

const FOV = 42;
const PITCH = THREE.MathUtils.degToRad(52);
const ZOOM_PITCH = THREE.MathUtils.degToRad(24);
const ZOOM_SECONDS = 1.15;
const CARD_HEIGHT = 1.35;

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const damp = (current, target, lambda, dt) => target + (current - target) * Math.exp(-lambda * dt);
const now = () => performance.now() / 1000;

export class Landscape {
  constructor(canvas, { year, total }) {
    this.canvas = canvas;
    this.year = year;
    this.total = total;
    this.rows = rowCount(year);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.maxPixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.pixelRatio = this.maxPixelRatio;
    this.quality = 1;

    this.scene = new THREE.Scene();
    this.skyColor = new THREE.Color(SKY[0]);
    this.scene.background = this.skyColor;
    this.scene.fog = new THREE.Fog(this.skyColor, 10, 40);

    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 200);

    // Luz para los árboles (los prismas y el suelo llevan su propio sombreado)
    this.scene.add(new THREE.HemisphereLight('#c8d4ff', '#1a140c', 1.1));
    const sun = new THREE.DirectionalLight('#fff1dc', 1.6);
    sun.position.set(-4, 8, 3);
    this.scene.add(sun);

    this.prisms = new PrismField(year, total);
    this.seasons = createSeasonLayers(this.rows, { quality: this.quality });
    this.scene.add(this.seasons.ground, this.seasons.trees, this.prisms.mesh, this.seasons.particles);

    // Tarjeta con la foto que flota sobre el prisma elegido
    this.card = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, fog: false, toneMapped: false })
    );
    this.card.visible = false;
    this.card.renderOrder = 10;
    this.scene.add(this.card);
    this.textureLoader = new THREE.TextureLoader();

    // Estado de la cámara
    this.progress = 0; //       0..1 del scroll
    this.focusZ = this.zForProgress(0);
    this.zoom = { value: 0, from: 0, to: 0, t0: 0 };
    this.selected = null;
    this.selectedCenter = new THREE.Vector3();
    this.intro = { t0: -10, from: 1 };

    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.tmpA = new THREE.Vector3();
    this.tmpB = new THREE.Vector3();
    this.tmpC = new THREE.Vector3();

    this.running = false;
    this.paused = false;
    this.lastT = now();
    this.frameAvg = 16.7;
    this.frames = 0;
    this.onFocusDay = null;
    this.lastFocusDay = 0;
    this.loop = this.loop.bind(this);

    this.resize();
  }

  /* ---------------------------------------------------------------- Tamaño */

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.width = w;
    this.height = h;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.seasons.setPixelRatio(this.pixelRatio, h);

    // En el móvil (vertical) la rejilla ocupa ~82 % del ancho y el paisaje llena los lados;
    // en pantallas anchas se estrecha para ver más semanas de golpe
    const aspect = this.camera.aspect;
    const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const tanH = tanV * aspect;
    const share = aspect <= 1 ? 0.82 : Math.max(0.4, 0.82 - (aspect - 1) * 0.6);
    this.distance = Math.max(GRID_WIDTH / share / 2 / tanH, 9);
  }

  /* ---------------------------------------------------------------- Scroll */

  zForProgress(p) {
    // Al principio enero ya llena la pantalla; al final diciembre queda en el centro
    const start = -5;
    const end = -(this.rows - 3);
    return start + (end - start) * p;
  }

  setProgress(p) {
    this.progress = Math.min(1, Math.max(0, p));
  }

  /* ---------------------------------------------------------------- Luz */

  setLight(day, value, delay = 0) {
    this.prisms.setLight(day, value, now() + delay);
  }

  markEmpty(day, isFuture) {
    this.prisms.markEmpty(day, isFuture);
  }

  /** Entrada: la cámara baja desde más alto mientras los prismas crecen en ola. */
  playIntro() {
    this.intro = { t0: now(), from: 1 };
    this.prisms.replayRise(now(), 0.25);
    this.focusZ = this.zForProgress(this.progress);
  }

  /* ---------------------------------------------------------------- Selección */

  pickDay(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    return this.prisms.pick(this.raycaster);
  }

  hitsCard(clientX, clientY) {
    if (!this.card.visible) return false;
    const rect = this.cardScreenRect();
    if (!rect) return false;
    const pad = 12;
    return clientX >= rect.left - pad && clientX <= rect.left + rect.width + pad &&
      clientY >= rect.top - pad && clientY <= rect.top + rect.height + pad;
  }

  isZoomed() {
    return this.zoom.to === 1;
  }

  /** Acercamiento suave al día y su foto flotando encima. */
  focusDay(day, imageUrl) {
    this.selected = day;
    const top = this.prisms.topOf(day);
    this.card.visible = false;
    this.cardAspect = 0.7;
    this.card.material.opacity = 0;
    this.selectedCenter.set(top.x, top.y + 0.28 + CARD_HEIGHT / 2, top.z);

    const token = (this.cardToken = Symbol('card'));
    if (imageUrl) {
      this.textureLoader.load(imageUrl, (tex) => {
        if (this.cardToken !== token) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
        this.card.material.map?.dispose();
        this.card.material.map = tex;
        this.card.material.needsUpdate = true;
        this.cardAspect = tex.image.width / tex.image.height || 0.7;
        this.card.visible = true;
      });
    }
    this.animateZoom(1);
  }

  unfocus() {
    this.animateZoom(0);
  }

  animateZoom(to) {
    this.zoom = { value: this.zoom.value, from: this.zoom.value, to, t0: now() };
  }

  /** Rectángulo de la foto en pantalla (px CSS), para que la pantalla completa salga de ahí. */
  cardScreenRect() {
    if (!this.card.visible) return null;
    this.card.updateMatrixWorld();
    const corners = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
    const r = this.canvas.getBoundingClientRect();
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const [x, y] of corners) {
      this.tmpA.set(x, y, 0).applyMatrix4(this.card.matrixWorld).project(this.camera);
      const sx = r.left + (this.tmpA.x + 1) / 2 * r.width;
      const sy = r.top + (1 - this.tmpA.y) / 2 * r.height;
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

  loop() {
    if (!this.running || this.paused) return;
    requestAnimationFrame(this.loop);
    const t = now();
    const dt = Math.min(0.1, t - this.lastT);
    this.lastT = t;
    this.adaptQuality(dt);
    this.updateCamera(t, dt);

    const z = this.zoom;
    this.prisms.update(t, z.value, this.selected);
    this.seasons.update(t);
    this.renderer.render(this.scene, this.camera);
  }

  updateCamera(t, dt) {
    // Zoom con curva propia (sin saltos aunque se toque a mitad)
    const z = this.zoom;
    const k = Math.min(1, (t - z.t0) / ZOOM_SECONDS);
    z.value = z.from + (z.to - z.from) * easeInOut(k);
    if (z.to === 0 && k >= 1) {
      this.card.visible = false;
      this.selected = null;
    }

    // Recorrido del año, amortiguado para que el scroll se sienta líquido
    this.focusZ = damp(this.focusZ, this.zForProgress(this.progress), 7, dt);

    // Entrada: baja desde más alto durante 2,4 s
    const ik = Math.min(1, (t - this.intro.t0) / 2.4);
    const lift = 1 + 0.55 * (1 - easeInOut(ik));

    const d = this.distance * lift;
    const over = this.tmpA.set(0, d * Math.sin(PITCH), this.focusZ + d * Math.cos(PITCH));
    const overLook = this.tmpB.set(0, 0, this.focusZ);
    let pos = over;
    let look = overLook;

    if (z.value > 0.0001 && this.selected) {
      const c = this.selectedCenter;
      const cardW = CARD_HEIGHT * (this.cardAspect || 0.7);
      const tanV = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
      const tanH = tanV * this.camera.aspect;
      const dz = Math.max(CARD_HEIGHT / 0.46 / 2 / tanV, cardW / 0.72 / 2 / tanH);
      const zoomPos = this.tmpC.set(c.x * 0.6, c.y + dz * Math.sin(ZOOM_PITCH), c.z + dz * Math.cos(ZOOM_PITCH));
      pos = over.lerp(zoomPos, z.value);
      look = overLook.lerp(c, z.value);
    }
    this.camera.position.copy(pos);
    this.camera.lookAt(look);

    // Tarjeta de la foto
    if (this.card.visible) {
      const a = Math.min(1, Math.max(0, (z.value - 0.35) / 0.5));
      this.card.material.opacity = a;
      const s = 0.92 + 0.08 * a;
      this.card.scale.set(CARD_HEIGHT * this.cardAspect * s, CARD_HEIGHT * s, 1);
      this.card.position.copy(this.selectedCenter);
      this.card.position.y += (1 - a) * -0.25;
      this.card.quaternion.copy(this.camera.quaternion);
    }

    // Color del cielo y niebla según la estación que se mira
    const phase = yearPhaseAtZ(look.z, this.rows);
    mixSeasons(seasonWeights(phase), SKY, this.skyColor);
    this.scene.fog.color.copy(this.skyColor);
    const camDist = pos.distanceTo(look);
    this.scene.fog.near = camDist * 0.8;
    this.scene.fog.far = camDist * 2.3 + 6;

    // Día que hay en el centro, para el rótulo del mes
    const row = Math.round(-this.focusZ);
    if (row !== this.lastFocusDay) {
      this.lastFocusDay = row;
      this.onFocusDay?.(row);
    }
  }

  /** Si el móvil no llega a 60 fps, baja resolución y luego partículas. */
  adaptQuality(dt) {
    this.frameAvg = this.frameAvg * 0.94 + dt * 1000 * 0.06;
    this.frames++;
    if (this.frames < 90 || this.frames % 45 !== 0) return;
    if (this.frameAvg > 19.5) {
      if (this.pixelRatio > 1.01) {
        this.pixelRatio = Math.max(1, this.pixelRatio - 0.35);
        this.resize();
      } else if (this.quality > 0.4) {
        this.quality = 0.4;
        this.seasons.setQuality(this.quality);
      }
    }
  }

  dispose() {
    this.stop();
    this.prisms.dispose();
    this.seasons.dispose();
    this.card.material.map?.dispose();
    this.card.material.dispose();
    this.card.geometry.dispose();
    this.renderer.dispose();
  }
}
