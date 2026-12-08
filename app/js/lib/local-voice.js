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

   A character's voice is shaped from one in the catalog: `pitch` plays it
   lower or higher (0.85 to 1.15, slower or faster with it), and fx plays
   it through an effect: 'synthetic' is a machine's sheen, 'arcade' an
   arcade cabinet's speaker.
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
    if (_ctx.state === 'suspended' && _ctx.resume) { try { _ctx.resume(); } catch {} }
    return _ctx;
  }

  /* ── Effects ──
     What a character's voice is played through, by name. Each is built
     once and ends at the meter. _into returns where a voice goes in: the
     effect, or the meter for a plain voice and where the browser cannot
     build the effect. */
  const EFFECTS = {
    synthetic: { needs: ['createGain', 'createDelay', 'createBiquadFilter'], build: _synthetic },
    arcade: { needs: ['createGain', 'createDelay', 'createBiquadFilter', 'createWaveShaper'], build: _arcade },
  };
  function _into(ctx, name) {
    const fx = Object.prototype.hasOwnProperty.call(EFFECTS, name) ? EFFECTS[name] : null;
    if (!fx || !fx.needs.every(k => typeof ctx[k] === 'function')) return _meter;
    if (!_fx[name]) _fx[name] = fx.build(ctx);
    return _fx[name];
  }

  /* A machine's sheen: the voice is heard again a few thousandths of a
     second later, which rings like metal; a third copy drifts slowly,
     which shimmers; and a little of it is hummed through a low tone. The
     plain voice stays on top, so every word is as clear as before, and the
     whole is as loud as the plain voice. */
  function _synthetic(ctx) {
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
    return head;
  }

  /* An arcade cabinet: the voice is pushed hard into a small speaker
     (no deep bass, a honk in the middle, nothing above 4.8 kHz), its peaks
     squashed the way an overdriven amplifier squashes them, and cut into
     coarse steps like an old sound chip's samples. One short echo follows
     it, as in a loud room. It comes out a little louder than a plain
     voice, and well short of clipping. */
  function _arcade(ctx) {
    const gain = (v) => { const n = ctx.createGain(); n.gain.value = v; return n; };
    const filter = (type, hz, q, db) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = hz; if (q) n.Q.value = q; if (db) n.gain.value = db; return n; };
    const shape = (fn) => { const n = ctx.createWaveShaper(), curve = new Float32Array(2049); for (let i = 0; i < curve.length; i++) curve[i] = fn(i / 1024 - 1); n.curve = curve; return n; };
    const STEPS = 24; // each way from silence: the sound chip's coarse levels
    const head = gain(1.2), out = gain(0.44);
    const last = [
      filter('highpass', 140),
      filter('peaking', 220, 1, 3),
      filter('peaking', 1800, 1, 5),
      shape((x) => Math.tanh(2 * x) / Math.tanh(2)),
      shape((x) => Math.round(x * STEPS) / STEPS),
      filter('lowpass', 4800, 0.7),
    ].reduce((from, to) => { from.connect(to); return to; }, head);
    last.connect(out);
    const echo = ctx.createDelay(0.5), echoOut = gain(0.2), again = gain(0.2);
    echo.delayTime.value = 0.11;
    last.connect(echo); echo.connect(echoOut); echoOut.connect(out);
    echo.connect(again); again.connect(echo);
    out.connect(_meter);
    return head;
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
      if (!job.started) {
        job.started = true;
        if (typeof CoreReactor !== 'undefined') CoreReactor.setState('speaking');
        _watch();
        if (job.opts.onStart) { try { job.opts.onStart(); } catch {} }
      }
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
    job.last.onended = () => _finish(job);
  }

  /** Stops what is being said, at once. */
  function stop() {
    const job = _job;
    if (!job) return;
    if (job.abort) { try { job.abort.abort(); } catch {} }
    job.nodes.forEach(n => { try { n.onended = null; n.stop(); } catch {} });
    _finish(job);
  }

  function isSpeaking() { return !!(_job && _job.started); }

  function _setImport(fn) { _import = fn || ((url) => import(url)); }
  function _reset() { stop(); _tts = null; _loading = null; _listeners = []; _ctx = null; _meter = null; _buf = null; _frame = 0; _fx = {}; }

  return { supported, loaded, load, voices, speak, stop, isSpeaking, RUNTIME, _setImport, _reset };
})();
