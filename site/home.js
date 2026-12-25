/* laforgeos.com front page: the two pictures in the hero and the scroll
   reveals. The page reads whole without this file: the models' names stand
   around NICE and the log shows the first scene's steps. With it, sections
   fade in as they reach the screen, an arch of models passes light over
   the headline, and the map plays NICE handing work between models, step by step,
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
  // Every light passes through the veil, so a whole picture can come up from dark.
  var veil = 1;
  // Every picture stands in space, seen through one camera. `level` is how far the light being
  // drawn stands toward you; the camera turns the picture about its middle and draws what is
  // near larger, brighter and wider apart. Without a camera a picture is flat.
  var cam = null, level = 0, seenAt = { x: 0, y: 0, s: 1 };
  function look(ox, oy, reach, pitch, yaw, push) {
    return { ox: ox, oy: oy, reach: reach, cp: Math.cos(pitch), sp: Math.sin(pitch), cy: Math.cos(yaw), sy: Math.sin(yaw), push: push || 0 };
  }
  // Where a point is seen, and at what size: kept in seenAt, so a frame makes no garbage.
  function spot(x, y) {
    if (!cam) { seenAt.x = x; seenAt.y = y; seenAt.s = 1; return seenAt; }
    x -= cam.ox; y -= cam.oy;
    var y1 = y * cam.cp - level * cam.sp, z1 = y * cam.sp + level * cam.cp, x1 = x * cam.cy + z1 * cam.sy;
    var s = cam.reach / Math.max(cam.reach * 0.25, cam.reach - (z1 * cam.cy - x * cam.sy) - cam.push);
    seenAt.x = cam.ox + x1 * s; seenAt.y = cam.oy + y1 * s; seenAt.s = s;
    return seenAt;
  }
  function stamp(ctx, x, y, size, alpha, name) {
    alpha *= veil;
    if (cam) { spot(x, y); x = seenAt.x; y = seenAt.y; size *= seenAt.s; alpha *= Math.min(1.5, seenAt.s * seenAt.s); }
    if (!(alpha > 0.004)) return;
    ctx.globalAlpha = alpha > 1 ? 1 : alpha;
    ctx.drawImage(glow[name], x - size / 2, y - size / 2, size, size);
  }
  function smooth(n) { n = clamp(n); return n * n * (3 - 2 * n); }
  // How strong a flash is, ms after it began: up quickly, then a slow fall. Nothing snaps on.
  function swell(ms, rise, fall) { return ms < 0 ? 0 : ms < rise ? smooth(ms / rise) : Math.exp(-(ms - rise) / fall); }
  // Something with weight coming to rest: from 0 to 1, a little past it, and back. It starts gently.
  function settle(ms, pace) { if (ms <= 0) return 0; var q = ms / pace; return 1 - Math.exp(-3.2 * q) * (Math.cos(6 * q) + 0.533 * Math.sin(6 * q)); }
  // Coming in from a distance: fast, then a long, soft stop.
  function arrive(q) { return 1 - Math.pow(1 - clamp(q), 3); }
  // How far something has turned, ms after it began, taking `up` ms to come to speed.
  function wind(ms, up) { return ms <= 0 ? 0 : ms < up ? ms * ms / (2 * up) : ms - up / 2; }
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
    // The closing glow is wide and all soft light, so it needs no more than one.
    var ratio = f.soft ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    f.wide = box.width; f.high = box.height; f.ratio = ratio; f.top = box.top + window.scrollY;
    if (f.light) {
      // The light may spill past the picture's box on every side, as far as the edge of the page.
      var spill = Math.round(box.height * (f.small ? 0.7 : f.mini ? 0.36 : 0.24)), left = Math.max(0, Math.min(spill, Math.floor(box.left))), right = Math.max(0, Math.min(spill, Math.floor(document.documentElement.clientWidth - box.right)));
      f.padX = left; f.padY = spill; f.fullX = left + box.width + right; f.fullY = box.height + 2 * spill;
      f.light.style.left = -left + 'px'; f.light.style.top = -spill + 'px'; f.light.style.width = f.fullX + 'px'; f.light.style.height = f.fullY + 'px';
    } else { f.padX = f.padY = 0; f.fullX = box.width; f.fullY = box.height; }
    var face = f.light || f.canvas;
    face.width = Math.round(f.fullX * ratio); face.height = Math.round(f.fullY * ratio);
    return true;
  }
  // How far a thing is from the middle of the screen: 1 as it comes in at the bottom, 0 in
  // the middle, -1 as it leaves at the top. The page's place is read once a frame.
  var pageAt = window.scrollY, tall = window.innerHeight;
  function passing(f) { return Math.max(-1, Math.min(1, (f.top + f.high / 2 - pageAt - tall / 2) / (tall / 2 + f.high / 2))); }
  // It follows the scroll with a little weight, so a flick of the wheel is a smooth turn.
  function follow(f, dt) {
    var to = still ? 0 : passing(f);
    f.pass = f.pass === undefined ? to : f.pass + (to - f.pass) * (1 - Math.exp(-(dt || 0) / 130));
    return f.pass;
  }
  // A mouse turns the pictures a little too, wherever it is on the page.
  var glance = { x: 0, y: 0, tx: 0, ty: 0 };
  if (!still && window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    window.addEventListener('pointermove', function (e) { glance.tx = e.clientX / window.innerWidth * 2 - 1; glance.ty = e.clientY / window.innerHeight * 2 - 1; }, { passive: true });
    document.documentElement.addEventListener('pointerleave', function () { glance.tx = glance.ty = 0; });
  }
  // Where a picture has words over it: each line of text's box, on the canvas. Drifting lights
  // dim there, so none is taken for a full stop.
  function readWords(f, els) {
    var box = f.canvas.getBoundingClientRect(); f.words = [];
    [].forEach.call(els, function (el) {
      var range = document.createRange(); range.selectNodeContents(el);
      [].forEach.call(range.getClientRects(), function (b) { if (b.width > 2) f.words.push([b.left - box.left, b.top - box.top, b.right - box.left, b.bottom - box.top]); });
    });
  }
  function clearOf(f, x, y) {
    for (var w = 0, near = 99; w < f.words.length; w++) { var b = f.words[w]; near = Math.min(near, Math.max(b[0] - x, x - b[2], b[1] - y, y - b[3])); }
    return 0.06 + 0.94 * smooth((near - 2) / 16);
  }
  function begin(f) {
    var c = f.ctx;
    c.setTransform(f.ratio, 0, 0, f.ratio, f.padX * f.ratio, f.padY * f.ratio);
    c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
    c.clearRect(-f.padX - 1, -f.padY - 1, f.fullX + 2, f.fullY + 2);
    c.globalCompositeOperation = 'lighter';
  }
  // With `open`, a frame takes the canvas's place on the page and the canvas lies over it, larger,
  // so nothing near a picture's edge is cut off. Everything is still measured by the frame.
  function field(canvas, open) {
    var ctx = canvas && canvas.getContext && canvas.getContext('2d'), light;
    if (ctx && glow.ink && open) {
      light = canvas; canvas = document.createElement('div');
      canvas.className = light.className; canvas.setAttribute('aria-hidden', 'true');
      if (light.dataset.kind) canvas.dataset.kind = light.dataset.kind;
      light.parentNode.replaceChild(canvas, light);
      light.className = 'light'; light.removeAttribute('data-kind'); canvas.appendChild(light);
    }
    return ctx && glow.ink ? { light: light, canvas: canvas, ctx: ctx, seen: true, met: !('IntersectionObserver' in window), up: 0, clock: 0 } : null;
  }

  // ── The hero's picture: every kind of model, talking ─────────────────
  // An arch of models stands over and behind the headline. The ones at its
  // feet run on your computer (a green base under each); the ones over the
  // top run in the cloud (a puff above each). A closed-weight model is a
  // sealed ball inside an unbroken ring. An open-weight model shows its
  // weights, a small lattice of lights, inside a ring with a gap. Light
  // passes between all of them, along curves that bow over the headline.
  // The models hold their places; only the light moves. Behind it all,
  // small lights rise slowly, spread evenly over the picture.
  var title = document.querySelector('.hero h1'), copy = document.querySelector('.hero-copy');
  var forge = field(document.querySelector('.hero-field'));
  //            where it runs, and whether its weights are open
  var KINDS = [['local', 'open'], ['local', 'open'], ['cloud', 'open'], ['cloud', 'closed'], ['cloud', 'open'],
               ['cloud', 'closed'], ['cloud', 'open'], ['local', 'open'], ['local', 'open']];
  function curve(l, t) {
    var f = 1 - t;
    return [f * f * l.a.x + 2 * f * t * l.cx + t * t * l.b.x, f * f * l.a.y + 2 * f * t * l.cy + t * t * l.b.y, f * f * l.a.z + 2 * f * t * l.cz + t * t * l.b.z];
  }
  function placeForge() {
    if (!forge || !fit(forge)) return;
    // The words are measured where they stand at the top of the page.
    if (copy) { copy.style.scale = copy.style.translate = 'none'; forge.sunk = ''; }
    readWords(forge, copy ? copy.querySelectorAll('h1, p, a') : []);
    // One light to each cell of a grid, placed anywhere inside its cell:
    // even over the picture, with no rows to see.
    var r = seeded(20261221), cell = Math.max(46, Math.min(68, forge.wide / 22));
    var cols = Math.ceil(forge.wide / cell), rows = Math.ceil(forge.high / cell), i, j;
    forge.dust = [];
    for (var row = 0; row < rows; row++) for (var col = 0; col < cols; col++) {
      var pick = r();
      forge.dust.push({
        x: (col + r()) / cols, y: (row + r()) / rows, size: 3 + r() * r() * 9, beat: r() * TURN,
        deep: r() * 620 - 470, rise: 0.35 + r() * 0.9, sway: 4 + r() * 10, name: pick < 0.7 ? 'ink' : pick < 0.82 ? 'lilac' : pick < 0.93 ? 'sky' : 'warm'
      });
    }
    // The arch, centred on the headline and reaching up to under the bar.
    var box = forge.canvas.getBoundingClientRect(), h = title ? title.getBoundingClientRect() : box;
    var phone = forge.wide < 620, mx = forge.wide / 2, my = (phone ? h.top - 27 : h.top + h.height / 2) - box.top;
    var rx = Math.min(forge.wide * 0.42, 600), ry = Math.max(phone ? 38 : 120, my - (phone ? 89 : 104));
    forge.unit = Math.max(0.62, Math.min(1.15, forge.wide / 1200));
    forge.dim = phone ? 0.6 : 1;
    // On a phone the arch is flat, so equal angles would crowd its feet: equal lengths of curve instead.
    var even = [], long = [0], s1;
    if (phone) {
      for (s1 = 1; s1 <= 180; s1++) long.push(long[s1 - 1] + Math.hypot(rx * Math.sin((s1 - 0.5) * Math.PI / 180), ry * Math.cos((s1 - 0.5) * Math.PI / 180)));
      for (i = 0, s1 = 0; i < KINDS.length; i++) { while (s1 < 180 && long[s1] < long[180] * i / (KINDS.length - 1)) s1++; even.push(180 - s1); }
    }
    forge.nodes = KINDS.map(function (k, n) {
      var a = (phone ? even[n] : 205 - n * 230 / (KINDS.length - 1)) * Math.PI / 180;
      return { x: mx + Math.cos(a) * rx, y: my - Math.sin(a) * ry, local: k[0] === 'local', open: k[1] === 'open', heat: 0, turn: r() * TURN, hit: 0, born: (4 - Math.abs(n - 4)) * 170 + 150 };
    });
    // Every model has a line to the next few along the arch, and some reach
    // right across it. Each line bows out through the arch, over the words.
    forge.links = [];
    for (i = 0; i < KINDS.length; i++) for (j = i + 1; j < KINDS.length; j++) {
      var gap = j - i;
      if (gap > 3 && !(gap === 4 && i % 2 === 0) && gap !== 8 && !(gap === 6 && i === 1)) continue;
      var A = forge.nodes[i], B = forge.nodes[j], hx = (A.x + B.x) / 2, hy = (A.y + B.y) / 2;
      var dx = (hx - mx) / rx, dy = (hy - my) / ry, far = Math.sqrt(dx * dx + dy * dy);
      // One between the two feet goes over the top, never under the words.
      if (far < 0.08 || dy > 0.2) { dx = 0; dy = -1; far = 1; }
      var out = (gap === 1 ? 1.03 : 0.9 + r() * 0.2) / far, px = Math.max(forge.wide * 0.08, Math.min(forge.wide * 0.92, mx + dx * out * rx)), py = my + dy * out * ry;
      var l = { a: A, b: B, cx: Math.max(forge.wide * 0.04, Math.min(forge.wide * 0.96, 2 * px - hx)), cy: 2 * py - hy, i: i, j: j };
      l.len = Math.sqrt((B.x - A.x) * (B.x - A.x) + (B.y - A.y) * (B.y - A.y)) * 1.15;
      forge.links.push(l);
    }
    // The arch stands in space, its feet nearest you and its crown farthest. Each light is set so
    // that, at the top of the page, it is seen just where it was placed; scrolling flies through it.
    forge.ox = mx; forge.oy = my; forge.far = Math.max(620, forge.wide * 0.72);
    forge.nodes.forEach(function (n, k) {
      n.z = (Math.abs(k - 4) - 2) * 62 * forge.unit; var s = 1 - n.z / forge.far;
      n.x = mx + (n.x - mx) * s; n.y = my + (n.y - my) * s;
    });
    forge.links.forEach(function (l) {
      l.cz = (l.a.z + l.b.z) / 2 - 60 * forge.unit; var s = 1 - l.cz / forge.far;
      l.cx = mx + (l.cx - mx) * s; l.cy = my + (l.cy - my) * s;
    });
    forge.packets = []; forge.send = 0; forge.random = seeded(20261223);
  }
  // Light sets out along any line, or, given the model it reached, on from there by another.
  function post(now, back, at, came) {
    var r = forge.random, ways = at ? forge.links.filter(function (w) { return w !== came && (w.a === at || w.b === at); }) : forge.links;
    var l = ways[Math.floor(r() * ways.length)];
    forge.packets.push({ l: l, back: at ? l.b === at : r() < 0.5, start: now - (back || 0), dur: 1100 + l.len * 2.2 });
  }
  // Under a mouse the picture has depth: the arch leans toward the pointer, the
  // small lights behind it lean away, and a model near the pointer warms.
  var lean = { x: 0, y: 0, tx: 0, ty: 0, px: -1e4, py: -1e4 };
  if (forge && !still && window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    var stand = forge.canvas.parentNode;
    stand.addEventListener('pointermove', function (e) {
      var box = forge.canvas.getBoundingClientRect();
      lean.px = e.clientX - box.left; lean.py = e.clientY - box.top;
      lean.tx = clamp(lean.px / box.width) * 2 - 1; lean.ty = clamp(lean.py / box.height) * 2 - 1;
    });
    stand.addEventListener('pointerleave', function () { lean.tx = lean.ty = 0; lean.px = lean.py = -1e4; });
  }
  function drawForge(now, dt) {
    var c = forge.ctx, u = forge.unit, dim = forge.dim, i, k, p, n;
    // The arch is built once, as the page opens: models light from the feet up
    // to the crown, each line runs out once both its ends are lit, then light
    // starts to pass. Placing it again (a resize, the fonts) does not replay it.
    if (forge.since === undefined) forge.since = now;
    var age = still ? 1e9 : now - forge.since;
    begin(forge);
    var sway = dt ? 1 - Math.exp(-dt / 320) : 0;
    lean.x += (lean.tx - lean.x) * sway; lean.y += (lean.ty - lean.y) * sway;
    // As the page scrolls the camera moves in through the arch and looks down.
    var fly = still ? 0 : clamp(pageAt / (forge.high * 0.9));
    forge.fly = forge.fly === undefined ? fly : forge.fly + (fly - forge.fly) * sway * 2;
    fly = forge.fly;
    if (copy && !still) {
      var sunk = fly.toFixed(3);
      if (sunk !== forge.sunk) { forge.sunk = sunk; copy.style.scale = fly > 0.001 ? (1 - 0.1 * fly).toFixed(4) : 'none'; copy.style.translate = fly > 0.001 ? '0 ' + (54 * fly).toFixed(1) + 'px' : 'none'; copy.style.opacity = (1 - 0.4 * smooth(fly * 1.5 - 0.6)).toFixed(3); }
    }
    cam = look(forge.ox, forge.oy, forge.far, fly * 0.42 - lean.y * 0.05, lean.x * 0.07, fly * forge.far * 0.42);
    for (i = 0; i < forge.dust.length; i++) {
      var d = forge.dust[i], y = (((d.y - now * d.rise * 0.0000075) % 1) + 1) % 1;
      var x = d.x * forge.wide + Math.sin(now * 0.00022 * d.rise + d.beat) * d.sway;
      // Each one fades in at the bottom and out at the top, so none pops.
      var edge = Math.min(1, y * 7, (1 - y) * 7);
      var ds = 1 - d.deep / forge.far; level = d.deep;
      var dx0 = forge.ox + (x - forge.ox) * ds, dy0 = forge.oy + (y * forge.high - forge.oy) * ds; spot(dx0, dy0);
      stamp(c, dx0, dy0, d.size, clearOf(forge, seenAt.x, seenAt.y - 54 * fly) * (0.22 + 0.3 * (0.5 + 0.5 * Math.sin(now * 0.0008 + d.beat))) * edge * smooth(age / 1600), d.name);
    }

    // The lines, in dots.
    for (i = 0; i < forge.links.length; i++) {
      var l = forge.links[i], dots = Math.max(8, Math.round(l.len / 15)), run = (age - Math.max(l.a.born, l.b.born) - 250) / 1100;
      if (run <= 0) continue;
      var trim = Math.min(0.3, 24 * u / l.len);
      for (k = 1; k < dots; k++) { if (k / dots < trim || k / dots > 1 - trim) continue; var laid = clamp((run * 1.25 - k / dots) * 5); if (!laid) break; p = curve(l, k / dots); level = p[2]; stamp(c, p[0], p[1], 3.2 * u + 1, (0.13 + 0.09 * Math.sin(k * 0.55 - now * 0.0016 + i * 1.3)) * dim * laid, 'ink'); }
    }

    // Light on its way from one model to another.
    if (!still && age > 1500) while (forge.send <= now) { post(now); forge.send = Math.max(forge.send, now - 400) + 620; }
    var going = [], relay = [];
    for (i = 0; i < forge.packets.length; i++) {
      var pk = forge.packets[i], done = (now - pk.start) / pk.dur, from = pk.back ? pk.l.b : pk.l.a, to = pk.back ? pk.l.a : pk.l.b;
      if (done >= 1 && !pk.landed) { pk.landed = true; to.hit = 1; to.rang = now; if (!still && forge.random() < 0.55) relay.push([to, pk.l]); }
      if (done > 1.35) continue;
      going.push(pk);
      var tone = from.local ? 'mint' : from.open ? 'sky' : 'lilac';
      for (k = 0; k < 16; k++) {
        var q = done - k * 0.022;
        if (q < 0 || q > 1) continue;
        var e = q < 0.5 ? 2 * q * q : 1 - Math.pow(-2 * q + 2, 2) / 2;
        var shy = Math.min(0.3, 22 * u / pk.l.len); e = shy + e * (1 - 2 * shy);
        p = curve(pk.l, pk.back ? 1 - e : e); level = p[2];
        if (!k) { stamp(c, p[0], p[1], 46 * u, 0.7 * dim, tone); stamp(c, p[0], p[1], 15 * u, dim, 'ink'); }
        else stamp(c, p[0], p[1], (12 - k * 0.5) * u, 0.75 * (1 - k / 16) * dim, tone);
      }
    }
    forge.packets = going;
    // Often the model it reached passes it on, after a moment's thought.
    relay.forEach(function (w) { post(now, -220, w[0], w[1]); });

    // The models.
    for (i = 0; i < forge.nodes.length; i++) {
      n = forge.nodes[i];
      level = n.z + 46 * u * n.heat; spot(n.x, n.y);
      var by = Math.sqrt(Math.pow(seenAt.x - lean.px, 2) + Math.pow(seenAt.y - lean.py, 2));
      if (by < 90) n.hit = Math.max(n.hit, 0.75 * smooth((90 - by) / 60));
      if (dt) { n.hit *= Math.exp(-dt / 420); n.heat += (n.hit - n.heat) * (1 - Math.exp(-dt / 80)); }
      // Coming to life: the glow and the body fade up as a ring opens out.
      var lit = age - n.born;
      if (lit <= 0) continue;
      if (lit < 900 && !n.rang) n.rang = now - lit;
      veil = smooth(lit / 700);
      var hot = n.heat, hue = n.open ? 'sky' : 'lilac', a;
      stamp(c, n.x, n.y, (74 + 50 * hot + 7 * Math.sin(now * 0.0011 + i * 1.9)) * u, (0.42 + 0.4 * hot) * dim, hue);
      // Something arrived: a ring opens out from the model and fades.
      var rung = n.rang ? (now - n.rang) / 950 : 2;
      if (rung < 1) { var out = 1 - Math.pow(1 - rung, 3); for (k = 0; k < 36; k++) { a = k * TURN / 36; stamp(c, n.x + Math.cos(a) * (22 + 34 * out) * u, n.y + Math.sin(a) * (22 + 34 * out) * u, 4 * u + 0.6, 0.7 * (1 - rung) * dim, hue); } }
      if (n.open) {
        // Weights you can see, and a ring with a way in.
        stamp(c, n.x, n.y, 7 * u, dim, 'ink');
        for (k = 0; k < 6; k++) { a = k * TURN / 6 + 0.52; stamp(c, n.x + Math.cos(a) * 8.5 * u, n.y + Math.sin(a) * 8.5 * u, 6 * u, 0.9 * dim, k % 2 ? 'ink' : 'sky'); }
        var way = n.turn + (still ? 0 : now * 0.00022);
        for (k = 0; k < 30; k++) { if (k < 7) continue; a = way + k * TURN / 30; stamp(c, n.x + Math.cos(a) * 19 * u, n.y + Math.sin(a) * 19 * u, 4.6 * u, 0.8 * dim, 'sky'); }
      } else {
        // Sealed: one ball, and a ring with no way in.
        stamp(c, n.x, n.y, 26 * u, dim, 'lilac'); stamp(c, n.x, n.y, 15 * u, dim, 'ink');
        for (k = 0; k < 44; k++) { a = k * TURN / 44; stamp(c, n.x + Math.cos(a) * 19 * u, n.y + Math.sin(a) * 19 * u, 5 * u, 0.9 * dim, 'lilac'); }
      }
      if (n.local) {
        // On your desk.
        for (k = -4; k <= 4; k++) stamp(c, n.x + k * 6 * u, n.y + 30 * u, 5 * u, 0.9 * dim, 'mint');
        stamp(c, n.x, n.y + 30 * u, 60 * u, 0.22 * dim, 'mint');
      } else {
        // In the cloud.
        for (k = 0; k < 9; k++) { a = Math.PI + k * Math.PI / 8; stamp(c, n.x + Math.cos(a) * 15 * u, n.y - 31 * u + Math.sin(a) * 8 * u, 4 * u, 0.55 * dim, 'ink'); }
        for (k = -3; k <= 3; k++) stamp(c, n.x + k * 5 * u, n.y - 31 * u, 3.6 * u, 0.4 * dim, 'ink');
      }
    }
    veil = 1; cam = null; level = 0;
  }

  // ── The map: NICE and the models around it ───────────────────────────
  var graph = document.querySelector('[data-graph]');
  var mapEl = graph && graph.querySelector('.graph-map');
  var map = graph && field(graph.querySelector('.graph-field'), true);
  var askEl = graph && graph.querySelector('[data-log-ask]');
  var stepsEl = graph && graph.querySelector('[data-log-steps]');
  var nameEl = graph && graph.querySelector('.core-name');
  var ids = [], labels = {}, wide = {};
  if (graph) graph.querySelectorAll('[data-node]').forEach(function (el) { ids.push(el.dataset.node); labels[el.dataset.node] = el; });
  if (map) {
    map.heat = {}; map.on = {}; map.at = {}; map.packets = []; map.beat = -1e9; map.ball = [];
    var roll = seeded(20261222);
    map.side = {}; map.shown = {};
    // NICE itself: a ball of lights, even over its surface.
    for (var b = 0; b < 230; b++) {
      var by = 1 - roll() * 2, around = roll() * TURN, ring = Math.sqrt(1 - by * by);
      map.ball.push([Math.cos(around) * ring, by, Math.sin(around) * ring, 0.7 + roll() * 0.8]);
    }
    mapEl.classList.add('live');
    // The flight (flight.js) draws the same conversation, so it reads this.
    graph.light = map;
  }
  function placeMap() {
    if (!map || !fit(map)) return;
    map.unit = Math.min(map.wide / 700, map.high / 520);
    ids.forEach(function (id) { wide[id] = labels[id].offsetWidth; });
  }
  var RX = 268, RY = 172, TILT = 0.42, COS = Math.cos(TILT), SIN = Math.sin(TILT);
  function drawMap(now, dt) {
    var c = map.ctx, u = map.unit, i, k, a;
    var ease = dt ? 1 - Math.exp(-dt / 170) : 1, pulse = swell(now - map.beat, 150, 420);
    var spin = still ? 0 : now * 0.000026;
    begin(map);
    enter(map, dt);
    if (nameEl) nameEl.style.opacity = veil.toFixed(2);
    c.translate(map.wide / 2, map.high / 2);
    var pass = follow(map, dt), DZ = 118;
    cam = look(0, 0, 900 * u, pass * (pass < 0 ? 0.36 : 0.5) + glance.y * 0.07, glance.x * 0.16 - pass * 0.12 + (still ? 0 : Math.sin(now * 0.0003) * 0.05), -Math.abs(pass) * 170 * u - (still ? 0 : (1 - arrive(map.up)) * 460 * u));

    // The orbit the models ride, and a smaller one turning the other way.
    for (k = 0; k < 150; k++) {
      a = k / 150 * TURN + spin * 1.6;
      level = Math.sin(a) * DZ * u;
      // The orbit is brighter beside a model that is at work.
      var beside = 0;
      for (i = 0; i < ids.length; i++) if (map.heat[ids[i]] > 0.04) beside = Math.max(beside, map.heat[ids[i]] * Math.pow(Math.max(0, Math.cos(a - (i * TURN / ids.length - Math.PI / 2 + spin))), 60));
      stamp(c, Math.cos(a) * RX * u, Math.sin(a) * RY * u, (5 + 4 * beside) * u + 1.5, 0.22 + 0.3 * (0.5 + 0.5 * Math.sin(a)) + 0.6 * beside, beside > 0.3 ? 'lilac' : 'ink');
    }
    for (k = 0; k < 84; k++) {
      a = k / 84 * TURN - spin * 2.4;
      level = (Math.cos(a) * 62 - Math.sin(a) * 78) * u;
      stamp(c, Math.cos(a) * RX * 0.56 * u, Math.sin(a) * RY * 0.5 * u, 4.5 * u + 1.5, 0.2 + 0.25 * (0.5 + 0.5 * Math.sin(a)), 'lilac');
    }

    // A faint outer orbit, with a few lights going slowly round it.
    for (k = 0; k < 110; k++) {
      a = k / 110 * TURN;
      var lit = Math.pow(Math.max(0, Math.cos(a * 1.5 - (still ? 1 : now * 0.00042))), 10);
      level = (Math.sin(a) * DZ * 1.1 - Math.cos(a) * 46) * u;
      stamp(c, Math.cos(a) * RX * 1.2 * u, Math.sin(a) * RY * 1.2 * u, (3 + 4 * lit) * u + 1, 0.08 + 0.5 * lit, lit > 0.3 ? 'sky' : 'ink');
    }
    // Each time NICE acts, a ring goes out from it toward the models.
    var wave = (now - map.beat) / 1300;
    if (wave > 0 && wave < 1) {
      var reach = 1 - Math.pow(1 - wave, 3);
      for (k = 0; k < 90; k++) { a = k / 90 * TURN; level = Math.sin(a) * DZ * reach * u; stamp(c, Math.cos(a) * (70 + (RX - 70) * reach) * u, Math.sin(a) * (70 + (RY - 70) * reach) * u, 5 * u + 1, 0.55 * (1 - wave), 'lilac'); }
    }

    // The project's files ride the inner orbit, and light when NICE acts.
    for (k = 0; k < 3; k++) {
      a = k * TURN / 3 + 0.9 - spin * 2.4;
      var fx = Math.cos(a) * RX * 0.56 * u, fy = Math.sin(a) * RY * 0.5 * u;
      level = (Math.cos(a) * 62 - Math.sin(a) * 78) * u;
      stamp(c, fx, fy, (30 + 34 * pulse) * u, 0.3 + 0.45 * pulse, 'warm');
      for (i = 0; i < 6; i++) stamp(c, fx + (i % 2 ? 3.6 : -3.6) * u, fy + (Math.floor(i / 2) - 1) * 6 * u, 5 * u + 1, 0.9, i ? 'warm' : 'ink');
    }

    // NICE: a glow, a turning ball of lights, and a rim in its three colors.
    var R = 60 * u * (1 + 0.07 * pulse), turn = still ? 0.6 : now * 0.00034, tc = Math.cos(turn), ts = Math.sin(turn);
    level = 0;
    stamp(c, 0, 0, (460 + 80 * pulse) * u, 0.45 + 0.3 * pulse, 'lilac');
    stamp(c, 0, 0, 260 * u, 0.3 + 0.2 * pulse, 'sky');
    for (i = 0; i < map.ball.length; i++) {
      var pt = map.ball[i], xr = pt[0] * tc + pt[2] * ts, zr = pt[2] * tc - pt[0] * ts;
      var yr = pt[1] * COS - zr * SIN, near = (pt[1] * SIN + zr * COS) * 0.5 + 0.5;
      level = (pt[1] * SIN + zr * COS) * R;
      stamp(c, xr * R, yr * R, (5 + 7 * near) * u * pt[3] + 1, (0.2 + 0.7 * near) * (0.8 + 0.5 * pulse) * (0.62 + 0.75 * clamp(0.5 - 0.42 * xr - 0.48 * yr)), i % 3 === 0 ? 'sky' : i % 3 === 1 ? 'lilac' : 'rose');
    }
    // A ball's edge is a circle from anywhere, so its rim always faces you.
    level = 0; var lens = cam; cam = null;
    // Where work leaves NICE or lands on it, its rim lights.
    var touch = [];
    map.packets.forEach(function (pk) {
      var end = map.at[pk.to || pk.from], since = now - pk.start - (pk.to ? 0 : pk.dur * 0.86), amount = still || !end ? 0 : swell(since, 90, 460);
      if (amount > 0.02) touch.push([Math.atan2(end.y, end.x), amount]);
    });
    for (k = 0; k < 96; k++) {
      a = k / 96 * TURN;
      var hue = ((a + turn * 0.9) / TURN % 1 + 1) % 1;
      var struck = 0; for (i = 0; i < touch.length; i++) struck = Math.max(struck, touch[i][1] * Math.exp((Math.cos(a - touch[i][0]) - 1) * 9));
      if (struck > 0.04) stamp(c, Math.cos(a) * R * 1.1, Math.sin(a) * R * 1.1, 24 * u, 0.6 * struck, 'lilac');
      stamp(c, Math.cos(a) * R * 1.1, Math.sin(a) * R * 1.1, (9 + 4 * struck) * u + 1, 0.85 + 0.15 * pulse, hue < 0.34 ? 'sky' : hue < 0.67 ? 'lilac' : 'rose');
    }

    cam = lens;
    // Each model: a light on the orbit, its line to NICE, and its name.
    for (i = 0; i < ids.length; i++) {
      var id = ids[i], el = labels[id];
      a = i * TURN / ids.length - Math.PI / 2 + spin;
      var x = Math.cos(a) * RX * u, y = Math.sin(a) * RY * u, dim = 0.62 + 0.38 * (Math.sin(a) * 0.5 + 0.5);
      var heat = map.heat[id] = (map.heat[id] || 0) + ((map.on[id] ? 1 : 0) - (map.heat[id] || 0)) * ease;
      var local = el.classList.contains('local'), tone = local ? 'mint' : i % 2 ? 'sky' : 'lilac';
      // A model at work comes toward you.
      var z = (Math.sin(a) * DZ + 58 * heat) * u;
      map.at[id] = { x: x, y: y, z: z };
      for (k = 0; k < 13; k++) {
        var along = 0.24 + k * 0.058; level = z * along;
        stamp(c, x * along, y * along, (4.5 + 4 * heat) * u + 1, (0.2 + 0.75 * heat) * dim, heat > 0.04 ? 'lilac' : 'ink');
      }
      level = z;
      stamp(c, x, y, (64 + 60 * heat) * u, (0.75 + 0.25 * heat) * dim, tone);
      stamp(c, x, y, (17 + 9 * heat) * u, dim, 'ink');
      // A model at work wears a ring.
      if (heat > 0.04) for (k = 0; k < 22; k++) { var hr = k * TURN / 22 - (still ? 0 : now * 0.0009); stamp(c, x + Math.cos(hr) * (21 + 7 * heat) * u, y + Math.sin(hr) * (21 + 7 * heat) * u, 4 * u + 1, 0.85 * heat * dim, k % 3 ? tone : 'ink'); }
      for (k = 0; k < 4; k++) {
        var round = (still ? 0 : now * 0.0011 * (i % 2 ? 1 : -1)) + k * TURN / 4 + i;
        stamp(c, x + Math.cos(round) * (12 + 5 * heat) * u, y + Math.sin(round) * (12 + 5 * heat) * u * 0.5, 5.5 * u + 1, 0.8 * dim, tone);
      }
      var half = (wide[id] || 0) / 2 + 3;
      var at = spot(x, y), big = Math.max(0.88, Math.min(map.wide < 560 ? 1 : 1.14, at.s));
      // Over the top a name stands above its light, elsewhere below; it fades to change places.
      var over = Math.sin(a) < (map.side[id] < 0 ? -0.42 : -0.55) ? -1 : 1;
      if (map.side[id] === undefined || still) { map.side[id] = over; map.shown[id] = 1; }
      if (map.side[id] !== over) { map.shown[id] -= (dt || 0) / 260; if (map.shown[id] <= 0) { map.side[id] = over; map.shown[id] = 0; } } else map.shown[id] = Math.min(1, map.shown[id] + (dt || 0) / 260);
      var lx = Math.max(half, Math.min(map.wide - half, map.wide / 2 + at.x)), ly = map.high / 2 + at.y + (map.side[id] > 0 ? 17 * u + 12 : -(15 * u + 12 + 9 * clamp((-Math.sin(a) - 0.72) / 0.26))) * at.s;
      el.style.transform = 'translate(' + lx.toFixed(1) + 'px,' + ly.toFixed(1) + 'px) translate(-50%,-50%) scale(' + big.toFixed(3) + ')';
      el.style.opacity = ((0.5 + 0.5 * dim) * veil * smooth(map.shown[id])).toFixed(2);
    }

    // Work on its way: a head of light with a tail, along a curve.
    var going = [];
    for (i = 0; i < map.packets.length; i++) {
      var pk = map.packets[i], from = pk.from ? map.at[pk.from] : { x: 0, y: 0, z: 0 }, to = pk.to ? map.at[pk.to] : { x: 0, y: 0, z: 0 };
      // It starts and ends at the rim, not the middle.
      var other = pk.to ? to : from, gap = Math.sqrt(other.x * other.x + other.y * other.y) || 1, rim = { x: other.x / gap * R * 1.12, y: other.y / gap * R * 1.12, z: 0 };
      if (pk.to) from = rim; else to = rim;
      var done = (now - pk.start) / pk.dur;
      if (done > 1.6) continue;
      going.push(pk);
      var mx = (from.x + to.x) / 2 - (to.y - from.y) * 0.16, my = (from.y + to.y) / 2 + (to.x - from.x) * 0.16;
      for (k = 0; k < 18; k++) {
        var q = done - k * 0.028;
        if (q < 0 || q > 1) continue;
        var e = q < 0.5 ? 4 * q * q * q : 1 - Math.pow(-2 * q + 2, 3) / 2, f = 1 - e;
        var px = f * f * from.x + 2 * f * e * mx + e * e * to.x, py = f * f * from.y + 2 * f * e * my + e * e * to.y;
        level = f * f * from.z + 2 * f * e * ((from.z + to.z) / 2 + 60 * u) + e * e * to.z;
        if (!k) { stamp(c, px, py, 70 * u, 0.8, 'lilac'); stamp(c, px, py, 24 * u, 1, 'ink'); }
        else stamp(c, px, py, (18 - k * 0.7) * u, 0.85 * (1 - k / 18), k < 8 ? 'lilac' : 'sky');
      }
    }
    map.packets = going;
    veil = 1; cam = null; level = 0;
  }
  // A picture comes up from dark the first time it is properly on screen.
  function enter(f, dt) {
    if (still) { veil = 1; return; }
    if (f.met && f.up < 1) f.up = Math.min(1, f.up + (dt || 0) / 1500);
    veil = smooth(f.up * 1.5);
  }

  // ── The rows' pictures ───────────────────────────────────────────────
  // One small picture to a row, drawn the same way: points of light that
  // hold their places while light moves between them. Each is drawn from
  // its middle, in units that shrink with the picture.
  function mark(c, x, y, u, hue, heat) {
    stamp(c, x * u, y * u, (64 + 50 * heat) * u, 0.5 + 0.4 * heat, hue);
    stamp(c, x * u, y * u, 14 * u, 1, 'ink');
    for (var k = 0; k < 30; k++) { var a = k * TURN / 30; stamp(c, (x + Math.cos(a) * 17) * u, (y + Math.sin(a) * 17) * u, 4.4 * u + 0.6, 0.8, hue); }
  }
  function comet(c, ax, ay, mx, my, bx, by, done, u, hue, az, mz, bz) {
    var was = level;
    for (var k = 0; k < 14; k++) {
      var q = done - k * 0.024;
      if (q < 0 || q > 1) continue;
      var e = q < 0.5 ? 2 * q * q : 1 - Math.pow(-2 * q + 2, 2) / 2, f = 1 - e;
      if (az !== undefined) level = (f * f * az + 2 * f * e * mz + e * e * bz) * u;
      var x = (f * f * ax + 2 * f * e * mx + e * e * bx) * u, y = (f * f * ay + 2 * f * e * my + e * e * by) * u;
      if (!k) { stamp(c, x, y, 40 * u, 0.8, hue); stamp(c, x, y, 13 * u, 1, 'ink'); }
      else stamp(c, x, y, (11 - k * 0.5) * u, 0.7 * (1 - k / 14), hue);
    }
    level = was;
  }
  var tiny = false;
  function words(c, text, x, y, u) {
    if (tiny) return;
    c.globalAlpha = 0.62 * veil; c.fillStyle = '#fff'; c.textAlign = 'center';
    spot(x * u, y * u);
    c.font = '500 ' + Math.max(9, 11.5 * u * seenAt.s).toFixed(1) + 'px "Geist Mono", ui-monospace, monospace';
    c.fillText(text, seenAt.x, seenAt.y);
  }
  // A line of lights between two points.
  function dots(c, ax, ay, bx, by, n, u, size, alpha, hue) {
    for (var k = 0; k <= n; k++) stamp(c, (ax + (bx - ax) * k / n) * u, (ay + (by - ay) * k / n) * u, size * u + 0.7, alpha, hue);
  }
  // A pool of light behind a picture. It ends inside the canvas, so no edge shows.
  function pool(c, u, alpha, hue) {
    c.globalAlpha = alpha * veil; c.drawImage(glow[hue], -238 * u, -159 * u, 476 * u, 318 * u);
  }
  // A band of light behind a line.
  function band(c, hue, x, y, w, h, alpha) {
    var at = spot(x, y); c.globalAlpha = clamp(alpha * veil); c.drawImage(glow[hue], at.x - w * at.s / 2, at.y - h * at.s / 2, w * at.s, h * at.s);
  }
  // A comet's head lands at 1; its tail is still coming in until this.
  var DRAINED = 1.32;
  // Faint motes behind a picture, twinkling in place.
  function motes(c, now, u, seed) {
    for (var k = 0; k < 34; k++) {
      var x = Math.sin(k * 12.9898 + seed) * 43758.5453, y = Math.sin(k * 78.233 + seed) * 12345.678;
      x = (x - Math.floor(x) - 0.5) * 470; y = (y - Math.floor(y) - 0.5) * 310;
      level = (k * 47 % 340 - 250) * u;
      stamp(c, x * u, y * u, (3 + (k % 4)) * u + 0.6, 0.1 + 0.12 * Math.sin(now * 0.0011 + k * 1.7), k % 5 ? 'ink' : 'sky');
    }
    level = 0;
  }
  // Evenly spaced lights along a run of points, for the small drawings.
  function trace(points, gap) {
    var out = [], i, k;
    for (i = 1; i < points.length; i++) {
      var a = points[i - 1], b = points[i], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / gap));
      for (k = 0; k < n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
    }
    var end = points[points.length - 1], start = points[0];
    if (end[0] !== start[0] || end[1] !== start[1]) out.push(end);
    return out;
  }
  function ring(x, y, r, n) { var out = [], k; for (k = 0; k < n; k++) out.push([x + Math.cos(k * TURN / n) * r, y + Math.sin(k * TURN / n) * r]); return out; }
  // A small drawing's lights, each with a white heart. When you first reach it the drawing is
  // traced in light, `drawn` from 0 to 1. A spark, when there is one, runs once round it.
  var drawn = 1, nudge;
  function lap(t, from, ms) { var q = (t - from) / ms; return still || q <= 0 || q >= 1 ? undefined : q; }
  function lit(c, pts, u, alpha, hue, spark) {
    var n = pts.length, front = drawn * (n + 6), show = 1;
    if (spark !== undefined) { show = clamp(Math.min(spark, 1 - spark) * 7); spark = 0.5 * spark + 0.5 * smooth(spark); }
    for (var k = 0; k < n; k++) {
      var x = pts[k][0] * u, y = pts[k][1] * u, near = 0, on = drawn < 1 ? clamp((front - k) / 5) : 1;
      if (!on) break;
      if (spark !== undefined) { var back = (spark * n - k + n) % n; near = Math.exp(-back / 5.5) * show; }
      if (on < 1) near = Math.max(near, 0.9 * (1 - on));
      // The far side of the drawing, seen as it turns.
      if (cam) { var front2 = level; level -= 6 * u; stamp(c, x, y, 3.4 * u, alpha * on * 0.26, hue); level = front2; }
      stamp(c, x, y, (4.6 + 5 * near) * u, alpha * on * (0.85 + 0.15 * near), hue); stamp(c, x, y, (2.1 + 1.6 * near) * u, alpha * on * (0.45 + 0.55 * near), 'ink');
    }
  }
  function aura(c, x, y, size, u, alpha, hue) { stamp(c, x * u, y * u, size * u, alpha, hue); }
  // The same points, turned about one of them.
  function turned(pts, x, y, by) { var s = Math.sin(by), o = Math.cos(by); return pts.map(function (p) { var a = p[0] - x, b = p[1] - y; return [x + a * o - b * s, y + a * s + b * o]; }); }
  var DRAW = {
    // Why open source: a sealed ball, its light shut inside, opens. Its shell
    // loosens into orbits and there is code within. Five people around it
    // each read a line, which takes on its colors, and send a fix back in
    // green. Once open it stays open.
    opened: {
      lean: [0.5, 0.42], back: 110,
      build: function (r) {
        var shell = [], lines = [], hues = ['lilac', 'ink', 'sky', 'warm', 'ink'], i, k;
        // The shell's points, spread evenly over a ball, each with a place on one of three orbits.
        for (i = 0; i < 210; i++) {
          var h = 1 - 2 * (i + 0.5) / 210;
          var from = i * 2.39996, by = (i / 210 * TURN - from) % TURN;
          // It opens from the top down, each point going round to its orbit the short way.
          shell.push({ y: h, w: Math.sqrt(1 - h * h), a: from, orbit: i % 3, by: by > Math.PI ? by - TURN : by < -Math.PI ? by + TURN : by, late: 0.75 * i / 210 + 0.25 * r() });
        }
        [[0, 15], [2, 19], [4, 17], [4, 12], [2, 18], [2, 9], [0, 13]].forEach(function (l, n) {
          var cells = [], hue = 0, left = 0;
          for (k = l[0]; k < l[0] + l[1]; k++) {
            if (!left) { left = 2 + Math.floor(r() * 5); if (k > l[0]) { hue = 1 + Math.floor(r() * 4); continue; } }
            left--; cells.push([k, hues[hue]]);
          }
          lines.push(cells);
        });
        return { shell: shell, lines: lines, people: [[-196, -58, 'mint', 1], [188, -84, 'sky', 4], [-172, 88, 'warm', 5], [204, 52, 'rose', 2], [-30, -134, 'lilac', 0]] };
      },
      paint: function (c, d, now, u) {
        var i, k, open = smooth((now - 1100) / 2300), t = now - 3000, TURNS = 950, spin = now * 0.00022, X0 = -100, DX = 9.6, STEP = 19.5;
        pool(c, u, 0.2 + 0.24 * open, 'lilac');
        motes(c, now, u, 11);
        // The light shut inside, let out as the ball opens.
        var strain = still ? 0 : swell(now - 1000, 700, 900);
        stamp(c, 0, 0, (190 + 190 * strain) * u, 0.42 * (1 - open) + 0.5 * strain, 'lilac');
        stamp(c, 0, 0, 74 * u, 0.7 * (1 - open), 'ink');
        // A wave goes out as the shell gives.
        var wave = still ? 1 : clamp((now - 1250) / 1700), far = 1 - Math.pow(1 - wave, 2.4);
        if (wave > 0 && wave < 1) for (k = 0; k < 110; k++) { var wa = k * TURN / 110; stamp(c, Math.cos(wa) * (70 + 165 * far) * u, Math.sin(wa) * (70 + 88 * far) * u, 4.6 * u + 0.6, 0.75 * smooth(wave * 6) * Math.pow(1 - wave, 1.4), 'lilac'); }
        for (i = 0; i < d.shell.length; i++) {
          var s = d.shell[i], go = smooth((now - 1100 - s.late * 700) / 1900);
          var a = s.a + spin * 2 + (s.by + spin * (s.orbit * 0.35 - 1)) * go, side = Math.sin(a), rx = 150 + s.orbit * 31, ry = 86 + s.orbit * 19;
          var x = Math.cos(a) * (s.w * 74 + (rx - s.w * 74) * go), y = -s.y * 74 * (1 - go) + side * ry * go, z = side * (s.w + (1 - s.w) * go);
          level = z * (70 + 4 * go) * u;
          if (strain > 0.05) stamp(c, x * u, y * u, 15 * u, 0.4 * strain * (0.5 + 0.5 * z), 'lilac');
          var glint = go < 1 || still ? 0 : Math.pow(Math.max(0, Math.cos((a - now * 0.00055 * (s.orbit === 1 ? -1 : 1)) * 0.5 + s.orbit)), 60) * clamp((now - 4200) / 900);
          if (glint > 0.05) stamp(c, x * u, y * u, 16 * u, 0.55 * glint, 'lilac');
          stamp(c, x * u, y * u, (5.4 + 2.4 * z - 0.6 * go + 2.4 * glint) * u + 0.6, 0.5 + 0.34 * z + 0.12 * go + 0.4 * glint, i % 4 ? 'ink' : 'lilac');
        }
        level = 0;
        if (open <= 0) return;
        // Each person's turn: out to a line, the line read, a fix sent back.
        var lit = [], rise = [], n = d.people.length;
        for (i = 0; i < d.lines.length; i++) lit[i] = rise[i] = 0;
        for (i = 0; i < n; i++) {
          var p = d.people[i], own = t - i * TURNS, turn = TURNS * n, at = own < 0 ? -1 : own % turn, seen = own >= 0, line = d.lines[p[3]];
          var ly = (p[3] - 3) * STEP, edge = X0 + (p[0] < 0 ? line[0][0] : line[line.length - 1][0]) * DX, mx = (p[0] + edge) / 2, my = (p[1] + ly) / 2 - 26;
          var pz = p[1] * 0.75; level = pz * u;
          var arrive = clamp((now - 2500 - i * 160) / 700), warm = swell(at, 120, 700);
          if (still) { seen = true; at = 700 + i * 260; warm = 0.2; }
          stamp(c, p[0] * u, p[1] * u, (40 + 34 * warm) * u, (0.42 + 0.4 * warm) * arrive, p[2]);
          stamp(c, p[0] * u, p[1] * u, 11 * u, arrive, 'ink');
          for (k = 0; k < 20; k++) stamp(c, (p[0] + Math.cos(k * TURN / 20) * 11) * u, (p[1] + Math.sin(k * TURN / 20) * 11) * u, 3.4 * u + 0.6, 0.75 * arrive, p[2]);
          if (at < 0) continue;
          // White goes in to read; green comes back out of the line as the fix lands.
          comet(c, p[0], p[1], mx, my, edge, ly, at / 760, u, p[2], pz, 70, 14);
          if (at > 1500) comet(c, edge, ly, mx, my + 52, p[0], p[1], (at - 1500) / 760, u, 'mint', 14, 80, pz);
          if (seen) lit[p[3]] = own >= turn ? 1 : smooth((at - 700) / 800);
          var hot = swell(at - 720, 260, 700); rise[p[3]] = hot;
          level = (14 + 30 * hot) * u;
          if (hot > 0.01) { band(c, p[2], (X0 + 100) * u, ly * u, 256 * u, 34 * u, 0.34 * hot * open); }
        }
        for (i = 0; i < d.lines.length; i++) {
          level = (14 + d.lines[i][0][0] * 7 + 30 * rise[i]) * open * u;
          var row = d.lines[i], yy = (i - 3) * STEP * open, L = row.length;
          for (k = 0; k < L; k++) {
            var px = (X0 + row[k][0] * DX) * open, ink = i === 3 || i === 6 ? smooth(open * 2 - 1) * 0.7 : clamp(lit[i] * (L + 4) / 4 - k / 4);
            stamp(c, px * u, yy * u, 8 * u + 0.6, 0.7 * open * (1 - ink), 'sky');
            if (ink > 0) stamp(c, px * u, yy * u, 9.6 * u + 0.6, ink, row[k][1]);
            // The place being read shines, and moves along as it is.
            if (ink > 0.02 && ink < 0.98 && i !== 3 && i !== 6 && !still) { stamp(c, px * u, yy * u, 30 * u, 0.6 * ink * (1 - ink) * 4, row[k][1]); stamp(c, px * u, yy * u, 9 * u, 0.9 * ink * (1 - ink) * 4, 'ink'); }
          }
        }
      }
    },
    // Read it, run it, make it yours: the same lights, three ways. Lines of
    // code are read; they gather into rings that run; the rings become three
    // gears, each its own size and color, which slide together until their
    // teeth mesh, then turn and drive one another. Then it is code again.
    yours: {
      lean: [0.6, 0.6], back: 130,
      build: function (r) {
        var pts = [], hues = ['lilac', 'ink', 'sky', 'warm', 'ink'], cells = [], i, k, M = 11.2;
        [[0, 24], [3, 27], [6, 22], [6, 25], [3, 18], [0, 21]].forEach(function (l, n) {
          var hue = 0, left = 3 + Math.floor(r() * 4);
          for (k = 0; k < l[1]; k++) {
            if (!left) { left = 2 + Math.floor(r() * 5); hue = 1 + Math.floor(r() * 4); continue; }
            left--; cells.push([(l[0] + k - 15) * 12.4, (n - 2.5) * 28, n, k / l[1], hues[hue]]);
          }
        });
        // Every tooth is the same size, so a gear's radius goes by its teeth. The big one stands
        // in the middle and turns the other two: three that all touched would lock.
        var gears = [{ n: 12, hue: 'mint', to: Math.PI - 0.3 }, { n: 16, hue: 'lilac', to: null }, { n: 10, hue: 'warm', to: -0.36 }];
        gears.forEach(function (g) {
          g.r = g.n * M / 2;
          var d = g.r + 16 * M / 2;
          g.x = g.to === null ? 0 : Math.cos(g.to) * d - 6; g.y = g.to === null ? 0 : Math.sin(g.to) * d; if (g.to === null) g.x = -6;
        });
        // A tooth is ten lights, evenly spaced: along the root, up a flank, over the tip and down again.
        var TOOTH = [[-0.5, -1], [-0.34, -1], [-0.28, -0.37], [-0.22, 0.27], [-0.16, 0.9], [0, 0.9], [0.16, 0.9], [0.22, 0.27], [0.28, -0.37], [0.34, -1]], all = [];
        gears.forEach(function (g, v) {
          for (k = 0; k < g.n; k++) TOOTH.forEach(function (t) { all.push([v, (k + t[0]) * TURN / g.n, g.r + t[1] * M]); });
        });
        // Everything is put in order round the middle, so a light goes from its place in the code
        // out to the ring, and on to its gear, without crossing the others.
        var round = function (x, y) { var a = Math.atan2(y, x); return a < 0 ? a + TURN : a; };
        all.forEach(function (p) { var g = gears[p[0]]; p.push(round(g.x + Math.cos(p[1]) * p[2], g.y + Math.sin(p[1]) * p[2])); });
        all.sort(function (a, b) { return a[3] - b[3]; });
        cells.sort(function (a, b) { return round(a[0], a[1]) - round(b[0], b[1]); });
        for (i = 0; i < all.length; i++) { k = Math.floor(i * cells.length / all.length); pts.push({ code: cells[k], first: !i || k !== Math.floor((i - 1) * cells.length / all.length), ring: i % 3, a: i / all.length * TURN, late: r(), v: all[i][0], va: all[i][1], vr: all[i][2] }); }
        return { pts: pts, gears: gears };
      },
      paint: function (c, d, now, u) {
        var CYCLE = 16200, HOME = 13900, t = still ? 11000 : now % CYCLE, i, k, g;
        var away = function (from, late) { return smooth((t - from - late * 700) / 1300); };
        // A light bows to one side on its way, so the whole picture turns as it changes.
        var bow = function (q, by) { return Math.sin(Math.PI * q) * by; };
        var run = away(3300, 0.5) * (1 - away(6300, 0.5)), many = away(6300, 0.5) * (1 - away(HOME, 0.5));
        var reader = t < 3400 ? clamp((t - 300) / 2700) * 6 : 6, fade = 1 - smooth((t - HOME) / 900);
        // The gears stand apart, slide together, and only then start to turn, slowly at first.
        var apart = 1 - settle(t - 8300, 620), turn = 0.00095 * (wind(t - 9300, 1500) - wind(t - 12500, 1300)), met = swell(t - 8560, 110, 420);
        for (k = 0; k < 3; k++) {
          g = d.gears[k];
          // A tooth of the big gear points into a gap of each small one, whatever angle it has turned to.
          g.at = g.to === null ? turn : g.to + Math.PI + Math.PI / g.n - (turn - g.to) * 16 / g.n;
          g.px = g.x + (g.to === null ? 0 : Math.cos(g.to) * 26 * apart); g.py = g.y + (g.to === null ? 0 : Math.sin(g.to) * 26 * apart);
        }
        pool(c, u, 0.26 + 0.1 * run, 'lilac');
        motes(c, now, u, 17);
        // Running: a heart that beats, and rings of light going out from it.
        if (run > 0) {
          var beat = swell(now % 1100, 140, 420);
          stamp(c, 0, 0, (120 + 60 * beat) * u, 0.7 * run, 'lilac'); stamp(c, 0, 0, (26 + 8 * beat) * u, run, 'ink');
          var wave = (now % 2200) / 2200;
          for (k = 0; k < 64; k++) stamp(c, Math.cos(k * TURN / 64) * (106 + 46 * wave) * u, Math.sin(k * TURN / 64) * (106 + 46 * wave) * u, 4 * u + 0.6, 0.6 * run * (1 - wave) * smooth(wave * 5), 'lilac');
        }
        // Yours: each gear has a hub in its own color, with lights round it that show it turn.
        if (many > 0) for (k = 0; k < 3; k++) {
          g = d.gears[k];
          stamp(c, g.px * u, g.py * u, g.r * 1.9 * u, 0.55 * many, g.hue); stamp(c, g.px * u, g.py * u, 17 * u, many, 'ink');
          for (i = 0; i < g.n / 2; i++) { var ha = g.at + i * TURN / (g.n / 2); stamp(c, (g.px + Math.cos(ha) * g.r * 0.52) * u, (g.py + Math.sin(ha) * g.r * 0.52) * u, 9 * u + 0.6, 0.85 * many, g.hue); }
          for (i = 0; i < 12; i++) stamp(c, (g.px + Math.cos(g.at + i * TURN / 12) * 11) * u, (g.py + Math.sin(g.at + i * TURN / 12) * 11) * u, 4 * u + 0.6, 0.8 * many, g.hue);
          // Turning, the place where two gears touch glows as each tooth comes home.
          var speed = still ? 0.4 : clamp((t - 9300) / 1500) * (1 - clamp((t - 12500) / 1300));
          if (g.to !== null && speed > 0) { var tooth = 0.5 + 0.5 * Math.cos((turn - g.to) * 16), cx = (d.gears[1].x + Math.cos(g.to) * d.gears[1].r) * u, cy = Math.sin(g.to) * d.gears[1].r * u; stamp(c, cx, cy, (34 + 26 * tooth) * u, (0.3 + 0.45 * tooth) * speed * many, g.hue); stamp(c, cx, cy, 13 * u, 0.75 * tooth * speed * many, 'ink'); }
          // Where the teeth meet, a flash as they lock.
          if (g.to !== null && met > 0.01) { var mx = (d.gears[1].x + Math.cos(g.to) * d.gears[1].r) * u, my = Math.sin(g.to) * d.gears[1].r * u; stamp(c, mx, my, 110 * u, 0.8 * met * many, g.hue); stamp(c, mx, my, 34 * u, 0.9 * met * many, 'ink'); }
        }
        // Where the reader's light is.
        var lampOn = 0, lampX = 0, lampY = 0;
        if (reader < 6 && !still) { var la = reader % 1, lr = Math.floor(reader); lampOn = clamp(la * 7) * clamp((1 - la) * 7); lampX = ([0, 3, 6, 6, 3, 0][lr] - 15 + la * [24, 27, 22, 25, 18, 21][lr]) * 12.4; lampY = (lr - 2.5) * 28; }
        for (i = 0; i < d.pts.length; i++) {
          var p = d.pts[i], q = p.code, toRing = away(3300, q[2] / 6 * 0.8 + p.late * 0.2), toOwn = away(6300, p.a / TURN * 0.7 + p.late * 0.3), home = away(HOME, q[2] / 6 * 0.8 + p.late * 0.2);
          g = d.gears[p.v];
          var ra = p.a + (t - 6900) * 0.0005 * (p.ring === 1 ? -1.2 : 1), rr = 58 + p.ring * 22, va = p.va + g.at;
          var x = q[0], y = q[1], z = 0, step = function (tx, ty, by, side, tz) { var dx = tx - x, dy = ty - y, b = bow(by, side); x += dx * by - dy * b; y += dy * by + dx * b; z += ((tz || 0) - z) * by + 70 * Math.sin(Math.PI * by) * (p.late - 0.3); };
          // The three rings lean, each its own way, and roll over as they run.
          var roll = (p.ring - 1) * 0.55 + 0.62 * Math.sin((t - 3300) * 0.0011 + p.ring * 2.1), sr = Math.sin(roll), cr = Math.cos(roll), rx = Math.cos(ra) * rr, ry = Math.sin(ra) * rr;
          if (p.ring === 1) step(rx * cr, ry, toRing, 0.35, rx * sr); else step(rx, ry * cr, toRing, 0.35, ry * sr);
          step(g.px + Math.cos(va) * p.vr, g.py + Math.sin(va) * p.vr, toOwn, 0.22);
          step(q[0], q[1], home, -0.3);
          var read = clamp((reader - q[2] - q[3]) * 7) * fade, code = Math.max(1 - toRing, home), mine = toOwn * (1 - home);
          // One light to a letter of code; the others wait behind it.
          var shown = p.first ? 1 : 1 - code;
          // A gear is thick: the same light again on its far face.
          if (mine > 0.02) { level = (z - 26) * u; stamp(c, x * u, y * u, 6 * u + 0.6, 0.42 * mine, g.hue); }
          // The line being read comes toward you, and the reader's light falls on the code round it.
          var near2 = code > 0.5 && reader < 6 && !still ? Math.exp(-Math.pow(reader - 0.5 - q[2], 2) * 5) : 0;
          level = (z + 8 * mine + 22 * near2) * u;
          if (lampOn > 0.02 && shown) { var lx2 = q[0] - lampX, ly2 = q[1] - lampY, fall = Math.exp(-(lx2 * lx2 + ly2 * ly2) / 1900) * lampOn; if (fall > 0.04) stamp(c, x * u, y * u, 17 * u, 0.6 * fall, 'lilac'); }
          stamp(c, x * u, y * u, 10 * u + 0.6, 0.9 * code * (1 - read) * shown, 'sky');
          stamp(c, x * u, y * u, (8.4 + 2 * code) * u + 0.6, Math.max(read * code, (1 - code) * (1 - mine) * 0.8) * shown, code > 0.5 ? q[4] : 'ink');
          stamp(c, x * u, y * u, 8.4 * u + 0.6, mine, g.hue);
          // While it runs, a bright stretch goes round each ring, ahead of a tail.
          var ringing = toRing * (1 - toOwn);
          if (ringing > 0.4) { var dir = p.ring === 1 ? -1 : 1, tail = (((now * 0.0021 * (1 - p.ring * 0.18) - dir * ra) % TURN) + TURN) % TURN, near = Math.exp(-tail / 0.55) * (ringing - 0.4) / 0.6; if (near > 0.03) { stamp(c, x * u, y * u, 17 * u, 0.85 * near, 'lilac'); stamp(c, x * u, y * u, 7 * u, near, 'ink'); } }
          // Metal under a light: the teeth facing up and to the left catch it.
          var shine = Math.pow(clamp(0.5 - 0.5 * Math.cos(va + 2.25 + Math.PI) ), 5);
          stamp(c, x * u, y * u, (4.6 + 2.6 * shine) * u, (0.32 + 0.68 * shine) * mine, 'ink'); if (shine > 0.3) stamp(c, x * u, y * u, 17 * u, 0.34 * shine * mine, g.hue);
        }
        level = 26 * u;
        // The reader's light, along the line it is on.
        if (reader < 6 && !still) {
          var at = reader % 1, row = Math.floor(reader), on = clamp(at * 7) * clamp((1 - at) * 7), sx = ([0, 3, 6, 6, 3, 0][row] - 15) * 12.4, len = [24, 27, 22, 25, 18, 21][row] * 12.4;
          stamp(c, (sx + at * len) * u, (row - 2.5) * 28 * u, 54 * u, 0.8 * on, 'lilac'); stamp(c, (sx + at * len) * u, (row - 2.5) * 28 * u, 14 * u, on, 'ink');
        }
      }
    },
    // The source, read: a window of code, each word a run of lights in the
    // color of what it is. A reader's light goes through it line by line,
    // every line it has read gets a green light. One line holds a flaw: it
    // shows red, a fix comes in, and it turns green. When the last line is
    // read a light runs once round the window.
    source: {
      build: function (r) {
        var lines = [], depth = [0, 1, 1, 2, 2, 2, 1, 1, 0, 0, 1, 1, 0], hues = ['lilac', 'ink', 'ink', 'sky', 'warm', 'ink'];
        for (var i = 0; i < depth.length; i++) {
          var cells = [], at = depth[i] * 3, n = 2 + Math.floor(r() * 3);
          for (var w = 0; w < n; w++) {
            var len = 2 + Math.floor(r() * 7), hue = w ? hues[1 + Math.floor(r() * 5)] : hues[0];
            for (var k = 0; k < len && at < 38; k++) cells.push([at++, hue]);
            at += 1;
          }
          lines.push(cells);
        }
        return lines;
      },
      paint: function (c, lines, now, u) {
        var CYCLE = 12500, t = now % CYCLE, reader = t / CYCLE * (lines.length + 4.6) - 0.5, rest = clamp((reader - lines.length - 0.3) / 2.6);
        // The whole reading fades out before it starts again. Line six holds a flaw: found in red, then fixed.
        var fade = still ? 1 : clamp((CYCLE - t) / 700), FLAW = 5;
        motes(c, now, u, 3);
        var L = -214, R = 214, T = -146, B = 146, i, k, STEP = 19.5, X0 = -168, DX = 8.6;
        pool(c, u, 0.24 + 0.12 * Math.sin(rest * Math.PI), 'sky');
        // The files behind this one: two more windows, each farther back and fainter.
        for (k = 2; k > 0; k--) {
          level = -80 * k * u; var up = -17 * k, faint = 0.36 / k;
          dots(c, L, T + up, R, T + up, 44, u, 2.8, faint, 'lilac'); dots(c, L, T + up, L, B + up, 30, u, 2.6, faint * 0.7, 'lilac'); dots(c, R, T + up, R, B + up, 30, u, 2.6, faint * 0.7, 'lilac');
        }
        level = 0;
        // The window: a frame, three lights in its bar, and a gutter of line numbers.
        dots(c, L, T, R, T, 60, u, 2.8, 0.5, 'sky'); dots(c, L, B, R, B, 60, u, 2.8, 0.5, 'sky');
        dots(c, L, T, L, B, 40, u, 2.8, 0.5, 'sky'); dots(c, R, T, R, B, 40, u, 2.8, 0.5, 'sky');
        dots(c, L, T + 24, R, T + 24, 60, u, 2, 0.16, 'sky');
        stamp(c, (L + 16) * u, (T + 12) * u, 7 * u, 0.7, 'rose'); stamp(c, (L + 30) * u, (T + 12) * u, 7 * u, 0.7, 'warm'); stamp(c, (L + 44) * u, (T + 12) * u, 7 * u, 0.7, 'mint');
        dots(c, -34, T + 12, 34, T + 12, 9, u, 3.4, 0.4, 'ink');
        var readSoFar = clamp(reader / lines.length);
        if (readSoFar > 0.02) dots(c, L, B, L + (R - L) * readSoFar, B, Math.max(2, Math.round(60 * readSoFar)), u, 4.2, 0.9 * fade, 'mint');
        // Once every line is read, a light runs round the frame.
        if (rest > 0 && rest < 1) {
          var round = 2 * (R - L) + 2 * (B - T);
          for (k = 0; k < 26; k++) {
            var d = ((rest * 1.25 - k * 0.006) % 1 + 1) % 1 * round, x, y;
            if (d < R - L) { x = L + d; y = T; } else if (d < R - L + B - T) { x = R; y = T + d - (R - L); }
            else if (d < 2 * (R - L) + B - T) { x = R - (d - (R - L) - (B - T)); y = B; } else { x = L; y = B - (d - 2 * (R - L) - (B - T)); }
            stamp(c, x * u, y * u, (k ? 12 - k * 0.3 : 30) * u, (k ? 0.8 * (1 - k / 26) : 0.9) * Math.sin(rest * Math.PI), 'mint');
          }
        }
        // Where the reader's light is now.
        var lampRow = Math.floor(reader), lamp = lines[lampRow], glowOn = 0, lampX = 0;
        if (lamp) { var lr = clamp(reader - lampRow), l0 = lamp[0][0]; glowOn = clamp(lr * 9) * clamp((1 - lr) * 9); lampX = (l0 + (lr * 0.45 + smooth(lr) * 0.55) * (lamp[lamp.length - 1][0] + 1 - l0)) * DX; }
        if (glowOn > 0.02) stamp(c, (X0 + lampX) * u, (T + 44 + lampRow * STEP) * u, 250 * u, 0.3 * glowOn, 'lilac');
        for (i = 0; i < lines.length; i++) {
          var cells = lines[i], ly = T + 44 + i * STEP, read = clamp(reader - i), last = cells[cells.length - 1][0], first = cells[0][0];
          // The reader slows into the end of a line and fades across to the next, so it never jumps.
          var on = clamp(read * 9) * clamp((1 - read) * 9), at = first + (read * 0.45 + smooth(read) * 0.55) * (last + 1 - first);
          stamp(c, (L + 18) * u, ly * u, 4.4 * u + 0.6, read >= 1 ? 0.8 : 0.45, read >= 1 ? 'mint' : 'sky');
          for (k = 0; k < cells[0][0]; k += 3) dots(c, X0 + k * DX, ly - 8, X0 + k * DX, ly + 8, 3, u, 2.4, 0.22, 'sky');
          // The line being read lies in a band of light.
          // A line rises toward you as it is read.
          level = (8 + 13 * first / 3 + 16 * Math.sin(read * Math.PI)) * u;
          if (on > 0) { band(c, 'lilac', (L + R + 20) / 2 * u, ly * u, (R - L - 40) * u, 26 * u, 0.3 * on); }
          for (k = 0; k < cells.length; k++) {
            var pass = read >= 1 ? 1 : clamp((at - cells[k][0]) / 2), seen = pass > 0, mend = i === FLAW ? clamp((reader - i - 1.2) / 1.4) : 1, bad = i === FLAW && seen && k > cells.length - 6 && mend < 1;
            var ink = pass * fade;
            // The reader's light falls on the code around it, on this line and the ones beside it.
            if (glowOn > 0.02) { var gx2 = cells[k][0] * DX - lampX, gy2 = (i - lampRow) * STEP, fall = Math.exp(-(gx2 * gx2 + gy2 * gy2) / 1500) * glowOn; if (fall > 0.04) stamp(c, (X0 + cells[k][0] * DX) * u, ly * u, 13 * u, 0.55 * fall, 'lilac'); }
            if (ink < 1) stamp(c, (X0 + cells[k][0] * DX) * u, ly * u, 6.2 * u + 0.6, 0.52 * (1 - ink), 'sky');
            if (ink > 0) stamp(c, (X0 + cells[k][0] * DX) * u, ly * u, 7.4 * u + 0.6, 0.98 * ink, bad ? 'rose' : cells[k][1]);
            if (bad) stamp(c, (X0 + cells[k][0] * DX) * u, ly * u, 20 * u, 0.5 * (0.6 + 0.4 * Math.sin(now * 0.012)), 'rose');
          }
          level += 5 * u;
          if (on > 0) { var hx = X0 + at * DX; stamp(c, hx * u, ly * u, 50 * u, 0.75 * on, 'lilac'); stamp(c, hx * u, ly * u, 13 * u, on, 'ink'); dots(c, hx + 9, ly - 7, hx + 9, ly + 7, 3, u, 4, on * (still ? 0.9 : 0.55 + 0.4 * Math.sin(now * 0.006)), 'ink'); }
          level = 26 * u;
          if (read >= 1) {
            var born = clamp((reader - i - 1) * 3) * fade, fixed = i !== FLAW || reader - i > 2.6, sign = fixed ? 'mint' : 'rose';
            if (i === FLAW && fixed) born *= clamp((reader - i - 2.6) * 3) * 0.5 + 0.5;
            stamp(c, (R - 20) * u, ly * u, 9 * u, born, sign); stamp(c, (R - 20) * u, ly * u, (26 + 30 * (1 - born)) * u, 0.4 * born + 0.5 * born * (1 - born), sign);
            // The fix arrives: a light comes in along the line to the flaw.
            if (i === FLAW && !fixed) { var fx = clamp((reader - i - 1.2) / 1.4); stamp(c, (R - 20 - (R - 20 - X0 - last * DX) * fx) * u, ly * u, 30 * u, 0.8 * Math.sin(fx * Math.PI), 'mint'); }
          }
          level = 0;
        }
      }
    },
    // Where models come from: four sources on the left, each drawn as what
    // it is, and one chat on the right. The chat's prompt goes out to each
    // in turn in white, the answer comes back in that source's color, and
    // the chat's ring takes the color of whatever last came in.
    models: {
      lean: [0.4, 0.5],
      build: function () { return [['your computer', 'mint'], ['your keys', 'sky'], ['any server', 'lilac'], ['hosted', 'warm']]; },
      paint: function (c, from, now, u) {
        var latest = 'lilac', before = 'lilac', best = 9, next = 9, i, k, SX = -150, CX = 150, DEEP = [-22, 0, 12, -8], ZC = 42;
        // Whose answer came in last, and the one before it: the chat's color passes from one to the other.
        for (i = 0; i < from.length; i++) {
          var ago = (now / 5200 + i / from.length + 1 - 0.72) % 1;
          if (ago < best) { next = best; before = latest; best = ago; latest = from[i][1]; } else if (ago < next) { next = ago; before = from[i][1]; }
        }
        var heat = swell(best * 5200, 160, 740), mix = still ? 1 : smooth(best * 5200 / 420);
        var chat = function (x, y, size, alpha) { stamp(c, x, y, size, alpha * mix, latest); if (mix < 1) stamp(c, x, y, size, alpha * (1 - mix), before); };
        pool(c, u, 0.24, 'lilac');
        motes(c, now, u, 7);
        for (i = 0; i < from.length; i++) {
          var y = (i - 1.5) * 74, hue = from[i][1], done = (now / 5200 + i / from.length) % 1, out = done / 0.26, trip = (done - 0.3) / 0.42;
          var busy = out < 1 ? 0.5 * Math.sin(out * Math.PI) : trip > 0 && trip < 1.26 ? Math.sin(trip / 1.26 * Math.PI) : 0;
          // Each way bows out toward you between its source and the chat.
          var zs = DEEP[i], zm = (zs + ZC) / 2 + 95;
          // Light leaves from the edge of an icon and lands on the chat's ring, so neither is washed out.
          var AX = SX + 25, AY = y - 6, lean2 = Math.atan2(AY, 20 - CX), BX = CX + Math.cos(lean2) * 41, BY = Math.sin(lean2) * 39;
          for (k = 1; k < 30; k++) { var q = k / 30, f = 1 - q; level = (f * f * zs + 2 * f * q * zm + q * q * ZC) * u; stamp(c, (f * f * AX + 2 * f * q * 20 + q * q * BX) * u, (f * f * AY + 2 * f * q * AY + q * q * BY) * u, 3.2 * u + 0.8, 0.2 + 0.3 * busy, busy > 0.1 ? hue : 'ink'); }
          if (out < DRAINED) comet(c, BX, BY, 20, AY, AX, AY, out, u, 'ink', ZC, zm, zs);
          for (k = 0; k < 3; k++) { var part = trip - k * 0.13; if (part > 0 && part < DRAINED) comet(c, AX, AY, 20, AY, BX, BY, part, u, hue, zs, zm, ZC); }
          // Where an answer lands, the ring flares, and the flare runs both ways round it.
          for (k = 0; k < 3; k++) {
            var hit = (done - 0.3 - (1 + k * 0.13) * 0.42) * 5200;
            if (still || hit < 0 || hit > 900) continue;
            level = ZC * u; stamp(c, BX * u, BY * u, 58 * u, 0.7 * Math.exp(-hit / 170), hue);
            for (var h3 = -9; h3 <= 9; h3++) { var off = Math.abs(h3) * 0.17 - hit / 900 * 1.7, flare = Math.exp(-off * off * 22) * (1 - hit / 900); if (flare > 0.05) stamp(c, (CX + Math.cos(lean2 + h3 * 0.17) * 37) * u, Math.sin(lean2 + h3 * 0.17) * 35 * u, 11 * u, 0.8 * flare, hue); }
          }
          level = zs * u;
          var rang = (done - 0.26) / 0.2;
          if (rang > 0 && rang < 1) for (k = 0; k < 28; k++) { var ra = k * TURN / 28; stamp(c, (SX + Math.cos(ra) * (22 + 20 * rang)) * u, (y - 6 + Math.sin(ra) * (22 + 20 * rang)) * u, 4 * u + 0.6, 0.7 * (1 - rang), hue); }
          var gx = SX, gy = y - 6, on = done > 0.26 && done < 0.83 ? Math.sin((done - 0.26) / 0.57 * Math.PI) : 0;
          level = (zs + 26 * smooth(on)) * u;
          stamp(c, gx * u, gy * u, (60 + 40 * on) * u, 0.45 + 0.4 * on, hue);
          if (i === 0) {
            // A computer: a screen and its stand.
            dots(c, gx - 13, gy - 10, gx + 13, gy - 10, 6, u, 4, 0.9, hue); dots(c, gx - 13, gy + 6, gx + 13, gy + 6, 6, u, 4, 0.9, hue);
            dots(c, gx - 13, gy - 10, gx - 13, gy + 6, 4, u, 4, 0.9, hue); dots(c, gx + 13, gy - 10, gx + 13, gy + 6, 4, u, 4, 0.9, hue);
            dots(c, gx - 7, gy + 13, gx + 7, gy + 13, 3, u, 4, 0.9, hue); stamp(c, gx * u, (gy - 2) * u, 9 * u, 1, 'ink');
          } else if (i === 1) {
            // A key: a ring, a shaft and two teeth.
            for (k = 0; k < 12; k++) { var a = k * TURN / 12; stamp(c, (gx - 9 + Math.cos(a) * 7) * u, (gy + Math.sin(a) * 7) * u, 4 * u + 0.6, 0.9, hue); }
            dots(c, gx - 2, gy, gx + 16, gy, 5, u, 4, 0.9, hue); dots(c, gx + 10, gy, gx + 10, gy + 6, 2, u, 4, 0.9, hue); dots(c, gx + 16, gy, gx + 16, gy + 6, 2, u, 4, 0.9, hue);
            stamp(c, (gx - 9) * u, gy * u, 6 * u, 1, 'ink');
          } else if (i === 2) {
            // A server: three shelves, a light on each.
            for (k = -1; k <= 1; k++) { dots(c, gx - 13, gy + k * 9, gx + 13, gy + k * 9, 6, u, 4, 0.85, hue); stamp(c, (gx + 9) * u, (gy + k * 9) * u, 6 * u, 0.5 + 0.5 * Math.sin(now * 0.004 + k * 2), 'ink'); }
          } else {
            // A cloud.
            for (k = 0; k <= 10; k++) { var b = Math.PI + k * Math.PI / 10; stamp(c, (gx + Math.cos(b) * 13) * u, (gy - 1 + Math.sin(b) * 11) * u, 4 * u + 0.6, 0.9, hue); }
            dots(c, gx - 15, gy + 5, gx + 15, gy + 5, 7, u, 4, 0.9, hue); stamp(c, gx * u, (gy - 2) * u, 8 * u, 1, 'ink');
          }
          words(c, from[i][0], gx, y + 27, u);
        }
        // The chat: a lattice that turns slowly, inside a ring.
        level = ZC * u;
        chat(CX * u, 0, (150 + 30 * heat) * u, 0.5 + 0.4 * heat);
        stamp(c, CX * u, 0, (10 + 5 * heat) * u, 0.9, 'ink');
        var turn = still ? 0 : now * 0.0003;
        // Eight lights at the corners of a cube, turning, joined to each other: the model's weights.
        var ca = Math.cos(turn * 2.2), sa = Math.sin(turn * 2.2), corner = function (n) { var bx = n & 1 ? 1 : -1, by = n & 2 ? 1 : -1, bz = n & 4 ? 1 : -1, x1 = bx * ca + bz * sa, z1 = bz * ca - bx * sa; return [x1 * 11.5, (by * 0.86 - z1 * 0.5) * 11.5, (z1 * 0.86 + by * 0.5) * 11.5]; };
        for (k = 0; k < 8; k++) {
          var p = corner(k), b2;
          for (b2 = 1; b2 < 8; b2 *= 2) if (!(k & b2)) { var p2 = corner(k | b2); for (var h2 = 1; h2 < 4; h2++) { level = (ZC + p[2] + (p2[2] - p[2]) * h2 / 4) * u; chat((CX + p[0] + (p2[0] - p[0]) * h2 / 4) * u, (p[1] + (p2[1] - p[1]) * h2 / 4) * u, 3 * u + 0.5, 0.55); } }
          level = (ZC + p[2]) * u; stamp(c, (CX + p[0]) * u, p[1] * u, (7 + p[2] * 0.12) * u, 0.8 + p[2] * 0.015, 'ink');
        }
        // Two rings round it, each leaning its own way.
        for (k = 0; k < 52; k++) {
          var g = k * TURN / 52 - turn * 0.6, gs = Math.sin(g), gc = Math.cos(g);
          level = (ZC + gs * 13) * u; if (k % 4) chat((CX + gc * 36) * u, gs * 34 * u, 4.6 * u + 0.6, 0.6 + 0.4 * heat); else stamp(c, (CX + gc * 36) * u, gs * 34 * u, 7.4 * u + 0.6, 0.6 + 0.4 * heat, 'ink');
          if (k % 2) { level = (ZC + gc * 40) * u; chat((CX + gc * 19 + gs * 7) * u, gs * 42 * u, 3.2 * u + 0.6, 0.32 + 0.3 * heat); }
        }
        level = ZC * u;
        for (k = 0; k < 40; k++) { var o = k * TURN / 40 + turn * 0.3, wide2 = 40 + 24 * smooth(best * 5200 / 1100); chat((CX + Math.cos(o) * wide2) * u, Math.sin(o) * wide2 * u, 3 * u + 0.6, 0.35 * heat); }
        words(c, 'your chat', CX, 72, u);
        // The replies: each answer that lands writes a line under the chat in its
        // source's color, and the lines before it move up and fade.
        var land = (now / 5200 + 0.28) * 4, nth = Math.floor(land), ms = still ? 1300 : (land - nth) * 1300, up = 1 - smooth(ms / 420), row, col;
        for (row = 0; row < 4; row++) {
          var said = from[(((row - nth) % 4) + 4) % 4][1], len = 6 + (((nth - row) * 5) % 4 + 4) % 4, ry = 90 + (2 - row + up) * 11;
          var here = row === 3 ? up : row === 2 ? 0.45 + 0.3 * up : row === 1 ? 0.75 + 0.25 * up : 1;
          for (col = 0; col < len; col++) stamp(c, (CX - 34 + col * 8.5) * u, ry * u, 5.8 * u + 0.6, 0.98 * here * (row ? 1 : clamp((ms - 120) / 70 - col)), said);
        }
      }
    },
    // Your apps: a ring of them round one chat, joined by a faint orbit.
    // The chat asks one in white, and the answer comes back in the app's
    // color; two are always under way, half a turn apart.
    apps: {
      lean: [0.3, 0.24], back: 210,
      build: function (r) { var hues = ['sky', 'lilac', 'mint', 'warm', 'rose'], out = []; 
        // Every app in the list, the same distance apart round the orbit: walk it in small steps and stop at each share.
        var N = 17, STEPS = 1440, whole = 0, walk = [0], k, i;
        for (k = 1; k <= STEPS; k++) { var a = (k - 0.5) * TURN / STEPS; whole += Math.sqrt(Math.pow(185 * Math.cos(a), 2) + Math.pow(112 * Math.sin(a), 2)); walk.push(whole); }
        for (i = 0, k = 0; i < N; i++) { while (walk[k] < whole * i / N) k++; out.push([hues[i % 5], Math.floor(r() * 4)]); }
        // Where on the orbit a share of the way round is.
        out.walk = walk; out.whole = whole;
        return out;
      },
      paint: function (c, apps, now, u, f) {
        var N = apps.length, RX = 185, RY = 112, i, k, ring = -1;
        pool(c, u, 0.24, 'sky');
        motes(c, now, u, 11);
        // The orbit has a near side and a far one. It turns slowly by itself, and further as you scroll.
        var ride = still ? 0 : now / 150000 - (f.pass || 0) * 0.075, RZ = 128;
        for (k = 0; k < 120; k++) { var o = k * TURN / 120; level = Math.sin(o) * RZ * u; stamp(c, Math.cos(o) * RX * u, Math.sin(o) * RY * u, 2.6 * u + 0.6, 0.2, 'ink'); }
        // A smaller orbit inside, leaning the other way.
        for (k = 0; k < 72; k++) { o = k * TURN / 72 - (still ? 0 : now * 0.00012); level = (Math.cos(o) * 70 - Math.sin(o) * 40) * u; stamp(c, Math.cos(o) * 78 * u, Math.sin(o) * 62 * u, 2.6 * u + 0.6, 0.26, 'lilac'); }
        for (i = 0; i < N; i++) {
          var part = ((i / N + ride) % 1 + 1) % 1 * apps.whole, lo = 0, hi = apps.walk.length - 1;
          while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (apps.walk[mid] <= part) lo = mid; else hi = mid; }
          var a = (lo + (part - apps.walk[lo]) / (apps.walk[hi] - apps.walk[lo] || 1)) * TURN / 1440 - Math.PI / 2, zz = Math.sin(a) * RZ, x = Math.cos(a) * RX, y = Math.sin(a) * RY, hue = apps[i][0], on = 0, done = -1;
          for (k = 0; k < 2; k++) {
            var turn = now / 1900 + k * 0.5, who = (Math.floor(turn) * 5 + k * 8) % N;
            if (who === i) done = turn % 1;
          }
          if (done >= 0) { on = smooth(Math.sin(done * Math.PI)); }
          // The app at work comes forward off the orbit, and goes back to its place.
          zz += 62 * on;
          for (k = 3; k < 12; k++) { level = zz * k / 14 * u; stamp(c, x * k / 14 * u, y * k / 14 * u, 3.2 * u + 0.8, 0.14 + 0.5 * on, on > 0.05 ? hue : 'ink'); }
          level = zz * u;
          // An app: four lights in a square, as an icon is, one of them white.
          var s = 5 + 2 * on, shape = (i + apps[i][1]) % 4, big = (8 + 3 * on) * u;
          stamp(c, x * u, y * u, (46 + 50 * on + 6 * Math.sin(now * 0.0013 + i * 2.1)) * u, 0.35 + 0.55 * on + 0.07 * Math.sin(now * 0.0013 + i * 2.1), hue);
          if (done >= 0 && done < 0.3) ring = done / 0.3;
          // The app is its own logo, standing in a ring of lights with a glow behind it for depth.
          // A light runs round the ring; at work the whole ring lights in the app's color.
          if (logosIn) {
            var lg = tiny ? 19 * u : Math.max(19 * u, 15), rr = Math.max(18.5 * u, lg * 0.95), px = x * u, py = y * u;
            // The request landing: a short white bloom on the logo.
            var land = done >= 0 ? Math.exp(-Math.pow((done - 0.42) / 0.05, 2)) : 0;
            // Two rings for depth: a near one of sixteen lights, every fourth white as the chat's is, and a faint far one that shows at work.
            for (k = 0; k < 16; k++) {
              var ra = k * TURN / 16, lit = Math.pow(Math.max(0, Math.cos(ra - (still ? 1 : now * 0.0011) - i * 1.7)), 6), lead = k % 4 === 0;
              stamp(c, px + Math.cos(ra) * rr, py + Math.sin(ra) * rr, ((lead ? 4.6 : 3.4) + 2.2 * lit + 1.4 * on) * u + 0.8, (lead ? 0.5 : 0.3) + 0.55 * Math.max(lit, on), lead || lit > 0.6 ? 'ink' : hue);
            }
            if (on > 0.03) for (k = 0; k < 24; k++) { var rb2 = k * TURN / 24 + 0.13; stamp(c, px + Math.cos(rb2) * rr * 1.32, py + Math.sin(rb2) * rr * 1.32, 2.6 * u + 0.6, 0.45 * on, hue); }
            if (land > 0.02) stamp(c, px, py, lg * 3.2, 0.75 * land, 'ink');
            c.globalCompositeOperation = 'source-over';
            var sp = spot(px, py), qx = sp.x, qy = sp.y, qs = sp.s;
            // At rest a logo is the same every frame, so it is drawn once and kept: its shadows are the slow part.
            if (on > 0.003) logoAt(c, i, qx, qy, lg * qs, hue, on, f.ratio, veil);
            else {
              var size = lg.toFixed(2) + '/' + f.ratio, pad = 14, side = lg + pad * 2;
              if (f.kept !== size) { f.kept = size; f.still = []; }
              var own = f.still[i];
              if (!own) {
                own = f.still[i] = document.createElement('canvas'); own.width = own.height = Math.ceil(side * f.ratio);
                var oc = own.getContext('2d'); oc.setTransform(f.ratio, 0, 0, f.ratio, 0, 0); logoAt(oc, i, side / 2, side / 2, lg, hue, 0, f.ratio, 1);
              }
              c.globalAlpha = veil; c.drawImage(own, qx - side * qs / 2, qy - side * qs / 2, own.width / f.ratio * qs, own.height / f.ratio * qs);
            }
            c.globalCompositeOperation = 'lighter';
          }
          else if (shape === 0) for (k = 0; k < 4; k++) stamp(c, (x + (k % 2 ? s : -s)) * u, (y + (k < 2 ? -s : s)) * u, big, 0.95, k === apps[i][1] ? 'ink' : hue);
          else if (shape === 1) { for (k = 0; k < 4; k++) { var e4 = k * TURN / 4; stamp(c, (x + Math.cos(e4) * s * 1.5) * u, (y + Math.sin(e4) * s * 1.5) * u, big, 0.95, hue); } stamp(c, x * u, y * u, big, 1, 'ink'); }
          else if (shape === 2) for (k = 0; k < 3; k++) { for (var h = 0; h <= k + 1; h++) stamp(c, (x + (k - 1) * s * 1.4) * u, (y + s * 1.4 - h * s * 0.9) * u, big * 0.8, 0.95, h === k + 1 ? 'ink' : hue); }
          else { for (k = 0; k < 8; k++) { var e8 = k * TURN / 8; stamp(c, (x + Math.cos(e8) * s * 1.6) * u, (y + Math.sin(e8) * s * 1.6) * u, big * 0.7, 0.95, k ? hue : 'ink'); } }
          // Lights stop at the logo's ring, never across the logo.
          var edge = 1 - 21 / Math.sqrt(x * x + y * y), ex = x * edge, ey = y * edge, rim = 33 / Math.sqrt(x * x + y * y), ox = x * rim, oy = y * rim;
          if (done >= 0 && done < 0.4 * DRAINED) comet(c, ox, oy, x * 0.55, y * 0.55, ex, ey, done / 0.4, u, 'ink', 0, zz * 0.5 + 40, zz * edge);
          // It asks first: a small green ring opens on the way out as the request is allowed through.
          if (done >= 0.08 && done < 0.36) { var ok = Math.exp(-Math.pow((done - 0.21) / 0.07, 2)); for (k = 0; k < 14; k++) { var g8 = k * TURN / 14; stamp(c, (x * 0.5 + Math.cos(g8) * (7 + 5 * ok)) * u, (y * 0.5 + Math.sin(g8) * (7 + 5 * ok)) * u, 3.6 * u + 0.6, 0.9 * ok, 'mint'); } }
          if (done > 0.48) comet(c, ex, ey, x * 0.55, y * 0.55, ox, oy, (done - 0.48) / 0.38, u, hue, zz * edge, zz * 0.5 + 40, 0);
          // The answer lands on the chat's ring, which flares there.
          var struck = (done - 0.86) * 1900;
          if (!still && struck > 0 && struck < 700) { level = 0; var from2 = Math.atan2(y, x); stamp(c, Math.cos(from2) * 30 * u, Math.sin(from2) * 30 * u, 46 * u, 0.7 * Math.exp(-struck / 150), hue); for (k = -8; k <= 8; k++) { var off2 = Math.abs(k) * 0.18 - struck / 700 * 1.6, fl2 = Math.exp(-off2 * off2 * 22) * (1 - struck / 700); if (fl2 > 0.05) stamp(c, Math.cos(from2 + k * 0.18) * 30 * u, Math.sin(from2 + k * 0.18) * 30 * u, 10 * u, 0.8 * fl2, hue); } level = zz * u; }
          // The answer being found: a small ring opens at the app.
          if (done > 0.36 && done < 0.6) { var w = (done - 0.36) / 0.24; for (k = 0; k < 16; k++) { var e = k * TURN / 16; stamp(c, (x + Math.cos(e) * (22 + 16 * w)) * u, (y + Math.sin(e) * (22 + 16 * w)) * u, 4 * u, 0.8 * (1 - w) * clamp(w * 6), hue); } }
        }
        level = 0;
        // The list of names beside the picture lights the app at work.
        if (!f.mini && !still) { var hot = -1; for (k = 0; k < 2; k++) { var t2 = now / 1900 + k * 0.5, d2 = t2 % 1; if (d2 > 0.3 && d2 < 0.95) hot = (Math.floor(t2) * 5 + k * 8) % N; if (hot >= 0) break; } nameApp(f, hot); }
        if (ring >= 0) for (k = 0; k < 40; k++) { var rb = k * TURN / 40; stamp(c, Math.cos(rb) * (34 + 44 * ring) * u, Math.sin(rb) * (34 + 44 * ring) * u, 4 * u + 0.6, 0.6 * (1 - ring), 'lilac'); }
        // The chat glows lilac. Each answer lands as a swell of its app's color, which outlasts that app's turn.
        stamp(c, 0, 0, 130 * u, 0.5, 'lilac');
        if (!still) for (k = 0; k < 2; k++) {
          var t3 = now / 1900 + k * 0.5 - 0.86, since = (t3 - Math.floor(t3)) * 1900, whose = (((Math.floor(t3) * 5 + k * 8) % N) + N) % N;
          stamp(c, 0, 0, (130 + 60 * smooth(since / 700)) * u, 0.7 * swell(since, 150, 330), apps[whose][0]);
        }
        stamp(c, 0, 0, 13 * u, 0.9, 'ink');
        // The chat is a small ball of lights, lit from the upper left.
        var st = still ? 0.5 : now * 0.0004, s1 = Math.sin(st), s2 = Math.cos(st);
        if (!tiny) for (k = 0; k < 70; k++) {
          var h3 = 1 - 2 * (k + 0.5) / 70, w3 = Math.sqrt(1 - h3 * h3), a3 = k * 2.39996, bx3 = Math.cos(a3) * w3, bz3 = Math.sin(a3) * w3, x3 = bx3 * s2 + bz3 * s1, z3 = bz3 * s2 - bx3 * s1;
          level = z3 * 22 * u; stamp(c, x3 * 22 * u, h3 * 22 * u, (3.4 + 1.6 * z3) * u + 0.5, (0.34 + 0.3 * z3) * (0.6 + 0.8 * clamp(0.5 - 0.4 * x3 - 0.5 * h3)), k % 3 ? 'lilac' : 'ink');
        }
        level = 0;
        for (k = 0; k < 44; k++) { var b = k * TURN / 44 + (still ? 0 : now * 0.00025); stamp(c, Math.cos(b) * 30 * u, Math.sin(b) * 30 * u, (k % 4 ? 4.4 : 7) * u + 0.6, 0.85, k % 4 ? 'lilac' : 'ink'); }
      }
    }
    ,
    // Pricing, one small picture to a plan, drawn from its left edge.
    // Your own models: work goes between your computer and your chat and nowhere else.
    own: {
      build: function () { return null; },
      paint: function (c, d, now, u, f) {
        var X = -f.wide / 2 / u + 8, A = X + 6, B = X + 122, k, t = (now / 2600) % 1, go = smooth(Math.sin((t - 0.38) * TURN) * 0.75 + 0.5);
        dots(c, A + 16, 0, B - 16, 0, 13, u, 3, 0.25, 'ink');
        var leg = (t < 0.5 ? t * 2 : t * 2 - 1) * DRAINED;
        var A1 = A + 13, B1 = B - 13, home = leg > 1 ? Math.exp(-(leg - 1) * 7) * clamp((leg - 1) * 30) : 0;
        if (home > 0.02) { stamp(c, (t < 0.5 ? B1 : A1) * u, 0, 38 * u, 0.8 * home, t < 0.5 ? 'mint' : 'lilac'); }
        comet(c, t < 0.5 ? A1 : B1, 0, (A + B) / 2, -14, t < 0.5 ? B1 : A1, 0, leg, u, t < 0.5 ? 'mint' : 'lilac', 0, 60, 0);
        stamp(c, A * u, 0, 44 * u, 0.5 + 0.3 * (1 - go), 'mint'); stamp(c, B * u, 0, 44 * u, 0.5 + 0.3 * go, 'lilac');
        for (k = 0; k < 16; k++) { var a = k * TURN / 16; stamp(c, (A + Math.cos(a) * 11) * u, Math.sin(a) * 11 * u, 3.6 * u + 0.6, 0.85, 'mint'); stamp(c, (B + Math.cos(a) * 11) * u, Math.sin(a) * 11 * u, 3.6 * u + 0.6, 0.85, 'lilac'); }
        stamp(c, A * u, 0, 9 * u, 1, 'ink'); stamp(c, B * u, 0, 9 * u, 1, 'ink');
      }
    },
    // Free: a day's calls as a row of lights, used one by one and filled again.
    free: {
      build: function () { return null; },
      paint: function (c, d, now, u, f) {
        var X = -f.wide / 2 / u + 8, N = 20, t = (now / 9000) % 1, used = clamp(t / 0.8) * N, back = clamp((t - 0.86) / 0.1), k;
        for (k = 0; k < N; k++) {
          // The refill runs along the row, first light to last.
          var gone = clamp(used - k) * (1 - smooth((back * (N + 5) - k) / 5));
          // A used light drops back; the refill brings it forward again.
          level = (-46 * gone + 26 * Math.sin(Math.PI * gone)) * u;
          var glint = still ? 0 : (1 - gone) * Math.pow(Math.max(0, Math.cos(k * 0.3 - now * 0.0019)), 10);
          stamp(c, (X + k * 7.2) * u, 0, 26 * u, 0.2 * (1 - gone) + 0.35 * glint, 'sky');
          if (glint > 0.05) level += 16 * glint * u;
          stamp(c, (X + k * 7.2) * u, level * 0.06, (8 - 2.5 * gone + 2.5 * glint) * u + 0.6, 1 - 0.78 * gone, gone > 0.5 ? 'ink' : 'sky');
          if (gone > 0 && gone < 1) stamp(c, (X + k * 7.2) * u, 0, 30 * u, 0.7 * (1 - gone), 'sky');
          level = 0;
        }
        if (back > 0 && back < 1) stamp(c, (X + N * 3.6) * u, 0, 180 * u, 0.3 * Math.sin(back * Math.PI), 'sky');
      }
    },
    // Credit: tokens leave as replies use them, and a top-up brings them back.
    credit: {
      build: function () { return null; },
      paint: function (c, d, now, u, f) {
        var X = -f.wide / 2 / u + 8, N = 20, t = (now / 11000) % 1, left = N - clamp(t / 0.78) * 14, top = clamp((t - 0.84) / 0.12), k;
        if (top > 0) left = N - 14 + 14 * top;
        for (k = 0; k < N; k++) {
          var here = clamp(left - k);
          var glint = still ? 0 : here * Math.pow(Math.max(0, Math.cos(k * 0.3 - now * 0.0019)), 10);
          stamp(c, (X + k * 7.2) * u, 0, 26 * u, 0.2 * here + 0.35 * glint, 'warm');
          level = (-34 * (1 - here) + 16 * glint) * u;
          stamp(c, (X + k * 7.2) * u, 0, (5 + 2.6 * here + 2.5 * glint) * u + 0.6, 0.2 + 0.75 * here, here > 0.5 ? 'warm' : 'ink');
          level = 0;
        }
        var edge = X + Math.min(N - 1, left) * 7.2, drop = (now / 620) % 1;
        // A token leaves the row and flies past you.
        level = 110 * drop * drop * (top ? 0 : 1) * u;
        if (top === 0) stamp(c, (edge + drop * 26) * u, -drop * 16 * u, (9 - 5 * drop) * u, 0.9 * (1 - drop), 'warm');
        else stamp(c, edge * u, 0, 60 * u, 0.6 * Math.sin(top * Math.PI), 'warm');
      }
    },
    // The closing line: a horizon of light under it, and lights rising off it.
    rise: {
      build: function (r) { var out = []; for (var i = 0; i < 70; i++) out.push([r(), r(), 0.4 + r() * 0.9, r() * TURN, r()]); return out; },
      paint: function (c, d, now, u, f) {
        var W = f.wide / 2, H = f.high / 2, i, k;
        if (f.readAt !== f.wide + '/' + f.high) { f.readAt = f.wide + '/' + f.high; readWords(f, document.querySelectorAll('.final h2, .final .step-name, .final .actions a')); }
        stamp(c, 0, H, Math.min(f.wide * 1.3, 1500), 0.3, 'lilac'); stamp(c, 0, H, Math.min(f.wide * 0.7, 800), 0.26, 'sky');
        // The horizon: the top of a very wide circle, in lights.
        var RAD = Math.max(f.wide * 3, 2400), n = Math.round(f.wide / 9);
        for (k = 0; k <= n; k++) {
          var x = (k / n - 0.5) * 2 * W, y = H - 84 + RAD - Math.sqrt(RAD * RAD - x * x), lit = Math.pow(Math.max(0, Math.cos(k * 0.09 - (still ? 1 : now * 0.0007))), 6);
          stamp(c, x, y, 3.4 + 4 * lit, (0.22 + 0.6 * lit) * (1 - Math.abs(x) / W), lit > 0.4 ? 'ink' : 'sky');
        }
        // The floor below it, coming toward you: rows of lights, wider apart the nearer they are.
        for (i = 0; i < 6; i++) {
          var near = ((i + (still ? 0 : now * 0.00022)) % 6) / 6, reach = 0.16 + 0.84 * near * near, yy = H - 82 + 96 * near * near, cols = 22;
          for (k = -cols; k <= cols; k++) { var fx = k * 74 * reach * 1.5; if (Math.abs(fx) < W) stamp(c, fx, yy + RAD - Math.sqrt(RAD * RAD - fx * fx), 2.6 + 5 * near, 0.95 * Math.sin(Math.PI * Math.min(1, near * 1.15 + 0.06)) * (1 - Math.abs(fx) / W), k % 4 ? 'sky' : 'lilac'); }
        }
        var lift = follow(f, 16);
        for (i = 0; i < d.length; i++) {
          var m = d[i], up = (((m[1] + (still ? 0 : now * 0.00003) * m[2]) % 1) + 1) % 1, edge = Math.min(1, up * 6, (1 - up) * 3);
          var mx0 = (m[0] - 0.5) * 2 * W + Math.sin(now * 0.0004 + m[3]) * 8, my0 = H - 100 - up * (f.high - 110) + lift * 130 * (m[2] - 0.7);
          stamp(c, mx0, my0, 3 + m[2] * 4, clearOf(f, mx0 + W, my0 + H) * (0.16 + 0.3 * (0.5 + 0.5 * Math.sin(now * 0.001 + m[3]))) * edge, m[4] < 0.7 ? 'ink' : m[4] < 0.85 ? 'lilac' : 'sky');
        }
      }
    }
    ,
    // The timeline's small pictures of the rows that are not canvases of their own.
    // NICE: its ball of lights, two orbits, and the models round it, one at a time in touch.
    conduct: {
      build: function (r) { var ball = [], i; for (i = 0; i < 46; i++) { var a = r() * TURN, d = Math.sqrt(r()) * 40; var h = 1 - 2 * r(), w = Math.sqrt(1 - h * h) * 40; ball.push([Math.cos(a) * w, h * 40, r(), r() * TURN, Math.sin(a) * w]); } return ball; },
      paint: function (c, ball, now, u) {
        var k, i, RX = 172, RY = 92, tones = ['lilac', 'sky', 'mint', 'mint', 'lilac', 'sky', 'mint', 'sky'], turn = now / 1500, who = Math.floor(turn) * 3 % 8, part = turn % 1, spin = still ? 0 : now * 0.00006;
        pool(c, u, 0.3, 'lilac');
        for (k = 0; k < 90; k++) { var o = k * TURN / 90; level = Math.sin(o) * 110 * u; stamp(c, Math.cos(o) * RX * u, Math.sin(o) * RY * u, 3 * u + 0.6, 0.22, 'ink'); if (k % 2) stamp(c, Math.cos(o) * RX * 0.56 * u, Math.sin(o) * RY * 0.56 * u, 2.6 * u + 0.6, 0.16, 'ink'); }
        for (i = 0; i < 8; i++) {
          var a = i * TURN / 8 + 0.4 + spin, x = Math.cos(a) * RX, y = Math.sin(a) * RY, hot = i === who ? Math.sin(part * Math.PI) : 0;
          level = Math.sin(a) * 110 * u;
          stamp(c, x * u, y * u, (54 + 60 * hot) * u, 0.45 + 0.5 * hot, tones[i]); stamp(c, x * u, y * u, 13 * u, 1, 'ink');
          if (hot > 0) { dots(c, x * 0.3, y * 0.3, x * 0.9, y * 0.9, 9, u, 4, 0.5 * hot, tones[i]); comet(c, part < 0.5 ? 0 : x, part < 0.5 ? 0 : y, x * 0.5, y * 0.5, part < 0.5 ? x : 0, part < 0.5 ? y : 0, (part < 0.5 ? part * 2 : part * 2 - 1) * DRAINED, u, part < 0.5 ? 'ink' : tones[i]); }
        }
        var bs = Math.sin(now * 0.0005), bc = Math.cos(now * 0.0005);
        for (k = 0; k < ball.length; k++) { level = (ball[k][4] * bc - ball[k][0] * bs) * u; stamp(c, (ball[k][0] * bc + ball[k][4] * bs) * u, ball[k][1] * u, (6 + 8 * ball[k][2]) * u, 0.4 + 0.5 * Math.sin(now * 0.002 + ball[k][3]), k % 3 ? (k % 2 ? 'sky' : 'lilac') : 'rose'); }
        level = 0;
        for (k = 0; k < 44; k++) { var rb = k * TURN / 44; stamp(c, Math.cos(rb) * 46 * u, Math.sin(rb) * 46 * u, 5 * u + 0.6, 0.85, k % 3 ? 'lilac' : 'rose'); }
      }
    },
    // Code: a terminal. A prompt is typed, lines of work come one by one, and the last is a green pass.
    term: {
      build: function (r) { var rows = [], i; for (i = 0; i < 7; i++) rows.push([i ? 1 + Math.floor(r() * 2) : 0, 8 + Math.floor(r() * 16), i === 6 ? 'mint' : i === 3 ? 'rose' : i === 4 ? 'mint' : i ? 'ink' : 'lilac']); return rows; },
      paint: function (c, rows, now, u) {
        var L = -200, R = 200, T = -130, B = 130, t = (now % 9000) / 9000, typed = t * 9.4, fade = still ? 1 : clamp((1 - t) * 14), i, k;
        if (still) typed = 9;
        pool(c, u, 0.24, 'lilac');
        dots(c, L, T, R, T, 50, u, 3.8, 0.72, 'lilac'); dots(c, L, B, R, B, 50, u, 3.8, 0.72, 'lilac'); dots(c, L, T, L, B, 32, u, 3.8, 0.72, 'lilac'); dots(c, R, T, R, B, 32, u, 3.8, 0.72, 'lilac');
        dots(c, L, T + 30, R, T + 30, 50, u, 2.2, 0.2, 'lilac');
        stamp(c, (L + 20) * u, (T + 15) * u, 9 * u, 0.7, 'rose'); stamp(c, (L + 38) * u, (T + 15) * u, 9 * u, 0.7, 'warm'); stamp(c, (L + 56) * u, (T + 15) * u, 9 * u, 0.7, 'mint');
        for (i = 0; i < rows.length; i++) {
          var row = rows[i], y = T + 58 + i * 29, got = clamp(typed - i * 1.2), n = Math.round(row[1] * got), x0 = L + 30 + row[0] * 22;
          if (i === 0) stamp(c, (L + 22) * u, y * u, 9 * u, 0.9 * fade, 'lilac');
          for (k = 0; k < n; k++) stamp(c, (x0 + k * 13) * u, y * u, 10 * u + 0.6, fade, row[2]);
          if (got > 0 && got < 1) { stamp(c, (x0 + n * 13) * u, y * u, 34 * u, 0.7, row[2]); stamp(c, (x0 + n * 13) * u, y * u, 12 * u, 1, 'ink'); }
          if (i === 6 && got >= 1) stamp(c, (x0 + row[1] * 13 + 30) * u, y * u, (26 + 20 * Math.sin(now * 0.004)) * u, 0.7 * fade, 'mint');
        }
      }
    },
    // The four questions about the license, each a small drawing in light.
    // At work: a sheet of light comes up out of a case, and goes back.
    'ask-work': {
      build: function () { return { box: trace([[-15, -5], [15, -5], [17, -3], [17, 12], [15, 14], [-15, 14], [-17, 12], [-17, -3], [-15, -5]], 2.9), belt: trace([[-14, 4], [-4, 4]], 2.5).concat(trace([[4, 4], [14, 4]], 2.5)), sheet: trace([[-8, 6], [-8, -14], [8, -14], [8, 6]], 2.7), text: trace([[-4, -9.5], [4, -9.5]], 2.7), grip: trace([[-6, -7.5], [-6, -10], [-4.5, -12], [4.5, -12], [6, -10], [6, -7.5]], 2.3) }; },
      paint: function (c, d, now, u) {
        var t = now % 7000, up = settle(t - 800, 950) * (1 - smooth((t - 5400) / 700));
        aura(c, 0, 2, 62, u, 0.34 + 0.12 * up, 'warm'); aura(c, 0, -9, 30, u, 0.45 * up, 'ink');
        lit(c, d.box, u, 0.95, 'warm', nudge === undefined ? lap(t, 2300, 2000) : nudge); lit(c, d.belt, u, 0.6, 'warm');
        // The handle folds down out of the sheet's way, and stands again after.
        var stand = 1 - smooth((t - 480) / 340) + smooth((t - 6060) / 420);
        lit(c, d.grip.map(function (p) { return [p[0], -5 + (p[1] + 5) * stand]; }), u, 0.95 * smooth(stand * 1.6), 'warm');
        // Only the part of the sheet above the case shows.
        [d.sheet, d.text].forEach(function (pts) { pts.forEach(function (p) { var y = p[1] + 17 * (1 - up) + 1.2, on = clamp((-6 - y) / 2); if (on) lit(c, [[p[0], y]], u, on, 'ink'); }); });
        level = 8 * u; aura(c, 0, 4, 11 + 4 * up, u, 0.9, 'warm'); aura(c, 0, 4, 4.6, u, 1, 'ink'); level = 0;
      }
    },
    // What you owe: a short receipt is written, and ticked.
    'ask-owe': {
      build: function () { return { slip: trace([[-12, -16], [12, -16], [12, 15], [8, 12], [4, 15], [0, 12], [-4, 15], [-8, 12], [-12, 15], [-12, -16]], 2.8), rows: [trace([[-6, -9], [6, -9]], 2.4), trace([[-6, -3.5], [6, -3.5]], 2.4), trace([[-5.5, 4], [-1.5, 7.5], [6, 1]], 1.8)] }; },
      paint: function (c, d, now, u) {
        var t = now % 7500, out = 1 - smooth((t - 6500) / 700), done = swell(t - 3000, 160, 900);
        aura(c, 0, 0, 62, u, 0.32 + 0.22 * done, 'mint');
        lit(c, d.slip, u, 0.85, 'mint', nudge === undefined ? lap(t, 3100, 1900) : nudge);
        level = 4 * u;
        d.rows.forEach(function (row, i) {
          var got = clamp((t - 600 - i * 800) / 700) * row.length, n = Math.floor(got);
          lit(c, row.slice(0, n), u, out, i < 2 ? 'ink' : 'mint');
          if (n > 0 && n < row.length) { aura(c, row[n][0], row[n][1], 15, u, 0.8, 'mint'); aura(c, row[n][0], row[n][1], 5, u, 1, 'ink'); }
        });
        aura(c, 0, 4, 30, u, 0.75 * done, 'mint'); level = 0;
      }
    },
    // The name: a tag swings from its hole, and a glint crosses it.
    'ask-name': {
      build: function () { return { tag: trace([[-14, -13], [-2, -14], [15, 3], [3, 15], [-14, -2], [-14, -13]], 2.8), hole: ring(-8, -8, 2.6, 7), rows: trace([[-1, 2], [4, -3]], 2.4).concat(trace([[3, 6], [8, 1]], 2.4)) }; },
      paint: function (c, d, now, u) {
        // Flicked, it swings and comes to rest, then is flicked the other way.
        var t = now % 5600, by = (now % 11200 < 5600 ? 0.42 : -0.34) * smooth(t / 260) * Math.exp(-t / 1250) * Math.sin(t * 0.0056), at = function (pts) { return turned(pts, -8, -8, by); };
        aura(c, 1, 1, 62, u, 0.4, 'lilac');
        lit(c, at(d.tag), u, 0.95, 'lilac', nudge === undefined ? lap(t, 3000, 1800) : nudge); level = 4 * u; lit(c, at(d.rows), u, 0.75, 'ink'); level = 0;
        aura(c, -8, -8, 17 + 3 * Math.sin(now * 0.0025), u, 0.8, 'lilac'); lit(c, d.hole, u, 0.9, 'ink');
      }
    },
    // Keys: a key turns, and three lights cover what it guards.
    'ask-keys': {
      build: function () { return { bow: ring(-7, 5, 7, 16), stem: trace([[-2, 0], [12, -14]], 2.6).concat(trace([[8, -10], [12, -6]], 2.4).slice(1), trace([[4, -6], [7.5, -2.5]], 2.4).slice(1)) }; },
      paint: function (c, d, now, u) {
        // Turned in its lock: a slow start, a click past the stop, and back at the end.
        var t = now % 7000, go = (0.12 * smooth((t - 600) / 420) + 0.88 * settle(t - 1020, 380)) * (1 - smooth((t - 5700) / 520)), by = -0.48 * go;
        aura(c, -2, 0, 62, u, 0.36, 'sky'); aura(c, -7, 5, 24, u, 0.4 + 0.3 * go, 'sky');
        // The click, at the bit.
        var click = swell(t - 1190, 60, 320), tip = turned([[10, -9]], -7, 5, by)[0]; aura(c, tip[0], tip[1], 24, u, 0.9 * click, 'sky'); aura(c, tip[0], tip[1], 8, u, click, 'ink');
        lit(c, turned(d.bow, -7, 5, by), u, 0.95, 'sky', nudge === undefined ? lap(t, 1250, 1000) : nudge); lit(c, turned(d.stem, -7, 5, by), u, 0.95, 'sky');
        aura(c, -7, 5, 5, u, 0.9, 'ink');
        level = 5 * u; for (var k = 0; k < 3; k++) { var on = smooth((t - 1700 - k * 300) / 260) * (1 - smooth((t - 5400) / 500)), pop = swell(t - 1700 - k * 300, 140, 500); aura(c, 5 + k * 5.4, 12, 10 + 9 * pop, u, 0.85 * on, 'sky'); aura(c, 5 + k * 5.4, 12, 4.4, u, on, 'ink'); }
      }
    },
    // The five reasons, drawn the same way.
    // Check it: under a lens, a bit of code is read, a mark at a time.
    'why-check': {
      build: function () { return { lens: ring(-3, -3, 12.5, 28), grip: trace([[7.5, 7.5], [15, 15]], 2.4), code: [trace([[-7, -7], [-11, -3], [-7, 1]], 1.9), trace([[-4.5, 2.5], [-1.5, -8.5]], 2.2), trace([[1, -7], [5, -3], [1, 1]], 1.9)] }; },
      paint: function (c, d, now, u) {
        var t = now % 5600, by = 0.07 * Math.sin(now * 0.0011), at = function (pts) { return turned(pts, 15, 15, by); };
        aura(c, 0, 0, 62, u, 0.34, 'sky'); aura(c, -3, -3, 34, u, 0.42, 'sky');
        lit(c, at(d.lens), u, 0.95, 'sky', nudge === undefined ? lap(t, 2500, 1700) : nudge); lit(c, at(d.grip), u, 0.95, 'sky');
        level = -3 * u;
        d.code.forEach(function (pts, i) {
          var on = still ? 1 : smooth((t - 700 - i * 650) / 300) * (1 - smooth((t - 4700) / 600)), pop = swell(t - 700 - i * 650, 160, 500);
          if (!still) aura(c, -7.5 + i * 4.7, -3, 18, u, 0.7 * pop, 'sky');
          lit(c, at(pts), u, 0.4 + 0.6 * on, on > 0.5 ? 'ink' : 'sky');
        });
        level = 0;
      }
    },
    // More eyes: an eye looks one way, then the other, and blinks.
    'why-eyes': {
      build: function () { var lid = [], k; for (k = 0; k <= 14; k++) lid.push([-17 + 34 * k / 14, Math.pow(Math.sin(Math.PI * k / 14), 0.85) * 11]); return { lid: lid, iris: ring(0, 0, 5, 12) }; },
      paint: function (c, d, now, u) {
        var t = now % 8000, dart = function (from) { return smooth((t - from) / 190); }, look = 4.8 * dart(900) - 1.6 * dart(1900) - 8 * dart(3050) + 1.4 * dart(4300) + 3.4 * dart(5500), up = -1.2 * dart(1900) + 1.2 * dart(3050), shut = 0, wide, spark = nudge === undefined ? lap(t, 3700, 1800) : nudge;
        // It darts from one thing to the next, as eyes do, and blinks on the long look across.
        [2960, 6500, 6880].forEach(function (at) { shut = Math.max(shut, smooth((t - at) / 90) * (1 - smooth((t - at - 120) / 170))); });
        wide = 1 - 0.94 * shut;
        aura(c, 0, 0, 62, u, 0.34, 'rose'); aura(c, look, up, 24, u, 0.6 * wide, 'rose');
        // Both lids as one run of lights, so the spark goes all the way round.
        lit(c, d.lid.map(function (p) { return [p[0], -p[1] * wide]; }).concat(d.lid.slice(1, -1).reverse().map(function (p) { return [p[0], p[1] * wide]; })), u, 0.95, 'rose', spark);
        level = 3.5 * u;
        lit(c, d.iris.map(function (p) { return [p[0] + look, p[1] * wide + up]; }), u, 0.85 * wide, 'ink');
        aura(c, look, up, 9, u, 0.9 * wide, 'rose'); aura(c, look, up, 4.6, u, wide, 'ink');
        // The light it sees by stays put as it looks about.
        aura(c, look * 0.72 - 2.2, up * 0.72 - 2.4, 4.2, u, 0.95 * wide, 'ink'); level = 0;
      }
    },
    // No lock-in: a padlock springs open, and stays open a good while.
    'why-free': {
      build: function () { var bow = [], k; for (k = 0; k <= 8; k++) bow.push([-Math.cos(Math.PI * k / 8) * 7.5, -7 - Math.sin(Math.PI * k / 8) * 7.5]); return { box: trace([[-12, -1], [12, -1], [14, 1], [14, 13], [12, 15], [-12, 15], [-14, 13], [-14, 1], [-12, -1]], 2.8), bow: trace([[-7.5, -2], [-7.5, -7]], 2.6).slice(0, -1).concat(bow, trace([[7.5, -7], [7.5, -2]], 2.6).slice(1)) }; },
      paint: function (c, d, now, u) {
        var t = now % 7500, open = settle(t - 1000, 420) * (1 - smooth((t - 6600) / 260)), pop = swell(t - 1000, 110, 800), shut = swell(t - 6840, 60, 160), dip = 1.1 * swell(t - 1000, 70, 130) + 1.3 * shut, down = function (p) { return [p[0], p[1] + dip]; };
        aura(c, 0, 3, 62, u, 0.32 + 0.25 * pop, 'mint');
        // It lifts, then swings on its left leg.
        lit(c, turned(d.bow, -7.5, -2, -0.5 * open).map(function (p) { return [p[0], p[1] - 1.5 * open + dip]; }), u, 0.95, 'mint');
        lit(c, d.box.map(down), u, 0.95, 'mint', nudge === undefined ? lap(t, 1300, 1900) : nudge);
        level = 4 * u; aura(c, 0, 6 + dip, 15 + 18 * pop, u, 0.85, 'mint'); lit(c, [[0, 5], [0, 7.6], [0, 10.2]].map(down), u, 0.9, 'ink'); level = 0;
        // Sparks jump from the catch as it goes.
        var fly = clamp((t - 1040) / 620);
        if (fly > 0 && fly < 1 && !still) for (var k = 0; k < 6; k++) { var fa = -1.05 + k * 0.42, fd = [13, 8, 16, 10, 14, 7][k] * (1 - Math.pow(1 - fly, 2)); aura(c, 7.5 + Math.sin(fa) * fd, -3 - Math.cos(fa) * fd * 0.8 + 6 * fly * fly, 4.6 * (1 - 0.5 * fly), u, 1 - fly, k % 2 ? 'ink' : 'mint'); }
      }
    },
    // Improves in the open: a fix leaves its branch and joins the main line, which glows.
    'why-merge': {
      build: function () { var arm = [], k, q; for (k = 1; k < 9; k++) { q = k / 9; arm.push([8 - 17 * q * q, -4.5 + 8.5 * q * q * (3 - 2 * q)]); } return { top: ring(-9, -12, 3.6, 9), foot: ring(-9, 12, 3.6, 9), side: ring(12, -5, 3.6, 9), line: trace([[-9, -7], [-9, 7]], 2.5), arm: arm }; },
      paint: function (c, d, now, u) {
        var t = now % 5200, go = clamp((t - 700) / 1300), home = swell(t - 1950, 160, 900), at = smooth(go) * (d.arm.length - 1), i = Math.floor(at), p = d.arm[i], q = d.arm[Math.min(i + 1, d.arm.length - 1)], x = p[0] + (q[0] - p[0]) * (at - i), y = p[1] + (q[1] - p[1]) * (at - i);
        aura(c, 0, 0, 62, u, 0.34 + 0.2 * home, 'lilac');
        lit(c, d.line, u, 0.95, 'lilac');
        // The branch turns green behind the fix, and fades back.
        d.arm.forEach(function (p, n) { var green = smooth((at - n + 1) / 1.5) * (1 - smooth((t - 2700) / 1100)) * (go > 0 ? 1 : 0); lit(c, [p], u, 0.7 * (1 - green), 'lilac'); lit(c, [p], u, 0.95 * green, 'mint'); });
        lit(c, d.top, u, 0.95, 'lilac', nudge === undefined ? lap(t, 2700, 700) : nudge); lit(c, d.foot, u, 0.95, 'lilac', nudge === undefined ? lap(t, 2500, 900) : nudge); lit(c, d.side, u, 0.95, 'mint', nudge === undefined ? lap(t, 0, 800) : nudge);
        aura(c, 12, -5, 12 + 12 * swell(t - 300, 200, 500), u, 0.8, 'mint');
        if (go > 0 && go < 1) { aura(c, x, y, 17, u, 0.9, 'mint'); aura(c, x, y, 5.5, u, 1, 'ink'); }
        // It runs down the main line and lands at its foot.
        var down = clamp((t - 2000) / 600); if (down > 0 && down < 1) { aura(c, -9, 4 + 8 * down, 15, u, 0.9, 'mint'); aura(c, -9, 4 + 8 * down, 5, u, 1, 'ink'); }
        // Then the main line's own work comes down it, all the way.
        var own = clamp((t - 3300) / 1000), oy = -12 + 24 * smooth(own);
        if (own > 0 && own < 1) { aura(c, -9, oy, 15, u, 0.9, 'lilac'); aura(c, -9, oy, 5, u, 1, 'ink'); }
        aura(c, -9, 12, 10 + 16 * swell(t - 2550, 160, 900), u, 0.85, 'mint'); aura(c, -9, 12, 26, u, 0.8 * swell(t - 4250, 140, 500), 'lilac'); aura(c, -9, -12, 9 + 10 * swell(t - 3050, 200, 450), u, 0.7, 'lilac');
      }
    },
    // Your choice: three sliders, each moved to where you like it.
    'why-pick': {
      build: function () { return [-10, 0, 10].map(function (y) { return trace([[-16, y], [16, y]], 2.9); }); },
      paint: function (c, d, now, u) {
        var t = now % 9000, set = [[-8, 9, 1], [7, -5, -11], [-2, -11, 8]];
        aura(c, 0, 0, 62, u, 0.32, 'warm');
        d.forEach(function (row, i) {
          var s = set[i], y = row[0][1], x = s[0], moving = 0;
          // Moved one at a time, each a little past its mark and back to it.
          [700, 3700, 6700].forEach(function (from, m) { var at = t - from - i * 520; x += (s[(m + 1) % 3] - s[m]) * settle(at, 560); moving = Math.max(moving, swell(at, 160, 260)); });
          row.forEach(function (p) { if (Math.abs(p[0] - x) > 4.4) lit(c, [p], u, p[0] < x ? 0.95 : 0.4, 'warm'); });
          level = (3 + 6 * moving) * u;
          aura(c, x, y, 13 + 7 * Math.max(moving, nudge === undefined ? 0 : swell(nudge * 1500 - i * 200, 160, 350)), u, 0.9, 'warm'); lit(c, ring(x, y, 3, 8), u, 0.9, 'warm'); aura(c, x, y, 4.6, u, 1, 'ink'); level = 0;
        });
      }
    },
    // Free on your own models: the first price's picture, centred and drawn to this frame.
    mine: {
      build: function () { return null; },
      paint: function (c, d, now, u) { var s = u * 3; pool(c, u, 0.22, 'mint'); DRAW.own.paint(c, d, now, s, { wide: 144 * s }); }
    }
  };
  function clamp(n) { return n < 0 ? 0 : n > 1 ? 1 : n; }
  // An app's logo. A dark shadow under it lifts it off the glow; the colored one is its light.
  function logoAt(c, i, x, y, lg, hue, on, ratio, alpha) {
    c.shadowColor = 'rgba(0, 0, 0, 0.7)'; c.shadowBlur = 3 * ratio; c.shadowOffsetY = 1.5 * ratio;
    c.globalAlpha = (0.9 + 0.1 * on) * alpha; c.drawImage(logos, i * 96 + 2, 2, 92, 92, x - lg / 2, y - lg / 2, lg, lg);
    c.shadowOffsetY = 0; c.shadowColor = PAINT[hue]; c.shadowBlur = (9 + 14 * on) * ratio;
    c.globalAlpha = (0.35 + 0.4 * on) * alpha; c.drawImage(logos, i * 96 + 2, 2, 92, 92, x - lg / 2, y - lg / 2, lg, lg);
    c.shadowBlur = 0; c.shadowColor = 'transparent';
  }
  // The apps' names in the list: the one the picture is working with carries a class while it works.
  function nameApp(f, hot) {
    if (f.hot === hot) return;
    // The list may stand twice, end to end: the name lights in both.
    if (!f.names) f.names = [].map.call(document.querySelectorAll('[data-apps]'), function (ul) { return ul.children; });
    f.names.forEach(function (li) {
      if (li[f.hot]) li[f.hot].classList.remove('at-work');
      if (li[hot]) li[hot].classList.add('at-work');
    });
    f.hot = hot;
  }
  // The names run past on one line: the list and a copy of it, which screen readers skip.
  (function () {
    var list = document.querySelector('[data-apps]');
    if (!list || still) return;
    var run = document.createElement('div'), track = document.createElement('div'), copy = list.cloneNode(true);
    run.className = 'apps-run'; track.className = 'apps-track';
    copy.setAttribute('aria-hidden', 'true');
    list.parentNode.insertBefore(run, list);
    run.appendChild(track); track.appendChild(list); track.appendChild(copy);
    run.addEventListener('click', function () { run.classList.toggle('rest'); });
  })();
  // ── Themes: the app's own voice-screen centerpieces, one at a time.
  // Each fades in, listens, thinks and speaks, then gives way to the next.
  // A press on a name shows that one and stops the stepping.
  (function () {
    var stage = document.querySelector('[data-themes]');
    if (!stage || typeof ThemeCores === 'undefined') return;
    var chips = [].slice.call(document.querySelectorAll('[data-theme-pick]'));
    var at = -1, picked = false, shown = false, since = 0, timer = 0, raf = 0;
    function show(n) {
      at = n; since = performance.now();
      var id = chips[n].getAttribute('data-theme-pick');
      chips.forEach(function (c, k) { c.setAttribute('aria-pressed', k === n ? 'true' : 'false'); });
      var put = function () {
        // Another name may have been pressed during the fade: the last one wins.
        id = chips[at].getAttribute('data-theme-pick');
        stage.setAttribute('data-theme', id);
        // The page allows no style attributes in markup, so each is set through the DOM.
        stage.innerHTML = ThemeCores.html(id).replace(/ style="([^"]*)"/g, ' data-s="$1"');
        [].forEach.call(stage.querySelectorAll('[data-s]'), function (el) {
          el.getAttribute('data-s').split(';').forEach(function (pair) { var cut = pair.indexOf(':'); if (cut > 0) el.style.setProperty(pair.slice(0, cut).trim(), pair.slice(cut + 1).trim()); });
          el.removeAttribute('data-s');
        });
        if (!still && stage.animate) stage.animate({ opacity: [0, 1], scale: [0.86, 1] }, { duration: 1100, easing: 'cubic-bezier(.16,.8,.24,1)' });
      };
      if (!still && stage.firstChild && stage.animate) stage.animate({ opacity: [1, 0], scale: [1, 1.1] }, { duration: 420, easing: 'cubic-bezier(.4,0,.8,1)', fill: 'forwards' }).onfinish = function () { stage.getAnimations().forEach(function (a) { a.cancel(); }); put(); };
      else put();
    }
    // One turn of talk: quiet, the user speaks, it thinks, it answers.
    function voice(now) {
      raf = 0;
      if (!shown) return;
      var t = (now - since) / 1000, state = t < 1 ? 'idle' : t < 2.8 ? 'listening' : t < 4 ? 'streaming' : t < 7 ? 'speaking' : 'idle';
      var loud = state === 'listening' || state === 'speaking' ? clamp(0.42 + 0.3 * Math.sin(t * 9.1) + 0.2 * Math.sin(t * 23.7 + 1) + 0.12 * Math.sin(t * 4.3)) : 0;
      if (stage.getAttribute('data-jv-state') !== state) stage.setAttribute('data-jv-state', state);
      stage.style.setProperty('--jv-vol', loud.toFixed(3));
      if (!picked && t > 7.8) show((at + 1) % chips.length);
      else if (picked && t > 8.6) since = now;
      raf = requestAnimationFrame(voice);
    }
    chips.forEach(function (c, n) { c.addEventListener('click', function () { picked = true; show(n); }); });
    // Scrolling through the flight steps through the themes, until someone picks one.
    stage.step = function (by) { if (!picked) show((at + by + chips.length) % chips.length); };
    show(0);
    if (still) { stage.setAttribute('data-jv-state', 'idle'); return; }
    if ('IntersectionObserver' in window) new IntersectionObserver(function (es) {
      shown = es[0].isIntersecting;
      if (shown && !raf) { since = performance.now(); raf = requestAnimationFrame(voice); }
    }, { rootMargin: '80px' }).observe(stage);
    else { shown = true; raf = requestAnimationFrame(voice); }
  })();

  // ── The code window: style.css plays it through; it holds a while on the
  // green line, its words fade, and it plays again, only while on screen.
  (function () {
    var term = document.querySelector('.term'), lines = term && term.querySelector('.term-lines'), last = lines && lines.querySelector('.t-ok');
    if (!last || still || !lines.animate || !term.getAnimations || !('IntersectionObserver' in window)) return;
    var here = false, held = false, wound = -1e4;
    function again() {
      if (!here || !held) return;
      held = false;
      lines.animate({ opacity: [1, 0] }, { duration: 480, easing: 'ease-in' }).onfinish = function () {
        wound = performance.now();
        term.getAnimations({ subtree: true }).forEach(function (a) { if (a.animationName) { a.currentTime = 0; a.play(); } });
      };
    }
    // Winding back fires the end event too, at once; only the real end counts.
    last.addEventListener('animationend', function (e) { if (e.target === last && !e.pseudoElement && performance.now() - wound > 1000) setTimeout(function () { held = true; again(); }, 4600); });
    new IntersectionObserver(function (e) { here = e[e.length - 1].intersectionRatio >= 0.4; again(); }, { threshold: [0, 0.4] }).observe(term);
  })();

  // The apps' own logos, one sheet, for the tags in the apps picture.
  var logos = new Image(), logosIn = false;
  logos.onload = function () { logosIn = true; if (still) pics.forEach(function (f) { if (f.wide) drawPic(f, 4200); }); };
  logos.src = '/assets/app-logos-2.svg';
  var pics = [];
  document.querySelectorAll('.pic[data-kind]').forEach(function (canvas, n) {
    var kind = DRAW[canvas.dataset.kind], f = kind && field(canvas, canvas.dataset.kind !== 'rise');
    if (!f) return;
    canvas = f.canvas;
    f.kind = kind; f.data = kind.build(seeded(20261230 + n)); f.soft = canvas.dataset.kind === 'rise'; f.small = canvas.classList.contains('pic-small') || canvas.classList.contains('pic-ask'); f.mini = canvas.classList.contains('pic-mini'); f.ask = canvas.classList.contains('pic-ask'); f.wait = 0; f.poke = 1;
    // Point at a reason or a question, and a spark runs round its picture.
    if (f.ask && !still) canvas.parentNode.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse' && f.poke >= 1 && f.up >= 1) f.poke = 0; });
    pics.push(f);
  });
  // `now` is the time since its last frame; held still, the moment to show.
  function drawPic(f, now) {
    var dt = now;
    begin(f);
    // Each picture keeps its own time, which runs only while it is on screen:
    // its story starts when you reach it and waits when you scroll away.
    drawn = 1; nudge = undefined;
    if (f.ask && !still) {
      // The small ones are traced first, each when its turn comes, and only then begin.
      if (f.met && f.wait > 0) { f.wait -= now; veil = 0; now = 0; } else { if (f.met) { if (f.up >= 1) f.clock += now; f.up = Math.min(1, f.up + now / 900); } veil = smooth(f.up * 3); }
      drawn = f.up; if (f.poke < 1) { f.poke += now / 1500; if (f.poke < 1) nudge = f.poke; }
      now = f.clock;
    } else if (!still) { enter(f, now); if (f.met) f.clock += now; now = f.clock; }
    f.ctx.translate(f.wide / 2, f.high / 2); tiny = !!f.mini;
    var u = f.small ? f.high / 64 : Math.min(f.wide / 480, f.high / 320), pass = follow(f, dt), idle = still ? 0 : Math.sin(f.clock * 0.00045);
    // Coming in it leans back, in the middle it faces you, and going out it leans the other way.
    if (f.ask) cam = look(0, 0, 170 * u, pass * 0.24 + glance.y * 0.08, -pass * 0.6 + glance.x * 0.26 + idle * 0.2);
    else if (f.small) cam = look(-f.wide / 2 + 80 * u, 0, 230 * u, 0, -pass * 0.9 + glance.x * 0.2 + idle * 0.12);
    else if (!f.soft) cam = look(0, 0, 760 * u, pass * (f.kind.lean ? f.kind.lean[pass < 0 ? 1 : 0] : 0.6) + glance.y * 0.07, glance.x * 0.17 + idle * 0.06 - pass * 0.1, -Math.abs(pass) * (f.kind.back || 60) * u - (still ? 0 : (1 - arrive(f.up)) * 420 * u));
    level = 0;
    f.kind.paint(f.ctx, f.data, now, u, f);
    cam = null; level = 0; veil = 1; drawn = 1; nudge = undefined;
  }

  // ── One clock for both pictures ──────────────────────────────────────
  // They run only while on screen with the tab in front.
  // The windows of text and the themes' stage are parts of the page, not canvases: the browser
  // turns those. Through the middle of the screen they stand square, so their words stay sharp.
  var slabs = [];
  if (!still) [['.term', 13, 0.5], ['.log', 11, -0.7], ['.themes-stage', 26, 0.25]].forEach(function (s) {
    var el = document.querySelector(s[0]);
    if (el) slabs.push({ canvas: el, el: el, lean: s[1], side: s[2], seen: !('IntersectionObserver' in window), top: 0, high: 0 });
  });
  function tip(f, dt) {
    var p = follow(f, dt), far = Math.max(0, Math.abs(p) - 0.14) / 0.86 * (p < 0 ? -1 : 1), by = (far * f.lean).toFixed(2);
    if (by === f.by) return;
    f.by = by;
    f.el.style.setProperty('--sheen', (50 - far * 90).toFixed(1) + '%');
    f.el.style.rotate = +by ? '1 ' + f.side + ' 0 ' + by + 'deg' : 'none';
  }
  // The pictures' places on the page, read again whenever the page grows or shrinks.
  function survey() {
    tall = window.innerHeight; pageAt = window.scrollY;
    [forge, map].concat(pics, slabs).forEach(function (f) {
      if (!f) return;
      var top = 0, el;
      if (f.el) { for (el = f.el; el; el = el.offsetParent) top += el.offsetTop; f.top = top; f.high = f.el.offsetHeight; }
      else f.top = f.canvas.getBoundingClientRect().top + pageAt;
    });
  }
  if ('ResizeObserver' in window) new ResizeObserver(survey).observe(document.body);
  // While the flight runs it draws the large pictures, and these rest. The small ones go on.
  function flown(f) { return document.documentElement.classList.contains('flight') && !f.mini && !f.small; }
  var frame = 0, last = 0;
  function run(now) {
    frame = 0;
    if (document.hidden) { last = 0; return; }
    var dt = last ? Math.min(50, now - last) : 16, any = false;
    last = now;
    pageAt = window.scrollY;
    glance.x += (glance.tx - glance.x) * (1 - Math.exp(-dt / 260)); glance.y += (glance.ty - glance.y) * (1 - Math.exp(-dt / 260));
    if (forge && forge.seen && forge.wide && !flown(forge)) { drawForge(now, dt); any = true; }
    if (map && map.seen && map.wide && !flown(map)) { drawMap(now, dt); any = true; }
    pics.forEach(function (f) { if (f.seen && f.wide && !flown(f)) { drawPic(f, dt); any = true; } });
    slabs.forEach(function (f) { if (f.seen && !flown(f)) { tip(f, dt); any = true; } });
    if (any) frame = requestAnimationFrame(run); else last = 0;
  }
  function wake() { if (!still && !frame) { last = 0; frame = requestAnimationFrame(run); } }
  function place() {
    placeForge(); placeMap(); pics.forEach(fit);
    // A canvas is wiped when it is sized, so every picture is drawn once here, on screen or not.
    if (!still) { var t0 = performance.now(); pics.forEach(function (f) { if (f.wide && !flown(f)) drawPic(f, 0); }); if (map && map.wide && !flown(map)) drawMap(t0, 0); return wake(); }
    // Held still: both pictures at rest.
    if (forge && forge.wide) { for (var t = 0; t < 7; t++) post(4000, 300 + t * 260); drawForge(4000, 0); }
    if (map && map.wide) drawMap(4000, 0);
    pics.forEach(function (f) { if (f.wide) drawPic(f, 4200); });
  }
  place(); survey();
  // A phone's bar sliding away counts as a resize. Nothing is redrawn unless a picture changed size.
  window.addEventListener('resize', function () {
    survey();
    var changed = [forge, map].concat(pics).some(function (f) {
      if (!f) return false;
      var box = f.canvas.getBoundingClientRect();
      return Math.abs(box.width - (f.wide || 0)) > 0.5 || Math.abs(box.height - (f.high || 0)) > 0.5;
    });
    if (changed) place(); else wake();
  });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(place);
  // Small pictures that arrive together come up one after another, in the order they're read:
  // the browser doesn't promise to report them in that order, so they're gathered and sorted.
  var turnAt = 0, arrived = [];
  function queue(f) {
    f.wait = 1e6;
    if (arrived.push(f) > 1) return;
    setTimeout(function () {
      var at = performance.now();
      arrived.sort(function (a, b) { return pics.indexOf(a) - pics.indexOf(b); }).forEach(function (one) { turnAt = Math.max(at, turnAt + 260); one.wait = turnAt - at; });
      arrived = [];
    }, 40);
  }
  if ('IntersectionObserver' in window) {
    [forge, map].concat(pics).forEach(function (f) {
      if (f) new IntersectionObserver(function (e) { f.seen = e[0].isIntersecting; wake(); }, { rootMargin: '80px' }).observe(f.canvas);
      if (f && f !== forge) { var meet = new IntersectionObserver(function (e) { if (!e[0].isIntersecting) return; f.met = true; if (f.ask) queue(f); meet.disconnect(); wake(); }, { threshold: 0.4 }); meet.observe(f.canvas); }
    });
  }
  if ('IntersectionObserver' in window) slabs.forEach(function (f) { new IntersectionObserver(function (e) { f.seen = e[0].isIntersecting; wake(); }, { rootMargin: '80px' }).observe(f.el); });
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

  var timers = [], faded = [];
  function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
  function clear() {
    timers.forEach(clearTimeout); timers = [];
    [askEl, stepsEl].forEach(function (el) { if (el.getAnimations) el.getAnimations().forEach(function (a) { a.cancel(); }); });
    faded = [];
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
    // The oldest line goes when a fifth comes, and the rest ease up into its place.
    var top = stepsEl.lastElementChild && stepsEl.lastElementChild.getBoundingClientRect().top, kept = stepsEl.lastElementChild;
    stepsEl.appendChild(li);
    while (stepsEl.children.length > 4 || (stepsEl.children.length > 1 && stepsEl.scrollHeight > stepsEl.clientHeight + 1)) stepsEl.removeChild(stepsEl.firstChild);
    var by = kept ? top - kept.getBoundingClientRect().top : 0;
    if (Math.abs(by) > 1 && stepsEl.animate) stepsEl.animate({ transform: ['translateY(' + by + 'px)', 'none'] }, { duration: 420, easing: 'cubic-bezier(.2,.7,.2,1)' });
  }

  function typeAsk(value, done) {
    var n = 0;
    askEl.textContent = '';
    askEl.classList.add('caret');
    (function step() {
      n += 2;
      askEl.textContent = value.slice(0, n);
      // Typed as people type: a breath after a comma.
      if (n < value.length) later(step, /[,.]/.test(value.slice(n - 2, n)) ? 190 : 24);
      else { askEl.classList.remove('caret'); done(); }
    })();
  }

  var scene = 0, running = false, seen = true;
  // Both fades are held on to until clear() undoes them. An older Chrome forgets a finished one that nothing holds,
  // and the words would never come back.
  function hush() { [askEl, stepsEl].forEach(function (el) { if (el.animate) faded.push(el.animate({ opacity: [1, 0] }, { duration: 380, easing: 'ease-in', fill: 'forwards' })); }); }
  function play() {
    var s = SCENES[scene];
    clear();
    stepsEl.textContent = '';
    typeAsk(s.ask, function () {
      beat();
      var t = 500;
      s.steps.forEach(function (st) {
        var id = st.to || st.from;
        later(function () {
          // A model lights when work reaches it, or as it sends its own back.
          if (st.to) send(null, id, 850);
          else { light(id, true); send(id, null, 850); }
        }, t);
        later(function () {
          if (st.from) beat(); else light(id, true);
          addLine(st.to ? 'To ' + NAMES[id] : 'From ' + NAMES[id], st.text);
        }, t + 850);
        later(function () { light(id, false); }, t + (st.to ? 1900 : 1200));
        t += 1350;
      });
      later(function () { addLine('To you', s.done, true); beat(); }, t + 200);
      // The old words fade before the next ask is typed.
      later(hush, t + 3900);
      later(function () { scene = (scene + 1) % SCENES.length; play(); }, t + 4320);
    });
  }

  // The scenes wait for you: the log stands empty with its caret until the map
  // is properly on screen and has come up from dark, then the first begins.
  // Scrolled away, they stop; back again, the old words fade and the scene
  // starts over.
  var begun = false;
  askEl.textContent = ''; stepsEl.textContent = ''; askEl.classList.add('caret');
  function start() {
    if (running || !seen || document.hidden) return;
    running = true;
    if (begun) { hush(); later(play, 420); } else later(play, 700);
    begun = true;
  }
  function stop() { if (running) { running = false; clear(); } }
  if ('IntersectionObserver' in window) {
    seen = false;
    new IntersectionObserver(function (e) {
      e = e[e.length - 1];
      if (!e.isIntersecting) { seen = false; stop(); } else if (e.intersectionRatio >= 0.35) { seen = true; start(); }
    }, { threshold: [0, 0.35] }).observe(graph);
  } else start();
  document.addEventListener('visibilitychange', function () { document.hidden ? stop() : start(); });
})();
