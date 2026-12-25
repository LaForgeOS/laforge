/* ═══════════════════════════════════════════════════════════════════
   NICE — Core Voice
   The theme's voice, spoken. Each theme declares its voice on its THEMES
   entry ({ provider, voice, speed, model?, settings?, label }); the
   `nice-tts` edge function resolves the name to a voice at the provider
   (ElevenLabs) and streams the audio back.

   Playback: chunked audio/mpeg played as it arrives through MediaSource
   where the browser has it, and as one buffered clip where it does not.
   While a clip plays it drives the centerpiece: CoreReactor goes to
   'speaking' and reads the clip's level. What comes after (listening
   again, idle) is the caller's: pass onEnd, which fires on a natural end,
   an error, a refusal and an explicit stop() alike. onError(reason) says
   why nothing played: 'credit', 'signed-out', 'blocked', 'unavailable', or
   'language' (LocalVoice: no voice on the device speaks it).

   A theme whose voice is made on the device (provider 'phonon') is
   spoken by LocalVoice, with the same hooks and nothing sent anywhere.
   Such a voice may carry `pitch` and `fx` (LocalVoice shapes it with them).

   In any theme the user may choose one of the on-device voices instead of
   the theme's own (the voice screen's list): that choice is free, and is
   kept per theme. A theme with a voice from a provider also names a
   `spare`, the on-device voice that speaks for it once credit has run out.
   A provider's voice costs credit, so its price is said and taken first,
   once (agree()). nice-tts is sent that price, and charges only at it.

   A browser will not start sound the user has not asked for. Safari, on a
   phone above all, counts a reply spoken seconds after the last tap as
   exactly that, and refuses it. So every clip plays through one audio
   element, and prime(), called from a tap, plays a moment of silence
   through it: from then on that element may play when it likes. A clip
   that is refused all the same ends with onError('blocked').
═══════════════════════════════════════════════════════════════════ */
const CoreVoice = (() => {
  const ANSWER_WAIT = 30000;
  let _audio = null;
  let _blobUrl = null;
  let _abort = null;
  let _endHook = null;
  let _mediaSource = null;
  let _reader = null;
  // The credit there was when the edge function answered 402 (not enough
  // for voice): no more clips are asked for until there is more.
  let _refusedAt = null;
  const _credit = () => (typeof State !== 'undefined' && typeof TokenConfig !== 'undefined' ? TokenConfig.availableMicros(State.get('token_balance')) : 0);
  const _noCredit = () => _refusedAt !== null && _credit() <= _refusedAt;
  let _player = null;    // the one element every clip plays through
  let _primed = false;   // whether a tap has given it leave to play
  let _silence = null;   // the address of a moment of silence

  // A twentieth of a second of silence (a WAV: 8 kHz, 8-bit, mono), made
  // here and held as a blob, which is where the page may take sound from.
  function _silenceUrl() {
    if (_silence) return _silence;
    const n = 400, b = new Uint8Array(44 + n), v = new DataView(b.buffer);
    const put = (at, str) => { for (let i = 0; i < str.length; i++) b[at + i] = str.charCodeAt(i); };
    put(0, 'RIFF'); v.setUint32(4, 36 + n, true); put(8, 'WAVEfmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
    put(36, 'data'); v.setUint32(40, n, true); b.fill(128, 44);
    _silence = URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
    return _silence;
  }

  function _playerEl() {
    if (!_player) {
      _player = new Audio();
      // ManagedMediaSource (Safari) is refused by an element that could
      // hand its sound to AirPlay, which cannot play such a source.
      try { _player.disableRemotePlayback = true; } catch {}
    }
    return _player;
  }

  /**
   * Take the user's leave to play sound. Call it from a tap or a key press,
   * while the browser still counts it as theirs: the audio element plays a
   * moment of silence, and the audio contexts that meter and make speech
   * are started. Costs nothing to call again.
   */
  function prime() {
    if (typeof CoreReactor !== 'undefined' && CoreReactor.unlock) CoreReactor.unlock();
    if (typeof LocalVoice !== 'undefined' && LocalVoice.unlock) LocalVoice.unlock();
    // Not over a clip that is playing: it has leave already.
    if (_primed || _audio || typeof Audio !== 'function') return;
    try {
      const el = _playerEl(), quiet = _silenceUrl();
      el.src = quiet;
      const p = el.play();
      _primed = true;
      if (p && typeof p.then === 'function') {
        p.then(
          () => { if (!_audio && el.src === quiet) el.pause(); },
          (e) => { if (e && e.name === 'NotAllowedError') _primed = false; });
      }
    } catch {}
  }

  // Start a clip. A browser that refuses it says so here, not on the
  // element: the caller hears 'blocked', and the clip is over.
  function _start(audio, abortCtrl, fail) {
    let p = null;
    try { p = audio.play(); } catch (e) { p = Promise.reject(e); }
    if (!p || typeof p.catch !== 'function') return;
    p.catch((e) => {
      // Stopped, or a newer clip has taken over: that end is dealt with.
      if (_abort !== abortCtrl) return;
      if (!e || e.name !== 'NotAllowedError') return;
      _primed = false;
      try { abortCtrl.abort(); } catch {}
      fail('blocked');
    });
  }

  /** The voice the open theme declares, whatever the user has chosen. */
  function themeVoice() {
    if (typeof Theme === 'undefined' || !Theme.getTheme) return null;
    const id = (typeof Theme.current === 'function')
      ? Theme.current()
      : (document.documentElement.getAttribute('data-theme') || '');
    const t = Theme.getTheme(id);
    return (t && t.voice) ? t.voice : null;
  }

  // A plain voice from the on-device catalog (NICE's Delia), as against a
  // character's: one from a provider (HAL's) or one shaped here (Delamain's).
  const _plain = (tv) => !!tv && tv.provider === 'phonon' && !tv.pitch && !tv.fx;
  const _canLocal = () => typeof LocalVoice !== 'undefined' && LocalVoice.supported();

  /** The voice to speak in now: the user's pick for this theme, or the theme's own. */
  function getConfig() {
    const tv = themeVoice();
    if (!tv || !_canLocal() || typeof Conductor === 'undefined' || !Conductor.voiceChoice) return tv;
    const pick = Conductor.voiceChoice();
    if (!pick) return tv;
    // In a plain theme the pick replaces only the name; a character's
    // settings (provider, model, pitch, effect) do not carry over to it.
    return _plain(tv) ? { ...tv, voice: pick } : { provider: 'phonon', voice: pick, speed: 1, label: tv.label };
  }

  /** The theme's own voice where it is a character's, with whether it is free; null in a plain theme. */
  function ownVoice() {
    const tv = themeVoice();
    return tv && !_plain(tv) ? { ...tv, free: tv.provider === 'phonon' } : null;
  }

  // What speaks for a provider's voice once credit has run out: the theme's
  // stand-in from the on-device catalog, which costs nothing.
  function _spare(tv) {
    if (!tv || tv.provider === 'phonon' || !_canLocal()) return null;
    return { provider: 'phonon', voice: tv.spare, speed: 1 };
  }

  const _local = (tv) => !!tv && tv.provider === 'phonon' && typeof LocalVoice !== 'undefined';

  // The price taken for a provider's voice, kept on this device for the
  // account. A higher one is asked about again.
  const _price = (tv) => (typeof TokenConfig !== 'undefined' && TokenConfig.voicePrice(tv.model)) || 0;
  const _priceKey = () => Utils.KEYS.voicePrice((State.get('user') || {}).id);
  let _took = {};
  function _taken(price) {
    let was = _took[_priceKey()] || 0;
    try { was = Math.max(was, Number(localStorage.getItem(_priceKey())) || 0); } catch { /* storage blocked */ }
    return price > 0 && was + 1e-9 >= price;
  }
  function _take(price) {
    _took[_priceKey()] = price;
    try { localStorage.setItem(_priceKey(), String(price)); } catch { /* for as long as the page is open, then */ }
  }
  // Nobody to ask about a price: signed out, or no credit. The server says which.
  const _cannotPay = () => !State.get('user') || (State.get('balance_read') === true && _credit() <= 0);

  /**
   * Say, the first time, what the voice in use costs, and ask if it may
   * speak. Call it from the tap that asks for speech. Resolves to false when
   * the question was closed with no answer: then nothing is to be said.
   */
  async function agree() {
    const tv = getConfig(), price = tv && !_local(tv) ? _price(tv) : 0;
    if (!price || _taken(price) || _noCredit() || _cannotPay() || typeof Confirm === 'undefined') return true;
    const spare = _spare(tv);
    const yes = await Confirm.ask({
      title: `Use the ${tv.label || 'theme'} voice?`,
      message: `It costs ${TokenConfig.voiceRate(tv.model)} from your credit. An answer of 300 characters is about ${Math.round(price * 30)}\u00a0cents.`,
      confirm: 'Use it',
      cancel: spare ? 'Use a free voice' : 'No',
      dismissed: null,
    });
    if (yes) _take(price);
    else if (yes === false && spare && typeof Conductor !== 'undefined') Conductor.setVoice(spare.voice);
    return yes !== null;
  }

  /** The voice in use was picked with its price in view: nothing to ask. */
  function agreed() {
    const tv = getConfig();
    if (tv && !_local(tv) && _price(tv)) _take(_price(tv));
  }

  function isSpeaking() { return (!!_audio && !_audio.paused) || (typeof LocalVoice !== 'undefined' && LocalVoice.isSpeaking()); }

  // Detect the best available progressive-playback path for audio/mpeg.
  // Returns 'managed' (Safari iOS 17.1+), 'standard' (Chrome/Firefox/Edge),
  // or null (fall back to buffered blob playback).
  function _pickStreamPath() {
    if (typeof window === 'undefined') return null;
    try {
      if ('ManagedMediaSource' in window
          && typeof window.ManagedMediaSource.isTypeSupported === 'function'
          && window.ManagedMediaSource.isTypeSupported('audio/mpeg')) {
        return 'managed';
      }
      if ('MediaSource' in window
          && typeof window.MediaSource.isTypeSupported === 'function'
          && window.MediaSource.isTypeSupported('audio/mpeg')) {
        return 'standard';
      }
    } catch {}
    return null;
  }

  // `broke` ends a clip that did not come whole, and says it has.
  function _wireAudioLifecycle(audio, abortCtrl, opts, direct, broke) {
    audio.onplay = () => {
      // Generation guard — same token speak()'s async steps use. The play
      // event is queued by play() and can fire AFTER a newer speak() or a
      // stop() (theme switch / mute) has superseded this clip. Without the
      // guard, a dead clip's onplay re-enters 'speaking' and re-attaches the
      // analyser, leaking an rAF loop against silence and freezing the core.
      if (_abort !== abortCtrl) return;
      if (typeof CoreReactor !== 'undefined') {
        CoreReactor.setState('speaking');
        CoreReactor.attachAnalyser(audio, { direct: !!direct });
      }
      if (opts && opts.onStart) { try { opts.onStart(); } catch {} }
    };
    const finish = () => {
      // Guard against finish firing for a superseded call after a newer
      // speak() has taken over _audio / _abort.
      if (_abort && _abort !== abortCtrl) return;
      if (typeof CoreReactor !== 'undefined') CoreReactor.detachAnalyser();
      if (broke && broke() !== false) return;
      _cleanup();
      const hook = _endHook; _endHook = null;
      if (hook) { try { hook(); } catch {} }
    };
    audio.onended = finish;
    audio.onerror = finish;
  }

  /**
   * Fetch a TTS clip from the `nice-tts` edge function and play it.
   * Cancels any in-flight clip first. `opts.onStart` fires on audio
   * play; `opts.onEnd` fires on natural end, error, OR explicit stop().
   */
  async function speak(text, opts) {
    const tv = getConfig();
    // Nothing to play: the caller still hears that it is over, and why.
    const skip = (why) => {
      if (opts && opts.onError) { try { opts.onError(why); } catch {} }
      if (opts && opts.onEnd) { try { opts.onEnd(); } catch {} }
    };
    if (!text || !tv) { skip('unavailable'); return; }
    // Made on this device: no server, no credit.
    if (_local(tv)) { stop(); return LocalVoice.speak(text, tv, opts); }
    // Its price not taken, it does not speak: the free stand-in does.
    const price = _price(tv), taken = _taken(price);
    if (_noCredit() || (!taken && !_cannotPay())) {
      const spare = _spare(tv);
      if (spare) { stop(); return LocalVoice.speak(text, spare, opts); }
      skip(_noCredit() ? 'credit' : 'unavailable');
      return;
    }
    const c = typeof SB !== 'undefined' ? SB.client : null;
    const supabaseUrl = c && (c.supabaseUrl || c._supabaseUrl);
    if (!supabaseUrl) { skip('unavailable'); return; }

    stop();
    _endHook = (opts && opts.onEnd) || null;
    // A clip that never plays (refused, unreachable) ends for the caller too.
    let failed = false;
    const fail = (why) => {
      if (failed || (_abort && _abort !== abortCtrl)) return;
      failed = true;
      _cleanup();
      if (opts && opts.onError) { try { opts.onError(why); } catch {} }
      const hook = _endHook; _endHook = null;
      if (hook) { try { hook(); } catch {} }
    };
    // Capture our controller locally so this call's fetch uses OUR signal,
    // not whatever a later speak() overwrites `_abort` with. Also used as a
    // generation token — if `_abort` has changed by the time async work
    // resumes, a newer speak() has superseded us and we must bail before
    // clobbering the newer call's state.
    const abortCtrl = new AbortController();
    _abort = abortCtrl;
    const signal = abortCtrl.signal;

    try {
      const session = (await c.auth.getSession())?.data?.session;
      if (_abort !== abortCtrl) return;
      // Half a minute with no answer is no voice: a conversation waits on it.
      let late = 0;
      const none = new Promise((_, no) => { late = setTimeout(() => { no(new Error('No answer')); abortCtrl.abort(); }, ANSWER_WAIT); });
      const res = await Promise.race([none, fetch(supabaseUrl + '/functions/v1/nice-tts', {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'apikey': SB._key,
          ...(session ? { 'Authorization': 'Bearer ' + session.access_token } : {}),
        },
        body: JSON.stringify({ text, provider: tv.provider, voice: tv.voice, speed: tv.speed, model: tv.model, voice_settings: tv.settings, ...(taken ? { shown_rate: price } : {}) }),
      })]).finally(() => clearTimeout(late));

      // 402: not enough credit for this clip. Said once; no more are asked
      // for. Where a voice can be made on the device, this reply and the
      // ones after it are spoken in the theme's free stand-in.
      if (res.status === 402) {
        let why = null;
        try { why = await res.json(); } catch { /* no reason given */ }
        const dearer = !!why && why.code === 'price_changed';
        // More than was said, now: asked about again the next time.
        if (dearer) TokenConfig.raiseVoice(tv.model, why.rate);
        else _refusedAt = _credit();
        const spare = _spare(tv);
        if (!dearer && typeof Notify !== 'undefined' && Notify.send) {
          const said = spare
            ? 'Replies are spoken in a free voice for now. Add credit on the Credit page to hear this theme\'s own.'
            : 'Add credit on the Credit page to hear replies.';
          Notify.send({ title: 'Not enough credit for voice', type: 'system',
            message: typeof Subscription !== 'undefined' && Subscription.creditPage ? Subscription.creditPage(said) : said });
        }
        if (!spare) { fail(dearer ? 'unavailable' : 'credit'); return; }
        if (_abort !== abortCtrl) return;
        // The clip that never came is put away; LocalVoice has the hooks now.
        _cleanup();
        _endHook = null;
        return LocalVoice.speak(text, spare, opts);
      }
      if (res.status === 401) { fail('signed-out'); return; }
      if (!res.ok) throw new Error('TTS ' + res.status);
      if (_abort !== abortCtrl) return;

      const path = _pickStreamPath();
      if (path && res.body && typeof res.body.getReader === 'function') {
        await _playStreaming(res, abortCtrl, opts, path, fail);
      } else {
        await _playBlob(res, abortCtrl, opts, fail);
      }
    } catch (err) {
      // stop() ended it, or the browser refused it: its end has been told.
      if (failed) return;
      // Ended by a newer clip, what is here by now is that one's.
      if (err && err.name === 'AbortError') { if (_abort === abortCtrl) _cleanup(); return; }
      if (typeof Notify !== 'undefined') {
        Notify.send({ title: 'Voice unavailable', message: 'The voice service could not be reached.', type: 'error' });
      }
      fail('unavailable');
    }
  }

  // Progressive playback via MediaSource. Audio starts playing as soon as
  // the browser has decoded the first frame, which is much faster than
  // buffering the full clip — especially for v3 (1s+ TTFB savings).
  async function _playStreaming(res, abortCtrl, opts, path, fail) {
    const Mse = path === 'managed' ? window.ManagedMediaSource : window.MediaSource;
    const mse = new Mse();
    _mediaSource = mse;
    _blobUrl = URL.createObjectURL(mse);
    _audio = _playerEl();
    // Safari hands a meter nothing but silence from a clip streamed this
    // way, and a clip sent through the meter is heard only through it. So
    // there the clip plays straight out, and the core moves without it.
    let cut = false;
    _wireAudioLifecycle(_audio, abortCtrl, opts, path === 'managed', () => cut && fail('cut'));
    _audio.src = _blobUrl;

    // Wait for the MediaSource to open before adding the source buffer.
    await new Promise((resolve, reject) => {
      const onOpen = () => { mse.removeEventListener('error', onError); resolve(); };
      const onError = (e) => { mse.removeEventListener('sourceopen', onOpen); reject(e); };
      mse.addEventListener('sourceopen', onOpen, { once: true });
      mse.addEventListener('error', onError, { once: true });
    });
    if (_abort !== abortCtrl) return;

    // isTypeSupported gated this; if addSourceBuffer still throws the
    // browser is in a bad state — surface to the outer catch which fires
    // "Voice Unavailable" instead of trying to re-stream into a blob.
    const sb = mse.addSourceBuffer('audio/mpeg');

    // Append chunks serially. SourceBuffer.appendBuffer is async — the
    // next append must wait for the prior 'updateend' or it throws
    // InvalidStateError. Queue + drain pattern handles bursty reads.
    const queue = [];
    let appending = false;
    let readerDone = false;

    const tryEndOfStream = () => {
      if (_abort !== abortCtrl) return;
      if (!readerDone || appending || queue.length > 0) return;
      if (mse.readyState !== 'open') return;
      try { mse.endOfStream(); } catch {}
    };

    const pump = () => {
      if (appending || queue.length === 0) return;
      if (_abort !== abortCtrl) return;
      if (sb.updating) return;
      appending = true;
      const chunk = queue.shift();
      try {
        sb.appendBuffer(chunk);
      } catch (e) {
        appending = false;
        console.warn('[NICE] CoreVoice MSE appendBuffer error:', e);
      }
    };

    sb.addEventListener('updateend', () => {
      appending = false;
      if (queue.length > 0) pump();
      else tryEndOfStream();
    });

    // play() is fine to call before any data arrives: Audio waits for
    // canplay by itself.
    _start(_audio, abortCtrl, fail);

    const reader = res.body.getReader();
    _reader = reader;
    try {
      while (true) {
        // As long without the next part of it as without an answer: it broke off.
        let late = 0;
        const none = new Promise((_, no) => { late = setTimeout(() => no(new Error('No more of it')), ANSWER_WAIT); });
        const r = await Promise.race([none, reader.read()]).finally(() => clearTimeout(late));
        if (_abort !== abortCtrl) return;
        if (r.done) {
          readerDone = true;
          tryEndOfStream();
          break;
        }
        queue.push(r.value);
        pump();
      }
    } catch (err) {
      if (_abort !== abortCtrl || (err && err.name === 'AbortError')) return;
      // The connection dropped part-way: what came is heard to its end, and
      // then the caller is told that it broke off ('cut').
      cut = true;
      reader.cancel().catch(() => {});
      readerDone = true;
      tryEndOfStream();
    } finally {
      if (_reader === reader) _reader = null;
    }
  }

  // Fallback playback: buffer the whole response into a blob, then play.
  // Used on browsers without MediaSource for audio/mpeg (Safari < 17.1
  // and any environment without MSE). Same UX as before this PR.
  async function _playBlob(res, abortCtrl, opts, fail) {
    const blob = await res.blob();
    if (_abort !== abortCtrl) return;
    _blobUrl = URL.createObjectURL(blob);
    _audio = _playerEl();
    _wireAudioLifecycle(_audio, abortCtrl, opts);
    _audio.src = _blobUrl;
    // play() also rejects when a newer clip or stop() cuts this one off;
    // _start lets that pass, and reports only a browser's refusal.
    _start(_audio, abortCtrl, fail);
  }

  function stop() {
    if (typeof LocalVoice !== 'undefined') LocalVoice.stop();
    if (_abort) { _abort.abort(); _abort = null; }
    // Its request is ended already, so this is refused: nothing to report.
    if (_reader) { try { const p = _reader.cancel(); if (p && p.catch) p.catch(() => {}); } catch {} _reader = null; }
    if (_audio) {
      // The element is kept for the next clip. Its handlers go first, and it
      // is emptied without an error event (an empty src would raise one).
      const a = _audio;
      a.onplay = a.onended = a.onerror = null;
      try { a.pause(); a.removeAttribute('src'); a.load(); } catch {}
    }
    if (typeof CoreReactor !== 'undefined') CoreReactor.detachAnalyser();
    _cleanup();
    // Honor the documented contract: onEnd fires on explicit stop() too, so
    // the caller restores the centerpiece state. Without this a theme swap
    // mid-clip (nice.js) left jvState stuck on 'speaking' (frozen core).
    const hook = _endHook; _endHook = null;
    if (hook) { try { hook(); } catch {} }
  }

  function _cleanup() {
    if (_mediaSource) {
      // Closing an open MediaSource frees its decoder + buffers immediately;
      // leaving it open until GC keeps the audio pipeline pinned.
      try {
        if (_mediaSource.readyState === 'open') _mediaSource.endOfStream();
      } catch {}
      _mediaSource = null;
    }
    if (_blobUrl) { URL.revokeObjectURL(_blobUrl); _blobUrl = null; }
    // The element outlives the clip: what it tells belongs to no clip now.
    if (_audio) { _audio.onplay = _audio.onended = _audio.onerror = null; }
    _audio = null;
    _abort = null;
    _reader = null;
  }

  /** Whether the open theme has a voice to speak with. */
  function canSpeak() { const tv = getConfig(); return !!tv && (_local(tv) ? LocalVoice.supported() : (!_noCredit() || !!_spare(tv))); }

  /** Whether the voice in use is made on this device, and so is free. */
  function isLocal() { return _local(getConfig()); }

  /** Whether the user can choose a voice here: the theme speaks, and a voice can be made on this device. */
  function canChoose() { return !!themeVoice() && _canLocal(); }

  // For tests: as if the page had just loaded.
  function _reset() { stop(); _player = null; _primed = false; _refusedAt = null; _took = {}; }

  return { getConfig, themeVoice, ownVoice, canSpeak, isLocal, canChoose, isSpeaking, agree, agreed, speak, stop, prime, _reset };
})();
