/* ═══════════════════════════════════════════════════════════════════
   La Forge — the themes people make
   Ours (Theme.THEMES) are never changed. A theme made in the Theme Editor
   starts as a copy of La Forge, light or dark, and keeps only what was
   changed: a few colors, two fonts, the corners, a logo, a reactor, a voice,
   how its card looks, and what was written on the editor's Code side.
   build() lays those over the theme it came from and gives an entry like
   the ones in Theme.THEMES, so the rest of the app needn't know which of
   the two it has. Kept on this device (Utils.KEYS.myThemes).

   Everything read back is checked value by value: it may come from an
   file someone else made. Only hex colors, font names, sizes, names from
   our own lists and a picture held in the file itself get through, never
   an address to load something from. The code is kept as it was written
   and only ever shown in the editor: what the app uses is what ThemeCode
   read in it.
═══════════════════════════════════════════════════════════════════ */

const CustomThemes = (() => {
  const KEY = Utils.KEYS.myThemes;
  const TRIAL = Utils.KEYS.themeTrial;
  const MAX = 50, NAME_MAX = 40, DESC_MAX = 120, LINE_MAX = 40, RADIUS_MAX = 24;
  // What a new theme can start from: La Forge, light and dark.
  const STARTS = ['nice', 'nice-dark'];
  // The reactors on offer, by the theme each is from. 'nice' is La Forge's.
  const REACTORS = ['nice', 'office', 'hal-9000', 'grid', 'matrix', 'lcars', 'jarvis', 'cyberpunk', 'rx-78-2', '16bit'];
  // The one drawn on the Code side.
  const OWN = 'own';
  // What can be picked for a card, one list to each part. The first of a
  // list is what a card has until another is picked.
  const FRAMES = [['brushed', 'Brushed'], ['plain', 'Plain'], ['rings', 'Rings'], ['ruled', 'Ruled'], ['dots', 'Dots'], ['grid', 'Grid'],
    ['weave', 'Weave'], ['bands', 'Bands'], ['rays', 'Rays'], ['stripes', 'Stripes'], ['panels', 'Panels'], ['checks', 'Checks'],
    ['honeycomb', 'Honeycomb'], ['scales', 'Scales'], ['waves', 'Waves'], ['zigzag', 'Zigzag'], ['diamonds', 'Diamonds'], ['triangles', 'Triangles'],
    ['cubes', 'Cubes'], ['bricks', 'Bricks'], ['crosses', 'Crosses'], ['stars', 'Stars'], ['confetti', 'Confetti'], ['circuit', 'Circuit'],
    ['contours', 'Contours'], ['camo', 'Camo'], ['carbon', 'Carbon'], ['sunburst', 'Sunburst'], ['pinstripe', 'Pinstripe'], ['leaves', 'Leaves']];
  const FOILS = [['color', 'Accent'], ['rainbow', 'Rainbow'], ['gold', 'Gold'], ['silver', 'Silver'], ['rose', 'Rose gold'], ['ice', 'Ice'],
    ['aurora', 'Aurora'], ['sunset', 'Sunset'], ['prism', 'Prism'], ['sparkle', 'Sparkle'], ['galaxy', 'Galaxy'], ['none', 'None']];
  const CARD = {
    pattern: FRAMES,
    foil: FOILS,
    foilOn: [['card', 'Card'], ['picture', 'Picture'], ['frame', 'Frame']],
    shine: [['soft', 'Soft'], ['bright', 'Bright']],
    scene: [['plain', 'Plain'], ['grid', 'Grid'], ['stars', 'Stars'], ['rays', 'Rays'], ['rings', 'Rings'], ['dots', 'Dots'],
      ['horizon', 'Horizon'], ['honeycomb', 'Honeycomb'], ['lines', 'Lines'], ['dusk', 'Dusk'], ['waves', 'Waves'], ['spotlight', 'Spotlight']],
    emblem: [['tone', 'Sun or moon'], ['star', 'Star'], ['heart', 'Heart'], ['bolt', 'Bolt'], ['flame', 'Flame'], ['leaf', 'Leaf'],
      ['gem', 'Gem'], ['crown', 'Crown'], ['drop', 'Drop'], ['note', 'Note'], ['snow', 'Snowflake'], ['none', 'None']],
    title: [['left', 'Left'], ['center', 'Center']],
    edge: [['corners', 'Corners'], ['line', 'Line'], ['double', 'Double'], ['none', 'None']],
    stones: [['diamond', 'Diamond'], ['round', 'Round'], ['square', 'Square'], ['none', 'None']],
    corners: [['round', 'Round'], ['rounder', 'Rounder'], ['square', 'Square']],
    width: [['medium', 'Medium'], ['thin', 'Thin'], ['wide', 'Wide']],
  };
  // Its colors. The first three are always shown in the editor.
  const CARD_COLORS = [{ key: 'frame', label: 'Frame' }, { key: 'frame2', label: 'Frame, second' }, { key: 'inside', label: 'Inside' },
    { key: 'bar', label: 'Title bar', more: true }, { key: 'box', label: 'Words box', more: true }, { key: 'ink', label: 'Writing', more: true }, { key: 'trim', label: 'Lines and gems', more: true }];
  // Pairs of frame colors to pick at once.
  const FINISHES = [['Gold', '#f5d27a', '#b07a1e'], ['Silver', '#e8ecf1', '#8b95a3'], ['Bronze', '#e0a872', '#7c4a21'], ['Rose gold', '#f3c1b0', '#b76e79'],
    ['Emerald', '#6ee7a8', '#0b7a4b'], ['Sapphire', '#7db5ff', '#1b3fa8'], ['Ruby', '#ff8a8a', '#a3122b'], ['Amethyst', '#d0a5ff', '#5f2bb0'],
    ['Ocean', '#5ff0e0', '#0a5f8a'], ['Sunset', '#ffb25e', '#e0336b'], ['Candy', '#ff9ad5', '#7a6bff'], ['Midnight', '#5a6785', '#10131f']];
  // A card's picture is kept inside the theme, so it is small (Theme Editor).
  const PICTURE_MAX = 120000;
  // Small drawings, for a card's emblem and for a theme's logo.
  const MARKS = {
    star: 'M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9z',
    heart: 'M12 20.5C5 15.6 2.8 12.2 2.8 8.9 2.8 6 5 4 7.4 4c1.9 0 3.6 1 4.6 2.8C13 5 14.7 4 16.6 4 19 4 21.2 6 21.2 8.9c0 3.3-2.2 6.7-9.2 11.6z',
    bolt: 'M13.5 2.5L5 13.5h5.5l-1 8L19 10h-5.8z',
    flame: 'M12 2.5c.6 3.6 5.8 6 5.8 11.2a5.8 5.8 0 0 1-11.6 0c0-2.2 1-3.9 2.3-5.2.2 1.5.9 2.4 1.8 2.8C9.9 8 10.3 4.6 12 2.5z',
    leaf: 'M5.3 18C13 20.5 20.5 15 20.5 3.5 10 3.5 4.5 8 4.5 14.5c0 1.3.3 2.5.8 3.5L3 21M5.3 18C8 13.5 11 11 15 9',
    gem: 'M7 4h10l4 5.5-9 11-9-11zM3 9.5h18M9 9.5l3 11 3-11',
    crown: 'M3.5 18.5h17L21.5 7l-5.2 4L12 4.5 7.7 11 2.5 7z',
    drop: 'M12 3c3.5 4.5 6 7.5 6 11a6 6 0 0 1-12 0c0-3.5 2.5-6.5 6-11z',
    note: 'M9 18V5.5l10-2V16M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM19 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
    snow: 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5',
  };
  const _markOf = (k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(MARKS, k);
  // A theme's logo: one of those by its name, or a picture held in the theme.
  const LOGO_MAX = 28000;
  const LOGOS = CARD.emblem.filter(([k]) => _markOf(k));
  // Every color that can be picked, with what the app calls it. The first
  // five are the ones the editor shows; the rest are under More colors.
  const COLORS = [
    { key: 'bg', label: 'Background', from: '--bg', sets: ['--bg', '--app-surface'] },
    { key: 'panel', label: 'Panels', from: '--surface', sets: ['--surface', '--surface2', '--panel-bg', '--prompt-bg'] },
    { key: 'text', label: 'Text', from: '--text', sets: ['--text', '--fg', '--prose'] },
    { key: 'accent', label: 'Accent', from: '--accent', sets: ['--accent', '--accent2', '--on-accent'] },
    { key: 'line', label: 'Lines', from: '--border', sets: ['--border', '--border-hi', '--panel-border'] },
    { key: 'menu', label: 'Menu', from: '--bg2', sets: ['--menu-bg', '--nav-bg', '--bg2', '--bg-alt'], more: true },
    { key: 'quiet', label: 'Quiet text', from: '--text-muted', sets: ['--text-muted', '--text-dim'], more: true },
    { key: 'link', label: 'Links', from: '--link', sets: ['--link'], more: true },
  ];
  // How La Forge's two look on screen, for the fields to start from: its
  // own values are partly see-through, or set in the styles.
  const START_COLORS = {
    nice: { bg: '#eeeeee', panel: '#ffffff', text: '#0a0a0a', accent: '#0a0a0a', line: '#e2e2e2', menu: '#ffffff', quiet: '#525252', link: '#0b5fce' },
    'nice-dark': { bg: '#0a0a0a', panel: '#141414', text: '#fafafa', accent: '#fafafa', line: '#1e1e1e', menu: '#0a0a0a', quiet: '#a3a3a3', link: '#6cb2ff' },
  };
  // What the old Theme Editor could change that has no field here (`extra`).
  const EXTRA = ['--bg', '--bg2', '--surface', '--surface2', '--border', '--border-hi', '--accent', '--accent2', '--text', '--text-muted',
    '--glow', '--glow-hi', '--panel-bg', '--card-radius', '--btn-radius', '--prompt-radius'];

  const _isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const _has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const _ours = (id) => Theme.THEMES.find(t => t.id === id) || null;
  const _isStart = (id) => STARTS.includes(id);

  /* ── Colors ──────────────────────────────────────────────────── */
  /** #rrggbb in small letters, or ''. Takes #rgb too, and no # in front. */
  function hex(value) {
    const m = /^\s*#?([0-9a-f]{3}|[0-9a-f]{6})\s*$/i.exec(String(value == null ? '' : value));
    if (!m) return '';
    return '#' + (m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1]).toLowerCase();
  }
  const _rgb = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const _toHex = (rgb) => '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  // `share` of b in a.
  const _mix = (a, b, share) => { const [x, y] = [_rgb(a), _rgb(b)]; return _toHex(x.map((n, i) => n + (y[i] - n) * share)); };
  const _lum = (h) => {
    const [r, g, b] = _rgb(h).map(c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  /** How far apart two colors are to the eye, from 1 to 21 (WCAG). */
  function contrast(a, b) {
    const [hi, lo] = [_lum(a), _lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }
  const isDark = (h) => _lum(h) < 0.179;
  // A color as it shows over `under`, for a field: see-through ones are laid on it.
  function _shown(value, under) {
    const flat = hex(value);
    if (flat) return flat;
    const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/.exec(String(value || '').trim());
    return m ? _mix(under, _toHex([+m[1], +m[2], +m[3]]), m[4] === undefined ? 1 : Math.min(1, +m[4])) : '';
  }

  /* ── What is kept ────────────────────────────────────────────── */
  const _line = (v, max) => String(typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  // A color there is one that can be told to be readable (problem), so not a
  // name for one, nor a see-through page.
  const _safeExtra = (k, v) => typeof v === 'string' && v.length <= 120 && /^[#\w\s.,%()-]+$/.test(v) && !/url|image|var|env|attr|expression/i.test(v)
    && (/radius$|^--glow/.test(k) || !!(k === '--bg' ? hex(v) : _shown(v, '#000000')));

  function _card(raw) {
    if (!_isObj(raw)) return null;
    const c = {}, one = (list, v) => list.slice(1).some(([k]) => k === v);
    CARD_COLORS.forEach(({ key }) => { const h = _has(raw, key) ? hex(raw[key]) : ''; if (h) c[key] = h; });
    Object.entries(CARD).forEach(([k, list]) => { if (one(list, raw[k])) c[k] = raw[k]; });
    const line = _line(raw.line, LINE_MAX);
    if (line) c.line = line;
    if (typeof raw.picture === 'string' && raw.picture.length <= PICTURE_MAX && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(raw.picture)) c.picture = raw.picture;
    return Object.keys(c).length ? c : null;
  }

  // A file of the Code side: text, no longer than it may be.
  const _source = (v, max) => typeof v === 'string' && v.trim() && v.length <= max ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '') : '';

  /** A theme with only what may be in one, or null when it isn't one. */
  function clean(raw) {
    if (!_isObj(raw) || !/^my-[a-z0-9-]{3,40}$/.test(raw.id) || !_ours(raw.base)) return null;
    const t = { id: raw.id, name: _line(raw.name, NAME_MAX) || 'My theme', base: raw.base, colors: {}, fonts: {} };
    const desc = _line(raw.desc, DESC_MAX);
    if (desc) t.desc = desc;
    if (_isObj(raw.colors)) COLORS.forEach(({ key }) => { const h = _has(raw.colors, key) ? hex(raw.colors[key]) : ''; if (h) t.colors[key] = h; });
    if (_isObj(raw.fonts)) ['h', 'b'].forEach(k => { const f = Font.parse(raw.fonts[k]); if (f) t.fonts[k] = f; });
    if (Number.isFinite(raw.radius)) t.radius = Math.max(0, Math.min(RADIUS_MAX, Math.round(raw.radius)));
    Object.entries(ThemeCode.MAX).forEach(([k, max]) => { const s = _source(raw[k], max); if (s) t[k] = s; });
    if (REACTORS.includes(raw.reactor) || (raw.reactor === OWN && t.drawing)) t.reactor = raw.reactor;
    if (typeof raw.voice === 'string' && /^[\w][\w .'-]{0,59}$/.test(raw.voice)) t.voice = raw.voice;
    // Added from the library, or accepted there, and not changed since: its number and maker.
    if (_isObj(raw.lib) && Number.isInteger(raw.lib.no) && raw.lib.no > 0) t.lib = { no: raw.lib.no, by: _line(raw.lib.by, NAME_MAX) };
    if (typeof raw.logo === 'string' && (_markOf(raw.logo) || (raw.logo.length <= LOGO_MAX && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(raw.logo)))) t.logo = raw.logo;
    const card = _card(raw.card);
    if (card) t.card = card;
    if (_isObj(raw.extra)) {
      const picked = COLORS.flatMap(c => t.colors[c.key] ? c.sets : []); // in their place
      const extra = Object.fromEntries(EXTRA.filter(k => _has(raw.extra, k) && !picked.includes(k) && _safeExtra(k, raw.extra[k])).map(k => [k, raw.extra[k].trim()]));
      if (Object.keys(extra).length) t.extra = extra;
    }
    return t;
  }

  let _seen = null;  // { raw, kept, built }: the storage as last read
  function _read() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch { /* storage blocked: none */ }
    if (_seen && _seen.raw === raw) return _seen;
    let list = [];
    try { list = JSON.parse(raw || '[]'); } catch { /* not ours to read */ }
    const ids = new Set();
    const kept = (Array.isArray(list) ? list : []).map(clean).filter(t => t && !ids.has(t.id) && ids.add(t.id)).slice(0, MAX);
    _seen = { raw, kept, built: kept.map(build) };
    return _seen;
  }
  // False when it can't be written: the device is out of room.
  function _write(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { return false; }
    return true;
  }

  /** Every theme made here, as the app takes a theme, in the order made. */
  function list() { return _read().built; }
  /** One as it is kept, to edit: a copy. Null when there is none. */
  function get(id) {
    const t = _read().kept.find(x => x.id === id);
    return t ? copy(t) : null;
  }
  const copy = (t) => JSON.parse(JSON.stringify(t));

  /** A new one, named apart from those kept and from the names `taken`. */
  function fresh(base, taken = []) {
    return { id: _newId(), name: _newName('My theme', taken), base: _isStart(base) ? base : 'nice-dark', colors: {}, fonts: {} };
  }
  const _newId = () => 'my-' + Array.from({ length: 10 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
  // The name, or with a number after it when there is one called that.
  function _newName(wish, taken = []) {
    const names = new Set([..._read().kept.map(t => t.name), ...taken]);
    let name = wish;
    for (let n = 2; names.has(name); n++) name = `${wish.slice(0, NAME_MAX - 3)} ${n}`;
    return name;
  }

  /* ── As a file ───────────────────────────────────────────────── */
  // Without what is only so on this device.
  function bare(theme) {
    const { id, lib, ...t } = clean(theme);
    return t;
  }
  /** A theme as the text of a file, to keep or to give to someone. */
  function toFile(theme) {
    const t = bare(theme);
    return JSON.stringify({ app: 'La Forge', type: 'theme', version: 1, theme: t }, null, 2);
  }
  /** The theme in a file's text, as one more of the user's own and not kept
   *  yet. Null when there is none in it. */
  function fromFile(text) {
    let raw = null;
    try { raw = JSON.parse(text); } catch { return null; }
    if (!_isObj(raw) || raw.type !== 'theme' || !_isObj(raw.theme)) return null;
    const t = clean({ ...raw.theme, id: _newId(), lib: null });
    if (t) t.name = _newName(t.name);
    return t;
  }

  /** Keeps a theme. '' when it is kept, or why it isn't: 'full' (the
   *  device), 'many' (there are fifty). */
  function save(theme) {
    const t = clean(theme);
    if (!t) return 'full';
    const all = [..._read().kept];
    const at = all.findIndex(x => x.id === t.id);
    if (at < 0 && all.length >= MAX) return 'many';
    if (at < 0) all.push(t); else all[at] = t;
    return _write(all) ? '' : 'full';
  }
  /** Forgets one. If it is on, the theme it was made from goes on. */
  function remove(id) {
    const t = get(id);
    if (!t || !_write(_read().kept.filter(x => x.id !== id))) return false;
    if (Theme.current() === id) Theme.set(t.base);
    return true;
  }

  /** What a backup holds under `key` (DataIO), the themes or what isn't
   *  saved of them, added to what is here: { text, took, left, room }, what
   *  to keep, how many were added, how many didn't fit and how many do. One
   *  this device has stays as it is here. */
  function withBackup(key, text) {
    const read = (t) => { let list = null; try { list = JSON.parse(t || '[]'); } catch { /* none in it */ } return (Array.isArray(list) ? list : []).map(clean).filter(Boolean); };
    const saved = _read().kept, here = key === KEY ? saved : read(localStorage.getItem(key));
    const ids = new Set([...saved, ...here].map(t => t.id));
    const theirs = read(text).filter(t => !ids.has(t.id) && ids.add(t.id));
    // Of what isn't saved the editor keeps the last few: the ones here.
    const all = key === KEY ? [...here, ...theirs].slice(0, MAX) : [...theirs, ...here];
    const took = all.length - here.length;
    return { text: JSON.stringify(all), took, left: theirs.length - took, room: MAX };
  }

  /* ── From what is kept to a theme ────────────────────────────── */
  /** The colors its fields show: the ones picked, and for the rest what the
   *  theme it came from has. The menu and the quiet text follow the
   *  background and the text until they are picked themselves. */
  function colors(t) {
    const own = _ours(t.base).data.colors, extra = t.extra || {}, start = START_COLORS[t.base];
    const at = (key, fall) => {
      const { from } = COLORS.find(c => c.key === key);
      return t.colors[key] || (extra[from] && _shown(extra[from], out.bg || '#000000')) || (start ? start[key] : _shown(own[from], out.bg || '#000000')) || fall;
    };
    const out = {};
    out.bg = at('bg', '#000000');
    ['panel', 'text', 'accent', 'line', 'menu', 'quiet'].forEach(k => { out[k] = at(k, k === 'text' ? '#ffffff' : out.bg); });
    if (start) {
      const dark = isDark(out.bg);
      if (!t.colors.menu && t.colors.bg) out.menu = dark ? out.bg : _mix(out.bg, '#ffffff', 0.6);
      if (!t.colors.quiet && (t.colors.text || t.colors.bg)) out.quiet = _mix(out.text, out.bg, 0.34);
      // Links stay the blue made for that ground, light or dark.
      out.link = t.colors.link || START_COLORS[dark ? 'nice-dark' : 'nice'].link;
    } else out.link = t.colors.link || out.accent;
    return out;
  }

  function _vars(t, c) {
    const picked = t.colors, start = _isStart(t.base);
    const rgba = (h, a) => `rgba(${_rgb(h).join(',')},${a})`;
    const v = { ..._ours(t.base).data.colors };
    if (picked.bg) Object.assign(v, { '--bg': c.bg, '--app-surface': c.bg });
    if (picked.menu || (start && picked.bg)) Object.assign(v, { '--menu-bg': c.menu, '--nav-bg': c.menu, '--bg2': c.menu, '--bg-alt': c.menu });
    if (picked.panel) Object.assign(v, { '--surface': c.panel, '--surface2': _mix(c.panel, c.text, 0.07), '--panel-bg': rgba(c.panel, 0.92), '--prompt-bg': c.panel });
    if (picked.text) Object.assign(v, { '--text': c.text, '--fg': c.text });
    // A reply's ink is a step off the text's.
    if (picked.text || (start && picked.bg)) v['--prose'] = _mix(c.text, c.bg, 0.08);
    if (picked.quiet || (start && (picked.text || picked.bg))) Object.assign(v, { '--text-muted': c.quiet, '--text-dim': _mix(c.quiet, c.bg, 0.35) });
    if (picked.accent) Object.assign(v, { '--accent': c.accent, '--accent2': _mix(c.accent, c.text, 0.2) });
    // The outline of NICE's button is La Forge's own until there is an accent to give it.
    if (picked.accent && start) v['--nice-ring'] = `linear-gradient(${c.accent}, ${c.accent})`;
    // La Forge writes on its accent in the background's color.
    if (picked.accent && !start) v['--on-accent'] = _lum(c.accent) > 0.179 ? '#000000' : '#ffffff';
    if (picked.line) Object.assign(v, { '--border': c.line, '--border-hi': _mix(c.line, c.text, 0.25), '--panel-border': c.line });
    if (picked.link) v['--link'] = c.link;
    return Object.assign(v, t.extra);
  }

  // Each of the code's values as it is in the theme, for var().
  function _named(t, c) {
    const now = { '--radius': (t.radius === undefined ? parseInt(_ours(t.base).data.radius, 10) || 0 : t.radius) + 'px' };
    Object.entries(ThemeCode.VALUES).forEach(([k, v]) => { if (v.key) now[k] = c[v.key]; });
    return now;
  }
  const _onAccent = (t, c) => _isStart(t.base) ? c.bg : _lum(c.accent) > 0.179 ? '#000000' : '#ffffff';

  /* ── The Styles file ─────────────────────────────────────────────
     Its .theme { } says what the Design side does, so each follows the
     other. The rest of it is only there. */
  const _fontOf = (t, k) => t.fonts[k] || Font.parse(_ours(t.base).data.fonts['--font-' + k]) || "'Inter', sans-serif";
  /** The file with the theme's values as they are now. */
  function styles(t) {
    const now = _named(t, colors(t));
    const main = ['bg', 'panel', 'text', 'accent', 'line'];
    const wanted = Object.entries(ThemeCode.VALUES).map(([name, v]) => v.key ? [name, now[name], main.includes(v.key) && !t.css || !!t.colors[v.key]]
      : v.font ? [name, _fontOf(t, v.font), !t.css || !!t.fonts[v.font]] : [name, now[name], !t.css || t.radius !== undefined]);
    return ThemeCode.withValues(t.css || `/* ${t.name.replace(/\*\//g, '')}, from ${_ours(t.base).name}${t.base === 'nice' ? ' light' : t.base.endsWith('-dark') ? ' dark' : ''} */\n.theme {\n}\n`, wanted);
  }
  /** Takes the file as it was typed. A value left out is the base's again,
   *  and one that says what the theme has anyway isn't picked. */
  function setStyles(t, src) {
    const { values } = ThemeCode.styles(src), had = colors(t), drop = [];
    Object.entries(ThemeCode.VALUES).forEach(([name, v]) => {
      const said = values[name];
      if (said && said.value === null) return;
      if (v.key) {
        if (!said) { delete t.colors[v.key]; return; }
        if (said.value === had[v.key]) return;
        t.colors[v.key] = said.value;
        drop.push(...COLORS.find(c => c.key === v.key).sets);
      } else if (v.font) {
        if (!said) delete t.fonts[v.font];
        else if (said.value !== _fontOf(t, v.font)) t.fonts[v.font] = said.value;
      } else if (!said) delete t.radius;
      else if (said.value + 'px' !== _named(t, had)['--radius']) { t.radius = said.value; drop.push('--card-radius', '--btn-radius', '--prompt-radius'); }
    });
    if (t.extra) { drop.forEach(k => { delete t.extra[k]; }); if (!Object.keys(t.extra).length) delete t.extra; }
    t.css = src;
  }

  /** The theme as the app takes one: an entry like those in Theme.THEMES. */
  function build(t) {
    const base = _ours(t.base), start = _isStart(t.base), c = colors(t), now = _named(t, c);
    const css = t.css ? ThemeCode.styles(t.css).rules : [], words = t.words ? ThemeCode.words(t.words) : null;
    const own = {};
    if (t.fonts.h) { own['--font-h'] = t.fonts.h; own['--font-d'] = t.fonts.h; }
    if (t.fonts.b) own['--font-b'] = t.fonts.b;
    // Whose reactor it has: its base's, unless another was picked.
    // The Office's comes in light and dark, and goes by the background.
    const drawn = t.reactor === OWN && t.drawing ? ThemeCode.drawing(t.drawing).html(now) : '';
    let from = drawn || !t.reactor || t.reactor === OWN ? (start ? 'nice' : t.base) : t.reactor;
    if (from === 'office' && isDark(c.bg)) from = 'office-dark';
    const reactor = _ours(from).reactor;
    return {
      id: t.id, custom: true, no: t.lib ? t.lib.no : undefined, by: t.lib ? t.lib.by : '', base: t.base, builtin: false, name: t.name,
      desc: t.desc || `Made from ${base.name}${t.base === 'nice' ? ' light' : t.base.endsWith('-dark') ? ' dark' : ''}.`,
      // Which of our styles it wears. La Forge's two differ in shadows and
      // the like, so a light copy given a dark background wears the dark ones.
      look: start ? (isDark(c.bg) ? 'nice-dark' : 'nice') : t.base,
      persona: words && words.assistant ? { ...base.persona, name: words.assistant } : base.persona, chips: base.chips,
      copy: words && words.assistant ? { ...base.copy, placeholders: { 'Ask NICE\u2026': `Ask ${words.assistant}\u2026`, 'Ask NICE...': `Ask ${words.assistant}...` } } : base.copy,
      greeting: words ? words.greeting : '',
      nouns: words ? words.nouns : null,
      // What its Styles file does to the parts of the app, and of the preview.
      css: css.length ? ThemeCode.css(css, now, 'app') : '',
      viewCss: css.length ? ThemeCode.css(css, now, 'view') : '',
      accent: c.accent, preview: [c.bg, c.accent, c.panel],
      data: { colors: _vars(t, c), fonts: { ...base.data.fonts, ...own }, radius: t.radius === undefined ? base.data.radius : t.radius + 'px' },
      ownFonts: own,
      ownVoice: t.voice || '',
      voice: t.voice ? { provider: 'phonon', voice: t.voice, speed: 1, label: t.voice } : base.voice,
      // Another theme's reactor is drawn under that theme's name and colors.
      reactorFrom: from === (start ? 'nice' : t.base) ? '' : from,
      card: t.card || null,
      logo: t.logo || '',
      reactor: drawn ? { html: () => drawn } : reactor ? { html: () => reactor.html() } : undefined,
    };
  }

  /** What is drawn inside an <svg> for a theme's logo: La Forge's without one. */
  function logoArt(logo) {
    if (_markOf(logo)) return `<svg viewBox="0 0 24 24"><path d="${MARKS[logo]}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    return logo ? `<image href="${Utils.escAttr(logo)}" width="100%" height="100%"/>` : '<use href="#icon-laforge"/>';
  }

  /** The colors of its card as they show: the ones picked, and for the
   *  rest what they come to without. */
  function cardColors(t) {
    const c = colors(t), own = t.card || {}, inside = own.inside || c.bg;
    const frame = own.frame || c.accent;
    return { frame, frame2: own.frame2 || frame, inside, bar: own.bar || _mix(inside, c.accent, 0.26), box: own.box || _mix(inside, c.accent, 0.11), ink: own.ink || readable(c.text, inside), trim: own.trim || c.accent };
  }
  /** The color, or black or white where it can't be read on that ground. */
  function readable(ink, ground) {
    const [i, g] = [hex(ink), hex(ground)];
    return !g || (i && contrast(i, g) >= 4.5) ? ink : _lum(g) > 0.179 ? '#000000' : '#ffffff';
  }
  /** Where a writing color picked for the card can't be read, or ''. */
  function cardProblem(t) {
    if (!t.card || !t.card.ink) return '';
    const c = cardColors(t);
    const on = [['inside', 'inside'], ['bar', 'title bar'], ['box', 'words box']].filter(([k]) => contrast(c.ink, c[k]) < 4.5).map(([, name]) => name);
    return on.length ? `The writing is hard to read on the ${on.join(', ').replace(/, ([^,]*)$/, ' and $1')}.` : '';
  }

  // The parts the code colors, each with the least its words stand out.
  const PART_NAMES = { page: 'page', menu: 'menu', 'menu-item': 'menu', nice: "NICE's button", prompt: 'prompt bar', send: 'round button', message: 'messages', reply: 'page', heading: 'page', link: 'page' };
  function _parts(t, c) {
    const rules = t.css ? ThemeCode.styles(t.css).rules : [];
    if (!rules.length) return [];
    return ThemeCode.pairs(rules, _named(t, c), { ...c, onAccent: _onAccent(t, c), ...(_isStart(t.base) ? { open: c.accent, openInk: c.bg } : { open: c.panel, openInk: c.text }) }).map(({ part, inks, grounds }) =>
      ({ part, least: Math.min(...grounds.map((g, i) => contrast(inks[i] || inks[0], g))) }));
  }

  // What text lies on. The old editor had two more values for the panels.
  const _grounds = (t, c) => [[c.bg, 'background'], [c.panel, 'panels'], [c.menu, 'menu'],
    ...['--panel-bg', '--surface2'].filter(k => t.extra && t.extra[k]).map(k => [_shown(t.extra[k], c.bg), 'panels'])];

  /** What makes it hard to use, in words, or ''. */
  function problem(t) {
    const c = colors(t);
    const on = [...new Set(_grounds(t, c).filter(([g]) => contrast(c.text, g) < 4.5).map(([, name]) => name))];
    if (on.length) return `Text is hard to read on the ${on.length > 1 ? on.slice(0, -1).join(', ') + ' and ' + on.at(-1) : on[0]}.`;
    const hard = [...new Set(_parts(t, c).filter(p => p.least < (p.part === 'send' ? 3 : 4.5)).map(p => PART_NAMES[p.part]))];
    if (hard.length) return `Words are hard to read on the ${hard.join(', ').replace(/, ([^,]*)$/, ' and $1')}.`.replace("the NICE's", "NICE's");
    if (contrast(c.accent, c.bg) < 3) return 'The accent is hard to see on the background.';
    return '';
  }
  /** Text so close to what is behind it that the way back can't be read. */
  const unreadable = (t) => { const c = colors(t); return _grounds(t, c).some(([g]) => contrast(c.text, g) < 2) || _parts(t, c).some(p => p.least < 2); };

  /* ── Putting one on ──────────────────────────────────────────── */
  /* One that can't be read asks, in colors of its own, whether to keep it,
     and goes back by itself. Closed before the answer, the app starts in
     the theme from before (Theme.init reads TRIAL). */
  const WAIT_S = 15;
  let _asking = null;
  function use(id) {
    if (_asking) _asking.end(true);
    const was = Theme.current(), t = get(id);
    if (t && was !== id && unreadable(t)) {
      try { localStorage.setItem(TRIAL, was); } catch { /* it asks all the same */ }
      Theme.set(id);
      _ask(was);
    } else Theme.set(id);
  }
  function _ask(was) {
    const el = document.createElement('div'), from = document.activeElement;
    el.className = 'theme-keep';
    el.setAttribute('role', 'alertdialog');
    el.setAttribute('aria-labelledby', 'theme-keep-text');
    el.innerHTML = '<p id="theme-keep-text">This theme is hard to read. Keep it?</p><div><button type="button" data-keep="yes">Keep</button><button type="button" data-keep="no">Go back</button></div>';
    document.body.appendChild(el);
    const no = el.querySelector('[data-keep="no"]');
    let left = WAIT_S;
    const tell = () => { no.textContent = `Go back (${left})`; };
    const timer = setInterval(() => { left--; if (left < 1) end(false); else tell(); }, 1000);
    // Another theme picked meanwhile answers it.
    const other = (e) => { if (!e.detail || e.detail.theme !== on) end(true); };
    const on = Theme.current();
    const end = (keep) => {
      if (!_asking) return;
      _asking = null;
      clearInterval(timer);
      document.removeEventListener('nice:theme-change', other);
      const had = el.contains(document.activeElement);
      el.remove();
      try { localStorage.removeItem(TRIAL); } catch { /* read once at the next start */ }
      if (!keep) Theme.set(was);
      // The keyboard goes back to where it was, or to the page that opened since.
      if (had && document.activeElement === document.body) { if (from !== document.body && from?.isConnected) from.focus(); else Router.focusPage(); }
    };
    _asking = { end };
    document.addEventListener('nice:theme-change', other);
    el.addEventListener('click', (e) => { const b = e.target.closest('[data-keep]'); if (b) end(b.dataset.keep === 'yes'); });
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); } });
    tell();
    no.focus();
  }

  /* ── What the old Theme Editor saved ─────────────────────────────
     It changed our own themes: { themes: { matrix: { '--accent': … } } },
     and before that one flat list, with the theme it was saved on or
     without. Each theme it changed becomes one of the user's own, looking
     as it did, and ours are as they were. Run once at start, after the
     theme is on; the old save goes only when the new one is written. */
  const OLD = Utils.KEYS.guiSettings;
  // The light and dark of a pair lent each other these.
  const SHAPE = ['--font-h', '--font-b', '--radius', '--card-radius', '--btn-radius', '--prompt-radius'];
  // How the old fields showed a value they couldn't hold.
  const OLD_FIELD = { '--bg': '#080808', '--bg2': '#101010', '--surface': '#161616', '--surface2': '#1e1e1e', '--border': '#2a2a2a', '--border-hi': '#555555',
    '--accent': '#ffffff', '--accent2': '#888888', '--text': '#f0f0f0', '--text-muted': '#666666', '--glow': '#000000', '--panel-bg': '#111111' };

  // The oldest saves hold all twelve colors as the fields showed them. One
  // that is only the theme's own, flattened, was never picked.
  function _dropFlattened(vars) {
    const style = getComputedStyle(document.documentElement);
    Object.entries(OLD_FIELD).forEach(([key, field]) => {
      const own = style.getPropertyValue(key).trim();
      const m = own.startsWith('rgb') ? own.match(/\d+/g) : null;
      let flat = m ? _toHex(m.slice(0, 3).map(Number)) : own;
      if (flat === 'none' || flat === '') flat = field;
      if (vars[key] === flat && own !== flat) delete vars[key];
    });
  }

  function _fromOld(id, vars) {
    const t = { id: 'my-' + id, base: id, name: `My ${_ours(id).name.replace(/^The /, '')}${id.endsWith('-dark') ? ' dark' : ''}`, colors: {}, fonts: { h: vars['--font-h'], b: vars['--font-b'] }, extra: vars };
    if (/^\d+(px)?$/.test(vars['--radius'])) t.radius = parseInt(vars['--radius'], 10);
    const c = clean(t);
    return c && (c.extra || c.radius !== undefined || c.fonts.h || c.fonts.b) ? c : null;
  }

  function moveOldEdits() {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(OLD) || 'null'); } catch { return; }
    if (!_isObj(raw)) return;
    const now = Theme.current();
    let themes = raw.themes;
    if (!_isObj(themes)) {
      const { theme, ...vars } = raw;
      const named = typeof theme === 'string' && _ours(theme) ? theme : '';
      if (!named) _dropFlattened(vars);
      themes = { [named || now]: vars };
    }
    const looks = {};
    Object.keys(themes).forEach(id => { if (_ours(id) && _isObj(themes[id])) looks[id] = { ...themes[id] }; });
    const pair = Theme.pairOf(now), twin = pair ? looks[pair.light === now ? pair.dark : pair.light] : null;
    if (twin) SHAPE.forEach(k => { if (_has(twin, k) && !_has(looks[now] || {}, k)) (looks[now] = looks[now] || {})[k] = twin[k]; });
    const made = Object.entries(looks).map(([id, vars]) => _fromOld(id, vars)).filter(Boolean);
    const kept = _read().kept;
    // From an imported file, beside one moved here before: both stay.
    made.forEach(t => { if (kept.some(k => k.id === t.id)) t.id = fresh(t.base).id; });
    if (made.length && !_write([...kept, ...made])) {
      // No room to keep it as a theme. It is worn as before, and moved at a later start.
      Object.entries(looks[now] || {}).forEach(([k, v]) => { if (EXTRA.includes(k) && _safeExtra(k, v)) document.documentElement.style.setProperty(k, v); });
      return;
    }
    try { localStorage.removeItem(OLD); } catch { return; }
    const mine = made.find(t => t.base === now);
    if (mine) Theme.set(mine.id);
  }

  return { MARKS, LOGOS, LOGO_MAX, logoArt, OWN, styles, setStyles, COLORS, CARD, CARD_COLORS, FINISHES, LINE_MAX, cardColors, cardProblem, readable, PICTURE_MAX, bare, toFile, fromFile, withBackup, STARTS, REACTORS, NAME_MAX, DESC_MAX, RADIUS_MAX, list, get, copy, fresh, clean, save, remove, colors, build, problem, contrast, unreadable, hex, use, moveOldEdits };
})();
