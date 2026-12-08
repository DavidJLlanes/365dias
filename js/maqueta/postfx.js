/**
 * Maqueta · Posproceso
 * Desenfoque de objetivo macro (tilt-shift): nítida la franja que se mira, desenfocado lo
 * cercano y lo lejano. Es lo que hace que la mesa parezca pequeña y real. Salida ACES.
 * Si el dispositivo va justo se apaga el desenfoque y se dibuja directo.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const MacroBlurShader = {
  uniforms: {
    tDiffuse: { value: null },
    uDir: { value: new THREE.Vector2(1, 0) },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uCenter: { value: 0.5 },
    uBand: { value: 0.14 },
    uStrength: { value: 1 },
    uNear: { value: 0.9 }
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform vec2 uDir;
    uniform vec2 uResolution;
    uniform float uCenter;
    uniform float uBand;
    uniform float uStrength;
    uniform float uNear;
    varying vec2 vUv;
    void main() {
      // Lo cercano (abajo) se desenfoca más que el fondo, como en un objetivo macro
      float d = vUv.y - uCenter;
      d = d < 0.0 ? -d * uNear : d;
      float amount = smoothstep(uBand, uBand + 0.36, d) * uStrength;
      if (amount < 0.01) { gl_FragColor = texture2D(tDiffuse, vUv); return; }
      // 11 muestras gaussianas: el desenfoque queda suave, sin dobles imágenes
      vec2 stepUv = uDir / uResolution * amount * 1.6;
      vec4 sum = vec4(0.0);
      float wsum = 0.0;
      for (int i = -5; i <= 5; i++) {
        float fi = float(i);
        float w = exp(-fi * fi / 12.0);
        sum += texture2D(tDiffuse, vUv + stepUv * fi) * w;
        wsum += w;
      }
      sum /= wsum;
      gl_FragColor = sum;
    }
  `
};

export class MaquetaPostFX {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
    this.composer.addPass(new RenderPass(scene, camera));
    // Dos pasadas por eje: el desenfoque fuera de foco queda redondo y cremoso
    this.passes = [];
    for (const [x, y, scale] of [[1, 0, 1], [0, 1, 1], [1, 0, 2.4], [0, 1, 2.4]]) {
      const p = new ShaderPass(MacroBlurShader);
      p.uniforms.uDir.value.set(x * scale, y * scale);
      this.composer.addPass(p);
      this.passes.push(p);
    }
    this.composer.addPass(new OutputPass());
    this.enabled = true;
  }

  setDepthOfField(level) {
    // 0: sin desenfoque · 1: una pasada por eje · 2: dos pasadas por eje
    this.passes.forEach((p, i) => { p.enabled = level >= (i < 2 ? 1 : 2); });
  }

  setFocus(center, band, strength) {
    for (const p of this.passes) {
      p.uniforms.uCenter.value = center;
      p.uniforms.uBand.value = band;
      p.uniforms.uStrength.value = strength;
    }
  }

  setSize(width, height, pixelRatio) {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    for (const p of this.passes) p.uniforms.uResolution.value.set(width * pixelRatio, height * pixelRatio);
  }

  render(scene, camera) {
    if (this.enabled) this.composer.render();
    else this.renderer.render(scene, camera);
  }

  dispose() {
    this.composer.dispose();
  }
}
