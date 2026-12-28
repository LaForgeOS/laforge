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
 *     caller is told; one cut off by stop() leaves no error behind,
 *   - a voice that costs credit speaks only at a price that was said and
 *     taken, once; until then, and for whoever says no, a free one does.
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
  State.set('user', { id: 'u1' });
  localStorage.setItem(Utils.KEYS.voicePrice('u1'), '0.08'); // its price was said, and taken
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
  // MediaSource opens on another timer. A busy runner can reach a fixed
  // delay before read() has even registered its first chunk.
  const ready = () => vi.waitFor(() => expect(chunks[0]).toBeDefined(), { interval: 5 });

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

describe('CoreVoice and what a voice costs', () => {
  const KEY = Utils.KEYS.voicePrice('u1');
  const sent = () => fetch.mock.calls.map(c => JSON.parse(c[1].body));
  let voice, answer, picked;
  beforeEach(() => {
    localStorage.removeItem(KEY);
    voice = { ...HAL, spare: 'Miles' };
    picked = '';
    globalThis.Theme.getTheme = () => ({ id: 'hal-9000', voice });
    globalThis.Conductor = { voiceChoice: () => picked, setVoice: vi.fn((v) => { picked = v; }) };
    globalThis.LocalVoice = { ...globalThis.LocalVoice, supported: () => true, speak: vi.fn() };
    globalThis.Confirm = { ask: vi.fn(async () => answer) };
    answer = true;
  });
  afterEach(() => { delete globalThis.Conductor; delete globalThis.Confirm; });

  it('says its price and asks before the first one speaks, then sends that price with each', async () => {
    expect(await CoreVoice.agree()).toBe(true);
    expect(Confirm.ask).toHaveBeenCalledWith({
      title: 'Use the HAL 9000 voice?',
      message: 'It costs $0.08 per 1,000 characters from your credit. An answer of 300 characters is about 2\u00a0cents.',
      confirm: 'Use it', cancel: 'Use a free voice', dismissed: null,
    });
    CoreVoice.speak('One.'); await flush();
    expect(sent().map(b => b.shown_rate)).toEqual([0.08]);
    // Once: not the next time, nor once the page has loaded again.
    CoreVoice._reset();
    expect(await CoreVoice.agree()).toBe(true);
    expect(Confirm.ask).toHaveBeenCalledTimes(1);
    // A dearer one is another price, and so is any for another account.
    voice = { ...voice, model: 'eleven_v3', label: 'Dwight' };
    await CoreVoice.agree();
    expect(Confirm.ask.mock.calls[1][0].message).toBe('It costs $0.16 per 1,000 characters from your credit. An answer of 300 characters is about 5\u00a0cents.');
    voice = { ...voice, model: 'eleven_flash_v2_5' };
    await CoreVoice.agree();
    expect(Confirm.ask).toHaveBeenCalledTimes(2);
    State.set('user', { id: 'u2' });
    await CoreVoice.agree();
    expect(Confirm.ask).toHaveBeenCalledTimes(3);
  });

  it('takes the free voice from then on for whoever asks for it', async () => {
    answer = false;
    expect(await CoreVoice.agree()).toBe(true);
    expect(Conductor.setVoice).toHaveBeenCalledWith('Miles');
    CoreVoice.speak('One.'); await flush();
    expect(LocalVoice.speak).toHaveBeenCalledWith('One.', expect.objectContaining({ provider: 'phonon', voice: 'Miles' }), undefined);
    expect(await CoreVoice.agree()).toBe(true);
    expect(Confirm.ask).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('says nothing after a question closed with no answer, and asks again', async () => {
    answer = null;
    expect(await CoreVoice.agree()).toBe(false);
    expect(await CoreVoice.agree()).toBe(false);
    expect(Confirm.ask).toHaveBeenCalledTimes(2);
    expect(Conductor.setVoice).not.toHaveBeenCalled();
  });

  it('is not used where nobody was asked: a free one speaks, or none', async () => {
    CoreVoice.speak('One.'); await flush();
    expect(LocalVoice.speak).toHaveBeenCalledWith('One.', { provider: 'phonon', voice: 'Miles', speed: 1 }, undefined);
    LocalVoice.supported = () => false;
    const onError = vi.fn(), onEnd = vi.fn();
    CoreVoice.speak('Two.', { onError, onEnd }); await flush();
    expect(onError).toHaveBeenCalledWith('unavailable');
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('needs no question once it was picked with its price beside it', async () => {
    CoreVoice.agreed();
    expect(await CoreVoice.agree()).toBe(true);
    expect(Confirm.ask).not.toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toBe('0.08');
  });

  it('asks nobody who has a free voice, no account or no credit', async () => {
    voice = { provider: 'phonon', voice: 'Delia', speed: 1 };
    await CoreVoice.agree();
    CoreVoice.agreed();
    expect(localStorage.getItem(KEY)).toBeNull();
    voice = HAL;
    State.set('user', null);
    await CoreVoice.agree();
    State.set('user', { id: 'u1' });
    State.set('balance_read', true);
    State.set('token_balance', { balance_micros: 0, held_micros: 0 });
    await CoreVoice.agree();
    expect(Confirm.ask).not.toHaveBeenCalled();
    // The server is asked, and says there is no credit; no price goes with it.
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 402, json: async () => ({ code: 'insufficient_credit' }) }));
    CoreVoice.speak('One.'); await flush();
    expect(sent()[0]).not.toHaveProperty('shown_rate');
    expect(Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: 'Not enough credit for voice' }));
    // With credit whose amount could not be read, it asks.
    State.set('balance_read', false);
    State.set('token_balance', null);
    CoreVoice._reset();
    await CoreVoice.agree();
    expect(Confirm.ask).toHaveBeenCalledTimes(1);
  });

  it('asks again when the server says it costs more now', async () => {
    State.set('balance_read', true);
    State.set('token_balance', { balance_micros: 5_000_000, held_micros: 0 });
    await CoreVoice.agree();
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 402, json: async () => ({ code: 'price_changed', rate: 0.1 }) }));
    CoreVoice.speak('One.'); await flush();
    expect(LocalVoice.speak).toHaveBeenCalledTimes(1);
    expect(Notify.send).not.toHaveBeenCalled();
    await CoreVoice.agree();
    expect(Confirm.ask.mock.calls.at(-1)[0].message).toMatch(/^It costs \$0\.10 per 1,000 characters/);
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, blob: async () => ({}) }));
    CoreVoice.speak('Two.'); await flush();
    expect(sent()[0].shown_rate).toBe(0.1);
  });
});
