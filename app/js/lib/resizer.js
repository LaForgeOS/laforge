/* ═══════════════════════════════════════════════════════════════════
   NICE — Resizer
   The dividers that resize the sidebar and the right-hand panels (the
   chat's Browser panel, Code's Files / Terminal / Browser panel) on
   desktop and tablet. A divider is any element drawn with handle(name);
   one set of listeners on the document serves them all, so a view that
   redraws its panel has nothing to bind or clean up.

   Each width is a CSS custom property on <html> (CSS clamps it too, so a
   width saved on a wide window can't squeeze a narrow one) and is saved
   per surface in localStorage. Drag, arrow keys, Home / End; a
   double-click puts the default back. Phones draw no divider (CSS hides
   it), and nothing here runs until one is pressed.
═══════════════════════════════════════════════════════════════════ */

const Resizer = (() => {
  const STEP = 16, BIG_STEP = 64;

  // grow: +1 when dragging right widens it (the sidebar's right edge),
  // -1 when dragging left does (a panel's left edge). max() keeps the
  // column beside it usable.
  const SURFACES = {
    sidebar: {
      key: () => Utils.KEYS.sidebarWidth, prop: '--sidebar-w', grow: 1, guess: 280,
      target: () => document.getElementById('app-sidebar'),
      min: () => _headerNeeds(),
      max: () => Math.max(_headerNeeds(), Math.min(480, window.innerWidth - 480)),
    },
    'chat-side': {
      key: () => Utils.KEYS.chatSideWidth, prop: '--nc-side-w', grow: -1, guess: 560,
      target: (h) => h.closest('.nc-side'),
      min: () => 320,
      max: (el) => _room(el, '.nc-split', 360, 320),
    },
    'code-panel': {
      key: () => Utils.KEYS.codePanelWidth, prop: '--code-panel-w', grow: -1, guess: 480,
      target: (h) => h.closest('.code-panel'),
      min: () => (_shortLandscape() ? 240 : 320),
      max: (el) => _room(el, '.code-view', 360, _shortLandscape() ? 240 : 320),
    },
  };

  // The sidebar never gets narrower than its header row needs (its
  // buttons and the NICE / Code switch; in the Mac app the window buttons
  // too), and never under 200px.
  function _headerNeeds() {
    const hd = document.querySelector('.app-sidebar .side-header');
    if (!hd) return 200;
    const cs = getComputedStyle(hd);
    const kids = [...hd.children].filter(k => k.getClientRects().length);
    const gap = parseFloat(cs.columnGap) || 0;
    const sum = kids.reduce((a, k) => a + k.getBoundingClientRect().width, 0) + gap * Math.max(0, kids.length - 1);
    return Math.max(200, Math.ceil(sum + (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)));
  }

  const _shortLandscape = () => typeof matchMedia === 'function' && matchMedia('(max-height:500px) and (orientation:landscape)').matches;
  // What the container can give the panel while leaving `keep` beside it.
  function _room(el, container, keep, floor) {
    const box = el && el.closest(container);
    return Math.max(floor, (box ? box.clientWidth : window.innerWidth) - keep);
  }

  const _clamp = (s, w, el) => Math.round(Math.min(s.max(el), Math.max(s.min(el), w)));

  function _read(s) {
    try { const v = parseInt(localStorage.getItem(s.key()), 10); return v > 0 ? v : null; } catch { return null; }
  }

  function _set(s, w) {
    const root = document.documentElement.style;
    if (w == null) root.removeProperty(s.prop);
    else root.setProperty(s.prop, w + 'px');
  }

  function _save(s, w) {
    try { w == null ? localStorage.removeItem(s.key()) : localStorage.setItem(s.key(), String(w)); } catch {}
  }

  function _aria(h, s, el) {
    const w = Math.round(el.getBoundingClientRect().width);
    if (!w) return; // not on screen (a closed panel, a phone): keep what it had
    h.setAttribute('aria-valuemin', String(s.min(el)));
    h.setAttribute('aria-valuemax', String(s.max(el)));
    h.setAttribute('aria-valuenow', String(w));
    h.setAttribute('aria-valuetext', w + ' pixels');
  }

  function _surface(h) {
    const s = SURFACES[h && h.dataset.resize];
    const el = s && s.target(h);
    return el ? { s, el } : null;
  }

  // The divider's markup. A separator that can be moved must say where it
  // is, so it starts with the saved width (or about the default) and sync
  // puts the measured one in once it is on the page.
  function handle(name, label) {
    const s = SURFACES[name];
    const now = (s && _read(s)) || (s && s.guess) || 0;
    return `<div class="pane-resizer" data-resize="${name}" role="separator" aria-orientation="vertical" aria-label="${Utils.escAttr(label)}" aria-valuenow="${now}" tabindex="0"></div>`;
  }

  function sync(scope) {
    (scope || document).querySelectorAll('.pane-resizer').forEach(h => {
      const t = _surface(h);
      if (t) _aria(h, t.s, t.el);
    });
  }

  let _drag = null;

  function _down(e) {
    const h = e.target.closest && e.target.closest('.pane-resizer');
    if (!h || e.button !== 0) return;
    const t = _surface(h);
    if (!t) return;
    e.preventDefault();
    try { h.setPointerCapture(e.pointerId); } catch {}
    _drag = { h, ...t, x: e.clientX, w: t.el.getBoundingClientRect().width, id: e.pointerId };
    h.classList.add('is-dragging');
    document.documentElement.classList.add('is-resizing');
  }

  function _move(e) {
    if (!_drag || e.pointerId !== _drag.id) return;
    const { s, el, h } = _drag;
    const w = _clamp(s, _drag.w + s.grow * (e.clientX - _drag.x), el);
    _set(s, w);
    _drag.last = w;
    _aria(h, s, el);
  }

  function _up(e) {
    if (!_drag || (e && e.pointerId !== _drag.id)) return;
    const { s, h, last } = _drag;
    try { h.releasePointerCapture(_drag.id); } catch {}
    h.classList.remove('is-dragging');
    document.documentElement.classList.remove('is-resizing');
    if (last != null) _save(s, last);
    _drag = null;
  }

  function _reset(e) {
    const h = e.target.closest && e.target.closest('.pane-resizer');
    const t = _surface(h);
    if (!t) return;
    _set(t.s, null);
    _save(t.s, null);
    _aria(h, t.s, t.el);
  }

  function _key(e) {
    const h = e.target.closest && e.target.closest('.pane-resizer');
    const t = _surface(h);
    if (!t) return;
    const { s, el } = t;
    // From the width last asked for, not the drawn one: the sidebar eases
    // into a new width, and a key held down would read it part way.
    const asked = parseFloat(document.documentElement.style.getPropertyValue(s.prop));
    const now = _clamp(s, asked > 0 ? asked : el.getBoundingClientRect().width, el);
    const step = e.shiftKey ? BIG_STEP : STEP;
    let w;
    // The arrows move the divider the way they point.
    if (e.key === 'ArrowLeft') w = now - s.grow * step;
    else if (e.key === 'ArrowRight') w = now + s.grow * step;
    else if (e.key === 'Home') w = s.min(el);
    else if (e.key === 'End') w = s.max(el);
    else return;
    e.preventDefault();
    w = _clamp(s, w, el);
    _set(s, w);
    _save(s, w);
    _aria(h, s, el);
  }

  function _focus(e) {
    const h = e.target.closest && e.target.closest('.pane-resizer');
    const t = _surface(h);
    if (t) _aria(h, t.s, t.el);
  }

  function init() {
    if (typeof document === 'undefined') return;
    Object.values(SURFACES).forEach(s => { const w = _read(s); if (w) _set(s, w); });
    document.addEventListener('pointerdown', _down);
    document.addEventListener('pointermove', _move);
    document.addEventListener('pointerup', _up);
    document.addEventListener('pointercancel', _up);
    document.addEventListener('lostpointercapture', _up, true);
    document.addEventListener('dblclick', _reset);
    document.addEventListener('keydown', _key);
    document.addEventListener('focusin', _focus);
    const first = () => sync();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', first, { once: true });
    else first();
  }

  init();

  return { handle, sync, SURFACES };
})();
