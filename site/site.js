/* laforgeos.com, every page: the phone menu. On a wide screen the header's
   links sit in a row and need no script. On a phone the Menu button opens
   them as a sheet; a link, Escape or a wider window closes it. */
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
    toggle.textContent = open ? 'Close' : 'Menu';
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
