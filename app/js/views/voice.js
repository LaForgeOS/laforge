/* ═══════════════════════════════════════════════════════════════════
   NICE — Voice (#/voice)
   A spoken conversation with the conductor: the theme's centerpiece in
   the middle of the screen (HAL's eye, the JARVIS reactor, a plain core
   elsewhere), what was heard and what is being said beneath it, and two
   controls: the microphone, and the way out.

   VoiceEngine runs the turns; this view shows them. What is said goes
   into the conductor's own conversation (NiceChatView.voiceTurn), so the
   same exchange is there to read on #/nice afterwards.
═══════════════════════════════════════════════════════════════════ */

const VoiceView = (() => {
  const title = 'Voice';
  const _esc = Utils.esc;
  const _attr = Utils.escAttr;

  let _el = null;
  // Which showing of the screen this is. The router hands every view the
  // same container, so a wait begun on one visit (the first download of a
  // model) cannot tell by the element that the screen was left and opened
  // again: it goes by this number.
  let _run = 0;
  let _onKey = null;
  let _watch = null;     // ResizeObserver on the stage
  let _onResize = null;
  let _menu = null;      // MutationObserver on the sidebar: it opening or closing moves the stage
  let _follow = 0;       // the frame that is following a slide, 0 when none is
  let _enter = null;     // follows the router's entrance rise on the view's container
  let _rise = null;      // MutationObserver on the container's class: the rise's start and end

  const _name = () => (typeof Conductor !== 'undefined' ? Conductor.name() : 'NICE');
  const _signedIn = () => !!State.get('user');

  function _theme() {
    return typeof Theme !== 'undefined' && Theme.getTheme && Theme.current ? Theme.getTheme(Theme.current()) : null;
  }
  // A theme with its own centerpiece draws it through CoreReactor; one
  // without (a theme the user made) gets the plain core, drawn here in the page.
  function _hasCore() {
    const t = _theme();
    return typeof CoreReactor !== 'undefined' && !!(t && t.reactor && typeof t.reactor.html === 'function');
  }

  const STATUS = {
    listening: 'Listening…',
    thinking: 'Thinking…',
    speaking: '',
    muted: 'Microphone off',
    off: '',
  };

  const ERRORS = {
    'mic-blocked': 'The microphone is blocked. Allow it for this site, then start again.',
    'mic-missing': 'The microphone could not be used. Check that one is connected and no other app is holding it, then start again.',
    'speech-unreachable': 'Speech recognition could not be reached. Check the connection, then start again.',
    'hearing-unavailable': 'The speech model could not be downloaded. Check the connection, then start again.',
    'signed-out': 'Sign in to talk.',
    'busy': 'A reply is already on its way in the chat. Say it again in a moment.',
    'no-reply': 'No reply came back. Say it again.',
    'voice-credit': 'Not enough credit for the voice. The reply is on screen.',
    'voice-signed-out': 'The voice could not be played. The reply is on screen.',
    'voice-unavailable': 'The voice could not be played. The reply is on screen.',
    'voice-language': 'This device has no voice for that language. The reply is on screen.',
    'voice-cut': 'The voice stopped early. The reply is in the chat.',
    'voice-blocked': 'The browser is holding the sound back. Tap the screen once, then say it again. The reply is on screen.',
  };

  // The desktop app has no site to allow the microphone for: it is allowed
  // in the system's own settings, and the words say where.
  function _micBlocked() {
    const d = typeof window !== 'undefined' && window.NiceDesktop;
    if (!d) return ERRORS['mic-blocked'];
    const where = d.platform === 'darwin' ? 'System Settings, under Privacy & Security, Microphone'
      : d.platform === 'win32' ? 'Settings, under Privacy & security, Microphone'
      : 'your system settings';
    return `The microphone is blocked. Allow La Forge in ${where}, then start again.`;
  }

  // A browser, on a phone above all, plays no sound the user has not asked
  // for with a tap, and a reply comes seconds after the last one. The tap
  // that opens this screen, and any tap on it, is that leave: CoreVoice
  // takes it there and then, so the replies that follow can be heard.
  if (typeof document !== 'undefined') {
    document.addEventListener('click', (e) => {
      const t = e.target;
      if (!t || !t.closest || !t.closest('.side-voice, .voice-view')) return;
      if (typeof CoreVoice !== 'undefined' && CoreVoice.prime) CoreVoice.prime();
    }, true);
  }

  /* ── Render ── */
  function render(el) {
    _el = el;
    const run = ++_run;
    el.classList.add('view-no-scroll');
    const name = _name();
    const can = typeof VoiceEngine !== 'undefined' && VoiceEngine.supported();
    const own = _hasCore();
    el.innerHTML = `
      <div class="voice-view" data-state="off">
        <header class="voice-head">
          <h1 class="sr-only">${_esc(name)}</h1>
          <a class="voice-close" href="#/nice" aria-label="End the conversation" title="End">${Utils.icon('x', 'icon-sm')}</a>
        </header>
        <button type="button" class="voice-stage" id="voice-stage" aria-label="Interrupt ${_attr(name)}">
          ${own ? '' : `<span class="voice-orb" aria-hidden="true">${typeof DefaultCore !== 'undefined' ? DefaultCore.html() : ''}</span>`}
        </button>
        <div class="voice-words">
          <p class="voice-status" id="voice-status" role="status" aria-live="polite"></p>
          <p class="voice-heard" id="voice-heard"></p>
          <p class="voice-said" id="voice-said"></p>
        </div>
        <div class="voice-controls">
          ${can ? `<button type="button" class="voice-btn" id="voice-mute" aria-pressed="false" aria-label="Turn the microphone off" title="Microphone">${Utils.icon('mic', 'icon-sm')}</button>
          <button type="button" class="voice-btn voice-start" id="voice-start" hidden>Start</button>
          <button type="button" class="voice-btn" id="voice-pick" aria-haspopup="dialog" aria-expanded="false" hidden></button>` : ''}
          <a class="voice-btn voice-end" href="#/nice">End</a>
        </div>
        <div class="voice-picker" id="voice-picker" role="dialog" aria-label="Choose ${_attr(name)}'s voice" hidden></div>
      </div>`;

    _mark('off');
    if (own) {
      CoreReactor.paint();
      CoreReactor.setVisible(true);
      document.documentElement.classList.add('voice-on');
      _place();
      const stage = el.querySelector('#voice-stage');
      if (typeof ResizeObserver === 'function') { _watch = new ResizeObserver(_place); _watch.observe(stage); }
      _onResize = () => _place();
      window.addEventListener('resize', _onResize);
      // On a phone the page slides aside with the menu. That moves the
      // stage without resizing it, so nothing above notices: follow the
      // slide now (the screen may open while the menu is still closing)
      // and whenever the menu opens or closes.
      _track();
      // The router brings the page in with a short rise, a transform on
      // this container, which moves the stage without resizing it too. It
      // starts a frame after this draw; in Safari, after the follow above
      // had ended, and the centerpiece stayed where the rise began. Follow
      // the rise, and place it once more where the rise ends.
      _enter = (e) => { if (e.target !== el) return; if (e.type === 'animationstart') _track(); else _place(); };
      for (const t of ['animationstart', 'animationend', 'animationcancel']) el.addEventListener(t, _enter);
      // The router ends the rise by taking its class off on a timer. On a
      // slow machine that can come before the animation has run, and
      // WebKit then drops it with no end or cancel event: the centerpiece
      // stayed 6px low, where the rise began. Follow the class itself too.
      if (typeof MutationObserver === 'function') {
        _rise = new MutationObserver(_track);
        _rise.observe(el, { attributes: true, attributeFilter: ['class'] });
      }
      const side = document.getElementById('app-sidebar');
      if (side && typeof MutationObserver === 'function') {
        _menu = new MutationObserver(_track);
        _menu.observe(side, { attributes: true, attributeFilter: ['class'] });
      }
    }

    el.querySelector('#voice-stage').addEventListener('click', () => { if (typeof VoiceEngine !== 'undefined') VoiceEngine.interrupt(); });
    el.querySelector('#voice-mute')?.addEventListener('click', _toggleMute);
    el.querySelector('#voice-start')?.addEventListener('click', () => {
      if (!_signedIn()) { _begin(); return; }
      State.off('user', offer);
      // Asked for now: the page redrawn (a change of theme) goes on by itself.
      if (Router.hashQuery && Router.hashQuery().start) history.replaceState(history.state, '', '#/voice');
      _showStart(false);
      _ready().then((ok) => { if (ok && _run === run) _begin(); });
    });
    // On a phone it takes Start's place: the second tap of a double isn't for it.
    el.querySelector('#voice-pick')?.addEventListener('click', (e) => { if (!Utils.secondPress(e)) _togglePicker(); });
    el.querySelector('#voice-picker')?.addEventListener('click', _onPick);
    _onKey = (e) => {
      if (!_el || e.defaultPrevented) return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      // Space speaks over it; a button in focus keeps its own Space.
      if (e.key === ' ' && !(t && (t.tagName === 'BUTTON' || t.tagName === 'A'))) {
        const s = VoiceEngine.state();
        if (s === 'speaking' || s === 'thinking') { e.preventDefault(); VoiceEngine.interrupt(); }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        // Escape closes the voice list first, then leaves.
        if (_picking) _togglePicker(false); else Router.navigate('#/nice');
      }
    };
    document.addEventListener('keydown', _onKey);
    // Space interrupts from the start: the focus is on the stage, not left
    // on the button in the menu that opened this screen. A page just opened
    // by its address had no such button, and browsers frame what it focuses.
    // The stage is the whole screen, so it is framed only for a key. The browser
    // is told so both ways: Firefox goes by the last click. A theme that is hard
    // to read is asked about meanwhile: that keeps the keyboard.
    if (navigator.userActivation?.hasBeenActive !== false && !document.querySelector('.theme-keep')) el.querySelector('#voice-stage').focus({ preventScroll: true, focusVisible: Utils.byKey() });

    if (!can) { _say('Voice needs a browser with speech recognition, such as Chrome, Edge or Safari, or the La Forge desktop app.'); return; }
    // Nobody has asked to talk yet: a theme was picked (#/voice?start=tap), or
    // the page was opened by its address, before the account is known. The
    // address says so for the page drawn again (a change of theme).
    if (!_signedIn() || (Router.hashQuery && Router.hashQuery().start === 'tap')) {
      history.replaceState(history.state, '', '#/voice?start=tap');
      State.onScoped('user', offer);
      if (State.get('user') === undefined) offer();
      return;
    }
    _ready().then((ok) => { if (ok && _run === run) _begin(); });

    // The core runs, and the microphone stays off until Start. The words
    // follow the account: this may be drawn before it is known, and one that
    // can't be checked offline stays in after all.
    function offer(user) {
      if (_run !== run) return;
      if (user === undefined && Utils.hasAuthSession()) { _say('Loading…'); return; }
      _say(user ? '' : ERRORS['signed-out']);
      _showStart(true);
      _mark(user ? 'ready' : 'off');
    }
  }

  // A model made to run on the device is fetched the first time it is
  // wanted: the one that hears (the desktop app's), then the voice. The
  // screen says so, with how far along it is, and the conversation starts
  // once they are in. Hearing that will not load ends it there; a voice
  // that will not load is not waited for: the conversation goes on, and
  // the reply stays on screen.
  async function _ready() {
    const run = _run;
    // A voice that costs credit says its price first, once. Closed with no
    // answer, the conversation waits for Start.
    if (typeof CoreVoice !== 'undefined' && CoreVoice.agree && !CoreVoice.isLocal() && !(await CoreVoice.agree())) {
      if (_run === run) { _showStart(true); _mark('ready'); }
      return false;
    }
    if (_run !== run) return false;
    if (VoiceEngine.hearsLocally && VoiceEngine.hearsLocally() && typeof LocalHearing !== 'undefined' && !LocalHearing.loaded()) {
      _say('Getting ready to hear you…');
      try {
        await LocalHearing.load((pct) => { if (_run === run) _say(`Getting ready to hear you… ${Math.round(pct)}%`); });
      } catch (e) {
        console.warn('[NICE] speech model did not load:', e && e.message ? e.message : e);
        if (_run === run) { _say(ERRORS['hearing-unavailable'], true); _showStart(true); }
        return false;
      }
    }
    await _readyVoice();
    return true;
  }

  async function _readyVoice() {
    if (typeof CoreVoice === 'undefined' || !CoreVoice.isLocal || !CoreVoice.isLocal()) return;
    if (typeof LocalVoice === 'undefined' || !LocalVoice.supported() || LocalVoice.loaded()) return;
    const name = _name();
    _say(`Getting ${name}'s voice ready…`);
    try {
      await LocalVoice.load((pct) => { if (_el) _say(`Getting ${name}'s voice ready… ${Math.round(pct)}%`); });
    } catch (e) {
      console.warn('[NICE] voice model did not load:', e && e.message ? e.message : e);
    }
  }

  // Keep the centerpiece on the stage, frame by frame, for as long as a
  // slide of the page takes (0.3s, with room to spare).
  const SLIDE_MS = 450;
  function _track() {
    if (typeof requestAnimationFrame !== 'function') { _place(); return; }
    if (_follow) cancelAnimationFrame(_follow);
    const until = Date.now() + SLIDE_MS;
    const step = () => { _place(); _follow = _el && Date.now() < until ? requestAnimationFrame(step) : 0; };
    _follow = requestAnimationFrame(step);
  }

  // The centerpiece is a fixed layer the size CoreReactor's styles give
  // it: it is put over the middle of the stage, and kept inside it.
  function _place() {
    const stage = _el && _el.querySelector('#voice-stage');
    if (!stage) return;
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const root = document.documentElement.style;
    const [ox, oy] = _origin();
    root.setProperty('--reactor-x', Math.round(r.left + r.width / 2 - ox) + 'px');
    root.setProperty('--reactor-y', Math.round(r.top + r.height / 2 - oy) + 'px');
    const core = Math.max(120, Math.round(Math.min(r.width, r.height) * 0.92));
    root.setProperty('--voice-core', core + 'px');
    // A centerpiece drawn at a fixed size (the JARVIS reactor and its
    // rings, 590px across) is scaled by this to fit a smaller stage.
    root.setProperty('--voice-fit', Math.min(1, core / JV_SIZE).toFixed(3));
  }
  const JV_SIZE = 590;

  // The centerpiece is fixed, so it is placed against the screen; but while
  // the phone menu is open the page it lives in is slid aside by a transform,
  // and then it is placed against the page instead.
  function _origin() {
    const re = document.getElementById('jv-pp-reactor');
    const host = re && re.parentElement;
    if (!host || host === document.body || host === document.documentElement) return [0, 0];
    const cs = getComputedStyle(host);
    const none = (v) => !v || v === 'none';
    if (none(cs.transform) && none(cs.filter) && none(cs.perspective)) return [0, 0];
    const h = host.getBoundingClientRect();
    return [h.left + (host.clientLeft || 0), h.top + (host.clientTop || 0)];
  }

  /* ── The conversation ── */
  function _begin() {
    if (!_el || typeof VoiceEngine === 'undefined') return;
    if (!_signedIn()) {
      if (typeof AuthModal !== 'undefined' && AuthModal.open) AuthModal.open('Sign in to talk to ' + _name());
      return;
    }
    _showStart(false);
    _text('#voice-heard', '');
    _text('#voice-said', '');
    const ok = VoiceEngine.start({
      ask: (text) => NiceChatView.voiceTurn(text),
      stopAsk: () => NiceChatView.stopVoiceTurn(),
      onState: _onState,
      onHeard: (text) => {
        _text('#voice-heard', text);
        // Talking is being here: no key or pointer moves in a conversation.
        if (text && typeof IdleTimeout !== 'undefined') IdleTimeout.use();
        // The user speaks again: what went wrong last turn has been read.
        if (text && _problem) { _problem = false; _say(STATUS.listening); }
      },
      onSaid: (text) => { _text('#voice-said', VoiceEngine.speakable(text, undefined, 'in the chat')); },
      onLevel: (v) => { if (_el) _el.querySelector('.voice-view')?.style.setProperty('--voice-level', v.toFixed(3)); },
      onError: _onError,
    });
    if (!ok) _showStart(true);
  }

  // On the page's root too, for the theme's core, which is drawn outside this view.
  function _mark(state) {
    _el.querySelector('.voice-view').dataset.state = document.documentElement.dataset.voice = state;
  }

  function _onState(state) {
    if (!_el || !_el.querySelector('.voice-view')) return;
    _mark(state);
    // A new turn clears the last one's words as the user starts speaking.
    if (state === 'listening') _text('#voice-heard', '');
    if (state === 'thinking') _text('#voice-said', '');
    // A turn that went wrong goes straight back to listening: its reason
    // stays up until the user speaks again (or the state moves on).
    if (state === 'listening' && _problem) { /* keep it */ }
    else if (state !== 'off' || !_fatal) { _problem = false; _say(STATUS[state] || ''); }
    const mute = _el.querySelector('#voice-mute');
    if (mute) {
      const off = VoiceEngine.muted();
      mute.setAttribute('aria-pressed', off ? 'true' : 'false');
      mute.setAttribute('aria-label', off ? 'Turn the microphone on' : 'Turn the microphone off');
      mute.classList.toggle('is-off', off);
    }
    // The controls follow the conversation: Start only while none runs.
    _showStart(state === 'off');
    _paintPick();
    _fatal = false;
  }

  let _fatal = false;   // an error that ended the conversation: its words stay up
  let _problem = false; // one the conversation carries on after: up until the user speaks
  function _onError(code, detail) {
    if (code === 'stopped') return; // the user spoke over it: nothing to say
    _fatal = code === 'mic-blocked' || code === 'mic-missing' || code === 'speech-unreachable';
    _problem = !_fatal;
    _say(code === 'mic-blocked' ? _micBlocked()
      : code === 'no-reply' ? Utils.plainError(detail, ERRORS[code])
      : (ERRORS[code] || ERRORS['no-reply']), true);
  }

  /* ── Choosing the voice ──
     In every theme the user may pick one of the on-device model's voices
     instead of the theme's own: they are free, and each theme keeps its own
     pick. A character's own voice (HAL's, Delamain's) heads the list. The
     list opens over the controls; a click on a voice keeps it and plays a
     line in it (a provider's voice costs credit, so it is kept unplayed).
     While the list is open the microphone is off, so the sample is not
     heard as the user speaking. The model is fetched when the list first
     needs it. */
  let _picking = false;
  let _wasMuted = false;
  const _canPick = () => typeof CoreVoice !== 'undefined' && CoreVoice.canChoose && CoreVoice.canChoose()
    && typeof LocalVoice !== 'undefined';
  const SAMPLE = () => `Hi, I'm ${_name()}. This is how I sound.`;

  // The catalog voice in use, or '' where the theme's own character speaks.
  function _voiceNow() {
    const own = CoreVoice.ownVoice();
    const all = LocalVoice.loaded() ? LocalVoice.voices() : null;
    const has = (n) => !!n && (!all || all.some(v => v.name === n));
    const pick = typeof Conductor !== 'undefined' ? Conductor.voiceChoice() : '';
    if (has(pick)) return pick;
    if (own) return '';
    const themed = (CoreVoice.themeVoice() || {}).voice;
    return has(themed) ? themed : ((all && all[0] && all[0].name) || themed || '');
  }
  const _ownLabel = () => ((CoreVoice.ownVoice() || {}).label || _name());

  function _paintPick() {
    const b = _el && _el.querySelector('#voice-pick');
    if (!b) return;
    const can = _canPick();
    b.hidden = !can;
    if (!can) return;
    const now = _voiceNow() || _ownLabel();
    b.innerHTML = `${Utils.icon('voice', 'icon-sm')}<span>${_esc(now)}</span>`;
    b.setAttribute('aria-label', `Voice: ${now}. Choose another`);
  }

  function _groupOf(v) {
    const where = { 'en-us': 'American', 'en-gb': 'British' }[String(v.locale || '').toLowerCase()];
    const who = { female: 'women', male: 'men' }[String(v.gender || '').toLowerCase()];
    return where && who ? `${where} ${who}` : 'Characters';
  }

  function _paintList() {
    const panel = _el && _el.querySelector('#voice-picker');
    if (!panel) return;
    const name = _name();
    const head = `<div class="voice-picker-head"><h2>Choose ${_esc(name)}'s voice</h2>
          <button type="button" class="voice-close" data-act="close" aria-label="Close">${Utils.icon('x', 'icon-sm')}</button></div>`;
    if (!LocalVoice.loaded()) {
      panel.innerHTML = `${head}<div class="voice-picker-list"><p class="voice-picker-note" id="voice-picker-wait" role="status">Getting the free voices ready…</p></div>`;
      return;
    }
    const now = _voiceNow();
    const own = CoreVoice.ownVoice();
    const rate = own && !own.free && typeof TokenConfig !== 'undefined' && TokenConfig.voiceRate && TokenConfig.voiceRate(own.model);
    const all = LocalVoice.voices();
    const groups = [...new Set(all.map(_groupOf))];
    const ownHtml = own ? `<div class="voice-picker-grid"><button type="button" class="voice-option" data-own aria-pressed="${now ? 'false' : 'true'}"><strong>${_esc(own.label || name)}</strong><span>${_esc(own.free
      ? `The voice made for ${name}. Free, made on this device.`
      : rate ? `From your credit, ${rate}.` : `The voice made for ${name}. It uses credit.`)}</span></button></div>
        <p class="voice-picker-note">Or one of these. They are free, and made on this device.</p>` : '';
    panel.innerHTML = `${head}
        <div class="voice-picker-list">${ownHtml}${groups.map(g => `<h3>${_esc(g)}</h3><div class="voice-picker-grid">${all.filter(v => _groupOf(v) === g).map(v =>
          `<button type="button" class="voice-option" data-voice="${_attr(v.name)}" aria-pressed="${v.name === now ? 'true' : 'false'}"><strong>${_esc(v.name)}</strong><span>${_esc(v.description || '')}</span></button>`).join('')}</div>`).join('')}</div>`;
    (panel.querySelector('.voice-option[aria-pressed="true"]') || panel.querySelector('.voice-option'))?.focus();
  }

  function _togglePicker(open) {
    const panel = _el && _el.querySelector('#voice-picker');
    const btn = _el && _el.querySelector('#voice-pick');
    if (!panel || !btn) return;
    const on = open === undefined ? !_picking : !!open;
    if (on === _picking) return;
    _picking = on;
    btn.setAttribute('aria-expanded', on ? 'true' : 'false');
    panel.hidden = !on;
    if (on) {
      if (!_canPick()) { _picking = false; panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); return; }
      _wasMuted = VoiceEngine.muted();
      VoiceEngine.interrupt();
      VoiceEngine.setMuted(true);
      _paintList();
      if (!LocalVoice.loaded()) {
        const el = _el;
        const wait = (text) => { const w = _el === el && _picking && panel.querySelector('#voice-picker-wait'); if (w) w.textContent = text; };
        Promise.resolve(LocalVoice.load((pct) => wait(`Getting the free voices ready… ${Math.round(pct)}%`))).then(
          () => { if (_el === el && _picking) { _paintList(); _paintPick(); } },
          () => wait('The free voices could not be loaded. Check the connection, then open the list again.'));
      }
    } else {
      LocalVoice.stop();
      VoiceEngine.setMuted(_wasMuted);
      btn.focus();
    }
    _onState(VoiceEngine.state());
    if (on) _say('Pick a voice to hear it.');
  }

  function _onPick(e) {
    if (e.target.closest('[data-act="close"]')) { _togglePicker(false); return; }
    const b = e.target.closest('.voice-option');
    if (!b) return;
    const own = CoreVoice.ownVoice();
    const mark = () => {
      _el.querySelectorAll('.voice-option').forEach(x => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
      _paintPick();
    };
    if (b.hasAttribute('data-own')) {
      // Back to the character's own voice. One from a provider is not played
      // here: it costs credit, at the price on its button.
      Conductor.setVoice('');
      if (CoreVoice.agreed) CoreVoice.agreed();
      mark();
      if (own && own.free) { LocalVoice.speak(SAMPLE(), own, {}); _say('Pick a voice to hear it.'); }
      else { LocalVoice.stop(); _say(`${_ownLabel()} uses credit, so it is not played here.`); }
      return;
    }
    const name = b.dataset.voice;
    // In a plain theme, its own voice needs no choice kept: it follows the theme again.
    const themed = CoreVoice.themeVoice() || {};
    Conductor.setVoice(!own && name === themed.voice ? '' : name);
    mark();
    const tv = CoreVoice.getConfig() || {};
    LocalVoice.speak(SAMPLE(), { voice: name, speed: tv.speed }, {});
    _say('Pick a voice to hear it.');
  }

  function _toggleMute() {
    VoiceEngine.setMuted(!VoiceEngine.muted());
    _onState(VoiceEngine.state());
  }

  function _showStart(on) {
    const b = _el && _el.querySelector('#voice-start');
    if (b) b.hidden = !on;
    const m = _el && _el.querySelector('#voice-mute');
    if (m) m.hidden = !!on;
  }

  function _text(sel, text) {
    const n = _el && _el.querySelector(sel);
    if (n) n.textContent = text || '';
  }
  function _say(text, problem) {
    const n = _el && _el.querySelector('#voice-status');
    if (!n) return;
    n.textContent = text || '';
    n.classList.toggle('is-problem', !!problem && !!text);
  }

  function destroy() {
    _run++;
    if (typeof VoiceEngine !== 'undefined') VoiceEngine.stop();
    if (_onKey) document.removeEventListener('keydown', _onKey);
    if (_onResize) window.removeEventListener('resize', _onResize);
    if (_watch) { try { _watch.disconnect(); } catch {} }
    if (_menu) { try { _menu.disconnect(); } catch {} }
    if (_rise) { try { _rise.disconnect(); } catch {} }
    if (_follow && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(_follow);
    if (_enter && _el) for (const t of ['animationstart', 'animationend', 'animationcancel']) _el.removeEventListener(t, _enter);
    _onKey = null; _onResize = null; _watch = null; _menu = null; _rise = null; _follow = 0; _enter = null; _fatal = false; _problem = false; _picking = false;
    if (typeof CoreReactor !== 'undefined') CoreReactor.setVisible(false);
    const root = document.documentElement;
    root.classList.remove('voice-on');
    delete root.dataset.voice;
    root.style.removeProperty('--reactor-x');
    root.style.removeProperty('--reactor-y');
    root.style.removeProperty('--voice-core');
    root.style.removeProperty('--voice-fit');
    _el = null;
  }

  return { title, ownHead: true, render, destroy };
})();
