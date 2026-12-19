import * as THREE from 'three';
import { GALLERY_CONFIG } from './config.js?v=42';

/**
 * Acabados de la sala: pared, suelo y techo, dibujados por píxel en shader
 * (sin texturas estiradas ni repetidas). Cada acabado es un conjunto de colores
 * y parámetros; el acabado activo sale de GALLERY_CONFIG.finish o de ?acabado=
 * en la URL, para poder comparar sin tocar código.
 */
export const FINISHES = {
  // Galería nocturna: pared grafito, terrazo negro pulido con brillo y techo de nogal
  noche: {
    label: 'Galería nocturna',
    fog: '#1c1a18',
    fogCenter: '#24211e',
    washScale: 0.62,
    wall: {
      type: 'plaster',
      base: '#3a3632',
      top: '#26231f',
      mottle: 0.07,
      skirting: '#151311'
    },
    floor: {
      type: 'terrazzo',
      base: '#252321',
      chipA: '#8c867c',
      chipB: '#b39a6a',
      slab: 6.0,
      gloss: 0.55
    },
    ceiling: { wood: '#4a3424', woodDark: '#2c1e14', gap: '#0b0908', glow: 0.55 }
  },

  // Museo cálido: estuco de cal blanco roto, parqué de roble en espiga y techo de roble
  calida: {
    label: 'Museo cálido',
    fog: '#b8ae9f',
    fogCenter: '#c2b9aa',
    washScale: 0.6,
    wall: {
      type: 'plaster',
      base: '#b9b1a3',
      top: '#958c7e',
      mottle: 0.05,
      skirting: '#6d655a'
    },
    floor: {
      type: 'herringbone',
      base: '#a17d58',
      light: '#bf9c76',
      dark: '#7a5a3e',
      plankWidth: 0.34,
      plankRatio: 5.0,
      gloss: 0.18
    },
    ceiling: { wood: '#b08a60', woodDark: '#8a6644', gap: '#2a221b', glow: 0.4 }
  },

  // Piedra: paneles de travertino y suelo de mármol claro pulido
  piedra: {
    label: 'Travertino y mármol',
    fog: '#a39886',
    fogCenter: '#aea493',
    washScale: 0.48,
    wall: {
      type: 'travertine',
      base: '#b3a58f',
      top: '#8f826e',
      mottle: 0.05,
      skirting: '#4f473c',
      panelHeight: 3.4,
      panelsPerPainting: 1
    },
    floor: {
      type: 'marble',
      base: '#ddd8cf',
      vein: '#8d877e',
      slab: 5.0,
      gloss: 0.45
    },
    ceiling: { wood: '#6b4c33', woodDark: '#45301f', gap: '#15110d', glow: 0.45 }
  }
};

export function getActiveFinishKey() {
  try {
    const q = new URLSearchParams(window.location.search).get('acabado');
    if (q && FINISHES[q]) return q;
  } catch {
    // sin URL (pruebas): acabado por defecto
  }
  return FINISHES[GALLERY_CONFIG.finish] ? GALLERY_CONFIG.finish : 'noche';
}

export function getActiveFinish() {
  return FINISHES[getActiveFinishKey()];
}

const NOISE_GLSL = /* glsl */ `
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vnoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float a = mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), u.x),
                  mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), u.x), u.y);
    float b = mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), u.x),
                  mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), u.x), u.y);
    return mix(a, b, u.z);
  }
  float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += a * vnoise3(p);
      p = p * 2.03 + 17.1;
      a *= 0.5;
    }
    return v;
  }
  // Línea antialias: 1 dentro de la junta (distancia d < w), suavizada por píxel
  float aaLine(float d, float w, float px) {
    return 1.0 - smoothstep(w - px, w + px, d);
  }
`;

const VERT = /* glsl */ `
  #include <fog_pars_vertex>
  varying vec3 vWorld;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const FRAG_HEAD = /* glsl */ `
  #include <common>
  #include <fog_pars_fragment>
  varying vec3 vWorld;
  uniform float uOpacity;
  ${NOISE_GLSL}
`;

const FRAG_TAIL = /* glsl */ `
  gl_FragColor = vec4(col, uOpacity);
  #include <fog_fragment>
  #include <colorspace_fragment>
`;

function color(hex) {
  return { value: new THREE.Color(hex) };
}

function makeMaterial(uniforms, body, options = {}) {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uOpacity: { value: 1 } }, uniforms]),
    fog: true,
    vertexShader: VERT,
    fragmentShader: `${FRAG_HEAD}\n${body.head || ''}\nvoid main() {\n${body.main}\n${FRAG_TAIL}\n}`,
    ...options
  });
}

/** Pared: estuco mineral o paneles de travertino, con zócalo de sombra y luz de la ranura del techo. */
export function createWallMaterial(finish) {
  const w = finish.wall;
  const arch = GALLERY_CONFIG.architecture;
  const uniforms = {
    uBase: color(w.base),
    uTop: color(w.top),
    uSkirting: color(w.skirting),
    uMottle: { value: w.mottle },
    uFloorY: { value: GALLERY_CONFIG.floorY },
    uCeilingY: { value: arch.ceilingY },
    uCoveColor: color(arch.coveColor),
    uCoveGlow: { value: arch.coveWallGlow },
    uTravertine: { value: w.type === 'travertine' ? 1 : 0 },
    uPanelH: { value: w.panelHeight || 3.4 },
    uPanels: { value: GALLERY_CONFIG.totalDays * (w.panelsPerPainting || 1) },
    uOverview: { value: 0 },
    uCoveFade: { value: 1 },
    uOverviewColor: color('#86827a')
  };
  return makeMaterial(uniforms, {
    head: /* glsl */ `
      uniform vec3 uBase, uTop, uSkirting, uCoveColor;
      uniform float uMottle, uFloorY, uCeilingY, uCoveGlow, uTravertine, uPanelH, uPanels, uOverview, uCoveFade;
      uniform vec3 uOverviewColor;
    `,
    main: /* glsl */ `
      vec3 p = vWorld;
      float h = clamp((p.y - uFloorY) / (uCeilingY - uFloorY), 0.0, 1.0);
      vec3 col = mix(uBase, uTop, smoothstep(0.25, 1.0, h));

      // Nubes suaves de estuco / cal (ruido 3D en coordenadas de mundo: sin costuras)
      float cloud = fbm3(vec3(p.x * 0.16, p.y * 0.2, p.z * 0.16)) - 0.5;
      col *= 1.0 + cloud * uMottle * 2.0;

      // Grano fino que se apaga con la distancia para no parpadear
      float px = fwidth(p.y);
      float fine = vnoise3(p * 9.0) - 0.5;
      col *= 1.0 + fine * 0.05 * (1.0 - smoothstep(0.01, 0.06, px));

      if (uTravertine > 0.5) {
        // Vetas horizontales del travertino y poros
        float band = fbm3(vec3(p.x * 0.05, p.y * 1.6, p.z * 0.05));
        col *= 0.9 + band * 0.22;
        float pores = smoothstep(0.84, 0.9, vnoise3(vec3(p.x * 9.0, p.y * 22.0, p.z * 9.0)));
        col *= 1.0 - pores * 0.12 * (1.0 - smoothstep(0.005, 0.03, px));

        // Juntas de los paneles (horizontales y una vertical entre cuadros)
        float ang = atan(p.x, -p.z) / 6.28318530718 * uPanels + 0.5;
        float fu = fract(ang);
        float du = min(fu, 1.0 - fu);
        float pu = fwidth(ang);
        float fv = fract((p.y - uFloorY) / uPanelH);
        float dv = min(fv, 1.0 - fv) * uPanelH;
        float joint = max(aaLine(du, 0.004, pu * 0.75) * (1.0 - smoothstep(0.08, 0.3, pu)),
                          aaLine(dv, 0.012, px));
        col *= 1.0 - joint * 0.22;
      }

      // Oclusión suave al pie del muro y zócalo con junta de sombra
      col *= mix(0.78, 1.0, smoothstep(uFloorY, uFloorY + 1.6, p.y));
      float gap = aaLine(abs(p.y - (uFloorY + 0.07)), 0.05, px);
      col = mix(col, uSkirting, gap);

      // Luz rasante de la ranura LED donde la pared se encuentra con el techo
      float coveDist = max(uCeilingY - p.y, 0.0);
      // (se apaga al salir de la sala para que no destelle en la transición cenital)
      col += uCoveColor * uCoveGlow * uCoveFade * exp(-coveDist * 0.9) * 0.9;
      col += uCoveColor * uCoveGlow * uCoveFade * exp(-coveDist * 0.22) * 0.12;

      // Vista cenital: vuelve al gris claro clásico
      col = mix(col, uOverviewColor, uOverview);
    `
  }, {
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false
  });
}

/** Suelo: terrazo pulido, parqué en espiga o mármol, con reflejo falso de la pared iluminada. */
export function createFloorMaterial(finish) {
  const f = finish.floor;
  const typeId = { terrazzo: 0, herringbone: 1, marble: 2 }[f.type] ?? 0;
  const uniforms = {
    uType: { value: typeId },
    uPhotos: { value: null },
    uPhotoSize: { value: new THREE.Vector2(GALLERY_CONFIG.paintingWidth, GALLERY_CONFIG.paintingHeight) },
    uPhotoY: { value: GALLERY_CONFIG.paintingCenterY },
    uRing: { value: GALLERY_CONFIG.ringRadius },
    uBase: color(f.base),
    uA: color(f.chipA || f.light || f.vein || f.base),
    uB: color(f.chipB || f.dark || f.vein || f.base),
    uSlab: { value: f.slab || 5.0 },
    uPlankW: { value: f.plankWidth || 0.34 },
    uPlankN: { value: f.plankRatio || 5.0 },
    uGloss: { value: f.gloss || 0 },
    uWallRadius: { value: GALLERY_CONFIG.ringRadius + GALLERY_CONFIG.wallOffset },
    uCount: { value: GALLERY_CONFIG.totalDays },
    uLight: color(GALLERY_CONFIG.spotlights.color),
    uCenterGlow: color('#fff3dc'),
    uOverview: { value: 0 },
    uFloorRadius: { value: GALLERY_CONFIG.ringRadius + 0.5 },
    uOv0: color('#d8d4ca'),
    uOv1: color('#bdb9b0'),
    uOv2: color('#a8a49c'),
    uOv3: color('#9a968e'),
    uOv4: color('#b6b2aa'),
    uOv5: color('#8d8981')
  };
  return makeMaterial(uniforms, {
    head: /* glsl */ `
      uniform int uType;
      uniform sampler2D uPhotos;
      uniform vec2 uPhotoSize;
      uniform float uPhotoY, uRing;
      uniform vec3 uBase, uA, uB, uLight, uCenterGlow;
      uniform float uSlab, uPlankW, uPlankN, uGloss, uWallRadius, uCount, uOverview, uFloorRadius;
      uniform vec3 uOv0, uOv1, uOv2, uOv3, uOv4, uOv5;

      // Suelo clásico de la vista cenital: microcemento claro con degradado radial
      vec3 overviewFloor(float t) {
        if (t < 0.14) return mix(uOv0, uOv1, t / 0.14);
        if (t < 0.65) return mix(uOv1, uOv2, (t - 0.14) / 0.51);
        if (t < 0.92) return mix(uOv2, uOv3, (t - 0.65) / 0.27);
        if (t < 0.985) return mix(uOv3, uOv4, (t - 0.92) / 0.065);
        return mix(uOv4, uOv5, clamp((t - 0.985) / 0.015, 0.0, 1.0));
      }

      // Lascas sueltas: como mucho una por celda, de forma y tamaño aleatorios
      float chips(vec2 q, float scale, float density, float seed) {
        vec2 g = q * scale;
        vec2 i = floor(g);
        vec2 f = fract(g);
        float h = hash12(i + seed);
        if (h > density) return 0.0;
        vec2 c = vec2(hash12(i + seed + 11.3), hash12(i + seed + 27.9)) * 0.4 + 0.3;
        float rad = 0.1 + 0.18 * hash12(i + seed + 5.1);
        vec2 d = (f - c) * vec2(1.0, 0.65 + 0.7 * hash12(i + seed + 2.7));
        float aa = fwidth(g.x) + 0.001;
        return 1.0 - smoothstep(rad - aa, rad + aa, length(d));
      }

      vec3 terrazzo(vec2 q, float px) {
        vec3 col = uBase * (0.94 + 0.12 * fbm3(vec3(q * 0.35, 1.0)));
        float detail = 1.0 - smoothstep(0.006, 0.03, px);
        col = mix(col, uA, chips(q, 9.0, 0.55, 1.0) * 0.6 * detail);
        col = mix(col, uA * 1.25, chips(q, 23.0, 0.45, 7.0) * 0.45 * detail);
        col = mix(col, uB, chips(q, 15.0, 0.18, 3.0) * 0.75 * detail);
        // Lejos, las lascas se promedian en un tono uniforme
        col = mix(col, mix(uBase, uA, 0.12), 1.0 - detail);
        // Juntas de losa muy finas
        vec2 g = abs(fract(q / uSlab + 0.5) - 0.5) * uSlab;
        float pxs = px;
        float j = max(aaLine(g.x, 0.008, pxs), aaLine(g.y, 0.008, pxs)) * (1.0 - smoothstep(0.03, 0.12, px));
        return col * (1.0 - j * 0.45);
      }

      vec3 marble(vec2 q, float px) {
        vec2 cell = floor(q / uSlab);
        float tone = hash12(cell);
        vec3 col = uBase * (0.97 + 0.06 * tone);
        // Vetas: turbulencia tipo mármol, distintas en cada losa
        vec2 r = q * 0.22 + tone * 37.0;
        float t = fbm3(vec3(r, tone * 5.0));
        float vein = abs(sin((q.x * 0.35 + q.y * 0.2 + t * 6.0) * 1.3));
        float v = 1.0 - smoothstep(0.0, 0.09, vein);
        float soft = 1.0 - smoothstep(0.0, 0.45, vein);
        float detail = 1.0 - smoothstep(0.02, 0.09, px);
        col = mix(col, uA, (v * 0.55 + soft * 0.12) * (0.4 + 0.6 * detail));
        vec2 g = abs(fract(q / uSlab + 0.5) - 0.5) * uSlab;
        float j = max(aaLine(g.x, 0.006, px), aaLine(g.y, 0.006, px)) * (1.0 - smoothstep(0.03, 0.12, px));
        return col * (1.0 - j * 0.3);
      }

      vec3 herringbone(vec2 q, float px) {
        // Espiga a 45º: tablas de 1 x N anchos (teselado comprobado sin solapes)
        const float S = 0.70710678;
        vec2 h = vec2(q.x * S - q.y * S, q.x * S + q.y * S) / uPlankW;
        float n = uPlankN;
        vec2 c = floor(h);
        vec2 fq = h - c;
        float b = floor((c.x - c.y + n) / (2.0 * n));
        vec2 lc = c - b * vec2(n, -n);
        bool horiz = (lc.x - lc.y) >= 0.0;
        float a = horiz ? lc.y : lc.x;
        float along = horiz ? (lc.x - a + fq.x) : (lc.y - a - 1.0 + fq.y);
        float across = horiz ? fq.y : fq.x;
        vec2 id = vec2(a, b) + (horiz ? vec2(0.0) : vec2(0.37, 0.61));

        float tone = hash12(id * 1.7 + 3.1);
        vec3 col = mix(uB, uA, tone);
        col = mix(col, uBase, 0.35);
        float hp = px / uPlankW;
        float detail = 1.0 - smoothstep(0.03, 0.18, hp);
        // Veta a lo largo de la tabla
        float grain = vnoise3(vec3(along * 2.2, across * 18.0, tone * 40.0));
        float rings = sin((across * 9.0 + vnoise3(vec3(along * 0.8, tone * 9.0, 1.0)) * 5.0) * 3.1);
        col *= 1.0 + ((grain - 0.5) * 0.18 + rings * 0.035) * detail;
        // Juntas entre tablas
        float dA = min(across, 1.0 - across);
        float dL = min(along, n - along);
        float j = max(aaLine(dA, 0.025, hp), aaLine(dL, 0.025, hp)) * (1.0 - smoothstep(0.05, 0.25, hp));
        col *= 1.0 - j * 0.35;
        // Lejos: promedio sin moiré
        return mix(col, mix(uBase, mix(uA, uB, 0.5), 0.4), 1.0 - detail);
      }
    `,
    main: /* glsl */ `
      vec2 q = vWorld.xz;
      float px = max(fwidth(q.x), fwidth(q.y));
      vec3 col;
      if (uType == 1) col = herringbone(q, px);
      else if (uType == 2) col = marble(q, px);
      else col = terrazzo(q, px);

      float r = length(q);
      float toWall = max(uWallRadius - r, 0.0);
      vec3 V = normalize(cameraPosition - vWorld);
      float fresnel = pow(1.0 - clamp(V.y, 0.0, 1.0), 3.0);

      // Sombra de contacto al pie del muro
      col *= mix(0.72, 1.0, smoothstep(0.0, 1.4, toWall));

      // Reflejo de la pared iluminada: una columna de luz bajo cada cuadro
      float ang = atan(q.x, -q.y) / 6.28318530718 * uCount;
      float cell = fract(ang + 0.5) - 0.5;
      float pool = exp(-cell * cell * 18.0);
      float near = exp(-toWall * 0.55);
      col += uLight * uGloss * pool * near * (0.18 + 0.82 * fresnel) * 0.35;

      // Proyecta el rayo reflejado en el anillo y busca la miniatura correspondiente.
      if (uOverview < 0.99 && r < uRing && V.y > 0.01) {
        vec2 ray = -V.xz;
        float b = dot(q, ray);
        float a = max(dot(ray, ray), 0.00001);
        float t = (sqrt(b * b + a * (uRing * uRing - r * r)) - b) / a;
        float y = (vWorld.y + t * V.y - uPhotoY) / uPhotoSize.y;
        if (abs(y) < 0.72) {
          vec2 hit = q + ray * t;
          float index = atan(hit.x, -hit.y) * uCount / 6.28318530718;
          float sector = floor(index + 0.5);
          float x = (index - sector) * 6.28318530718 * uRing / (uCount * uPhotoSize.x);
          float id = mod(sector, uCount);
          vec2 tile = vec2(mod(id, 20.0), floor(id / 20.0));
          vec2 uv = clamp(vec2(x, -y) + 0.5, 0.0, 1.0);
          vec2 pixel = tile * vec2(6., 8.) + 0.5 + uv * vec2(5., 7.);
          vec4 photo = texture2D(uPhotos, pixel / vec2(120., 152.));
          float edge = 1.0 - smoothstep(0.27, 0.69, max(abs(x), abs(y)));
          col = mix(col, photo.rgb, photo.a * edge * uGloss * (0.18 + 0.38 * fresnel));
        }
      }

      // Brillo general del pulido hacia el horizonte
      col += uLight * uGloss * fresnel * 0.05;

      // Resplandor de la claraboya central reflejado en el suelo
      col += uCenterGlow * uGloss * exp(-r * r / 260.0) * (0.25 + 0.75 * fresnel) * 0.22;

      // Al alejarse hacia la vista cenital, el suelo se funde con el aspecto clásico
      if (uOverview > 0.0) col = mix(col, overviewFloor(r / uFloorRadius), uOverview);
    `
  });
}

/**
 * Techo: lamas concéntricas de madera con juntas negras, ranura LED perimetral
 * y una claraboya circular sobre el centro.
 */
export function createCeilingMaterial(finish) {
  const c = finish.ceiling;
  const arch = GALLERY_CONFIG.architecture;
  const wallRadius = GALLERY_CONFIG.ringRadius + GALLERY_CONFIG.wallOffset;
  const uniforms = {
    uWood: color(c.wood),
    uWoodDark: color(c.woodDark),
    uGap: color(c.gap),
    uGlow: { value: c.glow },
    uCoveColor: color(arch.coveColor),
    uSkyColor: color(arch.skylightColor),
    uWallRadius: { value: wallRadius },
    uCoveWidth: { value: arch.coveWidth },
    uOculus: { value: arch.oculusRadius },
    uSlat: { value: arch.slatPitch }
  };
  return makeMaterial(uniforms, {
    head: /* glsl */ `
      uniform vec3 uWood, uWoodDark, uGap, uCoveColor, uSkyColor;
      uniform float uGlow, uWallRadius, uCoveWidth, uOculus, uSlat;
    `,
    main: /* glsl */ `
      vec2 q = vWorld.xz;
      float r = length(q);
      float coveStart = uWallRadius - uCoveWidth;

      // Lamas concéntricas
      float f = r / uSlat;
      float idx = floor(f);
      float fr = fract(f);
      float pf = fwidth(f);
      float tone = hash12(vec2(idx, 7.0));
      vec3 wood = mix(uWoodDark, uWood, 0.55 + 0.45 * tone);
      float detail = 1.0 - smoothstep(0.15, 0.6, pf);
      float grain = vnoise3(vec3(q * 0.9, fr * 6.0 + idx * 3.1));
      wood *= 1.0 + (grain - 0.5) * 0.25 * detail;
      // Cada lama ocupa el 72 % del paso; el resto es junta negra
      float slat = smoothstep(0.0, pf + 0.001, fr - 0.14) * smoothstep(0.0, pf + 0.001, 0.86 - fr);
      slat = mix(slat, 0.72, 1.0 - detail);
      // Sombreado de cada lama (canto inferior más claro)
      wood *= 0.88 + 0.2 * sin(fr * 3.14159);
      vec3 col = mix(uGap, wood, slat);

      // Luz que sube desde los focos y desde la ranura perimetral
      float toCove = max(coveStart - r, 0.0);
      col *= 0.55 + 0.45 * exp(-toCove * 0.06);
      col += uCoveColor * uGlow * exp(-toCove * 0.45) * 0.55;

      // Banda de yeso alrededor de la claraboya y aro de latón
      float band = smoothstep(uOculus + 2.4, uOculus + 2.3, r);
      vec3 plaster = mix(uWoodDark, uSkyColor, 0.35) * (0.7 + 0.5 * exp(-(r - uOculus) * 0.7));
      col = mix(col, plaster, band);
      float pr = fwidth(r);
      float ring = 1.0 - smoothstep(0.18, 0.18 + pr, abs(r - uOculus - 0.18));
      col = mix(col, vec3(0.62, 0.48, 0.26), ring);

      // Claraboya: luz cenital blanca cálida
      float sky = smoothstep(uOculus + pr, uOculus - pr, r);
      vec3 skyCol = uSkyColor * (1.15 - 0.25 * (r / uOculus) * (r / uOculus));
      col = mix(col, skyCol, sky);

      // Ranura LED perimetral (techo flotante separado de la pared)
      float cove = smoothstep(coveStart - pr, coveStart + pr, r);
      vec3 coveCol = mix(uCoveColor * 1.6, uCoveColor * 0.55, smoothstep(coveStart, uWallRadius, r));
      col = mix(col, coveCol, cove);
    `
  }, {
    side: THREE.FrontSide,
    transparent: true
  });
}
