/* 365Fotos.es — service worker: hace instalables la web y el panel y deja una página discreta sin conexión.
   No toca /admin ni /api (contraseña y datos privados siempre van directos al servidor). */
const VERSION = 'v1';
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

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

async function networkFirstPage(request) {
  const cache = await caches.open(PAGES_CACHE);
  try {
    const res = await fetch(request);
    if (res.ok && res.type === 'basic') cache.put(request, res.clone());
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
    // Archivos versionados (?v=), fuentes e iconos no cambian sin cambiar de URL
    if (url.searchParams.has('v') || url.pathname.startsWith('/fonts/') || url.pathname.startsWith('/icons/')) {
      event.respondWith(cacheFirst(request));
    }
    return; // fotos y manifest: siempre del servidor
  }

  // Three.js y GSAP del CDN van con versión fija en la URL
  if (CDN_HOSTS.includes(url.hostname)) event.respondWith(cacheFirst(request));
});
