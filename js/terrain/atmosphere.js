/**
 * Terreno de luz · Atmósfera
 * Una tabla con el clima de cada estación (sol, luz, niebla, nubes, tiempo) y los
 * uniformes compartidos por todos los materiales. Al recorrer el año la tabla se mezcla
 * con los pesos de estación, así que el sol baja, las nubes se cierran o la nieve
 * empieza sin cortes.
 *
 * También aporta los trozos de shader comunes: sombra de las nubes en el suelo,
 * bruma baja y niebla con dispersión hacia el sol.
 */
import * as THREE from 'three';
import { mixSeasons } from './seasons.js?v=37';

/* [invierno, primavera, verano, otoño]
   Una sola luz con carácter por estación, sobre un fondo casi negro:
   amanecer frío, lluvia suave, sol rasante dorado y atardecer. */
export const SEASON_TABLE = {
  // Luz de día real sobre el campo: sol bajo y frío en invierno, alto y blanco en verano
  sunElevation: [17, 38, 52, 26],
  sunColor: ['#fff0dd', '#fff6ea', '#fff4e2', '#ffe0b8'],
  sunIntensity: [2.7, 3.1, 3.5, 3.0],
  skyLight: ['#b9c8dc', '#bcd0e6', '#c3d5ea', '#d0c8bb'],
  groundLight: ['#5d5650', '#4c5634', '#6b5c3c', '#5c4a34'],
  ambient: [0.62, 0.6, 0.58, 0.6],
  // Cielo azul y una bruma pálida en el horizonte (perspectiva aérea)
  zenith: ['#56739c', '#4a78b0', '#3d72b8', '#62789a'],
  horizon: ['#c3ccd6', '#c6d3dd', '#d8d6cc', '#d6c8b4'],
  fogDensity: [0.017, 0.014, 0.012, 0.015],
  exposure: [1.0, 1.0, 0.96, 1.0],
  // Las nubes no se ven desde el dron: solo su sombra cruza los campos
  cloudCover: [0.5, 0.42, 0.24, 0.42],
  mist: [0.28, 0.08, 0.0, 0.18],
  wind: [0.35, 0.4, 0.3, 0.7],
  snow: [0.55, 0, 0, 0],
  petals: [0, 0, 0, 0],
  pollen: [0, 0, 0.12, 0],
  leaves: [0, 0, 0, 0.3],
  shafts: [0, 0, 0, 0]
};

const mixScalar = (w, arr) => arr.reduce((acc, v, i) => acc + v * w[i], 0);
const bump = (phase, center, width) => {
  let d = Math.abs(phase - center);
  d = Math.min(d, 1 - d);
  return Math.exp(-(d * d) / (2 * width * width));
};

/** Lluvias de abril (y un poco en otoño). El suelo sigue mojado algo más que la lluvia. */
export function rainAt(phase) {
  return Math.min(1, bump(phase, 0.285, 0.045) + bump(phase, 0.86, 0.03) * 0.35);
}
export function wetAt(phase) {
  return Math.min(1, bump(phase, 0.29, 0.07) * 1.05 + bump(phase, 0.86, 0.05) * 0.4);
}

/** Uniformes que comparten suelo, prismas y partículas. */
export function createSharedUniforms() {
  return {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color() },
    uFogColor: { value: new THREE.Color() },
    uZenith: { value: new THREE.Color() },
    uFogDensity: { value: 0.02 },
    uFogStart: { value: 10 },
    uCloudCover: { value: 0.5 },
    uCloudY: { value: 7.5 },
    uMist: { value: 0.3 },
    uWind: { value: 0.4 },
    uWet: { value: 0 },
    uWindOffset: { value: new THREE.Vector2() }
  };
}

/**
 * Calcula el clima para una fase del año y lo vuelca en luces y uniformes.
 * El sol también gira despacio a lo largo del año: al hacer scroll las sombras
 * rotan, como si pasara el día.
 */
export function applyAtmosphere(phase, weights, { shared, sun, hemi, renderer }, out = {}) {
  const T = SEASON_TABLE;
  const elev = THREE.MathUtils.degToRad(mixScalar(weights, T.sunElevation));
  const az = THREE.MathUtils.degToRad(-150 + phase * 120);
  const dir = shared.uSunDir.value.set(Math.cos(elev) * Math.sin(az), Math.sin(elev), Math.cos(elev) * Math.cos(az)).normalize();

  const rain = rainAt(phase);
  mixSeasons(weights, T.sunColor, shared.uSunColor.value);
  mixSeasons(weights, T.horizon, shared.uFogColor.value);
  mixSeasons(weights, T.zenith, shared.uZenith.value);
  shared.uFogDensity.value = mixScalar(weights, T.fogDensity) + rain * 0.012;
  shared.uCloudCover.value = Math.min(0.85, mixScalar(weights, T.cloudCover) + rain * 0.2);
  shared.uMist.value = mixScalar(weights, T.mist) + rain * 0.15;
  shared.uWind.value = mixScalar(weights, T.wind) + rain * 0.2;
  shared.uWet.value = wetAt(phase);

  if (sun) {
    sun.color.copy(shared.uSunColor.value);
    sun.intensity = mixScalar(weights, T.sunIntensity) * (1 - rain * 0.55);
    out.sunDir = dir;
  }
  if (hemi) {
    mixSeasons(weights, T.skyLight, hemi.color);
    mixSeasons(weights, T.groundLight, hemi.groundColor);
    hemi.intensity = mixScalar(weights, T.ambient) * 1.5 + rain * 0.3;
  }
  if (renderer) renderer.toneMappingExposure = mixScalar(weights, T.exposure);

  out.snow = mixScalar(weights, T.snow);
  out.rain = rain;
  out.wet = shared.uWet.value;
  out.petals = mixScalar(weights, T.petals) * (1 - rain * 0.6);
  out.pollen = mixScalar(weights, T.pollen);
  out.leaves = mixScalar(weights, T.leaves);
  out.shafts = mixScalar(weights, T.shafts) * (1 - rain);
  out.wind = shared.uWind.value;
  out.weights = weights;
  return out;
}

/* ---------------------------------------------------------------- GLSL */

export const NOISE_GLSL = /* glsl */`
  float trHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float trNoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(trHash(i), trHash(i + vec2(1, 0)), u.x), mix(trHash(i + vec2(0, 1)), trHash(i + vec2(1, 1)), u.x), u.y);
  }
  float trFbm(vec2 p) {
    float v = 0.0; float a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * trNoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
    return v;
  }
`;

/** Densidad de nube en un punto del plano de nubes (la misma para dibujarlas y para su sombra). */
export const CLOUD_GLSL = /* glsl */`
  uniform float uCloudCover;
  uniform float uCloudY;
  uniform vec2 uWindOffset;
  float cloudDensity(vec2 xz) {
    vec2 p = xz * 0.055 + uWindOffset;
    float n = trFbm(p) * 0.75 + trFbm(p * 2.6 + 4.0) * 0.25;
    float edge = 1.0 - uCloudCover;
    return smoothstep(edge - 0.08, edge + 0.22, n);
  }
  /* Sombra de las nubes sobre un punto del mundo, proyectada en la dirección del sol */
  float cloudShadow(vec3 wp, vec3 sunDir) {
    vec2 at = wp.xz + sunDir.xz / max(sunDir.y, 0.15) * (uCloudY - wp.y);
    return 1.0 - cloudDensity(at) * 0.55;
  }
`;

/** Niebla exponencial con bruma baja y dispersión hacia el sol. */
export const FOG_GLSL = /* glsl */`
  uniform vec3 uFogColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform float uFogDensity;
  uniform float uFogStart;
  uniform float uMist;
  uniform float uTime;
  uniform float uWet;
  vec3 applyAtmosphere(vec3 col, vec3 wp) {
    vec3 toP = wp - cameraPosition;
    float dist = length(toP);
    vec3 v = toP / max(dist, 1e-4);
    // La niebla empieza poco antes de lo que se mira: cerca todo es nítido
    float fog = 1.0 - exp(-pow(max(dist - uFogStart, 0.0) * uFogDensity, 1.4));
    // Bancos de bruma que se arrastran a ras de suelo
    float mistN = trNoise(wp.xz * 0.22 + vec2(uTime * 0.04, uTime * 0.015));
    float mist = uMist * exp(-max(wp.y, 0.0) * 2.4) * smoothstep(0.4, 0.85, mistN);
    float scatter = pow(max(dot(v, uSunDir), 0.0), 6.0);
    vec3 fogCol = uFogColor + uSunColor * scatter * 0.35;
    col = mix(col, fogCol, clamp(fog, 0.0, 1.0));
    col = mix(col, fogCol, clamp(mist * 0.6, 0.0, 0.6));
    return col;
  }
`;

/**
 * Inyecta en un material estándar de three: posición de mundo, sombra de nubes sobre la
 * luz directa y la niebla atmosférica en lugar de la niebla de serie.
 * `extra` permite añadir código propio (prismas, suelo...).
 */
export function patchStandardMaterial(material, shared, extra = {}) {
  material.fog = false;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, extra.uniforms || {});
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n varying vec3 vTrWorld;\n${extra.vertexHead || ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${extra.vertexBegin || ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 trW = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          trW = instanceMatrix * trW;
        #endif
        vTrWorld = (modelMatrix * trW).xyz;
        ${extra.vertexEnd || ''}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vTrWorld;
        ${NOISE_GLSL}
        ${CLOUD_GLSL}
        ${FOG_GLSL}
        ${extra.fragmentHead || ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${extra.fragmentColor || ''}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directDiffuse *= cloudShadow(vTrWorld, uSunDir);
        reflectedLight.directSpecular *= cloudShadow(vTrWorld, uSunDir);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${extra.fragmentRoughness || ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${extra.fragmentEmissive || ''}`)
      // La atmósfera se aplica en lineal, antes del tono: igual con o sin posproceso
      .replace('#include <tonemapping_fragment>', `gl_FragColor.rgb = applyAtmosphere(gl_FragColor.rgb, vTrWorld);\n#include <tonemapping_fragment>`)
      .replace('#include <fog_fragment>', '');
  };
  material.customProgramCacheKey = () => extra.key || 'tr-standard';
  return material;
}
