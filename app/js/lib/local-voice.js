/* ═══════════════════════════════════════════════════════════════════
   NICE — Local Voice
   A voice made on this device: no server, and nothing to pay per word.
   A theme asks for it with voice: { provider: 'phonon', voice, speed }
   (CoreVoice sends such a theme's speech here).

   The model is Phonon 31M (Gradium, Apache 2.0), run by the Phonon
   WebGPU runtime (blixt/phonon, Apache 2.0) kept in app/vendor. It runs
   on the graphics chip where the browser has WebGPU and on the processor
   otherwise. The weights come from Hugging Face the first time (about
   44 MB) and from the browser's cache after that.

   Speech is played as it is made: each piece of audio is queued on an
   AudioContext the moment it arrives, so the first sound comes within a
   fraction of a second. While it plays, the level drives the centerpiece
   (CoreReactor). The caller's hooks are CoreVoice's: onStart at the first
   sound, onEnd on a natural end, a failure and stop() alike, onError
   ('unavailable') when nothing could be said.

   The model spells English. Writing it has no letters for, Japanese or
   Arabic, is said by the device's own voice for the language (the
   browser's speechSynthesis); onError('language') where it has none.

   A character's voice is shaped from one in the catalog: `pitch` plays it
   lower or higher (0.85 to 1.15, slower or faster with it), and
   fx: 'synthetic' gives it a machine's sheen.
═══════════════════════════════════════════════════════════════════ */

const LocalVoice = (() => {
  const RUNTIME = './vendor/phonon-0.1.0-36e7e5e/phonon.js';
  const LEAD = 0.04;   // seconds between a piece arriving and its sound
  const SPEED_MIN = 0.77, SPEED_MAX = 1.3;
  const PITCH_MIN = 0.85, PITCH_MAX = 1.15;
  const RATE = 24000;  // the model's samples a second

  let _tts = null;       // the model, once loaded
  let _loading = null;   // the load in progress
  let _ctx = null, _meter = null, _buf = null, _frame = 0;
  let _fx = {};          // the effects built so far, by name: where a voice goes in
  let _job = null;       // what is being said: { abort, nodes, opts, started }
  let _listeners = [];   // who hears the load's progress
  let _tapped = false;   // whether a tap has given the device's own voice leave to speak
  // Tests give their own stand-in for the runtime.
  let _import = (url) => import(url);

  /** Whether a voice can be made here at all. */
  function supported() {
    return typeof WebAssembly === 'object'
      && typeof window !== 'undefined' && !!(window.AudioContext || window.webkitAudioContext);
  }

  function loaded() { return !!_tts; }

  /** Loads the model once: a download the first time. onProgress hears percent. */
  function load(onProgress) {
    if (_tts) return Promise.resolve(_tts);
    if (!_loading) {
      _listeners = [];
      _loading = (async () => {
        const url = typeof document !== 'undefined' ? new URL(RUNTIME, document.baseURI).href : RUNTIME;
        const mod = await _import(url);
        const tts = await mod.Phonon.load({ progress: (pct) => _listeners.forEach(fn => { try { fn(Math.max(0, Math.min(100, pct))); } catch {} }) });
        _tts = tts;
        // A lost graphics device or a stopped worker: the next speech loads it again.
        if (tts.lost && typeof tts.lost.then === 'function') tts.lost.then(() => { if (_tts === tts) _tts = null; }, () => {});
        return tts;
      })().finally(() => { _loading = null; });
    }
    if (onProgress) _listeners.push(onProgress);
    return _loading;
  }

  /** The model's voices: [{ name, gender, locale, description }]. Empty until loaded. */
  function voices() { return _tts ? [...(_tts.voices || [])] : []; }

  /* ── The level of what is playing, for the centerpiece ── */
  function _watch() {
    if (_frame || typeof requestAnimationFrame !== 'function') return;
    const tick = () => {
      if (!_job || !_meter) { _frame = 0; return; }
      _frame = requestAnimationFrame(tick);
      _meter.getByteTimeDomainData(_buf);
      let sum = 0;
      for (let i = 0; i < _buf.length; i++) { const v = (_buf[i] - 128) / 128; sum += v * v; }
      if (typeof CoreReactor !== 'undefined') (CoreReactor.follow || CoreReactor.setVol)(Math.min(1, Math.sqrt(sum / _buf.length) * 4));
    };
    _frame = requestAnimationFrame(tick);
  }
  function _unwatch() {
    if (_frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(_frame);
    _frame = 0;
    if (typeof CoreReactor !== 'undefined') CoreReactor.setVol(0);
  }

  function _audio() {
    if (!_ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      _ctx = new AC();
      _meter = _ctx.createAnalyser();
      _meter.fftSize = 256;
      _meter.connect(_ctx.destination);
      _buf = new Uint8Array(_meter.fftSize);
    }
    if (_ctx.state !== 'running' && _ctx.resume) { try { const p = _ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch {} }
    return _ctx;
  }

  /**
   * Start the audio context from a tap, where a browser allows it: one made
   * later, as speech arrives, stays suspended in Safari and plays nothing.
   */
  function unlock() {
    if (!supported()) return;
    try { _audio(); } catch {}
    // The device's own voice too: Safari on a phone lets it speak later only
    // if a tap has had it speak. No words, so no sound.
    if (_tapped || !_synth()) return;
    _tapped = true;
    try { _synth().speak(new SpeechSynthesisUtterance('')); } catch {}
  }

  /* ── Writing the model cannot spell ── */
  const WRITING = { Cyrillic: 'ru', Arabic: 'ar', Devanagari: 'hi', Hangul: 'ko', Greek: 'el', Hebrew: 'he', Thai: 'th', Bengali: 'bn', Tamil: 'ta', Telugu: 'te', Kannada: 'kn', Malayalam: 'ml', Gujarati: 'gu', Gurmukhi: 'pa', Oriya: 'or', Sinhala: 'si', Khmer: 'km', Lao: 'lo', Myanmar: 'my', Ethiopic: 'am', Georgian: 'ka', Armenian: 'hy' };

  /** The language of a text mostly in writing the model cannot spell, else ''. */
  function tongue(text) {
    const count = (script) => (String(text || '').match(new RegExp(`\\p{Script=${script}}`, 'gu')) || []).length;
    // Japanese is written in kana and Chinese characters, Chinese in these alone.
    const kana = count('Hiragana') + count('Katakana'), han = count('Han');
    let lang = kana * 20 > han ? 'ja' : 'zh-CN', most = kana + han;
    for (const script in WRITING) { const n = count(script); if (n > most) { most = n; lang = WRITING[script]; } }
    // One of these characters says about as much as three letters do: Chinese that names a few programs is still Chinese.
    if (most * (/^(ja|zh|ko)/.test(lang) ? 3 : 1) <= count('Latin')) return '';
    // One of the user's own that is written the same comes first: Ukrainian, not Russian.
    const written = (l) => { try { return new Intl.Locale(l).maximize().script; } catch { return ''; } };
    return ((typeof navigator !== 'undefined' && navigator.languages) || []).find(l => l.split('-')[0] === lang.split('-')[0] || written(l) === written(lang)) || lang;
  }

  function _synth() { return typeof window !== 'undefined' && window.speechSynthesis && typeof SpeechSynthesisUtterance === 'function' ? window.speechSynthesis : null; }

  // The device's voice for a language, and none that is made on a server:
  // what is said here is sent nowhere. A Mac lists its novelty voices first,
  // each under one name in many languages; a language's own has its own name.
  function _deviceVoice(lang) {
    const all = _synth().getVoices().filter(v => v.localService !== false);
    const tag = (v) => v.lang.replace('_', '-').toLowerCase(), name = (v) => v.name.split(' (')[0];
    const near = all.filter(v => tag(v).split('-')[0] === lang.toLowerCase().split('-')[0]);
    const same = near.filter(v => tag(v) === lang.toLowerCase());
    const those = same.length ? same : near;
    return those.find(v => !all.some(x => tag(x) !== tag(v) && name(x) === name(v))) || those[0] || null;
  }

  async function _sayByDevice(job, said, lang) {
    const synth = job.synth = _synth();
    if (!synth) { _finish(job, 'language'); return; }
    // Chrome lists its voices a moment after it is first asked for them.
    if (!synth.getVoices().length) await new Promise((go) => { synth.addEventListener('voiceschanged', go, { once: true }); setTimeout(go, 1000); });
    if (_job !== job) return;
    const voice = _deviceVoice(lang);
    if (!voice) { _finish(job, 'language'); return; }
    const u = job.said = new SpeechSynthesisUtterance(said); // kept, or its end may never be told
    u.voice = voice;
    u.lang = voice.lang.replace('_', '-');
    // A browser may refuse it without a word: then it is over.
    const late = setTimeout(() => { if (_job === job && !job.started) { synth.cancel(); _finish(job, 'language'); } }, 5000);
    u.onstart = () => { if (_job === job) _begin(job); };
    u.onend = () => { clearTimeout(late); _finish(job); };
    u.onerror = () => { clearTimeout(late); _finish(job, job.started ? 'cut' : 'language'); };
    synth.cancel();
    synth.speak(u);
  }

  /* ── A machine's sheen ──
     'synthetic': the voice is heard again a few thousandths of a second
     later, which rings like metal; a third copy drifts slowly, which
     shimmers; and a little of it is hummed through a low tone. The plain
     voice stays on top, so every word is as clear as before, and the whole
     is as loud as the plain voice. Returns where a voice goes in: the
     effect, or the meter where the browser cannot build it. */
  function _into(ctx, name) {
    if (name !== 'synthetic' || !ctx.createGain || !ctx.createDelay || !ctx.createBiquadFilter) return _meter;
    if (_fx[name]) return _fx[name];
    const gain = (v) => { const n = ctx.createGain(); n.gain.value = v; return n; };
    const filter = (type, hz) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = hz; return n; };
    const delay = (secs) => { const n = ctx.createDelay(0.05); n.delayTime.value = secs; return n; };
    const head = gain(1), out = gain(0.8);
    const low = filter('highpass', 110);
    const edge = filter('peaking', 3000);
    edge.Q.value = 0.9; edge.gain.value = 3;
    head.connect(low); low.connect(edge);
    const plain = gain(0.74);
    edge.connect(plain); plain.connect(out);
    // The ring: 7 ms behind, fed back into itself a little.
    const ring = delay(0.007), ringOut = gain(0.38), again = gain(0.28);
    edge.connect(ring); ring.connect(ringOut); ringOut.connect(out);
    ring.connect(again); again.connect(ring);
    // The shimmer: 16 ms behind, drifting by a millisecond and a half.
    const drift = delay(0.016), driftOut = gain(0.28);
    edge.connect(drift); drift.connect(driftOut); driftOut.connect(out);
    if (ctx.createOscillator) {
      const slow = ctx.createOscillator(), by = gain(0.0015);
      slow.frequency.value = 0.3;
      slow.connect(by); by.connect(drift.delayTime); slow.start();
      // The hum: the voice times a 58 Hz tone, kept low.
      const hum = gain(0), tone = ctx.createOscillator(), humOut = gain(0.16);
      tone.frequency.value = 58;
      tone.connect(hum.gain); tone.start();
      edge.connect(hum); hum.connect(humOut); humOut.connect(out);
    }
    out.connect(_meter);
    _fx[name] = head;
    return head;
  }

  // The first sound of a job.
  function _begin(job) {
    job.started = true;
    if (typeof CoreReactor !== 'undefined') CoreReactor.setState('speaking');
    if (job.opts.onStart) { try { job.opts.onStart(); } catch {} }
  }

  // The end of a job, however it ends: its hooks fire once.
  function _finish(job, why) {
    if (_job !== job) return;
    _job = null;
    _unwatch();
    const o = job.opts || {};
    if (why && o.onError) { try { o.onError(why); } catch {} }
    if (o.onEnd) { try { o.onEnd(); } catch {} }
  }

  /**
   * Says text in the voice cfg names ({ voice, speed, pitch, fx }). Whatever
   * was being said stops first. Resolves when all the audio has been made, which is
   * before it has all been heard: onEnd says when it has.
   */
  async function speak(text, cfg, opts) {
    stop();
    const said = String(text == null ? '' : text).trim();
    const job = _job = { abort: typeof AbortController === 'function' ? new AbortController() : null, nodes: [], opts: opts || {}, started: false, last: null };
    if (!said || !supported()) { _finish(job, 'unavailable'); return; }
    const lang = tongue(said);
    if (lang) return _sayByDevice(job, said, lang);
    let ctx = null, at = 0, into = null;
    const pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, Number(cfg && cfg.pitch) || 1));
    const onAudio = (samples) => {
      if (_job !== job || !samples || !samples.length) return;
      const buf = ctx.createBuffer(1, samples.length, RATE);
      buf.getChannelData(0).set(samples);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      if (pitch !== 1 && src.playbackRate) src.playbackRate.value = pitch;
      src.connect(into);
      const when = Math.max(at, ctx.currentTime + LEAD);
      src.start(when);
      at = when + buf.duration / (src.playbackRate ? pitch : 1);
      job.nodes.push(src);
      job.last = src;
      if (!job.started) { _watch(); _begin(job); }
    };
    try {
      const tts = await load();
      if (_job !== job) return;
      ctx = _audio();
      into = _into(ctx, cfg && cfg.fx);
      const speed = Math.max(SPEED_MIN, Math.min(SPEED_MAX, Number(cfg && cfg.speed) || 1));
      const names = (tts.voices || []).map(v => v.name);
      const voice = cfg && cfg.voice && (!names.length || names.includes(cfg.voice)) ? cfg.voice : undefined;
      await tts.speak(said, { ...(voice ? { voice } : {}), speed, onAudio, ...(job.abort ? { signal: job.abort.signal } : {}) });
    } catch (e) {
      // stop() ended it, and has told the caller.
      if (_job !== job) return;
      console.warn('[NICE] LocalVoice could not speak:', e && e.message ? e.message : e);
      job.nodes.forEach(n => { try { n.onended = null; n.stop(); } catch {} });
      _finish(job, 'unavailable');
      return;
    }
    if (_job !== job) return;
    // All made: it is over when the last piece has been heard.
    if (!job.last) { _finish(job, 'unavailable'); return; }
    // On a slow or busy device the last piece may have been heard already:
    // its end came with no one listening, so it is over now.
    if (ctx.currentTime >= at) { _finish(job); return; }
    job.last.onended = () => _finish(job);
  }

  /** Stops what is being said, at once. */
  function stop() {
    const job = _job;
    if (!job) return;
    if (job.abort) { try { job.abort.abort(); } catch {} }
    if (job.synth) { try { job.synth.cancel(); } catch {} }
    job.nodes.forEach(n => { try { n.onended = null; n.stop(); } catch {} });
    _finish(job);
  }

  function isSpeaking() { return !!(_job && _job.started); }

  /** Whether it is the device's own voice that is speaking, or about to. */
  function byDevice() { return !!(_job && _job.synth); }

  function _setImport(fn) { _import = fn || ((url) => import(url)); }
  function _reset() { stop(); _tts = null; _loading = null; _listeners = []; _ctx = null; _meter = null; _buf = null; _frame = 0; _fx = {}; _tapped = false; }

  return { supported, loaded, load, voices, tongue, speak, stop, isSpeaking, byDevice, unlock, RUNTIME, _setImport, _reset };
})();
