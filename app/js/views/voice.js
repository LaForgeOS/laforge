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
  let _onKey = null;
  let _watch = null;     // ResizeObserver on the stage
  let _onResize = null;

  const _name = () => (typeof Conductor !== 'undefined' ? Conductor.name() : 'NICE');
  const _signedIn = () => !!State.get('user');

  function _theme() {
    return typeof Theme !== 'undefined' && Theme.getTheme && Theme.current ? Theme.getTheme(Theme.current()) : null;
  }
  // A theme with its own centerpiece draws it through CoreReactor; one
  // without (NICE) gets the plain core, drawn here in the page.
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
    'speech-unreachable': 'Speech recognition could not be reached. Check the connection, then start again.',
    'signed-out': 'Sign in to talk.',
    'busy': 'A reply is already on its way in the chat. Say it again in a moment.',
    'no-reply': 'No reply came back. Say it again.',
    'voice-credit': 'Not enough credit for the voice. The reply is on screen.',
    'voice-signed-out': 'The voice could not be played. The reply is on screen.',
    'voice-unavailable': 'The voice could not be played. The reply is on screen.',
  };

  /* ── Render ── */
  function render(el) {
    _el = el;
    el.classList.add('view-no-scroll');
    const name = _name();
    const can = typeof VoiceEngine !== 'undefined' && VoiceEngine.supported();
    const own = _hasCore();
    el.innerHTML = `
      <div class="voice-view" data-state="off">
        <header class="voice-head">
          <span class="voice-name">${Utils.icon('sparkle', 'icon-sm')}<span>${_esc(name)}</span></span>
          <a class="voice-close" href="#/nice" aria-label="End the conversation" title="End">${Utils.icon('x', 'icon-sm')}</a>
        </header>
        <button type="button" class="voice-stage" id="voice-stage" aria-label="Interrupt ${_attr(name)}" tabindex="-1">
          ${own ? '' : `<span class="voice-orb" aria-hidden="true">${typeof DefaultCore !== 'undefined' ? DefaultCore.html() : ''}</span>`}
        </button>
        <div class="voice-words">
          <p class="voice-status" id="voice-status" role="status" aria-live="polite"></p>
          <p class="voice-heard" id="voice-heard"></p>
          <p class="voice-said" id="voice-said"></p>
        </div>
        <div class="voice-controls">
          ${can ? `<button type="button" class="voice-btn" id="voice-mute" aria-pressed="false" aria-label="Turn the microphone off" title="Microphone">${Utils.icon('mic', 'icon-sm')}</button>
          <button type="button" class="voice-btn voice-start" id="voice-start" hidden>Start</button>` : ''}
          <a class="voice-btn voice-end" href="#/nice">End</a>
        </div>
      </div>`;

    if (own) {
      CoreReactor.paint();
      CoreReactor.setVisible(true);
      document.documentElement.classList.add('voice-on');
      _place();
      const stage = el.querySelector('#voice-stage');
      if (typeof ResizeObserver === 'function') { _watch = new ResizeObserver(_place); _watch.observe(stage); }
      _onResize = () => _place();
      window.addEventListener('resize', _onResize);
    }

    el.querySelector('#voice-stage').addEventListener('click', () => { if (typeof VoiceEngine !== 'undefined') VoiceEngine.interrupt(); });
    el.querySelector('#voice-mute')?.addEventListener('click', _toggleMute);
    el.querySelector('#voice-start')?.addEventListener('click', _begin);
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
        Router.navigate('#/nice');
      }
    };
    document.addEventListener('keydown', _onKey);

    if (!can) { _say('Voice needs a browser with speech recognition, such as Chrome, Edge or Safari. It is not in the desktop app yet.'); return; }
    if (!_signedIn()) { _say(ERRORS['signed-out']); _showStart(true); return; }
    _ready().then(() => { if (_el === el) _begin(); });
  }

  // A voice made on the device is fetched the first time it is wanted: the
  // screen says so, with how far along it is, and the conversation starts
  // once it is in. One that will not load is not waited for: the
  // conversation goes on, and the reply stays on screen.
  async function _ready() {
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

  // The centerpiece is a fixed layer the size CoreReactor's styles give
  // it: it is put over the middle of the stage, and kept inside it.
  function _place() {
    const stage = _el && _el.querySelector('#voice-stage');
    if (!stage) return;
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const root = document.documentElement.style;
    root.setProperty('--reactor-x', Math.round(r.left + r.width / 2) + 'px');
    root.setProperty('--reactor-y', Math.round(r.top + r.height / 2) + 'px');
    root.setProperty('--voice-core', Math.max(120, Math.round(Math.min(r.width, r.height) * 0.92)) + 'px');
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
      onHeard: (text) => { _text('#voice-heard', text); },
      onSaid: (text) => { _text('#voice-said', VoiceEngine.speakable(text)); },
      onLevel: (v) => { if (_el) _el.querySelector('.voice-view')?.style.setProperty('--voice-level', v.toFixed(3)); },
      onError: _onError,
    });
    if (!ok) _showStart(true);
  }

  function _onState(state) {
    const root = _el && _el.querySelector('.voice-view');
    if (!root) return;
    root.dataset.state = state;
    // A new turn clears the last one's words as the user starts speaking.
    if (state === 'listening') _text('#voice-heard', '');
    if (state === 'thinking') _text('#voice-said', '');
    if (state !== 'off' || !_fatal) _say(STATUS[state] || '');
    const mute = _el.querySelector('#voice-mute');
    if (mute) {
      const off = VoiceEngine.muted();
      mute.setAttribute('aria-pressed', off ? 'true' : 'false');
      mute.setAttribute('aria-label', off ? 'Turn the microphone on' : 'Turn the microphone off');
      mute.classList.toggle('is-off', off);
    }
    if (state === 'off') _showStart(true);
    _fatal = false;
  }

  let _fatal = false; // an error that ended the conversation: its words stay up
  function _onError(code) {
    if (code === 'stopped') return; // the user spoke over it: nothing to say
    _fatal = code === 'mic-blocked' || code === 'speech-unreachable';
    _say(ERRORS[code] || ERRORS['no-reply'], true);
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
    if (typeof VoiceEngine !== 'undefined') VoiceEngine.stop();
    if (_onKey) document.removeEventListener('keydown', _onKey);
    if (_onResize) window.removeEventListener('resize', _onResize);
    if (_watch) { try { _watch.disconnect(); } catch {} }
    _onKey = null; _onResize = null; _watch = null; _fatal = false;
    if (typeof CoreReactor !== 'undefined') CoreReactor.setVisible(false);
    const root = document.documentElement;
    root.classList.remove('voice-on');
    root.style.removeProperty('--reactor-x');
    root.style.removeProperty('--reactor-y');
    root.style.removeProperty('--voice-core');
    _el = null;
  }

  return { title, ownHead: true, render, destroy };
})();
