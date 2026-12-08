/**
 * Terreno de luz · Cielo
 * Cúpula con degradado de horizonte a cénit, disco del sol con halo y un leve
 * resplandor de dispersión. Sigue a la cámara, así que nunca se ve su borde.
 * Desde arriba apenas asoma; al acercarse a un día, la cámara baja y el cielo aparece.
 */
import * as THREE from 'three';

export function createSky(shared) {
  const geometry = new THREE.SphereGeometry(180, 32, 16);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: shared.uSunDir,
      uSunColor: shared.uSunColor,
      uFogColor: shared.uFogColor,
      uZenith: shared.uZenith,
      uCloudCover: shared.uCloudCover
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * p;
        gl_Position.z = gl_Position.w; // siempre al fondo
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform vec3 uZenith;
      uniform float uCloudCover;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = mix(uFogColor, uZenith, smoothstep(-0.02, 0.55, h));
        col = mix(col, uFogColor * 0.8, smoothstep(0.0, -0.2, h));
        float s = max(dot(d, uSunDir), 0.0);
        float veil = 1.0 - uCloudCover * 0.75;
        col += uSunColor * pow(s, 8.0) * 0.35;
        col += uSunColor * pow(s, 64.0) * 0.6 * veil;
        col += uSunColor * smoothstep(0.9993, 0.9997, s) * 6.0 * veil;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}
