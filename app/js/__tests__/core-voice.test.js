/**
 * CoreVoice (lib/core-voice.js) playing a clip from the voice service.
 * A browser will not start sound the user has not asked for, and a reply
 * is spoken seconds after the last tap. Pinned here:
 *   - every clip plays through one audio element,
 *   - prime(), called from a tap, plays a moment of silence through that
 *     element and starts the audio contexts, once,
 *   - prime() leaves a clip that is playing alone,
 *   - a clip the browser refuses ends for the caller, who is told 'blocked',
 *   - a clip cut off by stop() is not called refused,
 *   - a clip that ends is forgotten by the element it played through.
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
