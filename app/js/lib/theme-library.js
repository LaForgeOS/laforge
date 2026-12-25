/* ═══════════════════════════════════════════════════════════════════
   La Forge — the themes library
   Themes people made and La Forge accepted, for anyone to add. A theme
   sent from the Theme Editor waits until an admin looks at it; accepted,
   it gets a number of its own, for good. The database keeps them and says
   who may do what (library_themes and its functions).

   What comes back was written by strangers, so each theme is read by
   CustomThemes.clean, as one from a file is, before anything is drawn. An
   added theme is a copy on this device: it doesn't change when its maker
   changes theirs.
═══════════════════════════════════════════════════════════════════ */

const ThemeLibrary = (() => {
  const PAGE = 12;   // library_themes_page gives this many
  const BY_MAX = 40;

  const _user = () => (typeof State !== 'undefined' && State.get('user')) || null;
  const signedIn = () => !!_user();

  async function _ask(fn, args, sorry) {
    const c = typeof SB !== 'undefined' && SB.client;
    if (!c) throw new Error(Utils.plainError(new Error('Failed to fetch')));
    const { data, error } = await c.rpc(fn, args);
    if (error) {
      // Only the functions' own sentences are for people to read.
      const theirs = /^(42501|23514|P0002|40001)$/.test(error.code || '') && !/permission denied|violates/i.test(error.message);
      const said = theirs || !error.code ? Utils.plainError(error, sorry) : sorry;
      throw new Error(/[.!?]$/.test(said) ? said : said + '.');
    }
    return data;
  }

  const _line = (v) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, BY_MAX);

  // A row as a theme of the library: { no, by, kept, built }, or null.
  function _entry(row, key) {
    const kept = row && CustomThemes.clean({ ...row.theme, id: 'my-library-' + key, lib: null });
    if (!kept) return null;
    const by = _line(row.made_by), no = Number.isInteger(row.no) ? row.no : 0;
    return { no, by, kept, built: { ...CustomThemes.build(kept), no, by, shared: true } };
  }

  /** Twelve of the library's, newest first: { list, before }, where `before`
   *  asks for the next ones, or is 0 when there are no more. */
  async function page(query = '', before = 0) {
    const rows = await _ask('library_themes_page', { p_query: query.trim().slice(0, 80), p_before: before || null }, 'The library could not be opened. Try again.') || [];
    return { list: rows.map(r => r && _entry(r, r.no)).filter(Boolean), before: rows.length < PAGE ? 0 : rows[rows.length - 1].no };
  }

  /** The user's copy of a theme of the library, or null. */
  const mine = (no) => CustomThemes.list().find(t => t.no === no) || null;

  /** Puts a copy with the user's own. '' when it is there, or why not. */
  function add({ kept, no, by }) {
    if (mine(no)) return '';
    return CustomThemes.save({ ...kept, id: CustomThemes.fresh(kept.base).id, lib: { no, by } });
  }

  /* ── What the user shared ────────────────────────────────────────
     By the theme's id on this device: { state, note, no, by, theme, live }. */
  let _shares = null;  // { user, rows: Promise }
  const _bare = (t) => { const c = CustomThemes.clean({ ...t, id: 'my-same', lib: null }); return c ? JSON.stringify(c) : ''; };
  /** Whether two are the same theme, whatever they are kept as. */
  const same = (a, b) => !!a && !!b && _bare(a) === _bare(b);

  function shares(again = false) {
    const user = _user();
    if (!user) return Promise.resolve({});
    if (!again && _shares && _shares.user === user.id) return _shares.rows;
    const rows = _ask('library_themes_mine', undefined, 'Your shared themes could not be loaded. Try again.').then((data) => {
      const out = Object.fromEntries((data || []).map(r => [r.local_id, { state: r.state, note: _line(r.note) && String(r.note), no: r.no || 0, by: _line(r.made_by), theme: r.theme, live: r.live }]));
      _number(out);
      return out;
    });
    const now = _shares = { user: user.id, rows };
    rows.catch(() => { if (_shares === now) _shares = null; });
    return rows;
  }
  /** What the user shared that has no theme here to take it out from: made on
   *  another device, or deleted while signed out. */
  const away = async () => Object.entries(await shares()).filter(([id]) => !CustomThemes.get(id))
    .map(([id, r]) => ({ id, ...r, name: (CustomThemes.clean({ ...r.theme, id: 'my-same', lib: null }) || { name: 'My theme' }).name }));
  // The user's own that the library has, as they are there, carry its number.
  function _number(rows) {
    Object.entries(rows).forEach(([id, r]) => {
      const t = CustomThemes.get(id);
      if (!t) return;
      const no = r.no && same(t, r.live) ? r.no : 0;
      if (((t.lib && t.lib.no) || 0) === no) return;
      if (no) t.lib = { no, by: r.by }; else delete t.lib;
      CustomThemes.save(t);
    });
  }

  /** Sends one of the user's own. Gives the state it is in. */
  async function share(id, by) {
    const t = CustomThemes.get(id);
    if (!t) throw new Error('Save the theme first.');
    const state = await _ask('library_theme_share', { p_local_id: id, p_theme: CustomThemes.bare(t), p_made_by: by }, 'The theme could not be shared. Try again.');
    _shares = null;
    return state;
  }
  async function unshare(id) {
    await _ask('library_theme_unshare', { p_local_id: id }, 'It could not be taken out. Try again.');
    _shares = null;
    const t = CustomThemes.get(id);
    if (t && t.lib) { delete t.lib; CustomThemes.save(t); }
  }

  /* ── For who looks at them ───────────────────────────────────── */
  async function isAdmin() {
    if (!signedIn()) return false;
    try { return await _ask('is_admin') === true; } catch { return false; }
  }
  /** What waits, oldest first. `at` is which version it is, for decide().
   *  One that is no theme has only a name: { id, at, name, by, unreadable }. */
  async function waiting() {
    const rows = await _ask('library_themes_waiting', undefined, 'The waiting themes could not be loaded. Try again.') || [];
    return rows.filter(Boolean).map((r, i) => ({ ...(_entry(r, 'waiting-' + i) || { unreadable: true, name: _line(r.theme && r.theme.name) || 'No name', by: _line(r.made_by) }), id: r.id, at: r.sent_at }));
  }
  /** Accepts or declines one as it was seen. Gives its number. */
  const decide = ({ id, at }, accept, note = '') => _ask('library_theme_decide', { p_id: id, p_sent_at: at, p_accept: accept, p_note: note }, 'That could not be saved. Try again.');
  const remove = (no, note = '') => _ask('library_theme_remove', { p_no: no, p_note: note }, 'It could not be taken out. Try again.');

  return { BY_MAX, signedIn, page, mine, add, shares, away, same, share, unshare, isAdmin, waiting, decide, remove };
})();
