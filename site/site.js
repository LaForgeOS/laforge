/* laforgeos.com, every page: the header's menus and the parallax.
   The menus open on hover and on keyboard focus in style.css alone; this
   file adds clicks and taps, Escape, and the phone menu. Anything marked
   data-parallax drifts as the page scrolls, by its factor (a negative one
   lags behind the page, a positive one runs ahead); people
   who ask their system for less motion see it still. */
(function () {
  'use strict';
  var root = document.documentElement;
  root.classList.add('js');
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ── Menus ────────────────────────────────────────────────────────────
  var top = document.querySelector('.top');
  if (top) {
    var items = top.querySelectorAll('.menu-item');
    var toggle = top.querySelector('.menu-toggle');

    var setItem = function (item, open) {
      item.classList.toggle('open', open);
      item.querySelector('.menu-btn').setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    var closeAll = function () { for (var i = 0; i < items.length; i++) setItem(items[i], false); };
    var setPhone = function (open) {
      top.classList.toggle('nav-open', open);
      root.classList.toggle('nav-lock', open);
      if (toggle) {
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        toggle.textContent = open ? 'Close' : 'Menu';
      }
    };

    for (var i = 0; i < items.length; i++) {
      (function (item) {
        item.querySelector('.menu-btn').addEventListener('click', function () {
          var open = !item.classList.contains('open');
          closeAll();
          setItem(item, open);
        });
        // Leaving a menu with the mouse closes one opened by a click.
        item.addEventListener('mouseleave', function () { setItem(item, false); });
      })(items[i]);
    }
    if (toggle) toggle.addEventListener('click', function () { setPhone(!top.classList.contains('nav-open')); });

    // Following a link closes everything, so the page shows where it went.
    top.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('.menu a');
      if (!a) return;
      closeAll();
      setPhone(false);
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    });
    document.addEventListener('click', function (e) { if (!top.contains(e.target)) closeAll(); });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      var open = top.querySelector('.menu-item.open');
      closeAll();
      if (top.classList.contains('nav-open')) { setPhone(false); if (toggle) toggle.focus(); }
      else if (open) open.querySelector('.menu-btn').focus();
    });
    // The phone menu has no place on a wide screen.
    var wide = window.matchMedia('(min-width: 901px)');
    var onWide = function () { if (wide.matches) setPhone(false); };
    if (wide.addEventListener) wide.addEventListener('change', onWide);
  }

  // ── Parallax ─────────────────────────────────────────────────────────
  var drifting = document.querySelectorAll('[data-parallax]');
  if (still || !drifting.length) return;
  var queued = false;
  var update = function () {
    queued = false;
    var mid = window.innerHeight / 2;
    for (var i = 0; i < drifting.length; i++) {
      var el = drifting[i];
      var box = el.parentElement.getBoundingClientRect();
      if (box.bottom < -200 || box.top > window.innerHeight + 200) continue;
      var f = parseFloat(el.getAttribute('data-parallax')) || 0;
      el.style.setProperty('--drift', ((box.top + box.height / 2 - mid) * f).toFixed(1) + 'px');
    }
  };
  var queue = function () { if (!queued) { queued = true; requestAnimationFrame(update); } };
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  update();
})();
