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
import { mixSeasons } from './seasons.js?v=33';

/* [invierno, primavera, verano, otoño] */
export const SEASON_TABLE = {
  // Sol: altura en grados y color. En invierno bajo y frío; en verano alto y dorado.
  sunElevation: [13, 34, 52, 22],
  sunColor: ['#c7d3f2', '#fff0d8', '#ffd59a', '#ffb06a'],
  sunIntensity: [1.9, 2.7, 3.4, 2.4],
  skyLight: ['#9fb0cc', '#a9c2d2', '#b7c4d6', '#a8927c'],
  groundLight: ['#1d222c', '#1f2a1c', '#33291a', '#2c1c12'],
  ambient: [0.85, 0.8, 0.8, 0.7],
  // Cielo y niebla (el horizonte se funde con la niebla)
  zenith: ['#141b2a', '#3b5a78', '#4d6f96', '#3a3040'],
  horizon: ['#5a6578', '#9fb0b2', '#e2c99c', '#a07a5e'],
  fogDensity: [0.042, 0.03, 0.022, 0.03],
  exposure: [0.95, 1.02, 1.1, 0.98],
  // Nubes: cobertura 0..1 y color
  cloudCover: [0.58, 0.4, 0.2, 0.48],
  cloudColor: ['#c3cad6', '#f2f2ee', '#fff6e6', '#e9c9ac'],
  // Bruma baja entre los prismas
  mist: [0.42, 0.22, 0.04, 0.32],
  // Viento (dirección X) y tiempo: nieve, lluvia, pétalos, polen/polvo de luz, hojas
  wind: [0.35, 0.45, 0.18, 1.0],
  snow: [1, 0, 0, 0],
  rain: [0, 0.6, 0, 0.18],
  petals: [0, 0.8, 0.05, 0],
  pollen: [0, 0.25, 1, 0.1],
  leaves: [0, 0, 0.05, 1],
  shafts: [0.08, 0.45, 0.9, 0.35]
};

const mixScalar = (w, arr) => arr.reduce((acc, v, i) => acc + v * w[i], 0);

/** Uniformes que comparten suelo, prismas, árboles, nubes y partículas. */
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
    uCloudColor: { value: new THREE.Color() },
    uCloudY: { value: 7.5 },
    uMist: { value: 0.3 },
    uWind: { value: 0.4 },
    uWindOffset: { value: new THREE.Vector2() }
  };
}

/**
 * Calcula el clima para unos pesos de estación y lo vuelca en luces y uniformes.
 * Devuelve el objeto con los valores mezclados (para el tiempo y la exposición).
 */
export function applyAtmosphere(weights, { shared, sun, hemi, renderer }, out = {}) {
  const T = SEASON_TABLE;
  const elev = THREE.MathUtils.degToRad(mixScalar(weights, T.sunElevation));
  // El sol viene de atrás a la izquierda: contraluz suave y sombras largas hacia la cámara
  const az = THREE.MathUtils.degToRad(-128);
  const dir = shared.uSunDir.value.set(Math.cos(elev) * Math.sin(az), Math.sin(elev), Math.cos(elev) * Math.cos(az)).normalize();

  mixSeasons(weights, T.sunColor, shared.uSunColor.value);
  mixSeasons(weights, T.horizon, shared.uFogColor.value);
  mixSeasons(weights, T.zenith, shared.uZenith.value);
  mixSeasons(weights, T.cloudColor, shared.uCloudColor.value);
  shared.uFogDensity.value = mixScalar(weights, T.fogDensity);
  shared.uCloudCover.value = mixScalar(weights, T.cloudCover);
  shared.uMist.value = mixScalar(weights, T.mist);
  shared.uWind.value = mixScalar(weights, T.wind);

  if (sun) {
    sun.color.copy(shared.uSunColor.value);
    // Con el cielo cubierto llega menos sol directo
    sun.intensity = mixScalar(weights, T.sunIntensity) * (1 - shared.uCloudCover.value * 0.35);
    out.sunDir = dir;
  }
  if (hemi) {
    mixSeasons(weights, T.skyLight, hemi.color);
    mixSeasons(weights, T.groundLight, hemi.groundColor);
    hemi.intensity = mixScalar(weights, T.ambient) * 1.6;
  }
  if (renderer) renderer.toneMappingExposure = mixScalar(weights, T.exposure);

  out.snow = mixScalar(weights, T.snow);
  out.rain = mixScalar(weights, T.rain);
  out.petals = mixScalar(weights, T.petals);
  out.pollen = mixScalar(weights, T.pollen);
  out.leaves = mixScalar(weights, T.leaves);
  out.shafts = mixScalar(weights, T.shafts);
  out.wind = shared.uWind.value;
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
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${extra.fragmentEmissive || ''}`)
      // La atmósfera se aplica en lineal, antes del tono: igual con o sin posproceso
      .replace('#include <tonemapping_fragment>', `gl_FragColor.rgb = applyAtmosphere(gl_FragColor.rgb, vTrWorld);\n#include <tonemapping_fragment>`)
      .replace('#include <fog_fragment>', '');
  };
  material.customProgramCacheKey = () => extra.key || 'tr-standard';
  return material;
}
