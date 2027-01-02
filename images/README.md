# Carpeta `/images`

Aquí quedan las miniaturas (`thumbs/`), las imágenes para compartir enlaces (`og/`) y los textos. `manifest.json` está vacío a propósito: la lista real vive en `data/`, fuera de git, y no hay que borrarlo. Las fotos se guardan en la carpeta privada `data/fotos/AAAA/MM-mes/` y se suben desde `/admin`.

Si copias a mano una foto en `images/0001.webp` (también `.jpg` o `.png`), el servidor la pasa a su carpeta al arrancar, siempre que ese día no tenga ya otra.

## Sombra opcional

Para usar una imagen propia en la sombra de cada cuadro, añade `images/shadow.png`.
