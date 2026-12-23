/* ═══════════════════════════════════════════════════════════════════
   NICE — Themes View
   The account menu's Themes, a page since 2026-12-03 (it was a pop-up
   at the foot of the sidebar). Every theme in Theme.THEMES as a trading
   card in its own colors, its art the theme's own centerpiece, running:
   the same markup and styles as the voice screen's (theme.reactor), so a
   core that changes there changes here. Picking a card puts the theme on
   and opens the voice screen, where the core is full size. The header holds a Light / Dark / All filter, the counts and the
   grid / list switch. Under the themes: the font, and the Theme Editor.
═══════════════════════════════════════════════════════════════════ */

const ThemesView = (() => {
  const title = 'Themes';
  const _esc = Utils.esc;
  const _attr = Utils.escAttr;

  // Which section a theme sits in. Anything not named here is sci-fi.
  const SECTIONS = [
    { id: 'laforge', title: 'La Forge', note: 'The default look.', ids: ['nice', 'nice-dark'] },
    { id: 'work',    title: 'Work',     note: 'Plain business wording.', ids: ['office', 'office-dark'] },
    { id: 'scifi',   title: 'Sci-fi',   note: 'Each with its own voice, and a Spaceship where the others say Project.', ids: null },
  ];

  // The font picker (Font in nice.js): Auto keeps the theme's own fonts.
  const FONTS = [
    { id: 'auto',  label: 'Theme\'s own', family: null },
    { id: 'clean', label: 'Inter',        family: "'Inter', sans-serif" },
    { id: 'space', label: 'Orbitron',     family: "'Orbitron', sans-serif" },
    { id: 'tac',   label: 'Rajdhani',     family: "'Rajdhani', sans-serif" },
    { id: 'code',  label: 'Fira Code',    family: "'Fira Code', monospace" },
    { id: 'serif', label: 'Playfair',     family: "'Playfair Display', serif" },
    { id: 'mono',  label: 'Share Tech',   family: "'Share Tech Mono', monospace" },
    { id: 'pixel', label: 'Pixel',        family: "'Press Start 2P', monospace" },
  ];

  let _view = 'grid';  // grid or list, for this visit to the app
  let _tone = 'all';   // all, light or dark
  // Match system can redraw the whole page (Theme.set → Router.refresh),
  // which scrolls to the top: where the page was, put back once drawn.
  let _restore = null;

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

  // NICE and The Office each come in light and dark under one name.
  function displayName(t) {
    const twin = _themes().some(o => o.id !== t.id && o.name === t.name);
    return twin && isDark(t) ? `${t.name} dark` : t.name;
  }

  function _fonts(t) {
    const f = (t.data && t.data.fonts) || {};
    return { h: f['--font-h'] || 'inherit', b: f['--font-b'] || 'inherit' };
  }

  // What changes in the wording: the nouns Terminology swaps for it.
  function wording(t) {
    if (typeof Terminology === 'undefined') return '';
    const changed = ['spaceship', 'mission', 'captain']
      .filter(n => Terminology.label(n, { theme: t.id }) !== Terminology.label(n, { theme: 'nice' }))
      .map(n => Terminology.label(n, { theme: t.id }));
    return changed.length ? `Says ${changed.join(', ').replace(/, ([^,]*)$/, ' and $1')}` : 'Plain wording';
  }

  function _current() {
    return typeof Theme !== 'undefined' && Theme.current ? Theme.current() : 'nice';
  }

  function _currentFont() {
    return typeof Font !== 'undefined' && Font.current ? Font.current() : 'auto';
  }

  /* ── Render ─────────────────────────────────────────────────── */
  function render(el) {
    const slot = typeof Router !== 'undefined' && Router.headActions ? Router.headActions() : null;
    if (slot) slot.innerHTML = _renderAuto() + _renderToneGroup() + _renderViewBar();

    const all = _themes();
    const named = new Set(SECTIONS.flatMap(s => s.ids || []));
    const current = _current();
    const cards = _view !== 'list';
    let no = 0;

    el.innerHTML = `
      <div class="themes-wrap">
        ${slot ? '' : `<div class="themes-tools">${_renderAuto()}${_renderToneGroup()}</div>`}
        <div class="${cards ? 'themes-deck' : 'themes-rows'}">
        ${SECTIONS.map(s => {
          const list = s.ids ? s.ids.map(id => all.find(t => t.id === id)).filter(Boolean) : all.filter(t => !named.has(t.id));
          if (!list.length) return '';
          return `
        <section class="themes-section" data-section="${s.id}">
          <div class="themes-section-hdr">
            <h3 class="themes-section-title" aria-level="2">${_esc(s.title)}</h3>
            <p class="themes-section-note">${_esc(s.note)}</p>
          </div>
          <div class="${cards ? 'tcg-grid' : 'intg-list-container'} themes-grid">
            ${list.map(t => _renderCard(t, t.id === current, ++no, all.length)).join('')}
          </div>
        </section>`;
        }).join('')}
        </div>

        <section class="themes-section themes-section-own">
          <div class="themes-section-hdr">
            <h3 class="themes-section-title" aria-level="2">Font</h3>
            <p class="themes-section-note">Set one font for every theme, or keep each theme's own.</p>
          </div>
          <div class="themes-fonts" role="group" aria-label="Font">
            ${FONTS.map(f => `<button type="button" class="themes-font" data-font="${f.id}" aria-pressed="${f.id === _currentFont()}"${f.family ? ` style="font-family:${_attr(f.family)}"` : ''}>${_esc(f.label)}</button>`).join('')}
          </div>
        </section>

        <section class="themes-section themes-section-own">
          <div class="themes-section-hdr">
            <h3 class="themes-section-title" aria-level="2">Make your own</h3>
            <p class="themes-section-note">Pick your own colors, fonts and corners in the Theme Editor.</p>
          </div>
          <a class="btn btn-sm" href="#/theme-editor">Open the Theme Editor</a>
        </section>
      </div>`;

    _filter(el);
    _bind(el, slot);
    if (_restore) {
      el.scrollTop = _restore.top;
      _restore = null;
    }
  }

  /* The theme's own centerpiece, to run in a card's art. The styles of a
     core go by the data-theme and data-jv-state above it, which the art
     carries, so any core draws under any theme. Its ids are made its own:
     the voice screen may hold the same core, hidden, and a gradient looked
     up in a hidden drawing paints nothing. */
  function _core(t) {
    const html = t.reactor && typeof t.reactor.html === 'function' ? t.reactor.html()
      : typeof DefaultCore !== 'undefined' ? DefaultCore.html() : '';
    const ids = [...new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]))];
    return ids.reduce((h, id) => h.split(`id="${id}"`).join(`id="card-${t.id}-${id}"`)
      .split(`url(#${id})`).join(`url(#card-${t.id}-${id})`)
      .split(`href="#${id}"`).join(`href="#card-${t.id}-${id}"`), html);
  }

  // A theme's colors and fonts, for its art to be drawn with.
  function _vars(t) {
    const d = t.data || {};
    return Object.entries({ ...d.colors, ...d.fonts })
      .filter(([k]) => /^--[\w-]+$/.test(k)).map(([k, v]) => `${k}:${v}`).join(';');
  }

  // The moon or the sun a card and a row carry in place of the word.
  function _toneIcon(t) {
    const dark = isDark(t);
    return `<svg class="icon theme-tone" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${dark ? 'Dark' : 'Light'}"><use href="#icon-${dark ? 'moon' : 'sun'}"/></svg>`;
  }

  function _pills(t) {
    const voice = t.voice && t.voice.label ? `Voice: ${t.voice.label}` : '';
    const auto = _followsSystem() && Theme.pairOf && Theme.pairOf(t.id) ? 'Matches your system' : '';
    return [auto, wording(t), voice].filter(Boolean);
  }

  function _action(t, inUse) {
    const name = displayName(t);
    return inUse
      ? `<button type="button" class="themes-use themes-in-use" data-theme-id="${_attr(t.id)}" aria-label="${_attr(name)}, in use. Open voice">In use</button>`
      : `<button type="button" class="themes-use" data-theme-id="${_attr(t.id)}" aria-label="Use ${_attr(name)}">Use</button>`;
  }

  function _renderCard(t, inUse, no, of) {
    const tone = isDark(t) ? 'dark' : 'light';
    if (_view === 'list') {
      const c = _colors(t);
      return `
        <div class="intg-list-row theme-card${inUse ? ' active' : ''}" data-theme-card="${_attr(t.id)}" data-tone="${tone}">
          <div class="intg-list-icon"><span class="theme-swatch" aria-hidden="true" style="background:${_attr(c.bg)};border-color:${_attr(c.line)}"><span style="background:${_attr(c.accent)}"></span></span></div>
          <span class="intg-list-name">${_esc(t.name)} ${_toneIcon(t)}</span>
          <span class="intg-list-desc">${_esc(t.desc || '')}</span>
          <span class="intg-list-transport">${_esc(_pills(t).join(' · '))}</span>
          ${_action(t, inUse)}
        </div>`;
    }
    const c = _colors(t);
    const f = _fonts(t);
    const paint = `--c-bg:${c.bg};--c-text:${c.text};--c-muted:${c.muted};--c-accent:${c.accent};--c-on:${c.onAccent};--c-font:${f.h}`;
    return `
        <div class="theme-card tcg${inUse ? ' active' : ''}" data-theme-card="${_attr(t.id)}" data-tone="${tone}" style="${_attr(paint)}">
          <div class="tcg-face">
            <div class="tcg-head"><span class="tcg-name">${_esc(t.name)}</span>${_toneIcon(t)}</div>
            <div class="tcg-art" data-theme="${_attr(t.id)}" data-jv-state="idle" style="${_attr(_vars(t))}" aria-hidden="true"><div class="tcg-core">${_core(t)}</div></div>
            <p class="tcg-desc">${_esc(t.desc || '')}</p>
            <div class="tcg-foot"><span class="tcg-no" aria-hidden="true">${no}/${of}</span>${_action(t, inUse)}</div>
            <span class="tcg-foil" aria-hidden="true"></span>
          </div>
        </div>`;
  }

  /* ── Header: tone filter, counts, grid / list ─────────────────── */
  const TONES = [
    { value: 'all', label: 'All', icon: null },
    { value: 'light', label: 'Light', icon: '#icon-sun' },
    { value: 'dark', label: 'Dark', icon: '#icon-moon' },
  ];

  function _renderToneGroup() {
    return `
      <div class="vault-kind themes-tone" role="group" aria-label="Light or dark themes">
        ${TONES.map(o => `<button type="button" data-tone="${o.value}" aria-pressed="${o.value === _tone}"${o.icon ? ` aria-label="${o.label}" title="${o.label}"` : ''}>${o.icon
          ? `<svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="${o.icon}"/></svg>`
          : _esc(o.label)}</button>`).join('')}
      </div>`;
  }

  const AUTO_HELP = 'NICE and The Office switch between light and dark with your device.';

  function _followsSystem() {
    return typeof Theme !== 'undefined' && Theme.followsSystem ? Theme.followsSystem() : false;
  }

  function _renderAuto() {
    if (typeof Theme === 'undefined' || !Theme.setFollowSystem) return '';
    return `
      <label class="themes-auto" title="${_attr(AUTO_HELP)}">
        <span>Match system</span>
        <span class="settings-switch">
          <input type="checkbox" class="themes-auto-input" aria-describedby="themes-auto-help"${_followsSystem() ? ' checked' : ''} />
          <span class="settings-slider"></span>
        </span>
        <span id="themes-auto-help" class="sr-only">${_esc(AUTO_HELP)}</span>
      </label>`;
  }

  function _renderViewBar() {
    const btn = (v, label, svg) => `<button class="bp-rarity-btn${_view === v ? ' active' : ''}" data-view="${v}" title="${label}" aria-label="${label}" aria-pressed="${_view === v}">${svg}</button>`;
    return `
      <p class="integrations-stats themes-counts"></p>
      <div class="intg-view-toggle">
        ${btn('grid', 'Grid view', '<svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>')}
        ${btn('list', 'List view', '<svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>')}
      </div>`;
  }

  function _filter(el) {
    el.querySelectorAll('.theme-card[data-theme-card]').forEach(card => {
      card.hidden = _tone !== 'all' && card.dataset.tone !== _tone;
    });
    el.querySelectorAll('.themes-section[data-section]').forEach(sec => {
      sec.hidden = !sec.querySelector('.theme-card:not([hidden])');
    });
    const head = typeof Router !== 'undefined' && Router.headActions ? Router.headActions() : null;
    const box = head && head.querySelector('.themes-counts');
    if (!box) return;
    const shown = [...el.querySelectorAll('.theme-card[data-theme-card]')].filter(c => !c.hidden).length;
    const stat = (n, label) => `<span class="intg-stat"><span class="intg-stat-num">${n}</span> ${label}</span>`;
    box.innerHTML = stat(shown, shown === 1 ? 'theme' : 'themes');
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
      Theme.set(id);
    }
    Router.navigate('#/voice?start=tap');
  }

  // A card leans toward the pointer and its foil catches the light there;
  // its core runs as it does while it thinks. A finger gets the core alone,
  // at rest, and so does anyone who asked for less motion.
  function _bindTilt(wrap) {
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
  function _fitCores(wrap) {
    const art = wrap.querySelector('.tcg-art[data-theme="jarvis"]');
    if (!art || typeof ResizeObserver !== 'function') return;
    new ResizeObserver(() => {
      const w = Math.min(art.clientWidth, art.clientHeight);
      if (w) art.style.setProperty('--voice-fit', (w * 0.94 / 590).toFixed(3));
    }).observe(art);
  }

  function _bind(el, head) {
    // Bound on the page's own wrap, which every render replaces.
    const wrap = el.querySelector('.themes-wrap');
    wrap.addEventListener('click', (e) => {
      // Anywhere on a card picks it, as its button does; a row has only the button.
      const card = e.target.closest('.tcg[data-theme-card]');
      const use = e.target.closest('.themes-use[data-theme-id]');
      if (use || card) { _pick(use ? use.dataset.themeId : card.dataset.themeCard); return; }
      const font = e.target.closest('.themes-font[data-font]');
      if (font && typeof Font !== 'undefined') {
        Font.set(font.dataset.font);
        el.querySelectorAll('.themes-font').forEach(b => b.setAttribute('aria-pressed', String(b === font)));
      }
    });
    _bindTilt(wrap);
    _fitCores(wrap);
    const auto = el.querySelector('.themes-auto-input') || (head && head.querySelector('.themes-auto-input'));
    if (auto) auto.addEventListener('change', () => {
      const before = _current();
      _restore = { top: el.scrollTop };
      Theme.setFollowSystem(auto.checked);
      // A theme that changed redraws the page itself (Router.refresh); one
      // that already matched only needs its pills redrawn.
      if (_current() === before) render(el);
    });
    const tones = el.querySelector('.themes-tone') || (head && head.querySelector('.themes-tone'));
    if (tones) tones.addEventListener('click', (e) => {
      const b = e.target.closest('[data-tone]');
      if (!b || b.dataset.tone === _tone) return;
      _tone = b.dataset.tone;
      tones.querySelectorAll('[data-tone]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.tone === _tone)));
      _filter(el);
    });
    head?.querySelectorAll('.intg-view-toggle [data-view]').forEach(b => b.addEventListener('click', () => {
      if (_view === b.dataset.view) return;
      _view = b.dataset.view;
      render(el);
    }));
  }

  return { title, render, isDark, displayName, wording };
})();
