/* 365Fotos.es — service worker: hace instalables la web y el panel y deja una página discreta sin conexión.
   No toca /admin ni /api (contraseña y datos privados siempre van directos al servidor). */
const VERSION = 'v4';
// Tope de archivos guardados: sin él, cada ?v= nuevo se acumulaba para siempre en el móvil
const MAX_STATIC_ENTRIES = 160;
const MAX_PAGE_ENTRIES = 30;
const STATIC_CACHE = `365-static-${VERSION}`;
const PAGES_CACHE = `365-pages-${VERSION}`;
const PRECACHE = ['/offline.html', '/js/no-zoom.js?v=1', '/icons/icon-192.png', '/favicon.ico'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(STATIC_CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([STATIC_CACHE, PAGES_CACHE]);
    for (const key of await caches.keys()) if (!keep.has(key)) await caches.delete(key);
    await self.clients.claim();
  })());
});

function isPrivate(url) {
  return url.pathname === '/admin' || url.pathname.startsWith('/admin/') || url.pathname === '/admin.html'
    || url.pathname.startsWith('/api/');
}

/** Borra las entradas más antiguas (las primeras en entrar) si la caché pasa del tope. */
async function trimCache(cache, max) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

async function cacheFirst(request, event) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  // Solo respuestas completas: un 206 (audio por rangos) no se puede guardar
  if (res.status === 200 && res.type === 'basic') {
    event.waitUntil(cache.put(request, res.clone()).then(() => trimCache(cache, MAX_STATIC_ENTRIES)).catch(() => {}));
  }
  return res;
}

async function networkFirstPage(request) {
  const cache = await caches.open(PAGES_CACHE);
  try {
    const res = await fetch(request);
    if (res.status === 200 && res.type === 'basic') {
      cache.put(request, res.clone()).then(() => trimCache(cache, MAX_PAGE_ENTRIES)).catch(() => {});
    }
    return res;
  } catch {
    return (await cache.match(request)) || caches.match('/offline.html');
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    if (isPrivate(url)) return;
    // Las fotos (también con ?v=) se quedan en la caché HTTP del navegador, que sí sabe
    // liberar espacio; guardarlas aquí llenaba el móvil con cientos de MB
    // (y una foto abierta sola en una pestaña la redirige el servidor a su página).
    if (url.pathname.startsWith('/images/')) return;
    if (request.mode === 'navigate') {
      event.respondWith(networkFirstPage(request));
      return;
    }
    // Archivos versionados (?v=), librerías con versión en la carpeta, fuentes e iconos no cambian sin cambiar de URL
    if (url.searchParams.has('v') || /^\/js\/vendor\/[a-z0-9]+-\d+\.\d+\.\d+\//i.test(url.pathname)
      || url.pathname.startsWith('/fonts/') || url.pathname.startsWith('/icons/')) {
      event.respondWith(cacheFirst(request, event));
    }
    return; // fotos y manifest: siempre del servidor
  }
  // Nada de fuera del dominio: Three.js y GSAP se sirven desde /js/vendor
});

self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let photo;
    try {
      const res = await fetch('/api/ultima', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      photo = (await res.json()).photo;
    } catch {}
    await self.registration.showNotification('365Fotos.es', {
      body: photo ? 'Nueva fotografía · ' + photo.label + ' de ' + photo.year : 'Descubre las novedades de la exposición.',
      icon: '/icons/icon-192.png', tag: '365-nueva-foto',
      data: { path: photo?.url || '/' }
    });
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const path = event.notification.data?.path || '/';
  event.waitUntil(self.clients.openWindow(new URL(path, self.location.origin).href));
});
