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
- Exportación y almacenamiento automático en formato **WebP al 80% de calidad** y actualización de la lista de fotos. La lista se guarda en `data/manifest-AAAA.json` y se sirve en `/images/manifest.json`; el `images/manifest.json` del repositorio está vacío a propósito y no se usa.
- **Seguridad en producción:** define la variable de entorno `ADMIN_PASSWORD` al ejecutar `server.mjs` para proteger `/admin` y `/api/admin/*` (sirve el sitio siempre por HTTPS). El panel muestra un formulario de acceso y, tras entrar, deja una cookie de sesión firmada que dura un año: la app instalada en la pantalla de inicio del iPhone solo pide la contraseña la primera vez. Cambiar `ADMIN_PASSWORD` cierra todas las sesiones; `POST /admin/logout` cierra la del dispositivo. HTTP Basic se sigue aceptando para `curl` y scripts. Sin contraseña, `/admin` solo funciona en local: si `NODE_ENV=production` o `HOST` no es `127.0.0.1`/`localhost`, el panel responde 403.
- El servidor solo publica `index.html`, los iconos (`favicon.ico`, `apple-touch-icon.png`, carpeta `icons/`), `og.jpg`, los manifest de la app (`manifest.webmanifest` y `admin.webmanifest`), `sw.js`, `offline.html`, `browserconfig.xml` y las carpetas `js/`, `css/`, `images/`, `audio/` y `fonts/`. Cualquier otro archivo (`.env`, `.git`, `server.mjs`…) devuelve 404.

## Añadir audio (`/audio`)

Configura `audio/manifest.json` (`"useExternalFiles": true` y ruta del MP3 como `"ambient": "audio/ambient.mp3"`). Las pistas con valor `null` usan automáticamente la síntesis minimalista de Web Audio API.

## Años

Cada año tiene su propia sala. Las fotos se guardan por año y mes en `data/fotos/`. Las miniaturas de 2027 (el primer año) están en `images/` y las de los siguientes, en `images/AAAA/`. En `/admin` aparece un selector de año en cuanto hay más de uno, y el año en curso se abre por defecto. La portada muestra los años con fotos y entra en el más reciente.

## Enlaces, archivo y RSS

- `/2027/123` abre la galería directamente en esa foto. El servidor rellena el título, la descripción y la imagen para que el enlace se vea bien al compartirlo (WhatsApp, redes, iMessage…).
- `/archivo` (y `/archivo/2027`) es una cuadrícula sencilla por meses, útil para buscadores y móviles sin WebGL.
- `/rss.xml` publica las últimas 30 fotos. También hay `/sitemap.xml` y `/robots.txt`.
- Define `SITE_URL` si el dominio no es `https://365fotos.es`.
- nginx debe pasar todas las rutas a Node (no solo `/`), para que funcionen `/2027/123`, `/archivo` y `/rss.xml`.
- En el `location` de nginx conviene `proxy_set_header X-Real-IP $remote_addr;` y `proxy_set_header X-Forwarded-Proto $scheme;`: así el freno de intentos de contraseña del panel cuenta por IP real y se envía HSTS.

- `bash scripts/usuario-propio.sh` pasa la web de root a un usuario sin privilegios con un Node 24 propio en `/opt/365fotos-node`. Sin opciones solo comprueba; con `--aplicar` hace el cambio (y, repetido, pone al día ese Node); con `--volver` lo deshace. El código sigue siendo de root: la web solo escribe en `data/`, `images/` y la carpeta de copias.

## Las 4 versiones de cada foto

El servidor las guarda por año y mes en la carpeta privada `data/fotos/`, con la fecha del día de la galería en el nombre:

```
data/fotos/2027/01-enero/
  03-01-2027-original.jpg   original sin recortar; solo se descarga desde el panel
  03-01-2027-venta.jpg      recorte de la galería a resolución original, con marco y sin EXIF; solo desde el panel
  03-01-2027-descarga.jpg   foto de 600 × 858 px con marco y sin EXIF; la que baja el visitante con el botón
  03-01-2027-galeria.webp   foto de la galería 3D; solo se entrega como imagen dentro de la web
```

- Al guardar una foto se envían el original y la de la galería. Después el panel prepara las dos con marco y las sube. Si se cierra antes, las completa al volver a abrirse.
- Al cambiar la foto o el recorte, las copias con marco se rehacen. «Eliminar foto» borra las cuatro.
- Al arrancar, el servidor pasa a esta carpeta las fotos guardadas con la organización anterior (`images/0003.webp` y `data/originales/03-enero-2027.jpg`) sin sobrescribir nada.
- La galería pide su foto en `/images/0003.webp`, una dirección sin archivo detrás: abierta en una pestaña lleva a la página de la foto y desde fuera de la web da 404.

## Redes: Instagram y Threads (por Buffer)

`redes.mjs` publica cada foto en Instagram y Threads a través de [Buffer](https://buffer.com), sin crear ninguna app de Meta: las cuentas se conectan en Buffer con un inicio de sesión normal (Instagram profesional, sin página de Facebook) y aquí solo se guarda una clave personal de la API de Buffer. Buffer publica por dentro con las API oficiales de Meta. Se gestiona en `/admin` → «Redes».

- **Imagen:** la del cuadro en 3:4 que el panel ya guarda como versión «descarga», que Instagram publica entera. Buffer la descarga por un enlace temporal de 30 minutos (`/api/redes/img/…`) que solo existe mientras se envía.
- **Automática, desactivada por defecto.** Al activarla solo se publican las fotos que se hagan públicas a partir de ese momento y que sean de hoy o de ayer. Nunca fotos antiguas ni programadas.
- **Una foto:** «Probar publicación en redes» envía de verdad una foto ya pública, en dos clics, sin anotarla como publicada; la automática no repite un día probado, y «Publicar» pide una confirmación más si ya salió como prueba (bórrala antes en la red). «Publicar» la envía y la anota. Si Buffer no confirma una publicación pasadas tres horas, queda «sin confirmar» (nunca «publicada») y hay que mirarla en Buffer antes de reintentar.
- **Sin duplicados:** el estado por foto y red (pendiente, enviada a Buffer, publicada, error) está en `data/redes.json`. Si falla la preparación (imagen, límite de Buffer) reintenta a los 5 min, 15 min, 1 h y 3 h. Un corte al crear la publicación no se reintenta solo, porque Buffer no lo impide duplicar: queda en error con «Reintentar».
- **Clave:** se pega en el panel y se guarda en `data/.secretos/buffer.json` (permisos 600; fuera del repositorio, de la web y de las copias de seguridad; otra ruta con `BUFFER_SECRETS_FILE`, o la variable `BUFFER_API_KEY`). No vuelve al navegador ni va al log.
- **Pie:** por defecto solo la fecha («2 de enero de 2027»). Plantilla editable con `{dia}`, `{fecha}`, `{texto}` y `{url}`; se puede desactivar.
- Un fallo de Buffer nunca afecta a la web. Prueba: `node tests/redes.mjs`.

## Originales y visor

El nombre del archivo corresponde al día asignado al marco. Un JPEG conserva su imagen y sus metadatos, salvo la fecha.

Al guardar, la fecha EXIF pasa a ser la del día de la galería: la foto del 3 de enero lleva el 3 de enero aunque se hiciera o se subiera el día 1. Se mantiene la hora de la toma y no se toca ningún otro dato EXIF. Si la foto no traía fecha, se añade con las 12:00. Las copias públicas llevan solo la fecha, sin GPS ni datos de la cámara. `node scripts/fechas-exif.mjs` aplica lo mismo a las fotos ya guardadas; con `--ver` solo muestra lo que cambiaría.

El resto de formatos se convierte a JPEG a resolución completa sobre fondo negro. El archivo admite hasta 128 MiB por original.

La sala usa el recorte vertical. El visor carga bajo demanda una copia del mismo recorte de hasta 2000 px de lado mayor, sin ampliar la fuente ni copiar los metadatos del archivo. Esta versión se guarda en `data/vistas/`. La rueda, el doble clic, los botones y el gesto de pinza controlan el zoom. La foto entera solo se guarda en el servidor y se descarga desde el panel. El recorte de cada foto queda en `data/recortes.json`. En las fotos anteriores, el panel lo deduce al abrirse.

En el panel se puede descargar el original y volver a recortarlo. Subir otra foto al mismo día sustituye el JPG de esa fecha. Las copias que incluyen `data/` guardan también los originales y las vistas.

Para desplegar, actualiza el servidor y el panel juntos y reinicia Node. Conserva los directorios `data/` e `images/` y permite a Node escribir en ambos. El proxy debe pasar las solicitudes a Node y mantener privado `data/`. Las fotos se envían en bloques de 896 KiB.

## Miniaturas, textos y borrado (`/admin`)

- Al guardar una foto, el panel genera también una miniatura (`thumbs/`, 200 × 286) para la vista cenital y el archivo, y una imagen para compartir (`og/`, 1200 × 630). Las fotos subidas antes se completan solas al abrir el panel.
- Cada foto puede llevar un texto corto (hasta 280 caracteres) que se ve en la vista de detalle.
- El botón «Eliminar foto» del estudio pide una segunda pulsación para confirmar. Borra para siempre el original, todas sus versiones, el texto, la programación, las visitas y las copias automáticas de ese día. No borra las copias ya descargadas a un ordenador.

## Visitas

El servidor cuenta las visitas de la galería y las fotos más vistas en `data/stats.json`, sin cookies ni datos personales. Se ven al final de `/admin`.

## Copias de seguridad

- En `/admin`, «Descargar copia» baja un `.tar.gz` con `images/` y `data/`. Ninguna copia incluye las versiones de venta: pesan mucho y el panel las rehace a partir del original.
- Copia automática: al subir o cambiar una foto, el servidor copia a los pocos segundos lo nuevo o cambiado en `/var/backups/365fotos` (otra ruta con `BACKUP_DIR`). También al arrancar. No hace falta cron. En local, sin `ADMIN_PASSWORD`, solo funciona si se define `BACKUP_DIR`.
  - `actual/`: réplica de `images/` y `data/`, sin las versiones de venta.
  - `anteriores/FECHA_HORA/`: originales y fotos de la galería sustituidos por otros. No se borran solos, salvo al eliminar la foto de ese día en el panel.
  - Si falla, la foto queda guardada igualmente y `/admin` muestra el error. Se detiene antes de dejar el disco con menos de 1 GB libre.
  - Para recuperar un archivo, cópialo a la misma ruta dentro de la web, por ejemplo `cp -p /var/backups/365fotos/actual/data/fotos/2027/01-enero/03-01-2027-original.jpg data/fotos/2027/01-enero/`.
  - Está en el mismo servidor: descarga de vez en cuando una copia desde `/admin`.

## Publicación programada

En el estudio de `/admin`, el bloque «Publicación» decide cuándo sale cada foto: «Al guardar» o «Programada» con fecha y hora. Un día que aún no ha llegado se programa solo para su fecha a la hora elegida la última vez (09:00 por defecto). Hasta su hora, la foto, su miniatura y su texto no aparecen en la galería, el archivo, el RSS ni el sitemap, y su archivo da 404; el servidor la publica solo en cuanto llega la hora. La programación se guarda en `data/schedule.json` y el filtro «Programadas» las lista.

## El Proyecto e información legal

En la portada, «El Proyecto» abre `/proyecto` (retrato y texto del autor); al final, «Aviso legal · Privacidad · Cookies» abre la información legal en un modal. El texto y el retrato se cambian al final de `/admin` (`data/proyecto.json` e `images/proyecto.webp`; sin retrato subido se usa `images/proyecto-retrato.webp`).

## Compatibilidad gráfica

La sala comprueba WebGL 2 antes de cargar Three.js. Si falla el arranque, la compilación de los shaders o el renderizado, o se pierde el contexto gráfico, la web usa una sala 2D con las mismas fotos, calendario, visor y paseo. Las flechas laterales saltan entre fotos publicadas y el contador permite consultar fechas vacías.

- Para comprobar la sala sin WebGL, abre `/?modo=2d`. También se admite `/2027/45?modo=2d` para entrar directamente a un día.
- El modo de bajo consumo se activa en dispositivos táctiles con puntero grueso, con memoria reducida o con ahorro de datos. Se puede probar en escritorio con `/?modo=eco`.
- La sala 3D ajusta su resolución según los fotogramas por segundo y prioriza las fotos próximas al cuadro seleccionado. La portada mantiene el cielo estrellado mientras la sala está en reposo.

## Mi visita, tarjetas y cierre del año

- «Mi visita» guarda los favoritos, las publicaciones conocidas y la última foto abierta por año en el navegador. Si se borran los datos del sitio se pierde ese historial. También ofrece «Sorpréndeme» y la consulta por cumpleaños.
- Los avisos son opcionales. Requieren HTTPS, un navegador compatible, el service worker y salida HTTPS del servidor a los servicios de notificaciones. En iPhone, añade la web a la pantalla de inicio y ábrela desde el icono para activar los avisos.
- El servidor genera las claves VAPID y guarda las suscripciones en `data/avisos.json`. Mantén este fichero privado y consérvalo en los despliegues. La copia descargable del panel lo excluye. Haz una copia protegida por separado.
- Para el widget de iPhone, descarga `/js/365Fotos.js` desde «Mi visita», importa el script en Scriptable y selecciónalo al editar el widget de Scriptable. Consulta `/api/ultima` y conserva una copia local de la última foto.
- «Compartir», en el visor o en el panel, enmarca la foto (caja negra, canto marfil, firma y fecha) y la guarda en JPG: el cuadro a 960 × 1280 px (3:4, la proporción de las publicaciones de Instagram; foto de 600 × 858, con el recorte de la exposición), o colgado en la pared a 1080 × 1920, 1080 × 1440 (también 3:4) o 1080 × 1080.
- Es la única descarga que ofrece la web. Sin menú de guardar sobre las fotos, una foto suelta abierta en una pestaña lleva a su página y la vista grande solo se sirve dentro de la web. Esto frena el guardado fácil, no las capturas de pantalla ni a quien extraiga la imagen con herramientas técnicas.
- Escribe la reflexión en el panel del año correspondiente. El cierre y el texto se hacen públicos al completar los 365 días del año o 366 en año bisiesto. Las fotos pendientes de publicación no cuentan.

Despliega el servidor, el service worker y los archivos de la interfaz juntos. Conserva `data/` e `images/` y reinicia el proceso de Node. Ejecuta `node tests/visitas.mjs` para comprobar el historial, las fechas, las proporciones de las tarjetas y el cierre anual.
