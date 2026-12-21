/* laforgeos.com front page: the two pictures in the hero and the scroll
   reveals. The page reads whole without this file: the models' names stand
   around NICE and the log shows the first scene's steps. With it, sections
   fade in as they reach the screen, sparks fly off the forge behind the
   mark, and the map plays NICE handing work between models, step by step,
   in a loop. Both pictures are drawn in points of light on a canvas, timed
   by the clock so a fast screen and a slow one move alike. People who ask
   their system for less motion get both pictures still and every section
   shown at once. */
(function () {
  'use strict';
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.documentElement.classList.add('js');

  // ── Reveals ──────────────────────────────────────────────────────────
  var reveal = document.querySelectorAll('[data-reveal]');
  if (still || !('IntersectionObserver' in window)) {
    for (var j = 0; j < reveal.length; j++) reveal[j].classList.add('is-in');
  } else {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        e.target.classList.add('is-in');
        io.unobserve(e.target);
      });
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.12 });
    for (var k = 0; k < reveal.length; k++) io.observe(reveal[k]);
  }

  // ── Light ────────────────────────────────────────────────────────────
  // Every mark in both pictures is one soft round light, stamped at a size
  // and a strength. Lights add up where they overlap.
  var TURN = Math.PI * 2;
  var PAINT = { ink: '#ffffff', sky: '#7fb2ff', lilac: '#b9a3ff', rose: '#ff9ecb', mint: '#7ff0c0', warm: '#ffcf9e' };
  var glow = {};
  Object.keys(PAINT).forEach(function (name) {
    var sprite = document.createElement('canvas'); sprite.width = sprite.height = 64;
    var g = sprite.getContext && sprite.getContext('2d');
    if (!g) return;
    var fall = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    fall.addColorStop(0, PAINT[name] + 'ff'); fall.addColorStop(0.22, PAINT[name] + '88');
    fall.addColorStop(0.55, PAINT[name] + '22'); fall.addColorStop(1, PAINT[name] + '00');
    g.fillStyle = fall; g.fillRect(0, 0, 64, 64);
    glow[name] = sprite;
  });
  function stamp(ctx, x, y, size, alpha, name) {
    if (!(alpha > 0.004)) return;
    ctx.globalAlpha = alpha > 1 ? 1 : alpha;
    ctx.drawImage(glow[name], x - size / 2, y - size / 2, size, size);
  }
  function seeded(seed) {
    return function () {
      seed = seed + 0x6D2B79F5 | 0;
      var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  // A canvas as sharp as the screen, up to twice its size in CSS pixels.
  function fit(f) {
    var box = f.canvas.getBoundingClientRect();
    if (!box.width) return false;
    var ratio = Math.min(window.devicePixelRatio || 1, 2);
    f.wide = box.width; f.high = box.height; f.ratio = ratio;
    f.canvas.width = Math.round(box.width * ratio); f.canvas.height = Math.round(box.height * ratio);
    return true;
  }
  function begin(f) {
    var c = f.ctx;
    c.setTransform(f.ratio, 0, 0, f.ratio, 0, 0);
    c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
    c.clearRect(0, 0, f.wide, f.high);
    c.globalCompositeOperation = 'lighter';
  }
  function field(canvas) {
    var ctx = canvas && canvas.getContext && canvas.getContext('2d');
    return ctx && glow.ink ? { canvas: canvas, ctx: ctx, seen: true } : null;
  }

  // ── The forge: sparks behind the mark ────────────────────────────────
  // Every few seconds the forge strikes: a fan of sparks leaves the mark,
  // arcs out and falls, and a ring of light spreads on the floor under it.
  // Between strikes, embers rise and drift.
  var mark = document.querySelector('.hero-mark');
  var forge = mark && field(document.querySelector('.hero-field'));
  if (forge) { forge.sparks = []; forge.dust = []; forge.struck = -1e9; forge.next = 700; forge.due = 0; forge.random = seeded(20261221); }
  function placeForge() {
    if (!forge || !fit(forge)) return;
    var box = forge.canvas.getBoundingClientRect(), m = mark.getBoundingClientRect(), r = forge.random;
    forge.ox = m.left + m.width / 2 - box.left; forge.oy = m.top + m.height / 2 - box.top;
    forge.unit = Math.max(0.62, Math.min(1.2, forge.wide / 1100));
    if (!forge.dust.length) for (var i = 0; i < 110; i++) forge.dust.push({ x: r(), y: r(), size: 2.5 + r() * 5, beat: r() * TURN, rise: 0.3 + r() });
  }
  function strike(now) {
    var r = forge.random, u = forge.unit;
    forge.struck = now;
    for (var i = 0; i < 70; i++) {
      var a = -Math.PI / 2 + (r() - 0.5) * 2.9, speed = (70 + r() * r() * 440) * u, pick = r();
      forge.sparks.push({
        x: forge.ox + (r() - 0.5) * 18 * u, y: forge.oy + (r() - 0.5) * 18 * u,
        vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, age: 0, life: 1100 + r() * 2500, size: (8 + r() * 13) * u,
        name: pick < 0.55 ? 'warm' : pick < 0.74 ? 'ink' : pick < 0.87 ? 'lilac' : pick < 0.95 ? 'sky' : 'rose'
      });
    }
  }
  function ember() {
    var r = forge.random, u = forge.unit, pick = r();
    forge.sparks.push({
      x: forge.ox + (r() - 0.5) * 260 * u, y: forge.oy + (r() - 0.1) * 90 * u,
      vx: (r() - 0.5) * 26 * u, vy: -(16 + r() * 44) * u, age: 0, life: 3000 + r() * 3400, size: (5 + r() * 8) * u,
      name: pick < 0.6 ? 'warm' : pick < 0.85 ? 'lilac' : 'sky', floats: true, sway: r() * TURN
    });
  }
  function stepForge(dt, now) {
    var u = forge.unit, s = dt / 1000, slow = Math.exp(-1.5 * s), kept = [];
    if (now >= forge.next) { strike(now); forge.next = now + 2600 + forge.random() * 1900; }
    forge.due -= dt;
    while (forge.due <= 0) { ember(); forge.due += 95; }
    for (var i = 0; i < forge.sparks.length; i++) {
      var p = forge.sparks[i];
      p.age += dt;
      if (p.age >= p.life) continue;
      if (p.floats) p.vx += Math.sin(now * 0.0011 + p.sway) * 7 * u * s;
      else { p.vy += 210 * u * s; p.vx *= slow; p.vy *= slow; }
      p.x += p.vx * s; p.y += p.vy * s;
      kept.push(p);
    }
    forge.sparks = kept;
  }
  function drawForge(now) {
    var c = forge.ctx, u = forge.unit, ox = forge.ox, oy = forge.oy, i, k;
    begin(forge);
    // Dust in the air, rising slowly.
    for (i = 0; i < forge.dust.length; i++) {
      var d = forge.dust[i], y = (((d.y - now * d.rise * 0.000006) % 1) + 1) % 1;
      stamp(c, d.x * forge.wide, y * forge.high, d.size * 1.5, 0.16 + 0.26 * (0.5 + 0.5 * Math.sin(now * 0.0009 + d.beat)), 'ink');
    }
    // The glow of the work, hotter for a moment at each strike.
    var since = now - forge.struck, heat = Math.exp(-since / 520);
    stamp(c, ox, oy, (520 + 120 * heat) * u, 0.3 + 0.25 * heat, 'lilac');
    stamp(c, ox, oy, (260 + 110 * heat) * u, 0.16 + 0.5 * heat, 'warm');
    // The ring a strike sends out, lying flat.
    if (since < 2400) {
      var reach = (50 + 340 * (1 - Math.exp(-since / 640))) * u, fade = Math.pow(1 - since / 2400, 2);
      for (k = 0; k < 72; k++) {
        var a = k / 72 * TURN;
        stamp(c, ox + Math.cos(a) * reach, oy + Math.sin(a) * reach * 0.3, (7 + 3 * Math.sin(a)) * u, 0.85 * fade * (0.6 + 0.4 * Math.sin(a)), k % 3 ? 'lilac' : 'warm');
      }
    }
    for (i = 0; i < forge.sparks.length; i++) {
      var p = forge.sparks[i], t = p.age / p.life, left = Math.pow(1 - t, 1.6), born = Math.min(1, p.age / 180);
      if (p.floats) { stamp(c, p.x, p.y, p.size * 2.2, 0.7 * left * born, p.name); continue; }
      stamp(c, p.x, p.y, p.size * 2.4, 0.95 * left, p.name);
      stamp(c, p.x, p.y, p.size, left, 'ink');
      // A short tail back along its path.
      for (k = 1; k < 5; k++) stamp(c, p.x - p.vx * k * 0.02, p.y - p.vy * k * 0.02, p.size * (2 - k * 0.3), 0.5 * left * (1 - k / 5), p.name);
    }
  }

  // ── The map: NICE and the models around it ───────────────────────────
  var graph = document.querySelector('[data-graph]');
  var mapEl = graph && graph.querySelector('.graph-map');
  var map = graph && field(graph.querySelector('.graph-field'));
  var askEl = graph && graph.querySelector('[data-log-ask]');
  var stepsEl = graph && graph.querySelector('[data-log-steps]');
  var ids = [], labels = {}, wide = {};
  if (graph) graph.querySelectorAll('[data-node]').forEach(function (el) { ids.push(el.dataset.node); labels[el.dataset.node] = el; });
  if (map) {
    map.heat = {}; map.on = {}; map.at = {}; map.packets = []; map.beat = -1e9; map.ball = [];
    var roll = seeded(20261222);
    // NICE itself: a ball of lights, even over its surface.
    for (var b = 0; b < 230; b++) {
      var by = 1 - roll() * 2, around = roll() * TURN, ring = Math.sqrt(1 - by * by);
      map.ball.push([Math.cos(around) * ring, by, Math.sin(around) * ring, 0.7 + roll() * 0.8]);
    }
    mapEl.classList.add('live');
  }
  function placeMap() {
    if (!map || !fit(map)) return;
    map.unit = Math.min(map.wide / 700, map.high / 520);
    ids.forEach(function (id) { wide[id] = labels[id].offsetWidth; });
  }
  var RX = 268, RY = 172, TILT = 0.42, COS = Math.cos(TILT), SIN = Math.sin(TILT);
  function drawMap(now, dt) {
    var c = map.ctx, u = map.unit, i, k, a;
    var ease = dt ? 1 - Math.exp(-dt / 170) : 1, pulse = Math.exp(-(now - map.beat) / 380);
    var spin = still ? 0 : now * 0.000026;
    begin(map);
    c.translate(map.wide / 2, map.high / 2);

    // The orbit the models ride, and a smaller one turning the other way.
    for (k = 0; k < 150; k++) {
      a = k / 150 * TURN + spin * 1.6;
      stamp(c, Math.cos(a) * RX * u, Math.sin(a) * RY * u, 5 * u + 1.5, 0.22 + 0.3 * (0.5 + 0.5 * Math.sin(a)), 'ink');
    }
    for (k = 0; k < 84; k++) {
      a = k / 84 * TURN - spin * 2.4;
      stamp(c, Math.cos(a) * RX * 0.56 * u, Math.sin(a) * RY * 0.56 * u, 4.5 * u + 1.5, 0.2 + 0.25 * (0.5 + 0.5 * Math.sin(a)), 'lilac');
    }

    // NICE: a glow, a turning ball of lights, and a rim in its three colors.
    var R = 60 * u * (1 + 0.07 * pulse), turn = still ? 0.6 : now * 0.00034, tc = Math.cos(turn), ts = Math.sin(turn);
    stamp(c, 0, 0, (460 + 80 * pulse) * u, 0.45 + 0.3 * pulse, 'lilac');
    stamp(c, 0, 0, 260 * u, 0.3 + 0.2 * pulse, 'sky');
    for (i = 0; i < map.ball.length; i++) {
      var pt = map.ball[i], xr = pt[0] * tc + pt[2] * ts, zr = pt[2] * tc - pt[0] * ts;
      var yr = pt[1] * COS - zr * SIN, near = (pt[1] * SIN + zr * COS) * 0.5 + 0.5;
      stamp(c, xr * R, yr * R, (5 + 7 * near) * u * pt[3] + 1, (0.2 + 0.7 * near) * (0.8 + 0.5 * pulse), i % 3 === 0 ? 'sky' : i % 3 === 1 ? 'lilac' : 'rose');
    }
    for (k = 0; k < 96; k++) {
      a = k / 96 * TURN;
      var hue = ((a + turn * 0.9) / TURN % 1 + 1) % 1;
      stamp(c, Math.cos(a) * R * 1.1, Math.sin(a) * R * 1.1, 9 * u + 1, 0.85 + 0.15 * pulse, hue < 0.34 ? 'sky' : hue < 0.67 ? 'lilac' : 'rose');
    }

    // Each model: a light on the orbit, its line to NICE, and its name.
    for (i = 0; i < ids.length; i++) {
      var id = ids[i], el = labels[id];
      a = i * TURN / ids.length - Math.PI / 2 + spin;
      var x = Math.cos(a) * RX * u, y = Math.sin(a) * RY * u, dim = 0.62 + 0.38 * (Math.sin(a) * 0.5 + 0.5);
      var heat = map.heat[id] = (map.heat[id] || 0) + ((map.on[id] ? 1 : 0) - (map.heat[id] || 0)) * ease;
      var local = el.classList.contains('local'), tone = local ? 'mint' : i % 2 ? 'sky' : 'lilac';
      map.at[id] = { x: x, y: y };
      for (k = 0; k < 13; k++) {
        var along = 0.24 + k * 0.058;
        stamp(c, x * along, y * along, (4.5 + 4 * heat) * u + 1, (0.2 + 0.75 * heat) * dim, heat > 0.04 ? 'lilac' : 'ink');
      }
      stamp(c, x, y, (64 + 60 * heat) * u, (0.75 + 0.25 * heat) * dim, tone);
      stamp(c, x, y, (17 + 9 * heat) * u, dim, 'ink');
      for (k = 0; k < 4; k++) {
        var round = (still ? 0 : now * 0.0011 * (i % 2 ? 1 : -1)) + k * TURN / 4 + i;
        stamp(c, x + Math.cos(round) * (12 + 5 * heat) * u, y + Math.sin(round) * (12 + 5 * heat) * u * 0.5, 5.5 * u + 1, 0.8 * dim, tone);
      }
      var half = (wide[id] || 0) / 2 + 3;
      var lx = Math.max(half, Math.min(map.wide - half, map.wide / 2 + x)), ly = map.high / 2 + y + 17 * u + 12;
      el.style.transform = 'translate(' + lx.toFixed(1) + 'px,' + ly.toFixed(1) + 'px) translate(-50%,-50%)';
      el.style.opacity = (0.5 + 0.5 * dim).toFixed(2);
    }

    // Work on its way: a head of light with a tail, along a curve.
    var going = [];
    for (i = 0; i < map.packets.length; i++) {
      var pk = map.packets[i], from = pk.from ? map.at[pk.from] : { x: 0, y: 0 }, to = pk.to ? map.at[pk.to] : { x: 0, y: 0 };
      var done = (now - pk.start) / pk.dur;
      if (done > 1.6) continue;
      going.push(pk);
      var mx = (from.x + to.x) / 2 - (to.y - from.y) * 0.16, my = (from.y + to.y) / 2 + (to.x - from.x) * 0.16;
      for (k = 0; k < 18; k++) {
        var q = done - k * 0.028;
        if (q < 0 || q > 1) continue;
        var e = q < 0.5 ? 4 * q * q * q : 1 - Math.pow(-2 * q + 2, 3) / 2, f = 1 - e;
        var px = f * f * from.x + 2 * f * e * mx + e * e * to.x, py = f * f * from.y + 2 * f * e * my + e * e * to.y;
        if (!k) { stamp(c, px, py, 70 * u, 0.8, 'lilac'); stamp(c, px, py, 24 * u, 1, 'ink'); }
        else stamp(c, px, py, (18 - k * 0.7) * u, 0.85 * (1 - k / 18), k < 8 ? 'lilac' : 'sky');
      }
    }
    map.packets = going;
  }

  // ── One clock for both pictures ──────────────────────────────────────
  // They run only while on screen with the tab in front.
  var frame = 0, last = 0;
  function run(now) {
    frame = 0;
    if (document.hidden) { last = 0; return; }
    var dt = last ? Math.min(50, now - last) : 16, any = false;
    last = now;
    if (forge && forge.seen && forge.wide) { stepForge(dt, now); drawForge(now); any = true; }
    if (map && map.seen && map.wide) { drawMap(now, dt); any = true; }
    if (any) frame = requestAnimationFrame(run); else last = 0;
  }
  function wake() { if (!still && !frame) { last = 0; frame = requestAnimationFrame(run); } }
  function place() {
    placeForge(); placeMap();
    if (!still) return wake();
    // Held still: one strike caught half a second on, and the map at rest.
    if (forge && forge.wide) { forge.sparks = []; forge.random = seeded(20261221); strike(0); for (var t = 16; t <= 480; t += 16) stepForge(16, t); drawForge(480); }
    if (map && map.wide) drawMap(4000, 0);
  }
  place();
  window.addEventListener('resize', place);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(place);
  if ('IntersectionObserver' in window) {
    [forge, map].forEach(function (f) {
      if (f) new IntersectionObserver(function (e) { f.seen = e[0].isIntersecting; wake(); }, { rootMargin: '80px' }).observe(f.canvas);
    });
  }
  document.addEventListener('visibilitychange', wake);
  if (!graph || !askEl || still) return;

  // ── The scenes NICE plays ────────────────────────────────────────────
  var NAMES = {
    claude: 'Claude Opus 5.5', qwen: 'qwen3-coder', gpt: 'GPT-6.1 Terra', mistral: 'mistral-small-4',
    deepseek: 'DeepSeek V4.1 Flash', gemini: 'Gemini 4 Carbon', gemma: 'gemma4', kimi: 'Kimi K3.1 Pro'
  };
  // A step either sends work out to a model (to) or brings a model's work
  // back to NICE (from).
  var SCENES = [
    {
      ask: 'Have the local Qwen draft the release notes from “Changes”, then get Claude to tighten them.',
      steps: [
        { from: 'gpt', text: 'Read “Changes”' },
        { to: 'qwen', text: 'Started “Release notes”' },
        { from: 'qwen', text: 'Wrote a draft' },
        { to: 'claude', text: 'Sent the draft to tighten' },
        { from: 'claude', text: 'Wrote its edits' }
      ],
      done: 'Your notes are in “Release notes”. Qwen wrote them on your Mac.'
    },
    {
      ask: 'Ask gemma4 and DeepSeek to fix the login bug, then have Claude pick the better fix.',
      steps: [
        { to: 'gemma', text: 'Asked for a fix' },
        { to: 'deepseek', text: 'Asked for a fix' },
        { from: 'gemma', text: 'Sent a fix' },
        { from: 'deepseek', text: 'Sent a fix' },
        { to: 'claude', text: 'Sent both fixes to compare' },
        { from: 'claude', text: 'Picked the gemma4 fix' }
      ],
      done: 'gemma4’s fix is in “Login bug”. It ran on your Mac.'
    },
    {
      ask: 'Where does the website project stand?',
      steps: [
        { from: 'kimi', text: 'Read “Homepage copy”' },
        { from: 'mistral', text: 'Read “Hero animation”' },
        { from: 'gemini', text: 'Read “Launch checklist”' }
      ],
      done: 'The copy is final. The hero needs one more pass.'
    }
  ];

  var timers = [];
  function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
  function clear() {
    timers.forEach(clearTimeout); timers = [];
    if (map) { map.packets = []; map.on = {}; }
    ids.forEach(function (id) { labels[id].classList.remove('on'); });
  }
  function light(id, on) { if (map) map.on[id] = on; labels[id].classList.toggle('on', on); }
  function send(from, to, ms) { if (map) map.packets.push({ from: from, to: to, start: performance.now(), dur: ms }); }
  function beat() { if (map) map.beat = performance.now(); }

  function addLine(code, text, done) {
    var li = document.createElement('li');
    li.className = 'fade-in' + (done ? ' done' : '');
    var c = document.createElement('code'); c.textContent = code;
    li.appendChild(c); li.appendChild(document.createTextNode(' ' + text));
    stepsEl.appendChild(li);
    while (stepsEl.children.length > 4) stepsEl.removeChild(stepsEl.firstChild);
  }

  function typeAsk(value, done) {
    var n = 0;
    askEl.textContent = '';
    askEl.classList.add('caret');
    (function step() {
      n += 2;
      askEl.textContent = value.slice(0, n);
      if (n < value.length) later(step, 22);
      else { askEl.classList.remove('caret'); done(); }
    })();
  }

  var scene = 0, running = false, armed = false, seen = true;
  function play() {
    var s = SCENES[scene];
    stepsEl.textContent = '';
    typeAsk(s.ask, function () {
      beat();
      var t = 500;
      s.steps.forEach(function (st) {
        var id = st.to || st.from;
        later(function () {
          light(id, true);
          if (st.to) send(null, id, 850);
          else send(id, null, 850);
        }, t);
        later(function () {
          if (st.from) beat();
          addLine(st.to ? 'To ' + NAMES[id] : 'From ' + NAMES[id], st.text);
        }, t + 850);
        later(function () { light(id, false); }, t + 1300);
        t += 1350;
      });
      later(function () { addLine('To you', s.done, true); beat(); }, t + 200);
      later(function () { scene = (scene + 1) % SCENES.length; play(); }, t + 4200);
    });
  }

  // Play only while the map is on screen and the tab is in front. The first
  // scene is already on the page: hold it a moment, then go.
  function start() { if (armed && !running && seen && !document.hidden) { running = true; play(); } }
  function stop() { if (running) { running = false; clear(); } }
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (e) { seen = e[0].isIntersecting; seen ? start() : stop(); }, { threshold: 0.15 }).observe(graph);
  }
  document.addEventListener('visibilitychange', function () { document.hidden ? stop() : start(); });
  setTimeout(function () { armed = true; scene = 1; start(); }, 3000);
})();
