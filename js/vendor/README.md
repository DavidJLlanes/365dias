# Librerías de terceros servidas desde el propio dominio

Copiadas tal cual de los paquetes de npm (sin modificar), con la versión en el nombre de la carpeta.
Así no se carga código de ningún CDN y la Content-Security-Policy puede limitarse a `'self'`.

| Carpeta | Paquete | Archivos |
| --- | --- | --- |
| `three-0.171.0/` | `three@0.171.0` (MIT, ver LICENSE) | `build/three.module.min.js`, `build/three.core.min.js`, `addons/postprocessing/{EffectComposer,RenderPass,UnrealBloomPass,ShaderPass,MaskPass,Pass}.js`, `addons/shaders/{CopyShader,LuminosityHighPassShader}.js` |
| `gsap-3.12.5/` | `gsap@3.12.5` (licencia estándar de GreenSock, gratuita) | `index.js`, `gsap-core.js`, `CSSPlugin.js` (módulos ES) |
| `heic2any/`, `webp/` | lectura de HEIC y codificador WebP en WASM del panel | |

Para actualizar: `npm pack three@X gsap@Y`, copiar los mismos archivos a una carpeta nueva
con la versión nueva (`three-X/`), cambiar el importmap de `index.html` y subir los `?v=`.
Las carpetas con versión se sirven con caché inmutable de un año.
