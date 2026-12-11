/* laforgeos.com front page: the conductor map and the scroll reveals.
   The page reads whole without this file: the map stands still and the log
   shows the first scene's steps. With it, sections fade in as they reach
   the screen, each feature tile plays its demo once (style.css, .is-in),
   and the map plays NICE handing work between models, step by step, in a
   loop. People who ask their system for less motion get the still map and
   every section shown at once. */
(function () {
  'use strict';
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.documentElement.classList.add('js');

  // ── Reveals ──────────────────────────────────────────────────────────
  var reveal = document.querySelectorAll('[data-reveal]');
  var services = document.querySelectorAll('.services li');
  for (var i = 0; i < services.length; i++) services[i].style.transitionDelay = (i * 35) + 'ms';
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

  // ── The conductor map ────────────────────────────────────────────────
  var graph = document.querySelector('[data-graph]');
  if (!graph) return;
  var SVG = 'http://www.w3.org/2000/svg';
  var map = graph.querySelector('.graph-map');
  var edgesG = graph.querySelector('[data-edges]');
  var packetsG = graph.querySelector('[data-packets]');
  var core = graph.querySelector('.core');
  var askEl = graph.querySelector('[data-log-ask]');
  var stepsEl = graph.querySelector('[data-log-steps]');
  var CENTER = { x: 300, y: 260 };
  var nodes = {}, edges = {}, points = {};

  graph.querySelectorAll('[data-node]').forEach(function (el) {
    nodes[el.dataset.node] = el;
    var line = document.createElementNS(SVG, 'line');
    line.setAttribute('class', 'edge');
    edgesG.appendChild(line);
    edges[el.dataset.node] = line;
  });

  // Each node's centre in the map's 600 × 520 drawing units.
  function layout() {
    var box = map.getBoundingClientRect();
    if (!box.width) return;
    Object.keys(nodes).forEach(function (id) {
      var r = nodes[id].getBoundingClientRect();
      var p = { x: (r.left + r.width / 2 - box.left) / box.width * 600, y: (r.top + r.height / 2 - box.top) / box.height * 520 };
      points[id] = p;
      var l = edges[id];
      l.setAttribute('x1', p.x); l.setAttribute('y1', p.y);
      l.setAttribute('x2', CENTER.x); l.setAttribute('y2', CENTER.y);
    });
  }
  layout();
  window.addEventListener('resize', layout);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);
  if (still) return;

  var NAMES = {
    claude: 'Claude Opus 5.5', gptoss: 'GPT-OSS 120B', grok: 'Grok 4.7', mistral: 'Mistral Large 4',
    deepseek: 'DeepSeek V4.1 Flash', gemini: 'Gemini 4 Carbon', kimi: 'Kimi K3.1 Pro', sol: 'GPT-6.2 Sol'
  };
  // A step either sends work out to a model (to) or brings a model's work
  // back to NICE (from).
  var SCENES = [
    {
      ask: 'Have Kimi draft the launch post from the pricing research, then get Claude to review it.',
      steps: [
        { from: 'gemini', text: 'Read “Pricing research”' },
        { to: 'kimi', text: 'Started “Launch post”' },
        { from: 'kimi', text: 'Draft written' },
        { to: 'claude', text: 'Sent the draft for review' },
        { from: 'claude', text: 'Review written' }
      ],
      done: 'The post is in “Launch post”, with Claude’s edits.'
    },
    {
      ask: 'Ask DeepSeek and GPT-OSS to fix the login bug, then have Mistral pick the better fix.',
      steps: [
        { to: 'deepseek', text: 'Asked for a fix' },
        { to: 'gptoss', text: 'Asked for a fix' },
        { from: 'deepseek', text: 'Fix proposed' },
        { from: 'gptoss', text: 'Fix proposed' },
        { to: 'mistral', text: 'Sent both fixes to compare' },
        { from: 'mistral', text: 'Picked the GPT-OSS fix' }
      ],
      done: 'GPT-OSS’s fix is in “Login bug”: it also handles expired sessions.'
    },
    {
      ask: 'Where does the website project stand?',
      steps: [
        { from: 'sol', text: 'Read “Homepage copy”' },
        { from: 'claude', text: 'Read “Hero animation”' },
        { from: 'grok', text: 'Read “Launch checklist”' }
      ],
      done: 'The copy is final. The hero animation needs one more pass, and two checklist items are open.'
    }
  ];

  var timers = [];
  function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
  function clear() {
    timers.forEach(clearTimeout); timers = [];
    packetsG.textContent = '';
    Object.keys(nodes).forEach(function (id) { nodes[id].classList.remove('on'); edges[id].classList.remove('on'); });
  }

  function restart(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }

  function packet(a, b, ms) {
    var c = document.createElementNS(SVG, 'circle');
    c.setAttribute('r', 4.5); c.setAttribute('class', 'packet');
    packetsG.appendChild(c);
    var anim = c.animate([
      { transform: 'translate(' + a.x + 'px,' + a.y + 'px)' },
      { transform: 'translate(' + b.x + 'px,' + b.y + 'px)' }
    ], { duration: ms, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' });
    anim.onfinish = function () { c.remove(); };
  }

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
      restart(core, 'beat');
      var t = 500;
      s.steps.forEach(function (st) {
        var id = st.to || st.from;
        later(function () {
          nodes[id].classList.add('on'); edges[id].classList.add('on');
          if (st.to) packet(CENTER, points[id], 850);
          else packet(points[id], CENTER, 850);
        }, t);
        later(function () {
          if (st.from) restart(core, 'beat');
          addLine(st.to ? 'NICE → ' + NAMES[id] : 'NICE ← ' + NAMES[id], st.text);
        }, t + 850);
        later(function () { nodes[id].classList.remove('on'); edges[id].classList.remove('on'); }, t + 1300);
        t += 1350;
      });
      later(function () { addLine('NICE → You', s.done, true); restart(core, 'beat'); }, t + 200);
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
