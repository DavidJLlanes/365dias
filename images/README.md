# Carpeta de obras (`/images`)

Coloca aquí tus imágenes diarias numeradas del `0001` al `0365` (por ejemplo: `0001.webp`, `0002.webp`, ..., `0365.webp`, o `.jpg` / `.png`).

## Cómo activar tus imágenes

1. Copia tus archivos en esta carpeta (`images/0001.jpg`, `images/0002.jpg`, etc.).
2. Opción automática: ejecuta desde la raíz del proyecto:
   ```bash
   node scripts/actualizar-manifest.mjs
   ```
   Esto detectará automáticamente qué días tienen imagen y en qué formato (`.webp`, `.jpg`, `.jpeg`, `.png`).
3. Opción manual: edita `images/manifest.json`:
   - `"mode": "all"` y `"extension": "jpg"` si ya tienes las 365 imágenes completas.
   - `"mode": "custom"` y `"availableDays": [1, 2, 3]` si solo has subido algunas.
   - Los días sin archivo seguirán mostrando automáticamente una tarjeta numerada de marcador de posición.

## Sombra opcional
Si deseas usar una imagen personalizada para la sombra bajo cada cuadro, añade `images/shadow.png` y activa `"customShadow": true` en `images/manifest.json`.
