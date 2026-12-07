import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GALLERY_CONFIG } from './config.js?v=29';

/**
 * Postproceso de la sala: brillo suave de las luces, desenfoque del fondo alrededor
 * de la foto acercada, viñeta y un grano de película casi imperceptible.
 * Se desactiva con ?fx=0 (o si falla al crearse) y la sala se dibuja como antes.
 */
const FinishShader = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uRect: { value: new THREE.Vector4(0.4, 0.3, 0.6, 0.7) },
    uFocus: { value: 0 },
    uBlurPx: { value: 9 },
    uVignette: { value: 0.3 },
    uGrain: { value: 0.022 },
    uTime: { value: 0 }
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform vec4 uRect;
    uniform float uFocus;
    uniform float uBlurPx;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uTime;
    varying vec2 vUv;

    float hash(vec2 p) {
      p = fract(p * vec2(443.897, 441.423));
      p += dot(p, p.yx + 19.19);
      return fract((p.x + p.y) * p.x);
    }

    void main() {
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      float aspect = uResolution.x / uResolution.y;

      // Desenfoque fuera del marco de la foto acercada (disco de ángulo áureo)
      if (uFocus > 0.001) {
        vec2 c = 0.5 * (uRect.xy + uRect.zw);
        vec2 hs = 0.5 * (uRect.zw - uRect.xy);
        vec2 d = max(abs(vUv - c) - hs, 0.0);
        float outside = length(d * vec2(aspect, 1.0));
        float k = smoothstep(0.0, 0.12, outside) * uFocus;
        if (k > 0.002) {
          vec2 px = 1.0 / uResolution;
          float radius = uBlurPx * k;
          vec3 acc = col;
          float wsum = 1.0;
          float rot = hash(vUv * uResolution) * 6.2831;
          for (int i = 1; i < 20; i++) {
            float fi = float(i);
            float r = sqrt(fi / 19.0) * radius;
            float a = fi * 2.39996 + rot;
            acc += texture2D(tDiffuse, vUv + vec2(cos(a), sin(a)) * r * px).rgb;
            wsum += 1.0;
          }
          col = acc / wsum;
          // El fondo se apaga un poco para que la foto mande
          col *= 1.0 - 0.16 * k;
        }
      }

      // Viñeta suave
      vec2 q = vUv - 0.5;
      q.x *= mix(1.0, aspect, 0.55);
      float v = smoothstep(0.82, 0.18, length(q));
      col *= mix(1.0 - uVignette, 1.0, v);

      // Grano fino (sobre los tonos medios, casi nada en negros y blancos)
      float n = hash(vUv * uResolution + fract(uTime) * 173.0) - 0.5;
      float mid = 1.0 - abs(dot(col, vec3(0.333)) * 2.0 - 1.0);
      col += n * uGrain * (0.35 + 0.65 * mid);

      gl_FragColor = vec4(col, 1.0);
    }
  `
};

export function postFxEnabled() {
  const param = new URLSearchParams(window.location.search).get('fx');
  if (param === '0') return false;
  return GALLERY_CONFIG.postfx?.enabled !== false;
}

export class PostFX {
  constructor(renderer, scene, camera) {
    const cfg = GALLERY_CONFIG.postfx;
    this.renderer = renderer;
    this.cfg = cfg;
    this.focus = 0;
    this.time = 0;

    const size = renderer.getSize(new THREE.Vector2());
    const pr = renderer.getPixelRatio();
    const target = new THREE.WebGLRenderTarget(size.x * pr, size.y * pr, {
      type: THREE.HalfFloatType,
      samples: Math.min(4, renderer.capabilities.maxSamples || 0)
    });

    this.composer = new EffectComposer(renderer, target);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(size.x, size.y);

    // La sala se pinta en el búfer igual que en pantalla (valores ya en sRGB y mezclas
    // en sRGB). Así los focos, sus haces y la luz de la pared se ven exactamente como
    // sin postproceso. Three.js solo hace esto con los búferes marcados como XR.
    for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      rt.isXRRenderTarget = true;
      rt.texture.colorSpace = THREE.SRGBColorSpace;
    }

    this.composer.addPass(new RenderPass(scene, camera));

    // Solo brilla lo que pasa del blanco (focos, lentes, luz de la pared): las fotos no
    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(size.x / 2, size.y / 2),
      cfg.bloomStrength,
      cfg.bloomRadius,
      cfg.bloomThreshold
    );
    // En móviles y tabletas se ahorra el brillo (es lo más caro y lo que menos se nota)
    if (window.matchMedia('(pointer: coarse)').matches) this.bloom.enabled = false;
    this.composer.addPass(this.bloom);

    this.finish = new ShaderPass(FinishShader);
    this.finish.uniforms.uVignette.value = cfg.vignette;
    this.finish.uniforms.uGrain.value = cfg.grain;
    this.finish.uniforms.uBlurPx.value = cfg.focusBlurPx * Math.min(pr, 2);
    this.composer.addPass(this.finish);
    this.updateResolution();
  }

  updateResolution() {
    const size = this.renderer.getSize(new THREE.Vector2());
    const pr = this.renderer.getPixelRatio();
    this.finish.uniforms.uResolution.value.set(size.x * pr, size.y * pr);
  }

  setSize(w, h) {
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w / 2, h / 2);
    this.updateResolution();
  }

  /**
   * Desenfoque alrededor de un rectángulo de pantalla (en píxeles CSS).
   * `rect` nulo o `amount` 0 lo apagan; el paso es suave.
   */
  setFocus(rect, amount, dt) {
    const target = rect ? amount : 0;
    this.focus += (target - this.focus) * Math.min(1, dt * 3.2);
    if (Math.abs(this.focus - target) < 0.002) this.focus = target;
    this.finish.uniforms.uFocus.value = this.focus;
    if (rect) {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const m = 6; // margen para no tocar el canto del marco
      this.finish.uniforms.uRect.value.set(
        (rect.left - m) / w,
        1 - (rect.top + rect.height + m) / h,
        (rect.left + rect.width + m) / w,
        1 - (rect.top - m) / h
      );
    }
  }

  render(dt) {
    this.time += dt;
    this.finish.uniforms.uTime.value = this.time;
    this.composer.render(dt);
  }

  dispose() {
    this.composer.dispose();
  }
}
