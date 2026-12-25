/**
 * CoreVoice (lib/core-voice.js) playing a clip from the voice service.
 * A browser will not start sound the user has not asked for, and a reply
 * is spoken seconds after the last tap. Pinned here:
 *   - every clip plays through one audio element,
 *   - prime(), called from a tap, plays a moment of silence through that
 *     element and starts the audio contexts, once,
 *   - prime() leaves a clip that is playing alone,
 *   - a clip the browser refuses ends for the caller, who is told 'blocked',
 *   - a voice service that can't be reached is said as a failure,
 *   - a clip cut off by stop() is not called refused,
 *   - a clip that ends is forgotten by the element it played through,
 *   - a clip asked for while another is on its way is the one that plays,
 *   - a clip that breaks off part-way is heard as far as it came, and the
 *     caller is told; one cut off by stop() leaves no error behind.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/core-voice.js');

const HAL = { provider: 'elevenlabs', voice: 'hal', model: 'eleven_flash_v2_5', label: 'HAL 9000' };
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const refusal = () => Object.assign(new Error('not allowed'), { name: 'NotAllowedError' });
let made, plays, playResult, real;

class FakeAudio {
  constructor() { made.push(this); this.paused = true; this.src = ''; this.currentTime = 0; }
  play() { plays.push(this.src); this.paused = false; return playResult(); }
  pause() { this.paused = true; }
  load() {}
  removeAttribute(name) { if (name === 'src') this.src = ''; }
}

beforeEach(() => {
  CoreVoice._reset();
  made = []; plays = [];
  playResult = () => Promise.resolve();
  real = { Audio: globalThis.Audio, fetch: globalThis.fetch, Theme: globalThis.Theme, create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  globalThis.Audio = FakeAudio;
  let n = 0;
  URL.createObjectURL = (b) => (b && b.type === 'audio/wav' ? 'blob:silence' : 'blob:clip-' + (++n));
  URL.revokeObjectURL = () => {};
  globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, blob: async () => ({}) }));
  globalThis.SB = { _key: 'k', client: { supabaseUrl: 'https://x.test', auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) } } };
  globalThis.Theme = { current: () => 'hal-9000', getTheme: () => ({ id: 'hal-9000', voice: HAL }) };
  globalThis.CoreReactor = { setState: vi.fn(), attachAnalyser: vi.fn(), detachAnalyser: vi.fn(), unlock: vi.fn() };
  globalThis.LocalVoice = { stop: vi.fn(), isSpeaking: () => false, unlock: vi.fn(), supported: () => false };
});

afterEach(() => {
  CoreVoice._reset();
  globalThis.Audio = real.Audio; globalThis.fetch = real.fetch; globalThis.Theme = real.Theme;
  URL.createObjectURL = real.create; URL.revokeObjectURL = real.revoke;
  delete globalThis.CoreReactor; delete globalThis.LocalVoice;
});

describe('CoreVoice clips', () => {
  it('plays every clip through one audio element', async () => {
    CoreVoice.speak('One.'); await flush();
    const first = made[0];
    first.onended();
    CoreVoice.speak('Two.'); await flush();
    expect(plays).toEqual(['blob:clip-1', 'blob:clip-2']);
    expect(made).toEqual([first]);
  });

  it('takes leave to play from a tap: a moment of silence, and the contexts started', async () => {
    CoreVoice.prime();
    expect(plays).toHaveLength(1);
    // From a blob: the only place the page's policy lets sound come from.
    expect(plays[0]).toBe('blob:silence');
    expect(CoreReactor.unlock).toHaveBeenCalled();
    expect(LocalVoice.unlock).toHaveBeenCalled();
    await flush();
    expect(made[0].paused).toBe(true);
    // Leave once given is kept: a second tap plays nothing more.
    CoreVoice.prime();
    expect(plays).toHaveLength(1);
    // And the reply plays through the element the tap unlocked.
    CoreVoice.speak('Hello.'); await flush();
    expect(made).toHaveLength(1);
    expect(made[0].src).toBe('blob:clip-1');
  });

  it('asks again at the next tap when the browser refused the silence', async () => {
    playResult = () => Promise.reject(refusal());
    CoreVoice.prime(); await flush();
    playResult = () => Promise.resolve();
    CoreVoice.prime();
    expect(plays).toHaveLength(2);
  });

  it('leaves a clip that is playing alone', async () => {
    CoreVoice.speak('Hello.'); await flush();
    CoreVoice.prime();
    expect(made[0].src).toBe('blob:clip-1');
    expect(plays).toEqual(['blob:clip-1']);
  });

  it('ends a clip the browser refuses, and says it was blocked', async () => {
    playResult = () => Promise.reject(refusal());
    const onError = vi.fn(), onEnd = vi.fn();
    CoreVoice.speak('Hello.', { onError, onEnd }); await flush();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith('blocked');
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(CoreVoice.isSpeaking()).toBe(false);
    // Nothing more comes of it when the conversation then stops.
    CoreVoice.stop();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('says as a failure that the voice service could not be reached', async () => {
    Notify.send.mockClear();
    globalThis.fetch = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    CoreVoice.speak('Good morning.');
    await flush();
    expect(Notify.send.mock.calls).toEqual([[{ title: 'Voice unavailable', message: 'The voice service could not be reached.', type: 'error' }]]);
  });

  it('does not call a clip refused when stop() cut it off', async () => {
    let reject;
    playResult = () => new Promise((_, no) => { reject = no; });
    const onError = vi.fn(), onEnd = vi.fn();
    CoreVoice.speak('Hello.', { onError, onEnd }); await flush();
    CoreVoice.stop();
    reject(Object.assign(new Error('interrupted'), { name: 'AbortError' }));
    await flush();
    expect(onError).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('gives up on a voice service that does not answer, and says so', async () => {
    vi.useFakeTimers();
    try {
      globalThis.fetch = vi.fn((url, { signal }) => new Promise((_, no) => { signal.addEventListener('abort', () => no(signal.reason)); }));
      const onError = vi.fn(), onEnd = vi.fn();
      CoreVoice.speak('Hello.', { onError, onEnd });
      await vi.advanceTimersByTimeAsync(25000);
      expect(onEnd).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(10000);
      expect(onError).toHaveBeenCalledWith('unavailable');
      expect(onEnd).toHaveBeenCalledTimes(1);
      expect(CoreVoice.isSpeaking()).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('plays the clip asked for while another was still on its way', async () => {
    const waiting = [];
    globalThis.fetch = vi.fn((url, { signal }) => new Promise((res, rej) => {
      waiting.push(() => res({ ok: true, status: 200, blob: async () => ({}) }));
      signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    const one = vi.fn(), two = vi.fn();
    CoreVoice.speak('One.', { onEnd: one }); await flush();
    CoreVoice.speak('Two.', { onEnd: two }); await flush();
    expect(one).toHaveBeenCalledTimes(1);
    waiting[1](); await flush();
    expect(plays).toEqual(['blob:clip-1']);
    expect(two).not.toHaveBeenCalled();
    made[0].onended();
    expect(two).toHaveBeenCalledTimes(1);
  });

  it('forgets a clip that has ended, so the element can tell it nothing more', async () => {
    const onEnd = vi.fn();
    CoreVoice.speak('Hello.', { onEnd }); await flush();
    const a = made[0];
    a.onplay();
    expect(CoreReactor.attachAnalyser).toHaveBeenCalledWith(a, { direct: false });
    a.onended();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(a.onended).toBe(null);
    expect(a.onplay).toBe(null);
  });
});

describe('CoreVoice clips that arrive as they play', () => {
  let source, chunks, cancel;
  const realMse = window.MediaSource;
  beforeEach(() => {
    source = null; chunks = [];
    window.MediaSource = class {
      static isTypeSupported() { return true; }
      constructor() { source = this; this.readyState = 'closed'; this.on = {}; this.ended = []; setTimeout(() => { this.readyState = 'open'; this.on.sourceopen(); }, 0); }
      addEventListener(name, fn) { this.on[name] = fn; }
      removeEventListener() {}
      addSourceBuffer() { const sb = { updating: false, on: {}, got: [], addEventListener: (n, fn) => { sb.on[n] = fn; }, appendBuffer: (c) => { sb.got.push(c); Promise.resolve().then(() => sb.on.updateend()); } }; return (this.sb = sb); }
      endOfStream(why) { this.ended.push(why || 'end'); this.readyState = 'ended'; }
    };
    cancel = vi.fn(() => Promise.reject(Object.assign(new Error('BodyStreamBuffer was aborted'), { name: 'AbortError' })));
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, body: { getReader: () => ({ cancel, read: () => new Promise((res, rej) => { chunks.push({ give: (value) => res({ value, done: false }), end: () => res({ done: true }), drop: () => rej(new TypeError('network error')) }); }) }) } }));
  });
  afterEach(() => { if (realMse) window.MediaSource = realMse; else delete window.MediaSource; });
  const ready = async () => { await new Promise(r => setTimeout(r, 5)); await flush(); };

  it('plays what came of one that breaks off, then says it was cut', async () => {
    const onError = vi.fn(), onEnd = vi.fn();
    CoreVoice.speak('A long reply.', { onError, onEnd }); await ready();
    chunks[0].give('a'); await flush();
    chunks[1].drop(); await flush();
    expect(source.sb.got).toEqual(['a']);
    // Ended as whole, not as broken, so the part that came is heard out.
    expect(source.ended).toEqual(['end']);
    expect(onEnd).not.toHaveBeenCalled();
    made[0].onended();
    expect(onError.mock.calls).toEqual([['cut']]);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(CoreVoice.isSpeaking()).toBe(false);
  });

  it('takes one whose sound stops coming for one that broke off', async () => {
    const onError = vi.fn(), onEnd = vi.fn();
    CoreVoice.speak('A long reply.', { onError, onEnd }); await ready();
    vi.useFakeTimers();
    try {
      chunks[0].give('a'); await flush();
      await vi.advanceTimersByTimeAsync(29000);
      expect(source.ended).toEqual([]);
      await vi.advanceTimersByTimeAsync(2000);
      expect(source.ended).toEqual(['end']);
      expect(cancel).toHaveBeenCalled();
      made[0].onended();
      expect(onError.mock.calls).toEqual([['cut']]);
      expect(onEnd).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('ends a whole one with nothing to report', async () => {
    const onError = vi.fn(), onEnd = vi.fn();
    CoreVoice.speak('A reply.', { onError, onEnd }); await ready();
    chunks[0].give('a'); await flush();
    chunks[1].end(); await flush();
    made[0].onended();
    expect(onError).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('leaves no error behind when it is stopped as it arrives', async () => {
    const loose = vi.fn();
    process.on('unhandledRejection', loose);
    try {
      CoreVoice.speak('A long reply.'); await ready();
      chunks[0].give('a'); await flush();
      CoreVoice.stop();
      expect(cancel).toHaveBeenCalledTimes(1);
      await new Promise(r => setTimeout(r, 10));
      expect(loose).not.toHaveBeenCalled();
    } finally { process.off('unhandledRejection', loose); }
  });
});
