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

   Each also carries smaller moving parts (lights that race or wink, rings
   that spread with the voice, scan lines and the like).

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

  // A four-pointed spark, `s` from its middle to a tip.
  function _spark(cx, cy, s) {
    const a = 0.12 * s, b = 0.32 * s, f = (x, y) => _n(cx + x) + ' ' + _n(cy + y);
    return 'M' + f(0, -s) + 'C' + f(a, -b) + ' ' + f(b, -a) + ' ' + f(s, 0) + 'C' + f(b, a) + ' ' + f(a, b) + ' ' + f(0, s)
         + 'C' + f(-a, b) + ' ' + f(-b, a) + ' ' + f(-s, 0) + 'C' + f(-b, -a) + ' ' + f(-a, -b) + ' ' + f(0, -s) + 'Z';
  }
  // Rings that spread out from the middle and fade, one after the other.
  function _waves(cls, r, n) {
    let out = '';
    for (let i = 0; i < n; i++) out += '<circle class="' + cls + '" style="--n:' + i + '" cx="200" cy="200" r="' + r + '"/>';
    return out;
  }

  /* ── NICE: three rings in its colors around its spark. Quiet, they sit
     one inside the next; with a voice they stretch into crossing orbits. ── */
  function nice() {
    let rings = '';
    for (let i = 1; i <= 3; i++) {
      rings += '<g class="tc-ni-orbit tc-ni-o' + i + '"><ellipse class="tc-ni-ring" cx="200" cy="200" rx="112" ry="112" '
             + 'pathLength="100" stroke="url(#tc-ni-g)"/></g>';
    }
    // Motes drifting round the outside, a glint running round the ring,
    // ripples from the spark, and small sparks that wink on and off.
    const rnd = _rand(7);
    let motes = '', ripples = '', stars = '';
    for (let i = 0; i < 10; i++) {
      const R = 150 + rnd() * 30;
      motes += '<g class="tc-ni-mote" style="--t:' + _n(14 + rnd() * 22) + 's;--d:' + _n(rnd() * -30) + 's">'
             + '<circle class="tc-ni-dot tc-ni-c' + (i % 3 + 1) + '" style="--d:' + _n(rnd() * -3) + 's" cx="200" cy="' + _n(200 - R) + '" r="' + _n(1.6 + rnd() * 2.2) + '"/></g>';
    }
    for (let i = 0; i < 3; i++) ripples += '<circle class="tc-ni-ripple" style="--n:' + i + '" cx="200" cy="200" r="58" stroke="url(#tc-ni-g)"/>';
    [[322, 92, 9, 0], [78, 120, 7, -1.3], [308, 318, 8, -2.4], [96, 300, 6, -0.6]].forEach(([x, y, size, d]) => {
      stars += '<path class="tc-ni-star" style="--d:' + d + 's" fill="url(#tc-ni-g)" d="' + _spark(x, y, size) + '"/>';
    });
    return _svg('tc-nice',
        '<defs><linearGradient id="tc-ni-g" x1="0" y1="0" x2="1" y2="1">'
      +   '<stop offset="0" class="tc-ni-s1"/><stop offset=".5" class="tc-ni-s2"/><stop offset="1" class="tc-ni-s3"/>'
      + '</linearGradient>'
      + '<radialGradient id="tc-ni-rg"><stop offset="0" class="tc-ni-s2" stop-opacity=".55"/><stop offset="1" class="tc-ni-s2" stop-opacity="0"/></radialGradient></defs>'
      + '<circle class="tc-ni-aura" cx="200" cy="200" r="150" fill="url(#tc-ni-rg)"/>'
      + '<circle class="tc-ni-halo" cx="200" cy="200" r="118" stroke="url(#tc-ni-g)"/>'
      + '<g class="tc-ni-ripples">' + ripples + '</g>'
      + '<g>' + motes + '</g>'
      + rings
      + '<circle class="tc-ni-comet" cx="200" cy="200" r="112" pathLength="100"/>'
      + stars
      + '<path class="tc-ni-spark" fill="url(#tc-ni-g)" d="M200 150C206 184 216 194 250 200C216 206 206 216 200 250'
      +   'C194 216 184 206 150 200C184 194 194 184 200 150Z"/>'
      + '<path class="tc-ni-glint" d="' + _spark(200, 200, 50) + '"/>');
  }

  /* ── LCARS: a warp core between two console brackets ── */
  function lcars() {
    // One bracket: `flip` draws it mirrored, for the right-hand side.
    const frame = (c, flip) => {
      const tf = flip ? ' transform="translate(400 0) scale(-1 1)"' : '';
      return '<path class="' + c[0] + '"' + tf + ' d="M76 30H150V46H96Q76 46 76 66V118H36V70Q36 30 76 30Z"/>'
        + '<rect class="tc-lc-blk ' + c[1] + '"' + tf + ' style="--i:0" x="36" y="124" width="40" height="44"/>'
        + '<rect class="tc-lc-blk ' + c[2] + '"' + tf + ' style="--i:1" x="36" y="174" width="40" height="52"/>'
        + '<rect class="tc-lc-blk ' + c[3] + '"' + tf + ' style="--i:2" x="36" y="232" width="40" height="44"/>'
        + '<path class="' + c[4] + '"' + tf + ' d="M36 282H76V334Q76 354 96 354H150V370H76Q36 370 36 330Z"/>';
    };
    const LEFT = ['tc-lc-a', 'tc-lc-b', 'tc-lc-c', 'tc-lc-d', 'tc-lc-b'], RIGHT = ['tc-lc-b', 'tc-lc-d', 'tc-lc-a', 'tc-lc-c', 'tc-lc-a'];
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
    // Activity lights between the arms, bolts of light down the column,
    // a sheen that runs down each bracket, and rings off the chamber.
    let lites = '';
    for (let i = 0; i < 5; i++) {
      const x = _n(157 + i * 17.6), c = 'tc-lc-' + 'acdba'[i];
      lites += '<rect class="tc-lc-lite ' + c + '" style="--i:' + i + '" x="' + x + '" y="31" width="15.6" height="8" rx="2"/>'
             + '<rect class="tc-lc-lite ' + c + '" style="--i:' + (4 - i) + '" x="' + x + '" y="361" width="15.6" height="8" rx="2"/>';
    }
    // The sheen is kept to the brackets' own shape.
    const extras = lites
      + '<g clip-path="url(#tc-lc-clip)">'
      +   '<rect class="tc-lc-sweep" x="36" y="-4" width="114" height="34"/>'
      +   '<rect class="tc-lc-sweep tc-lc-sweep2" x="250" y="-4" width="114" height="34"/>'
      + '</g>'
      + '<g class="tc-lc-waves">'
      +   '<rect class="tc-lc-wave" style="--n:0" x="150" y="174" width="100" height="52" rx="26"/>'
      +   '<rect class="tc-lc-wave" style="--n:1" x="150" y="174" width="100" height="52" rx="26"/>'
      + '</g>';
    const bolts = '<rect class="tc-lc-bolt" style="--dir:1" x="197" y="40" width="6" height="26" rx="3"/>'
      + '<rect class="tc-lc-bolt" style="--dir:-1" x="197" y="334" width="6" height="26" rx="3"/>';
    return _svg('tc-lcars',
        '<defs><clipPath id="tc-lc-clip">' + frame(LEFT) + frame(RIGHT, true) + '</clipPath></defs>'
      + frame(LEFT) + frame(RIGHT, true)
      + label(72, 'end', [[164, '03-284'], [222, '47'], [272, '112-9']])
      + label(328, 'start', [[164, '61'], [222, '20-553'], [272, '08']])
      + extras + column + bolts + pills
      + '<rect class="tc-lc-shell" x="150" y="174" width="100" height="52" rx="26"/>'
      + '<rect class="tc-lc-glow" x="163" y="185" width="74" height="30" rx="15"/>'
      + '<rect class="tc-lc-hot" x="180" y="194" width="40" height="12" rx="6"/>');
  }

  /* ── The Grid: a disc of light ── */
  function grid() {
    let grips = '';
    for (let i = 0; i < 3; i++) grips += '<rect class="tc-gr-grip" style="--i:' + i + '" x="192" y="21" width="16" height="12" rx="2" transform="rotate(' + (i * 120) + ' 200 200)"/>';
    // Lights racing round the rim, power running along the spokes, rings
    // turning inside the hub, a beam that scans the disc, and shock rings.
    let spokes = '';
    for (let i = 0; i < 8; i++) spokes += '<path class="tc-gr-spoke" d="M200 96V60" transform="rotate(' + (i * 45 + 22.5) + ' 200 200)"/>';
    return _svg('tc-grid',
        '<defs><clipPath id="tc-gr-clip"><circle cx="200" cy="200" r="172"/></clipPath></defs>'
      + '<g class="tc-gr-shocks">' + _waves('tc-gr-shock', 92, 2) + '</g>'
      + '<circle class="tc-gr-outer" cx="200" cy="200" r="172"/>'
      + '<circle class="tc-gr-comet" cx="200" cy="200" r="172" pathLength="100"/>'
      + grips
      + '<circle class="tc-gr-band" cx="200" cy="200" r="148"/>'
      + '<circle class="tc-gr-arcs" cx="200" cy="200" r="148"/>'
      + spokes
      + '<circle class="tc-gr-ticks" cx="200" cy="200" r="120"/>'
      + '<circle class="tc-gr-comet tc-gr-comet2" cx="200" cy="200" r="120" pathLength="100"/>'
      + '<circle class="tc-gr-ring" cx="200" cy="200" r="92"/>'
      + '<circle class="tc-gr-hub" cx="200" cy="200" r="68"/>'
      + '<circle class="tc-gr-inner2" cx="200" cy="200" r="56"/>'
      + '<circle class="tc-gr-inner" cx="200" cy="200" r="42"/>'
      + '<g clip-path="url(#tc-gr-clip)"><rect class="tc-gr-beam" x="28" y="29" width="344" height="1.5"/></g>'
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
    // Code falling behind the glyph, a bright band sweeping the rings, a
    // light running round the outside, and rings off the middle.
    let rain = '';
    [140, 158, 176, 224, 242, 260].forEach((x) => {
      let col = '';
      for (let j = 0; j < 10; j++) {
        col += '<tspan x="' + x + '" dy="' + (j ? 15 : 0) + '"' + (j === 9 ? ' class="tc-mx-lead"' : ' fill-opacity="' + _n(0.15 + j * 0.09) + '"') + '>'
             + MX_GLYPHS[Math.floor(rnd() * MX_GLYPHS.length)] + '</tspan>';
      }
      rain += '<text class="tc-mx-drop" style="--t:' + _n(2.4 + rnd() * 3) + 's;--d:' + _n(rnd() * -5) + 's" x="' + x + '" y="122" text-anchor="middle">' + col + '</text>';
    });
    let big = '';
    ['ツ', 'ネ', 'ヰ', 'ヲ'].forEach((g, i) => {
      big += '<text class="tc-mx-big" style="--n:' + i + '" x="200" y="200" text-anchor="middle" dominant-baseline="central">' + g + '</text>';
    });
    return _svg('tc-matrix',
        '<defs>' + defs
      + '<radialGradient id="tc-mx-fade"><stop offset="0" stop-color="#00ff41" stop-opacity=".55"/><stop offset="1" stop-color="#00ff41" stop-opacity="0"/></radialGradient>'
      + '<clipPath id="tc-mx-clip"><circle cx="200" cy="200" r="78"/></clipPath></defs>'
      + '<circle class="tc-mx-orbit" cx="200" cy="200" r="187"/>'
      + '<circle class="tc-mx-comet" cx="200" cy="200" r="187" pathLength="100"/>'
      + '<g class="tc-mx-waves">' + _waves('tc-mx-wave', 80, 2) + '</g>'
      + rings
      + '<circle class="tc-mx-sweep" cx="200" cy="200" r="139" pathLength="100"/>'
      + '<g class="tc-mx-rain" clip-path="url(#tc-mx-clip)">' + rain + '</g>'
      + '<circle class="tc-mx-rim" cx="200" cy="200" r="80"/>'
      + '<circle class="tc-mx-core" cx="200" cy="200" r="60" fill="url(#tc-mx-fade)"/>'
      + '<g class="tc-mx-glitch">' + big + '</g>');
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
    for (let i = 0; i < 5; i++) ticks += '<rect class="tc-cy-tick" style="--t:' + _n((4 - i) * 0.18) + '" x="20" y="' + (135 + i * 14) + '" width="' + (i === 2 ? 12 : 7) + '" height="2"/>'
      + '<rect class="tc-cy-tick" style="--t:' + _n((4 - i) * 0.18) + '" x="' + (i === 2 ? 368 : 373) + '" y="' + (209 + i * 14) + '" width="' + (i === 2 ? 12 : 7) + '" height="2"/>';
    // A second set of bars a step to the side in the other color, scan
    // lines rolling over the panel, a light tracing its edge, slices that
    // flash across it, a live light, and a line of data running beneath.
    const DATA = '3F A1 77 0C E9 5B 42 D0 18 9A 6E F3 27 B4 ';
    return _svg('tc-cyber',
        '<defs><clipPath id="tc-cy-clip"><polygon points="' + PANEL + '"/></clipPath>'
      + '<clipPath id="tc-cy-mq"><rect x="40" y="302" width="250" height="16"/></clipPath>'
      + '<pattern id="tc-cy-ln" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="1" fill="#00fff5"/></pattern></defs>'
      + '<g class="tc-cy-all">'
      +   '<polygon class="tc-cy-ghost" points="' + PANEL + '"/>'
      +   '<polygon class="tc-cy-panel" points="' + PANEL + '"/>'
      +   '<polygon class="tc-cy-notch" points="324,105 360,105 360,141"/>'
      +   '<polygon class="tc-cy-notch" points="40,259 40,295 76,295"/>'
      +   '<text class="tc-cy-tag" x="42" y="95">VOX//LINK</text>'
      +   '<text class="tc-cy-tag tc-cy-tag2" x="358" y="314" text-anchor="end">CH.07</text>'
      +   '<text class="tc-cy-live" x="306" y="95" text-anchor="end">LIVE</text>'
      +   '<circle class="tc-cy-rec" cx="314" cy="91" r="3.5"/>'
      +   '<g clip-path="url(#tc-cy-mq)"><text class="tc-cy-data" x="40" y="313" textLength="600">' + DATA + DATA + '</text></g>'
      +   ticks
      +   '<g clip-path="url(#tc-cy-clip)">'
      +     '<rect class="tc-cy-lines" x="40" y="97" width="320" height="204" fill="url(#tc-cy-ln)"/>'
      +     '<rect class="tc-cy-base" x="40" y="199.5" width="320" height="1"/>'
      +     '<use class="tc-cy-echo" href="#tc-cy-b"/>'
      +     '<g class="tc-cy-bars" id="tc-cy-b">' + bars + '</g>'
      +     '<rect class="tc-cy-scan" x="40" y="105" width="320" height="3"/>'
      +     '<rect class="tc-cy-slice" x="40" y="110" width="320" height="8"/>'
      +     '<rect class="tc-cy-slice tc-cy-slice2" x="40" y="110" width="320" height="5"/>'
      +   '</g>'
      +   '<polygon class="tc-cy-trace" points="' + PANEL + '" pathLength="100"/>'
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
    // Markers running round the rim, a gauge each side that fills with the
    // voice, a line scanning the scope, contacts the sweep picks up, pings
    // off the middle, and a box that draws itself around a lock.
    const blips = [[250, 140, 0.2], [262, 236, 0.6], [150, 240, 1.16]].map(([x, y, d]) =>
      '<circle class="tc-rx-blip" style="--d:' + d + 's" cx="' + x + '" cy="' + y + '" r="3.5"/>').join('');
    const gauge = (cls) => '<path class="' + cls + '" pathLength="100" d="M71.8 274A148 148 0 0 1 71.8 126"/>'
      + '<path class="' + cls + '" pathLength="100" d="M328.2 274A148 148 0 0 0 328.2 126"/>';
    return _svg('tc-rx',
        '<defs><clipPath id="tc-rx-clip"><circle cx="200" cy="200" r="118"/></clipPath></defs>'
      + '<circle class="tc-rx-rim" cx="200" cy="200" r="172"/>'
      + '<circle class="tc-rx-run" cx="200" cy="200" r="172" pathLength="100"/>'
      + '<circle class="tc-rx-run tc-rx-run2" cx="200" cy="200" r="172" pathLength="100"/>'
      + '<circle class="tc-rx-ticks" cx="200" cy="200" r="161"/>'
      + marks
      + gauge('tc-rx-track') + gauge('tc-rx-gauge')
      + '<circle class="tc-rx-arc" cx="200" cy="200" r="136"/>'
      + '<circle class="tc-rx-dash" cx="200" cy="200" r="120"/>'
      + '<g clip-path="url(#tc-rx-clip)"><rect class="tc-rx-scan" x="82" y="82" width="236" height="1.5"/></g>'
      + '<path class="tc-rx-sweep" d="M200 200L200 80A120 120 0 0 1 284.9 115.1Z"/>'
      + blips
      + '<g class="tc-rx-pings">' + _waves('tc-rx-ping', 40, 2) + '</g>'
      + hairs + brackets
      + '<rect class="tc-rx-lock" x="134" y="134" width="132" height="132"/>'
      + '<polygon class="tc-rx-dia2" points="200,172 228,200 200,228 172,200"/>'
      + '<polygon class="tc-rx-dia" points="200,184 216,200 200,216 184,200"/>'
      + '<circle class="tc-rx-pin" cx="200" cy="200" r="3.5"/>');
  }

  /* ── 16-BIT: a pixel level meter ── */
  function bit16() {
    const K = [0.5, 0.75, 0.62, 0.95, 1.05, 0.85, 1.0, 0.68, 0.48];
    const D = [-0.3, -1.1, -0.7, -0.1, -1.4, -0.5, -0.9, -1.3, -0.2];
    let bars = '';
    K.forEach((k, i) => { bars += '<i style="--i:' + i + ';--k:' + k + ';--d:' + D[i] + 's"><b></b></i>'; });
    // Lights chasing round the border, and pixel stars winking around it.
    const chase = ['t', 'r', 'b', 'l'].map(side => '<span class="tc-16-m tc-16-m' + side + '"></span>').join('');
    const stars = [[8, 14, '#e2b714', -0.2], [88, 10, '#7fd0ff', -1.1], [5, 76, '#fff', -1.7], [90, 84, '#e2b714', -0.7], [47, 3, '#ff5a5a', -2.1], [53, 94, '#7fd0ff', -1.4]]
      .map(([x, y, c, d]) => '<span class="tc-16-star" style="--x:' + x + '%;--y:' + y + '%;--sc:' + c + ';--d:' + d + 's"></span>').join('');
    return '<div class="tc tc-16" aria-hidden="true">' + stars + '<div class="tc-16-frame"><div class="tc-16-bars">' + bars + '</div>' + chase + '</div></div>';
  }

  /* ── The Office: a conference speakerphone ── */
  function office() {
    const TRI = '200,80 303.9,260 96.1,260';
    let legs = '', lcd = '', arcs = '';
    for (let i = 0; i < 3; i++) {
      legs += '<g transform="rotate(' + (i * 120) + ' 200 200)">'
            +   '<path class="tc-of-mic" d="M190 92H210M192 99H208M194 106H206"/>'
            +   '<circle class="tc-of-led" style="--i:' + i + '" cx="200" cy="66" r="6"/>'
            + '</g>';
      // Sound arriving at each microphone while it listens.
      arcs += '<g transform="rotate(' + (i * 120) + ' 200 200)">'
            +   '<path class="tc-of-in" style="--n:0" d="M157.4 36.2A52 52 0 0 1 242.6 36.2"/>'
            +   '<path class="tc-of-in" style="--n:1" d="M167.2 43.1A40 40 0 0 1 232.8 43.1"/>'
            + '</g>';
    }
    for (let i = 0; i < 8; i++) lcd += '<rect class="tc-of-seg" style="--t:' + _n(0.04 + i * 0.11) + '" x="' + (174 + i * 6.7) + '" y="279" width="4.6" height="8"/>';
    return _svg('tc-office',
        '<defs><pattern id="tc-of-dots" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45 200 200)">'
      +   '<circle cx="4" cy="4" r="1.7"/></pattern>'
      + '<mask id="tc-of-m"><polygon points="' + TRI + '" fill="#fff" stroke="#fff" stroke-width="76" stroke-linejoin="round"/></mask></defs>'
      + '<g transform="translate(0 22)">'
      +   '<g class="tc-of-waves">'
      +     '<circle class="tc-of-wave" style="--n:0" cx="200" cy="200" r="100"/>'
      +     '<circle class="tc-of-wave" style="--n:1" cx="200" cy="200" r="100"/>'
      +     '<circle class="tc-of-wave" style="--n:2" cx="200" cy="200" r="100"/>'
      +   '</g>'
      +   '<g class="tc-of-ins">' + arcs + '</g>'
          // The phone itself, which lifts a touch with the voice: a sheen
          // crosses it now and then, a ring round the speaker shows the
          // level, and the cone moves.
      +   '<g class="tc-of-phone">'
      +     '<polygon class="tc-of-body" points="' + TRI + '"/>'
      +     '<polygon class="tc-of-top" points="' + TRI + '"/>'
      +     '<g mask="url(#tc-of-m)"><rect class="tc-of-gloss" x="-90" y="-20" width="46" height="440"/></g>'
      +     legs
      +     '<circle class="tc-of-level" cx="200" cy="200" r="67" pathLength="100" transform="rotate(-90 200 200)"/>'
      +     '<circle class="tc-of-well" cx="200" cy="200" r="62"/>'
      +     '<circle class="tc-of-grille" cx="200" cy="200" r="57" fill="url(#tc-of-dots)"/>'
      +     '<circle class="tc-of-cone" cx="200" cy="200" r="38"/>'
      +     '<circle class="tc-of-cone" cx="200" cy="200" r="20"/>'
      +     '<rect class="tc-of-lcd" x="169" y="275" width="62" height="16" rx="3"/>'
      +     lcd
      +   '</g>'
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
