/* ═══════════════════════════════════════════════════════════════════
   NICE — Themes View
   The account menu's Themes, a page since 2026-12-03 (it was a pop-up
   at the foot of the sidebar). Every theme in Theme.THEMES as a card
   laid out like Connectors and Models: a small preview drawn in the
   theme's own colors and fonts, what it is, its voice and wording, and
   Use. The header holds a Light / Dark / All filter, the counts and the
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
  // Use redraws the whole page (Theme.set → Router.refresh), which scrolls
  // to the top: where the page was and the card used, put back once drawn.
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

  function _askLine(t) {
    const ph = t.copy && t.copy.placeholders && t.copy.placeholders['Ask NICE…'];
    return ph || 'Ask NICE…';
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
    const grid = _view === 'list' ? 'intg-list-container' : 'mcp-catalog-grid';

    el.innerHTML = `
      <div class="themes-wrap">
        ${slot ? '' : `<div class="themes-tools">${_renderAuto()}${_renderToneGroup()}</div>`}
        ${SECTIONS.map(s => {
          const list = s.ids ? s.ids.map(id => all.find(t => t.id === id)).filter(Boolean) : all.filter(t => !named.has(t.id));
          if (!list.length) return '';
          return `
        <section class="themes-section" data-section="${s.id}">
          <div class="themes-section-hdr">
            <h3 class="themes-section-title" aria-level="2">${_esc(s.title)}</h3>
            <p class="themes-section-note">${_esc(s.note)}</p>
          </div>
          <div class="${grid} themes-grid">
            ${list.map(t => _renderCard(t, t.id === current)).join('')}
          </div>
        </section>`;
        }).join('')}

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
      const { top, id } = _restore;
      _restore = null;
      el.scrollTop = top;
      const used = id && [...el.querySelectorAll('.theme-card[data-theme-card]')].find(c => c.dataset.themeCard === id);
      if (used) { used.setAttribute('tabindex', '-1'); used.focus({ preventScroll: true }); }
    }
  }

  function _renderPreview(t) {
    const c = _colors(t);
    const f = _fonts(t);
    const noun = typeof Terminology !== 'undefined' ? Terminology.label('spaceship', { theme: t.id, lowercase: true }) : 'project';
    return `
          <div class="theme-preview" aria-hidden="true" style="background:${_attr(c.bg)};color:${_attr(c.text)};font-family:${_attr(f.b)}">
            <span class="theme-preview-side" style="background:${_attr(c.side)};border-color:${_attr(c.line)}">
              <span class="theme-preview-line" style="background:${_attr(c.muted)}"></span>
              <span class="theme-preview-line" style="background:${_attr(c.muted)}"></span>
              <span class="theme-preview-line is-short" style="background:${_attr(c.muted)}"></span>
            </span>
            <span class="theme-preview-main">
              <span class="theme-preview-title" style="font-family:${_attr(f.h)}">${_esc(displayName(t))}</span>
              <span class="theme-preview-ask" style="background:${_attr(c.bubble)};border-color:${_attr(c.line)};color:${_attr(c.muted)}">${_esc(_askLine(t))}</span>
              <span class="theme-preview-btn" style="background:${_attr(c.accent)};color:${_attr(c.onAccent)}">New ${_esc(noun)}</span>
            </span>
          </div>`;
  }

  function _pills(t) {
    const voice = t.voice && t.voice.label ? `Voice: ${t.voice.label}` : '';
    const auto = _followsSystem() && Theme.pairOf && Theme.pairOf(t.id) ? 'Matches your system' : '';
    return [auto || (isDark(t) ? 'Dark' : 'Light'), wording(t), voice].filter(Boolean);
  }

  function _action(t, inUse) {
    const name = displayName(t);
    return inUse
      ? `<span class="themes-in-use"><span class="status-dot dot-g" aria-hidden="true"></span>In use</span>`
      : `<button type="button" class="btn btn-sm themes-use" data-theme-id="${_attr(t.id)}" aria-label="Use ${_attr(name)}">Use</button>`;
  }

  function _renderCard(t, inUse) {
    const name = displayName(t);
    const tone = isDark(t) ? 'dark' : 'light';
    if (_view === 'list') {
      const c = _colors(t);
      return `
        <div class="intg-list-row theme-card${inUse ? ' active' : ''}" data-theme-card="${_attr(t.id)}" data-tone="${tone}">
          <div class="intg-list-icon"><span class="theme-swatch" aria-hidden="true" style="background:${_attr(c.bg)};border-color:${_attr(c.line)}"><span style="background:${_attr(c.accent)}"></span></span></div>
          <span class="intg-list-name">${_esc(name)}</span>
          <span class="intg-list-desc">${_esc(t.desc || '')}</span>
          <span class="intg-list-transport">${_esc(_pills(t).join(' · '))}</span>
          ${_action(t, inUse)}
        </div>`;
    }
    return `
        <div class="mcp-catalog-card theme-card${inUse ? ' active' : ''}" data-theme-card="${_attr(t.id)}" data-tone="${tone}">
          ${_renderPreview(t)}
          <div class="mcp-catalog-top">
            <div class="mcp-catalog-info">
              <span class="mcp-catalog-name">${_esc(name)}</span>
              <span class="mcp-catalog-desc">${_esc(t.desc || '')}</span>
            </div>
          </div>
          <div class="mcp-catalog-tools">
            ${_pills(t).map(p => `<span class="mcp-tool-pill">${_esc(p)}</span>`).join('')}
          </div>
          <div class="mcp-catalog-footer">${_action(t, inUse)}</div>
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
  function _bind(el, head) {
    // Theme.set redraws the open page (Router.refresh), so the check moves.
    // Bound on the page's own wrap, which every render replaces.
    el.querySelector('.themes-wrap').addEventListener('click', (e) => {
      const use = e.target.closest('.themes-use[data-theme-id]');
      if (use) {
        const id = use.dataset.themeId;
        _restore = { top: el.scrollTop, id };
        // Picking the other half of a pair than the system shows means the
        // user wants that one: Match system goes off so it stays.
        const pair = _followsSystem() && Theme.pairOf && Theme.pairOf(id);
        if (pair && _matchesOther(pair, id)) {
          Theme.setFollowSystem(false);
          if (typeof Notify !== 'undefined' && Notify.toast) Notify.toast('Match system is off', `${displayName(Theme.list().find(t => t.id === id) || { id, name: id })} stays on until you change it.`);
        }
        Theme.set(id);
        return;
      }
      const font = e.target.closest('.themes-font[data-font]');
      if (font && typeof Font !== 'undefined') {
        Font.set(font.dataset.font);
        el.querySelectorAll('.themes-font').forEach(b => b.setAttribute('aria-pressed', String(b === font)));
      }
    });
    const auto = el.querySelector('.themes-auto-input') || (head && head.querySelector('.themes-auto-input'));
    if (auto) auto.addEventListener('change', () => {
      const before = _current();
      _restore = { top: el.scrollTop, id: null };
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
