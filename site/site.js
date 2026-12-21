/* laforgeos.com, every page: links to a place on the page, and the phone
   menu.

   A link to a place on the page it is on fades the page out, jumps there
   and fades it back in, in place of a long scroll past everything between.
   Arriving from another page at a place part way down fades in too. With
   reduced motion the page just jumps.

   The phone menu. On a wide screen the header's
   links sit in a row and need no script. On a phone the three-line button
   opens them as a sheet, with Open La Forge and Download at its foot; a
   link, Escape or a wider window closes it. */
(function () {
  'use strict';
  var root = document.documentElement;
  root.classList.add('js');
  var top = document.querySelector('.top');
  var toggle = top && top.querySelector('.menu-toggle');
  if (!toggle) return;

  var setOpen = function (open) {
    top.classList.toggle('nav-open', open);
    root.classList.toggle('nav-lock', open);
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  };
  toggle.addEventListener('click', function () { setOpen(!top.classList.contains('nav-open')); });
  // Following a link closes the sheet, so the page shows where it went.
  top.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('.menu a')) setOpen(false);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || !top.classList.contains('nav-open')) return;
    setOpen(false);
    toggle.focus();
  });
  // The sheet has no place on a wide screen.
  var wide = window.matchMedia('(min-width: 901px)');
  var onWide = function () { if (wide.matches) setOpen(false); };
  if (wide.addEventListener) wide.addEventListener('change', onWide);
})();

(function () {
  'use strict';
  var page = document.getElementById('main'), foot = document.querySelector('.foot');
  if (!page || !page.animate) return;
  var parts = foot ? [page, foot] : [page], busy = false;
  var still = window.matchMedia('(prefers-reduced-motion: reduce)');
  var path = function (p) { return p.replace(/\/index\.html$/, '/').replace(/\.html$/, ''); };
  var fade = function (to, ms, easing) {
    return Promise.all(parts.map(function (part) {
      return part.animate({ opacity: [getComputedStyle(part).opacity, to] }, { duration: ms, easing: easing, fill: 'forwards' }).finished;
    }));
  };
  var clear = function () { parts.forEach(function (part) { part.getAnimations().forEach(function (a) { a.cancel(); }); }); };
  var arrive = function (target, hash) {
    target.scrollIntoView({ behavior: 'instant', block: 'start' });
    if (location.hash !== hash) history.pushState(null, '', hash);
    // Keyboard and screen reader users land where the page did.
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
  };
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var link = e.target.closest && e.target.closest('a[href]');
    if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
    var url = new URL(link.href, location.href);
    if (url.origin !== location.origin || path(url.pathname) !== path(location.pathname) || url.hash.length < 2) return;
    var target = document.getElementById(decodeURIComponent(url.hash.slice(1)));
    if (!target || target === page) return;
    e.preventDefault();
    if (busy) return;
    if (still.matches) { arrive(target, url.hash); return; }
    busy = true;
    fade(0, 360, 'cubic-bezier(.4,0,.6,1)').then(function () {
      arrive(target, url.hash);
      return fade(1, 760, 'cubic-bezier(.2,0,.2,1)');
    }).catch(function () {}).then(function () { clear(); busy = false; });
  });
  // Back and forward between places on the page jump, as the fade did.
  window.addEventListener('popstate', function () {
    var target = location.hash.length > 1 && document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (target) target.scrollIntoView({ behavior: 'instant', block: 'start' }); else if (!location.hash) window.scrollTo(0, 0);
  });
  // Arriving from another page part way down: fade in there.
  if (location.hash.length > 1 && !still.matches && document.getElementById(decodeURIComponent(location.hash.slice(1)))) {
    parts.forEach(function (part) { part.animate({ opacity: [0, 1] }, { duration: 760, easing: 'cubic-bezier(.2,0,.2,1)' }); });
  }
})();
