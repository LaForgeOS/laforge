/* Copied from app/js/lib/theme-cores.js. app/js/__tests__/site-theme-cores.test.js fails when the two drift. */
/* ═══════════════════════════════════════════════════════════════════
   La Forge — Theme cores
   The centerpiece each theme shows on the voice screen, beside HAL's eye
   and the JARVIS reactor which have modules of their own:

     nice       La Forge: agents on three orbits round a core of points,
                drawn on a canvas
     lcars      a warp core between two console brackets
     grid       a disc of light
     matrix     rings of code around a changing glyph
     cyberpunk  a neon voice panel
     rx-78-2    a targeting reticle
     16bit      a pixel level meter
     office     a conference speakerphone

   Each also carries smaller moving parts (lights that race or wink, rings
   that spread with the voice, scan lines and the like).

   Each but NICE is plain markup. The styles (app.css, "Theme cores") move it from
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

  /* ── NICE: La Forge. A small sphere of points at the middle, five agents
     riding three dotted orbits round it, and signals passing along the
     links between them, as on genxdev.com. Drawn on a canvas, so it is
     the one core here that is not markup and styles; Forge below paints
     it, and starts on its own once the canvas is on the page. ── */
  function nice() {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => Forge.wake());
    return '<canvas class="tc tc-nice" aria-hidden="true"></canvas>';
  }

  const Forge = (() => {
    const TURN = Math.PI * 2, TILT = 0.42, COS = Math.cos(TILT), SIN = Math.sin(TILT);
    const clamp = (v) => Math.max(0, Math.min(1, v));
    // The colors on a dark page, and the grays on a light one, where NICE
    // is monochrome: warm agents and signals in black, cool ones in a dark
    // gray. On a dark page every glow is one soft round light in one of
    // them, made once; a light page has no glows, only solid shapes.
    const PAINT = {
      dark: { ink: '#ffffff', cool: '#9cc2ff', warm: '#ffcf9e', edge: '#4d86ff', sea: '#2f6dff' },
      light: { ink: '#000000', cool: '#3a3a3a', warm: '#000000', edge: '#6e6e6e', sea: '#b4b4b4' },
    };
    const RINGS = [{ rx: 96, ry: 40, turn: -0.35 }, { rx: 142, ry: 70, turn: 0.25 }, { rx: 188, ry: 66, turn: -0.1 }];
    const live = new Set();
    const fields = typeof WeakMap === 'function' ? new WeakMap() : new Map();
    const glows = {};
    let data = null, probe = null, watching = false;

    // The same "random" numbers every time, so it looks the same on every load.
    const seeded = (seed) => () => {
      seed = seed + 0x6D2B79F5 | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
    // Points spread evenly over a globe, wound from pole to pole, some brighter.
    const globe = (random, count) => Array.from({ length: count }, (_, k) => {
      const y = 1 - (k + 0.5) / count * 2, around = k * 2.399963, ring = Math.sqrt(1 - y * y);
      return [Math.cos(around) * ring, y, Math.sin(around) * ring, 0.7 + random() * 0.9, random()];
    });
    const CORE = 37;   // its radius, in the drawing's own units
    function build() {
      const random = seeded(8 * 7919 + 20261220);
      return {
        core: globe(random, 460),
        agents: [[0, 0.4, 0.00042], [1, 2.1, -0.0003], [1, 5.0, -0.0003], [2, 1.2, 0.00022], [2, 3.9, 0.00022]]
          .map(([ring, at, speed], n) => ({ ring, at, speed, warm: n % 2 === 1, offset: random() })),
        dust: Array.from({ length: 90 }, () => [(random() - 0.5) * 470, (random() - 0.5) * 310, random() * TURN]),
      };
    }
    function sprites(look) {
      if (glows[look]) return glows[look];
      const set = {}, paint = PAINT[look];
      Object.keys(paint).forEach((name) => {
        const sprite = document.createElement('canvas'); sprite.width = sprite.height = 64;
        const g = sprite.getContext('2d'), fall = g.createRadialGradient(32, 32, 0, 32, 32, 32);
        fall.addColorStop(0, paint[name] + 'ff'); fall.addColorStop(0.22, paint[name] + '88'); fall.addColorStop(0.55, paint[name] + '22'); fall.addColorStop(1, paint[name] + '00');
        g.fillStyle = fall; g.fillRect(0, 0, 64, 64);
        set[name] = sprite;
      });
      return (glows[look] = set);
    }
    // Whether the page behind is dark, from its --bg.
    function darkGround(bg) {
      if (!probe) probe = document.createElement('canvas').getContext('2d');
      probe.fillStyle = '#000000'; probe.fillStyle = bg || '#000000';
      const c = String(probe.fillStyle), rgb = c[0] === '#'
        ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16))
        : (c.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number);
      return 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2] < 128;
    }
    // A point on an ellipse turned in the picture's plane.
    const onRing = (ring, angle) => {
      const x = Math.cos(angle) * ring.rx, y = Math.sin(angle) * ring.ry, c = Math.cos(ring.turn), s = Math.sin(ring.turn);
      return [x * c - y * s, x * s + y * c];
    };
    const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Start every NICE canvas on the page that is not running yet.
    function wake() {
      if (typeof document === 'undefined') return;
      document.querySelectorAll('canvas.tc-nice').forEach((canvas) => { if (!fields.has(canvas)) start(canvas); });
    }
    function start(canvas) {
      const ctx = canvas.getContext && canvas.getContext('2d');
      if (!ctx) return;
      if (!data) data = build();
      const f = { canvas, ctx, seen: true, raf: 0, last: 0, listen: 0, think: 0, speak: 0, vol: 0, inward: data.agents.map((_, n) => n % 2) };
      fields.set(canvas, f); live.add(f);
      if (!watching) {
        watching = true;
        document.addEventListener('visibilitychange', () => live.forEach(go));
        // Asked for less motion while it runs: it comes to rest on its still
        // frame; asked for motion again, it moves on.
        const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)');
        if (calm && calm.addEventListener) calm.addEventListener('change', () => live.forEach(go));
      }
      // Sized to its box, redrawn when the box changes; run only while it shows.
      if (typeof ResizeObserver === 'function') { f.sizer = new ResizeObserver(() => { size(f); go(f); }); f.sizer.observe(canvas); }
      if (typeof IntersectionObserver === 'function') {
        f.seen = false;
        f.eye = new IntersectionObserver((es) => { f.seen = es[es.length - 1].isIntersecting; go(f); });
        f.eye.observe(canvas);
      }
      size(f); go(f);
    }
    function stop(f) {
      live.delete(f); fields.delete(f.canvas);
      if (f.sizer) f.sizer.disconnect();
      if (f.eye) f.eye.disconnect();
      if (f.raf) cancelAnimationFrame(f.raf);
    }
    function size(f) {
      const w = f.canvas.clientWidth, h = f.canvas.clientHeight, ratio = Math.min(window.devicePixelRatio || 1, 2);
      if (!w || !h) return;
      f.w = w; f.h = h; f.ratio = ratio;
      f.canvas.width = Math.round(w * ratio); f.canvas.height = Math.round(h * ratio);
    }
    function go(f) {
      if (!f.canvas.isConnected) { if (fields.has(f.canvas)) stop(f); return; }
      if (!f.w) return;
      // Held still: one frame, as genxdev.com holds it.
      if (still()) { f.last = 0; paint(f, 4000, 0); return; }
      if (f.raf || !f.seen || document.hidden) return;
      f.last = 0;
      f.raf = requestAnimationFrame(tick.bind(null, f));
    }
    function tick(f, now) {
      f.raf = 0;
      if (!f.canvas.isConnected) { stop(f); return; }
      if (!f.seen || document.hidden || still()) return;
      // In a card among many, about 30 frames a second: plenty at that size.
      if (f.last && now - f.last < 30 && f.canvas.closest('.tcg')) { f.raf = requestAnimationFrame(tick.bind(null, f)); return; }
      paint(f, now, f.last ? Math.min(64, now - f.last) : 0);
      f.last = now;
      f.raf = requestAnimationFrame(tick.bind(null, f));
    }

    // One frame. `time` places everything that only moves on; `gap` (the
    // time since the last frame) moves what the voice can speed or slow,
    // so a change of state eases in and nothing jumps.
    function paint(f, time, gap) {
      const { ctx } = f, style = getComputedStyle(f.canvas), bg = style.getPropertyValue('--bg').trim();
      if (bg !== f.bg || !f.glow) { f.bg = bg; f.dark = darkGround(bg); f.paint = PAINT[f.dark ? 'dark' : 'light']; f.glow = sprites(f.dark ? 'dark' : 'light'); }
      const dark = f.dark, colors = f.paint, glow = f.glow;
      const host = f.canvas.closest('[data-jv-state]'), state = host ? host.getAttribute('data-jv-state') : 'idle';
      const vol = clamp(parseFloat(style.getPropertyValue('--jv-vol')) || 0);
      // Each state eases in over about 600 ms.
      const ease = 1 - Math.exp(-gap / 200);
      f.listen += ((state === 'listening' ? 1 : 0) - f.listen) * ease;
      f.think += ((state === 'streaming' || state === 'thinking' ? 1 : 0) - f.think) * ease;
      f.speak += ((state === 'speaking' ? 1 : 0) - f.speak) * ease;
      f.vol += (vol - f.vol) * (1 - Math.exp(-gap / 80));
      f.inward = f.inward.map((w, n) => w + ((state === 'listening' ? 1 : state === 'speaking' ? 0 : n % 2) - w) * ease);
      const voice = f.speak * f.vol;
      if (!f.last) { f.run = time * 0.0005; f.spin = time * 0.0005; f.beat = time / 3200; }
      // Listening slows the beat and speaking drives it; thinking spins the core and runs the orbits.
      f.run += gap * 0.0005 * (1 + 2.5 * f.think);
      f.spin += gap * 0.0005 * (1 + 3 * f.think);
      f.beat += gap / 3200 * (1 - 0.45 * f.listen + 1.5 * voice);

      const unit = Math.min(f.w / 480, f.h / 320);
      const stamp = (x, y, sz, alpha, name) => { if (alpha < 0.01) return; ctx.globalAlpha = clamp(alpha); ctx.drawImage(glow[name], x - sz / 2, y - sz / 2, sz, sz); };
      // Drawn larger than the voice screen shows it, its dots grow with it.
      const grow = Math.max(1, unit / 1.3);
      const dot = (x, y, size, alpha) => { const sz = size * grow; ctx.globalAlpha = clamp(alpha); ctx.fillRect(x - sz / 2, y - sz / 2, sz, sz); };
      // On a light page nothing glows: each light is a solid disc, and what
      // swells as a glow swells as a ring instead.
      const disc = (x, y, r, alpha, name) => { ctx.fillStyle = colors[name]; ctx.globalAlpha = clamp(alpha); ctx.beginPath(); ctx.arc(x, y, Math.max(0.5, r), 0, TURN); ctx.fill(); };
      const ring = (x, y, rx, ry, alpha, name, width = 1) => {
        if (alpha < 0.01) return;
        ctx.strokeStyle = colors[name]; ctx.lineWidth = width; ctx.globalAlpha = clamp(alpha);
        ctx.beginPath(); ctx.ellipse(x, y, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, TURN); ctx.stroke();
      };
      ctx.setTransform(f.ratio, 0, 0, f.ratio, 0, 0);
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, f.w, f.h);
      ctx.translate(f.w / 2, f.h / 2);

      const breathe = 0.85 + 0.15 * Math.sin(time * 0.0013);
      if (dark) { stamp(0, 0, 330 * unit, 0.34, 'sea'); stamp(0, 0, 120 * unit, 0.5 * breathe, 'cool'); }
      ctx.fillStyle = colors.ink;
      // Far dust, and every seventh speck nearer and brighter.
      data.dust.forEach(([x, y, phase], k) => dot(x * unit, y * unit, k % 7 ? 1.2 : 2, (k % 7 ? 0.16 : 0.3) + 0.14 * Math.sin(time * 0.001 + phase)));
      // A beat goes out from the core, ring after ring.
      ctx.strokeStyle = colors.cool; ctx.lineWidth = 1;
      [0, 0.5].forEach((shift) => {
        const beat = (f.beat + shift) % 1, reach = (30 + beat * 180) * unit;
        ctx.globalAlpha = clamp((1 - beat) * (dark ? 0.42 : 0.3) * (1 + 0.9 * voice));
        ctx.beginPath(); ctx.ellipse(0, 0, reach, reach * 0.42, -0.1, 0, TURN); ctx.stroke();
      });
      // The orbits, in dots, a brighter stretch running round each. The near
      // side, lower in the picture, shows brighter than the far side.
      ctx.fillStyle = colors.cool;
      RINGS.forEach((ring, n) => {
        for (let k = 0; k < 110; k++) {
          const angle = k / 110 * TURN, [x, y] = onRing(ring, angle);
          const run = Math.pow(Math.max(0, Math.cos(angle - f.run * (n % 2 ? -1 : 1) - n)), 10);
          const near = 0.5 + 0.5 * Math.sin(angle);
          // The far side passes behind the core.
          const hid = near < 0.5 && x * x + y * y < CORE * CORE ? 0.15 : 1;
          dot(x * unit, y * unit, 1 + near * 0.6 + run * 1.3, ((0.1 + 0.18 * near) + 0.65 * run) * hid);
        }
      });
      // The agents, each joined to the core, signals going out or coming home.
      let taken = 0;
      data.agents.forEach((agent, n) => {
        const angle = agent.at + time * agent.speed, [x, y] = onRing(RINGS[agent.ring], angle), ax = x * unit, ay = y * unit;
        // Larger as it comes to the near side, smaller as it goes round the back.
        const near = 0.66 + 0.44 * (0.5 + 0.5 * Math.sin(angle)), hue = agent.warm ? 'warm' : 'cool';
        // Its wake along the orbit, one line that thins and fades behind it.
        ctx.strokeStyle = colors[hue]; ctx.lineCap = 'round';
        let px = ax, py = ay;
        for (let k = 1; k <= 18; k++) {
          const [tx, ty] = onRing(RINGS[agent.ring], angle - Math.sign(agent.speed) * k * 0.032), left = 1 - k / 19;
          ctx.lineWidth = Math.max(0.4, 3 * left * near * unit); ctx.globalAlpha = (dark ? 0.6 : 0.5) * left * left;
          ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px = tx * unit, py = ty * unit); ctx.stroke();
        }
        ctx.lineCap = 'butt';
        // The link leaves the core's surface, not its middle, and stops short
        // of the agent.
        const away = Math.hypot(ax, ay) || 1, from = Math.min(0.9, CORE * unit / away), to = Math.max(from, 1 - 9 * near * unit / away);
        ctx.strokeStyle = colors.edge; ctx.lineWidth = 1; ctx.globalAlpha = (dark ? 0.42 : 0.3) * near;
        ctx.beginPath(); ctx.moveTo(ax * from, ay * from); ctx.lineTo(ax * to, ay * to); ctx.stroke();
        // A signal sent out (`w` 0) or coming home (`w` 1); between the two
        // while the state changes, each drawn as strongly as it holds.
        const gone = (agent.offset + time * 0.00042) % 1, w = f.inward[n];
        const span = 1 - from, ways = [[1 - w, (v) => from + v * span], [w, (v) => 1 - v * span]];
        ways.forEach(([part, along]) => {
          if (part < 0.01) return;
          const sx = ax * along(gone), sy = ay * along(gone), shows = Math.sin(gone * Math.PI) * part;
          if (dark) stamp(sx, sy, 15 * unit, 0.95 * shows, 'warm');
          else disc(sx, sy, 3 * unit, shows, 'warm');
          // A second, fainter signal half a link behind, with a short tail.
          for (let k = 0; k < 5; k++) {
            const later = (gone + 0.5 - k * 0.025 + 1) % 1, at = along(later);
            if (dark) stamp(ax * at, ay * at, (10 - k) * unit, 0.6 * (1 - k / 5) * Math.sin(later * Math.PI) * part, 'cool');
            else disc(ax * at, ay * at, (2.2 - k * 0.3) * unit, 0.8 * (1 - k / 5) * Math.sin(later * Math.PI) * part, 'cool');
          }
        });
        // The core answers each signal it sends or takes in.
        taken = Math.max(taken, clamp(1 - gone * 5) * (1 - w) + clamp((gone - 0.8) * 5) * w);
        const lit = clamp((gone - 0.75) * 4) * (1 - w) + clamp(1 - gone * 4) * w;
        if (dark) {
          // A light with a hard white middle, in a fine ring.
          stamp(ax, ay, (30 + 22 * lit) * near * unit, (0.7 + 0.3 * lit) * near, hue);
          disc(ax, ay, (2 + 0.8 * lit) * near * unit, 1, 'ink');
          const r = (9 - 2 * lit) * near * unit;
          ring(ax, ay, r, r, 0.22 + 0.5 * lit, hue);
        } else {
          // A solid agent in a thin ring, which draws in tight as its signal arrives.
          disc(ax, ay, (4 + 1.5 * lit) * near * unit, 1, hue);
          const r = (10 - 2 * lit) * near * unit;
          ring(ax, ay, r, r, 0.3 + 0.5 * lit, hue);
        }
        // A ring leaves the agent as its signal arrives.
        if (lit > 0.02 && lit < 1) {
          ctx.strokeStyle = colors[hue]; ctx.lineWidth = 1; ctx.globalAlpha = lit * 0.5;
          ctx.beginPath(); ctx.arc(ax, ay, (8 + (1 - lit) * 16) * unit, 0, TURN); ctx.stroke();
          // And on a light page a second, wider one after it.
          if (!dark) { const r = (8 + (1 - lit) * 30) * unit; ring(ax, ay, r, r, lit * 0.25, hue); }
        }
      });
      // Two fine rings turn round the core like a gyroscope's. The half of
      // each behind it is faint; the half in front is drawn last, over it.
      const gimbal = (front) => [[CORE + 9, 0.42, f.spin * 0.6], [CORE + 14, -0.62, -f.spin * 0.45 + 1.1]].forEach(([r, lean, at], k) => {
        const flat = 0.2 + 0.16 * Math.sin(at);
        ctx.save(); ctx.rotate(lean + 0.12 * Math.cos(at));
        ctx.strokeStyle = colors[k ? 'edge' : 'cool']; ctx.lineWidth = Math.max(1, 1.1 * unit);
        ctx.globalAlpha = clamp(((dark ? 0.62 : 0.55) + 0.35 * taken) * (front ? 1 : 0.35));
        ctx.beginPath(); ctx.ellipse(0, 0, r * unit, r * flat * unit, 0, front ? 0 : Math.PI, front ? Math.PI : TURN); ctx.stroke();
        ctx.restore();
      });
      gimbal(false);
      if (dark) stamp(0, 0, (70 + 40 * taken + 40 * voice) * unit, 0.45 * taken + 0.35 * voice, 'warm');
      else {
        // A ring leaves the core's middle as it sends or takes a signal, and
        // two more stand out from it with the voice.
        const out = 46 + (1 - taken) * 34;
        ring(0, 0, out * unit, out * SIN * unit, taken * 0.6, 'warm');
        [1.3, 1.6].forEach((at, k) => { const r = 46 * (at + 0.35 * voice); ring(0, 0, r * unit, r * SIN * unit, voice * (0.55 - k * 0.2), 'warm', 1.5 - k * 0.5); });
      }
      // The core, a globe of points turning: dense at its edge, where it
      // curves away, with the far side showing faintly through.
      const cs = Math.cos(f.spin), sn = Math.sin(f.spin);
      if (dark) { ctx.globalAlpha = 0.5; ctx.drawImage(glow.sea, -CORE * 1.5 * unit, -CORE * 1.5 * unit, CORE * 3 * unit, CORE * 3 * unit); }
      ctx.fillStyle = colors.ink;
      // While it talks, its voice runs over the surface as ripples.
      data.core.forEach(([px, py, pz, sz, shade]) => {
        const x = px * cs + pz * sn, z = pz * cs - px * sn, depth = py * SIN + z * COS;
        const front = depth > 0, out = CORE * unit * (1 + 0.16 * voice * Math.sin(py * 9 - time * 0.012));
        dot(x * out, -(py * COS - z * SIN) * out, sz * (0.75 + 0.45 * clamp(depth)), front ? (0.34 + 0.66 * depth) * (0.45 + 0.55 * shade) : 0.13 * shade);
      });
      if (dark) {
        // The heart's lights add to one another, so it burns white.
        ctx.globalCompositeOperation = 'lighter';
        stamp(0, 0, (96 + 50 * voice) * unit, 0.5 + 0.3 * voice, 'edge');
        stamp(0, 0, 44 * (1 + 0.7 * voice) * unit, 0.8 * breathe + 0.2 * voice, 'ink');
        stamp(0, 0, 22 * (1 + 0.7 * voice) * unit, 1, 'ink');
        ctx.globalCompositeOperation = 'source-over';
      }
      else {
        // A solid heart in a clear band, so it stands out from the points.
        ctx.fillStyle = bg || '#fff'; ctx.globalAlpha = 0.9; ctx.beginPath(); ctx.arc(0, 0, (8.5 + 3 * voice) * unit, 0, TURN); ctx.fill();
        disc(0, 0, (4.6 + 0.5 * breathe + 3 * voice) * unit, 1, 'ink');
      }
      gimbal(true);
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    }

    return { wake };
  })();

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
      +   '<rect class="tc-lc-sweep" x="36" y="-44" width="114" height="74" fill="url(#tc-lc-sheen)"/>'
      +   '<rect class="tc-lc-sweep tc-lc-sweep2" x="250" y="-44" width="114" height="74" fill="url(#tc-lc-sheen)"/>'
      + '</g>'
      + '<g class="tc-lc-waves">'
      +   '<rect class="tc-lc-wave" style="--n:0" x="150" y="174" width="100" height="52" rx="26"/>'
      +   '<rect class="tc-lc-wave" style="--n:1" x="150" y="174" width="100" height="52" rx="26"/>'
      + '</g>';
    // Readouts beside the column: figures on one side of each half, level
    // bars on the other, and the conduit that feeds the chamber.
    const FIG = [['4077', '0291', '63'], ['1138', '5520', '08'], ['0047', '7316', '95'], ['2063', '1701', '12']];
    let read = '';
    FIG.forEach((row, i) => {
      const hot = i === 1 ? ' tc-lc-fig2' : '';
      read += '<text class="tc-lc-fig' + hot + '" style="--i:' + i + '" x="92" y="' + (86 + i * 15) + '">' + row[0] + '</text>'
            + '<text class="tc-lc-fig' + hot + '" style="--i:' + i + '" x="146" y="' + (86 + i * 15) + '" text-anchor="end">' + row[2] + '</text>'
            + '<text class="tc-lc-fig' + (i === 2 ? ' tc-lc-fig2' : '') + '" style="--i:' + (i + 2) + '" x="254" y="' + (275 + i * 15) + '">' + row[2] + '</text>'
            + '<text class="tc-lc-fig' + (i === 2 ? ' tc-lc-fig2' : '') + '" style="--i:' + (i + 2) + '" x="308" y="' + (275 + i * 15) + '" text-anchor="end">' + row[1] + '</text>';
    });
    [38, 50, 28, 44, 33].forEach((w, i) => {
      const c = 'tc-lc-' + 'dbcad'[i];
      read += '<rect class="tc-lc-lev ' + c + '" style="--i:' + i + '" x="254" y="' + (78 + i * 11) + '" width="' + w + '" height="5" rx="2.5"/>'
            + '<rect class="tc-lc-lev ' + c + '" style="--i:' + (4 - i) + '" x="' + (146 - w) + '" y="' + (268 + i * 11) + '" width="' + w + '" height="5" rx="2.5"/>';
    });
    read += '<path class="tc-lc-pipe" d="M82 195H148M82 205H148M252 195H318M252 205H318"/>';
    const bolts = '<rect class="tc-lc-bolt" style="--dir:1" x="197" y="40" width="6" height="26" rx="3"/>'
      + '<rect class="tc-lc-bolt" style="--dir:-1" x="197" y="334" width="6" height="26" rx="3"/>';
    return _svg('tc-lcars',
        '<defs><clipPath id="tc-lc-clip">' + frame(LEFT) + frame(RIGHT, true) + '</clipPath>'
      + '<linearGradient id="tc-lc-sheen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".75" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>'
      + frame(LEFT) + frame(RIGHT, true)
      + label(72, 'end', [[164, '03-284'], [222, '47'], [272, '112-9']])
      + label(328, 'start', [[164, '61'], [222, '20-553'], [272, '08']])
      + read + extras + column + '<path class="tc-lc-vein" d="M200 44V172M200 228V356"/>' + bolts + pills
      + '<rect class="tc-lc-shell" x="150" y="174" width="100" height="52" rx="26"/>'
      + '<rect class="tc-lc-seat" x="156" y="179.500" width="88" height="41" rx="20.500"/>'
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
        '<defs><clipPath id="tc-gr-clip"><circle cx="200" cy="200" r="172"/></clipPath>'
      + '<radialGradient id="tc-gr-lit"><stop offset=".5" stop-color="#18a0fb" stop-opacity=".1"/><stop offset=".78" stop-color="#18a0fb" stop-opacity=".5"/><stop offset="1" stop-color="#18a0fb" stop-opacity="0"/></radialGradient>'
      + '<radialGradient id="tc-gr-deep"><stop offset="0" stop-color="#0b4a78"/><stop offset=".55" stop-color="#052338"/><stop offset="1" stop-color="#02090f"/></radialGradient>'
      + '<linearGradient id="tc-gr-fade"><stop offset="0" stop-color="#dff3ff" stop-opacity="0"/><stop offset=".5" stop-color="#dff3ff"/><stop offset="1" stop-color="#dff3ff" stop-opacity="0"/></linearGradient></defs>'
      + '<g class="tc-gr-shocks">' + _waves('tc-gr-shock', 92, 2) + '</g>'
      + '<circle class="tc-gr-hair" cx="200" cy="200" r="179"/>'
      + '<circle class="tc-gr-outer" cx="200" cy="200" r="172"/>'
      + '<circle class="tc-gr-comet" cx="200" cy="200" r="172" pathLength="100"/>'
      + grips
      + '<circle class="tc-gr-band" cx="200" cy="200" r="148"/>'
      + '<circle class="tc-gr-hair" cx="200" cy="200" r="158"/><circle class="tc-gr-hair" cx="200" cy="200" r="138"/>'
      + '<circle class="tc-gr-arcs" cx="200" cy="200" r="148"/>'
      + '<circle class="tc-gr-arcs tc-gr-arcs2" cx="200" cy="200" r="148"/>'
      + spokes
      + '<circle class="tc-gr-ticks" cx="200" cy="200" r="120"/>'
      + '<circle class="tc-gr-comet tc-gr-comet2" cx="200" cy="200" r="120" pathLength="100"/>'
      + '<circle class="tc-gr-long" cx="200" cy="200" r="120"/>'
      + '<circle class="tc-gr-halo" cx="200" cy="200" r="118" fill="url(#tc-gr-lit)"/>'
      + '<circle class="tc-gr-ring" cx="200" cy="200" r="92"/>'
      + '<circle class="tc-gr-hair" cx="200" cy="200" r="78"/>'
      + '<circle class="tc-gr-hub" cx="200" cy="200" r="68" fill="url(#tc-gr-deep)"/>'
      + '<circle class="tc-gr-inner2" cx="200" cy="200" r="56"/>'
      + '<circle class="tc-gr-inner" cx="200" cy="200" r="42"/>'
      + '<g clip-path="url(#tc-gr-clip)"><rect class="tc-gr-beam" x="110" y="29" width="180" height="1.5" fill="url(#tc-gr-fade)"/></g>'
      + '<circle class="tc-gr-eye" cx="200" cy="200" r="20"/>'
      + '<circle class="tc-gr-dot" cx="200" cy="200" r="5"/>');
  }

  /* ── The Matrix: rings of code around a changing glyph ── */
  const MX_GLYPHS = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789';
  const MX_RINGS = [
    { r: 166, n: 72, cls: 'tc-mx-r1', streams: 4 },
    { r: 139, n: 60, cls: 'tc-mx-r2', streams: 3, back: true },
    { r: 112, n: 45, cls: 'tc-mx-r3', streams: 3 },
  ];
  function matrix() {
    const rnd = _rand(1999);
    let defs = '', rings = '';
    MX_RINGS.forEach((ring, k) => {
      const id = 'tc-mx-p' + (k + 1);
      defs += '<path id="' + id + '" d="M200 ' + (200 - ring.r) + 'a' + ring.r + ' ' + ring.r + ' 0 1 1 -0.01 0"/>';
      // The code runs round in streams: a bright head, then fading behind it.
      let text = '';
      const long = ring.n / ring.streams;
      for (let i = 0; i < ring.n; i++) {
        const g = MX_GLYPHS[Math.floor(rnd() * MX_GLYPHS.length)], at = Math.floor(i % long);
        const back = ring.back ? at : long - 1 - at;
        text += back < 1 ? '<tspan class="tc-mx-hot" style="--d:' + _n(rnd() * -4) + 's">' + g + '</tspan>'
              : '<tspan fill-opacity="' + _n(Math.max(0.2, 1 - back / long * 0.95)) + '">' + g + '</tspan>';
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
      + '<g class="tc-mx-sweep">' + Array.from({ length: 16 }, (_, i) => '<circle class="tc-mx-band" cx="200" cy="200" r="139" pathLength="100" stroke-dasharray="' + _n(18 - i * 1.1) + ' 100" stroke-dashoffset="' + _n(-i * 1.1) + '"/>').join('') + '</g>'
      + '<g class="tc-mx-rain" clip-path="url(#tc-mx-clip)">' + rain + '</g>'
      + '<circle class="tc-mx-rim" cx="200" cy="200" r="80"/>'
      + '<circle class="tc-mx-dash" cx="200" cy="200" r="87"/>'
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
    // A line that rolls through the panel while nobody talks.
    const wave = (tall, long) => {
      let d = 'M-120 200';
      for (let x = -120; x < 520; x += long) d += 'q' + _n(long / 4) + ' ' + (-tall * 2) + ' ' + _n(long / 2) + ' 0t' + _n(long / 2) + ' 0';
      return d;
    };
    const DATA = '3F A1 77 0C E9 5B 42 D0 18 9A 6E F3 27 B4 ';
    return _svg('tc-cyber',
        '<defs><clipPath id="tc-cy-clip"><polygon points="' + PANEL + '"/></clipPath>'
      + '<clipPath id="tc-cy-mq"><rect x="40" y="302" width="250" height="16"/></clipPath>'
      + '<pattern id="tc-cy-ln" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="1" fill="#00fff5"/></pattern></defs>'
      + '<g class="tc-cy-all">'
      +   '<polygon class="tc-cy-ghost" points="' + PANEL + '"/>'
      +   '<polygon class="tc-cy-panel" points="' + PANEL + '"/>'
      +   '<path class="tc-cy-in" d="M46 140V111H78M322 111L354 144V176M354 260V289H322M78 289L46 256V224"/>'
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
      +     '<path class="tc-cy-grid" d="M40 131H360M40 165H360M40 235H360M40 269H360M80 105V295M120 105V295M160 105V295M200 105V295M240 105V295M280 105V295M320 105V295"/>'
      +     '<rect class="tc-cy-base" x="40" y="199.5" width="320" height="1"/>'
      +     '<path class="tc-cy-rule" d="' + Array.from({ length: 33 }, (_, i) => 'M' + (40 + i * 10) + ' ' + (i % 4 ? 197.5 : 195) + 'V' + (i % 4 ? 202.5 : 205)).join('') + '"/>'
      +     '<g class="tc-cy-rest"><path class="tc-cy-wave" d="' + wave(11, 80) + '"/><path class="tc-cy-wave tc-cy-wave2" d="' + wave(7, 53.333) + '"/></g>'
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
      hairs += '<path class="tc-rx-hair" d="M200 98V152M196 107H204M193 120H207M196 133H204M197 146H203" transform="rotate(' + (i * 90) + ' 200 200)"/>';
      const deg = 45 + i * 90, a = (deg - 90) * Math.PI / 180;
      marks += '<text class="tc-rx-num" x="' + _n(200 + 187 * Math.cos(a)) + '" y="' + _n(203.5 + 187 * Math.sin(a)) + '" text-anchor="middle">' + ('00' + deg).slice(-3) + '</text>';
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
      + '<circle class="tc-rx-rail" cx="200" cy="200" r="136"/>'
      + '<circle class="tc-rx-arc" cx="200" cy="200" r="136"/>'
      + '<circle class="tc-rx-dash" cx="200" cy="200" r="120"/>'
      + '<g clip-path="url(#tc-rx-clip)"><rect class="tc-rx-scan" x="82" y="82" width="236" height="1.5"/></g>'
      + '<circle class="tc-rx-range" cx="200" cy="200" r="92"/><circle class="tc-rx-range" cx="200" cy="200" r="56"/>'
      + '<g class="tc-rx-sweep">' + Array.from({ length: 14 }, (_, i) => {
          const a = (54 - i * 3.8) * Math.PI / 180;
          return '<path d="M200 200L297.100 129.500A120 120 0 0 0 ' + _n(200 + 120 * Math.sin(Math.PI * 0.3 - a)) + ' ' + _n(200 - 120 * Math.cos(Math.PI * 0.3 - a)) + 'Z"/>';
        }).join('') + '</g>'
      + blips
      + '<g class="tc-rx-pings">' + _waves('tc-rx-ping', 40, 2) + '</g>'
      + hairs + brackets
      + '<rect class="tc-rx-lock" x="134" y="134" width="132" height="132"/>'
 + '<path class="tc-rx-chev" d="M186 168L200 156L214 168M186 232L200 244L214 232"/>'
      + '<polygon class="tc-rx-dia2" points="200,172 228,200 200,228 172,200"/>'
      + '<g class="tc-rx-dia"><polygon points="200,184 216,200 200,216 184,200"/><polygon class="tc-rx-facet" points="200,184 216,200 200,200"/><polygon class="tc-rx-facet2" points="184,200 200,200 200,216"/></g>'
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

  /* ── The Office: a desk phone. The handset rests on the left; a silver
     bezel holds the display, whose lines, status and meter follow the
     call; line buttons run down its right, soft keys beneath; then the
     dial pad, and the feature keys with headset, mute and speaker. ── */
  function office() {
    const LINES = ['Sales', 'Reception', 'Accounting', 'Warehouse', 'Annex'];
    const STATUS = ['Ready', 'Listening', 'Please hold', 'Speaker on', 'Muted'];
    const SOFT = ['Redial', 'NewCall', 'Hold', 'more'];
    const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];
    let rows = '', lines = '', soft = '', keys = '', meter = '', status = '', waves = '', ins = '';
    LINES.forEach((name, i) => {
      const y = _n(125.6 + i * 12.6), cx = i % 2 ? 318 : 337;
      // A line on the glass: its name, and a mark for a line (filled) or a feature (open).
      rows += '<g class="tc-of-row' + (i ? '' : ' tc-of-row1') + '">'
            + (i ? '' : '<rect class="tc-of-pick" x="152" y="' + (y - 9.5) + '" width="146" height="12.5"/>')
            + '<text class="tc-of-ink" x="286" y="' + y + '" text-anchor="end">' + name + '</text>'
            + '<rect class="tc-of-mark' + (i < 2 ? ' tc-of-mark-on' : '') + '" x="289.5" y="' + (y - 7.2) + '" width="6.5" height="6.5" rx="1"/>'
            + '</g>';
      // Its button on the bezel, joined to the glass by a hairline.
      lines += '<path class="tc-of-lead" d="M300 ' + (y - 4) + 'H' + (cx - 7) + '"/>'
             + '<circle class="tc-of-btn" cx="' + cx + '" cy="' + (y - 4) + '" r="6"/>'
             + '<circle class="tc-of-line' + (i ? '' : ' tc-of-line1') + '" cx="' + cx + '" cy="' + (y - 4) + '" r="3.2"/>';
    });
    STATUS.forEach((text, i) => { status += '<text class="tc-of-ink tc-of-st tc-of-st' + i + '" x="155" y="191">' + text + '</text>'; });
    for (let i = 0; i < 9; i++) meter += '<rect class="tc-of-seg" style="--t:' + _n(0.03 + i * 0.1) + '" x="' + _n(243 + i * 6) + '" y="184" width="4.2" height="7.5"/>';
    SOFT.forEach((text, i) => {
      const x = 152 + i * 36.5;
      soft += '<path class="tc-of-tab" d="M' + _n(x + 1) + ' 216V201Q' + _n(x + 1) + ' 198 ' + _n(x + 4) + ' 198H' + _n(x + 32.5) + 'Q' + _n(x + 35.5) + ' 198 ' + _n(x + 35.5) + ' 201V216"/>'
            + '<text class="tc-of-ink tc-of-soft" x="' + _n(x + 18.25) + '" y="209.5" text-anchor="middle">' + text + '</text>'
            + '<rect class="tc-of-btn" x="' + _n(x + 7.25) + '" y="222" width="22" height="6.5" rx="3.25"/>';
    });
    KEYS.forEach((k, i) => {
      const cx = 150 + (i % 3) * 27, cy = 262 + Math.floor(i / 3) * 24;
      keys += '<circle class="tc-of-well" cx="' + cx + '" cy="' + _n(cy + 0.8) + '" r="11.6"/><circle class="tc-of-cap" cx="' + cx + '" cy="' + cy + '" r="10.5" fill="url(#tc-of-cap)"/>'
            + '<circle class="tc-of-key" style="--i:' + i + '" cx="' + cx + '" cy="' + cy + '" r="10.5"/>'
            + '<text class="tc-of-digit" x="' + cx + '" y="' + (cy + 3.6) + '" text-anchor="middle">' + k + '</text>';
    });
    // Sound leaving the speaker, either side of the phone, and arriving at the microphone beneath it.
    for (let i = 0; i < 3; i++) {
      const d = 9 + i * 9, h = 26 + i * 8;
      waves += '<path class="tc-of-wave" style="--n:' + i + '" d="M' + (30 - d) + ' ' + (230 - h) + 'Q' + (18 - d) + ' 230 ' + (30 - d) + ' ' + (230 + h) + '"/>'
             + '<path class="tc-of-wave" style="--n:' + i + '" d="M' + (370 + d) + ' ' + (230 - h) + 'Q' + (382 + d) + ' 230 ' + (370 + d) + ' ' + (230 + h) + '"/>';
      ins += '<path class="tc-of-in" style="--n:' + i + '" d="M' + (296 - i * 7) + ' ' + (366 + i * 7) + 'Q309 ' + (374 + i * 9) + ' ' + (322 + i * 7) + ' ' + (366 + i * 7) + '"/>';
    }
    // The cord, coiled, from under the handset off to the left.
    let coil = 'M84 340q-2 14 -12 18';
    for (let i = 0; i < 8; i++) coil += 'c-6 9 4 9 2 1s-6 -4 -7 1';
    const pill = (x, y) => '<rect class="tc-of-btn" x="' + x + '" y="' + y + '" width="32" height="13" rx="6.5"/>';
    const round = (cls, cx) => '<circle class="tc-of-btn" cx="' + cx + '" cy="332" r="8.5"/><circle class="tc-of-led ' + cls + '" cx="' + cx + '" cy="332" r="8.5"/>';
    return _svg('tc-office',
        '<defs>'
      +   '<linearGradient id="tc-of-bz" x1="0" y1="0" x2="0" y2="1"><stop class="tc-of-bz1" offset="0"/><stop class="tc-of-bz2" offset="1"/></linearGradient>'
      +   '<linearGradient id="tc-of-rd"><stop offset="0" stop-color="#000" stop-opacity=".5"/><stop offset=".22" stop-color="#fff" stop-opacity=".13"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".45"/></linearGradient>'
      +   '<linearGradient id="tc-of-fall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".1"/><stop offset=".3" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".28"/></linearGradient>'
      +   '<linearGradient id="tc-of-in" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".22"/><stop offset=".09" stop-color="#000" stop-opacity="0"/></linearGradient>'
      +   '<radialGradient id="tc-of-cap" cx=".5" cy=".3" r=".75"><stop offset="0" stop-color="#4a505d"/><stop offset=".6" stop-color="#262a32"/><stop offset="1" stop-color="#15171c"/></radialGradient>'
      +   '<pattern id="tc-of-dots" width="5" height="5" patternUnits="userSpaceOnUse"><circle cx="2.5" cy="2.5" r="1.1"/></pattern>'
      +   '<clipPath id="tc-of-clip"><rect x="150" y="104" width="150" height="112" rx="3"/></clipPath>'
      + '</defs>'
      + '<g transform="translate(0 -36)">'
      +   '<g class="tc-of-waves">' + waves + '</g>'
      +   '<g class="tc-of-ins">' + ins + '</g>'
          // The base, and the handset in its cradle with the message lamp along its top.
      +   '<path class="tc-of-cord" d="' + coil + '"/>'
      +   '<rect class="tc-of-body" x="36" y="104" width="328" height="252" rx="18"/>'
      +   '<rect class="tc-of-shade" x="36" y="104" width="328" height="252" rx="18" fill="url(#tc-of-fall)"/>'
      +   '<path class="tc-of-edge" d="M54 104.800H346"/>'
      +   '<rect class="tc-of-cradle" x="46" y="94" width="76" height="258" rx="36"/>'
      +   '<rect class="tc-of-set" x="50" y="98" width="68" height="250" rx="34"/>'
      +   '<rect class="tc-of-shade" x="50" y="98" width="68" height="250" rx="34" fill="url(#tc-of-rd)"/>'
      +   '<path class="tc-of-hi" d="M62 140V306"/>'
      +   '<path class="tc-of-seam" d="M51 168Q84 176 117 168M51 278Q84 270 117 278"/>'
      +   '<circle class="tc-of-grille" cx="84" cy="300" r="19" fill="url(#tc-of-dots)"/>'
      +   '<rect class="tc-of-lamp" x="69" y="107" width="30" height="5.5" rx="2.75"/>'
      +   '<rect class="tc-of-slot" x="296" y="350" width="26" height="3" rx="1.5"/>'
          // The bezel with its name strip, the glass, and what the glass shows.
      +   '<rect class="tc-of-tongue" x="219" y="226" width="34" height="46" rx="17" fill="url(#tc-of-bz)"/>'
      +   '<rect class="tc-of-bezel" x="136" y="84" width="222" height="152" rx="12" fill="url(#tc-of-bz)"/>'
      +   '<use class="tc-of-logo" href="#icon-laforge" x="150" y="88.5" width="12" height="12"/>'
      +   '<text class="tc-of-name" x="166" y="98">LA FORGE</text>'
      +   '<text class="tc-of-name tc-of-model" x="346" y="98" text-anchor="end">IP PHONE</text>'
      +   '<path class="tc-of-lit" d="M147 85.200H347"/>'
      +   '<rect class="tc-of-frame" x="146.500" y="100.500" width="157" height="119" rx="5"/>'
      +   '<rect class="tc-of-glass" x="150" y="104" width="150" height="112" rx="3"/>'
      +   '<g clip-path="url(#tc-of-clip)">'
      +     '<rect class="tc-of-bar" x="150" y="104" width="150" height="11.5"/>'
      +     '<text class="tc-of-inv" x="155" y="112.8">9:00</text>'
      +     '<text class="tc-of-inv" x="295" y="112.8" text-anchor="end">Line 1</text>'
      +     rows
      +     '<path class="tc-of-rule" d="M152 181H298"/>'
      +     status
      +     '<g class="tc-of-meter">' + meter + '</g>'
      +     soft.replace(/<rect class="tc-of-btn"[^>]*>/g, '')
      +     '<rect x="150" y="104" width="150" height="112" fill="url(#tc-of-in)"/>'
      +     '<rect class="tc-of-gloss" x="60" y="90" width="26" height="140"/>'
      +   '</g>'
      +   lines
      +   (soft.match(/<rect class="tc-of-btn"[^>]*>/g) || []).join('')
          // Up and down, between the glass and the dial pad.
      +   '<rect class="tc-of-btn" x="226" y="238" width="20" height="28" rx="10"/>'
      +   '<path class="tc-of-glyph" d="M236 243l4 5h-8zM236 261l4 -5h-8z"/>'
      +   keys
          // Feature keys: messages, directories, services and settings round help;
          // volume; then headset, mute and speaker, each with its light.
      +   '<rect class="tc-of-panel" x="262" y="250" width="94" height="98" rx="14"/>'
      +   pill(269, 258) + pill(317, 258) + pill(269, 282) + pill(317, 282)
      +   '<circle class="tc-of-btn" cx="309" cy="276.5" r="6.5"/>'
      +   '<path class="tc-of-glyph2" d="M279.5 262h11v6h-11zM279.5 262l5.5 3.5l5.5 -3.5M328 262v6M328 262q5 -2 6 0v6q-1 -2 -6 0M328 262q-5 -2 -6 0v6q1 -2 6 0M281.5 288.5a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0 -7 0M281.5 288.5h7M329 286h8v6h-8zM330.5 288.5l2 2l3.5 -4"/>'
      +   '<text class="tc-of-digit tc-of-help" x="309" y="279.4" text-anchor="middle">?</text>'
      +   '<rect class="tc-of-btn" x="279" y="304" width="60" height="7.5" rx="3.75"/>'
      +   '<path class="tc-of-glyph2" d="M309 305v5.5M287 307.75h6M325 307.75h6M328 304.75v6"/>'
      +   round('tc-of-hs', 282) + round('tc-of-mute', 309) + round('tc-of-spk', 336)
      +   '<path class="tc-of-glyph2" d="M278 333.5v-2a4 4 0 0 1 8 0v2M307.5 328.5h3v5h-3zM305.5 332.5a3.5 3.5 0 0 0 7 0M309 336v1.5M332.5 330.5h2l3 -2.5v8l-3 -2.5h-2zM339.5 329.5q2 2.5 0 5"/>'
      + '</g>');
  }

  const BY_THEME = { nice, 'nice-dark': nice, lcars, grid, matrix, cyberpunk, 'rx-78-2': rx782, '16bit': bit16, office, 'office-dark': office };

  // The markup for a theme's core, or '' for a theme without one here.
  function html(themeId) {
    const draw = BY_THEME[themeId];
    return draw ? draw() : '';
  }
  function has(themeId) { return typeof BY_THEME[themeId] === 'function'; }

  return { html, has, wake: Forge.wake };
})();
