/* ═══════════════════════════════════════════════════════════════════
   La Forge — the font the user picked
   Picked in Settings, and worn by any theme without fonts of its own (one
   made in the Theme Editor can have them). A font is written as CSS takes
   it, "'Lora', serif", and may be any family of Google Fonts (FontPicker
   lists them); 'auto' is the theme's own. The Theme Editor reads and
   fetches its fonts here too.
═══════════════════════════════════════════════════════════════════ */

const Font = (() => {
  const _KEY = Utils.KEYS.font;

  // What was kept before the picker had all of Google Fonts, by these names.
  const OLD = {
    clean: "'Inter', sans-serif",
    space: "'Orbitron', sans-serif",
    tac:   "'Rajdhani', sans-serif",
    code:  "'Fira Code', monospace",
    serif: "'Playfair Display', serif",
    mono:  "'Share Tech Mono', monospace",
    pixel: "'Press Start 2P', monospace",
  };
  // Loaded with the page (index.html's #web-fonts), or on every device.
  const HERE = ['Inter', 'Orbitron', 'Rajdhani', 'Fira Code', 'Share Tech Mono', 'Space Mono', 'IBM Plex Sans',
    'Press Start 2P', 'Exo 2', 'Playfair Display', 'EB Garamond', 'Courier Prime', 'Antonio', 'system-ui'];
  // These draw pictures, bars or nothing where letters should be: with one
  // on, no page could be read, nor the way back found.
  const NO_LETTERS = /ding(s|bats)|symbol|ornament|\bicons?\b|barcode|redacted|^flow |wavefont|linefont|\bblank\b|last ?resort|marlett|mdl2|mt extra/i;
  const WAIT = 8000;
  const _loads = {};  // family → the promise of it having arrived
  let _unkept = '';   // the one that is on, picked with no room on the device to keep it

  /** A font as CSS takes it, or '' when it isn't one. Reads what was kept
   *  before too, and the Theme Editor's unquoted names. */
  function parse(value) {
    const v = String(value || '');
    if (Object.prototype.hasOwnProperty.call(OLD, v)) return OLD[v];
    const m = /^\s*(['"]?)([A-Za-z0-9][A-Za-z0-9 -]{0,59})\1\s*,\s*(sans-serif|serif|monospace|cursive)\s*$/.exec(v);
    if (!m || NO_LETTERS.test(m[2])) return '';
    return m[2] === 'system-ui' ? `system-ui, ${m[3]}` : `'${m[2]}', ${m[3]}`;
  }

  /** The family's name alone: "'Lora', serif" → Lora. */
  function name(value) { return parse(value).split(',')[0].replace(/'/g, ''); }

  /** Fetches a family from Google Fonts, once. Resolves when it can be
   *  drawn with, and fails when it can't be had (offline). */
  function load(value) {
    const family = name(value);
    if (!family) return Promise.reject(new Error('Not a font'));
    if (HERE.includes(family)) return Promise.resolve();
    if (_loads[family]) return _loads[family];
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    // This older address skips the weights a family doesn't have; the newer
    // one (css2) turns the whole request down.
    link.href = `https://fonts.googleapis.com/css?family=${encodeURIComponent(family)}:400,500,600,700&display=swap`;
    _loads[family] = new Promise((resolve, reject) => {
      const late = setTimeout(() => reject(new Error('Timed out')), WAIT);
      link.onload = () => {
        const files = document.fonts && document.fonts.load ? document.fonts.load(`400 16px '${family}'`, 'abcxyz') : Promise.resolve();
        files.then(resolve, reject).finally(() => clearTimeout(late));
      };
      link.onerror = () => { clearTimeout(late); reject(new Error('Could not be fetched')); };
    });
    _loads[family].catch(() => { delete _loads[family]; link.remove(); });
    document.head.appendChild(link);
    return _loads[family];
  }

  function set(value) {
    const root = document.documentElement;
    const font = parse(value);
    if (!font && value !== 'auto') return;
    const theme = Theme.shown ? Theme.shown() : Theme.getTheme ? Theme.getTheme(Theme.current()) : null;
    if (!font) {
      ['--font-h', '--font-b', '--font-d', '--font-m'].forEach(k => root.style.removeProperty(k));
      // Re-apply theme fonts
      if (theme?.data?.fonts) {
        Object.entries(theme.data.fonts).forEach(([k, v]) => root.style.setProperty(k, v));
      }
    } else {
      load(font).catch(() => {});  // offline: the plain font of its kind stands in
      ['--font-h', '--font-b', '--font-d'].forEach(k => root.style.setProperty(k, font));
      // Code keeps the theme's code font unless the pick is one to write code in.
      if (/monospace$/.test(font)) root.style.setProperty('--font-m', font);
      else root.style.removeProperty('--font-m');
    }
    const own = (theme && theme.ownFonts) || {};
    Object.entries(own).forEach(([k, v]) => { load(v).catch(() => {}); root.style.setProperty(k, v); });
    // Press Start 2P draws twice as large as the rest, so it has sizes of its own.
    const body = own['--font-b'] || font;
    if (body) root.setAttribute('data-font', body === OLD.pixel ? 'pixel' : 'picked');
    else root.removeAttribute('data-font');
    try { localStorage.setItem(_KEY, font || 'auto'); _unkept = ''; } catch { _unkept = font || 'auto'; }
  }

  /** The picked font, or 'auto' for the theme's own. */
  function current() { return parse(_unkept || localStorage.getItem(_KEY)) || 'auto'; }

  function init() {
    _unkept = '';
    set(current());
  }

  /** Opens the font picker, which loads the first time it is asked for. */
  function choose(opts) {
    const ready = typeof FontPicker !== 'undefined' ? Promise.resolve() : LazyViews.load('FontPicker');
    return ready.then(() => FontPicker.open(opts)).catch(() => {
      if (typeof Notify !== 'undefined') Notify.toast('Fonts could not be loaded', 'Check your connection and try again.');
    });
  }

  /** The picker for the font every theme wears. `then` hears of each pick. */
  function pick(then) {
    return choose({ title: 'Font', value: current(), own: { value: 'auto', label: "The theme's own" }, onPick: (font) => { set(font); if (then) then(); } });
  }

  return { set, init, current, load, parse, name, choose, pick };
})();
