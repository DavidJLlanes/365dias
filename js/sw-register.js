/* Registra el service worker (archivo aparte: la CSP no deja ejecutar scripts en línea). */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () {}); });
}
