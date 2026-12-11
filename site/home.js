/* laforgeos.com front page: the hero demo and the scroll reveals.
   The page reads whole without this file. With it, sections fade in as they
   reach the screen and each feature tile plays its demo once (style.css,
   .is-in), and the hero chat plays its scenes in a loop. People who ask
   their system for less motion get the first scene, still, and every
   section shown at once. */
(function () {
  'use strict';
  var root = document.documentElement;
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  root.classList.add('js');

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
    }, { rootMargin: '0px 0px -12% 0px', threshold: 0.15 });
    for (var k = 0; k < reveal.length; k++) io.observe(reveal[k]);
  }

  // ── Hero demo ────────────────────────────────────────────────────────
  var demo = document.querySelector('[data-demo]');
  if (!demo || still) return;
  var ask = demo.querySelector('[data-demo-ask]');
  var model = demo.querySelector('[data-demo-model]');
  var cost = demo.querySelector('[data-demo-cost]');
  var text = demo.querySelector('[data-demo-text]');
  var picker = demo.querySelector('[data-demo-picker]');
  var reply = demo.querySelector('[data-demo-reply]');

  // Each scene: the question, the model that answers it, its cost line, and
  // the answer as blocks: a paragraph, a list, code, or sources.
  var SCENES = [
    {
      ask: 'Turn these meeting notes into a launch plan for Friday.',
      model: 'Claude Opus 5.5', cost: '612 tokens · $0.011',
      blocks: [
        { p: 'Here\'s a plan that gets you to Friday:' },
        { li: ['Wednesday: freeze the feature list and write the release notes.', 'Thursday: test sign-up and checkout end to end.', 'Friday morning: ship, then post the announcement at noon.'] }
      ]
    },
    {
      ask: 'Write a SQL query for monthly revenue by plan.',
      model: 'GPT-6.2 Sol', cost: '488 tokens · $0.006',
      blocks: [
        { p: 'Group the paid invoices by month and plan:' },
        { code: 'select date_trunc(\'month\', paid_at) as month,\n       plan, sum(amount) as revenue\nfrom invoices\nwhere status = \'paid\'\ngroup by 1, 2\norder by 1, 2;' }
      ]
    },
    {
      ask: 'Find three quiet cafés in Lisbon to work from.',
      model: 'Gemini 3.5 Flash-Lite', cost: '402 tokens · Free',
      blocks: [
        { p: 'I searched the web and found three that open early, have long tables and are known for being quiet.' },
        { src: ['maps.google.com', 'yelp.com', 'timeout.com'] }
      ]
    },
    {
      ask: 'Explain this stack trace and suggest a fix.',
      model: 'Grok 4.7', cost: '930 tokens · $0.008',
      blocks: [
        { p: 'The crash comes from reading user.id before the sign-in check finishes. Wait for the session first:' },
        { code: 'const session = await getSession();\nif (!session) return redirect(\'/sign-in\');' }
      ]
    }
  ];

  var timers = [];
  function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
  function clear() { timers.forEach(clearTimeout); timers = []; }

  function flip(el, value) {
    el.classList.remove('flip');
    void el.offsetWidth; // restart the animation
    el.classList.add('flip');
    later(function () { el.textContent = value; }, 230);
  }

  function typeInto(el, value, speed, done) {
    var n = 0;
    el.textContent = '';
    el.classList.add('caret');
    (function step() {
      n++;
      el.textContent = value.slice(0, n);
      if (n < value.length) later(step, speed);
      else { el.classList.remove('caret'); done(); }
    })();
  }

  // The answer arrives a few words at a time, as a streamed reply does.
  function stream(blocks, done) {
    text.textContent = '';
    var queue = [];
    blocks.forEach(function (b) {
      var el;
      if (b.p) { el = document.createElement('p'); queue.push({ el: el, words: b.p.split(' ') }); text.appendChild(el); }
      if (b.li) {
        var ul = document.createElement('ul'); text.appendChild(ul);
        b.li.forEach(function (item) { var li = document.createElement('li'); ul.appendChild(li); queue.push({ el: li, words: item.split(' ') }); });
      }
      if (b.code) { el = document.createElement('pre'); text.appendChild(el); queue.push({ el: el, words: b.code.split(/(?<=\n)|(?= )/), raw: true }); }
      if (b.src) {
        var row = document.createElement('div'); text.appendChild(row);
        b.src.forEach(function (s) { queue.push({ el: row, chip: s }); });
      }
    });
    (function next() {
      var item = queue.shift();
      if (!item) return done();
      if (item.chip) {
        var c = document.createElement('span'); c.className = 'src fade-in'; c.textContent = item.chip; item.el.appendChild(c);
        return later(next, 180);
      }
      var w = 0;
      (function word() {
        if (item.raw) item.el.textContent += item.words[w];
        else item.el.textContent += (w ? ' ' : '') + item.words[w];
        w++;
        if (w < item.words.length) later(word, item.raw ? 24 : 45);
        else later(next, 60);
      })();
    })();
  }

  var scene = 0;
  function play() {
    var s = SCENES[scene];
    reply.style.visibility = 'hidden';
    flip(picker, s.model);
    later(function () {
      typeInto(ask, s.ask, 28, function () {
        later(function () {
          model.textContent = s.model;
          cost.textContent = '';
          reply.style.visibility = 'visible';
          reply.classList.remove('fade-in'); void reply.offsetWidth; reply.classList.add('fade-in');
          stream(s.blocks, function () {
            cost.textContent = s.cost;
            cost.classList.remove('fade-in'); void cost.offsetWidth; cost.classList.add('fade-in');
            scene = (scene + 1) % SCENES.length;
            later(play, 3400);
          });
        }, 500);
      });
    }, 700);
  }

  // Play only while the hero is on screen and the tab is in front.
  // The first scene is already on the page: hold it a moment, then go.
  var running = false, armed = false, heroSeen = true;
  function start() { if (armed && !running && heroSeen && !document.hidden) { running = true; play(); } }
  function stop() { if (running) { running = false; clear(); } }
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (e) { heroSeen = e[0].isIntersecting; heroSeen ? start() : stop(); }, { threshold: 0.2 }).observe(demo);
  }
  document.addEventListener('visibilitychange', function () { document.hidden ? stop() : start(); });
  setTimeout(function () { armed = true; scene = 1; start(); }, 2600);
})();
