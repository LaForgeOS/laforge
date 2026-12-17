/* ═══════════════════════════════════════════════════════════════════
   NICE — Voice Engine
   A spoken conversation, turn by turn, run here in the page:

     listening → thinking → speaking → listening …

   Hearing is the browser's speech recognition, or in the desktop app,
   whose Chromium has no speech service behind that API, LocalHearing: a
   model run on the device (recognizer() chooses). A turn is taken as said
   once words have come and then a moment of quiet. Thinking is the
   caller's (opts.ask: the words in, the reply out). Speaking is the
   theme's voice (CoreVoice). While it speaks, the microphone's level is
   watched: a voice over it, or interrupt(), stops the speech and listens.

   The engine owns no screen. It reports through opts:
     onState(state)   'listening' | 'thinking' | 'speaking' | 'muted' | 'off'
     onHeard(text)    the user's words so far, as they come
     onSaid(text)     the reply, as it starts to be spoken
     onLevel(0..1)    the microphone's level, for a meter
     onError(code)    'mic-blocked' | 'mic-missing' | 'speech-unreachable' | 'no-reply'
                      | 'voice-credit' | 'voice-signed-out' | 'voice-blocked'
                      | 'voice-unavailable'
                      | whatever opts.ask reported as its error
     stopAsk()        called to abandon a reply being thought of

═══════════════════════════════════════════════════════════════════ */

const VoiceEngine = (() => {
  const SILENCE_MS = 1100;   // quiet after the last word before the turn is taken
  const RESTART_MS = 200;    // before listening again after the service ends on its own
  const BARGE_LEVEL = 0.3;   // the level a voice must hold to interrupt the speech…
  const BARGE_MS = 350;      // …for this long
  const LEVEL_EVERY = 60;    // ms between level readings
  const SPEAK_MAX = 900;     // characters of one reply that are spoken

  /**
   * What hears the user here, shaped as the browser's SpeechRecognition:
   * the browser's own, or in the desktop app LocalHearing's, made on the
   * device. Null where neither can. Dictation in the prompt uses it too.
   */
  function recognizer() {
    if (typeof window === 'undefined') return null;
    if (window.NiceDesktop) {
      return typeof LocalHearing !== 'undefined' && LocalHearing.supported() ? LocalHearing.Recognition : null;
    }
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
  }
  const _SR = recognizer;

  /** Whether a spoken conversation can be had here at all. */
  function supported() { return !!_SR(); }

  /** Whether what hears is a model on this device, which is fetched the first time. */
  function hearsLocally() { const SR = _SR(); return !!(SR && SR.local); }

  let _s = null; // the conversation in progress

  function state() { return _s ? _s.state : 'off'; }

  function _set(s, next) {
    if (_s !== s || s.state === next) return;
    s.state = next;
    if (typeof CoreReactor !== 'undefined') {
      CoreReactor.setState(next === 'thinking' ? 'streaming' : next === 'speaking' ? 'speaking' : next === 'listening' ? 'listening' : 'idle');
      if (next !== 'speaking' && next !== 'listening') CoreReactor.setVol(0);
    }
    if (s.opts.onState) { try { s.opts.onState(next); } catch {} }
  }

  const _tell = (s, fn, arg) => { if (_s === s && s.opts[fn]) { try { s.opts[fn](arg); } catch {} } };

  /* ── Speaking text: what a voice can say ── */
  function speakable(text, max = SPEAK_MAX) {
    let t = String(text == null ? '' : text)
      .replace(/```[\s\S]*?```/g, ' (code, on screen) ')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/\S+/g, ' a link ')
      .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
      .replace(/[*_~#|]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (t.length <= max) return t;
    // Cut at the end of a sentence where one falls late enough.
    const cut = t.slice(0, max);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
    return (end > max * 0.5 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '')) + ' The rest is on screen.';
  }

  /* ── The microphone's level: a meter, and the way to interrupt ── */
  async function _openMic(s) {
    const media = typeof navigator !== 'undefined' && navigator.mediaDevices;
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!media || !media.getUserMedia || !AC || typeof requestAnimationFrame !== 'function') return;
    // This opening. The microphone answers a moment after it is asked for:
    // one turned off meanwhile (_closeMic), or asked for again, is let go
    // of when it does, so none is left open with nothing to close it.
    const mine = s.mic = {};
    let stream = null;
    // Echo cancelling keeps the speech coming out of the speakers from
    // reading as a voice coming in.
    try { stream = await media.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); } catch { return; }
    const drop = () => { try { stream.getTracks().forEach(t => t.stop()); } catch {} };
    if (_s !== s || s.mic !== mine) { drop(); return; }
    let ctx = null, node = null;
    try {
      ctx = new AC();
      // Made after the tap, it may start suspended (Safari): a suspended
      // meter reads silence, and then nothing can speak over the reply.
      if (ctx.state === 'suspended' && ctx.resume) { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); }
      node = ctx.createAnalyser();
      node.fftSize = 256;
      ctx.createMediaStreamSource(stream).connect(node);
    } catch { drop(); try { ctx && ctx.close(); } catch {} return; }
    const buf = new Uint8Array(node.fftSize);
    let last = 0;
    const tick = (now) => {
      if (_s !== s || s.mic !== mine) return;
      s.frame = requestAnimationFrame(tick);
      if (now - last < LEVEL_EVERY) return;
      last = now;
      node.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
      const level = s.muted ? 0 : Math.min(1, Math.sqrt(sum / buf.length) * 5);
      _tell(s, 'onLevel', level);
      if (s.state === 'listening' && typeof CoreReactor !== 'undefined') (CoreReactor.follow || CoreReactor.setVol)(level);
      if (s.state !== 'speaking' || s.muted) { s.loudSince = 0; return; }
      if (level < BARGE_LEVEL) { s.loudSince = 0; return; }
      if (!s.loudSince) s.loudSince = now;
      else if (now - s.loudSince >= BARGE_MS) interrupt();
    };
    s.closeMic = () => {
      if (s.frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(s.frame);
      drop();
      try { ctx.close(); } catch {}
    };
    s.frame = requestAnimationFrame(tick);
  }

  // Lets go of the microphone, and of one still being opened.
  function _closeMic(s) {
    s.mic = null;
    if (s.closeMic) { s.closeMic(); s.closeMic = null; }
  }

  /* ── Listening ── */
  function _dropSR(s) {
    clearTimeout(s.timer); s.timer = null;
    clearTimeout(s.again); s.again = null;
    const sr = s.sr;
    s.sr = null;
    if (sr) { sr.onresult = sr.onerror = sr.onend = null; try { sr.abort(); } catch {} }
  }

  function _listen(s) {
    if (_s !== s) return;
    _dropSR(s);
    if (s.muted) { _set(s, 'muted'); return; }
    s.heard = '';
    _set(s, 'listening');
    const SR = _SR();
    if (!SR) { _tell(s, 'onError', 'speech-unreachable'); stop(); return; }
    const sr = s.sr = new SR();
    // A recognizer that waits for the quiet itself says how much more to wait.
    const quiet = Number.isFinite(SR.QUIET_MS) ? SR.QUIET_MS : SILENCE_MS;
    sr.lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
    sr.interimResults = true;
    sr.continuous = true;
    sr.onresult = (ev) => {
      if (_s !== s || s.sr !== sr) return;
      let said = '';
      for (let i = 0; i < ev.results.length; i++) said += ev.results[i][0].transcript;
      s.heard = said.replace(/\s+/g, ' ').trim();
      _tell(s, 'onHeard', s.heard);
      clearTimeout(s.timer);
      s.timer = s.heard ? setTimeout(() => _quiet(s, sr), quiet) : null;
    };
    sr.onerror = (ev) => {
      if (_s !== s || s.sr !== sr) return;
      const why = ev && ev.error;
      if (why === 'not-allowed' || why === 'service-not-allowed') { _tell(s, 'onError', 'mic-blocked'); stop(); }
      else if (why === 'network') { _tell(s, 'onError', 'speech-unreachable'); stop(); }
      // No microphone, or one that cannot be read: listening again would
      // only ask for it over and over, with 'Listening' on screen.
      else if (why === 'audio-capture') { _tell(s, 'onError', 'mic-missing'); stop(); }
      // no-speech and aborted end it quietly: onend listens again.
    };
    sr.onend = () => {
      if (_s !== s || s.sr !== sr) return;
      s.sr = null;
      // It ends on its own after a long quiet. With words waiting, that is
      // the turn; with none, it listens again.
      if (s.heard) { _turn(s); return; }
      s.again = setTimeout(() => { if (_s === s && s.state === 'listening') _listen(s); }, RESTART_MS);
    };
    try { sr.start(); } catch { s.sr = null; _tell(s, 'onError', 'speech-unreachable'); stop(); }
  }

  // The quiet has come: the turn, unless the recognizer is still making the
  // words of what was said (LocalHearing says so), in which case it waits.
  function _quiet(s, sr) {
    if (_s !== s || s.sr !== sr) return;
    if (sr.hearing) { s.timer = setTimeout(() => _quiet(s, sr), 100); return; }
    _turn(s);
  }

  /* ── Thinking, then speaking ── */
  async function _turn(s) {
    if (_s !== s || s.state !== 'listening') return;
    const text = s.heard;
    _dropSR(s);
    if (!text) { _listen(s); return; }
    _set(s, 'thinking');
    const turn = s.turn = {};
    let res = null;
    try { res = await s.opts.ask(text); } catch (e) { res = { error: 'no-reply' }; }
    // Stopped, or interrupted while it thought: this reply is not spoken.
    if (_s !== s || s.turn !== turn || s.state !== 'thinking') return;
    if (!res || res.error || !String(res.text || '').trim()) {
      _tell(s, 'onError', (res && res.error) || 'no-reply');
      _listen(s);
      return;
    }
    _tell(s, 'onSaid', res.text);
    _set(s, 'speaking');
    s.loudSince = 0;
    const done = () => { if (_s === s && s.turn === turn && s.state === 'speaking') _listen(s); };
    if (typeof CoreVoice === 'undefined') { done(); return; }
    CoreVoice.speak(speakable(res.text), {
      onError: (why) => _tell(s, 'onError', 'voice-' + why),
      onEnd: done,
    });
  }

  /* ── Controls ── */
  /** Begin a conversation. Returns false where there is no speech recognition. */
  function start(opts) {
    if (_s) stop();
    if (!supported() || !opts || typeof opts.ask !== 'function') return false;
    const s = _s = { opts, state: 'off', sr: null, timer: null, again: null, heard: '', muted: false, turn: null, frame: 0, loudSince: 0, mic: null, closeMic: null };
    _openMic(s);
    _listen(s);
    return true;
  }

  /** Stop it speaking, or thinking, and listen. */
  function interrupt() {
    const s = _s;
    if (!s || (s.state !== 'speaking' && s.state !== 'thinking')) return;
    const was = s.state;
    s.turn = null;
    if (was === 'thinking' && s.opts.stopAsk) { try { s.opts.stopAsk(); } catch {} }
    // Listening first, so the clip's end (stop fires it) finds nothing to do.
    _listen(s);
    if (was === 'speaking' && typeof CoreVoice !== 'undefined') CoreVoice.stop();
  }

  /**
   * The microphone off (true) or on again, without ending the conversation.
   * Off is off: the microphone itself is let go of, not only left unheard,
   * so the system's sign that it is in use goes out. It is opened again
   * when turned back on.
   */
  function setMuted(on) {
    const s = _s;
    if (!s || s.muted === !!on) return;
    s.muted = !!on;
    if (s.muted) {
      _closeMic(s);
      _tell(s, 'onLevel', 0);
      if (s.state === 'listening') { _dropSR(s); _set(s, 'muted'); }
    } else {
      _openMic(s);
      if (s.state === 'muted') _listen(s);
    }
  }

  function muted() { return !!(_s && _s.muted); }

  /** End the conversation and let go of the microphone. */
  function stop() {
    const s = _s;
    if (!s) return;
    const was = s.state;
    _dropSR(s);
    s.turn = null;
    if (was === 'thinking' && s.opts.stopAsk) { try { s.opts.stopAsk(); } catch {} }
    _closeMic(s);
    const onState = s.opts.onState;
    _s = null;
    if (typeof CoreVoice !== 'undefined') CoreVoice.stop();
    if (typeof CoreReactor !== 'undefined') { CoreReactor.setState('idle'); CoreReactor.setVol(0); }
    if (onState) { try { onState('off'); } catch {} }
  }

  return { supported, recognizer, hearsLocally, start, stop, interrupt, setMuted, muted, state, speakable, SILENCE_MS, BARGE_LEVEL, BARGE_MS, SPEAK_MAX };
})();
