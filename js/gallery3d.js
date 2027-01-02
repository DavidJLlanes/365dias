import { createDust, createReflections, museumGlass, roomLight } from './atmosphere.js?v=43';
import * as THREE from 'three';
import gsap from 'gsap';
import { GALLERY_CONFIG, formatDayInfo, stepDayByDays, stepDayByMonths } from './config.js?v=42';
import { createOpeningTitleTexture, createPillarGlowTexture } from './textures.js?v=47';
import { createGallerySpotlights } from './spotlights.js?v=43';
import { createGalleryCeiling } from './ceiling.js?v=42';
import { createFloorMaterial, createWallMaterial, getActiveFinish } from './finishes.js?v=43';
import { createFrameMesh, createFrameShadows, getFrameMetrics } from './frames.js?v=42';
import { PostFX, postFxEnabled } from './postfx.js?v=42';

const TWO_PI = Math.PI * 2;

function normalizeAngle(rad) {
  let a = rad % TWO_PI;
  if (a < 0) a += TWO_PI;
  return a;
}

function shortestAngleDiff(from, to) {
  let diff = (to - from) % TWO_PI;
  if (diff > Math.PI) diff -= TWO_PI;
  if (diff < -Math.PI) diff += TWO_PI;
  return diff;
}

export class Gallery3D {
  constructor(container, textureManager, callbacks, { canvas, context, lite, initialDay, onFailure }) {
    this.lite = lite;
    this.initialDay = initialDay;
    this.maxRatio = Math.min(window.devicePixelRatio || 1, lite ? 1.25 : 2);
    this.onFailure = error => {
      if (this.failed || this.destroyed) return;
      this.failed = true;
      queueMicrotask(() => { if (!this.destroyed) onFailure(error); });
    };
    this.container = container;
    this.textureManager = textureManager;
    this.callbacks = callbacks;

    this.mode = 'intro'; // 'intro' | 'gallery' | 'detail' | 'topdown'
    this.activeDay = 1;
    this.hoveredTopDownDay = null;
    this.isTransitioning = false;
    this.isFlightControlled = false;
    this.topDownVoidMix = 0;
    this.topDownDaySelected = false;
    this.renderPaused = false;
    this.preTopDownState = null;
    this.activeCamTween = null;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#9c9588');
    this.scene.fog = new THREE.FogExp2('#9c9588', 0.008);

    this.baseFov = 48;
    this.detailFov = 44.5;
    this.targetFov = this.baseFov;
    // Sala completa: más ángulo y cámara retirada del muro (getRoomFraming)
    this.roomView = false;
    this.roomFlight = false;
    this.roomRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.pinch = new Map();

    this.camera = new THREE.PerspectiveCamera(
      this.baseFov,
      window.innerWidth / window.innerHeight,
      0.1,
      2500
    );
    this.camera.position.set(0, 0, GALLERY_CONFIG.centerOffsetRadius);

    this.renderer = new THREE.WebGLRenderer({
      canvas, context, antialias: !lite
    });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(this.maxRatio);
    this.renderer.debug.onShaderError = () => this.onFailure(new Error('Error al compilar un shader WebGL'));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

    // Brillo, desenfoque del fondo en el detalle, viñeta y grano (si falla, se dibuja sin él)
    this.postfx = null;
    if (!lite && postFxEnabled() && context.getExtension('EXT_color_buffer_float')) {
      try {
        this.postfx = new PostFX(this.renderer, this.scene, this.camera);
      } catch (err) {
        console.warn('Postproceso desactivado:', err);
        this.postfx = null;
      }
    }

    // Estado de orientación, inercia y movimiento suave en galería
    this.yaw = 0; // 0 mira hacia -Z (Día 1)
    this.pitch = 0;
    this.roll = 0;
    this.targetYaw = 0;
    this.targetPitch = 0;
    this.velYaw = 0;
    this.velPitch = 0;
    this.camPos = new THREE.Vector3(0, 0, GALLERY_CONFIG.centerOffsetRadius);
    this.targetCamPos = new THREE.Vector3(0, 0, GALLERY_CONFIG.centerOffsetRadius);
    this.prevCamPos = new THREE.Vector3(0, 0, GALLERY_CONFIG.centerOffsetRadius);
    this.lookTarget = new THREE.Vector3(0, 0, -GALLERY_CONFIG.ringRadius);

    // Controles de entrada
    this.keys = new Set();
    this.isDragging = false;
    this.pointerDownPos = { x: 0, y: 0 };
    this.lastPointerPos = { x: 0, y: 0 };
    this.pointerMoved = false;
    this.pointerNDC = new THREE.Vector2();
    this.raycaster = new THREE.Raycaster();

    // Colecciones de escena
    this.paintings = [];
    // Cuadros a resolución completa, del menos al más reciente. Cada uno ocupa ~8 MB de GPU:
    // sin tope, recorrer la sala en el móvil acaba agotando la memoria y perdiendo el WebGL
    this.fullLru = new Map();
    this.maxFullTextures = lite ? 16 : 64;
    this.paintingMeshes = [];
    this.bokehParticles = null;
    this.bokehUniforms = null;
    this.pillarGroup = null;
    this.wallMesh = null;
    this.floorMesh = null;
    this.ceiling = null;
    this.finish = getActiveFinish();
    this.spotlights = null;
    this.topDownHitRing = null;
    this.openingTitleMesh = null;

    this.clock = new THREE.Clock();
    this.lastReportedDay = 1;
    this.preloadTimer = null;

    // Objetos reutilizables para evitar allocaciones en el loop de 60fps
    this.colorPillar = new THREE.Color(this.finish.fogCenter);
    this.colorWall = new THREE.Color(this.finish.fog);
    this.colorVoid = new THREE.Color('#000000');
    this.colorSky = new THREE.Color('#5e5a54');
    this.tempColor = new THREE.Color();
    this.tempForward = new THREE.Vector3();
    this.tempRight = new THREE.Vector3();
    this.tempMat4 = new THREE.Matrix4();
    this.tempQuatStart = new THREE.Quaternion();
    this.tempQuatEnd = new THREE.Quaternion();
    this.tempVecOrigin = new THREE.Vector3(0, 0, 0);
    this.tempVecUpTopDown = new THREE.Vector3(0, 0, -1);
    this.tempVecUpGallery = new THREE.Vector3(0, 1, 0);

    try {
      this.buildScene();
      this.bindEvents();
      canvas.addEventListener('webglcontextlost', this.onFailure);
      if (context.isContextLost()) throw new Error('Contexto WebGL perdido');
      this.startLoop();
    } catch (error) {
      this.destroy();
      throw error;
    }
  }

  buildScene() {
    const R = GALLERY_CONFIG.ringRadius;

    const hemiLight = new THREE.HemisphereLight(0xffffff, 0x888888, 1.35);
    this.scene.add(hemiLight);

    const dirLight = new THREE.DirectionalLight(0xfff8ea, 0.7);
    dirLight.position.set(0, 40, 0);
    this.scene.add(dirLight);

    const floorY = GALLERY_CONFIG.floorY;
    const ceilingY = GALLERY_CONFIG.architecture.ceilingY;

    // 1. Suelo de la sala (acabado por píxel en finishes.js)
    const floorGeo = new THREE.CircleGeometry(R + 0.5, 256);
    this.floorMesh = new THREE.Mesh(floorGeo, createFloorMaterial(this.finish));
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.position.y = floorY;
    this.scene.add(this.floorMesh);

    // 1b. Techo alto con lamas, ranura LED y claraboya (oculto desde la Vista Cenital)
    this.ceiling = createGalleryCeiling(this.scene, this.finish);

    // 1c. Carril de techo y focos de museo (la luz de la pared sale de cada foco)
    this.spotlights = createGallerySpotlights(this.scene, this.renderer, {
      wallIntensityScale: this.finish.washScale
    });

    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.reflections = createReflections();
    this.floorMesh.material.uniforms.uPhotos.value = this.reflections.map;
    this.dust = createDust(this.spotlights.rig);
    this.scene.add(this.dust);
    const refreshLight = () => {
      const color = roomLight(new Date());
      this.spotlights.setLight(color);
      this.floorMesh.material.uniforms.uLight.value.copy(color);
      this.dust.material.uniforms.tint.value.copy(color);
      hemiLight.color.copy(color);
      dirLight.color.copy(color);
    };
    refreshLight();
    this.lightTimer = setInterval(refreshLight, 60000);

    // 2. Pared cilíndrica del suelo al techo
    const wallHeight = ceilingY - floorY + 0.6;
    const wallGeo = new THREE.CylinderGeometry(R + 0.16, R + 0.16, wallHeight, 512, 1, true);
    this.wallMesh = new THREE.Mesh(wallGeo, createWallMaterial(this.finish));
    this.wallMesh.position.y = floorY - 0.3 + wallHeight / 2;
    this.wallMesh.renderOrder = 1;
    this.scene.add(this.wallMesh);

    // Anillo invisible para raycasting en Vista Cenital
    const hitRingGeo = new THREE.RingGeometry(R - 14, R + 8, 128);
    const hitRingMat = new THREE.MeshBasicMaterial({
      visible: false,
      side: THREE.DoubleSide
    });
    this.topDownHitRing = new THREE.Mesh(hitRingGeo, hitRingMat);
    this.topDownHitRing.rotation.x = -Math.PI / 2;
    this.topDownHitRing.position.y = 0;
    this.scene.add(this.topDownHitRing);

    // 3. Resplandor central en suelo y partículas bokeh en GPU
    this.buildLightPillar();
    this.buildBokehParticles();

    // 4. Los 365 cuadros en círculo
    this.buildPaintings();

    // 5. Título luminoso "El comienzo" sobre el cuadro 1
    const titleTex = createOpeningTitleTexture(GALLERY_CONFIG.openingTitle);
    const titleGeo = new THREE.PlaneGeometry(3.2, 0.8);
    const titleMat = new THREE.MeshBasicMaterial({
      map: titleTex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      opacity: 0.96
    });
    this.openingTitleMesh = new THREE.Mesh(titleGeo, titleMat);
    this.openingTitleMesh.position.set(0, 1.92, -(R - 0.25));
    this.openingTitleMesh.renderOrder = 5;
    this.scene.add(this.openingTitleMesh);
  }

  buildLightPillar() {
    this.pillarGroup = new THREE.Group();
    const glowTex = createPillarGlowTexture();

    const capGeo = new THREE.PlaneGeometry(11, 11);
    const capMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      color: 0xfff8e4,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const capMesh = new THREE.Mesh(capGeo, capMat);
    capMesh.rotation.x = -Math.PI / 2;
    capMesh.position.y = -4.16;
    this.pillarGroup.add(capMesh);

    this.scene.add(this.pillarGroup);
  }

  buildBokehParticles() {
    const count = 420;
    const positions = new Float32Array(count * 3);
    const speeds = new Float32Array(count);
    const phases = new Float32Array(count);
    const sizes = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const radius = 1.5 + Math.pow(Math.random(), 0.7) * 58;
      const angle = Math.random() * TWO_PI;
      positions[i * 3] = Math.cos(angle) * radius;
      positions[i * 3 + 1] = (Math.random() - 0.35) * 28;
      positions[i * 3 + 2] = Math.sin(angle) * radius;
      speeds[i] = 0.2 + Math.random() * 0.55;
      phases[i] = Math.random() * TWO_PI;
      sizes[i] = 0.65 + Math.random() * 0.85;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

    this.bokehUniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: this.renderer.getPixelRatio() }
    };

    const mat = new THREE.ShaderMaterial({
      uniforms: this.bokehUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute float aSpeed;
        attribute float aPhase;
        attribute float aSize;
        uniform float uTime;
        uniform float uPixelRatio;
        varying float vAlpha;

        void main() {
          vec3 pos = position;
          pos.y = mod(pos.y + uTime * aSpeed * 0.42 + 12.0, 28.0) - 12.0;

          vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
          float dist = max(1.0, -mvPosition.z);
          gl_PointSize = clamp((210.0 * aSize * uPixelRatio) / dist, 1.5, 42.0);
          vAlpha = 0.42 + 0.42 * sin(uTime * 1.35 + aPhase);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        varying float vAlpha;

        void main() {
          vec2 uv = gl_PointCoord - vec2(0.5);
          float d = length(uv) * 2.0;
          if (d > 1.0) discard;

          float core = smoothstep(1.0, 0.0, d);
          float glow = pow(core, 2.2);
          vec3 col = mix(vec3(1.0, 0.94, 0.76), vec3(1.0, 0.99, 0.95), core);
          gl_FragColor = vec4(col, glow * vAlpha);
        }
      `
    });

    this.bokehParticles = new THREE.Points(geo, mat);
    this.scene.add(this.bokehParticles);
  }

  buildPaintings() {
    const total = GALLERY_CONFIG.totalDays;
    const R = GALLERY_CONFIG.ringRadius;
    const w = GALLERY_CONFIG.paintingWidth;
    const h = GALLERY_CONFIG.paintingHeight;

    const artGeo = new THREE.PlaneGeometry(w, h);

    for (let i = 0; i < total; i++) {
      const dayIndex = i + 1;
      const theta = (i / total) * TWO_PI;
      const x = R * Math.sin(theta);
      const z = -R * Math.cos(theta);

      const group = new THREE.Group();
      group.position.set(x, GALLERY_CONFIG.paintingCenterY, z);
      group.rotation.y = -theta;

      group.add(createFrameMesh());

      const artMat = new THREE.MeshBasicMaterial({
        color: 0xe6e2d8
      });
      artMat.onBeforeCompile = museumGlass;
      const artMesh = new THREE.Mesh(artGeo, artMat);
      artMesh.position.z = 0.006;
      artMesh.userData = { dayIndex, theta };
      group.add(artMesh);

      this.scene.add(group);
      this.paintings.push({ dayIndex, theta, group, artMesh, artMat, level: 0, loadingLevel: 0 });
      this.paintingMeshes.push(artMesh);
    }

    this.scene.add(createFrameShadows(this.paintings.map((p) => p.group)));

    this.preloadNearDay(this.initialDay, 12);
    this.scheduleBackgroundPreload();
  }

  preloadNearDay(centerDay, radius = 10) {
    const total = GALLERY_CONFIG.totalDays;
    // Carga primero la foto de destino y después los cuadros de ambos lados.
    if (this.lite) radius = Math.min(radius, 5);
    for (let i = 0; i <= 2 * radius; i++) {
      const offset = (i % 2 ? 1 : -1) * Math.ceil(i / 2);
      const idx = ((centerDay - 1 + offset) % total + total) % total;
      this.ensureDayLoaded(idx + 1);
    }
    if (this.lite) {
      for (let distance = radius + 1; distance <= 14; distance++) {
        this.ensureDayLoaded(stepDayByDays(centerDay, distance), 'thumb');
        this.ensureDayLoaded(stepDayByDays(centerDay, -distance), 'thumb');
      }
    }
  }

  /**
   * Pone la textura de un cuadro. 'thumb' (miniatura) basta para la vista cenital y los
   * cuadros lejanos; 'full' se pide para los cercanos a la cámara.
   */
  ensureDayLoaded(dayIndex, quality = 'full') {
    const item = this.paintings[dayIndex - 1];
    const want = quality === 'thumb' ? 1 : 2;
    if (item && want === 2 && item.level === 2) this.touchFull(dayIndex);
    if (!item || item.level >= want || item.loadingLevel >= want) return Promise.resolve();
    item.loadingLevel = want;
    const generation = item.generation || 0;
    return this.textureManager.loadDayTexture(dayIndex, quality).then((tex) => {
      if (this.destroyed || generation !== (item.generation || 0) || item.level >= want) return;
      if (!tex.isCanvasTexture) {
        this.reflections.set(dayIndex, tex.image);
        this.callbacks.onPhotoLoaded?.(dayIndex, tex.image);
      }
      item.artMat.map = tex;
      item.artMat.color.setHex(0xffffff);
      item.artMat.needsUpdate = true;
      item.level = want;
      if (want === 2) {
        this.textureManager.releaseThumb(dayIndex);
        this.touchFull(dayIndex);
      }
    });
  }

  /** Marca un cuadro completo como recién usado y baja a miniatura los más antiguos si sobran. */
  touchFull(dayIndex) {
    this.fullLru.delete(dayIndex);
    this.fullLru.set(dayIndex, true);
    while (this.fullLru.size > this.maxFullTextures) {
      const oldest = this.fullLru.keys().next().value;
      if (oldest === dayIndex) break;
      this.downgradeToThumb(oldest);
    }
  }

  downgradeToThumb(dayIndex) {
    this.fullLru.delete(dayIndex);
    const item = this.paintings[dayIndex - 1];
    if (!item || item.level < 2) return;
    item.level = 0;
    item.loadingLevel = 0;
    this.ensureDayLoaded(dayIndex, 'thumb').then(() => {
      // Solo se libera si el cuadro ya no la está usando (pudo volver a pedirse entera)
      const full = this.textureManager.peekFull(dayIndex);
      if (full && item.artMat.map !== full && item.level < 2) this.textureManager.releaseFull(dayIndex);
    });
  }

  reloadChangedDays(days = []) {
    if (!Array.isArray(days) || days.length === 0) return;
    for (const dayIndex of days) {
      const item = this.paintings[dayIndex - 1];
      if (!item) continue;
      item.level = 0;
      item.loadingLevel = 0;
      this.reflections.set(dayIndex, null);
      item.generation = (item.generation || 0) + 1;
      this.fullLru.delete(dayIndex);
    }
    for (const dayIndex of days) {
      this.ensureDayLoaded(dayIndex);
    }
  }

  scheduleBackgroundPreload() {
    let cursor = 0;
    const total = GALLERY_CONFIG.totalDays;

    const loadBatch = () => {
      if (this.destroyed || this.failed) return;
      if (this.lite && this.mode !== 'topdown') return;
      // No compite con la GPU durante vuelos/transiciones activas
      if (this.isTransitioning) {
        this.preloadTimer = setTimeout(loadBatch, 140);
        return;
      }

      let processed = 0;
      const start = performance.now();
      while (cursor < total && processed < 4 && performance.now() - start < 4.5) {
        const item = this.paintings[cursor];
        cursor++;
        if (item && item.loadingLevel < 1) {
          this.ensureDayLoaded(item.dayIndex, 'thumb');
          processed++;
        }
      }

      if (cursor < total) {
        if ('requestIdleCallback' in window) {
          window.requestIdleCallback(loadBatch, { timeout: 240 });
        } else {
          this.preloadTimer = setTimeout(loadBatch, 50);
        }
      }
    };

    this.preloadTimer = setTimeout(loadBatch, 400);
  }

  ensureAllLoaded(onProgress) {
    const remaining = this.paintings.filter((p) => p.level < 1);
    if (remaining.length === 0) {
      onProgress?.(100);
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      let idx = 0;
      const step = () => {
        if (this.destroyed) return resolve();
        const batchSize = this.isTransitioning ? 4 : 12;
        const slice = remaining.slice(idx, idx + batchSize);
        idx += batchSize;
        Promise.all(slice.map((p) => this.ensureDayLoaded(p.dayIndex, 'thumb'))).then(() => {
          onProgress?.(this.textureManager.getProgressPercent());
          if (idx < remaining.length) {
            requestAnimationFrame(step);
          } else {
            onProgress?.(100);
            resolve();
          }
        });
      };
      requestAnimationFrame(step);
    });
  }

  killActiveTween() {
    if (this.activeCamTween) {
      this.activeCamTween.kill();
      this.activeCamTween = null;
    }
    this.isTransitioning = false;
    this.isFlightControlled = false;
    this.roomFlight = false;
    this.wallSlideVel = 0;
  }

  /**
   * Entrada cinematográfica frente al cuadro del día indicado (el último subido por defecto).
   * Con openDetail abre además la vista de detalle al terminar (enlaces a una foto).
   */
  enterGalleryFromIntro(day = 1, { openDetail = false } = {}) {
    const total = GALLERY_CONFIG.totalDays;
    const startDay = ((Math.round(day) - 1) % total + total) % total + 1;
    const theta = ((startDay - 1) / total) * TWO_PI;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    this.killActiveTween();
    this.setRoomState(false);
    this.mode = 'gallery';
    this.isTransitioning = true;
    this.velYaw = 0;
    this.velPitch = 0;
    this.roll = 0;
    this.targetFov = this.baseFov;
    this.activeDay = startDay;
    this.preloadNearDay(startDay, 14);

    // Entrada cinematográfica dentro de la sala de exposiciones frente al arco inicial
    const R = GALLERY_CONFIG.ringRadius;
    const entryDist = Math.max(10.5, this.getResponsiveWallDistance() * 1.35);
    // Distancia al centro de la sala: se recorre en línea recta hacia el cuadro
    // Travelling lento: entra desde más atrás y algo más alto, con un leve giro que se endereza
    const startR = R - Math.min(52, entryDist + 34);
    const endR = R - entryDist;

    const state = {
      r: startR,
      y: 1.7,
      yaw: -theta + 0.07,
      pitch: -0.075,
      fov: 57
    };
    this.camPos.set(state.r * sinT, state.y, -state.r * cosT);
    this.targetCamPos.copy(this.camPos);
    this.yaw = state.yaw;
    this.targetYaw = state.yaw;
    this.pitch = state.pitch;
    this.targetPitch = state.pitch;
    this.camera.fov = state.fov;
    this.camera.updateProjectionMatrix();

    this.activeCamTween = gsap.to(state, {
      r: endR,
      y: 0,
      yaw: -theta,
      pitch: 0,
      fov: this.baseFov,
      duration: this.reducedMotion.matches ? 0 : (openDetail ? 3.4 : 4.6),
      ease: 'power2.out',
      onUpdate: () => {
        this.camPos.set(state.r * sinT, state.y, -state.r * cosT);
        this.targetCamPos.copy(this.camPos);
        this.yaw = state.yaw;
        this.targetYaw = state.yaw;
        this.pitch = state.pitch;
        this.targetPitch = state.pitch;
        this.camera.fov = state.fov;
        this.camera.updateProjectionMatrix();
      },
      onComplete: () => {
        this.isTransitioning = false;
        this.activeCamTween = null;
        if (openDetail && this.mode === 'gallery') {
          this.openDetail(startDay, false);
        }
      }
    });
    this.reportDayChange(startDay);
  }

  returnToIntro() {
    this.killActiveTween();
    this.setRoomState(false);
    this.mode = 'intro';
    this.velYaw = 0;
    this.velPitch = 0;
    this.roll = 0;
  }

  /**
   * Interpola en coordenadas polares (r, theta) por arco curvilíneo paralelo al muro.
   */
  animateAlongArc({ targetR, targetTheta, targetYaw, targetFov, duration, ease, straight = false }) {
    this.killActiveTween();
    this.isTransitioning = true;
    this.velYaw = 0;
    this.velPitch = 0;

    const startR = Math.hypot(this.camPos.x, this.camPos.z);
    const startTheta = startR > 0.5
      ? Math.atan2(this.camPos.x, -this.camPos.z)
      : targetTheta;

    const endTheta = startTheta + shortestAngleDiff(startTheta, targetTheta);
    const endYaw = this.yaw + shortestAngleDiff(this.yaw, targetYaw);

    // Recto: de un lado a otro de la sala se vuela en línea recta hacia el cuadro
    const startX = this.camPos.x;
    const startZ = this.camPos.z;
    const endX = targetR * Math.sin(targetTheta);
    const endZ = -targetR * Math.cos(targetTheta);

    const state = {
      t: 0,
      r: startR,
      y: this.camPos.y,
      theta: startTheta,
      yaw: this.yaw,
      pitch: this.pitch,
      roll: this.roll,
      fov: this.camera.fov
    };

    this.activeCamTween = gsap.to(state, {
      t: 1,
      r: targetR,
      y: 0,
      theta: endTheta,
      yaw: endYaw,
      pitch: 0,
      roll: 0,
      fov: targetFov,
      duration,
      ease,
      onUpdate: () => {
        if (straight) {
          this.camPos.set(startX + (endX - startX) * state.t, state.y, startZ + (endZ - startZ) * state.t);
        } else {
          this.camPos.set(
            state.r * Math.sin(state.theta),
            state.y,
            -state.r * Math.cos(state.theta)
          );
        }
        this.targetCamPos.copy(this.camPos);
        this.yaw = state.yaw;
        this.targetYaw = state.yaw;
        this.pitch = state.pitch;
        this.targetPitch = state.pitch;
        this.roll = state.roll;
        if (Math.abs(this.camera.fov - state.fov) > 0.005) {
          this.camera.fov = state.fov;
          this.camera.updateProjectionMatrix();
        }
      },
      onComplete: () => {
        this.isTransitioning = false;
        this.roomFlight = false;
        this.activeCamTween = null;
      }
    });
  }

  getResponsiveWallDistance() {
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    if (aspect >= 1) return GALLERY_CONFIG.wallViewDistance;
    const tanHalfV = Math.tan(THREE.MathUtils.degToRad(this.baseFov * 0.5));
    return Math.min(13.5, Math.max(GALLERY_CONFIG.wallViewDistance, 4.4 / (0.85 * 2 * tanHalfV * aspect)));
  }

  getResponsiveDetailDistance() {
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const tanHalfV = Math.tan(THREE.MathUtils.degToRad(this.detailFov * 0.5));
    const frame = getFrameMetrics();
    // El marco ocupa como mucho el 70 % del alto: deja aire para la fecha, que va debajo y nunca encima de la foto
    const fitHeight = frame.outerHeight / (0.7 * 2 * tanHalfV);
    if (aspect >= 1) return Math.max(GALLERY_CONFIG.detailViewDistance, fitHeight);
    return Math.min(10.5, Math.max(GALLERY_CONFIG.detailViewDistance, fitHeight, frame.outerWidth / (0.76 * 2 * tanHalfV * aspect)));
  }

  /** Ángulo de la cámara en la sala: el normal o el de la sala completa. */
  get viewFov() { return this.roomView ? this.getRoomFraming().fov : this.baseFov; }

  /** Encuadre de la sala completa: en apaisado basta menos ángulo vertical, pero desde más atrás. */
  getRoomFraming() {
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const wide = THREE.MathUtils.smoothstep(aspect, 0.6, 1.5);
    return { fov: THREE.MathUtils.lerp(66, 52, wide), distance: THREE.MathUtils.lerp(31, 40, wide) };
  }

  /** Entra o sale de la sala completa: la cámara se retira del muro y el dedo gira la mirada. */
  toggleRoomView(returnDay = this.activeDay) {
    if (this.mode !== 'gallery' || this.isFlightControlled || this.roomFlight) return;
    const active = !this.roomView;
    this.setRoomState(active);
    this.focusDayOnWall(active ? this.activeDay : returnDay, true, 1.7, true);
    this.roomFlight = this.isTransitioning;
  }

  /** Abre la foto del día que marca el contador. */
  openActiveDay() {
    if (this.isFlightControlled || this.roomFlight) return;
    if (this.mode === 'topdown') this.closeTopDown(this.activeDay);
    else if (this.mode === 'gallery') this.openDetail(this.activeDay);
  }

  /** Salto directo a un día, esté donde esté: de un lado a otro se cruza la sala en línea recta. */
  goToDay(day) {
    if (this.mode === 'intro' || this.isFlightControlled) return;
    if (this.mode === 'topdown') {
      this.jumpToSelectedDay(day);
      return;
    }
    this.callbacks.onUserMove?.();
    if (this.mode === 'detail') {
      if (day !== this.activeDay) this.openDetail(day);
    } else {
      this.focusDayOnWall(day, true, 1.3, true);
      this.roomFlight = this.isTransitioning;
      this.reportDayChange(day);
    }
    this.callbacks.onDayStep?.(day);
  }

  /** Cambia el estado sin mover la cámara (al salir a la portada, la vista cenital o el calendario). */
  setRoomState(active) {
    if (this.roomView === active) return;
    this.roomView = active;
    this.pinch.clear();
    this.velYaw = 0;
    this.velPitch = 0;
    // De lejos, el filete, el passe-partout y la foto distan milímetros: con el plano
    // cercano más adelante hay precisión de profundidad de sobra y no parpadean
    this.camera.near = active ? 1.5 : 0.1;
    this.camera.updateProjectionMatrix();
    this.sampleFrames = this.sampleSeconds = 0;
    this.roomStep = null;
    // Un equipo que ya había bajado la nitidez en la sala normal la conserva al entrar y al volver
    if (active) {
      this.wallRatio = this.renderer.getPixelRatio();
      if (!this.lite) this.roomRatio = Math.min(this.roomRatio, this.wallRatio);
    }
    this.setPixelRatio(active ? this.roomRatio : this.wallRatio);
    this.callbacks.onRoomChange?.(active);
  }

  /** Miniaturas para la sala completa: una por fotograma y nunca durante un vuelo ni un giro. */
  loadRoomThumbs() {
    cancelAnimationFrame(this.roomLoad);
    const total = GALLERY_CONFIG.totalDays;
    const gap = (day) => {
      const d = Math.abs(day - this.activeDay);
      return Math.min(d, total - d);
    };
    // Los marcadores vacíos lejanos no se distinguen: de ellos bastan los próximos
    const queue = this.paintings
      .filter((p) => p.level < 1 && (gap(p.dayIndex) <= 26 || this.textureManager.hasPhoto(p.dayIndex)))
      .map((p) => p.dayIndex)
      .sort((a, b) => gap(b) - gap(a));
    const step = () => {
      if (!this.roomView || this.destroyed || this.failed || !queue.length) return;
      const busy = this.isTransitioning || this.isDragging || this.renderPaused || Math.abs(this.velYaw) > 0.05;
      if (!busy) this.ensureDayLoaded(queue.pop(), 'thumb');
      this.roomLoad = requestAnimationFrame(step);
    };
    step();
  }

  /** Día del cuadro al que se mira desde dentro de la sala. */
  getGazeDay() {
    const R = GALLERY_CONFIG.ringRadius;
    const { x, z } = this.camPos;
    const dx = -Math.sin(this.yaw);
    const dz = -Math.cos(this.yaw);
    const along = x * dx + z * dz;
    const t = -along + Math.sqrt(Math.max(0, along * along + R * R - x * x - z * z));
    const theta = normalizeAngle(Math.atan2(x + dx * t, -(z + dz * t)));
    return Math.round((theta / TWO_PI) * GALLERY_CONFIG.totalDays) % GALLERY_CONFIG.totalDays + 1;
  }

  focusDayOnWall(dayIndex, animate = true, duration = 1.25, inRoom = this.roomView) {
    const total = GALLERY_CONFIG.totalDays;
    const clamped = ((dayIndex - 1) % total + total) % total + 1;
    const theta = ((clamped - 1) / total) * TWO_PI;
    const r = GALLERY_CONFIG.ringRadius - (this.roomView ? this.getRoomFraming().distance : this.getResponsiveWallDistance());
    const destYaw = -theta;

    this.activeDay = clamped;
    this.targetFov = this.viewFov;
    this.preloadNearDay(clamped, 12);
    if (this.roomView) this.loadRoomThumbs();

    if (!animate) {
      this.killActiveTween();
      this.camPos.set(r * Math.sin(theta), 0, -r * Math.cos(theta));
      this.targetCamPos.copy(this.camPos);
      this.yaw = destYaw;
      this.targetYaw = destYaw;
      this.pitch = 0;
      this.targetPitch = 0;
      this.roll = 0;
      this.camera.fov = this.viewFov;
      this.camera.updateProjectionMatrix();
      return;
    }

    // De un lado a otro de la sala completa se cruza en línea recta y con más calma
    const travel = Math.hypot(this.camPos.x - r * Math.sin(theta), this.camPos.z + r * Math.cos(theta));
    const across = inRoom && travel > 40;
    this.animateAlongArc({
      targetR: r,
      targetTheta: theta,
      targetYaw: destYaw,
      targetFov: this.viewFov,
      duration: inRoom && this.reducedMotion.matches ? 0 : duration + (across ? Math.min(1.2, travel / 200) : 0),
      ease: inRoom ? 'power2.inOut' : 'power3.inOut',
      straight: across
    });
  }

  openDetail(dayIndex, isStep = false, tourSeconds = null) {
    const total = GALLERY_CONFIG.totalDays;
    const clamped = ((dayIndex - 1) % total + total) % total + 1;
    this.activeDay = clamped;
    this.mode = 'detail';
    this.targetFov = this.detailFov;
    this.preloadNearDay(clamped, 8);

    const theta = ((clamped - 1) / total) * TWO_PI;
    const r = GALLERY_CONFIG.ringRadius - this.getResponsiveDetailDistance();
    const travel = Math.hypot(this.camPos.x - r * Math.sin(theta), this.camPos.z + r * Math.cos(theta));

    this.animateAlongArc({
      targetR: r,
      targetTheta: theta,
      targetYaw: -theta,
      targetFov: this.detailFov,
      // Desde lejos el viaje es más largo: algo más de tiempo para que sea igual de suave
      duration: tourSeconds ?? (isStep ? 0.82 : 1.1 + Math.min(1.3, travel / 160)),
      ease: tourSeconds !== null ? 'sine.inOut' : (isStep || travel <= 30 ? 'power3.out' : 'power2.inOut'),
      straight: !isStep && travel > 30
    });

    this.callbacks.onDetailChange?.(clamped, isStep);
    this.reportDayChange(clamped);
  }

  closeDetail() {
    if (this.mode !== 'detail') return;
    this.mode = 'gallery';
    this.focusDayOnWall(this.activeDay, true, 1.0);
    this.callbacks.onDetailClose?.();
  }

  stepByDays(deltaDays) {
    const nextDay = stepDayByDays(this.activeDay, deltaDays);
    this.jumpToSelectedDay(nextDay, false);
  }

  stepByMonths(deltaMonths) {
    const nextDay = stepDayByMonths(this.activeDay, deltaMonths);
    this.jumpToSelectedDay(nextDay, true);
  }

  jumpToSelectedDay(nextDay, isMonthJump = false) {
    if (this.mode === 'intro') return;
    this.callbacks.onUserMove?.();

    if (this.mode === 'detail') {
      this.openDetail(nextDay, true);
      this.callbacks.onDayStep?.(nextDay);
      return;
    }

    if (this.mode === 'topdown') {
      this.activeDay = nextDay;
      this.topDownDaySelected = true;
      this.preloadNearDay(nextDay, 8);
      this.reportDayChange(nextDay);
      this.callbacks.onDayStep?.(nextDay);
      return;
    }

    // Modo galería normal: desliza suavemente por el arco hacia el día/mes elegido
    this.focusDayOnWall(nextDay, true, isMonthJump ? 1.15 : 0.78);
    this.reportDayChange(nextDay);
    this.callbacks.onDayStep?.(nextDay);
  }

  stepDetail(delta) {
    if (this.mode !== 'detail') return;
    const nextDay = stepDayByDays(this.activeDay, delta);
    this.openDetail(nextDay, true);
  }

  getTopDownFitHeight() {
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const halfFovRad = THREE.MathUtils.degToRad(this.baseFov * 0.5);
    const tanHalfV = Math.tan(halfFovRad);
    const outerRadius = GALLERY_CONFIG.ringRadius + 2.5;
    const fillRatio = 0.86;
    const minDimTan = Math.min(1, aspect) * tanHalfV;
    return Math.max(GALLERY_CONFIG.topDownHeight, outerRadius / (fillRatio * minDimTan));
  }

  getTopDownCircleRadiusPx(camHeight = this.getTopDownFitHeight()) {
    const halfFovRad = THREE.MathUtils.degToRad(this.baseFov * 0.5);
    const visibleHalfHeight = camHeight * Math.tan(halfFovRad);
    const pxPerWorldUnit = (window.innerHeight * 0.5) / visibleHalfHeight;
    return GALLERY_CONFIG.ringRadius * pxPerWorldUnit;
  }

  openTopDown() {
    if (this.mode === 'topdown') return;
    this.killActiveTween();
    const fromRoom = this.roomView;
    this.setRoomState(false);

    // Guardar posición y orientación exactas para regresar suavemente al pulsar X
    this.preTopDownState = {
      pos: this.camPos.clone(),
      yaw: this.yaw,
      pitch: this.pitch,
      day: this.activeDay
    };
    // Desde la sala completa se regresa frente al cuadro, no al centro de la sala
    if (fromRoom) this.preTopDownState = null;

    this.mode = 'topdown';
    this.topDownDaySelected = false;
    this.isTransitioning = true;
    this.isFlightControlled = true;

    const fitHeight = this.getTopDownFitHeight();
    const circleRadiusPx = this.getTopDownCircleRadiusPx(fitHeight);

    const startPos = this.camera.position.clone();
    const ctrlPos = new THREE.Vector3(
      startPos.x * 0.25,
      fitHeight * 0.36,
      startPos.z * 0.25
    );
    const endPos = new THREE.Vector3(0, fitHeight, 0.01);
    const startFov = this.camera.fov;
    const startVoid = this.topDownVoidMix;

    this.tempQuatStart.copy(this.camera.quaternion);
    this.tempMat4.lookAt(endPos, this.tempVecOrigin, this.tempVecUpTopDown);
    this.tempQuatEnd.setFromRotationMatrix(this.tempMat4);

    const flight = { t: 0 };
    this.activeCamTween = gsap.to(flight, {
      t: 1,
      duration: 1.95,
      ease: 'power3.inOut',
      onUpdate: () => {
        const u = flight.t;
        const inv = 1 - u;

        this.camPos.set(
          inv * inv * startPos.x + 2 * inv * u * ctrlPos.x + u * u * endPos.x,
          inv * inv * startPos.y + 2 * inv * u * ctrlPos.y + u * u * endPos.y,
          inv * inv * startPos.z + 2 * inv * u * ctrlPos.z + u * u * endPos.z
        );
        this.targetCamPos.copy(this.camPos);
        this.camera.position.copy(this.camPos);

        const rotU = Math.min(1, Math.pow(u, 0.88));
        this.camera.quaternion.slerpQuaternions(this.tempQuatStart, this.tempQuatEnd, rotU);

        const breath = Math.sin(u * Math.PI) * 5.0;
        const nextFov = THREE.MathUtils.lerp(startFov, this.baseFov, u) + breath;
        if (Math.abs(this.camera.fov - nextFov) > 0.005) {
          this.camera.fov = nextFov;
          this.camera.updateProjectionMatrix();
        }

        // Pasar a negro antes de que el anillo se encoja y muestre el exterior
        const voidT = THREE.MathUtils.smoothstep(u, 0.08, 0.56);
        this.topDownVoidMix = THREE.MathUtils.lerp(startVoid, 1, voidT);
      },
      onComplete: () => {
        this.topDownVoidMix = 1;
        this.camera.fov = this.baseFov;
        this.camera.updateProjectionMatrix();
        this.isTransitioning = false;
        this.isFlightControlled = false;
        this.activeCamTween = null;
      }
    });

    this.callbacks.onTopDownOpen?.(circleRadiusPx);
  }

  closeTopDown(targetDay = null) {
    if (this.mode !== 'topdown') return;
    this.killActiveTween();

    const total = GALLERY_CONFIG.totalDays;
    let day;
    let endPos;
    let endYaw;
    let endPitch;

    if (targetDay === null && !this.topDownDaySelected && this.preTopDownState) {
      // Si no se eligió otro día en Vista Cenital, regresa al punto previo exacto
      day = this.preTopDownState.day;
      endPos = this.preTopDownState.pos.clone();
      endYaw = this.preTopDownState.yaw;
      endPitch = this.preTopDownState.pitch;
    } else {
      // Si se eligió día o mes (con flechas o clic en el anillo), vuela directo a ese cuadro
      day = (((targetDay ?? this.activeDay ?? 1) - 1) % total + total) % total + 1;
      const theta = ((day - 1) / total) * TWO_PI;
      const r = GALLERY_CONFIG.ringRadius - this.getResponsiveWallDistance();
      endPos = new THREE.Vector3(r * Math.sin(theta), 0, -r * Math.cos(theta));
      endYaw = -theta;
      endPitch = 0;
    }
    this.topDownDaySelected = false;

    const endLook = new THREE.Vector3(
      endPos.x - Math.sin(endYaw) * Math.cos(endPitch) * 18,
      endPos.y + Math.sin(endPitch) * 18,
      endPos.z - Math.cos(endYaw) * Math.cos(endPitch) * 18
    );

    const startPos = this.camera.position.clone();
    // Descender dentro del patio interior antes de acercarse al muro
    const ctrlPos = new THREE.Vector3(
      endPos.x * 0.22,
      Math.min(72, startPos.y * 0.2),
      endPos.z * 0.22
    );
    const startFov = this.camera.fov;
    const startVoid = this.topDownVoidMix;

    this.tempQuatStart.copy(this.camera.quaternion);
    this.tempMat4.lookAt(endPos, endLook, this.tempVecUpGallery);
    this.tempQuatEnd.setFromRotationMatrix(this.tempMat4);

    this.activeDay = day;
    this.mode = 'gallery';
    this.isTransitioning = true;
    this.isFlightControlled = true;
    this.hoveredTopDownDay = null;
    this.preloadNearDay(day, 12);
    this.callbacks.onTopDownHover?.(null);
    this.callbacks.onTopDownClose?.();
    this.reportDayChange(day);

    const flight = { t: 0 };
    this.activeCamTween = gsap.to(flight, {
      t: 1,
      duration: 1.75,
      ease: 'power3.inOut',
      onUpdate: () => {
        const u = flight.t;
        const inv = 1 - u;

        this.camPos.set(
          inv * inv * startPos.x + 2 * inv * u * ctrlPos.x + u * u * endPos.x,
          inv * inv * startPos.y + 2 * inv * u * ctrlPos.y + u * u * endPos.y,
          inv * inv * startPos.z + 2 * inv * u * ctrlPos.z + u * u * endPos.z
        );
        this.targetCamPos.copy(this.camPos);
        this.camera.position.copy(this.camPos);

        const rotU = THREE.MathUtils.smoothstep(u, 0.06, 0.96);
        this.camera.quaternion.slerpQuaternions(this.tempQuatStart, this.tempQuatEnd, rotU);

        const breath = Math.sin(u * Math.PI) * 4.2;
        const nextFov = THREE.MathUtils.lerp(startFov, this.baseFov, u) + breath;
        if (Math.abs(this.camera.fov - nextFov) > 0.005) {
          this.camera.fov = nextFov;
          this.camera.updateProjectionMatrix();
        }

        // Disolver del negro al fondo de la galería antes de nivelar frente al muro
        const revealGallery = THREE.MathUtils.smoothstep(u, 0.34, 0.76);
        this.topDownVoidMix = THREE.MathUtils.lerp(startVoid, 0, revealGallery);
      },
      onComplete: () => {
        this.topDownVoidMix = 0;
        this.yaw = endYaw;
        this.targetYaw = endYaw;
        this.pitch = endPitch;
        this.targetPitch = endPitch;
        this.roll = 0;
        this.camera.fov = this.baseFov;
        this.camera.updateProjectionMatrix();
        this.isTransitioning = false;
        this.isFlightControlled = false;
        this.activeCamTween = null;
      }
    });
  }

  bindEvents() {
    this.onResize = () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.postfx?.setSize(window.innerWidth, window.innerHeight);
      if (this.bokehUniforms) {
        this.bokehUniforms.uPixelRatio.value = this.renderer.getPixelRatio();
      }
      if (this.mode === 'topdown' && !this.isTransitioning) {
        const fitHeight = this.getTopDownFitHeight();
        this.camPos.y = fitHeight;
        this.targetCamPos.y = fitHeight;
        this.callbacks.onTopDownResize?.(this.getTopDownCircleRadiusPx(fitHeight));
      }
    };
    window.addEventListener('resize', this.onResize);

    this.onKeyDown = (e) => {
      if (this.mode === 'intro' || this.renderPaused) return;
      const code = e.code;

      if (code === 'Escape') {
        if (this.mode === 'detail') this.closeDetail();
        else if (this.mode === 'topdown') this.closeTopDown();
        return;
      }

      if (this.mode === 'detail') {
        if (code === 'ArrowRight' || code === 'KeyD') this.stepDetail(1);
        else if (code === 'ArrowLeft' || code === 'KeyA') this.stepDetail(-1);
        return;
      }

      if (this.mode === 'gallery') {
        if (this.roomFlight) return;
        if (this.isTransitioning) this.killActiveTween();
        this.keys.add(code);
        this.callbacks.onUserMove?.();
      }
    };

    this.onKeyUp = (e) => {
      this.keys.delete(e.code);
    };

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);

    const dom = this.renderer.domElement;

    this.onWheel = (e) => {
      if (this.mode !== 'gallery') return;
      e.preventDefault();
      if (this.roomFlight) return;
      if (this.isTransitioning) this.killActiveTween();
      this.callbacks.onUserMove?.();
      if (this.roomView) {
        this.wheelInRoom(e);
        return;
      }

      const R = GALLERY_CONFIG.ringRadius;
      const r = Math.hypot(this.targetCamPos.x, this.targetCamPos.z);

      if (r < R - 22) {
        this.tempForward.set(-Math.sin(this.targetYaw), 0, -Math.cos(this.targetYaw));
        const step = (e.deltaY > 0 ? 1 : -1) * Math.min(20, Math.abs(e.deltaY) * 0.14);
        this.targetCamPos.addScaledVector(this.tempForward, step);
        this.clampInsideRing(this.targetCamPos);
        return;
      }

      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      this.slideAlongWall(delta * 0.00052);
    };

    dom.addEventListener('wheel', this.onWheel, { passive: false });

    this.onPointerDown = (e) => {
      if (this.mode === 'intro') return;
      this.isTouch = e.pointerType === 'touch';
      this.wallSlideVel = 0;
      this.isDragging = true;
      // Un toque que solo despierta la interfaz puede girar la sala, pero no abre un cuadro
      this.pointerMoved = Boolean(e.wokeInterface);
      if (this.roomView) {
        this.pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
        this.velYaw = this.velPitch = 0;
        this.targetYaw = this.yaw;
        this.targetPitch = this.pitch;
        this.lastMoveAt = e.timeStamp;
        if (this.pinch.size > 1) this.pointerMoved = true;
      }
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      this.lastPointerPos = { x: e.clientX, y: e.clientY };
    };

    this.onPointerMove = (e) => {
      this.setPointerFromClient(e.clientX, e.clientY);

      if (this.mode === 'topdown') {
        this.updateTopDownHover(e.clientX, e.clientY);
        return;
      }

      if (this.mode === 'gallery' && !this.isDragging) {
        const hit = this.pickPainting();
        dom.style.cursor = hit ? 'pointer' : 'grab';
        dom.dataset.hover = hit ? 'photo' : '';
      } else if (this.mode === 'detail') {
        // Sobre la foto acercada, el cursor indica que se puede abrir a pantalla completa
        dom.dataset.hover = this.pickPainting() === this.activeDay ? 'photo' : '';
      } else {
        dom.dataset.hover = '';
      }

      if (!this.isDragging || this.mode !== 'gallery') return;
      if (this.roomView || this.roomFlight) {
        this.moveInRoom(e);
        return;
      }

      const dx = e.clientX - this.lastPointerPos.x;
      const dy = e.clientY - this.lastPointerPos.y;
      this.lastPointerPos = { x: e.clientX, y: e.clientY };

      if (
        Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y) > 6
      ) {
        this.pointerMoved = true;
        if (this.isTransitioning) this.killActiveTween();
        this.callbacks.onUserMove?.();
      }

      // En pantallas táctiles, cerca del muro, deslizar recorre la pared siguiendo al dedo
      if (this.isTouch && this.isNearWall()) {
        if (!this.pointerMoved) return;
        const step = -dx * 0.00026;
        this.slideAlongWall(step);
        this.wallSlideVel = step;
        return;
      }

      const yawImpulse = dx * 0.0032;
      const pitchImpulse = dy * 0.0024;
      this.targetYaw += yawImpulse;
      this.targetPitch = Math.max(-0.35, Math.min(0.45, this.targetPitch + pitchImpulse));
      this.velYaw = yawImpulse * 14;
      this.velPitch = pitchImpulse * 12;
    };

    this.onPointerUp = (e) => {
      this.pinch.delete(e?.pointerId);
      if (!this.isDragging) return;
      // Queda otro dedo en la sala: sigue girando desde donde está
      if (this.roomView && this.pinch.size) return;
      this.isDragging = false;
      if (this.roomView && e.timeStamp - this.lastMoveAt > 70) this.velYaw = this.velPitch = 0;
      if (e?.type === 'pointercancel') return;

      if (this.mode === 'detail' && e) {
        const dx = e.clientX - this.pointerDownPos.x;
        const dy = e.clientY - this.pointerDownPos.y;
        // Vista de detalle táctil: deslizar a los lados cambia de foto
        if (this.isTouch && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.3) {
          this.stepDetail(dx < 0 ? 1 : -1);
          return;
        }
        // Segundo clic (o toque) sobre la foto ya acercada: pantalla completa
        if (Math.hypot(dx, dy) < 10 && !this.isTransitioning) {
          this.setPointerFromClient(e.clientX, e.clientY);
          if (this.pickPainting() === this.activeDay) {
            this.callbacks.onPaintingFullscreen?.(this.activeDay);
          }
        }
        return;
      }

      if (this.pointerMoved) return;

      if (this.mode === 'topdown') {
        const day = this.pickTopDownDay();
        if (day) {
          this.callbacks.onPaintingClick?.(day);
          this.closeTopDown(day);
        }
        return;
      }

      if (this.mode === 'gallery' && !this.isTransitioning) {
        const hitDay = this.pickPainting();
        if (hitDay) {
          this.callbacks.onPaintingClick?.(hitDay);
          this.openDetail(hitDay, false);
        }
      }
    };

    dom.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
  }

  /** Rueda o trackpad en la sala completa: a los lados gira; arriba, abajo o pellizco, avanza o retrocede. */
  wheelInRoom(e) {
    const unit = e.deltaMode === 1 ? 33 : 1;
    if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      this.targetYaw -= e.deltaX * unit * 0.0016;
      return;
    }
    // El pellizco del trackpad llega como rueda con Ctrl y el signo cambiado
    const step = e.ctrlKey ? -e.deltaY * 0.5 : THREE.MathUtils.clamp(e.deltaY * unit * 0.14, -20, 20);
    this.tempForward.set(-Math.sin(this.targetYaw), 0, -Math.cos(this.targetYaw));
    this.targetCamPos.addScaledVector(this.tempForward, step);
  }

  /** Sala completa: un dedo (o el ratón) gira la mirada pegada a él; dos acercan o alejan, como la rueda. */
  moveInRoom(e) {
    const last = this.pinch.get(e.pointerId);
    if (!last) return;
    const dx = e.clientX - last.x;
    const dy = e.clientY - last.y;
    if (this.pinch.size > 1) {
      const spread = () => {
        const [a, b] = [...this.pinch.values()];
        return Math.hypot(a.x - b.x, a.y - b.y);
      };
      const before = spread();
      last.x = e.clientX;
      last.y = e.clientY;
      if (this.isTransitioning) return;
      this.tempForward.set(-Math.sin(this.targetYaw), 0, -Math.cos(this.targetYaw));
      this.targetCamPos.addScaledVector(this.tempForward, (spread() - before) * 0.22);
      return;
    }
    last.x = e.clientX;
    last.y = e.clientY;
    if (Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y) > 6) this.pointerMoved = true;
    if (!this.pointerMoved || this.isTransitioning) return;
    // Radianes por píxel del centro de la imagen: la pared sigue al dedo exactamente
    const perPx = 2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / window.innerHeight;
    const seconds = Math.max(0.004, (e.timeStamp - this.lastMoveAt) / 1000);
    this.lastMoveAt = e.timeStamp;
    this.targetYaw += dx * perPx;
    this.targetPitch = Math.max(-0.35, Math.min(0.45, this.targetPitch + dy * perPx));
    const blend = Math.min(1, seconds / 0.05);
    this.velYaw += (THREE.MathUtils.clamp(dx * perPx / seconds, -4, 4) - this.velYaw) * blend;
    this.velPitch += (THREE.MathUtils.clamp(dy * perPx / seconds, -2, 2) - this.velPitch) * blend;
  }

  /** Cámara cerca del muro: la rueda y el dedo desplazan a lo largo de la pared. */
  isNearWall() {
    const r = Math.hypot(this.targetCamPos.x, this.targetCamPos.z);
    return r >= GALLERY_CONFIG.ringRadius - 22;
  }

  /** Desliza la cámara por el arco paralelo al muro (angularStep en radianes). */
  slideAlongWall(angularStep) {
    const R = GALLERY_CONFIG.ringRadius;
    const r = Math.hypot(this.targetCamPos.x, this.targetCamPos.z);
    const currentTheta = Math.atan2(this.targetCamPos.x, -this.targetCamPos.z);
    const nextTheta = currentTheta + angularStep;
    const wallR = Math.min(R - 5.4, Math.max(r, R - this.getResponsiveWallDistance()));

    this.targetCamPos.x = wallR * Math.sin(nextTheta);
    this.targetCamPos.z = -wallR * Math.cos(nextTheta);
    this.targetYaw = -nextTheta;
  }

  setPointerFromClient(clientX, clientY) {
    this.pointerNDC.x = (clientX / window.innerWidth) * 2 - 1;
    this.pointerNDC.y = -(clientY / window.innerHeight) * 2 + 1;
  }

  /** Rectángulo en pantalla (px) de la foto de un día, para la transición a pantalla completa. */
  getPaintingScreenRect(dayIndex, withFrame = false) {
    const painting = this.paintings[dayIndex - 1];
    if (!painting) return null;
    const metrics = withFrame ? getFrameMetrics() : null;
    const w = (withFrame ? metrics.outerWidth : GALLERY_CONFIG.paintingWidth) / 2;
    const h = (withFrame ? metrics.outerHeight : GALLERY_CONFIG.paintingHeight) / 2;
    painting.artMesh.updateWorldMatrix(true, false);
    this.camera.updateMatrixWorld();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const v = new THREE.Vector3();
    for (const [x, y] of [[-w, -h], [w, -h], [w, h], [-w, h]]) {
      v.set(x, y, 0);
      painting.artMesh.localToWorld(v);
      v.project(this.camera);
      if (v.z > 1) return null;
      const px = (v.x * 0.5 + 0.5) * window.innerWidth;
      const py = (-v.y * 0.5 + 0.5) * window.innerHeight;
      minX = Math.min(minX, px);
      maxX = Math.max(maxX, px);
      minY = Math.min(minY, py);
      maxY = Math.max(maxY, py);
    }
    return { left: minX, top: minY, width: maxX - minX, height: maxY - minY };
  }

  pickPainting() {
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const hits = this.raycaster.intersectObjects(this.paintingMeshes, false);
    // Cualquier cuadro, a cualquier distancia, se puede abrir
    if (hits.length > 0) return hits[0].object.userData.dayIndex;
    if (this.mode !== 'gallery') return null;
    return this.pickPaintingNearPointer();
  }

  /**
   * De lejos los cuadros miden pocos píxeles: si el toque no cae justo encima,
   * se elige el cuadro visible más cercano al dedo (o al ratón) en pantalla.
   */
  pickPaintingNearPointer() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const px = (this.pointerNDC.x * 0.5 + 0.5) * w;
    const py = (-this.pointerNDC.y * 0.5 + 0.5) * h;
    const maxPx = this.isTouch ? 34 : 20;
    let best = null;
    let bestD2 = maxPx * maxPx;
    const v = this._pickVec || (this._pickVec = new THREE.Vector3());
    const camDir = this._pickDir || (this._pickDir = new THREE.Vector3());
    this.camera.getWorldDirection(camDir);
    for (const painting of this.paintings) {
      if (!painting?.artMesh) continue;
      painting.artMesh.getWorldPosition(v);
      // Solo los que están delante de la cámara
      const dx = v.x - this.camera.position.x;
      const dy = v.y - this.camera.position.y;
      const dz = v.z - this.camera.position.z;
      if (dx * camDir.x + dy * camDir.y + dz * camDir.z <= 0) continue;
      v.project(this.camera);
      if (v.z > 1) continue;
      const sx = (v.x * 0.5 + 0.5) * w - px;
      const sy = (-v.y * 0.5 + 0.5) * h - py;
      const d2 = sx * sx + sy * sy;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = painting.artMesh.userData.dayIndex;
      }
    }
    return best;
  }

  pickTopDownDay() {
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const hits = this.raycaster.intersectObject(this.topDownHitRing, false);
    if (hits.length === 0) return null;
    const p = hits[0].point;
    const theta = normalizeAngle(Math.atan2(p.x, -p.z));
    const idx = Math.round((theta / TWO_PI) * GALLERY_CONFIG.totalDays) % GALLERY_CONFIG.totalDays;
    return idx + 1;
  }

  updateTopDownHover(clientX, clientY) {
    const day = this.pickTopDownDay();
    this.renderer.domElement.style.cursor = day ? 'pointer' : 'default';
    this.renderer.domElement.dataset.hover = day ? 'photo' : '';
    if (day !== this.hoveredTopDownDay) {
      this.hoveredTopDownDay = day;
    }
    this.callbacks.onTopDownHover?.(
      day ? { day, x: clientX, y: clientY, info: formatDayInfo(day) } : null
    );
  }

  clampInsideRing(vec) {
    const maxR = GALLERY_CONFIG.ringRadius - (this.roomView ? 22.5 : 5.4);
    const r = Math.hypot(vec.x, vec.z);
    if (r > maxR) {
      const scale = maxR / r;
      vec.x *= scale;
      vec.z *= scale;
    }
  }

  updateMovement(dt) {
    if (this.mode !== 'gallery' || this.isTransitioning) return;

    const moveSpeed = 24 * dt;
    const rotSpeed = 1.6 * dt;

    if (this.keys.has('ArrowLeft')) this.targetYaw += rotSpeed;
    if (this.keys.has('ArrowRight')) this.targetYaw -= rotSpeed;
    if (this.keys.has('ArrowUp')) {
      this.targetPitch = Math.min(0.45, this.targetPitch + rotSpeed * 0.5);
    }
    if (this.keys.has('ArrowDown')) {
      this.targetPitch = Math.max(-0.35, this.targetPitch - rotSpeed * 0.5);
    }

    // Inercia del deslizamiento táctil por la pared
    if (!this.isDragging && Math.abs(this.wallSlideVel || 0) > 0.00002) {
      this.slideAlongWall(this.wallSlideVel);
      this.wallSlideVel *= Math.exp(-4.2 * dt);
    }

    // Inercia suave tras soltar el arrastre
    if (!this.isDragging && (Math.abs(this.velYaw) > 0.0005 || Math.abs(this.velPitch) > 0.0005)) {
      this.targetYaw += this.velYaw * dt;
      this.targetPitch = Math.max(-0.35, Math.min(0.45, this.targetPitch + this.velPitch * dt));
      const damping = Math.exp((this.roomView ? -2.6 : -7.5) * dt);
      this.velYaw *= damping;
      this.velPitch *= damping;
    }

    this.tempForward.set(-Math.sin(this.targetYaw), 0, -Math.cos(this.targetYaw));
    this.tempRight.set(Math.cos(this.targetYaw), 0, -Math.sin(this.targetYaw));

    if (this.keys.has('KeyW')) this.targetCamPos.addScaledVector(this.tempForward, moveSpeed);
    if (this.keys.has('KeyS')) this.targetCamPos.addScaledVector(this.tempForward, -moveSpeed);
    if (this.keys.has('KeyD')) this.targetCamPos.addScaledVector(this.tempRight, moveSpeed);
    if (this.keys.has('KeyA')) this.targetCamPos.addScaledVector(this.tempRight, -moveSpeed);

    this.clampInsideRing(this.targetCamPos);

    this.prevCamPos.copy(this.camPos);
    const smooth = 1 - Math.exp(-9.5 * dt);
    this.camPos.lerp(this.targetCamPos, smooth);

    const yawDelta = this.targetYaw - this.yaw;
    const turn = this.roomView ? 1 - Math.exp(-24 * dt) : smooth;
    this.yaw += yawDelta * turn;
    this.pitch += (this.targetPitch - this.pitch) * turn;

    // Respiración sutil de FOV y ligera inclinación cinematográfica según velocidad
    const speed = this.camPos.distanceTo(this.prevCamPos) / Math.max(0.001, dt);
    const speedNorm = THREE.MathUtils.clamp(speed / 35, 0, 1);
    const desiredFov = this.viewFov + speedNorm * 2.1;
    if (Math.abs(this.camera.fov - desiredFov) > 0.01) {
      this.camera.fov += (desiredFov - this.camera.fov) * (1 - Math.exp(-6 * dt));
      this.camera.updateProjectionMatrix();
    }

    const targetRoll = this.roomView ? 0 : THREE.MathUtils.clamp(-yawDelta * 0.14, -0.014, 0.014);
    this.roll += (targetRoll - this.roll) * (1 - Math.exp(-8 * dt));
  }

  /** 1 con la cámara a la altura normal; 0 cuando sube cerca del techo. */
  getRoofHeightFade() {
    const top = GALLERY_CONFIG.architecture.ceilingY;
    return 1 - THREE.MathUtils.smoothstep(this.camPos.y, 1.5, top - 2.5);
  }

  /** 0 = acabado de la sala, 1 = aspecto clásico claro de la vista cenital. */
  setOverviewMix(v, coveFade = 1) {
    this.floorMesh.material.uniforms.uOverview.value = v;
    this.wallMesh.material.uniforms.uOverview.value = v;
    this.wallMesh.material.uniforms.uCoveFade.value = coveFade;
  }

  updateAtmosphereAndCamera(elapsed) {
    const R = GALLERY_CONFIG.ringRadius;
    const r = Math.hypot(this.camPos.x, this.camPos.z);

    if (this.mode === 'topdown' || this.topDownVoidMix > 0.005 || this.camPos.y > 40) {
      const tVoid = this.isFlightControlled
        ? this.topDownVoidMix
        : THREE.MathUtils.clamp((this.camPos.y - 20) / 160, 0, 1);
      const wallFactor = THREE.MathUtils.clamp((r - 22) / (R - 45), 0, 1);
      const galleryFog = THREE.MathUtils.lerp(0.0026, 0.0018, wallFactor);
      // Niebla: tono de la sala hacia negro. Fondo (sólo se ve por encima de la sala al
      // volar): un gris medio parecido al brillo de la sala, hacia negro, sin saltos.
      this.tempColor.copy(this.colorPillar).lerp(this.colorWall, wallFactor).lerp(this.colorVoid, tVoid);
      this.scene.fog.color.copy(this.tempColor);
      this.scene.background.copy(this.colorSky).lerp(this.colorVoid, tVoid);
      this.scene.fog.density = THREE.MathUtils.lerp(galleryFog, 0.00025, tVoid);

      const ceilFade = 1 - THREE.MathUtils.smoothstep(tVoid, 0.04, 0.42);
      // El techo se disuelve mientras la cámara sube hacia él, para no atravesarlo de golpe
      const roofFade = ceilFade * this.getRoofHeightFade();
      this.ceiling?.update(roofFade);
      this.setOverviewMix(THREE.MathUtils.smoothstep(tVoid, 0.06, 0.6), roofFade);
      this.spotlights?.update(ceilFade, this.scene.fog.density, this.camPos);

      if (!this.isFlightControlled) {
        this.camera.position.copy(this.camPos);
        this.camera.up.copy(this.tempVecUpTopDown);
        this.camera.lookAt(this.tempVecOrigin);
      }
    } else {
      const wallFactor = THREE.MathUtils.clamp((r - 22) / (R - 45), 0, 1);
      this.tempColor.copy(this.colorPillar).lerp(this.colorWall, wallFactor);
      this.scene.background.copy(this.colorSky);
      this.scene.fog.color.copy(this.tempColor);
      this.scene.fog.density = THREE.MathUtils.lerp(0.0026, 0.0018, wallFactor);

      this.ceiling?.update(this.getRoofHeightFade());
      this.setOverviewMix(0, this.getRoofHeightFade());
      this.spotlights?.update(1, this.scene.fog.density, this.camPos);

      if (!this.isFlightControlled) {
        this.camera.up.copy(this.tempVecUpGallery);
        this.camera.position.copy(this.camPos);

        const lookDist = 18;
        this.lookTarget.set(
          this.camPos.x - Math.sin(this.yaw) * Math.cos(this.pitch) * lookDist,
          this.camPos.y + Math.sin(this.pitch) * lookDist,
          this.camPos.z - Math.cos(this.yaw) * Math.cos(this.pitch) * lookDist
        );
        this.camera.lookAt(this.lookTarget);
        if (Math.abs(this.roll) > 0.0002) {
          this.camera.rotateZ(this.roll);
        }
      }
    }

    this.dust.visible = this.mode === 'gallery' && !this.reducedMotion.matches && !this.isFlightControlled;
    this.dust.material.uniforms.time.value = elapsed;
    if (this.bokehUniforms) {
      this.bokehUniforms.uTime.value = elapsed;
    }
    if (this.bokehParticles) {
      this.bokehParticles.rotation.y = elapsed * 0.012;
    }

    if (this.pillarGroup) {
      const pulse = 1 + Math.sin(elapsed * 1.4) * 0.03;
      this.pillarGroup.scale.set(pulse, 1, pulse);
    }
  }

  updateHudSync() {
    if (this.mode === 'intro') return;

    const R = GALLERY_CONFIG.ringRadius;
    const r = Math.hypot(this.camPos.x, this.camPos.z);

    let currentDay = this.activeDay;
    if (this.roomView && this.mode === 'gallery') {
      // El contador acompaña a la mirada; en pleno vuelo ya marca el destino
      if (!this.isTransitioning) this.activeDay = currentDay = this.getGazeDay();
    } else if (this.mode === 'gallery' && !this.roomFlight) {
      const lookTheta = r > 18
        ? normalizeAngle(Math.atan2(this.camPos.x, -this.camPos.z))
        : normalizeAngle(-this.yaw);
      const idx = Math.round((lookTheta / TWO_PI) * GALLERY_CONFIG.totalDays) % GALLERY_CONFIG.totalDays;
      currentDay = idx + 1;
      if (currentDay !== this.activeDay) {
        this.activeDay = currentDay;
        if (!this.isTransitioning) {
          this.preloadNearDay(currentDay, 8);
        }
      }
    }

    this.reportDayChange(currentDay);

    if (this.mode === 'topdown') {
      const selTheta = ((currentDay - 1) / GALLERY_CONFIG.totalDays) * TWO_PI;
      this.callbacks.onMinimapUpdate?.({
        normX: Math.sin(selTheta),
        normZ: -Math.cos(selTheta),
        yaw: -selTheta,
        isTopDown: true
      });
      return;
    }

    this.callbacks.onMinimapUpdate?.({
      normX: this.camPos.x / R,
      normZ: this.camPos.z / R,
      yaw: this.yaw,
      isTopDown: false
    });
  }

  reportDayChange(day) {
    if (day !== this.lastReportedDay) {
      this.lastReportedDay = day;
      this.callbacks.onDayChange?.(day);
    }
  }

  isDayReady(day) { return this.paintings[day - 1].level === 2; }

  // Ajustes espaciados para evitar que la resolución oscile en cada transición.
  adaptResolution(dt) {
    if (this.roomView) {
      this.adaptRoomResolution(dt);
      return;
    }
    this.sampleSeconds += dt;
    this.sampleFrames++;
    if (this.sampleSeconds < 3) return;
    const fps = this.sampleFrames / this.sampleSeconds;
    this.sampleSeconds = this.sampleFrames = 0;
    const current = this.renderer.getPixelRatio();
    const step = fps < 28 ? -0.25 : fps > 54 ? 0.125 : 0;
    const next = Math.min(this.maxRatio, Math.max(0.75, current + step));
    this.setPixelRatio(next);
  }

  /**
   * En la sala completa manda la fluidez: si no llega a ~60 fps baja un escalón, y recuerda
   * el resultado. No vuelve a subir, para que la nitidez no oscile mientras se gira, salvo que
   * bajar no haya servido: entonces el límite es otro (ahorro de batería a 30 fps) y se recupera.
   */
  adaptRoomResolution(dt) {
    if (this.isTransitioning || this.mode !== 'gallery') {
      this.sampleSeconds = this.sampleFrames = 0;
      return;
    }
    this.sampleSeconds += dt;
    this.sampleFrames++;
    if (this.sampleSeconds < 1.2) return;
    const fps = this.sampleFrames / this.sampleSeconds;
    this.sampleSeconds = this.sampleFrames = 0;
    const before = this.roomStep;
    this.roomStep = null;
    if (before && fps < before.fps + 2) {
      this.roomRatio = before.ratio;
      this.roomRatioSettled = true;
    } else if (fps < 54 && !this.roomRatioSettled && this.roomRatio > 0.75) {
      this.roomStep = { fps, ratio: this.roomRatio };
      this.roomRatio = Math.max(0.75, this.roomRatio - 0.25);
    }
    this.setPixelRatio(this.roomRatio);
  }

  setPixelRatio(next) {
    if (this.renderer.getPixelRatio() === next) return;
    this.renderer.setPixelRatio(next);
    this.postfx?.setSize(window.innerWidth, window.innerHeight);
    if (this.bokehUniforms) this.bokehUniforms.uPixelRatio.value = next;
  }

  startLoop() {
    this.sampleFrames = this.sampleSeconds = 0;
    // Sincronización exacta en el mismo frame que GSAP para 60/120fps sin jitter
    gsap.ticker.lagSmoothing(500, 33);
    this.onTick = () => {
      if (this.failed || this.destroyed || document.hidden || this.mode === 'intro') return;
      try {
        this.renderFrame();
      } catch (error) {
        this.onFailure(error);
      }
    };
    gsap.ticker.add(this.onTick);
  }

  renderFrame() {
    const delta = this.clock.getDelta();
    const dt = Math.min(delta, 0.05);
    // Con la vista de mes/año encima no se dibuja la sala (deja la GPU libre para sus animaciones)
    if (this.renderPaused && !this.isTransitioning) return;
    if (delta > 0 && delta < 0.5) this.adaptResolution(delta);
    const elapsed = this.clock.elapsedTime;

    this.updateMovement(dt);
    this.updateAtmosphereAndCamera(elapsed);
    this.updateHudSync();

    if (this.postfx) {
      const focusing = this.mode === 'detail' && !this.isTransitioning;
      const rect = focusing ? this.getPaintingScreenRect(this.activeDay, true) : null;
      this.postfx.setFocus(rect, 1, dt);
      this.postfx.render(dt);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  /** Pausa el dibujo y el teclado de la sala mientras la tapa la vista de mes/año. */
  setPaused(paused) {
    this.renderPaused = Boolean(paused);
    if (this.renderPaused) {
      this.keys.clear();
      this.isDragging = false;
      this.velYaw = 0;
      this.velPitch = 0;
    } else {
      this.clock.getDelta();
    }
  }

  /**
   * Coloca la cámara al instante frente al cuadro del día (oculta tras la vista de mes/año)
   * y se acerca a la vista de detalle mientras esa vista se desvanece.
   */
  showDayFromCalendar(dayIndex) {
    if (this.mode === 'intro') return;
    if (this.isFlightControlled && this.activeCamTween) {
      this.activeCamTween.progress(1);
    }
    this.setRoomState(false);
    this.mode = 'gallery';
    this.topDownDaySelected = false;
    this.focusDayOnWall(dayIndex, false);
    this.reportDayChange(this.activeDay);
    this.openDetail(this.activeDay, false);
  }

  destroy() {
    this.destroyed = true;
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onFailure);
    this.killActiveTween();
    clearTimeout(this.preloadTimer);
    if (this.onTick) {
      gsap.ticker.remove(this.onTick);
    }
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    cancelAnimationFrame(this.roomLoad);
    clearInterval(this.lightTimer);
    this.reflections?.map.dispose();
    this.dust?.geometry.dispose();
    this.dust?.material.dispose();
    this.postfx?.dispose();
    this.renderer.dispose();
  }
}
