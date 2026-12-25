/* ═══════════════════════════════════════════════════════════════════
   La Forge — reading the code of a theme
   The Code side of the Theme Editor has three files: Styles, Reactor (a
   drawing) and Words. A theme may come from someone else, so what is
   written is never given to the browser. It is read here piece by piece,
   and what the app uses is written again from the pieces that are known:
   named parts, a list of properties, hex colors, sizes with a limit, plain
   shapes. There is no way to say a script, an address, an @rule or a part
   of the app that isn't listed, nor to hide or move a control.

   What isn't known is passed over, as CSS does, and told with its line.
═══════════════════════════════════════════════════════════════════ */

const ThemeCode = (() => {
  // How long each file may be, in characters.
  const MAX = { css: 12000, drawing: 24000, words: 2000 };

  const _esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const _own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const _lineOf = (src, at) => src.slice(0, at).split('\n').length;
  const _short = (s) => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > 28 ? t.slice(0, 27) + '…' : t; };
  // The text with its comments blanked, so every place in it stays the same.
  function _bare(src, open, close, errors) {
    let out = '', at = 0;
    for (;;) {
      const from = src.indexOf(open, at);
      if (from < 0) return out + src.slice(at);
      const to = src.indexOf(close, from + open.length), end = to < 0 ? src.length : to + close.length;
      if (to < 0) errors.push({ line: _lineOf(src, from), text: 'This comment is never closed.' });
      out += src.slice(at, from) + src.slice(from, end).replace(/[^\n]/g, ' ');
      at = end;
    }
  }
  const _sorted = (errors) => errors.sort((a, b) => a.line - b.line);

  /* ── The theme's values ──────────────────────────────────────────
     What .theme { } sets, and what var() can name. `key` is the color's in
     CustomThemes.COLORS. */
  const VALUES = {
    '--bg': { key: 'bg', about: 'Background' },
    '--surface': { key: 'panel', about: 'Panels' },
    '--text': { key: 'text', about: 'Text' },
    '--accent': { key: 'accent', about: 'Accent' },
    '--border': { key: 'line', about: 'Lines' },
    '--menu': { key: 'menu', about: 'Menu' },
    '--quiet': { key: 'quiet', about: 'Quiet text' },
    '--link': { key: 'link', about: 'Links' },
    '--font-h': { font: 'h', about: 'Heading font' },
    '--font-b': { font: 'b', about: 'Text font' },
    '--radius': { size: true, about: 'Corners, up to 24px' },
  };

  /* ── The parts ───────────────────────────────────────────────────
     Each is something in the app (`app`) and in the editor's preview
     (`view`). `text` are the elements in it with a color of their own.
     `on` is what it lies on, for telling whether it can be read. */
  const PARTS = {
    page: { about: 'Behind everything', app: ['.app-main'], view: ['.te-app'], ground: 'bg', ink: 'text' },
    menu: { about: 'The menu', app: ['.app-sidebar'], view: ['.te-app-side'], ground: 'menu', ink: 'text' },
    'menu-item': { about: 'A row in the menu', app: ['.app-sidebar .side-link:not(.side-conductor)'], view: ['.te-app-link'], on: 'menu', ink: 'text', states: { open: ['.active', '.is-on'] } },
    nice: { about: "NICE's button", app: ['.app-sidebar .side-link.side-conductor'], view: ['.te-app-nice'], on: 'menu', ink: 'text' },
    prompt: { about: 'The prompt bar', app: ['.nc-prompt', '.code-prompt'], view: ['.te-app-prompt'], text: { app: ['.nc-prompt textarea', '.nc-prompt textarea::placeholder', '.code-prompt textarea', '.code-prompt textarea::placeholder'], view: [] }, ground: 'panel', ink: 'text' },
    send: { about: 'The round button in it', app: ['.nc-prompt .nc-voice', '.nc-prompt .nc-send'], view: ['.te-app-prompt i', '.te-app-talk'], ground: 'accent', ink: 'onAccent' },
    message: { about: 'What you wrote', app: ['.nc-bubble'], view: ['.te-app-me'], ground: 'panel', ink: 'text' },
    reply: { about: 'An answer', app: ['.nc-md'], view: ['.te-app-reply'], on: 'page', ink: 'text' },
    heading: { about: 'A heading in an answer', app: ['.nc-md :is(h1, h2, h3, h4, h5, h6)'], view: ['.te-app-reply h3'], on: 'reply', ink: 'text' },
    link: { about: 'A link in an answer', app: ['.nc-md a'], view: ['.te-app-a'], on: 'reply', ink: 'link' },
  };
  const STATES = { hover: ':hover', focus: ':focus-within', active: ':active' };

  /* ── What can be said of them ────────────────────────────────────
     `px` is the longest length, so nothing grows over what is beside it, and
     `least` the shortest: letters any closer lie on top of each other. `out`
     is how far a shadow outside a part may go: moved (across, down), blurred
     and spread. */
  const LINE = ['solid', 'dashed', 'dotted', 'double', 'none'];
  const PLACE = ['to', 'at', 'top', 'right', 'bottom', 'left', 'center', 'circle', 'ellipse', 'closest-side', 'farthest-side', 'closest-corner', 'farthest-corner'];
  const _side = (px, words) => Object.fromEntries(['top', 'right', 'bottom', 'left'].map(s => ['border-' + s, { px, words, color: true }]));
  const PROPS = {
    background: { color: true, gradient: true, px: 400, words: ['none', ...PLACE] },
    'background-color': { color: true },
    color: { color: true },
    border: { color: true, px: 8, words: LINE },
    ..._side(8, LINE),
    'border-color': { color: true },
    'border-width': { px: 8 },
    'border-style': { words: LINE },
    'border-radius': { px: 60 },
    'box-shadow': { color: true, px: 60, words: ['inset', 'none'], out: [8, 8, 24, 4] },
    'font-weight': { plain: true, words: ['normal', 'bold'] },
    'font-style': { words: ['normal', 'italic'] },
    'letter-spacing': { px: 4, least: -0.5, words: ['normal'] },
    'text-transform': { words: ['none', 'uppercase', 'lowercase', 'capitalize'] },
    'text-decoration': { words: ['none', 'underline'] },
  };
  // How many colors one value may have. Each is looked at (pairs).
  const COLORS_MAX = 40;
  const GRADIENTS = ['linear-gradient', 'radial-gradient', 'conic-gradient', 'repeating-linear-gradient', 'repeating-radial-gradient', 'repeating-conic-gradient'];
  const NAMED = { white: '#ffffff', black: '#000000', transparent: 'rgba(0,0,0,0)' };
  const TOKEN = /\s*(?:(#[0-9a-f]+)|(rgba?\([\d\s.,%/]*\))|var\(\s*(--[\w-]+)\s*\)|([a-z-]+)\(|(-?(?:\d+\.?\d*|\.\d+))(px|em|rem|%|deg)?(?![\w.%])|([a-z][a-z-]*)|([,)/]))/iy;

  /** A property's value, read: a list of pieces to write it with, or the
   *  piece that isn't known. */
  function _value(prop, text) {
    const rule = PROPS[prop], out = [];
    let depth = 0, at = 0;
    const said = text.trim();
    while (at < said.length) {
      TOKEN.lastIndex = at;
      const m = TOKEN.exec(said), bad = { bad: _short(said.slice(at).trim().split(/[\s,()]/)[0] || said) };
      if (!m) return bad;
      at = TOKEN.lastIndex;
      const [all, hex, rgb, name, fn, num, unit, word, mark] = m;
      const gap = /^\s/.test(all) ? ' ' : '';
      if (hex) {
        const h = CustomThemes.hex(hex);
        if (!rule.color || !h) return bad;
        out.push({ gap, color: h });
      } else if (rgb) {
        const c = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:\s*[,/]\s*(\d*\.?\d+)(%?))?\s*\)$/i.exec(rgb);
        if (!rule.color || !c || [c[1], c[2], c[3]].some(n => n > 255)) return { bad: _short(rgb) };
        const a = c[4] === undefined ? 1 : Math.min(1, c[5] ? c[4] / 100 : +c[4]);
        out.push({ gap, color: `rgba(${+c[1]},${+c[2]},${+c[3]},${a})` });
      } else if (name) {
        const v = _own(VALUES, name) ? VALUES[name] : null;
        if (!v || v.font || !(v.key ? rule.color : rule.px)) return { bad: `var(${name})` };
        out.push({ gap, use: name });
      } else if (fn) {
        if (!rule.gradient || !GRADIENTS.includes(fn.toLowerCase())) return { bad: `${fn}()` };
        depth++;
        out.push({ gap, raw: fn.toLowerCase() + '(' });
      } else if (num !== undefined) {
        const n = Math.abs(+num), u = (unit || '').toLowerCase();
        if (rule.plain) { if (u || n < 100 || n > 900) return bad; }
        else if (!rule.px || (!u && n) || (u === 'px' && n > rule.px) || (/^r?em$/.test(u) && n * 16 > rule.px) || +num * (u === 'px' ? 1 : 16) < rule.least || (u === '%' && (n > 100 || !/^(background|border-radius)$/.test(prop))) || (u === 'deg' && !depth)) return bad;
        out.push({ gap, raw: num + u });
      } else if (word) {
        const w = word.toLowerCase();
        if (rule.color && _own(NAMED, w)) out.push({ gap, color: NAMED[w] });
        else if (rule.words && rule.words.includes(w)) out.push({ gap, raw: w });
        else return bad;
      } else {
        if (mark === ')' && --depth < 0) return bad;
        if (mark === '/' && prop !== 'border-radius') return bad;
        out.push({ gap, raw: mark });
      }
    }
    if (depth || !out.length) return { bad: _short(said) || 'nothing' };
    if (out.filter(p => p.color || p.use).length > COLORS_MAX) return { bad: `More than ${COLORS_MAX} colors` };
    const far = rule.out && _far(out, rule.out);
    return far ? { bad: far } : { pieces: out };
  }
  // What takes a shadow over the things beside its part: a length, or more
  // of them than still let those show through.
  const SHADOWS_MAX = 3;
  function _far(pieces, most) {
    const shadows = [[]];
    pieces.forEach(p => { if (p.raw === ',') shadows.push([]); else shadows.at(-1).push(p); });
    const outside = shadows.filter(one => !one.some(p => p.raw === 'inset'));
    if (outside.length > SHADOWS_MAX) return `More than ${SHADOWS_MAX} shadows`;
    const px = (p) => p.use ? CustomThemes.RADIUS_MAX : parseFloat(p.raw) * (p.raw.endsWith('em') ? 16 : 1);
    const far = outside.map(one => one.filter(p => p.use ? VALUES[p.use].size : /^[-.\d]/.test(p.raw))
      .find((p, i) => (i === 3 ? px(p) : Math.abs(px(p))) > most[i])).find(Boolean);
    return far && (far.use ? `var(${far.use})` : far.raw);
  }

  // Written for real, with the theme's own values in place of var().
  const _write = (pieces, now) => pieces.map(p => p.gap + (p.raw || p.color || now[p.use])).join('').trim();
  // What a browser takes. Some tests run where it can't be asked.
  const _takes = (prop, value) => typeof CSS === 'undefined' || !CSS.supports || CSS.supports(prop, value);
  const SAMPLE = Object.fromEntries(Object.entries(VALUES).map(([k, v]) => [k, v.key ? '#808080' : '8px']));

  /** The Styles file, read: { values: { '--bg': { value, from, to } }, rules,
   *  errors, end }. `end` is where another value would go in .theme { }. */
  function styles(src) {
    const errors = [], values = {}, rules = [];
    const text = _bare(src, '/*', '*/', errors);
    const say = (at, words) => errors.push({ line: _lineOf(src, at), text: words });
    let at = 0, end = -1;
    while (/\S/.test(text.slice(at))) {
      const start = at + text.slice(at).search(/\S/);
      if (text[start] === '@') {
        // Passed over whole, with whatever it holds.
        say(start, 'Rules that start with @ can\'t be used here.');
        let deep = 0, i = start;
        for (; i < text.length; i++) {
          if (text[i] === '{') deep++;
          else if (text[i] === '}' && --deep <= 0) break;
          else if (text[i] === ';' && !deep) break;
        }
        at = i + 1;
        continue;
      }
      const m = /^([^{}]*)\{([^{}]*)(\})?/.exec(text.slice(start));
      if (!m) {
        const next = text.slice(start).search(/\}/);
        say(start, text[start] === '}' ? 'There is one } too many.' : 'This needs { } after it.');
        at = next < 0 ? text.length : start + next + 1;
        continue;
      }
      const body = start + m[1].length + 1;
      at = start + m[0].length;
      if (!m[3]) say(start, text[at] === '{' ? 'There is a { inside another. Close the first with }.' : 'This is never closed. It needs a }.');
      if (text[at] === '{') at++;
      const to = [];
      let theme = false;
      m[1].split(',').forEach(one => {
        const name = one.trim().replace(/\s+/g, ' '), p = /^(?:\.theme )?\.([a-z-]+)(?::([a-z-]+))?$/.exec(name);
        if (name === '.theme') { theme = true; return; }
        const part = p && _own(PARTS, p[1]) ? PARTS[p[1]] : null;
        if (!part) { say(start, `There is no part called ${_short(name) || 'that'}. The guide lists them.`); return; }
        if (p[2] && !_own(STATES, p[2]) && !(part.states && _own(part.states, p[2]))) { say(start, `:${_short(p[2])} can't be used on .${p[1]}.`); return; }
        to.push({ part: p[1], state: p[2] || '' });
      });
      const set = [];
      let from = body;
      m[2].split(';').forEach((one, i, all) => {
        const here = from + Math.max(0, one.search(/\S/));
        from += one.length + 1;
        if (!one.trim()) return;
        const colon = one.indexOf(':');
        if (colon < 0) { say(here, `“${_short(one)}” needs a colon and a value.`); return; }
        const prop = one.slice(0, colon).trim().toLowerCase(), said = one.slice(colon + 1), clean = said.trim();
        const missing = said.search(/\n\s*[\w-]+\s*:/);
        if (missing >= 0) { say(here, 'This line needs a ; at its end.'); return; }
        if (prop.startsWith('--')) {
          if (!theme) { say(here, `${_short(prop)} goes in .theme { }.`); return; }
          if (!_own(VALUES, prop)) { say(here, `There is no value called ${_short(prop)}. The guide lists them.`); return; }
          const value = _themeValue(prop, clean);
          const f = body + (here - body) - (one.search(/\S/)) + colon + 1 + said.search(/\S|$/);
          values[prop] = { value, from: f, to: f + clean.length };
          if (value === null) say(here, _wants(prop));
          return;
        }
        if (theme && !to.length) { say(here, `.theme holds only the theme's values. Put ${_short(prop)} on a part, such as .prompt.`); return; }
        if (!to.length) return;
        if (!_own(PROPS, prop)) { say(here, `${_short(prop)} can't be used. The guide lists what can.`); return; }
        const v = _value(prop, clean);
        if (v.bad) { say(here, `${v.bad} can't be used for ${prop}.`); return; }
        if (!_takes(prop, _write(v.pieces, SAMPLE))) { say(here, `“${_short(clean)}” isn't a ${prop}.`); return; }
        set.push([prop, v.pieces]);
      });
      if (theme && end < 0 && m[3]) end = start + m[0].length - 1;
      if (set.length) to.forEach(t => rules.push({ ...t, set }));
    }
    return { values, rules, errors: _sorted(errors), end };
  }
  function _themeValue(name, text) {
    const v = VALUES[name];
    if (v.key) return CustomThemes.hex(text) || (_own(NAMED, text) && text !== 'transparent' ? NAMED[text] : null);
    if (v.font) return Font.parse(text) || Font.parse(text + ', sans-serif') || null;
    const m = /^(\d{1,3})(px)?$/.exec(text);
    return m && +m[1] <= CustomThemes.RADIUS_MAX ? +m[1] : null;
  }
  const _wants = (name) => VALUES[name].key ? `${name} takes a hex color, such as #f2a65a.`
    : VALUES[name].font ? `${name} takes a font's name in quotes, such as 'Inter', sans-serif.` : `${name} takes a size from 0 to ${CustomThemes.RADIUS_MAX}px.`;

  /** The rules as CSS, for the app or for the preview (`where`: 'app',
   *  'view'). `now` holds what each of VALUES is in the theme. */
  function css(rules, now, where) {
    const root = where === 'app' ? 'html[data-own][data-own] ' : '.te-stage .te-app';
    // The preview's first part is the small app itself.
    const at = (sel) => where === 'app' ? root + sel : sel === '.te-app' ? root : `${root} ${sel}`;
    return rules.map(({ part, state, set }) => {
      const p = PARTS[part], own = state && p.states && _own(p.states, state) ? p.states[state][where === 'app' ? 0 : 1] : state ? STATES[state] : '';
      const say = (list, sets) => `${list.map(s => at(s.includes('::') ? s.replace('::', own + '::') : s + own)).join(',')}{${sets.map(([k, v]) => `${k}:${_write(v, now)}!important`).join(';')}}`;
      let out = say(p[where], set);
      // On a phone the menu lies over the page: it is never see-through.
      const back = part === 'menu' && set.filter(([k]) => /^background/.test(k)).at(-1);
      if (back) {
        const only = back[1].length === 1 && (back[1][0].color || now[back[1][0].use]);
        out += `${p[where].map(s => at(s + own)).join(',')}{background-color:${only ? _over(only, [now['--menu']])[0] : now['--menu']}!important}`;
      }
      const ink = set.filter(([k]) => k === 'color');
      if (ink.length && p.text && p.text[where].length) out += say(p.text[where].filter(s => !state || !s.includes('::')), ink);
      // NICE's button has an outline of its own, which gives way to a border.
      if (part === 'nice' && !state && set.some(([k]) => k.startsWith('border') && k !== 'border-radius')) out += `${p[where].map(s => at(s) + '::before').join(',')}{content:none!important}`;
      return out;
    }).join('\n');
  }

  /** The colors each part's words and ground come to: [{ part, ink, grounds }],
   *  each color hex or rgba, a see-through one with what is under it. */
  function pairs(rules, now, base) {
    const states = [...new Set(['', 'open', ...rules.map(r => r.state)])];
    // The open chat's row has a ground and an ink of its own.
    const isOpen = (part, state) => part === 'menu-item' && state === 'open';
    const of = (part, state, prop) => rules.filter(r => r.part === part && (!r.state || r.state === state)).flatMap(r => r.set).filter(([k]) => prop.includes(k)).at(-1);
    const colorsIn = (set) => set ? set[1].filter(p => p.color || p.use).map(p => p.color || now[p.use]) : [];
    const ground = (part, state) => {
      const p = PARTS[part], own = colorsIn(of(part, state, ['background', 'background-color']));
      const under = isOpen(part, state) ? [base.open] : p.on ? ground(p.on, '') : [base[p.ground]];
      const inset = of(part, state, ['box-shadow']);
      const shade = inset && inset[1].some(x => x.raw === 'inset') ? colorsIn(inset) : [];
      return _few([...(own.length ? own.flatMap(c => _over(c, under)) : under), ...shade.flatMap(c => _over(c, under))]);
    };
    const touched = [...new Set(rules.map(r => r.part))];
    const all = Object.keys(PARTS).filter(k => touched.includes(k) || (PARTS[k].on && touched.some(t => t === PARTS[k].on || PARTS[PARTS[k].on].on === t)));
    return all.flatMap(part => states.map(state => {
      const grounds = ground(part, state), ink = colorsIn(of(part, state, ['color']))[0] || base[isOpen(part, state) ? 'openInk' : PARTS[part].ink];
      return { part, grounds, inks: _over(ink, grounds) };
    }));
  }
  // Colors laid over colors are soon thousands. Only how light each is tells
  // whether words show on it, so of many one of each lightness will do.
  const _few = (list) => list.length < 25 ? list : [...new Map(list.map(c => [Math.round(CustomThemes.contrast(c, '#000000') * 20), c])).values()];
  const _over = (c, under) => {
    const m = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(c);
    if (!m) return [c];
    return under.map(u => '#' + [1, 2, 3].map(i => Math.round(+m[i] * m[4] + parseInt(u.slice(i * 2 - 1, i * 2 + 1), 16) * (1 - m[4])).toString(16).padStart(2, '0')).join(''));
  };

  /** The Styles file with the theme's values as they are now. `wanted` is
   *  [name, how it is written, whether it goes in when it isn't there]. */
  function withValues(src, wanted) {
    let { values, end } = styles(src), out = src;
    const swaps = [], more = [];
    wanted.forEach(([name, text, add]) => {
      const has = values[name];
      if (has) { if (has.value !== _themeValue(name, text)) swaps.push([has.from, has.to, text]); }
      else if (add) more.push(`  ${name}: ${text};\n`);
    });
    if (more.length && end < 0) { out = `.theme {\n${more.join('')}}\n\n${out}`; swaps.forEach(s => { const by = out.length - src.length; s[0] += by; s[1] += by; }); }
    else if (more.length) {
      const last = src.slice(0, end).replace(/\s+$/, ''), open = !/[;{/]$/.test(last);
      swaps.push([last.length, end, `${open ? ';' : ''}\n${more.join('')}`]);
    }
    swaps.sort((a, b) => b[0] - a[0]).forEach(([from, to, text]) => { out = out.slice(0, from) + text + out.slice(to); });
    return out;
  }

  /* ── The drawing ─────────────────────────────────────────────────
     Plain shapes in SVG. The classes are how it moves: each shape with one
     is put in a group that does. A state is a class too: alone, the shape is
     there only in it; in front of a movement (thinking-turn), that movement
     is made only in it. */
  const MOVES = { turn: 'Goes round', 'turn-back': 'Goes round the other way', breathe: 'Grows and shrinks, slowly', blink: 'Fades out and in', voice: 'Grows with the voice',
    'voice-glow': 'Faint, and bright with the voice', 'voice-turn': 'Turns with the voice', 'voice-spread': 'Spreads out and fades with the voice', 'voice-bar': 'A bar that rises with the voice, from its foot' };
  const PACES = { slow: 'At half the pace', fast: 'At three times the pace' };
  const WHENS = { idle: 'Only while it waits', listening: 'Only while it listens', thinking: 'Only while it thinks', speaking: 'Only while it speaks' };
  // Bars beside each other rise by different shares of the one loudness.
  const BARS = 8;
  // How many movements one shape may have.
  const MOST = 6;
  /** The classes said, as the groups to put round a shape: { groups, bar, bad, many }. */
  function _moves(value) {
    const moves = [], paces = [], whens = [], bad = [];
    value.split(/\s+/).filter(Boolean).forEach(w => {
      const [, when, move] = /^(idle|listening|thinking|speaking)-(.+)$/.exec(w) || [];
      if (_own(MOVES, w)) moves.push([w, '']);
      else if (_own(PACES, w)) paces.push(w);
      else if (_own(WHENS, w)) whens.push(w);
      else if (when && _own(MOVES, move)) moves.push([move, when]);
      else bad.push(w);
    });
    const many = moves.splice(MOST).length > 0;
    const cls = moves.map(([move, when]) => [move, `own-${move}${when ? ` own-in own-in-${when}` : ''}${paces.length ? ` own-${paces.at(-1)}` : ''}`]);
    return {
      // One group for the states: a shape in two of them is there in either.
      groups: [...new Set([...(whens.length ? [`own-when ${[...new Set(whens)].map(w => 'own-when-' + w).join(' ')}`] : []), ...cls.filter(([m]) => m !== 'voice-bar').map(([, c]) => c)])],
      bar: (cls.find(([m]) => m === 'voice-bar') || [])[1] || '', bad, many,
    };
  }
  const NUM = /^[-+\d.eE,\s%]{1,2000}$/, IDS = /^[A-Za-z][\w-]{0,40}$/;
  const PAINT = { fill: 'paint', stroke: 'paint', 'stroke-width': NUM, 'stroke-dasharray': NUM, 'stroke-dashoffset': NUM, 'stroke-linecap': /^(butt|round|square)$/, 'stroke-linejoin': /^(miter|round|bevel)$/,
    'stroke-opacity': NUM, 'fill-opacity': NUM, 'fill-rule': /^(nonzero|evenodd)$/, opacity: NUM, transform: /^(?:(?:translate|rotate|scale|skewX|skewY|matrix)\([-+\d.eE,\s]*\)[\s,]*){1,8}$/, 'clip-path': 'ref', class: 'moves', id: IDS };
  const _nums = (...names) => Object.fromEntries(names.map(n => [n, NUM]));
  const FADE = { id: IDS, gradientUnits: /^(userSpaceOnUse|objectBoundingBox)$/, gradientTransform: PAINT.transform, spreadMethod: /^(pad|reflect|repeat)$/ };
  const SHAPES = {
    svg: { viewBox: /^\s*0[\s,]+0[\s,]+\d{1,4}(\.\d+)?[\s,]+\d{1,4}(\.\d+)?\s*$/, xmlns: 'drop', width: 'drop', height: 'drop' },
    g: PAINT, circle: { ...PAINT, ..._nums('cx', 'cy', 'r') }, ellipse: { ...PAINT, ..._nums('cx', 'cy', 'rx', 'ry') },
    rect: { ...PAINT, ..._nums('x', 'y', 'width', 'height', 'rx', 'ry') }, line: { ...PAINT, ..._nums('x1', 'y1', 'x2', 'y2') },
    polyline: { ...PAINT, points: NUM }, polygon: { ...PAINT, points: NUM }, path: { ...PAINT, d: /^[MmLlHhVvCcSsQqTtAaZz\d\s.,eE+-]{1,8000}$/ },
    text: { ...PAINT, ..._nums('x', 'y', 'font-size', 'letter-spacing', 'font-weight'), 'text-anchor': /^(start|middle|end)$/ },
    defs: {}, clipPath: { id: IDS }, linearGradient: { ...FADE, ..._nums('x1', 'y1', 'x2', 'y2') }, radialGradient: { ...FADE, ..._nums('cx', 'cy', 'r', 'fx', 'fy') },
    stop: { offset: NUM, 'stop-color': 'paint', 'stop-opacity': NUM },
  };
  const PIECES = 400, DEEP = 24;

  /** The Reactor file, read: { html(now), errors }. */
  function drawing(src) {
    const errors = [], out = [], open = [];
    const text = _bare(src, '<!--', '-->', errors);
    const say = (at, words) => errors.push({ line: _lineOf(src, at), text: words });
    const TAG = /<(\/?)([A-Za-z][\w:-]*)((?:[^<>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
    let at = 0, box = '0 0 400 400', count = 0, shapes = 0, bars = 0, m;
    const words = (to) => {
      const said = text.slice(at, to);
      const stray = said.search(/</);
      if (stray >= 0) say(at + stray, 'This isn\'t a whole tag. Look for a missing > or quote.');
      else if (/\S/.test(said)) {
        const top = open.at(-1);
        if (top && top.name === 'text' && top.known) out.push(_esc(said.replace(/\s+/g, ' ').slice(0, 200).replace(/&(lt|gt|quot|amp);/g, (x, n) => ({ lt: '<', gt: '>', quot: '"', amp: '&' })[n])));
        else if (!open.some(o => !o.known)) say(at + said.search(/\S/), 'Words go in a <text>.');
      }
    };
    while ((m = TAG.exec(text))) {
      const [all, shut, name, rest, self] = m, here = m.index;
      words(here);
      at = here + all.length;
      if (shut) {
        const top = open.map(o => o.name).lastIndexOf(name);
        if (top < 0) { say(here, `</${_short(name)}> closes nothing.`); continue; }
        while (open.length > top) { const o = open.pop(); if (open.length > top) say(o.at, `<${_short(o.name)}> is never closed.`); out.push(o.end); }
        continue;
      }
      const known = _own(SHAPES, name) && (name !== 'svg' || !open.length);
      if (!known) {
        say(here, name === 'svg' ? 'There is one <svg>, around it all.' : `<${_short(name)}> can't be used. The guide lists what can.`);
        if (!self) open.push({ name, known: false, end: '', at: here });
        continue;
      }
      if (++count > PIECES || open.length > DEEP) { say(here, `That is more than a drawing can hold: ${PIECES} shapes, ${DEEP} deep.`); at = text.length; break; }
      const attrs = [];
      let moves = { groups: [], bar: '' };
      const ATTR = /\s*([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g;
      let a;
      while ((a = ATTR.exec(rest))) {
        const key = a[1], said = a[2] === undefined ? a[3] : a[2], spot = here + 1 + name.length + a.index + a[0].search(/\S/);
        const want = _own(SHAPES[name], key) ? SHAPES[name][key] : null;
        if (want === 'drop') continue;
        if (!want) { say(spot, `${_short(key)} can't be used on <${name}>.`); continue; }
        if (said === undefined) { say(spot, `${key} needs a value in quotes.`); continue; }
        const value = said.trim();
        if (want === 'moves') {
          moves = _moves(value);
          moves.bad.forEach(w => say(spot, `There is no movement called ${_short(w)}. The guide lists them.`));
          if (moves.many) say(spot, `A shape can have ${MOST} movements at most.`);
          continue;
        }
        const good = want === 'paint' ? _paint(value) : want === 'ref' ? (/^url\(#[A-Za-z][\w-]{0,40}\)$/.test(value) ? { raw: value.replace('#', '#own-') } : null) : want.test(value) ? { raw: value } : null;
        if (!good) { say(spot, `“${_short(value)}” can't be used for ${key}.`); continue; }
        if (key === 'viewBox') { box = value.replace(/[\s,]+/g, ' '); continue; }
        attrs.push([key, key === 'id' ? { raw: 'own-' + value } : good]);
      }
      if (name === 'svg') { if (!self) open.push({ name, known, end: '', at: here }); continue; }
      if (!open.length || open[0].name !== 'svg') { say(here, 'The drawing goes inside <svg> and </svg>.'); }
      if (!/^(g|defs|clipPath|linearGradient|radialGradient|stop)$/.test(name)) shapes++;
      const wrap = moves.groups.map(c => `<g class="${c}">`);
      // A bar rises along itself, so what turns or places it goes round its group.
      if (moves.bar) {
        const placed = attrs.findIndex(([k]) => k === 'transform');
        if (placed >= 0) wrap.push('<g transform="', attrs.splice(placed, 1)[0][1], '">');
        wrap.push(`<g class="${moves.bar} own-bar-${bars++ % BARS}">`);
      }
      const off = '</g>'.repeat(wrap.filter(w => typeof w === 'string' && w.startsWith('<g')).length);
      out.push(...wrap, '<' + name, ...attrs.flatMap(([k, v]) => [` ${k}="`, v, '"']), self ? '/>' : '>');
      if (self) out.push(off); else open.push({ name, known, end: `</${name}>${off}`, at: here });
    }
    if (at < text.length) words(text.length);
    while (open.length) { const o = open.pop(); say(o.at, `<${_short(o.name)}> is never closed.`); out.push(o.end); }
    if (!shapes && !errors.length) errors.push({ line: 1, text: 'Nothing is drawn yet.' });
    const html = (now) => `<svg class="tc tc-own" viewBox="${box}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${out.map(p => typeof p === 'string' ? p : _esc(p.use ? now[p.use] : p.raw)).join('')}</svg>`;
    return { html, errors: _sorted(errors) };
  }
  function _paint(value) {
    if (value === 'none') return { raw: 'none' };
    if (/^url\(#[A-Za-z][\w-]{0,40}\)$/.test(value)) return { raw: value.replace('#', '#own-') };
    const v = _value('color', value);
    return v.bad || v.pieces.length !== 1 ? null : v.pieces[0].use ? { use: v.pieces[0].use } : { raw: v.pieces[0].color };
  }

  /* ── The words ───────────────────────────────────────────────────
     One to a line, name: words. NICE's name goes to the model with a
     message, and the others into pages of the app, so each is letters and
     little else, and short. */
  const PLAIN = /^[\p{L}\p{N}][\p{L}\p{N} .'’-]*$/u;
  const NOUNS = { project: ['Project', 'Projects'], chat: ['Chat', 'Chats'] };
  const SAID = { assistant: 'What NICE is called', greeting: 'Said on a new chat' };

  /** The Words file, read: { assistant, greeting, nouns: { project: [one, many] }, errors }. */
  function words(src) {
    const errors = [], got = { assistant: '', greeting: '', nouns: {} };
    _bare(src, '/*', '*/', errors).split('\n').forEach((row, i) => {
      const say = (text) => errors.push({ line: i + 1, text }), line = row.trim();
      if (!line) return;
      const m = /^([a-z]+)\s*:\s*(.*)$/i.exec(line), key = m && m[1].toLowerCase();
      if (!m) { say('Each line is a name, a colon and its words.'); return; }
      if (!_own(SAID, key) && !_own(NOUNS, key)) { say(`There is nothing called ${_short(key)}. The guide lists them.`); return; }
      const said = m[2].replace(/\s+/g, ' ').trim();
      if (!said) return;
      if (_own(NOUNS, key)) {
        const both = said.split(',').map(s => s.trim());
        if (both.length !== 2 || both.some(w => !PLAIN.test(w) || w.length > 20)) { say(`${key} takes two words, one and many: Voyage, Voyages.`); return; }
        if (both.join() !== NOUNS[key].join()) got.nouns[key] = both;
      } else if (key === 'assistant') {
        if (!PLAIN.test(said) || said.length > 24) { say('A name is letters and numbers, 24 at most.'); return; }
        got.assistant = said;
      } else if (said.length > 60 || !/^[\p{L}\p{N}\p{Extended_Pictographic}\u200d\ufe0f .,!?'’“”:;()–—-]+$/u.test(said)) say('A greeting is one plain line, 60 letters at most.');
      else got.greeting = said;
    });
    return { ...got, errors: _sorted(errors) };
  }

  /* ── To write from ───────────────────────────────────────────── */
  const START = {
    drawing: `<!-- class="voice" grows with the voice -->
<svg viewBox="0 0 400 400">
  <defs>
    <radialGradient id="glow">
      <stop offset="0" stop-color="var(--accent)" stop-opacity=".5"/>
      <stop offset="1" stop-color="var(--accent)" stop-opacity="0"/>
    </radialGradient>
  </defs>

  <circle class="voice" cx="200" cy="200" r="120" fill="url(#glow)"/>

  <g fill="none" stroke="var(--accent)">
    <circle class="turn" cx="200" cy="200" r="150"
      stroke-width="2" stroke-dasharray="2 14"/>
    <circle class="turn-back" cx="200" cy="200" r="112"
      stroke-width="6" stroke-dasharray="90 60"/>
  </g>

  <circle class="breathe voice" cx="200" cy="200" r="34"
    fill="var(--accent)"/>
</svg>
`,
  };

  /** A file in colors, as HTML: one block to a line. `bad` is the line to mark. */
  const INK = {
    css: /(\/\*[\s\S]*?(?:\*\/|$))|((?:^|[;{])\s*[\w-]+)(?=\s*:[^{]*?[;}\n])|(#[0-9a-f]{3,8}\b|'[^'\n]*'|"[^"\n]*"|-?\b\d[\d.]*(?:px|em|rem|%|deg)?|\bvar\([^)\n]*\))/gi,
    drawing: /(<!--[\s\S]*?(?:-->|$))|(<\/?[\w:-]+|\/?>)|("[^"]*"|'[^']*')/g,
    words: /(\/\*[\s\S]*?(?:\*\/|$))|(^[ \t]*[a-z]+(?=\s*:))|((?<=:).+)/gim,
  };
  function ink(kind, src, bad) {
    let out = '', at = 0;
    const put = (text, cls) => { out += cls ? text.split('\n').map(t => t && `<span class="${cls}">${_esc(t)}</span>`).join('\n') : _esc(text); };
    for (const m of src.matchAll(INK[kind])) {
      put(src.slice(at, m.index));
      if (m[2] && kind === 'css') { const lead = m[2].search(/[\w-]+$/); put(m[2].slice(0, lead)); put(m[2].slice(lead), 'k'); }
      else put(m[0], m[1] ? 'c' : m[2] ? 'k' : 'v');
      at = m.index + m[0].length;
    }
    put(src.slice(at));
    return out.split('\n').map((l, i) => `<div${i + 1 === bad ? ' class="is-bad"' : ''}>${l || ' '}</div>`).join('');
  }

  return { MAX, VALUES, PARTS, STATES, PROPS, MOVES, PACES, WHENS, SHAPES, NOUNS, SAID, START, styles, css, pairs, withValues, drawing, words, ink };
})();
