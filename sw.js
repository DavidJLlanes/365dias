/* 365Fotos.es — service worker: hace instalables la web y el panel y deja una página discreta sin conexión.
   No toca /admin ni /api (contraseña y datos privados siempre van directos al servidor). */
const VERSION = 'v2';
// Tope de archivos guardados: sin él, cada ?v= nuevo se acumulaba para siempre en el móvil
const MAX_STATIC_ENTRIES = 160;
const MAX_PAGE_ENTRIES = 30;
const STATIC_CACHE = `365-static-${VERSION}`;
const PAGES_CACHE = `365-pages-${VERSION}`;
const PRECACHE = ['/offline.html', '/icons/icon-192.png', '/favicon.ico'];
const CDN_HOSTS = ['cdn.jsdelivr.net'];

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
  if (res.status === 200 && (res.type === 'basic' || res.type === 'cors')) {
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
    if (request.mode === 'navigate') {
      event.respondWith(networkFirstPage(request));
      return;
    }
    // Las fotos (también con ?v=) se quedan en la caché HTTP del navegador, que sí sabe
    // liberar espacio; guardarlas aquí llenaba el móvil con cientos de MB
    if (url.pathname.startsWith('/images/')) return;
    // Archivos versionados (?v=), fuentes e iconos no cambian sin cambiar de URL
    if (url.searchParams.has('v') || url.pathname.startsWith('/fonts/') || url.pathname.startsWith('/icons/')) {
      event.respondWith(cacheFirst(request, event));
    }
    return; // fotos y manifest: siempre del servidor
  }

  // Three.js y GSAP del CDN van con versión fija en la URL
  if (CDN_HOSTS.includes(url.hostname)) event.respondWith(cacheFirst(request, event));
});
