/**
 * Terreno de luz · Posproceso
 * - Bloom suave: los días luminosos y el destello de la foto desbordan un poco de luz.
 * - Profundidad de campo tipo "tilt-shift": nítida la franja central, desenfocado lo
 *   cercano y lo lejano. Es lo que hace que el paisaje parezca un objeto pequeño y caro.
 * - Salida con tono ACES.
 * Si el dispositivo va justo, se apaga el desenfoque y luego todo el posproceso.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const TiltShiftShader = {
  uniforms: {
    tDiffuse: { value: null },
    uDir: { value: new THREE.Vector2(1, 0) },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uCenter: { value: 0.5 },
    uBand: { value: 0.22 },
    uStrength: { value: 1 }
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
    varying vec2 vUv;
    void main() {
      float d = abs(vUv.y - uCenter);
      float amount = smoothstep(uBand, uBand + 0.32, d) * uStrength;
      vec2 stepUv = uDir / uResolution * amount * 3.2;
      vec4 sum = texture2D(tDiffuse, vUv) * 0.2270270270;
      sum += texture2D(tDiffuse, vUv + stepUv * 1.3846153846) * 0.3162162162;
      sum += texture2D(tDiffuse, vUv - stepUv * 1.3846153846) * 0.3162162162;
      sum += texture2D(tDiffuse, vUv + stepUv * 3.2307692308) * 0.0702702703;
      sum += texture2D(tDiffuse, vUv - stepUv * 3.2307692308) * 0.0702702703;
      gl_FragColor = sum;
    }
  `
};

export class TerrainPostFX {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
    this.composer.addPass(new RenderPass(scene, camera));
    this.blurH = new ShaderPass(TiltShiftShader);
    this.blurV = new ShaderPass(TiltShiftShader);
    this.blurV.uniforms.uDir.value.set(0, 1);
    this.composer.addPass(this.blurH);
    this.composer.addPass(this.blurV);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.18, 0.5, 1.1);
    // El bloom a media resolución basta y cuesta la cuarta parte
    const bloomSetSize = this.bloom.setSize.bind(this.bloom);
    this.bloom.setSize = (w, h) => bloomSetSize(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2)));
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.enabled = true;
  }

  setDepthOfField(enabled) {
    this.blurH.enabled = enabled;
    this.blurV.enabled = enabled;
  }

  /** Franja nítida: centro (0 abajo, 1 arriba), semiancho y fuerza. */
  setFocus(center, band, strength) {
    for (const p of [this.blurH, this.blurV]) {
      p.uniforms.uCenter.value = center;
      p.uniforms.uBand.value = band;
      p.uniforms.uStrength.value = strength;
    }
  }

  setSize(width, height, pixelRatio) {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    for (const p of [this.blurH, this.blurV]) p.uniforms.uResolution.value.set(width * pixelRatio, height * pixelRatio);
  }

  render(scene, camera) {
    if (this.enabled) this.composer.render();
    else this.renderer.render(scene, camera);
  }

  dispose() {
    this.composer.dispose();
  }
}
