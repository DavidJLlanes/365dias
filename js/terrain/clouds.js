/**
 * Terreno de luz · Nubes
 * Una capa de nubes procedurales entre la cámara y el paisaje. Usa la misma función
 * de densidad que la sombra de nubes del suelo y los prismas, así que cada nube
 * arrastra su sombra por el terreno a la vez que se mueve con el viento.
 * Iluminadas por el sol: el lado que mira al sol más claro, la panza más oscura.
 */
import * as THREE from 'three';
import { CLOUD_GLSL, FOG_GLSL, NOISE_GLSL } from './atmosphere.js?v=33';

export function createClouds(shared) {
  const geometry = new THREE.PlaneGeometry(160, 160, 1, 1);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      ...shared,
      uOpacity: { value: 1 }
    },
    vertexShader: /* glsl */`
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uCloudColor;
      uniform vec3 uZenith;
      uniform float uOpacity;
      varying vec3 vWorld;
      ${NOISE_GLSL}
      ${CLOUD_GLSL}
      ${FOG_GLSL}
      void main() {
        float d = cloudDensity(vWorld.xz);
        if (d < 0.01) discard;
        // Luz: muestra la densidad un poco hacia el sol; donde hay menos, está iluminada
        float toward = cloudDensity(vWorld.xz + uSunDir.xz * 2.2);
        float lit = clamp(1.0 - (toward - d) * 1.6, 0.35, 1.0);
        vec3 col = mix(uZenith * 0.9 + uCloudColor * 0.25, uCloudColor * (0.75 + 0.6 * uSunColor), lit);
        // Desde abajo (al acercarse a un día) se ven más oscuras
        float below = step(vWorld.y, cameraPosition.y) ;
        col *= mix(0.62, 1.0, below);
        // Se apagan cuando la cámara las atraviesa y a lo lejos
        float gap = abs(cameraPosition.y - vWorld.y);
        float near = smoothstep(0.6, 3.2, gap);
        float far = 1.0 - smoothstep(28.0, 70.0, length(vWorld.xz - cameraPosition.xz));
        float a = d * d * 0.5 * near * far * uOpacity;
        col = applyAtmosphere(col, vWorld);
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return {
    mesh,
    /** La capa acompaña a la cámara (la textura queda fija en el mundo). */
    follow(x, z, y) {
      mesh.position.set(x, y, z);
    }
  };
}
