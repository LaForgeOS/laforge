/* ═══════════════════════════════════════════════════════════════════
   La Forge — the font picker
   A window over the page with every family of Google Fonts (FontList),
   each name drawn in its own font, a search and a filter by kind. Opened
   by Themes and the Theme Editor through LazyViews, which loads it the
   first time. A pick is fetched, put on by the page that asked, and the
   window stays: trying a few is how a font is chosen.

   A name's sample is the few letters it needs and nothing more (Google's
   &text=), asked for as its row nears the screen, a couple of dozen at a
   time: some 2 KB a font, where a whole one can be 100.
═══════════════════════════════════════════════════════════════════ */

const FontPicker = (() => {
  const KINDS = [['', 'All'], ['sans', 'Sans'], ['serif', 'Serif'], ['display', 'Display'], ['script', 'Script'], ['mono', 'Mono']];
  // What stands in for each kind until its font is here.
  const STANDS = { sans: 'sans-serif', serif: 'serif', display: 'sans-serif', script: 'cursive', mono: 'monospace' };
  const PAGE = 60;   // rows drawn at a time
  const BATCH = 24;  // samples asked for at a time
  const _esc = Utils.esc;
  const _attr = Utils.escAttr;

  let _open = null;  // the window on screen, with all it holds

  const valueOf = (f) => `'${f.name}', ${STANDS[f.kind]}`;
  const _plain = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

  /** The families that match, most used first; those whose name starts
   *  with what was typed come before the rest. */
  function find(query, kind = '') {
    const q = _plain(query);
    const fonts = FontList.all().filter(f => !kind || f.kind === kind);
    if (!q) return fonts;
    const at = fonts.map(f => [f, _plain(f.name).indexOf(q)]).filter(([, i]) => i >= 0);
    return at.filter(([, i]) => i === 0).concat(at.filter(([, i]) => i > 0)).map(([f]) => f);
  }

  /** The stylesheet with these names' samples. */
  function sampleUrl(names) {
    const letters = [...new Set(names.join(''))].sort().join('');
    return `https://fonts.googleapis.com/css?family=${names.map(encodeURIComponent).join('%7C')}&text=${encodeURIComponent(letters)}&display=block`;
  }

  /* ── The rows ────────────────────────────────────────────────── */
  function _row(value, label, own) {
    const on = value === _open.value;
    return `<button type="button" class="font-row" data-value="${_attr(value)}" aria-pressed="${on}">
        <span class="font-row-name${own ? '' : ' is-waiting'}"${own ? '' : ` data-sample="${_attr(label)}" style="font-family:${_attr(value)} !important"`}>${_esc(label)}</span>
        ${Utils.icon('check', 'icon-sm')}
      </button>`;
  }

  function _draw() {
    const o = _open;
    o.found = find(o.query, o.kind);
    o.shown = 0;
    o.list.scrollTop = 0;
    const bare = !o.query && !o.kind;
    o.list.innerHTML = bare && o.own ? _row(o.own.value, o.own.label, true) : '';
    // The one in use, where it can be found again.
    if (bare) o.found = o.found.filter(f => valueOf(f) === o.value).concat(o.found.filter(f => valueOf(f) !== o.value));
    if (!o.found.length) o.list.innerHTML = `<p class="font-none">No font matches “${_esc(o.query.trim())}”.</p>`;
    _more();
  }

  function _more() {
    const o = _open;
    const next = o.found.slice(o.shown, o.shown + PAGE);
    if (!next.length) return;
    o.shown += next.length;
    const from = o.list.children.length;
    o.list.insertAdjacentHTML('beforeend', next.map(f => _row(valueOf(f), f.name)).join(''));
    [...o.list.children].slice(from).forEach(row => {
      if (o.near) o.near.observe(row);
      else row.querySelector('.font-row-name').classList.remove('is-waiting');
    });
  }

  /* ── The samples ─────────────────────────────────────────────── */
  const _ready = (names) => _open && _open.list.querySelectorAll('.is-waiting').forEach(el => {
    if (names.includes(el.dataset.sample)) el.classList.remove('is-waiting');
  });

  function _want(name) {
    const o = _open;
    if (o.have.has(name)) { if (o.have.get(name)) _ready([name]); return; }
    o.have.set(name, false);
    o.queue.push(name);
    if (!o.timer) o.timer = setTimeout(_fetchSamples, 60);
  }

  function _fetchSamples() {
    const o = _open;
    if (!o) return;
    o.timer = 0;
    while (o.queue.length) {
      const names = o.queue.splice(0, BATCH);
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = sampleUrl(names);
      const done = (name) => { o.have.set(name, true); if (_open === o) _ready([name]); };
      link.onload = () => names.forEach(name => {
        const file = document.fonts && document.fonts.load ? document.fonts.load(`20px '${name}'`, name) : Promise.resolve();
        file.catch(() => {}).then(() => done(name));
      });
      // Offline: the names still read, in a plain font.
      link.onerror = () => names.forEach(done);
      // First in the head, so a whole font there wins over its own sample.
      document.head.prepend(link);
      o.links.push(link);
    }
  }

  /* ── Picking ─────────────────────────────────────────────────── */
  async function _pick(row) {
    const o = _open;
    const value = row.dataset.value;
    const mine = o.picking = {};
    o.list.querySelectorAll('.font-row.is-loading').forEach(r => r.classList.remove('is-loading'));
    // Fetched before it goes on, so the page changes once and all of it.
    if (value !== (o.own && o.own.value)) {
      row.classList.add('is-loading');
      try { await Font.load(value); } catch {
        row.classList.remove('is-loading');
        if (_open === o && o.picking === mine) o.said.textContent = `${Font.name(value)} could not be loaded. Check your connection and try again.`;
        return;
      }
      row.classList.remove('is-loading');
    }
    // Another was picked, or the window closed, while this one came.
    if (_open !== o || o.picking !== mine) return;
    o.said.textContent = '';
    o.value = value;
    o.list.querySelectorAll('.font-row').forEach(r => r.setAttribute('aria-pressed', String(r.dataset.value === value)));
    o.onPick(value);
  }

  function close() {
    const o = _open;
    if (!o) return;
    _open = null;
    clearTimeout(o.timer);
    if (o.near) o.near.disconnect();
    window.removeEventListener('hashchange', close);
    if (o.el.open && o.el.close) o.el.close();
    o.el.remove();
    o.links.forEach(l => l.remove());
    if (o.back && o.back.isConnected) o.back.focus({ preventScroll: true });
  }

  /**
   * Opens the window.
   * @param {object} opts
   * @param {string} opts.title    what the font is for: 'Font', 'Heading font'
   * @param {string} opts.value    the font in use, as Font.parse gives it
   * @param {{value:string,label:string}} [opts.own]  the choice above the list that is no web font
   * @param {function(string)} opts.onPick  puts a font on; called for each pick
   */
  function open({ title, value, own = null, onPick }) {
    close();
    const el = document.createElement('dialog');
    el.className = 'font-picker';
    el.tabIndex = -1;
    el.setAttribute('aria-label', title);
    el.innerHTML = `
      <header class="font-head"><h2>${_esc(title)}</h2><button type="button" class="font-close" aria-label="Close">${Utils.icon('x', 'icon-sm')}</button></header>
      <label class="font-search">${Utils.icon('search', 'icon-sm')}<input type="search" placeholder="Search fonts" aria-label="Search fonts" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"></label>
      <div class="font-kinds" role="group" aria-label="Kind">${KINDS.map(([k, label]) => `<button type="button" data-kind="${k}" aria-pressed="${!k}">${label}</button>`).join('')}</div>
      <p class="font-said" role="status"></p>
      <div class="font-list" role="group" aria-label="Fonts"></div>`;
    const list = el.querySelector('.font-list');
    _open = { el, list, said: el.querySelector('.font-said'), value, own, onPick, query: '', kind: '', found: [], shown: 0,
      have: new Map(), queue: [], links: [], timer: 0, near: null, picking: null, back: document.activeElement };
    const o = _open;
    if (typeof IntersectionObserver === 'function') {
      o.near = new IntersectionObserver((seen) => seen.forEach(s => {
        if (!s.isIntersecting || _open !== o) return;
        o.near.unobserve(s.target);
        _want(s.target.querySelector('.font-row-name').dataset.sample);
      }), { root: list, rootMargin: '300px 0px' });
    }

    const input = el.querySelector('input');
    input.addEventListener('input', () => { o.query = input.value; _draw(); });
    list.addEventListener('scroll', () => {
      if (list.scrollTop + list.clientHeight > list.scrollHeight - 800) _more();
    }, { passive: true });
    el.addEventListener('click', (e) => {
      // The dialog itself is what is pressed outside its box.
      if (e.target === el || e.target.closest('.font-close')) { close(); return; }
      const kind = e.target.closest('[data-kind]');
      if (kind) {
        o.kind = kind.dataset.kind;
        el.querySelectorAll('[data-kind]').forEach(b => b.setAttribute('aria-pressed', String(b === kind)));
        _draw();
        return;
      }
      const row = e.target.closest('.font-row');
      if (row) _pick(row);
    });
    // Down from the search into the list, and along it.
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const row = e.target.closest('.font-row');
      if (!row && e.target !== input) return;
      const to = row ? (e.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling || input)
        : e.key === 'ArrowDown' ? list.querySelector('.font-row') : null;
      if (!to) return;
      e.preventDefault();
      to.focus();
    });
    el.addEventListener('close', () => { if (_open === o) close(); });
    window.addEventListener('hashchange', close);

    document.body.appendChild(el);
    if (el.showModal) el.showModal(); else el.setAttribute('open', '');
    _draw();
    // On a touch screen the keyboard would cover the list before it is seen.
    const touch = window.matchMedia && window.matchMedia('(hover:none) and (pointer:coarse)').matches;
    (touch ? el : input).focus();
  }

  return { open, close, find, valueOf, sampleUrl };
})();
