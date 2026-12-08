/**
 * LocalVoice (lib/local-voice.js): a voice made on this device, and
 * CoreVoice's use of it. Pinned here:
 *   - the model loads once, however many ask, and reports its progress,
 *   - speech is queued piece by piece as it is made, in order, with no gaps,
 *   - onStart fires at the first sound and onEnd once the last has played,
 *   - stop() ends it at once, and a failure says so; either way onEnd fires once,
 *   - a theme with provider 'phonon' is spoken here and nothing goes to a server,
 *   - a character's voice is shaped from the catalog: played lower or higher
 *     (pitch) and through a machine's sheen (fx), and Delamain's is one.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/local-voice.js');
loadModule('lib/core-voice.js');

let ctx, tts, loads, reactor;
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

beforeEach(() => {
  LocalVoice._reset();
  loads = 0;
  ctx = null;
  window.AudioContext = class {
    constructor() { ctx = this; this.currentTime = 10; this.state = 'running'; this.sources = []; this.destination = {}; }
    createAnalyser() { return (this.meter = { fftSize: 0, connect() {}, getByteTimeDomainData: (b) => b.fill(128) }); }
    createBuffer(ch, len, rate) { const data = new Float32Array(len); return { duration: len / rate, rate, getChannelData: () => data }; }
    createBufferSource() { const src = { playbackRate: { value: 1 }, connect: (to) => { src.to = to; }, start: (t) => { src.at = t; }, stop: vi.fn(), onended: null }; this.sources.push(src); return src; }
  };
  // The runtime's stand-in: speak() hands over two pieces, then waits to be released.
  tts = {
    voices: [{ name: 'Delia' }, { name: 'Harper' }],
    lost: new Promise(() => {}),
    calls: [],
    speak: vi.fn(async (text, o) => {
      tts.calls.push({ text, voice: o.voice, speed: o.speed });
      o.onAudio(new Float32Array(2400));  // 0.1 s
      o.onAudio(new Float32Array(4800));  // 0.2 s
      await new Promise((res, rej) => { tts.release = res; o.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))); });
      return { audio: new Float32Array(7200), sampleRate: 24000 };
    }),
  };
  LocalVoice._setImport(async (url) => { loads++; LocalVoice._url = url; return { Phonon: { load: async ({ progress }) => { progress(40); progress(100); return tts; } } }; });
  reactor = { states: [], vols: [] };
  globalThis.CoreReactor = { setState: (s) => reactor.states.push(s), setVol: (v) => reactor.vols.push(v), attachAnalyser() {}, detachAnalyser() {} };
});
afterEach(() => { LocalVoice._reset(); LocalVoice._setImport(null); delete window.AudioContext; delete globalThis.CoreReactor; });

describe('LocalVoice.load', () => {
  it('loads the model once for everyone who asks, from the app\'s own vendored player', async () => {
    const seen = [];
    expect(LocalVoice.loaded()).toBe(false);
    const [a, b] = await Promise.all([LocalVoice.load((p) => seen.push(p)), LocalVoice.load()]);
    expect(a).toBe(tts);
    expect(b).toBe(tts);
    expect(loads).toBe(1);
    expect(seen).toEqual([40, 100]);
    expect(LocalVoice._url).toMatch(/\/vendor\/phonon-0\.1\.0-36e7e5e\/phonon\.js$/);
    expect(LocalVoice.loaded()).toBe(true);
    await LocalVoice.load();
    expect(loads).toBe(1);
    expect(LocalVoice.voices().map(v => v.name)).toEqual(['Delia', 'Harper']);
  });

  it('can be asked again after a load that failed', async () => {
    LocalVoice._setImport(async () => { loads++; throw new Error('offline'); });
    await expect(LocalVoice.load()).rejects.toThrow('offline');
    LocalVoice._setImport(async () => { loads++; return { Phonon: { load: async () => tts } }; });
    await expect(LocalVoice.load()).resolves.toBe(tts);
    expect(loads).toBe(2);
  });
});

describe('LocalVoice.speak', () => {
  it('plays each piece as it is made, in order with no gap, and ends when the last has played', async () => {
    const onStart = vi.fn(), onEnd = vi.fn(), onError = vi.fn();
    const done = LocalVoice.speak('  Hello there.  ', { voice: 'Harper', speed: 1.1 }, { onStart, onEnd, onError });
    await flush();
    expect(tts.calls).toEqual([{ text: 'Hello there.', voice: 'Harper', speed: 1.1 }]);
    // Two pieces queued back to back, the first a moment after it arrived.
    expect(ctx.sources).toHaveLength(2);
    expect(ctx.sources[0].at).toBeCloseTo(10.04, 5);
    expect(ctx.sources[1].at).toBeCloseTo(10.14, 5);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(reactor.states).toEqual(['speaking']);
    expect(LocalVoice.isSpeaking()).toBe(true);
    expect(onEnd).not.toHaveBeenCalled();

    tts.release();
    await done;
    expect(onEnd).not.toHaveBeenCalled(); // made, but not yet all heard
    ctx.sources[1].onended();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(LocalVoice.isSpeaking()).toBe(false);
    expect(reactor.vols.at(-1)).toBe(0);
  });

  it('keeps the speed in the model\'s range and leaves out a voice the model does not have', async () => {
    LocalVoice.speak('Hi.', { voice: 'Nobody', speed: 3 }, {});
    await flush();
    expect(tts.calls[0]).toEqual({ text: 'Hi.', voice: undefined, speed: 1.3 });
  });

  it('stops at once, and tells the caller once', async () => {
    const onEnd = vi.fn(), onError = vi.fn();
    const done = LocalVoice.speak('Hello there.', { voice: 'Delia' }, { onEnd, onError });
    await flush();
    LocalVoice.stop();
    expect(ctx.sources.every(s => s.stop.mock.calls.length === 1)).toBe(true);
    expect(onEnd).toHaveBeenCalledTimes(1);
    await done;
    ctx.sources.forEach(s => s.onended && s.onended());
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it('lets a new speech take over from one in progress', async () => {
    const first = vi.fn(), second = vi.fn();
    LocalVoice.speak('One.', {}, { onEnd: first });
    await flush();
    LocalVoice.speak('Two.', {}, { onEnd: second });
    await flush();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
    expect(tts.calls.map(c => c.text)).toEqual(['One.', 'Two.']);
  });

  it('says so when nothing could be said: no model, or nothing to say', async () => {
    const onEnd = vi.fn(), onError = vi.fn();
    LocalVoice._setImport(async () => { throw new Error('offline'); });
    await LocalVoice.speak('Hello.', {}, { onEnd, onError });
    expect(onError).toHaveBeenCalledWith('unavailable');
    expect(onEnd).toHaveBeenCalledTimes(1);
    await LocalVoice.speak('   ', {}, { onEnd, onError });
    expect(onError).toHaveBeenCalledTimes(2);
    expect(onEnd).toHaveBeenCalledTimes(2);
  });
});

describe('LocalVoice, shaping a voice', () => {
  // What a browser gives for building an effect: each node says where it goes.
  const withEffects = () => {
    const made = [];
    const node = (kind) => { const n = { kind, to: [], connect: (x) => { n.to.push(x); }, start: vi.fn(), gain: { value: 1 }, frequency: { value: 0 }, Q: { value: 0 }, delayTime: { value: 0 } }; made.push(n); return n; };
    Object.assign(window.AudioContext.prototype, {
      createGain() { return node('gain'); }, createDelay() { return node('delay'); },
      createBiquadFilter() { return node('filter'); }, createOscillator() { return node('tone'); },
      createWaveShaper() { return node('shaper'); },
    });
    return made;
  };
  afterEach(() => { ['createGain', 'createDelay', 'createBiquadFilter', 'createOscillator', 'createWaveShaper'].forEach(k => { delete window.AudioContext.prototype[k]; }); });

  it('plays it lower and slower with pitch, with the pieces still back to back', async () => {
    LocalVoice.speak('Hello there.', { voice: 'Harper', pitch: 0.8 }, {});
    await flush();
    expect(ctx.sources.map(s => s.playbackRate.value)).toEqual([0.85, 0.85]); // kept in range
    expect(ctx.sources[0].at).toBeCloseTo(10.04, 5);
    expect(ctx.sources[1].at).toBeCloseTo(10.04 + 0.1 / 0.85, 5);
    // No pitch asked for: played as made, straight to the meter.
    LocalVoice.speak('Hello there.', { voice: 'Harper' }, {});
    await flush();
    expect(ctx.sources.slice(2).map(s => s.playbackRate.value)).toEqual([1, 1]);
    expect(ctx.sources[3].at - ctx.sources[2].at).toBeCloseTo(0.1, 5);
    expect(ctx.sources[2].to).toBe(ctx.meter);
  });

  it('sends it through a machine\'s sheen, built once, that ends at the meter', async () => {
    const made = withEffects();
    LocalVoice.speak('Hello there.', { voice: 'Harper', fx: 'synthetic' }, {});
    await flush();
    const head = ctx.sources[0].to;
    expect(head.kind).toBe('gain');
    expect(ctx.sources[1].to).toBe(head);
    // The plain voice, two later copies and a hum, all into one way out.
    const out = made.find(n => n.to.includes(ctx.meter));
    expect(made.filter(n => n.to.includes(out))).toHaveLength(4);
    expect(made.filter(n => n.kind === 'delay').map(n => n.delayTime.value)).toEqual([0.007, 0.016]);
    expect(made.filter(n => n.kind === 'tone').every(n => n.start.mock.calls.length === 1)).toBe(true);
    const count = made.length;
    LocalVoice.speak('Again.', { voice: 'Harper', fx: 'synthetic' }, {});
    await flush();
    expect(made.length).toBe(count);
    expect(ctx.sources.at(-1).to).toBe(head);
    // A plain voice still goes straight to the meter.
    LocalVoice.speak('Plain.', { voice: 'Harper' }, {});
    await flush();
    expect(ctx.sources.at(-1).to).toBe(ctx.meter);
  });

  it('sends it through an arcade cabinet: a small speaker, squashed peaks, coarse steps and one echo', async () => {
    const made = withEffects();
    LocalVoice.speak('Round one.', { voice: 'Harper', fx: 'arcade' }, {});
    await flush();
    const head = ctx.sources[0].to;
    expect(head.kind).toBe('gain');
    // One line from the way in to the speaker's top end, in this order.
    const line = [];
    for (let n = head.to[0]; n && (n.kind === 'filter' || n.kind === 'shaper'); n = n.to[0]) line.push(n);
    expect(line.map(n => n.kind)).toEqual(['filter', 'filter', 'filter', 'shaper', 'shaper', 'filter']);
    expect(line.filter(n => n.kind === 'filter').map(n => [n.type, n.frequency.value])).toEqual([['highpass', 140], ['peaking', 220], ['peaking', 1800], ['lowpass', 4800]]);
    // The first shaper squashes the peaks and never passes full scale; the
    // second cuts the wave into steps.
    const [squash, steps] = line.filter(n => n.kind === 'shaper').map(n => n.curve);
    expect(Math.max(...squash)).toBeCloseTo(1, 5);
    expect(squash[1024 + 256]).toBeGreaterThan(0.25 * 1.5);
    expect(new Set(Array.from(steps, v => v.toFixed(4))).size).toBe(49);
    expect(made.filter(n => n.kind === 'delay').map(n => n.delayTime.value)).toEqual([0.11]);
    expect(made.filter(n => n.to.includes(ctx.meter))).toHaveLength(1);
    // Its own effect, apart from the machine's sheen.
    LocalVoice.speak('Hello.', { voice: 'Harper', fx: 'synthetic' }, {});
    await flush();
    expect(ctx.sources.at(-1).to).not.toBe(head);
    expect(ctx.sources.at(-1).to).not.toBe(ctx.meter);
  });

  it('plays it plain where the effect cannot be built, or is not one it knows', async () => {
    LocalVoice.speak('Hello.', { fx: 'synthetic' }, {});
    await flush();
    expect(ctx.sources[0].to).toBe(ctx.meter);
    withEffects();
    for (const fx of ['underwater', 'constructor', 'toString']) {
      LocalVoice.speak('Hello.', { fx }, {});
      await flush();
      expect(ctx.sources.at(-1).to, fx).toBe(ctx.meter);
    }
    // The arcade needs a wave shaper: without one the voice is plain.
    delete window.AudioContext.prototype.createWaveShaper;
    LocalVoice.speak('Hello.', { fx: 'arcade' }, {});
    await flush();
    expect(ctx.sources.at(-1).to).toBe(ctx.meter);
  });

  it('gives Delamain and the Announcer voices made on the device, shaped and their own', () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../nice.js'), 'utf8');
    [["id:'cyberpunk'", "id:'rx-78-2'", 'synthetic'], ["id:'16bit'", "id:'office'", 'arcade']].forEach(([from, to, fx]) => {
      const entry = src.slice(src.indexOf(from), src.indexOf(to));
      const voice = entry.slice(entry.lastIndexOf('voice:{'));
      expect(voice, from).toContain("provider:'phonon'");
      expect(voice, from).toContain(`fx:'${fx}'`);
      expect(voice, from).toContain('fixed:true');
      expect(voice, from).toMatch(/pitch:0\.\d+/);
      expect(voice, from).not.toContain('elevenlabs');
    });
  });
});

describe('CoreVoice with a voice made on the device', () => {
  const realTheme = globalThis.Theme, realFetch = globalThis.fetch;
  afterEach(() => { globalThis.Theme = realTheme; globalThis.fetch = realFetch; });

  it('speaks it here, sends nothing to a server, and stops it', async () => {
    globalThis.Theme = { ...realTheme, current: () => 'nice', getTheme: () => ({ id: 'nice', voice: { provider: 'phonon', voice: 'Delia', speed: 1 } }) };
    globalThis.fetch = vi.fn();
    expect(CoreVoice.isLocal()).toBe(true);
    expect(CoreVoice.canSpeak()).toBe(true);
    const onEnd = vi.fn();
    CoreVoice.speak('Hello.', { onEnd });
    await flush();
    expect(tts.calls).toEqual([{ text: 'Hello.', voice: 'Delia', speed: 1 }]);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(CoreVoice.isSpeaking()).toBe(true);
    CoreVoice.stop();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(CoreVoice.isSpeaking()).toBe(false);
  });

  it('is not local for a theme with a voice from a provider', () => {
    globalThis.Theme = { ...realTheme, current: () => 'hal-9000', getTheme: () => ({ id: 'hal-9000', voice: { provider: 'elevenlabs', voice: 'hal' } }) };
    expect(CoreVoice.isLocal()).toBe(false);
  });
});
