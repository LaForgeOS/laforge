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

   The library (#/themes/library, ThemeLibrary) has the themes other
   people made and shared, to look at and add. Whoever accepts them has a
   third page here with those that wait.
═══════════════════════════════════════════════════════════════════ */

const ThemesView = (() => {
  const title = 'Themes';
  const _esc = Utils.esc;
  const _attr = Utils.escAttr;

  // First in the deck, each beside its other half; the rest follow as listed.
  const ORDER = ['nice', 'nice-dark', 'office', 'office-dark'];

  let _view = 'grid';  // card, grid or list, for this visit to the app
  let _query = '';     // what is typed in the search, until the page is left
  let _pressed = '';   // the tab the keyboard is on, until its page is drawn
  let _tab = 'yours';  // or 'library', or 'waiting'
  let _shelf = null;   // the library as far as it is here: { el, tab, list, before, state, said, away }
  let _admin = null;   // { user, yes, count } once asked
  let _look = null;    // closes the window a theme is looked at in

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
  function render(el, params) {
    const tab = params && params.tab;
    _query = '';
    _shelf = null;
    if (_look) _look();
    _tab = tab === 'library' || tab === 'waiting' ? tab : 'yours';
    _draw(el);
    _askAdmin(el);
    if (_tab !== 'yours') _load(el);
    // Those of the user's own that were accepted get their numbers.
    else if (ThemeLibrary.signedIn() && CustomThemes.list().length) {
      const before = JSON.stringify(CustomThemes.list().map(t => t.no));
      ThemeLibrary.shares().then(() => { if (_tab === 'yours' && el.querySelector('.themes-wrap') && JSON.stringify(CustomThemes.list().map(t => t.no)) !== before) _draw(el); }, () => { /* next time */ });
    }
  }

  function destroy() {
    _shelf = null;
    if (_look) _look();
  }

  // The pages of Themes, the third only for whoever accepts what is shared.
  function _tabs() {
    const waits = _admin && _admin.yes ? [['waiting', _admin.count ? `Waiting ${_admin.count}` : 'Waiting']] : [];
    return `<div class="te-tabs themes-tabs" role="group" aria-label="Show">${[['yours', 'Themes'], ['library', 'Library'], ...waits].map(([k, label]) => `<button type="button" data-tab-to="${k}" aria-pressed="${k === _tab}">${label}</button>`).join('')}</div>`;
  }
  async function _askAdmin(el) {
    const user = State.get('user');
    if (!user) { _admin = null; return; }
    if (!_admin || _admin.user !== user.id) _admin = { user: user.id, yes: false, count: 0, asked: ThemeLibrary.isAdmin() };
    const mine = _admin;
    mine.yes = await mine.asked;
    if (!mine.yes) return;
    try { mine.count = (await ThemeLibrary.waiting()).length; } catch { /* the page says so when opened */ }
    const tabs = _admin === mine && el.querySelector('.themes-tabs');
    if (!tabs) return;
    const held = tabs.contains(document.activeElement);
    tabs.outerHTML = _tabs();
    if (held) _toTab(el);
  }
  const _toTab = (el) => el.querySelector(`[data-tab-to="${_tab}"]`)?.focus({ preventScroll: true });

  /* ── The library ────────────────────────────────────────────── */
  async function _load(el, more = false) {
    const had = more && _shelf ? _shelf : null;
    const now = _shelf = { el, tab: _tab, list: had ? had.list : [], before: 0, state: had ? 'more' : 'loading', said: '', away: had ? had.away : [] };
    if (had) _paintMore(el); else _draw(el);
    // The library doesn't wait for what the user shared.
    if (!had && _tab === 'library') now.asked = ThemeLibrary.away().then((rows) => { now.away = rows; const box = _shelf === now && el.querySelector('.themes-away'); if (box) box.innerHTML = _awayRows(); }, () => { /* next time */ });
    try {
      if (_tab === 'waiting') {
        const all = await ThemeLibrary.waiting();
        now.away = all.filter(r => r.unreadable);
        now.list = all.filter(r => !r.unreadable);
      } else {
        const next = await ThemeLibrary.page(_query, had ? had.before : 0);
        now.list = now.list.concat(next.list);
        now.before = next.before;
      }
      now.state = 'here';
    } catch (err) {
      now.state = 'failed';
      now.said = err.message;
      if (had) now.before = had.before;
    }
    if (_shelf !== now) return;
    if (_tab === 'waiting' && now.state === 'here' && _admin) _admin.count = now.list.length + now.away.length;
    now.list.forEach(e => { const f = e.built.ownFonts['--font-h']; if (f) Font.load(f).catch(() => { /* its fallback stands in */ }); });
    const from = had ? had.list.length : -1;
    _draw(el);
    // Asked for more: the keyboard goes on to the first of them.
    if (from >= 0 && now.list[from]) el.querySelector(`[data-theme-card="${now.list[from].built.id}"] button`)?.focus({ preventScroll: true });
  }
  const _entry = (id) => (_shelf && _shelf.list.find(e => e.built.id === id)) || null;

  // Under the library's cards: what there is to say, and the next ones.
  function _shelfEnd() {
    if (!_shelf) return '';
    const { state, list, before, said, away } = _shelf;
    const say = state === 'loading' ? 'Getting the themes…' : state === 'failed' ? said : list.length ? ''
      : _query.trim() ? `No theme matches \u201c${_query.trim()}\u201d.` : _tab === 'waiting' ? (away.length ? '' : 'No themes are waiting.') : 'No themes here yet. Yours could be the first.';
    const btn = state === 'failed' ? '<button type="button" class="te-pill" data-shelf="again">Try again</button>'
      : before ? `<button type="button" class="te-pill" data-shelf="more"${state === 'more' ? ' disabled' : ''}>${state === 'more' ? 'Getting more…' : 'Show more'}</button>` : '';
    return `<p class="themes-none" role="status"${say ? '' : ' hidden'}>${_esc(say)}</p>${btn}`;
  }
  function _paintMore(el) { const end = el.querySelector('.themes-end'); if (end) end.innerHTML = _shelfEnd(); }

  // Above them: what the user shared and has no theme for here. The Theme
  // Editor, where the rest are taken out, can't open these. Above those that
  // wait: any that is no theme the app can show.
  function _awayRows() {
    const rows = (_shelf && _shelf.away) || [];
    const row = ({ id, name, no, state, note, by, unreadable }) => {
      if (unreadable) return `<li><p>${_esc(name)}${by ? ` <small>by ${_esc(by)}</small>` : ''}</p><button type="button" class="te-pill" data-away="${_attr(id)}" aria-label="Decline ${_attr(name)}">Decline</button></li>`;
      const say = no ? 'Take it out' : state === 'waiting' ? 'Take it back' : 'Forget it';
      return `<li><p>${_esc(name)} <small>${no ? '#' + no : state === 'waiting' ? 'Waiting' : `Not accepted${note ? `: ${_esc(note)}` : ''}`}</small></p><button type="button" class="te-pill" data-away="${_attr(id)}" aria-label="${say}, ${_attr(name)}">${say}</button></li>`;
    };
    return rows.length ? `<h2>${_tab === 'waiting' ? 'Can\'t be shown' : 'Yours, not on this device'}</h2><ul>${rows.map(row).join('')}</ul>` : '';
  }
  // Chrome lets go of a button while it is disabled: the keyboard is given back.
  const _hold = (b) => { if (document.activeElement === document.body) b.focus({ preventScroll: true }); };
  async function _takeOut(el, b) {
    const now = _shelf, row = now && now.away.find(r => r.id === b.dataset.away);
    if (!row) return;
    if (row.no && !await Confirm.ask({ title: `Take #${row.no} out of the library?`, message: 'Its number goes with it. People who added it keep their copy.', confirm: 'Take it out', danger: true })) return;
    b.disabled = true;
    try { await (row.unreadable ? ThemeLibrary.decide(row, false, 'It could not be read') : ThemeLibrary.unshare(row.id)); } catch (err) {
      b.disabled = false;
      _hold(b);
      Notify.toast('Nothing changed', err.message);
      return;
    }
    if (_shelf !== now) return;
    await _load(el);
    await (_shelf && _shelf.asked);
    // The button is gone: the keyboard goes to the next one.
    (el.querySelector('[data-away]') || el.querySelector(`[data-tab-to="${_tab}"]`))?.focus({ preventScroll: true });
  }

  function _draw(el) {
    const slot = typeof Router !== 'undefined' && Router.headActions ? Router.headActions() : null;
    if (slot) slot.innerHTML = _renderViewBar();

    // Each tab is a page of its own: the keyboard stays on the one pressed.
    const held = _pressed === _tab || el.querySelector('.themes-tabs')?.contains(document.activeElement);
    _pressed = '';

    const current = _current();
    const shared = _tab !== 'yours';
    const all = shared ? (_shelf ? _shelf.list : []).map(e => e.built) : _themes();
    const deck = shared ? all : ORDER.concat(all.map(t => t.id).filter(id => !ORDER.includes(id))).map(id => all.find(t => t.id === id)).filter(Boolean);
    const themes = `<div class="${{ card: 'tcg-deck', grid: 'tcg-grid', list: 'intg-list-container' }[_view]} themes-grid" role="group" aria-label="Themes">
          ${deck.map(t => _renderCard(t, shared ? _isOn(t) : t.id === current)).join('')}
        </div>`;
    const step = (way, label) => `<button type="button" class="tcg-turn" data-turn="${way}" aria-label="${label}">${Utils.icon(way < 0 ? 'chevron-left' : 'chevron-right')}</button>`;

    el.innerHTML = `
      <div class="themes-wrap">
        ${_tabs()}
        ${shared ? `<div class="themes-away">${_awayRows()}</div>` : ''}
        ${!deck.length ? '' : _view === 'card' ? `<div class="tcg-one">${themes}${step(-1, 'Previous theme')}${step(1, 'Next theme')}</div>` : themes}
        ${shared ? `<div class="themes-end">${_shelfEnd()}</div>` : '<p class="themes-none" role="status" hidden></p>'}
      </div>`;

    _bind(el, slot);
    if (held) _toTab(el);
  }

  // Whether the user's copy of one of the library's is the theme in use.
  function _isOn(t) {
    const copy = t.no && ThemeLibrary.mine(t.no);
    return !!copy && copy.id === _current();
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
    return [['By', t.by], ['Voice', t.voice && t.voice.label], ['Font', font === 'inherit' ? '' : font]].filter(([, v]) => v);
  }

  // What a card can carry in place of the sun or moon.
  const MARKS = CustomThemes.MARKS;
  function emblem(t, key) {
    return !key || key === 'tone' ? _toneIcon(t) : MARKS[key]
      ? `<svg class="icon theme-tone" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${MARKS[key]}"/></svg>` : '';
  }

  // The number on its card, the theme's own for good (`no` in Theme.THEMES).
  function _no(t) {
    if (t.custom && !t.no) return t.shared ? 'New' : 'Custom';
    return t.no ? '#' + String(t.no).padStart(3, '0') : '';
  }

  // Its colors, as a row of stones: five at most, none twice.
  function _stones(t) {
    const c = (t.data && t.data.colors) || {};
    const all = [...(t.preview || []), c['--accent2'], c['--text']].filter(v => /^#[0-9a-f]{3,8}$/i.test(v || '')).map(v => v.toLowerCase());
    return [...new Set(all)].slice(0, 5);
  }

  function _pills(t) {
    if (t.no && t.by) return [`#${t.no} by ${t.by}`];
    if (t.shared) return [`by ${t.by}`];
    const voice = t.voice && t.voice.label ? `Voice: ${t.voice.label}` : '';
    const auto = _followsSystem() && Theme.pairOf && Theme.pairOf(t.id) ? 'Matches your system' : '';
    return [auto, voice].filter(Boolean);
  }

  function _action(t, inUse) {
    const name = displayName(t);
    if (t.shared) {
      const look = `<button type="button" class="themes-change" data-look="${_attr(t.id)}" aria-haspopup="dialog" aria-label="Look at ${_attr(name)}">Look</button>`;
      return look + (t.no && _tab === 'library' ? _getIt(t, inUse) : '');
    }
    const edit = t.custom ? `<a class="themes-change" href="#/theme-editor/${_attr(t.id)}" aria-label="Edit ${_attr(name)}">Edit</a>` : '';
    return edit + (inUse
      ? `<button type="button" class="themes-use themes-in-use" data-theme-id="${_attr(t.id)}" aria-label="${_attr(name)}, in use. Open voice">In use</button>`
      : `<button type="button" class="themes-use" data-theme-id="${_attr(t.id)}" aria-label="Use ${_attr(name)}">Use</button>`);
  }

  // Add for one of the library's; Use once it is among the user's own.
  function _getIt(t, inUse = _isOn(t)) {
    const copy = ThemeLibrary.mine(t.no), name = _attr(t.name);
    return !copy ? `<button type="button" class="themes-use" data-add="${_attr(t.id)}" aria-label="Add ${name}">Add</button>`
      : `<button type="button" class="themes-use${inUse ? ' themes-in-use' : ''}" data-theme-id="${_attr(copy.id)}" aria-label="${inUse ? `${name}, in use. Open voice` : `Use ${name}`}">${inUse ? 'In use' : 'Use'}</button>`;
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
    const text = own.ink || (own.inside ? CustomThemes.readable(c.text, plate) : c.text);
    // On a title bar or a words box of another color, the writing may have to turn.
    const on = (ground) => own.ink || CustomThemes.readable(text, ground);
    const picked = [['--c-frame', own.frame], ['--c-frame2', own.frame2], ['--c-trim', own.trim], ['--c-bar', own.bar], ['--c-bar-text', own.bar && on(own.bar)], ['--c-tint', own.box], ['--c-box-text', own.box && on(own.box)]]
      .filter(([, v]) => v).map(([k, v]) => `${k}:${v};`).join('');
    const marks = [['data-frame', own.pattern], ['data-foil', own.foil], ['data-shine', own.shine], ['data-scene', own.scene], ['data-title', own.title], ['data-edge', own.edge], ['data-stones', own.stones], ['data-corners', own.corners], ['data-width', own.width], ['data-two', own.frame2 && 'yes']]
      .filter(([, v]) => v).map(([k, v]) => ` ${k}="${_attr(v)}"`).join('');
    // The foil goes by how light what it lies on is.
    const under = own.foilOn === 'picture' ? (own.picture ? 0 : _hexLum(c.bg)) : own.foilOn === 'frame' ? _hexLum(own.frame || c.accent) : lum;
    const foil = (where) => (own.foilOn || 'card') === where ? `<span class="tcg-foil" data-on="${where}" data-tone="${(under ?? 0) < 0.4 ? 'dark' : 'light'}" aria-hidden="true"></span>` : '';
    const badge = emblem(t, own.emblem);
    const f = _fonts(t);
    const paint = `--c-bg:${plate};--c-art:${c.bg};${picked}--c-text:${text};--c-muted:${c.muted};--c-accent:${c.accent};--c-on:${c.onAccent};--c-font:${f.h}`;
    return `
        <div class="theme-card tcg${inUse ? ' active' : ''}" data-theme-card="${_attr(t.id)}" data-tone="${tone}"${marks} style="${_attr(paint)}">
          <div class="tcg-face"><span class="tcg-step" aria-hidden="true"></span>
            <div class="tcg-head"><span class="tcg-name">${_esc(t.name)}</span>${badge ? `<span class="tcg-gem">${badge}</span>` : ''}</div>
            <div class="tcg-art" data-theme="${_attr(_worn(t))}" data-jv-state="idle" style="${_attr(_vars(t))}" aria-hidden="true">${own.picture ? `<img class="tcg-pic" src="${_attr(own.picture)}" alt="" draggable="false">` : `<div class="tcg-core">${core(t)}</div>`}${foil('picture')}</div>
            <div class="tcg-stones" aria-hidden="true">${_stones(t).map(v => `<span style="background:${_attr(v)}"></span>`).join('')}</div>
            <div class="tcg-text">
              <p class="tcg-desc">${_esc(t.desc || '')}</p>
              ${bare ? '' : `<dl class="tcg-facts">${_facts(t).map(([k, v]) => `<div${k === 'By' ? ' class="is-whole"' : ''}><dt>${k}</dt><dd>${_esc(v)}</dd></div>`).join('')}</dl>${own.line ? `<p class="tcg-line">${_esc(own.line)}</p>` : ''}`}
            </div>
            ${bare ? '' : `<div class="tcg-foot">
              <span class="tcg-no"><span class="tcg-seal" aria-hidden="true"><svg>${CustomThemes.logoArt(t.logo)}</svg></span>${_no(t)}</span>
              <span class="themes-acts">${_action(t, inUse)}</span>
            </div>`}
            ${foil('card')}${foil('frame')}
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
          <input type="text" class="search-input" id="themes-search" placeholder="${_tab === 'library' ? 'Search the library' : 'Search themes'}" aria-label="${_tab === 'library' ? 'Search the library' : 'Search themes'}" autocomplete="off" spellcheck="false" value="${_attr(_query)}">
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
    const said = [displayName(t), _no(t), t.desc, (t.card && t.card.line) || '', ..._facts(t).map(f => f[1]), isDark(t) ? 'dark' : 'light'].join(' ').toLowerCase();
    return words.every(w => said.includes(w));
  }

  // The cards stay as drawn, their cores running: those that don't match are hidden.
  function _filter(wrap) {
    if (_tab === 'library' || (_tab === 'waiting' && !(_shelf && _shelf.list.length))) return;
    const words = _query.toLowerCase().split(/\s+/).filter(Boolean);
    const all = _tab === 'waiting' ? _shelf.list.map(e => e.built) : _themes();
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

  // The library is searched where it is kept, a moment after the last key.
  let _typing = 0;
  function _searchLibrary(el) {
    clearTimeout(_typing);
    _typing = setTimeout(() => { if (_shelf && _tab === 'library') _load(el); }, 300);
  }

  /* ── The small app a theme is shown on ───────────────────────── */
  const styles = (vars) => Object.entries(vars).filter(([k, v]) => /^--[\w-]+$/.test(k) && v).map(([k, v]) => `${k}:${v}`).join(';');
  // A made theme's values, for a part of the page to be drawn with.
  function varsOf(t, built = CustomThemes.build(t)) {
    const c = CustomThemes.colors(t);
    return { '--menu-bg': c.menu, '--link': c.link, '--prose': c.text, '--on-accent': c.bg, '--app-surface': c.bg, ...built.data.colors, ...built.data.fonts, '--radius': built.data.radius };
  }

  /* A chat, the voice screen or the card of a theme someone made (`t` as
     CustomThemes keeps it), for the Theme Editor and the library. `hello`
     is a new chat, with the theme's greeting. */
  function stage(box, t, tab, hello = false, built = CustomThemes.build(t)) {
    box.setAttribute('aria-label', { chat: 'A chat in this theme', voice: 'The voice screen in this theme', card: "This theme's card" }[tab]);
    box.dataset.shows = tab;
    if (tab === 'card') {
      // Its buttons are for show; the card itself leans, as it does on Themes.
      box.innerHTML = `<div class="te-card">${card(built)}</div>`;
      box.querySelector('.tcg-foot').setAttribute('inert', '');
      if (built.shared) box.querySelector('.themes-acts').remove();
      fitCores(box);
      return;
    }
    const worn = _attr(styles(varsOf(t, built)));
    if (tab === 'voice') {
      const from = built.reactorFrom, theme = from ? Theme.getTheme(from) : null;
      box.innerHTML = `<div class="te-app te-app-voice" style="${worn}"><div class="tcg-art te-art" data-theme="${from || built.look}" data-jv-state="idle"${theme ? ` style="${_attr(styles({ ...theme.data.colors, ...theme.data.fonts }))}"` : ''}><div class="tcg-core">${core(built, 'te-stage')}</div></div><span class="te-app-talk">${Utils.icon('voice', 'icon-sm')}</span></div>`;
      fitCores(box);
      return;
    }
    // A theme moved over from one of the others speaks as that one does.
    const who = (built.persona && built.persona.name) || 'NICE', ask = (built.copy && built.copy.placeholders && built.copy.placeholders['Ask NICE\u2026']) || 'Ask NICE\u2026';
    const many = (noun) => ((built.nouns && built.nouns[noun]) || ThemeCode.NOUNS[noun])[1];
    box.innerHTML = `
      <div class="te-app${CustomThemes.STARTS.includes(t.base) ? ' is-ours' : ''}" style="${worn}">
        <div class="te-app-side">
          <span class="te-app-nice">${_esc(who)}</span>
          <p>${_esc(many('project'))}</p><span class="te-app-link">Spring launch</span>
          <p>${_esc(many('chat'))}</p><span class="te-app-link is-on">Trip to Lisbon</span><span class="te-app-link">Budget for June</span>
        </div>
        <div class="te-app-chat">
          <svg class="te-app-logo">${CustomThemes.logoArt(built.logo)}</svg>
          ${hello ? `<h3 class="te-app-hello">${_esc(built.greeting || 'Good morning')}</h3>` : `<div class="te-app-me">Plan two days in Lisbon</div>
          <div class="te-app-reply">
            <h3>Two days in Lisbon</h3>
            <p>Start in Alfama, then follow the river west. The <span class="te-app-a">tram map</span> shows every stop.</p>
            <ul><li>Day one: Alfama and the castle</li><li>Day two: Belém and the river</li></ul>
          </div>`}
          <div class="te-app-prompt"><span>${_esc(ask)}</span><i>${Utils.icon('voice', 'icon-sm')}</i></div>
        </div>
      </div>`;
  }

  /* ── Looking at one of the library's ─────────────────────────── */
  // Its chat, voice screen and card, before it is added. Whoever accepts
  // it sees its code and words too, and decides here.
  function _open(el, id) {
    const entry = _entry(id);
    if (!entry) return;
    if (_look) _look();
    const { kept, built, no, by } = entry, waits = _tab === 'waiting', admin = !!(_admin && _admin.yes);
    const back = document.activeElement, box = document.createElement('dialog');
    const tabs = [['chat', 'Chat'], ['voice', 'Voice'], ['card', 'Card'], ...(waits ? [['code', 'Code']] : [])];
    const about = [no ? '#' + no : 'New', by && `by ${by}`].filter(Boolean).join(' ');
    box.className = 'font-picker tl-look';
    box.tabIndex = -1;
    box.setAttribute('aria-labelledby', 'tl-name');
    const report = `mailto:hello@laforgeos.com?subject=${encodeURIComponent(`Theme #${no}`)}`;
    box.innerHTML = `
      <header class="font-head"><h2 id="tl-name">${_esc(kept.name)} <small>${_esc(about)}</small></h2><button type="button" class="font-close" aria-label="Close">${Utils.icon('x', 'icon-sm')}</button></header>
      <div class="te-tabs" role="group" aria-label="Preview">${tabs.map(([k, l]) => `<button type="button" data-tab="${k}" aria-pressed="${k === 'chat'}">${l}</button>`).join('')}</div>
      <style></style>
      <div class="te-stage" role="img"></div>
      <div class="tl-code" tabindex="0" hidden></div>
      <footer class="tl-foot">${waits ? `<input type="text" class="tl-note" maxlength="300" aria-label="Note to its maker" placeholder="Note, if you decline"><span class="tl-decide"><button type="button" class="te-pill" data-do="decline">Decline</button><button type="button" class="te-pill te-go" data-do="accept">Accept</button></span>`
        : `<a class="te-link" href="${_attr(report)}">Report</a>${admin ? '<button type="button" class="te-link" data-do="remove">Take it out</button>' : ''}<span class="themes-acts">${_getIt(built)}</span>`}</footer>`;
    box.querySelector('style').textContent = built.viewCss;
    const view = box.querySelector('.te-stage'), code = box.querySelector('.tl-code');
    const show = (tab) => {
      box.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tab === tab)));
      code.hidden = tab !== 'code';
      view.hidden = tab === 'code';
      if (tab !== 'code') { stage(view, kept, tab, false, built); return; }
      const said = [['Greeting', built.greeting], ['Words on its card', kept.desc], ['Its bottom line', kept.card && kept.card.line]].filter(([, v]) => v);
      const files = [['Styles', kept.css], ['Reactor', kept.drawing], ['Words', kept.words]].filter(([, v]) => v);
      code.innerHTML = said.map(([k, v]) => `<h3>${k}</h3><p>${_esc(v)}</p>`).join('') + files.map(([k, v]) => `<h3>${k}</h3><pre>${_esc(v)}</pre>`).join('') || '<p>Nothing written: only colors, fonts and the card.</p>';
    };
    const close = () => {
      if (_look !== close) return;
      _look = null;
      if (box.open && box.close) box.close();
      box.remove();
      const to = back && back.isConnected ? back : document.querySelector(`[data-look="${id}"]`);
      if (to) to.focus({ preventScroll: true });
    };
    _look = close;
    box.addEventListener('close', close);
    box.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      // The second click of a double was meant for what was there before:
      // the card this window opened over, or Add, whose place Use takes.
      if (e.detail > 1 && (e.target === box || (b && b.dataset.themeId))) return;
      if (e.target === box || (b && b.matches('.font-close'))) { close(); return; }
      if (!b) return;
      if (b.dataset.tab) show(b.dataset.tab);
      else if (b.dataset.add) { if (_add(el, b.dataset.add)) { const acts = box.querySelector('.tl-foot .themes-acts'); acts.innerHTML = _getIt(built); acts.querySelector('button').focus(); } }
      else if (b.dataset.themeId) { close(); _pick(b.dataset.themeId); }
      else if (b.dataset.do) _decide(el, entry, b, box, close);
    });
    Object.values(built.ownFonts).forEach(f => Font.load(f).catch(() => { /* its fallback stands in */ }));
    document.body.appendChild(box);
    show('chat');
    tilt(view);
    if (box.showModal) box.showModal(); else box.setAttribute('open', '');
    box.focus();
  }

  async function _decide(el, entry, b, box, close) {
    const act = b.dataset.do, name = entry.kept.name;
    if (act === 'remove' && !await Confirm.ask({ title: `Take ${name} out of the library?`, message: 'People who added it keep their copy.', confirm: 'Take it out', danger: true })) return;
    const all = [...box.querySelectorAll('[data-do]')];
    all.forEach(x => { x.disabled = true; });
    try {
      const no = act === 'remove' ? await ThemeLibrary.remove(entry.no) : await ThemeLibrary.decide(entry, act === 'accept', (box.querySelector('.tl-note') || {}).value || '');
      Notify.toast(act === 'accept' ? `${name} is #${no}` : act === 'remove' ? `${name} is out of the library` : `${name} was declined`, act === 'accept' ? 'It is in the library now.' : '');
      close();
      if (_shelf && _shelf.el === el) _load(el);
    } catch (err) {
      Notify.toast('Nothing changed', err.message);
      all.forEach(x => { x.disabled = false; });
      _hold(b);
    }
  }

  // A copy among the user's own; its button is Use from there.
  function _add(el, id) {
    const entry = _entry(id), why = entry ? ThemeLibrary.add(entry) : 'gone';
    if (why) {
      Notify.toast('Not added', why === 'many' ? 'You have 50 themes, the most there can be. Delete one to make room.' : 'This device has no room left. Clear some space and try again.');
      return false;
    }
    const acts = el.querySelector(`[data-theme-card="${id}"] .themes-acts`);
    if (acts) { acts.innerHTML = _action(entry.built, false); acts.querySelector('.themes-use').focus({ preventScroll: true }); }
    return true;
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
      const to = e.target.closest('[data-tab-to]');
      if (to) {
        if (to.dataset.tabTo === _tab) return;
        _pressed = document.activeElement === to ? to.dataset.tabTo : '';
        Router.navigate('#/themes' + (to.dataset.tabTo === 'yours' ? '' : '/' + to.dataset.tabTo));
        return;
      }
      const shelf = e.target.closest('[data-shelf]');
      if (shelf) { _load(el, shelf.dataset.shelf === 'more'); return; }
      const away = e.target.closest('[data-away]');
      if (away) { _takeOut(el, away); return; }
      const look = e.target.closest('[data-look]'), add = e.target.closest('[data-add]');
      if (look) { _open(el, look.dataset.look); return; }
      if (add) { _add(el, add.dataset.add); return; }
      if (e.target.closest('.themes-change')) return;
      // Anywhere on a card picks it, as its button does; a row has only the button.
      const card = e.target.closest('.tcg[data-theme-card]');
      const use = e.target.closest('.themes-use[data-theme-id]');
      if (use && e.detail > 1) return; // of a double click on Add
      if (card && !use && deck && deck.bring(card)) return;
      // One of the library's is looked at first.
      if (card && !use && _tab !== 'yours') { _open(el, card.dataset.themeCard); return; }
      if (use || card) _pick(use ? use.dataset.themeId : card.dataset.themeCard);
    });
    tilt(wrap);
    fitCores(wrap);
    _filter(wrap);
    if (deck) deck.open(_current());
    head?.querySelector('#themes-search')?.addEventListener('input', (e) => {
      _query = e.target.value;
      if (_tab === 'library') { _searchLibrary(el); return; }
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

  return { title, render, destroy, isDark, displayName, card, core, emblem, fitCores, tilt, stage, styles, varsOf };
})();
