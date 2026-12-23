/* ═══════════════════════════════════════════════════════════════════
   NICE — Themes View
   The account menu's Themes, a page since 2026-12-03 (it was a pop-up
   at the foot of the sidebar). Every theme in Theme.THEMES as a trading
   card in its own colors, its art the theme's own centerpiece, running:
   the same markup and styles as the voice screen's (theme.reactor), so a
   core that changes there changes here. Picking a card puts the theme on
   and opens the voice screen, where the core is full size. The themes the
   user made (CustomThemes) follow ours, marked Custom, and only they have
   Edit. The header holds the search and three views: one whole card at a
   time, a grid and a list; and at its end the Theme Editor.
═══════════════════════════════════════════════════════════════════ */

const ThemesView = (() => {
  const title = 'Themes';
  const _esc = Utils.esc;
  const _attr = Utils.escAttr;

  // First in the deck, each beside its other half; the rest follow as listed.
  const ORDER = ['nice', 'nice-dark', 'office', 'office-dark'];

  let _view = 'grid';  // card, grid or list, for this visit to the app
  let _query = '';     // what is typed in the search, until the page is left

  /* ── Reading a theme ─────────────────────────────────────────── */
  function _themes() {
    return typeof Theme !== 'undefined' && Theme.list ? Theme.list() : [];
  }

  function _hexLum(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  }

  function _colors(t) {
    const c = (t.data && t.data.colors) || {};
    const bg = c['--bg'] || (t.preview && t.preview[0]) || '#000000';
    const accent = c['--accent'] || t.accent || (t.preview && t.preview[1]) || '#888888';
    return {
      bg,
      side: c['--bg2'] || c['--bg-alt'] || bg,
      bubble: c['--surface2'] || c['--surface'] || c['--bg2'] || bg,
      text: c['--text'] || c['--fg'] || '#ffffff',
      muted: c['--text-muted'] || c['--text'] || '#888888',
      line: c['--border-hi'] || c['--border'] || 'transparent',
      accent,
      // The theme's own text on its accent; else black or white, whichever
      // reads better (black from a luminance of 0.179, where the two match).
      onAccent: c['--on-accent'] || ((_hexLum(accent) ?? 0) > 0.179 ? '#000000' : '#ffffff'),
    };
  }

  function isDark(t) {
    const lum = _hexLum(_colors(t).bg);
    return lum === null ? true : lum < 0.4;
  }

  // La Forge and The Office each come in light and dark under one name.
  function displayName(t) {
    if (t.custom) return t.name;
    const twin = _themes().some(o => o.id !== t.id && o.name === t.name);
    return twin && isDark(t) ? `${t.name} dark` : t.name;
  }

  function _fonts(t) {
    const f = (t.data && t.data.fonts) || {};
    return { h: f['--font-h'] || 'inherit', b: f['--font-b'] || 'inherit' };
  }

  function _current() {
    return typeof Theme !== 'undefined' && Theme.current ? Theme.current() : 'nice';
  }

  /* ── Render ─────────────────────────────────────────────────── */
  function render(el) {
    _query = '';
    _draw(el);
  }

  function _draw(el) {
    const slot = typeof Router !== 'undefined' && Router.headActions ? Router.headActions() : null;
    if (slot) slot.innerHTML = _renderViewBar();

    const all = _themes();
    const current = _current();
    const deck = ORDER.concat(all.map(t => t.id).filter(id => !ORDER.includes(id))).map(id => all.find(t => t.id === id)).filter(Boolean);
    const themes = `<div class="${{ card: 'tcg-deck', grid: 'tcg-grid', list: 'intg-list-container' }[_view]} themes-grid" role="group" aria-label="Themes">
          ${deck.map(t => _renderCard(t, t.id === current)).join('')}
        </div>`;
    const step = (way, label) => `<button type="button" class="tcg-turn" data-turn="${way}" aria-label="${label}">${Utils.icon(way < 0 ? 'chevron-left' : 'chevron-right')}</button>`;

    el.innerHTML = `
      <div class="themes-wrap">
        ${_view === 'card' ? `<div class="tcg-one">${themes}${step(-1, 'Previous theme')}${step(1, 'Next theme')}</div>` : themes}
        <p class="themes-none" role="status" hidden></p>
      </div>`;

    _bind(el, slot);
  }

  /* The theme's own centerpiece, to run in a card's art. The styles of a
     core go by the data-theme and data-jv-state above it, which the art
     carries, so any core draws under any theme. Its ids are made its own:
     the voice screen may hold the same core, hidden, and a gradient looked
     up in a hidden drawing paints nothing. */
  function core(t, own = 'card-' + t.id) {
    const html = t.reactor && typeof t.reactor.html === 'function' ? t.reactor.html()
      : typeof DefaultCore !== 'undefined' ? DefaultCore.html() : '';
    const ids = [...new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]))];
    return ids.reduce((h, id) => h.split(`id="${id}"`).join(`id="${own}-${id}"`)
      .split(`url(#${id})`).join(`url(#${own}-${id})`)
      .split(`href="#${id}"`).join(`href="#${own}-${id}"`), html);
  }

  // The theme whose styles its core is drawn in: one the user made wears
  // La Forge's, or those of the theme its reactor is from.
  function _worn(t) {
    return t.custom ? t.reactorFrom || t.look : t.id;
  }

  // A theme's colors and fonts, for its art to be drawn with.
  function _vars(t) {
    const d = (t.reactorFrom ? _themes().find(o => o.id === t.reactorFrom) : t).data || {};
    return Object.entries({ ...d.colors, ...d.fonts })
      .filter(([k]) => /^--[\w-]+$/.test(k)).map(([k, v]) => `${k}:${v}`).join(';');
  }

  // The moon or the sun a card and a row carry in place of the word.
  function _toneIcon(t) {
    const dark = isDark(t);
    return `<svg class="icon theme-tone" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${dark ? 'Dark' : 'Light'}"><use href="#icon-${dark ? 'moon' : 'sun'}"/></svg>`;
  }

  // What a card says of its theme: only what the theme really changes.
  function _facts(t) {
    const font = _fonts(t).h.split(',')[0].replace(/['"]/g, '').trim();
    return [['Voice', t.voice && t.voice.label], ['Font', font === 'inherit' ? '' : font]].filter(([, v]) => v);
  }

  // The number on its card, the theme's own for good (`no` in Theme.THEMES).
  function _no(t) {
    if (t.custom) return 'Custom';
    return t.no ? '#' + String(t.no).padStart(3, '0') : '';
  }

  // Its colors, as a row of stones: five at most, none twice.
  function _stones(t) {
    const c = (t.data && t.data.colors) || {};
    const all = [...(t.preview || []), c['--accent2'], c['--text']].filter(v => /^#[0-9a-f]{3,8}$/i.test(v || '')).map(v => v.toLowerCase());
    return [...new Set(all)].slice(0, 5);
  }

  function _pills(t) {
    const voice = t.voice && t.voice.label ? `Voice: ${t.voice.label}` : '';
    const auto = _followsSystem() && Theme.pairOf && Theme.pairOf(t.id) ? 'Matches your system' : '';
    return [auto, voice].filter(Boolean);
  }

  function _action(t, inUse) {
    const name = displayName(t);
    const edit = t.custom ? `<a class="themes-change" href="#/theme-editor/${_attr(t.id)}" aria-label="Edit ${_attr(name)}">Edit</a>` : '';
    return edit + (inUse
      ? `<button type="button" class="themes-use themes-in-use" data-theme-id="${_attr(t.id)}" aria-label="${_attr(name)}, in use. Open voice">In use</button>`
      : `<button type="button" class="themes-use" data-theme-id="${_attr(t.id)}" aria-label="Use ${_attr(name)}">Use</button>`);
  }

  function _renderCard(t, inUse) {
    if (_view === 'list') {
      const tone = isDark(t) ? 'dark' : 'light';
      const c = _colors(t);
      return `
        <div class="intg-list-row theme-card${inUse ? ' active' : ''}" data-theme-card="${_attr(t.id)}" data-tone="${tone}">
          <div class="intg-list-icon"><span class="theme-swatch" aria-hidden="true" style="background:${_attr(c.bg)};border-color:${_attr(c.line)}"><span style="background:${_attr(c.accent)}"></span></span></div>
          <span class="intg-list-name">${_esc(t.name)} ${_toneIcon(t)}</span>
          <span class="intg-list-desc">${_esc(t.desc || '')}</span>
          <span class="intg-list-transport">${_esc(_pills(t).join(' · '))}</span>
          <span class="themes-acts">${_action(t, inUse)}</span>
        </div>`;
    }
    return card(t, false, inUse);
  }

  /* A theme's card. `bare` is its face alone, with nothing to press: the
     Theme Editor's two to start from. */
  function card(t, bare = false, inUse = false) {
    const c = _colors(t);
    // One the user made may have a card of its own design (CustomThemes).
    const own = t.card || {};
    const plate = own.inside || c.bg, lum = _hexLum(plate) ?? 0;
    const tone = lum < 0.4 ? 'dark' : 'light';
    const text = own.inside && CustomThemes.contrast(CustomThemes.hex(c.text) || plate, plate) < 4.5 ? (lum > 0.179 ? '#000000' : '#ffffff') : c.text;
    const f = _fonts(t);
    const paint = `--c-bg:${plate};--c-art:${c.bg};${own.frame ? `--c-frame:${own.frame};` : ''}--c-text:${text};--c-muted:${c.muted};--c-accent:${c.accent};--c-on:${c.onAccent};--c-font:${f.h}`;
    return `
        <div class="theme-card tcg${inUse ? ' active' : ''}" data-theme-card="${_attr(t.id)}" data-tone="${tone}"${own.pattern ? ` data-frame="${_attr(own.pattern)}"` : ''}${own.foil ? ` data-foil="${_attr(own.foil)}"` : ''} style="${_attr(paint)}">
          <div class="tcg-face"><span class="tcg-step" aria-hidden="true"></span>
            <div class="tcg-head"><span class="tcg-name">${_esc(t.name)}</span><span class="tcg-gem">${_toneIcon(t)}</span></div>
            <div class="tcg-art" data-theme="${_attr(_worn(t))}" data-jv-state="idle" style="${_attr(_vars(t))}" aria-hidden="true">${own.picture ? `<img class="tcg-pic" src="${_attr(own.picture)}" alt="" draggable="false">` : `<div class="tcg-core">${core(t)}</div>`}</div>
            <div class="tcg-stones" aria-hidden="true">${_stones(t).map(v => `<span style="background:${_attr(v)}"></span>`).join('')}</div>
            <div class="tcg-text">
              <p class="tcg-desc">${_esc(t.desc || '')}</p>
              ${bare ? '' : `<dl class="tcg-facts">${_facts(t).map(([k, v]) => `<div><dt>${k}</dt><dd>${_esc(v)}</dd></div>`).join('')}</dl>`}
            </div>
            ${bare ? '' : `<div class="tcg-foot">
              <span class="tcg-no"><span class="tcg-seal" aria-hidden="true"><svg><use href="#icon-laforge"/></svg></span>${_no(t)}</span>
              <span class="themes-acts">${_action(t, inUse)}</span>
            </div>`}
            <span class="tcg-foil" aria-hidden="true"></span>
          </div>
        </div>`;
  }

  /* ── Header: grid / list. Match system, light and dark are in
     the account menu, beside Themes. ───────────────────────────── */
  function _followsSystem() {
    return typeof Theme !== 'undefined' && Theme.followsSystem ? Theme.followsSystem() : false;
  }

  function _renderViewBar() {
    const btn = (v, label, shape) => `<button type="button" class="bp-rarity-btn${_view === v ? ' active' : ''}" data-view="${v}" title="${label}" aria-label="${label}" aria-pressed="${_view === v}"><svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24">${shape}</svg></button>`;
    return `
      <div class="intg-toolbar themes-bar">
        <div class="search-box intg-search">
          <svg class="icon icon-sm search-icon" fill="none" stroke="currentColor" stroke-width="1.5"><use href="#icon-search"/></svg>
          <input type="text" class="search-input" id="themes-search" placeholder="Search themes" aria-label="Search themes" autocomplete="off" spellcheck="false" value="${_attr(_query)}">
        </div>
        <div class="intg-view-toggle">
          ${btn('card', 'Card view', '<rect x="5.5" y="3" width="13" height="18" rx="2"/>')}
          ${btn('grid', 'Grid view', '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>')}
          ${btn('list', 'List view', '<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>')}
        </div>
      </div>
      <a class="themes-edit" href="#/theme-editor">Theme Editor</a>`;
  }

  /* ── Search ─────────────────────────────────────────────────── */
  // By name, number, words, voice, font, and light or dark.
  function _matches(t, words) {
    const said = [displayName(t), _no(t), t.desc, ..._facts(t).map(f => f[1]), isDark(t) ? 'dark' : 'light'].join(' ').toLowerCase();
    return words.every(w => said.includes(w));
  }

  // The cards stay as drawn, their cores running: those that don't match are hidden.
  function _filter(wrap) {
    const words = _query.toLowerCase().split(/\s+/).filter(Boolean);
    const all = _themes();
    let shown = 0;
    wrap.querySelectorAll('.theme-card').forEach(card => {
      const t = all.find(o => o.id === card.dataset.themeCard);
      card.hidden = !(t && _matches(t, words));
      if (!card.hidden) shown++;
    });
    const none = wrap.querySelector('.themes-none');
    none.hidden = shown > 0;
    none.textContent = shown ? '' : `No theme matches \u201c${_query.trim()}\u201d.`;
  }

  // Whether `id` is the half of its pair the system is not showing.
  function _matchesOther(pair, id) {
    const dark = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    return id !== (dark ? pair.dark : pair.light);
  }

  /* ── Events ─────────────────────────────────────────────────── */
  // Put a theme on and open the voice screen, where its core is full size.
  // It waits there for Start: a theme picked is no leave to use the microphone.
  function _pick(id) {
    if (id !== _current()) {
      // Picking the other half of a pair than the system shows means the
      // user wants that one: Match system goes off so it stays.
      const pair = _followsSystem() && Theme.pairOf && Theme.pairOf(id);
      if (pair && _matchesOther(pair, id)) {
        Theme.setFollowSystem(false);
        if (typeof Notify !== 'undefined' && Notify.toast) Notify.toast('Match system is off', `${displayName(Theme.list().find(t => t.id === id) || { id, name: id })} stays on until you change it.`);
      }
      // One the user made may be hard to read: that asks whether to keep it.
      if ((_themes().find(t => t.id === id) || {}).custom) CustomThemes.use(id); else Theme.set(id);
    }
    Router.navigate('#/voice?start=tap');
  }

  // A card leans toward the pointer and its foil catches the light there;
  // its core runs as it does while it thinks. A finger gets the core alone,
  // at rest, and so does anyone who asked for less motion.
  function tilt(wrap) {
    if (!window.matchMedia || !window.matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches) return;
    let on = null, frame = 0, at = null;
    const rest = () => {
      if (!on) return;
      on.classList.remove('is-held');
      for (const v of ['--rx', '--ry', '--mx', '--my']) on.style.removeProperty(v);
      on.querySelector('.tcg-art').dataset.jvState = 'idle';
      on = null;
    };
    const lean = () => {
      frame = 0;
      if (!on || !at) return;
      const r = on.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (at.x - r.left) / r.width)), y = Math.max(0, Math.min(1, (at.y - r.top) / r.height));
      on.style.setProperty('--ry', ((x - 0.5) * 14).toFixed(2) + 'deg');
      on.style.setProperty('--rx', ((0.5 - y) * 10).toFixed(2) + 'deg');
      on.style.setProperty('--mx', (x * 100).toFixed(1) + '%');
      on.style.setProperty('--my', (y * 100).toFixed(1) + '%');
    };
    wrap.addEventListener('pointermove', (e) => {
      const card = e.pointerType === 'mouse' ? e.target.closest('.tcg[data-theme-card]') : null;
      if (card !== on) {
        rest();
        if (card) { on = card; card.classList.add('is-held'); card.querySelector('.tcg-art').dataset.jvState = 'streaming'; }
      }
      if (!card) return;
      at = { x: e.clientX, y: e.clientY };
      if (!frame) frame = requestAnimationFrame(lean);
    });
    wrap.addEventListener('pointerleave', rest);
  }

  // JARVIS's rings are drawn 590px wide and scaled to fit, as on the voice screen.
  function fitCores(wrap) {
    if (typeof ResizeObserver !== 'function') return;
    wrap.querySelectorAll('.tcg-art[data-theme="jarvis"]').forEach(art => new ResizeObserver(() => {
      const w = Math.min(art.clientWidth, art.clientHeight);
      if (w) art.style.setProperty('--voice-fit', (w * 0.94 / 590).toFixed(3));
    }).observe(art));
  }

  /* One whole card at a time (Card view), its neighbors at its sides. It
     turns by a swipe, the arrows beside it and the arrow keys. */
  function _bindDeck(wrap) {
    const deck = wrap.querySelector('.tcg-deck');
    if (!deck) return null;
    const cards = () => [...deck.querySelectorAll('.tcg:not([hidden])')];
    const left = (card) => card.offsetLeft - (deck.clientWidth - card.offsetWidth) / 2;
    const at = () => {
      const all = cards();
      return all.reduce((best, c, i) => Math.abs(left(c) - deck.scrollLeft) < Math.abs(left(all[best]) - deck.scrollLeft) ? i : best, 0);
    };
    const turns = [...wrap.querySelectorAll('.tcg-turn')];
    // Where the deck is going while it turns, so quick presses add up.
    let goal = -1, again = false;
    const go = (card, behavior) => deck.scrollTo({ left: left(card), behavior });
    const paint = () => {
      const i = goal < 0 ? at() : goal, last = cards().length - 1;
      turns.forEach(b => { b.hidden = last < 1; b.disabled = Number(b.dataset.turn) < 0 ? i <= 0 : i >= last; });
    };
    const show = (i, smooth) => {
      const card = cards()[i];
      if (!card) { paint(); return null; }
      const calm = !smooth || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      goal = calm ? -1 : i;
      again = !calm;
      go(card, calm ? 'instant' : 'smooth');
      if (again) rest();
      paint();
      return card;
    };
    const turn = (way) => {
      const i = (goal < 0 ? at() : goal) + way;
      return i < 0 || i >= cards().length ? null : show(i, true);
    };
    // It has arrived once it is still at the card it was sent to. Safari
    // can drop a turn asked for as another ends, so short of the card it is
    // sent on, once; a slow computer can pause on the way, so it waits longer.
    let still = 0;
    const settle = () => { goal = -1; paint(); };
    const rest = () => {
      clearTimeout(still);
      still = setTimeout(() => {
        const card = goal < 0 ? null : cards()[goal];
        if (!card || Math.abs(left(card) - deck.scrollLeft) < 2) settle();
        else {
          still = setTimeout(settle, 1000);
          if (again) { again = false; go(card, 'smooth'); }
        }
      }, 120);
    };
    deck.addEventListener('scroll', rest, { passive: true });
    // A hand on the deck takes it from there.
    ['wheel', 'touchstart'].forEach(t => deck.addEventListener(t, () => { goal = -1; }, { passive: true }));
    turns.forEach(b => b.addEventListener('click', () => turn(Number(b.dataset.turn))));
    deck.addEventListener('keydown', (e) => {
      const way = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!way || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      turn(way)?.querySelector('.themes-use').focus({ preventScroll: true });
    });
    return {
      first: () => show(0),
      open: (id) => show(Math.max(0, cards().findIndex(c => c.dataset.themeCard === id))),
      // A neighbor clicked comes to the middle; only the card there is picked.
      bring: (card) => { const i = cards().indexOf(card); if (i === (goal < 0 ? at() : goal)) return false; show(i, true); return true; },
    };
  }

  function _bind(el, head) {
    // Bound on the page's own wrap, which every render replaces.
    const wrap = el.querySelector('.themes-wrap');
    const deck = _bindDeck(wrap);
    wrap.addEventListener('click', (e) => {
      if (e.target.closest('.themes-change')) return;
      // Anywhere on a card picks it, as its button does; a row has only the button.
      const card = e.target.closest('.tcg[data-theme-card]');
      const use = e.target.closest('.themes-use[data-theme-id]');
      if (card && !use && deck && deck.bring(card)) return;
      if (use || card) _pick(use ? use.dataset.themeId : card.dataset.themeCard);
    });
    tilt(wrap);
    fitCores(wrap);
    _filter(wrap);
    if (deck) deck.open(_current());
    head?.querySelector('#themes-search')?.addEventListener('input', (e) => {
      _query = e.target.value;
      _filter(wrap);
      // Searching from further down the page: what was found is at its top.
      el.scrollTop = 0;
      if (!deck) return;
      if (_query.trim()) deck.first(); else deck.open(_current());
    });
    head?.querySelectorAll('.intg-view-toggle [data-view]').forEach(b => b.addEventListener('click', () => {
      if (_view === b.dataset.view) return;
      _view = b.dataset.view;
      _draw(el);
      // The button pressed was drawn again: the keyboard stays on it.
      head.querySelector(`[data-view="${_view}"]`)?.focus({ preventScroll: true });
    }));
  }

  return { title, render, isDark, displayName, card, core, fitCores, tilt };
})();
