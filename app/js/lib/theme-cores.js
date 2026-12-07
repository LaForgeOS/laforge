/* ═══════════════════════════════════════════════════════════════════
   La Forge — Theme cores
   The centerpiece each theme shows on the voice screen, beside HAL's eye
   and the JARVIS reactor which have modules of their own:

     nice       three rings in NICE's colors around its spark
     lcars      a warp core between two console brackets
     grid       a disc of light
     matrix     rings of code around a changing glyph
     cyberpunk  a neon voice panel
     rx-78-2    a targeting reticle
     16bit      a pixel level meter
     office     a conference speakerphone

   Each is plain markup. The styles (app.css, "Theme cores") move it from
   two things CoreReactor writes on <html>: `data-jv-state` (idle,
   listening, streaming, speaking) and `--jv-vol`, the loudness of
   whoever is talking, from 0 to 1.
═══════════════════════════════════════════════════════════════════ */
const ThemeCores = (() => {
  const _svg = (cls, body) => '<svg class="tc ' + cls + '" viewBox="0 0 400 400" '
    + 'preserveAspectRatio="xMidYMid meet" aria-hidden="true">' + body + '</svg>';
  const _n = (v) => String(Math.round(v * 10) / 10);

  // The same "random" numbers every time, so a core is drawn the same way twice.
  function _rand(seed) {
    let s = seed;
    return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  }

  /* ── NICE: three rings in its colors around its spark. Quiet, they sit
     one inside the next; with a voice they stretch into crossing orbits. ── */
  function nice() {
    let rings = '';
    for (let i = 1; i <= 3; i++) {
      rings += '<g class="tc-ni-orbit tc-ni-o' + i + '"><ellipse class="tc-ni-ring" cx="200" cy="200" rx="112" ry="112" '
             + 'pathLength="100" stroke="url(#tc-ni-g)"/></g>';
    }
    return _svg('tc-nice',
        '<defs><linearGradient id="tc-ni-g" x1="0" y1="0" x2="1" y2="1">'
      +   '<stop offset="0" class="tc-ni-s1"/><stop offset=".5" class="tc-ni-s2"/><stop offset="1" class="tc-ni-s3"/>'
      + '</linearGradient></defs>'
      + '<circle class="tc-ni-halo" cx="200" cy="200" r="118" stroke="url(#tc-ni-g)"/>'
      + rings
      + '<path class="tc-ni-spark" fill="url(#tc-ni-g)" d="M200 150C206 184 216 194 250 200C216 206 206 216 200 250'
      +   'C194 216 184 206 150 200C184 194 194 184 200 150Z"/>');
  }

  /* ── LCARS: a warp core between two console brackets ── */
  function lcars() {
    const frame = (c) =>
        '<path class="' + c[0] + '" d="M76 30H150V46H96Q76 46 76 66V118H36V70Q36 30 76 30Z"/>'
      + '<rect class="tc-lc-blk ' + c[1] + '" style="--i:0" x="36" y="124" width="40" height="44"/>'
      + '<rect class="tc-lc-blk ' + c[2] + '" style="--i:1" x="36" y="174" width="40" height="52"/>'
      + '<rect class="tc-lc-blk ' + c[3] + '" style="--i:2" x="36" y="232" width="40" height="44"/>'
      + '<path class="' + c[4] + '" d="M36 282H76V334Q76 354 96 354H150V370H76Q36 370 36 330Z"/>';
    const label = (x, anchor, rows) => rows.map(([y, t]) =>
      '<text class="tc-lc-label" x="' + x + '" y="' + y + '" text-anchor="' + anchor + '">' + t + '</text>').join('');
    let column = '';
    for (let i = 0; i < 7; i++) {
      const w = 54 + i * 4, x = 200 - w / 2;
      column += '<rect class="tc-lc-seg" style="--i:' + i + '" x="' + x + '" y="' + (43 + i * 19) + '" width="' + w + '" height="14" rx="7"/>'
              + '<rect class="tc-lc-seg" style="--i:' + i + '" x="' + x + '" y="' + (343 - i * 19) + '" width="' + w + '" height="14" rx="7"/>';
    }
    let pills = '';
    [0.06, 0.22, 0.42, 0.62].forEach((t, i) => {
      pills += '<rect class="tc-lc-pill" style="--t:' + t + '" x="' + (130 - i * 15) + '" y="189" width="10" height="22" rx="5"/>'
             + '<rect class="tc-lc-pill" style="--t:' + t + '" x="' + (260 + i * 15) + '" y="189" width="10" height="22" rx="5"/>';
    });
    return _svg('tc-lcars',
        '<g>' + frame(['tc-lc-a', 'tc-lc-b', 'tc-lc-c', 'tc-lc-d', 'tc-lc-b']) + '</g>'
      + '<g transform="translate(400 0) scale(-1 1)">' + frame(['tc-lc-b', 'tc-lc-d', 'tc-lc-a', 'tc-lc-c', 'tc-lc-a']) + '</g>'
      + label(72, 'end', [[164, '03-284'], [222, '47'], [272, '112-9']])
      + label(328, 'start', [[164, '61'], [222, '20-553'], [272, '08']])
      + column + pills
      + '<rect class="tc-lc-shell" x="150" y="174" width="100" height="52" rx="26"/>'
      + '<rect class="tc-lc-glow" x="163" y="185" width="74" height="30" rx="15"/>');
  }

  /* ── The Grid: a disc of light ── */
  function grid() {
    let grips = '';
    for (let i = 0; i < 3; i++) grips += '<rect class="tc-gr-grip" x="192" y="21" width="16" height="12" rx="2" transform="rotate(' + (i * 120) + ' 200 200)"/>';
    return _svg('tc-grid',
        '<circle class="tc-gr-outer" cx="200" cy="200" r="172"/>'
      + grips
      + '<circle class="tc-gr-band" cx="200" cy="200" r="148"/>'
      + '<circle class="tc-gr-arcs" cx="200" cy="200" r="148"/>'
      + '<circle class="tc-gr-ticks" cx="200" cy="200" r="120"/>'
      + '<circle class="tc-gr-ring" cx="200" cy="200" r="92"/>'
      + '<circle class="tc-gr-hub" cx="200" cy="200" r="68"/>'
      + '<circle class="tc-gr-eye" cx="200" cy="200" r="20"/>'
      + '<circle class="tc-gr-dot" cx="200" cy="200" r="5"/>');
  }

  /* ── The Matrix: rings of code around a changing glyph ── */
  const MX_GLYPHS = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789';
  const MX_RINGS = [
    { r: 168, n: 60, cls: 'tc-mx-r1' },
    { r: 139, n: 48, cls: 'tc-mx-r2' },
    { r: 110, n: 36, cls: 'tc-mx-r3' },
  ];
  function matrix() {
    const rnd = _rand(1999);
    let defs = '', rings = '';
    MX_RINGS.forEach((ring, k) => {
      const id = 'tc-mx-p' + (k + 1);
      defs += '<path id="' + id + '" d="M200 ' + (200 - ring.r) + 'a' + ring.r + ' ' + ring.r + ' 0 1 1 -0.01 0"/>';
      let text = '';
      for (let i = 0; i < ring.n; i++) {
        const g = MX_GLYPHS[Math.floor(rnd() * MX_GLYPHS.length)];
        text += rnd() < 0.16 ? '<tspan class="tc-mx-hot" style="--d:' + _n(rnd() * -4) + 's">' + g + '</tspan>' : g;
      }
      const len = 2 * Math.PI * ring.r * (1 - 1 / ring.n);
      rings += '<g class="tc-mx-ring ' + ring.cls + '"><text><textPath href="#' + id + '" textLength="' + _n(len) + '" lengthAdjust="spacing">' + text + '</textPath></text></g>';
    });
    let big = '';
    ['ツ', 'ネ', 'ヰ', 'ヲ'].forEach((g, i) => {
      big += '<text class="tc-mx-big" style="--n:' + i + '" x="200" y="200" text-anchor="middle" dominant-baseline="central">' + g + '</text>';
    });
    return _svg('tc-matrix',
        '<defs>' + defs
      + '<radialGradient id="tc-mx-fade"><stop offset="0" stop-color="#00ff41" stop-opacity=".55"/><stop offset="1" stop-color="#00ff41" stop-opacity="0"/></radialGradient></defs>'
      + rings
      + '<circle class="tc-mx-rim" cx="200" cy="200" r="80"/>'
      + '<circle class="tc-mx-core" cx="200" cy="200" r="60" fill="url(#tc-mx-fade)"/>'
      + big);
  }

  /* ── Cyberpunk: a neon voice panel ── */
  function cyberpunk() {
    const rnd = _rand(2077);
    const PANEL = '40,105 315,105 360,150 360,295 85,295 40,250';
    let bars = '';
    for (let i = 0; i < 25; i++) {
      const d = Math.abs(i - 12) / 12;
      const k = 0.3 + 0.7 * Math.cos(d * Math.PI / 2) ** 2 * (0.7 + rnd() * 0.3);
      bars += '<g class="tc-cy-jit" style="--d:' + _n(rnd() * -2) + 's;--t:' + _n(0.5 + rnd() * 0.7) + 's">'
            + '<rect class="tc-cy-bar" style="--i:' + i + ';--k:' + _n(k) + '" x="' + (197 + (i - 12) * 11) + '" y="125" width="6" height="150" rx="1"/></g>';
    }
    let ticks = '';
    for (let i = 0; i < 5; i++) ticks += '<rect class="tc-cy-tick" x="20" y="' + (135 + i * 14) + '" width="' + (i === 2 ? 12 : 7) + '" height="2"/>'
      + '<rect class="tc-cy-tick" x="' + (i === 2 ? 368 : 373) + '" y="' + (209 + i * 14) + '" width="' + (i === 2 ? 12 : 7) + '" height="2"/>';
    return _svg('tc-cyber',
        '<defs><clipPath id="tc-cy-clip"><polygon points="' + PANEL + '"/></clipPath></defs>'
      + '<g class="tc-cy-all">'
      +   '<polygon class="tc-cy-ghost" points="' + PANEL + '"/>'
      +   '<polygon class="tc-cy-panel" points="' + PANEL + '"/>'
      +   '<polygon class="tc-cy-notch" points="324,105 360,105 360,141"/>'
      +   '<polygon class="tc-cy-notch" points="40,259 40,295 76,295"/>'
      +   '<text class="tc-cy-tag" x="42" y="95">VOX//LINK</text>'
      +   '<text class="tc-cy-tag tc-cy-tag2" x="358" y="314" text-anchor="end">CH.07</text>'
      +   ticks
      +   '<g clip-path="url(#tc-cy-clip)">'
      +     '<rect class="tc-cy-base" x="40" y="199.5" width="320" height="1"/>'
      +     '<g class="tc-cy-bars">' + bars + '</g>'
      +     '<rect class="tc-cy-scan" x="40" y="105" width="320" height="3"/>'
      +   '</g>'
      + '</g>');
  }

  /* ── RX-78-2: a targeting reticle ── */
  function rx782() {
    let marks = '', hairs = '', brackets = '';
    for (let i = 0; i < 4; i++) {
      marks += '<polygon class="tc-rx-mark" points="191,20 209,20 200,36" transform="rotate(' + (i * 90) + ' 200 200)"/>';
      hairs += '<path class="tc-rx-hair" d="M200 98V152" transform="rotate(' + (i * 90) + ' 200 200)"/>';
    }
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([x, y]) => {
      const cx = 200 + x * 66, cy = 200 + y * 66;
      brackets += '<path class="tc-rx-br" style="--x:' + x + ';--y:' + y + '" d="M' + cx + ' ' + (cy - y * 24) + 'V' + cy + 'H' + (cx - x * 24) + '"/>';
    });
    return _svg('tc-rx',
        '<circle class="tc-rx-rim" cx="200" cy="200" r="172"/>'
      + '<circle class="tc-rx-ticks" cx="200" cy="200" r="161"/>'
      + marks
      + '<circle class="tc-rx-arc" cx="200" cy="200" r="136"/>'
      + '<circle class="tc-rx-dash" cx="200" cy="200" r="120"/>'
      + '<path class="tc-rx-sweep" d="M200 200L200 80A120 120 0 0 1 284.9 115.1Z"/>'
      + hairs + brackets
      + '<polygon class="tc-rx-dia" points="200,184 216,200 200,216 184,200"/>'
      + '<circle class="tc-rx-pin" cx="200" cy="200" r="3.5"/>');
  }

  /* ── 16-BIT: a pixel level meter ── */
  function bit16() {
    const K = [0.5, 0.75, 0.62, 0.95, 1.05, 0.85, 1.0, 0.68, 0.48];
    const D = [-0.3, -1.1, -0.7, -0.1, -1.4, -0.5, -0.9, -1.3, -0.2];
    let bars = '';
    K.forEach((k, i) => { bars += '<i style="--i:' + i + ';--k:' + k + ';--d:' + D[i] + 's"><b></b></i>'; });
    return '<div class="tc tc-16" aria-hidden="true"><div class="tc-16-frame"><div class="tc-16-bars">' + bars + '</div></div></div>';
  }

  /* ── The Office: a conference speakerphone ── */
  function office() {
    const TRI = '200,80 303.9,260 96.1,260';
    let legs = '', lcd = '';
    for (let i = 0; i < 3; i++) {
      legs += '<g transform="rotate(' + (i * 120) + ' 200 200)">'
            +   '<path class="tc-of-mic" d="M190 92H210M192 99H208M194 106H206"/>'
            +   '<circle class="tc-of-led" cx="200" cy="66" r="6"/>'
            + '</g>';
    }
    for (let i = 0; i < 8; i++) lcd += '<rect class="tc-of-seg" style="--t:' + _n(0.04 + i * 0.11) + '" x="' + (174 + i * 6.7) + '" y="279" width="4.6" height="8"/>';
    return _svg('tc-office',
        '<defs><pattern id="tc-of-dots" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45 200 200)">'
      +   '<circle cx="4" cy="4" r="1.7"/></pattern></defs>'
      + '<g transform="translate(0 22)">'
      +   '<g class="tc-of-waves">'
      +     '<circle class="tc-of-wave" style="--n:0" cx="200" cy="200" r="100"/>'
      +     '<circle class="tc-of-wave" style="--n:1" cx="200" cy="200" r="100"/>'
      +     '<circle class="tc-of-wave" style="--n:2" cx="200" cy="200" r="100"/>'
      +   '</g>'
      +   '<polygon class="tc-of-body" points="' + TRI + '"/>'
      +   '<polygon class="tc-of-top" points="' + TRI + '"/>'
      +   legs
      +   '<circle class="tc-of-well" cx="200" cy="200" r="62"/>'
      +   '<circle class="tc-of-grille" cx="200" cy="200" r="57" fill="url(#tc-of-dots)"/>'
      +   '<rect class="tc-of-lcd" x="169" y="275" width="62" height="16" rx="3"/>'
      +   lcd
      + '</g>');
  }

  const BY_THEME = { nice, 'nice-dark': nice, lcars, grid, matrix, cyberpunk, 'rx-78-2': rx782, '16bit': bit16, office, 'office-dark': office };

  // The markup for a theme's core, or '' for a theme without one here.
  function html(themeId) {
    const draw = BY_THEME[themeId];
    return draw ? draw() : '';
  }
  function has(themeId) { return typeof BY_THEME[themeId] === 'function'; }

  return { html, has };
})();
