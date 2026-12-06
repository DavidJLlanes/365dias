# Carpeta de audio (`/audio`)

Por defecto, la galería reproduce un paisaje sonoro ambiental minimalista y tonos de interacción suaves generados en tiempo real mediante **Web Audio API** (sin archivos externos).

Si deseas utilizar tus propios archivos de audio:
1. Coloca tus MP3 en esta carpeta con estos nombres:
   - `ambient.mp3` (música ambiental principal en bucle)
   - `air.mp3` (ambiente sutil de sala en bucle)
   - `click.mp3` (sonido al pulsar *ENTRAR* o seleccionar un cuadro)
   - `hover.mp3` (sonido sutil al pasar sobre el minimapa o flechas)
   - `attention.mp3` (sonido sutil al abrir la vista cenital)
2. Cambia `"useExternalFiles": true` en `audio/manifest.json`.
