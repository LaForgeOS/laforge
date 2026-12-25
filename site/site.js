/* laforgeos.com, every page: links to a place on the page, and the phone
   menu.

   A link to a place on the page it is on fades the page out, jumps there
   and fades it back in, in place of a long scroll past everything between.
   Arriving from another page at a place part way down fades in too. With
   reduced motion the page just jumps.

   The menu's panels. Each of the three names opens a panel of links under
   the bar; another name, a link, Escape or a click elsewhere closes it,
   and so does the Tab key once it moves on past the panel, or a window
   that turns narrow.

   The phone menu. On a wide screen the header's
   links sit in a row and need no script. On a phone the three-line button
   opens them as a sheet, with Open La Forge and Download at its foot; a
   link, Escape or a wider window closes it. The page it covers is out of
   reach until then, so the Tab key can't land on something unseen. */
(function () {
  'use strict';
  var root = document.documentElement;
  root.classList.add('js');
  var top = document.querySelector('.top');
  var toggle = top && top.querySelector('.menu-toggle');
  if (!toggle) return;

  var shut = null;
  var behind = [document.querySelector('.skip'), document.getElementById('main'), document.querySelector('.foot')];
  var setOpen = function (open) {
    if (!open && shut) shut();
    top.classList.toggle('nav-open', open);
    root.classList.toggle('nav-lock', open);
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    behind.forEach(function (part) { if (part) part.inert = open; });
  };
  toggle.addEventListener('click', function (e) {
    var open = !top.classList.contains('nav-open');
    setOpen(open);
    // Opened with a key (no click to count), the next Tab is in the menu:
    // the button comes after it, and Tab from there would leave the page.
    if (open && !e.detail) top.querySelector('.menu-trigger').focus();
  });
  // Following a link closes the sheet, so the page shows where it went.
  top.addEventListener('click', function (e) {
    var link = e.target.closest && e.target.closest('.menu a');
    if (link && !link.classList.contains('menu-trigger')) { setOpen(false); shut(); }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || !top.classList.contains('nav-open')) return;
    setOpen(false);
    toggle.focus();
  });
  // The three names in the menu each open a panel of links. Without this
  // script each name is a plain link to its page.
  var items = Array.prototype.slice.call(top.querySelectorAll('.menu-item')), sheet = top.querySelector('.menu');
  shut = function (keep) {
    items.forEach(function (item) {
      if (item === keep) return;
      item.classList.remove('open');
      item.querySelector('.menu-trigger').setAttribute('aria-expanded', 'false');
      // The panel takes a moment to fade. Its links are out of the Tab key's
      // reach at once, but it still takes the second press of a double
      // click, which would go to the page behind.
      item.querySelector('.panel-in').inert = true;
    });
    top.classList.toggle('panel-open', !!keep);
  };
  items.forEach(function (item) {
    var trigger = item.querySelector('.menu-trigger'), panel = item.querySelector('.panel');
    trigger.setAttribute('role', 'button');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.addEventListener('click', function (e) {
      e.preventDefault();
      var open = !item.classList.contains('open'), was = trigger.getBoundingClientRect().top;
      shut(open ? item : null);
      item.classList.toggle('open', open);
      trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
      item.querySelector('.panel-in').inert = !open;
      // On a phone a list may just have closed above the name you pressed:
      // the sheet scrolls along, so the name stays in sight.
      sheet.scrollTop += trigger.getBoundingClientRect().top - was;
      if (!open) return;
      // In a low window the panel scrolls: it opens at its top every time,
      // and Firefox's Tab key goes to its links, not to the panel first.
      panel.scrollTop = 0;
      if (panel.scrollHeight > panel.clientHeight) panel.tabIndex = -1;
    });
    // A button answers to the space bar; a link by itself would not.
    trigger.addEventListener('keydown', function (e) { if (e.key === ' ') { e.preventDefault(); trigger.click(); } });
  });
  document.addEventListener('click', function (e) { if (!top.contains(e.target)) shut(); });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var open = top.querySelector('.menu-item.open .menu-trigger');
    if (!open) return;
    e.stopImmediatePropagation();
    shut();
    open.focus();
  }, true);
  // The sheet has no place on a wide screen, and a panel none on a narrow
  // one: its list would lie over the page, unseen, and take its presses.
  var wide = window.matchMedia('(min-width: 901px)');
  if (wide.addEventListener) wide.addEventListener('change', function () { setOpen(false); });
  // Left open there, a panel would lie over what the Tab key comes to next.
  document.addEventListener('focusin', function (e) {
    var open = top.querySelector('.menu-item.open');
    if (wide.matches && open && !open.contains(e.target) && e.target.matches(':focus-visible')) shut();
  });
})();

(function () {
  'use strict';
  var page = document.getElementById('main'), foot = document.querySelector('.foot');
  if (!page || !page.animate) return;
  var parts = foot ? [page, foot] : [page], busy = false;
  var still = window.matchMedia('(prefers-reduced-motion: reduce)');
  var path = function (p) { return p.replace(/\/index\.html$/, '/').replace(/\.html$/, ''); };
  // The front page's picture in light (flight.js) goes and comes with the words.
  var sky = function () { return parts.concat(Array.prototype.slice.call(document.querySelectorAll('.sky'))); };
  var fades = [];
  var fade = function (to, ms, easing) {
    return Promise.all(sky().map(function (part) {
      var one = part.animate({ opacity: [getComputedStyle(part).opacity, to] }, { duration: ms, easing: easing, fill: 'forwards' });
      fades.push(one);
      return one.finished;
    }));
  };
  // Only these fades: on an iPhone an animation of its own carries the picture down the page.
  var clear = function () { fades.splice(0).forEach(function (one) { one.cancel(); }); };
  // The address first: so the browser keeps the place you leave, and Back returns you to it.
  var arrive = function (target, hash) {
    if (location.hash !== hash) history.pushState(null, '', hash);
    target.scrollIntoView({ behavior: 'instant', block: 'start' });
    // Keyboard and screen reader users land where the page did, unless they
    // have opened a menu since: it would close.
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    if (!document.querySelector('.menu-item.open')) target.focus({ preventScroll: true });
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
  // Arriving from another page part way down: go there first, then fade in.
  // On the way back or after a reload the browser knows the place better.
  var goal = location.hash.length > 1 && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (goal && !still.matches) {
    var came = performance.getEntriesByType('navigation')[0];
    if (came && came.type === 'navigate') goal.scrollIntoView({ behavior: 'instant', block: 'start' });
    parts.forEach(function (part) { part.animate({ opacity: [0, 1] }, { duration: 760, easing: 'cubic-bezier(.2,0,.2,1)' }); });
  }
})();

// While one page turns into the next (style.css, "From page to page") the
// browser keeps every press to itself. So a press ends that, and then counts.
document.addEventListener('click', function (e) {
  if (e.target !== document.documentElement || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !document.getAnimations) return;
  var turning = document.getAnimations().filter(function (a) { return a.effect && /^::view-transition/.test(a.effect.pseudoElement || ''); });
  if (!turning.length) return;
  turning.forEach(function (a) { a.finish(); });
  requestAnimationFrame(function () {
    requestAnimationFrame(function () {
      var under = document.elementFromPoint(e.clientX, e.clientY), press = under && under.closest('a, button');
      if (press) press.click();
    });
  });
});
