import * as THREE from 'three';
import gsap from 'gsap';
import { GALLERY_CONFIG, formatDayInfo, stepDayByDays, stepDayByMonths } from './config.js?v=13';
import {
  createFloorTileOverlayTexture,
  createGalleryCeilingTexture,
  createGalleryFloorTexture,
  createGalleryWallTexture,
  createOpeningTitleTexture,
  createPillarGlowTexture,
  createSpotBeamTexture
} from './textures.js?v=13';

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
  constructor(container, textureManager, callbacks = {}) {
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
    this.preTopDownState = null;
    this.activeCamTween = null;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#9c9588');
    this.scene.fog = new THREE.FogExp2('#9c9588', 0.008);

    this.baseFov = 48;
    this.detailFov = 44.5;
    this.targetFov = this.baseFov;

    this.camera = new THREE.PerspectiveCamera(
      this.baseFov,
      window.innerWidth / window.innerHeight,
      0.1,
      2500
    );
    this.camera.position.set(0, 0, GALLERY_CONFIG.centerOffsetRadius);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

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
    this.paintingMeshes = [];
    this.bokehParticles = null;
    this.bokehUniforms = null;
    this.pillarGroup = null;
    this.wallMesh = null;
    this.floorMesh = null;
    this.floorTileMesh = null;
    this.floorTileMat = null;
    this.ceilingMesh = null;
    this.ceilingMat = null;
    this.trackRailMesh = null;
    this.trackRailMat = null;
    this.spotStemsMesh = null;
    this.spotCansMesh = null;
    this.spotCansMat = null;
    this.spotBezelsMesh = null;
    this.spotBezelsMat = null;
    this.spotLensesMesh = null;
    this.spotLensesMat = null;
    this.spotBeamsMesh = null;
    this.spotBeamsMat = null;
    this.topDownHitRing = null;
    this.openingTitleMesh = null;

    this.clock = new THREE.Clock();
    this.lastReportedDay = 1;
    this.preloadTimer = null;

    // Objetos reutilizables para evitar allocaciones en el loop de 60fps
    this.colorPillar = new THREE.Color('#8e8b84');
    this.colorWall = new THREE.Color('#7f7c75');
    this.colorVoid = new THREE.Color('#000000');
    this.tempColor = new THREE.Color();
    this.tempForward = new THREE.Vector3();
    this.tempRight = new THREE.Vector3();
    this.tempMat4 = new THREE.Matrix4();
    this.tempQuatStart = new THREE.Quaternion();
    this.tempQuatEnd = new THREE.Quaternion();
    this.tempVecOrigin = new THREE.Vector3(0, 0, 0);
    this.tempVecUpTopDown = new THREE.Vector3(0, 0, -1);
    this.tempVecUpGallery = new THREE.Vector3(0, 1, 0);

    this.buildScene();
    this.bindEvents();
    this.startLoop();
  }

  buildScene() {
    const R = GALLERY_CONFIG.ringRadius;

    const hemiLight = new THREE.HemisphereLight(0xffffff, 0x888888, 1.35);
    this.scene.add(hemiLight);

    const dirLight = new THREE.DirectionalLight(0xfff8ea, 0.7);
    dirLight.position.set(0, 40, 0);
    this.scene.add(dirLight);

    // 1. Suelo arquitectónico circular de microcemento pulido + losas de galería
    const floorTex = createGalleryFloorTexture();
    const floorGeo = new THREE.CircleGeometry(R + 0.5, 160);
    const floorMat = new THREE.MeshBasicMaterial({
      map: floorTex,
      side: THREE.DoubleSide
    });
    this.floorMesh = new THREE.Mesh(floorGeo, floorMat);
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.position.y = -4.2;
    this.scene.add(this.floorMesh);

    const floorTileTex = createFloorTileOverlayTexture();
    const floorTileGeo = new THREE.CircleGeometry(R + 0.3, 160);
    this.floorTileMat = new THREE.MeshBasicMaterial({
      map: floorTileTex,
      transparent: true,
      opacity: 0.32,
      depthWrite: false
    });
    this.floorTileMesh = new THREE.Mesh(floorTileGeo, this.floorTileMat);
    this.floorTileMesh.rotation.x = -Math.PI / 2;
    this.floorTileMesh.position.y = -4.18;
    this.scene.add(this.floorTileMesh);

    // 1b. Plafón perimetral de techo (solo visible desde dentro, oculto desde Vista Cenital)
    const ceilingTex = createGalleryCeilingTexture();
    const ceilingGeo = new THREE.RingGeometry(R - 24, R + 0.3, 180);
    this.ceilingMat = new THREE.MeshBasicMaterial({
      map: ceilingTex,
      transparent: true,
      opacity: 0.92,
      side: THREE.FrontSide,
      depthWrite: false
    });
    this.ceilingMesh = new THREE.Mesh(ceilingGeo, this.ceilingMat);
    this.ceilingMesh.rotation.x = Math.PI / 2;
    this.ceilingMesh.position.y = 3.25;
    this.scene.add(this.ceilingMesh);

    // 1c. Carril arquitectónico pegado al muro (r = R - 0.24) para coincidencia exacta sin paralaje
    const railRadius = R - 0.24;
    const railGeo = new THREE.TorusGeometry(railRadius, 0.024, 10, 256);
    this.trackRailMat = new THREE.MeshBasicMaterial({
      color: 0x1e1d1a,
      transparent: true,
      opacity: 0.94
    });
    this.trackRailMesh = new THREE.Mesh(railGeo, this.trackRailMat);
    this.trackRailMesh.rotation.x = Math.PI / 2;
    this.trackRailMesh.position.y = 2.58;
    this.scene.add(this.trackRailMesh);

    const lightCount = GALLERY_CONFIG.totalDays;
    const stemGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.12, 8);
    const canGeo = new THREE.CylinderGeometry(0.034, 0.038, 0.18, 14);
    const bezelGeo = new THREE.CylinderGeometry(0.039, 0.039, 0.02, 14);
    const lensGeo = new THREE.CircleGeometry(0.03, 12);
    const beamGeo = new THREE.CylinderGeometry(0.034, 0.34, 1.05, 14, 1, true);

    this.spotCansMat = new THREE.MeshBasicMaterial({
      color: 0x1b1a18,
      transparent: true,
      opacity: 0.96
    });
    this.spotBezelsMat = new THREE.MeshBasicMaterial({
      color: 0xb39d74,
      transparent: true,
      opacity: 0.96
    });
    this.spotLensesMat = new THREE.MeshBasicMaterial({
      color: 0xfff5dc,
      transparent: true,
      opacity: 0.98,
      side: THREE.DoubleSide
    });
    this.spotBeamsMat = new THREE.MeshBasicMaterial({
      map: createSpotBeamTexture(),
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
      side: THREE.DoubleSide
    });

    this.spotStemsMesh = new THREE.InstancedMesh(stemGeo, this.spotCansMat, lightCount);
    this.spotCansMesh = new THREE.InstancedMesh(canGeo, this.spotCansMat, lightCount);
    this.spotBezelsMesh = new THREE.InstancedMesh(bezelGeo, this.spotBezelsMat, lightCount);
    this.spotLensesMesh = new THREE.InstancedMesh(lensGeo, this.spotLensesMat, lightCount);
    this.spotBeamsMesh = new THREE.InstancedMesh(beamGeo, this.spotBeamsMat, lightCount);
    this.spotBeamsMesh.renderOrder = 3;

    const aimPitch = Math.atan2(0.24, 1.55); // Haz pegado directo a la parábola de luz de la pared
    const dummy = new THREE.Object3D();
    const headLocal = new THREE.Object3D();

    for (let i = 0; i < lightCount; i++) {
      const a = (i / lightCount) * TWO_PI;
      const lx = railRadius * Math.sin(a);
      const lz = -railRadius * Math.cos(a);

      // Tija vertical desde el carril hasta el cabezal
      dummy.position.set(lx, 2.52, lz);
      dummy.rotation.set(0, -a, 0);
      dummy.updateMatrix();
      this.spotStemsMesh.setMatrixAt(i, dummy.matrix);

      // Cabezal del foco orientado al cuadro correspondiente
      dummy.position.set(lx, 2.45, lz);
      dummy.rotation.set(0, -a, 0);
      dummy.rotateX(aimPitch);
      dummy.updateMatrix();
      this.spotCansMesh.setMatrixAt(i, dummy.matrix);

      // Aro metálico champagne en la boca frontal (-Y local)
      headLocal.position.set(0, -0.085, 0);
      headLocal.rotation.set(0, 0, 0);
      headLocal.updateMatrix();
      headLocal.matrix.premultiply(dummy.matrix);
      this.spotBezelsMesh.setMatrixAt(i, headLocal.matrix);

      // Lente cálida interior en la boca frontal
      headLocal.position.set(0, -0.096, 0);
      headLocal.rotation.set(Math.PI / 2, 0, 0);
      headLocal.updateMatrix();
      headLocal.matrix.premultiply(dummy.matrix);
      this.spotLensesMesh.setMatrixAt(i, headLocal.matrix);

      // Haz corto de transición directo hacia la parábola de luz en la pared
      headLocal.position.set(0, -0.61, 0);
      headLocal.rotation.set(0, 0, 0);
      headLocal.updateMatrix();
      headLocal.matrix.premultiply(dummy.matrix);
      this.spotBeamsMesh.setMatrixAt(i, headLocal.matrix);
    }

    this.spotStemsMesh.instanceMatrix.needsUpdate = true;
    this.spotCansMesh.instanceMatrix.needsUpdate = true;
    this.spotBezelsMesh.instanceMatrix.needsUpdate = true;
    this.spotLensesMesh.instanceMatrix.needsUpdate = true;
    this.spotBeamsMesh.instanceMatrix.needsUpdate = true;

    this.scene.add(this.spotStemsMesh);
    this.scene.add(this.spotCansMesh);
    this.scene.add(this.spotBezelsMesh);
    this.scene.add(this.spotLensesMesh);
    this.scene.add(this.spotBeamsMesh);

    // 2. Pared cilíndrica circular con halos de foco alineados 1 a 1 con los 365 cuadros
    const wallTex = createGalleryWallTexture();
    const wallGeo = new THREE.CylinderGeometry(
      R + 0.16,
      R + 0.16,
      GALLERY_CONFIG.wallHeight,
      256,
      1,
      true
    );
    const wallMat = new THREE.MeshBasicMaterial({
      map: wallTex,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false
    });
    this.wallMesh = new THREE.Mesh(wallGeo, wallMat);
    this.wallMesh.position.y = 4.2;
    this.wallMesh.renderOrder = 1;
    // Con 365 (impar) y repeat=365, u=0.5 (-Z, Día 1) cae en el centro exacto 182.5 con offset 0
    wallTex.offset.x = 0;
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
      uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) }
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
    const border = GALLERY_CONFIG.frameBorder;
    const depth = GALLERY_CONFIG.frameDepth;

    const shadowTex = this.textureManager.loadShadowTexture();
    const frameGeo = new THREE.BoxGeometry(w + border * 2, h + border * 2, depth);
    const frameMat = new THREE.MeshBasicMaterial({ color: 0x0b0b0b });
    const artGeo = new THREE.PlaneGeometry(w, h);
    const shadowGeo = new THREE.PlaneGeometry(w * 1.45, 1.3);

    for (let i = 0; i < total; i++) {
      const dayIndex = i + 1;
      const theta = (i / total) * TWO_PI;
      const x = R * Math.sin(theta);
      const z = -R * Math.cos(theta);

      const group = new THREE.Group();
      group.position.set(x, GALLERY_CONFIG.paintingCenterY, z);
      group.rotation.y = -theta;

      const frame = new THREE.Mesh(frameGeo, frameMat);
      frame.position.z = -depth / 2;
      group.add(frame);

      const artMat = new THREE.MeshBasicMaterial({
        color: 0xe6e2d8
      });
      const artMesh = new THREE.Mesh(artGeo, artMat);
      artMesh.position.z = 0.006;
      artMesh.userData = { dayIndex, theta };
      group.add(artMesh);

      const shadowMat = new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.85,
        depthWrite: false
      });
      const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
      shadowMesh.position.set(0, -h / 2 - 0.34, 0.005);
      shadowMesh.renderOrder = 2;
      group.add(shadowMesh);

      this.scene.add(group);
      this.paintings.push({ dayIndex, theta, group, artMesh, artMat, loaded: false });
      this.paintingMeshes.push(artMesh);
    }

    this.preloadNearDay(1, 12);
    this.scheduleBackgroundPreload();
  }

  preloadNearDay(centerDay, radius = 10) {
    const total = GALLERY_CONFIG.totalDays;
    for (let offset = -radius; offset <= radius; offset++) {
      const idx = ((centerDay - 1 + offset) % total + total) % total;
      this.ensureDayLoaded(idx + 1);
    }
  }

  ensureDayLoaded(dayIndex) {
    const item = this.paintings[dayIndex - 1];
    if (!item || item.loaded) return Promise.resolve();
    item.loaded = true;
    return this.textureManager.loadDayTexture(dayIndex).then((tex) => {
      item.artMat.map = tex;
      item.artMat.color.setHex(0xffffff);
      item.artMat.needsUpdate = true;
    });
  }

  reloadChangedDays(days = []) {
    if (!Array.isArray(days) || days.length === 0) return;
    for (const dayIndex of days) {
      const item = this.paintings[dayIndex - 1];
      if (!item) continue;
      item.loaded = false;
    }
    for (const dayIndex of days) {
      this.ensureDayLoaded(dayIndex);
    }
  }

  scheduleBackgroundPreload() {
    let cursor = 0;
    const total = GALLERY_CONFIG.totalDays;

    const loadBatch = () => {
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
        if (item && !item.loaded) {
          this.ensureDayLoaded(item.dayIndex);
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
    const remaining = this.paintings.filter((p) => !p.loaded);
    if (remaining.length === 0) {
      onProgress?.(100);
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      let idx = 0;
      const step = () => {
        const batchSize = this.isTransitioning ? 2 : 6;
        const slice = remaining.slice(idx, idx + batchSize);
        idx += batchSize;
        Promise.all(slice.map((p) => this.ensureDayLoaded(p.dayIndex))).then(() => {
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
  }

  enterGalleryFromIntro() {
    this.killActiveTween();
    this.mode = 'gallery';
    this.isTransitioning = true;
    this.velYaw = 0;
    this.velPitch = 0;
    this.roll = 0;
    this.targetFov = this.baseFov;
    this.activeDay = 1;
    this.preloadNearDay(1, 14);

    // Entrada cinematográfica dentro de la sala de exposiciones frente al arco inicial
    const R = GALLERY_CONFIG.ringRadius;
    const entryDist = Math.max(10.5, this.getResponsiveWallDistance() * 1.35);
    const startZ = -(R - Math.min(34, entryDist + 15));
    const endZ = -(R - entryDist);

    const state = {
      x: 0,
      y: 0.95,
      z: startZ,
      yaw: 0,
      pitch: -0.03,
      fov: 51.5
    };
    this.camPos.set(state.x, state.y, state.z);
    this.targetCamPos.copy(this.camPos);
    this.yaw = state.yaw;
    this.targetYaw = state.yaw;
    this.pitch = state.pitch;
    this.targetPitch = state.pitch;
    this.camera.fov = state.fov;
    this.camera.updateProjectionMatrix();

    this.activeCamTween = gsap.to(state, {
      x: 0,
      y: 0,
      z: endZ,
      yaw: 0,
      pitch: 0,
      fov: this.baseFov,
      duration: 2.0,
      ease: 'power3.out',
      onUpdate: () => {
        this.camPos.set(state.x, state.y, state.z);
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
      }
    });
  }

  returnToIntro() {
    this.killActiveTween();
    this.mode = 'intro';
    this.velYaw = 0;
    this.velPitch = 0;
    this.roll = 0;
  }

  /**
   * Interpola en coordenadas polares (r, theta) por arco curvilíneo paralelo al muro.
   */
  animateAlongArc({ targetR, targetTheta, targetYaw, targetFov, duration, ease }) {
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

    const state = {
      r: startR,
      y: this.camPos.y,
      theta: startTheta,
      yaw: this.yaw,
      pitch: this.pitch,
      roll: this.roll,
      fov: this.camera.fov
    };

    this.activeCamTween = gsap.to(state, {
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
        this.camPos.set(
          state.r * Math.sin(state.theta),
          state.y,
          -state.r * Math.cos(state.theta)
        );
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
    if (aspect >= 1) return GALLERY_CONFIG.detailViewDistance;
    const tanHalfV = Math.tan(THREE.MathUtils.degToRad(this.detailFov * 0.5));
    const frameWidth = GALLERY_CONFIG.paintingWidth + GALLERY_CONFIG.frameBorder * 2;
    return Math.min(10.5, Math.max(GALLERY_CONFIG.detailViewDistance, frameWidth / (0.76 * 2 * tanHalfV * aspect)));
  }

  focusDayOnWall(dayIndex, animate = true, duration = 1.25) {
    const total = GALLERY_CONFIG.totalDays;
    const clamped = ((dayIndex - 1) % total + total) % total + 1;
    const theta = ((clamped - 1) / total) * TWO_PI;
    const r = GALLERY_CONFIG.ringRadius - this.getResponsiveWallDistance();
    const destYaw = -theta;

    this.activeDay = clamped;
    this.targetFov = this.baseFov;
    this.preloadNearDay(clamped, 12);

    if (!animate) {
      this.killActiveTween();
      this.camPos.set(r * Math.sin(theta), 0, -r * Math.cos(theta));
      this.targetCamPos.copy(this.camPos);
      this.yaw = destYaw;
      this.targetYaw = destYaw;
      this.pitch = 0;
      this.targetPitch = 0;
      this.roll = 0;
      this.camera.fov = this.baseFov;
      this.camera.updateProjectionMatrix();
      return;
    }

    this.animateAlongArc({
      targetR: r,
      targetTheta: theta,
      targetYaw: destYaw,
      targetFov: this.baseFov,
      duration,
      ease: 'power3.inOut'
    });
  }

  openDetail(dayIndex, isStep = false) {
    const total = GALLERY_CONFIG.totalDays;
    const clamped = ((dayIndex - 1) % total + total) % total + 1;
    this.activeDay = clamped;
    this.mode = 'detail';
    this.targetFov = this.detailFov;
    this.preloadNearDay(clamped, 8);

    const theta = ((clamped - 1) / total) * TWO_PI;
    const r = GALLERY_CONFIG.ringRadius - this.getResponsiveDetailDistance();

    this.animateAlongArc({
      targetR: r,
      targetTheta: theta,
      targetYaw: -theta,
      targetFov: this.detailFov,
      duration: isStep ? 0.82 : 1.1,
      ease: 'power3.out'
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

    // Guardar posición y orientación exactas para regresar suavemente al pulsar X
    this.preTopDownState = {
      pos: this.camPos.clone(),
      yaw: this.yaw,
      pitch: this.pitch,
      day: this.activeDay
    };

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
      if (this.bokehUniforms) {
        this.bokehUniforms.uPixelRatio.value = Math.min(window.devicePixelRatio, 2);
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
      if (this.mode === 'intro') return;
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
      if (this.isTransitioning) this.killActiveTween();
      this.callbacks.onUserMove?.();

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
      const currentTheta = Math.atan2(this.targetCamPos.x, -this.targetCamPos.z);
      const angularStep = delta * 0.00052;
      const nextTheta = currentTheta + angularStep;
      const wallR = Math.min(R - 5.4, Math.max(r, R - this.getResponsiveWallDistance()));

      this.targetCamPos.x = wallR * Math.sin(nextTheta);
      this.targetCamPos.z = -wallR * Math.cos(nextTheta);
      this.targetYaw = -nextTheta;
    };

    dom.addEventListener('wheel', this.onWheel, { passive: false });

    this.onPointerDown = (e) => {
      if (this.mode === 'intro') return;
      this.isDragging = true;
      this.pointerMoved = false;
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      this.lastPointerPos = { x: e.clientX, y: e.clientY };
    };

    this.onPointerMove = (e) => {
      this.pointerNDC.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.pointerNDC.y = -(e.clientY / window.innerHeight) * 2 + 1;

      if (this.mode === 'topdown') {
        this.updateTopDownHover(e.clientX, e.clientY);
        return;
      }

      if (this.mode === 'gallery' && !this.isDragging) {
        const hit = this.pickPainting();
        dom.style.cursor = hit ? 'pointer' : 'grab';
      }

      if (!this.isDragging || this.mode !== 'gallery') return;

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

      const yawImpulse = dx * 0.0032;
      const pitchImpulse = dy * 0.0024;
      this.targetYaw += yawImpulse;
      this.targetPitch = Math.max(-0.35, Math.min(0.45, this.targetPitch + pitchImpulse));
      this.velYaw = yawImpulse * 14;
      this.velPitch = pitchImpulse * 12;
    };

    this.onPointerUp = () => {
      if (!this.isDragging) return;
      this.isDragging = false;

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
  }

  pickPainting() {
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const hits = this.raycaster.intersectObjects(this.paintingMeshes, false);
    if (hits.length > 0 && hits[0].distance < 48) {
      return hits[0].object.userData.dayIndex;
    }
    return null;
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
    if (day !== this.hoveredTopDownDay) {
      this.hoveredTopDownDay = day;
    }
    this.callbacks.onTopDownHover?.(
      day ? { day, x: clientX, y: clientY, info: formatDayInfo(day) } : null
    );
  }

  clampInsideRing(vec) {
    const maxR = GALLERY_CONFIG.ringRadius - 5.4;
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

    // Inercia suave tras soltar el arrastre
    if (!this.isDragging && (Math.abs(this.velYaw) > 0.0005 || Math.abs(this.velPitch) > 0.0005)) {
      this.targetYaw += this.velYaw * dt;
      this.targetPitch = Math.max(-0.35, Math.min(0.45, this.targetPitch + this.velPitch * dt));
      const damping = Math.exp(-7.5 * dt);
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
    this.yaw += yawDelta * smooth;
    this.pitch += (this.targetPitch - this.pitch) * smooth;

    // Respiración sutil de FOV y ligera inclinación cinematográfica según velocidad
    const speed = this.camPos.distanceTo(this.prevCamPos) / Math.max(0.001, dt);
    const speedNorm = THREE.MathUtils.clamp(speed / 35, 0, 1);
    const desiredFov = this.baseFov + speedNorm * 2.1;
    if (Math.abs(this.camera.fov - desiredFov) > 0.01) {
      this.camera.fov += (desiredFov - this.camera.fov) * (1 - Math.exp(-6 * dt));
      this.camera.updateProjectionMatrix();
    }

    const targetRoll = THREE.MathUtils.clamp(-yawDelta * 0.14, -0.014, 0.014);
    this.roll += (targetRoll - this.roll) * (1 - Math.exp(-8 * dt));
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
      this.tempColor.copy(this.colorPillar).lerp(this.colorWall, wallFactor).lerp(this.colorVoid, tVoid);
      this.scene.background.copy(this.tempColor);
      this.scene.fog.color.copy(this.tempColor);
      this.scene.fog.density = THREE.MathUtils.lerp(galleryFog, 0.00025, tVoid);

      const ceilFade = 1 - THREE.MathUtils.smoothstep(tVoid, 0.04, 0.42);
      if (this.ceilingMat) this.ceilingMat.opacity = 0.92 * ceilFade;
      if (this.trackRailMat) this.trackRailMat.opacity = 0.92 * ceilFade;
      if (this.spotCansMat) this.spotCansMat.opacity = 0.96 * ceilFade;
      if (this.spotBezelsMat) this.spotBezelsMat.opacity = 0.94 * ceilFade;
      if (this.spotLensesMat) this.spotLensesMat.opacity = 0.95 * ceilFade;
      if (this.spotBeamsMat) this.spotBeamsMat.opacity = 0.18 * ceilFade;
      if (this.floorTileMat) this.floorTileMat.opacity = 0.32 * ceilFade;
      const archVisible = ceilFade > 0.01;
      if (this.ceilingMesh) this.ceilingMesh.visible = archVisible;
      if (this.trackRailMesh) this.trackRailMesh.visible = archVisible;
      if (this.spotStemsMesh) this.spotStemsMesh.visible = archVisible;
      if (this.spotCansMesh) this.spotCansMesh.visible = archVisible;
      if (this.spotBezelsMesh) this.spotBezelsMesh.visible = archVisible;
      if (this.spotLensesMesh) this.spotLensesMesh.visible = archVisible;
      if (this.spotBeamsMesh) this.spotBeamsMesh.visible = archVisible;
      if (this.floorTileMesh) this.floorTileMesh.visible = archVisible;

      if (!this.isFlightControlled) {
        this.camera.position.copy(this.camPos);
        this.camera.up.copy(this.tempVecUpTopDown);
        this.camera.lookAt(this.tempVecOrigin);
      }
    } else {
      const wallFactor = THREE.MathUtils.clamp((r - 22) / (R - 45), 0, 1);
      this.tempColor.copy(this.colorPillar).lerp(this.colorWall, wallFactor);
      this.scene.background.copy(this.tempColor);
      this.scene.fog.color.copy(this.tempColor);
      this.scene.fog.density = THREE.MathUtils.lerp(0.0026, 0.0018, wallFactor);

      if (this.ceilingMat) this.ceilingMat.opacity = 0.92;
      if (this.trackRailMat) this.trackRailMat.opacity = 0.92;
      if (this.spotCansMat) this.spotCansMat.opacity = 0.96;
      if (this.spotBezelsMat) this.spotBezelsMat.opacity = 0.94;
      if (this.spotLensesMat) this.spotLensesMat.opacity = 0.95;
      if (this.spotBeamsMat) this.spotBeamsMat.opacity = 0.18;
      if (this.floorTileMat) this.floorTileMat.opacity = 0.32;
      if (this.ceilingMesh) this.ceilingMesh.visible = true;
      if (this.trackRailMesh) this.trackRailMesh.visible = true;
      if (this.spotStemsMesh) this.spotStemsMesh.visible = true;
      if (this.spotCansMesh) this.spotCansMesh.visible = true;
      if (this.spotBezelsMesh) this.spotBezelsMesh.visible = true;
      if (this.spotLensesMesh) this.spotLensesMesh.visible = true;
      if (this.spotBeamsMesh) this.spotBeamsMesh.visible = true;
      if (this.floorTileMesh) this.floorTileMesh.visible = true;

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
    if (this.mode === 'gallery') {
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

  startLoop() {
    // Sincronización exacta en el mismo frame que GSAP para 60/120fps sin jitter
    gsap.ticker.lagSmoothing(500, 33);
    this.onTick = () => {
      const dt = Math.min(this.clock.getDelta(), 0.05);
      const elapsed = this.clock.elapsedTime;

      this.updateMovement(dt);
      this.updateAtmosphereAndCamera(elapsed);
      this.updateHudSync();

      this.renderer.render(this.scene, this.camera);
    };
    gsap.ticker.add(this.onTick);
  }

  destroy() {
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
    this.renderer.dispose();
  }
}
