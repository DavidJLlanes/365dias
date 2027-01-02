/* Sin zoom de página con los dedos (pellizco y doble toque). La sala y la foto ampliada usan
   su propio gesto con eventos de puntero, que esto no toca. Safari en iPhone ignora
   user-scalable=no, así que además se frena el gesto aquí. */
(function () {
  document.documentElement.style.touchAction = 'pan-x pan-y';
  var stop = function (e) { if (e.cancelable) e.preventDefault(); };
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (type) {
    document.addEventListener(type, stop, { passive: false });
  });
  document.addEventListener('touchmove', function (e) {
    if (e.touches.length > 1) stop(e);
  }, { passive: false, capture: true });
})();
