/**
 * LocalHearing (lib/local-hearing.js): speech to text made on this device,
 * how the desktop app hears. Pinned here:
 *   - the runtime loads once, at a pinned model revision, on WebGPU where
 *     there is a graphics chip and on the processor where WebGPU fails,
 *   - ONNX Runtime's WebAssembly is checked against its SHA-256, kept in
 *     the cache, and no address of a script is handed to the runtime,
 *   - the load reports its progress, only ever forward, to 100,
 *   - English goes to Moonshine with a cap on its words, other languages to
 *     Whisper in that language, and what a model says over noise is dropped,
 *   - Recognition stands in for the browser's SpeechRecognition: interim
 *     words while speech goes on, a final result at its end, results
 *     shaped as the browser's, `hearing` while words are still being made,
 *   - the end of speech is judged against the room as it is: a steady
 *     sound is not taken for speech that never ends,
 *   - stop() writes out what was being said, then ends and lets go of the
 *     microphone; abort() ends at once; a blocked microphone says so.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createHash } from 'crypto';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/local-hearing.js');

const flush = async (n = 12) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const WASM = { ...LocalHearing.WASM };
const BYTES = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);

let mod, runs, made, fetches, store, mic, frames;

function fakeRuntime({ webgpuFails = false } = {}) {
  runs = []; made = [];
  mod = {
    env: { backends: { onnx: { wasm: { wasmPaths: { mjs: 'https://cdn/x.mjs', wasm: 'https://cdn/x.wasm' } } } } },
    pipeline: vi.fn(async (task, id, opts) => {
      made.push({ task, id, ...opts });
      if (opts.device === 'webgpu' && webgpuFails) throw new Error('no adapter');
      opts.progress_callback({ status: 'progress', file: 'onnx/encoder_model.onnx', loaded: 40e6, total: 80e6 });
      opts.progress_callback({ status: 'progress', file: 'onnx/decoder_model_merged_q4.onnx', loaded: 70e6, total: 72e6 });
      const asr = vi.fn(async (audio, o) => { runs.push({ samples: audio.length, opts: o }); return { text: asr.say(audio) }; });
      asr.say = () => ' hello  there ';
      asr.dispose = vi.fn();
      return asr;
    }),
  };
  LocalHearing._setImport(vi.fn(async () => mod));
}

beforeEach(() => {
  LocalHearing._reset();
  Object.assign(LocalHearing.WASM, { sha256: createHash('sha256').update(BYTES).digest('hex'), bytes: BYTES.length });
  fakeRuntime();
  fetches = 0;
  globalThis.fetch = vi.fn(async () => { fetches++; return new Response(BYTES.slice()); });
  store = new Map();
  globalThis.caches = { open: async () => ({
    match: async (url) => (store.has(url) ? new Response(store.get(url).slice()) : undefined),
    put: async (url, res) => { store.set(url, new Uint8Array(await res.arrayBuffer())); },
    delete: async (url) => store.delete(url),
  }) };
  navigator.gpu = { requestAdapter: async () => ({}) };
  window.AudioContext = class {};
  navigator.mediaDevices = { getUserMedia: vi.fn() };
  // The microphone: the test hands it frames.
  mic = null; frames = null;
  LocalHearing._setCapture(vi.fn(async (onFrame) => { frames = onFrame; mic = { stop: vi.fn() }; return mic; }));
});
afterEach(() => {
  Object.assign(LocalHearing.WASM, WASM);
  delete globalThis.caches; delete navigator.gpu; delete window.AudioContext; delete navigator.mediaDevices;
  LocalHearing._reset();
  LocalHearing._setImport(null);
  vi.useRealTimers();
});

describe('LocalHearing.supported', () => {
  it('needs WebAssembly, an audio context and a microphone', () => {
    expect(LocalHearing.supported()).toBe(true);
    delete navigator.mediaDevices;
    expect(LocalHearing.supported()).toBe(false);
  });
});

describe('loading', () => {
  it('loads once, at a pinned revision, on WebGPU', async () => {
    await Promise.all([LocalHearing.load(), LocalHearing.load()]);
    await LocalHearing.load();
    expect(mod.pipeline).toHaveBeenCalledTimes(1);
    expect(made[0]).toMatchObject({ task: 'automatic-speech-recognition', id: 'onnx-community/moonshine-base-ONNX', device: 'webgpu', revision: LocalHearing.MODELS.en.revision });
    expect(made[0].revision).toMatch(/^[0-9a-f]{40}$/);
    expect(LocalHearing.loaded('en-GB')).toBe(true);
  });

  it('hands the runtime its checked WebAssembly, and names no script for it to fetch', async () => {
    await LocalHearing.load();
    const wasm = mod.env.backends.onnx.wasm;
    expect(new Uint8Array(wasm.wasmBinary)).toEqual(BYTES);
    expect(wasm.wasmPaths).toBeUndefined();
    expect(mod.env.useWasmCache).toBe(false);
    expect(mod.env.allowLocalModels).toBe(false);
    expect(fetch).toHaveBeenCalledWith(LocalHearing.WASM.url);
    expect(LocalHearing.WASM.url).toMatch(/^https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web@[\w.-]+\/dist\/[\w.-]+\.wasm$/);
    expect(WASM.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('keeps the WebAssembly, and fetches it again when the kept copy does not match', async () => {
    await LocalHearing.load();
    expect(fetches).toBe(1);
    LocalHearing._reset(); fakeRuntime();
    await LocalHearing.load();
    expect(fetches).toBe(1);
    store.set(LocalHearing.WASM.url, new Uint8Array([9, 9, 9]));
    LocalHearing._reset(); fakeRuntime();
    await LocalHearing.load();
    expect(fetches).toBe(2);
  });

  it('refuses WebAssembly that does not match its checksum, and tries again next time', async () => {
    globalThis.fetch = vi.fn(async () => new Response(new Uint8Array([1, 2, 3])));
    await expect(LocalHearing.load()).rejects.toThrow(/checksum/);
    expect(mod.pipeline).not.toHaveBeenCalled();
    expect(store.size).toBe(0);
    globalThis.fetch = vi.fn(async () => new Response(BYTES.slice()));
    await expect(LocalHearing.load()).resolves.toBeTruthy();
  });

  it('runs on the processor where WebGPU will not load, or there is no graphics chip', async () => {
    fakeRuntime({ webgpuFails: true });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await LocalHearing.load();
    expect(made.map(m => m.device)).toEqual(['webgpu', 'wasm']);
    expect(made[1].dtype).toEqual(LocalHearing.MODELS.en.cpu);
    warn.mockRestore();
    LocalHearing._reset(); fakeRuntime();
    delete navigator.gpu;
    await LocalHearing.load();
    expect(made.map(m => m.device)).toEqual(['wasm']);
  });

  it('says how far along it is, only ever forward, ending at 100', async () => {
    const seen = [];
    await LocalHearing.load((p) => seen.push(p));
    expect(seen.length).toBeGreaterThan(2);
    expect(seen.at(-1)).toBe(100);
    expect(seen.every((p, i) => i === 0 || p > seen[i - 1])).toBe(true);
  });
});

describe('transcribe', () => {
  it('hears English with Moonshine, capped to the words a stretch that long can hold', async () => {
    const text = await LocalHearing.transcribe(new Float32Array(16000 * 2), 'en-US');
    expect(text).toBe('hello there');
    expect(runs[0].opts).toEqual({ max_new_tokens: 13 });
  });

  it('hears other languages with Whisper, in that language', async () => {
    await LocalHearing.transcribe(new Float32Array(16000), 'fr-FR');
    expect(made[0].id).toBe('onnx-community/whisper-base');
    expect(runs[0].opts).toEqual({ language: 'fr', task: 'transcribe' });
    expect(LocalHearing.loaded('fr-FR')).toBe(true);
    expect(LocalHearing.loaded('en-US')).toBe(false);
  });

  it('drops what a model says over silence or noise', async () => {
    await LocalHearing.load();
    for (const noise of ['[BLANK_AUDIO]', ' (music) ', '...', '']) {
      const asr = await mod.pipeline.mock.results[0].value;
      asr.say = () => noise;
      expect(await LocalHearing.transcribe(new Float32Array(1600), 'en')).toBe('');
    }
  });
});

/* ── Recognition, fed frames ── */
const F = LocalHearing.FRAME;
const loud = () => new Float32Array(F).fill(0.2);
const quiet = () => new Float32Array(F);
const msOf = (n) => (n * F * 1000) / LocalHearing.RATE;
const feed = (make, ms) => { const n = Math.ceil((ms * LocalHearing.RATE) / 1000 / F); for (let i = 0; i < n; i++) frames(make()); };

async function listening(over = {}) {
  const sr = new LocalHearing.Recognition();
  Object.assign(sr, { lang: 'en-US', interimResults: true, continuous: true }, over);
  const seen = { results: [], errors: [], ends: 0 };
  sr.onresult = (ev) => seen.results.push({ index: ev.resultIndex, parts: ev.results.map(r => ({ t: r[0].transcript, final: r.isFinal })) });
  sr.onerror = (ev) => seen.errors.push(ev.error);
  sr.onend = () => seen.ends++;
  sr.start();
  await flush();
  await LocalHearing.load();
  return { sr, seen };
}

describe('Recognition', () => {
  it('writes out the words while speech goes on, then in full once it ends', async () => {
    const { sr, seen } = await listening();
    let n = 0;
    (await mod.pipeline.mock.results[0].value).say = () => ['so far', 'what is the time', 'and the date'][n++];
    feed(quiet, 300);
    expect(sr.hearing).toBe(false);
    feed(loud, LocalHearing.INTERIM_MS + 100);
    expect(sr.hearing).toBe(true);
    await flush();
    expect(seen.results.at(-1).parts).toEqual([{ t: 'so far', final: false }]);
    feed(loud, 400);
    feed(quiet, LocalHearing.END_MS + 70);
    expect(sr.hearing).toBe(true); // its words are still being made
    await flush();
    expect(sr.hearing).toBe(false);
    expect(seen.results.at(-1)).toEqual({ index: 0, parts: [{ t: 'what is the time', final: true }] });
    // A second stretch: its words follow the first's, with a space, as the browser's do.
    feed(loud, 400);
    feed(quiet, LocalHearing.END_MS + 70);
    await flush();
    expect(seen.results.at(-1)).toEqual({ index: 1, parts: [{ t: 'what is the time', final: true }, { t: ' and the date', final: true }] });
    expect(seen.errors).toEqual([]);
    expect(seen.ends).toBe(0);
  });

  it('keeps a moment from before the speech began, so its first sound is whole', async () => {
    await listening({ interimResults: false });
    feed(quiet, 1000);
    feed(loud, 500);
    feed(quiet, LocalHearing.END_MS + 70);
    await flush();
    const loudFrames = Math.ceil(500 / msOf(1));
    expect(runs[0].samples).toBeGreaterThanOrEqual((loudFrames + 5) * F);
  });

  it('takes a click or a breath for nothing', async () => {
    const { seen } = await listening();
    frames(loud());
    feed(quiet, LocalHearing.END_MS + 70);
    await flush();
    expect(runs).toEqual([]);
    expect(seen.results).toEqual([]);
  });

  it('ends after the first words when not continuous', async () => {
    const { seen } = await listening({ continuous: false });
    feed(loud, 400);
    feed(quiet, LocalHearing.END_MS + 70);
    await flush();
    expect(seen.results.at(-1).parts).toEqual([{ t: 'hello there', final: true }]);
    expect(seen.ends).toBe(1);
    expect(mic.stop).toHaveBeenCalled();
  });

  it('stop() writes out what was being said, then ends and lets go of the microphone', async () => {
    const { sr, seen } = await listening({ interimResults: false });
    feed(loud, 400);
    sr.stop();
    expect(mic.stop).toHaveBeenCalled();
    expect(seen.ends).toBe(0);
    await flush();
    expect(seen.results.at(-1).parts).toEqual([{ t: 'hello there', final: true }]);
    expect(seen.ends).toBe(1);
    // Frames after the end change nothing.
    feed(loud, 400);
    expect(runs).toHaveLength(1);
  });

  it('abort() ends at once, with nothing more written out', async () => {
    const { sr, seen } = await listening();
    feed(loud, 400);
    feed(quiet, LocalHearing.END_MS + 70);
    sr.abort();
    await flush();
    expect(seen.errors).toEqual(['aborted']);
    expect(seen.ends).toBe(1);
    expect(seen.results).toEqual([]);
    expect(mic.stop).toHaveBeenCalled();
  });

  it('says the microphone is blocked, and ends', async () => {
    LocalHearing._setCapture(async () => { const e = new Error('denied'); e.name = 'NotAllowedError'; throw e; });
    const sr = new LocalHearing.Recognition();
    const seen = { errors: [], ends: 0 };
    sr.onerror = (ev) => seen.errors.push(ev.error);
    sr.onend = () => seen.ends++;
    sr.start();
    await flush();
    expect(seen).toEqual({ errors: ['not-allowed'], ends: 1 });
  });

  it('reports a model that will not load as the service out of reach', async () => {
    globalThis.fetch = vi.fn(async () => new Response('', { status: 503 }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sr = new LocalHearing.Recognition();
    sr.continuous = true;
    const seen = { errors: [], ends: 0 };
    sr.onerror = (ev) => seen.errors.push(ev.error);
    sr.onend = () => seen.ends++;
    sr.start();
    await flush();
    feed(loud, 400);
    feed(quiet, LocalHearing.END_MS + 70);
    await flush(30);
    expect(seen).toEqual({ errors: ['network'], ends: 1 });
    warn.mockRestore();
  });

  /* A room is not always quiet: a fan, a hum, music held on a chord. The
     end of speech is judged against the room as it is now. */
  const at = (rms) => () => new Float32Array(F).fill(rms);
  // Speech as a meter sees it: loud and soft by turns, never a pause.
  const voice = (levels, k = 1) => { let i = 0; return () => new Float32Array(F).fill(levels[i++ % levels.length] * k); };
  const talking = (k) => voice([0.3, 0.22, 0.12, 0.08, 0.25, 0.15], k);
  const finals = (seen) => seen.results.filter(r => r.parts.length && r.parts.every(p => p.final));
  // A model says nothing over a hum.
  const deafToHum = async () => { (await mod.pipeline.mock.results[0].value).say = (audio) => (audio.some(v => Math.abs(v) > 0.05) ? ' what is the weather ' : ''); };

  it('ends a stretch of speech when what follows it is a steady sound, not quiet', async () => {
    const { sr, seen } = await listening({ interimResults: false });
    await deafToHum();
    feed(talking(), 2000);
    feed(at(0.03), 5000);
    await flush();
    expect(finals(seen)).toHaveLength(1);
    expect(finals(seen)[0].parts).toEqual([{ t: 'what is the weather', final: true }]);
    expect(sr.hearing).toBe(false);
    // One stretch: the speech, the two seconds it takes to know the sound
    // after it for the room, and the quiet that ends it. Not the room, part
    // after part.
    expect(runs).toHaveLength(1);
    expect(runs[0].samples).toBeLessThan(5 * LocalHearing.RATE);
  });

  it('takes a steady sound that was there from the start for the room, and hears speech over it', async () => {
    const { sr, seen } = await listening({ interimResults: false });
    await deafToHum();
    feed(at(0.03), 2100);
    expect(sr.hearing).toBe(false);
    feed(at(0.03), 4000);
    await flush();
    expect(sr.hearing).toBe(false);
    // No model was asked what the room said.
    expect(runs).toHaveLength(0);
    expect(finals(seen)).toHaveLength(0);
    feed(talking(), 1000);
    expect(sr.hearing).toBe(true);
    feed(at(0.03), LocalHearing.END_MS + 70);
    await flush();
    expect(sr.hearing).toBe(false);
    expect(runs).toHaveLength(1);
    expect(finals(seen)).toHaveLength(1);
  });

  it('takes back words a model made of the room while it was learning it', async () => {
    const { sr, seen } = await listening();
    (await mod.pipeline.mock.results[0].value).say = () => ' thank you ';
    feed(at(0.03), 1000);
    await flush();
    expect(seen.results.at(-1).parts).toEqual([{ t: 'thank you', final: false }]);
    feed(at(0.03), 1200);
    await flush();
    expect(seen.results.at(-1).parts).toEqual([]);
    expect(sr.hearing).toBe(false);
    const asked = runs.length;
    feed(at(0.03), 6000);
    await flush();
    expect(runs).toHaveLength(asked);
    expect(seen.results.at(-1).parts).toEqual([]);
  });

  it('writes out a stretch that began with a word before the steady sound', async () => {
    const { sr, seen } = await listening({ interimResults: false });
    await deafToHum();
    feed(talking(), 400);
    feed(at(0.03), 5000);
    await flush();
    expect(finals(seen)).toHaveLength(1);
    expect(runs).toHaveLength(1);
    expect(sr.hearing).toBe(false);
  });

  // Speech with no pause is one stretch, however deep its dips are: the
  // quietest moment of someone talking is not the room.
  for (const [what, levels] of [
    ['deep', [0.3, 0.22, 0.12, 0.08, 0.25, 0.15]],
    ['shallow', [0.3, 0.22, 0.14, 0.12, 0.25, 0.16]],
    ['hardly any', [0.3, 0.24, 0.2, 0.14, 0.28, 0.2]],
  ]) {
    it(`does not end speech that goes on without a pause (${what} dips between its words)`, async () => {
      const { sr, seen } = await listening({ interimResults: false });
      feed(voice(levels), 8000);
      await flush();
      expect(runs).toHaveLength(0);
      expect(seen.results).toEqual([]);
      expect(sr.hearing).toBe(true);
      feed(quiet, LocalHearing.END_MS + 70);
      await flush();
      expect(runs).toHaveLength(1);
      expect(runs[0].samples).toBeGreaterThan(8 * LocalHearing.RATE);
      expect(sr.hearing).toBe(false);
    });
  }

  it('does not end speech when the speaker gets quieter part way through', async () => {
    const { sr, seen } = await listening({ interimResults: false });
    feed(talking(), 3000);
    // Trailing off, or a turned head: the same voice at 60%.
    feed(talking(0.6), 3000);
    await flush();
    expect(runs).toHaveLength(0);
    expect(seen.results).toEqual([]);
    expect(sr.hearing).toBe(true);
    feed(quiet, LocalHearing.END_MS + 70);
    await flush();
    expect(runs).toHaveLength(1);
    expect(runs[0].samples).toBeGreaterThan(6 * LocalHearing.RATE);
    expect(finals(seen)).toHaveLength(1);
    // The next thing said is heard as well: the room was not taken to be louder than it is.
    feed(talking(0.6), 1000);
    expect(sr.hearing).toBe(true);
    feed(quiet, LocalHearing.END_MS + 70);
    await flush();
    expect(runs).toHaveLength(2);
  });

  it('writes out a soft, level voice that began in a quiet room', async () => {
    const { sr, seen } = await listening({ interimResults: false });
    feed(quiet, 500);
    // Level for two seconds, as a hum is, but the room was heard quiet
    // before it: it is someone speaking, and their words are not let go.
    feed(voice([0.036, 0.03, 0.022, 0.02, 0.034, 0.026]), 3000);
    feed(quiet, LocalHearing.END_MS + 70);
    await flush();
    expect(runs).toHaveLength(1);
    expect(runs[0].samples).toBeGreaterThan(2.5 * LocalHearing.RATE);
    expect(finals(seen)).toHaveLength(1);
    expect(sr.hearing).toBe(false);
  });

  it('asks once about a steady sound that starts in a quiet room, then takes it for the room', async () => {
    const { sr, seen } = await listening({ interimResults: false });
    await deafToHum();
    feed(quiet, 500);
    feed(at(0.03), 9000);
    await flush();
    expect(runs).toHaveLength(1);
    expect(runs[0].samples).toBeLessThan(4 * LocalHearing.RATE);
    expect(finals(seen)).toHaveLength(0);
    expect(sr.hearing).toBe(false);
    // Speech over it is heard, and ends when it does.
    feed(talking(), 1000);
    expect(sr.hearing).toBe(true);
    feed(at(0.03), LocalHearing.END_MS + 70);
    await flush();
    expect(runs).toHaveLength(2);
    expect(finals(seen)).toHaveLength(1);
  });

  it('takes a hum for the room though the microphone gave a moment of nothing first', async () => {
    const { sr } = await listening({ interimResults: false });
    await deafToHum();
    // A microphone's first frames are often empty.
    feed(quiet, 130);
    feed(at(0.03), 6000);
    await flush();
    expect(runs).toHaveLength(0);
    expect(sr.hearing).toBe(false);
  });

  it('cannot be started twice', async () => {
    const { sr } = await listening();
    expect(() => sr.start()).toThrow(/already started/);
  });

  it('tells VoiceEngine how long to wait after the words', () => {
    expect(LocalHearing.Recognition.local).toBe(true);
    expect(LocalHearing.Recognition.QUIET_MS).toBeLessThan(1000);
  });
});

describe('resampling', () => {
  it('brings 48 kHz down to 16 kHz by averaging', () => {
    const out = LocalHearing._resample(new Float32Array([0, 0.3, 0.6, 1, 1, 1]), 3);
    expect(Array.from(out).map(v => +v.toFixed(2))).toEqual([0.3, 1]);
  });
});
