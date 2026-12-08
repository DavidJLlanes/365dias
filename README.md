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
- El servidor solo publica `index.html`, los iconos (`favicon.ico`, `apple-touch-icon.png`, carpeta `icons/`), `og.jpg`, los manifest de la app (`manifest.webmanifest` y `admin.webmanifest`), `sw.js`, `offline.html`, `browserconfig.xml` y las carpetas `js/`, `css/`, `images/`, `audio/` y `fonts/`. Cualquier otro archivo (`.env`, `.git`, `server.mjs`…) devuelve 404.

## Añadir audio (`/audio`)

Configura `audio/manifest.json` (`"useExternalFiles": true` y ruta del MP3 como `"ambient": "audio/ambient.mp3"`). Las pistas con valor `null` usan automáticamente la síntesis minimalista de Web Audio API.

## Años

Cada año tiene su propia sala. Las fotos de 2027 (el primer año) están en `images/`; las de los años siguientes, en `images/AAAA/` (por ejemplo `images/2028/0001.webp`). En `/admin` aparece un selector de año en cuanto hay más de uno, y el año en curso se abre por defecto. La portada muestra los años con fotos y entra en el más reciente.

## Enlaces, archivo y RSS

- `/2027/123` abre la galería directamente en esa foto. El servidor rellena el título, la descripción y la imagen para que el enlace se vea bien al compartirlo (WhatsApp, redes, iMessage…).
- `/archivo` (y `/archivo/2027`) es una cuadrícula sencilla por meses, útil para buscadores y móviles sin WebGL.
- `/rss.xml` publica las últimas 30 fotos. También hay `/sitemap.xml` y `/robots.txt`.
- Define `SITE_URL` si el dominio no es `https://365fotos.es`.
- nginx debe pasar todas las rutas a Node (no solo `/`), para que funcionen `/2027/123`, `/archivo` y `/rss.xml`.
- En el `location` de nginx conviene `proxy_set_header X-Real-IP $remote_addr;` y `proxy_set_header X-Forwarded-Proto $scheme;`: así el freno de intentos de contraseña del panel cuenta por IP real y se envía HSTS.

## Miniaturas, textos y borrado (`/admin`)

- Al guardar una foto, el panel genera también una miniatura (`thumbs/`, 200 × 286) para la vista cenital y el archivo, y una imagen para compartir (`og/`, 1200 × 630). Las fotos subidas antes se completan solas al abrir el panel.
- Cada foto puede llevar un texto corto (hasta 280 caracteres) que se ve en la vista de detalle.
- El botón «Eliminar foto» del estudio pide una segunda pulsación para confirmar.

## Visitas

El servidor cuenta las visitas de la galería y las fotos más vistas en `data/stats.json`, sin cookies ni datos personales. Se ven al final de `/admin`.

## Copias de seguridad

- En `/admin`, «Descargar copia» baja un `.tar.gz` con `images/` y `data/`.
- En el VPS, `scripts/backup-fotos.sh` hace una copia diaria con fecha y guarda 14 días. Para programarla: `crontab -e` y añadir
  `0 4 * * * /var/www/365fotos.es/scripts/backup-fotos.sh >> /var/log/365fotos-backup.log 2>&1`.
  Con `BACKUP_REMOTE=usuario@servidor:/ruta` además la copia sale del VPS.

## Publicación programada

En el estudio de `/admin`, el bloque «Publicación» decide cuándo sale cada foto: «Al guardar» o «Programada» con fecha y hora. Un día que aún no ha llegado se programa solo para su fecha a la hora elegida la última vez (09:00 por defecto). Hasta su hora, la foto, su miniatura y su texto no aparecen en la galería, el archivo, el RSS ni el sitemap, y su archivo da 404; el servidor la publica solo en cuanto llega la hora. La programación se guarda en `data/schedule.json` y el filtro «Programadas» las lista.

## Redes: Instagram y Threads

`social.mjs` publica cada foto en Instagram y Threads con las API oficiales de Meta en cuanto se hace pública (a su hora programada o al guardarla). Se gestiona en `/admin` → «Redes».

- **Solo desde el 1 de enero de 2027** (hora de Madrid) y solo con fotos que se hacen públicas desde esa fecha. Antes no publica nada de forma automática. La fecha se puede cambiar con `SOCIAL_AUTO_FROM` (ISO 8601).
- **Prueba:** «Probar publicación en redes» publica de verdad la foto elegida, a propósito y en dos clics. No cuenta como la publicación de ese día; bórrala luego en la red.
- **Sin duplicados:** el estado de cada foto y red (pendiente, publicada, error) se guarda en `data/redes.json`. Si Meta falla, reintenta a los 5 min, 15 min, 1 h, 3 h y 8 h; después queda en error con botón «Reintentar». Si el servidor se corta en mitad de una publicación, no reintenta solo.
- **Imágenes:** el panel genera `ig/NNNN.jpg` (1080 × 1350, 4:5, la foto entera sobre blanco) y `redes/NNNN.jpg` (la foto tal cual, para Threads). No son públicas: Meta las descarga por un enlace temporal de 30 minutos (`/api/redes/img/…`).
- **Instagram por Facebook:** Meta ya no da el inicio de sesión de Instagram a las apps nuevas. En el panel se pega un token de usuario de corta duración (Graph API Explorer), el ID de la app y su clave secreta; el servidor lo cambia por el token de página, que no caduca, y encuentra solo el id de Instagram (hace falta una página de Facebook vinculada). Con solo un token empezando por IGAA sigue valiendo el modo antiguo.
- **Tokens:** se pegan en el panel y se guardan en `~/.365fotos/redes-secretos.json` (permisos 600, fuera del repositorio y de la web; otra ruta con `SOCIAL_SECRETS_FILE`). También valen `META_IG_TOKEN` y `META_THREADS_TOKEN`. Se renuevan solos cada semana y el panel avisa si alguno va a caducar.
- **Pie:** plantilla editable con `{dia}`, `{fecha}`, `{texto}` y `{url}`; se puede desactivar.
- Un fallo en redes nunca afecta a la web.

## El Proyecto e información legal

En la portada, «El Proyecto» abre `/proyecto` (retrato y texto del autor); al final, «Aviso legal · Privacidad · Cookies» abre la información legal en un modal. El texto y el retrato se cambian al final de `/admin` (`data/proyecto.json` e `images/proyecto.webp`; sin retrato subido se usa `images/proyecto-retrato.webp`).
