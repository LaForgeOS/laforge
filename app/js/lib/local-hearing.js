/* ═══════════════════════════════════════════════════════════════════
   NICE — Local Hearing
   Speech to text made on this device: no server, and nothing to pay per
   word. It is how the desktop app hears, where Chromium has the Web Speech
   API but no speech service behind it (VoiceEngine.recognizer chooses).

   The model is Moonshine Base (Useful Sensors, MIT) for English, and
   Whisper Base (OpenAI, Apache 2.0, as converted by onnx-community) for
   other languages, run by Transformers.js (Hugging Face, Apache 2.0) in
   app/vendor (put there from npm when the desktop app is installed or
   built: desktop/scripts/speech-runtime.js). It runs on the graphics chip through WebGPU, and on the
   processor where there is none. The first time, the model (about 160 MB)
   comes from Hugging Face at a pinned revision, and ONNX Runtime's
   WebAssembly (27 MB) from jsDelivr, checked against its SHA-256. Both are
   kept in the app's cache after that.

   Recognition stands in for the browser's SpeechRecognition, so its
   callers need nothing else: start(), stop(), abort(), lang,
   interimResults, continuous, and onresult / onerror / onend, with
   results shaped as the browser's are (results[i][0].transcript,
   isFinal). The microphone is read at 16 kHz. A stretch of speech starts
   when the level rises above the room's own and ends after a short quiet;
   while it lasts, what has been said so far is written out every moment
   (interim results), and at its end once more, in full (a final result).
   Two things the browser's has not: `hearing` is true while speech goes
   on or its words are still being made, and Recognition.QUIET_MS is how
   long VoiceEngine waits after the words before it takes the turn (the
   quiet has been waited for here already).
═══════════════════════════════════════════════════════════════════ */

const LocalHearing = (() => {
  const RUNTIME = './vendor/transformers-4.3.2/transformers.min.js';
  const WASM = {
    url: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/ort-wasm-simd-threaded.asyncify.wasm',
    sha256: '49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082',
    bytes: 26861777,
  };
  const CACHE = 'laforge-hearing';
  // Each model, and what its files weigh, for the progress shown while it downloads.
  const MODELS = {
    en: {
      id: 'onnx-community/moonshine-base-ONNX',
      revision: 'b1e9b6aae3c3c7298f10c3798393fdf38e8fbbad',
      dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
      cpu: { encoder_model: 'q8', decoder_model_merged: 'q8' },
      bytes: 158e6,
    },
    any: {
      id: 'onnx-community/whisper-base',
      revision: '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
      dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
      cpu: { encoder_model: 'q8', decoder_model_merged: 'q8' },
      bytes: 210e6,
      multilingual: true,
    },
  };

  const RATE = 16000;        // samples a second, as the models take them
  const FRAME = 1024;        // samples read at a time (64 ms)
  const PRE_FRAMES = 5;      // kept from before the speech began (320 ms), so its first sound is whole
  const END_MS = 650;        // quiet that ends a stretch of speech
  const MIN_SPEECH_MS = 200; // shorter than this is a click or a breath, not words
  const MAX_SPEECH_MS = 20000; // a longer stretch is written out in parts
  const INTERIM_MS = 700;    // how often what has been said so far is written out
  const QUIET_MS = 350;      // VoiceEngine's wait after a final result
  const FLOOR = 0.006;       // the quietest a room is taken to be
  const ABOVE = 2.6;         // speech is this many times the room's level…
  const LEAST = 0.014;       // …and at least this loud
  const ROOM_FRAMES = 31;    // the last two seconds of a stretch: speech rises and falls in them, a steady sound does not
  const STEADY = 2;          // a sound whose loudest is within this many times its quietest has not varied as speech does (less than ABOVE: with the floor at its quietest, none of it is loud)

  let _asr = null;           // the loaded pipeline: { key, run, dispose }
  let _loading = null;       // the load in progress: { key, promise }
  let _listeners = [];       // who hears the load's progress
  let _import = (url) => import(url);
  let _capture = _microphone;

  const _abs = (rel) => (typeof document !== 'undefined' ? new URL(rel, document.baseURI).href : rel);

  /** Whether words can be made from speech here at all. */
  function supported() {
    if (typeof window === 'undefined' || typeof WebAssembly !== 'object') return false;
    const media = typeof navigator !== 'undefined' && navigator.mediaDevices;
    return !!(media && media.getUserMedia && (window.AudioContext || window.webkitAudioContext));
  }

  // The model for a language: Moonshine hears English only.
  function _keyFor(lang) { return /^en\b/i.test(String(lang || 'en')) ? 'en' : 'any'; }
  function loaded(lang) { return !!_asr && _asr.key === _keyFor(lang || _lang()); }
  const _lang = () => (typeof navigator !== 'undefined' && navigator.language) || 'en-US';

  /* ── The runtime's WebAssembly, fetched once and checked ── */
  async function _sha256(buf) {
    // As bytes: some runtimes refuse an ArrayBuffer made in another realm (a fetch's, in tests).
    const d = await crypto.subtle.digest('SHA-256', new Uint8Array(buf));
    return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async function _wasm(onBytes) {
    let cache = null;
    try { cache = typeof caches !== 'undefined' ? await caches.open(CACHE) : null; } catch {}
    if (cache) {
      try {
        const hit = await cache.match(WASM.url);
        if (hit) {
          const buf = await hit.arrayBuffer();
          if (await _sha256(buf) === WASM.sha256) { onBytes(WASM.bytes); return buf; }
          await cache.delete(WASM.url);
        }
      } catch {}
    }
    const res = await fetch(WASM.url);
    if (!res.ok) throw new Error('runtime download failed: ' + res.status);
    let buf;
    if (res.body && res.body.getReader) {
      const reader = res.body.getReader();
      const parts = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value); got += value.length; onBytes(got);
      }
      const all = new Uint8Array(got);
      let at = 0;
      for (const p of parts) { all.set(p, at); at += p.length; }
      buf = all.buffer;
    } else {
      buf = await res.arrayBuffer();
      onBytes(buf.byteLength);
    }
    if (await _sha256(buf) !== WASM.sha256) throw new Error('runtime does not match its checksum');
    if (cache) { try { await cache.put(WASM.url, new Response(buf.slice(0), { headers: { 'content-type': 'application/wasm' } })); } catch {} }
    return buf;
  }

  /* ── Loading the model ── */
  function _tellProgress(pct) {
    _listeners.forEach(fn => { try { fn(Math.max(0, Math.min(100, pct))); } catch {} });
  }

  /**
   * Loads the model for a language once: a download the first time.
   * onProgress hears percent. Resolves when it can hear.
   */
  function load(onProgress, lang) {
    const key = _keyFor(lang || _lang());
    if (_asr && _asr.key === key) return Promise.resolve(_asr);
    if (!_loading || _loading.key !== key) {
      _listeners = [];
      const model = MODELS[key];
      const promise = (async () => {
        const mod = await _import(_abs(RUNTIME));
        // Bytes so far, by file, out of what the runtime and the model weigh in all.
        const got = { wasm: 0 };
        let shown = 0;
        const total = WASM.bytes + model.bytes;
        const tick = () => {
          const sum = Object.values(got).reduce((a, b) => a + b, 0);
          const pct = Math.min(99, (sum / total) * 100);
          if (pct > shown) { shown = pct; _tellProgress(pct); }
        };
        const env = mod.env;
        env.allowLocalModels = false;
        env.useBrowserCache = true;
        env.useWasmCache = false;
        const onnx = env.backends.onnx;
        onnx.wasm = onnx.wasm || {};
        // No addresses: the runtime's loader is the one inside Transformers.js,
        // and its binary is handed over, checked (else both come from jsDelivr).
        delete onnx.wasm.wasmPaths;
        onnx.wasm.numThreads = 1;
        onnx.wasm.wasmBinary = await _wasm((n) => { got.wasm = n; tick(); });
        const progress_callback = (p) => {
          if (!p || !p.file) return;
          if (p.status === 'progress' && typeof p.loaded === 'number') { got[p.file] = p.loaded; tick(); }
          else if (p.status === 'done' && got[p.file] == null) { got[p.file] = 0; }
        };
        const make = (device, dtype) => mod.pipeline('automatic-speech-recognition', model.id, { revision: model.revision, device, dtype, progress_callback });
        let asr = null;
        const gpu = typeof navigator !== 'undefined' && navigator.gpu
          ? await navigator.gpu.requestAdapter().catch(() => null) : null;
        if (gpu) {
          try { asr = await make('webgpu', model.dtype); }
          catch (e) { console.warn('[NICE] LocalHearing: WebGPU did not load, using the processor:', e && e.message ? e.message : e); }
        }
        if (!asr) asr = await make('wasm', model.cpu);
        if (_asr && _asr.dispose) { try { _asr.dispose(); } catch {} }
        _asr = {
          key,
          run: (audio, opts) => asr(audio, opts),
          dispose: () => { try { const p = asr.dispose && asr.dispose(); if (p && p.catch) p.catch(() => {}); } catch {} },
        };
        _tellProgress(100);
        return _asr;
      })();
      _loading = { key, promise };
      promise.then(() => { if (_loading && _loading.promise === promise) _loading = null; },
        () => { if (_loading && _loading.promise === promise) _loading = null; });
    }
    if (onProgress) _listeners.push(onProgress);
    return _loading.promise;
  }

  /* ── Words from audio ── */
  // What a model says over silence or noise, which no one said.
  const NOISE = /^[\s.,!?…-]*$|^\s*[[(][^\])]*[\])]\s*$/;

  /** The words in 16 kHz mono samples (a Float32Array), in the language given. */
  async function transcribe(audio, lang) {
    const key = _keyFor(lang || _lang());
    const asr = await load(null, lang);
    if (asr.key !== key) return '';
    const secs = audio.length / RATE;
    const opts = MODELS[key].multilingual
      ? { language: String(lang || 'en').slice(0, 2).toLowerCase(), task: 'transcribe' }
      // Moonshine runs on until told to stop: about 6.5 tokens a second is all speech needs.
      : { max_new_tokens: Math.max(10, Math.ceil(secs * 6.5)) };
    const out = await asr.run(audio, opts);
    const text = String((out && out.text) || '').replace(/\s+/g, ' ').trim();
    return NOISE.test(text) ? '' : text;
  }

  /* ── The microphone, at 16 kHz, a frame at a time ── */
  async function _microphone(onFrame) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const AC = window.AudioContext || window.webkitAudioContext;
    let ctx;
    try { ctx = new AC({ sampleRate: RATE }); } catch { ctx = new AC(); }
    if (ctx.state === 'suspended' && ctx.resume) { try { await ctx.resume(); } catch {} }
    const src = ctx.createMediaStreamSource(stream);
    const node = ctx.createScriptProcessor(FRAME, 1, 1);
    const ratio = ctx.sampleRate / RATE;
    node.onaudioprocess = (ev) => {
      const input = ev.inputBuffer.getChannelData(0);
      onFrame(ratio === 1 ? new Float32Array(input) : _resample(input, ratio));
    };
    src.connect(node);
    node.connect(ctx.destination);
    return {
      stop() {
        node.onaudioprocess = null;
        try { src.disconnect(); node.disconnect(); } catch {}
        try { stream.getTracks().forEach(t => t.stop()); } catch {}
        try { ctx.close(); } catch {}
      },
    };
  }

  // Down to 16 kHz by averaging, where the browser would not run at that rate.
  function _resample(input, ratio) {
    const out = new Float32Array(Math.floor(input.length / ratio));
    for (let i = 0; i < out.length; i++) {
      const from = Math.floor(i * ratio), to = Math.min(input.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      for (let j = from; j < to; j++) sum += input[j];
      out[i] = sum / Math.max(1, to - from);
    }
    return out;
  }

  function _level(frame) {
    let sum = 0;
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
    return Math.sqrt(sum / Math.max(1, frame.length));
  }

  function _join(frames) {
    const n = frames.reduce((a, f) => a + f.length, 0);
    const out = new Float32Array(n);
    let at = 0;
    for (const f of frames) { out.set(f, at); at += f.length; }
    return out;
  }

  /* ── Recognition: the browser's SpeechRecognition, made here ── */
  class Recognition {
    constructor() {
      this.lang = '';
      this.interimResults = false;
      this.continuous = false;
      this.onresult = null;
      this.onerror = null;
      this.onend = null;
      this.onstart = null;
      this._r = null;
    }

    start() {
      if (this._r) throw new Error('InvalidStateError: recognition has already started');
      const r = this._r = {
        lang: this.lang || _lang(),
        mic: null, done: false, ending: false,
        before: [],                     // the last few quiet frames
        speech: null,                   // the frames of the speech going on, or null
        quietMs: 0, speechMs: 0, sinceInterim: 0,
        floor: FLOOR,
        recent: [],                     // the levels of the stretch's last ROOM_FRAMES frames
        frames: 0,                      // how many frames the stretch has had since it began
        unheard: false,                 // the stretch began before the room had been heard quiet
        finals: [],                     // what has been said, part by part
        interim: '',
        queue: Promise.resolve(),       // one model run at a time, in order
        pending: 0,                     // stretches whose words are still being made
        busy: false,
      };
      const ms = (frame) => (frame.length / RATE) * 1000;
      const onFrame = (frame) => {
        if (r.done || r.ending || this._r !== r) return;
        const level = _level(frame);
        if (r.speech) {
          // The room is followed during speech too. A fan, a hum or held
          // music is above the level a quiet room is taken to have, so it
          // starts a stretch that no quiet would ever end: the words
          // were heard and the turn never taken. Speech rises and falls
          // and a steady sound does not, so two seconds that stayed level
          // are the room as it is now, and the floor rises to them. The
          // quiet that ends the stretch is judged against that. Only level
          // seconds count: the quietest moment of someone talking is their
          // voice, and a floor raised to it would end their speech while
          // it went on, the first time they spoke more softly.
          r.recent.push(level);
          r.frames++;
          if (r.recent.length > ROOM_FRAMES) r.recent.shift();
          if (r.recent.length === ROOM_FRAMES) {
            const low = Math.min(...r.recent);
            if (Math.max(...r.recent) <= low * STEADY) {
              r.floor = Math.max(r.floor, low);
              // Steady from its first frame, with no quiet heard before
              // it, it was the room all along and no one speaking: it is
              // let go without being written out, so a model is not asked
              // what a fan said. After quiet it may be a soft, level
              // voice, and is written out when it ends.
              if (r.frames === ROOM_FRAMES && r.unheard) { this._drop(r); return; }
            }
          }
        }
        const loud = level > Math.max(LEAST, r.floor * ABOVE);
        if (!r.speech) {
          if (!loud) {
            // The room's own level, followed slowly.
            r.floor = Math.max(FLOOR, r.floor * 0.95 + level * 0.05);
            r.before.push(frame);
            if (r.before.length > PRE_FRAMES) r.before.shift();
            return;
          }
          // Before the room has been heard quiet for a moment, what
          // starts a stretch may be the room itself.
          r.unheard = r.before.length < PRE_FRAMES;
          r.speech = [...r.before, frame];
          r.before = [];
          r.recent = [level]; r.frames = 1;
          r.quietMs = 0; r.speechMs = ms(frame); r.sinceInterim = 0;
          return;
        }
        r.speech.push(frame);
        r.sinceInterim += ms(frame);
        if (loud) { r.quietMs = 0; r.speechMs += ms(frame); }
        else r.quietMs += ms(frame);
        const length = r.speech.length * (FRAME / RATE) * 1000;
        if (r.quietMs >= END_MS || length >= MAX_SPEECH_MS) { this._close(r); return; }
        // Not in the quiet that may be its end: the final words would wait for it.
        if (this.interimResults && loud && r.sinceInterim >= INTERIM_MS) {
          r.sinceInterim = 0;
          this._interim(r);
        }
      };
      // The model is fetched while the microphone listens: what is said meanwhile is kept.
      load(null, r.lang).catch(() => {});
      Promise.resolve().then(() => _capture(onFrame)).then((mic) => {
        if (this._r !== r || r.done) { try { mic.stop(); } catch {} return; }
        r.mic = mic;
        if (this.onstart) { try { this.onstart(); } catch {} }
      }, (e) => {
        if (this._r !== r) return;
        const name = e && e.name;
        this._fail(r, name === 'NotAllowedError' || name === 'SecurityError' ? 'not-allowed' : 'audio-capture');
      });
    }

    /** True while speech goes on, or its words are still being made. */
    get hearing() { const r = this._r; return !!(r && !r.done && (r.speech || r.pending > 0)); }

    // The words so far, while the speech goes on. One at a time: a moment
    // the model is busy is skipped.
    _interim(r) {
      if (r.busy) return;
      const audio = _join(r.speech);
      r.busy = true;
      transcribe(audio, r.lang).then((text) => {
        r.busy = false;
        if (this._r !== r || r.done || !r.speech) return;
        r.interim = text;
        this._emit(r);
      }, () => { r.busy = false; });
    }

    // What was taken for speech was the room: nothing of it is written
    // out, and words written so far for it (interim results) are taken back.
    _drop(r) {
      r.speech = null; r.interim = ''; r.quietMs = 0; r.speechMs = 0; r.before = [];
      this._emit(r, true);
    }

    // A stretch of speech has ended: its words, in full.
    _close(r) {
      const frames = r.speech;
      const spoke = r.speechMs;
      r.speech = null; r.interim = ''; r.quietMs = 0; r.speechMs = 0; r.before = [];
      if (spoke < MIN_SPEECH_MS) { this._emit(r); return; }
      const audio = _join(frames);
      r.pending++;
      r.queue = r.queue.then(() => transcribe(audio, r.lang)).then((text) => {
        r.pending--;
        if (this._r !== r || r.done) return;
        if (text) r.finals.push(text);
        this._emit(r, true);
        if (text && !this.continuous) this.stop();
      }, (e) => {
        r.pending--;
        if (this._r !== r || r.done) return;
        console.warn('[NICE] LocalHearing could not hear:', e && e.message ? e.message : e);
        this._fail(r, 'network');
      });
    }

    _emit(r, final) {
      if (!this.onresult) return;
      const parts = r.finals.map(t => ({ text: t, isFinal: true }));
      if (this.interimResults && r.interim) parts.push({ text: r.interim, isFinal: false });
      if (!parts.length && !final) return;
      const results = parts.map((p, i) => {
        const alt = { transcript: (i ? ' ' : '') + p.text, confidence: 1 };
        return Object.assign([alt], { isFinal: p.isFinal, item: () => alt });
      });
      const first = r.finals.length - (final ? 1 : 0);
      try { this.onresult({ resultIndex: Math.max(0, first), results }); } catch (e) { console.warn(e); }
    }

    _fail(r, error) {
      if (r.done) return;
      try { this.onerror && this.onerror({ error }); } catch {}
      this._end(r);
    }

    _end(r) {
      if (r.done) return;
      r.done = true;
      if (r.mic) { try { r.mic.stop(); } catch {} r.mic = null; }
      if (this._r === r) this._r = null;
      try { this.onend && this.onend(); } catch {}
    }

    /** Stops listening; what was being said is written out first. */
    stop() {
      const r = this._r;
      if (!r || r.done || r.ending) return;
      r.ending = true;
      if (r.mic) { try { r.mic.stop(); } catch {} r.mic = null; }
      if (r.speech) {
        const frames = r.speech;
        r.speech = null; r.interim = '';
        const audio = _join(frames);
        r.pending++;
        r.queue = r.queue.then(() => transcribe(audio, r.lang)).then((text) => {
          r.pending--;
          if (r.done) return;
          if (text) { r.finals.push(text); this._emit(r, true); }
        }, () => { r.pending--; });
      }
      r.queue.then(() => this._end(r), () => this._end(r));
    }

    /** Stops at once: nothing more is written out. */
    abort() {
      const r = this._r;
      if (!r || r.done) return;
      this._fail(r, 'aborted');
    }
  }
  Recognition.QUIET_MS = QUIET_MS;
  Recognition.local = true;

  function _setImport(fn) { _import = fn || ((url) => import(url)); }
  function _setCapture(fn) { _capture = fn || _microphone; }
  function _reset() { _asr = null; _loading = null; _listeners = []; _capture = _microphone; }

  return { supported, loaded, load, transcribe, Recognition, MODELS, WASM, RUNTIME, RATE, FRAME, END_MS, INTERIM_MS, QUIET_MS, _setImport, _setCapture, _reset, _resample };
})();
