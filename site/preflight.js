/* laforgeos.com front page, before it is first shown: whether the flight
   (flight.js) runs here. It is loaded in the page's head and holds the
   first paint for a moment, so the page is laid out once, the right way.
   People who ask their system for less motion or for colors of their own, a
   phone held sideways and a browser that can't draw it all get the page
   without the flight. */
(function () {
  'use strict';
  var root = document.documentElement, calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active), (min-width: 560px) and (max-height: 540px)');
  if (!calm || calm.matches || !window.WebGLRenderingContext || !window.ResizeObserver || !window.IntersectionObserver) return;
  root.classList.add('flight');
  // If flight.js never arrives, the page goes back to its rows.
  document.addEventListener('DOMContentLoaded', function () {
    if (document.querySelector('.sky')) return;
    root.classList.remove('flight');
    window.dispatchEvent(new Event('resize'));
  });
})();
