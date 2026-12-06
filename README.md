# 365Fotos.es — Galería Virtual 3D

Galería circular 3D interactiva en español para **365Fotos.es** con Three.js, GSAP y panel de administración `/admin` para subir y recortar fotografías diarias sin paso de build.

## Cómo iniciar en local

1. Con Node.js (recomendado, habilita también `/admin`):
   ```bash
   node server.mjs
   ```
   O haz doble clic en `ABRIR_GALERIA.bat` en Windows (si no tienes Node.js, abre la galería con Python en modo solo lectura y `/admin` no estará disponible).
2. Abre en el navegador:
   - **Galería 3D:** `http://127.0.0.1:8080`
   - **Panel de fotos (`/admin`):** `http://127.0.0.1:8080/admin`

## Panel de administración (`/admin`)

- Sube fotografías diariamente empezando por el **1 de enero** (`Día 1`) o selecciona cualquier día (`1..365`) para subir, cambiar, recortar de nuevo o eliminar su foto.
- Recorte interactivo exacto al interior del marco (`2.0 : 2.86` → `1000 × 1430 px`) llegando borde a borde hasta el marco negro, sin título ni texto sobre la imagen.
- Exportación y almacenamiento automático en formato **WebP al 80% de calidad** (`images/0001.webp` … `images/0365.webp`) actualizando `images/manifest.json`.
- **Seguridad en producción:** define la variable de entorno `ADMIN_PASSWORD` al ejecutar `server.mjs` para proteger `/admin` y `/api/admin/*` con autenticación HTTP Basic (sirve el sitio siempre por HTTPS). Sin contraseña, `/admin` solo funciona en local: si `NODE_ENV=production` o `HOST` no es `127.0.0.1`/`localhost`, el panel responde 403.
- El servidor solo publica `index.html`, los favicons y las carpetas `js/`, `css/`, `images/` y `audio/`. Cualquier otro archivo (`.env`, `.git`, `server.mjs`…) devuelve 404.

## Añadir audio (`/audio`)

Configura `audio/manifest.json` (`"useExternalFiles": true` y ruta del MP3 como `"ambient": "audio/ambient.mp3"`). Las pistas con valor `null` usan automáticamente la síntesis minimalista de Web Audio API.
