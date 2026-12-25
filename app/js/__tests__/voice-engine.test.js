/**
 * VoiceEngine (lib/voice-engine.js): a spoken conversation, turn by turn.
 * Pinned here:
 *   - it hears with the browser's speech recognition, and in the desktop
 *     app (no speech service behind that API) with LocalHearing's, made on
 *     the device; where neither can, it does not run,
 *   - a recognizer that waits for the quiet itself is waited on less, and
 *     not while it is still making the words,
 *   - a turn is taken once words have come and then a moment of quiet,
 *   - the reply is spoken as plain speech, then it listens again,
 *   - speaking or thinking can be interrupted, by hand or by a voice over it,
 *   - errors are reported and the conversation carries on where it can,
 *   - muting and stopping let go of the recognition and the microphone,
 *   - a microphone that cannot be used ends the conversation, said once,
 *   - the Android app is asked for the microphone once, not twice at a time.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/voice-engine.js');

let made, spoken, reactor;
const said = (...parts) => ({ results: parts.map(t => [{ transcript: t }]) });
const sr = () => made.at(-1);
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

beforeEach(() => {
  vi.useFakeTimers();
  made = []; spoken = [];
  window.webkitSpeechRecognition = class {
    constructor() { made.push(this); this.on = false; }
    start() { this.on = true; }
    stop() { this.on = false; this.onend && this.onend(); }
    abort() { this.on = false; }
  };
  globalThis.CoreVoice = {
    speak: vi.fn((text, opts) => { spoken.push({ text, opts }); }),
    stop: vi.fn(() => { const c = spoken.at(-1); if (c && !c.ended) { c.ended = true; c.opts.onEnd(); } }),
  };
  reactor = { state: [], vol: [] };
  globalThis.CoreReactor = { setState: (s) => reactor.state.push(s), setVol: (v) => reactor.vol.push(v) };
});
afterEach(() => {
  VoiceEngine.stop();
  vi.useRealTimers();
  delete window.webkitSpeechRecognition; delete window.NiceDesktop; delete globalThis.LocalHearing; delete globalThis.LocalVoice;
  delete globalThis.CoreVoice; delete globalThis.CoreReactor;
});

function begin(over = {}) {
  const seen = { states: [], heard: [], said: [], errors: [] };
  const opts = {
    ask: vi.fn(async () => ({ text: 'Hello.' })),
    stopAsk: vi.fn(),
    onState: (s) => seen.states.push(s),
    onHeard: (t) => seen.heard.push(t),
    onSaid: (t) => seen.said.push(t),
    onError: (e) => seen.errors.push(e),
    ...over,
  };
  const ok = VoiceEngine.start(opts);
  return { ok, opts, seen };
}

describe('what hears', () => {
  class Local { constructor() { made.push(this); } start() { this.on = true; } stop() { this.on = false; } abort() { this.on = false; } }
  Local.local = true;
  Local.QUIET_MS = 300;
  const local = (supported = true) => { globalThis.LocalHearing = { supported: () => supported, Recognition: Local }; };

  it('is the browser\'s speech recognition on the web, whatever else is here', () => {
    local();
    expect(VoiceEngine.recognizer()).toBe(window.webkitSpeechRecognition);
    expect(VoiceEngine.hearsLocally()).toBe(false);
    window.SpeechRecognition = class {};
    expect(VoiceEngine.recognizer()).toBe(window.SpeechRecognition);
    delete window.SpeechRecognition;
    delete window.webkitSpeechRecognition;
    expect(VoiceEngine.recognizer()).toBe(null);
    expect(VoiceEngine.supported()).toBe(false);
  });

  it('is the one made on the device in the desktop app, whose Chromium has no speech service', () => {
    window.NiceDesktop = {};
    expect(VoiceEngine.supported()).toBe(false); // no LocalHearing here
    expect(begin().ok).toBe(false);
    local(false);
    expect(VoiceEngine.recognizer()).toBe(null);
    local();
    expect(VoiceEngine.recognizer()).toBe(Local);
    expect(VoiceEngine.supported()).toBe(true);
    expect(VoiceEngine.hearsLocally()).toBe(true);
    const { ok } = begin();
    expect(ok).toBe(true);
    expect(sr()).toBeInstanceOf(Local);
    expect(sr().on).toBe(true);
    expect(sr().continuous).toBe(true);
    expect(sr().interimResults).toBe(true);
  });

  it('waits less after the words of one that waits for the quiet itself, but not while it still makes them', () => {
    window.NiceDesktop = {};
    local();
    const { opts } = begin();
    sr().hearing = true;
    sr().onresult(said('book a table'));
    vi.advanceTimersByTime(Local.QUIET_MS + 500);
    expect(opts.ask).not.toHaveBeenCalled();
    sr().hearing = false;
    sr().onresult(said('book a table for two'));
    vi.advanceTimersByTime(Local.QUIET_MS - 1);
    expect(opts.ask).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(opts.ask).toHaveBeenCalledWith('book a table for two');
  });
});

describe('a turn', () => {
  it('listens, takes the words after a quiet moment, speaks the reply, and listens again', async () => {
    const { ok, opts, seen } = begin({ ask: vi.fn(async () => ({ text: 'Hi **Ben**, see `x`.' })) });
    expect(ok).toBe(true);
    expect(VoiceEngine.state()).toBe('listening');
    expect(sr().on).toBe(true);
    expect(sr().continuous).toBe(true);

    sr().onresult(said('where does', ' the launch site stand'));
    expect(seen.heard).toEqual(['where does the launch site stand']);
    vi.advanceTimersByTime(VoiceEngine.SILENCE_MS - 1);
    expect(opts.ask).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(VoiceEngine.state()).toBe('thinking');
    expect(opts.ask).toHaveBeenCalledWith('where does the launch site stand');
    expect(made[0].on).toBe(false); // it stops hearing while it thinks

    await flush();
    expect(VoiceEngine.state()).toBe('speaking');
    expect(seen.said).toEqual(['Hi **Ben**, see `x`.']);
    expect(spoken[0].text).toBe('Hi Ben, see x.');

    spoken[0].opts.onEnd();
    expect(VoiceEngine.state()).toBe('listening');
    expect(made).toHaveLength(2);
    expect(sr().on).toBe(true);
    expect(seen.states).toEqual(['listening', 'thinking', 'speaking', 'listening']);
    expect(reactor.state).toEqual(['listening', 'streaming', 'speaking', 'listening']);
    expect(seen.errors).toEqual([]);
  });

  it('waits for the quiet to come after the last word, not the first', () => {
    const { opts } = begin();
    sr().onresult(said('tell me'));
    vi.advanceTimersByTime(800);
    sr().onresult(said('tell me about the pricing chat'));
    vi.advanceTimersByTime(800);
    expect(opts.ask).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(opts.ask).toHaveBeenCalledWith('tell me about the pricing chat');
  });

  it('listens again when the service ends with nothing said, and takes the turn when it ends with words', () => {
    const { opts } = begin();
    sr().onend();
    expect(made).toHaveLength(1);
    vi.advanceTimersByTime(250);
    expect(made).toHaveLength(2);
    expect(VoiceEngine.state()).toBe('listening');
    sr().onresult(said('hello'));
    sr().onend();
    expect(opts.ask).toHaveBeenCalledWith('hello');
  });

  it('says a reply did not come, and listens again', async () => {
    const { seen } = begin({ ask: vi.fn(async () => ({ error: 'busy' })) });
    sr().onresult(said('hello'));
    vi.advanceTimersByTime(VoiceEngine.SILENCE_MS);
    await flush();
    expect(seen.errors).toEqual(['busy']);
    expect(VoiceEngine.state()).toBe('listening');
    expect(spoken).toEqual([]);

    VoiceEngine.stop();
    const again = begin({ ask: vi.fn(async () => { throw new Error('boom'); }) });
    sr().onresult(said('hello'));
    vi.advanceTimersByTime(VoiceEngine.SILENCE_MS);
    await flush();
    expect(again.seen.errors).toEqual(['no-reply']);
  });

  it('passes on why no reply came', async () => {
    const onError = vi.fn();
    begin({ ask: vi.fn(async () => ({ error: 'no-reply', detail: "You're offline." })), onError });
    sr().onresult(said('hello'));
    vi.advanceTimersByTime(VoiceEngine.SILENCE_MS);
    await flush();
    expect(onError).toHaveBeenCalledWith('no-reply', "You're offline.");
  });

  it('passes on why the voice did not play, and still listens again', async () => {
    const { seen } = begin();
    sr().onresult(said('hello'));
    vi.advanceTimersByTime(VoiceEngine.SILENCE_MS);
    await flush();
    spoken[0].opts.onError('credit');
    spoken[0].opts.onEnd();
    expect(seen.errors).toEqual(['voice-credit']);
    expect(VoiceEngine.state()).toBe('listening');
  });
});

describe('interrupting', () => {
  it('stops the speech and listens, once', async () => {
    begin();
    sr().onresult(said('hello'));
    vi.advanceTimersByTime(VoiceEngine.SILENCE_MS);
    await flush();
    expect(VoiceEngine.state()).toBe('speaking');
    VoiceEngine.interrupt();
    expect(CoreVoice.stop).toHaveBeenCalledTimes(1);
    expect(VoiceEngine.state()).toBe('listening');
    // The stopped clip's end found it listening already: one new recognition, not two.
    expect(made).toHaveLength(2);
  });

  it('abandons a reply being thought of, and never speaks it', async () => {
    let answer;
    const { opts, seen } = begin({ ask: vi.fn(() => new Promise(r => { answer = r; })) });
    sr().onresult(said('hello'));
    vi.advanceTimersByTime(VoiceEngine.SILENCE_MS);
    expect(VoiceEngine.state()).toBe('thinking');
    VoiceEngine.interrupt();
    expect(opts.stopAsk).toHaveBeenCalledTimes(1);
    expect(VoiceEngine.state()).toBe('listening');
    answer({ text: 'Too late.' });
    await flush();
    expect(spoken).toEqual([]);
    expect(seen.said).toEqual([]);
  });

  it('does nothing while it is only listening', () => {
    begin();
    VoiceEngine.interrupt();
    expect(made).toHaveLength(1);
    expect(CoreVoice.stop).not.toHaveBeenCalled();
  });

  it('is done by a voice held over the speech, not by a short noise', async () => {
    let loud = 0, frame = null;
    const stopped = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: stopped }] })) } });
    window.AudioContext = class {
      createAnalyser() { return { fftSize: 0, getByteTimeDomainData: (buf) => buf.fill(128 + loud) }; }
      createMediaStreamSource() { return { connect() {} }; }
      close() {}
    };
    const raf = globalThis.requestAnimationFrame, caf = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = (fn) => { frame = fn; return 1; };
    globalThis.cancelAnimationFrame = () => { frame = null; };
    try {
      const levels = [];
      begin({ onLevel: (v) => levels.push(v) });
      await flush();
      expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      sr().onresult(said('hello'));
      vi.advanceTimersByTime(VoiceEngine.SILENCE_MS);
      await flush();
      expect(VoiceEngine.state()).toBe('speaking');

      // The device's own voice is not taken out of what the microphone
      // hears, as the app's is: it is not taken for the user's.
      let byDevice = true;
      globalThis.LocalVoice = { byDevice: () => byDevice };
      loud = 20;            // 20/128 × 5 = 0.78: a voice
      frame(100);
      frame(200 + VoiceEngine.BARGE_MS);
      expect(VoiceEngine.state()).toBe('speaking');
      byDevice = false;

      frame(1000);
      frame(1100);          // a short noise…
      loud = 0;
      frame(1200);          // …that stops: the speech goes on
      expect(VoiceEngine.state()).toBe('speaking');
      loud = 20;
      frame(1300);
      frame(1500);
      expect(VoiceEngine.state()).toBe('speaking');
      frame(1300 + VoiceEngine.BARGE_MS);
      expect(VoiceEngine.state()).toBe('listening');
      expect(CoreVoice.stop).toHaveBeenCalledTimes(1);
      expect(levels.at(-1)).toBeCloseTo(0.78, 1);

      VoiceEngine.stop();
      expect(stopped).toHaveBeenCalledTimes(1); // the microphone is let go
      expect(frame).toBeNull();
    } finally {
      globalThis.requestAnimationFrame = raf; globalThis.cancelAnimationFrame = caf;
      delete window.AudioContext; delete navigator.mediaDevices;
    }
  });
});

describe('the microphone', () => {
  it('ends the conversation when it is blocked, and says so', () => {
    const { seen } = begin();
    sr().onerror({ error: 'not-allowed' });
    expect(seen.errors).toEqual(['mic-blocked']);
    expect(VoiceEngine.state()).toBe('off');
    expect(seen.states.at(-1)).toBe('off');
  });

  it('carries on after a quiet spell the service calls an error', () => {
    const { seen } = begin();
    sr().onerror({ error: 'no-speech' });
    sr().onend();
    vi.advanceTimersByTime(250);
    expect(seen.errors).toEqual([]);
    expect(VoiceEngine.state()).toBe('listening');
  });

  it('mutes and unmutes without ending the conversation', () => {
    const { opts, seen } = begin();
    sr().onresult(said('half a thou'));
    VoiceEngine.setMuted(true);
    expect(VoiceEngine.muted()).toBe(true);
    expect(VoiceEngine.state()).toBe('muted');
    expect(made[0].on).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(opts.ask).not.toHaveBeenCalled(); // what was half said is dropped
    VoiceEngine.setMuted(false);
    expect(VoiceEngine.state()).toBe('listening');
    expect(made).toHaveLength(2);
    expect(seen.states).toEqual(['listening', 'muted', 'listening']);
  });

  it('ends the conversation when no microphone can be used, says so once, and does not ask again', () => {
    const { seen } = begin();
    const first = sr();
    // As LocalHearing and Chrome report a microphone that is missing or held: the error, then the end.
    first.onerror({ error: 'audio-capture' });
    if (first.onend) first.onend();
    vi.advanceTimersByTime(1000);
    expect(seen.errors).toEqual(['mic-missing']);
    expect(VoiceEngine.state()).toBe('off');
    expect(seen.states.at(-1)).toBe('off');
    expect(made).toHaveLength(1);
  });
});

/* The microphone opened for the level meter: 'Microphone off' lets go of it. */
describe('the microphone, turned off', () => {
  let streams, gum, frame, held, raf, caf;
  beforeEach(() => {
    streams = []; frame = null; held = null;
    // getUserMedia answers at once, or when the test says (held).
    gum = vi.fn(() => {
      const st = { stop: vi.fn() };
      const stream = { getTracks: () => [{ stop: st.stop }] };
      streams.push(st);
      return held ? new Promise((res) => held.push(() => res(stream))) : Promise.resolve(stream);
    });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: gum } });
    window.AudioContext = class {
      createAnalyser() { return { fftSize: 0, getByteTimeDomainData: (buf) => buf.fill(128) }; }
      createMediaStreamSource() { return { connect() {} }; }
      close() {}
    };
    raf = globalThis.requestAnimationFrame; caf = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = (fn) => { frame = fn; return 1; };
    globalThis.cancelAnimationFrame = () => { frame = null; };
  });
  afterEach(() => {
    VoiceEngine.stop();
    globalThis.requestAnimationFrame = raf; globalThis.cancelAnimationFrame = caf;
    delete window.AudioContext; delete navigator.mediaDevices;
  });

  it('lets go of the microphone, and takes it again when turned back on', async () => {
    const levels = [];
    begin({ onLevel: (v) => levels.push(v) });
    await flush();
    expect(gum).toHaveBeenCalledTimes(1);
    expect(frame).toBeTypeOf('function');
    VoiceEngine.setMuted(true);
    expect(streams[0].stop).toHaveBeenCalledTimes(1);
    expect(frame).toBeNull();
    expect(levels.at(-1)).toBe(0);
    VoiceEngine.setMuted(false);
    await flush();
    expect(gum).toHaveBeenCalledTimes(2);
    expect(streams[1].stop).not.toHaveBeenCalled();
    expect(frame).toBeTypeOf('function');
    VoiceEngine.stop();
    expect(streams[1].stop).toHaveBeenCalledTimes(1);
    expect(streams[0].stop).toHaveBeenCalledTimes(1);
  });

  it('lets go of it while a reply is being spoken, too', async () => {
    begin();
    await flush();
    sr().onresult(said('hello'));
    vi.advanceTimersByTime(VoiceEngine.SILENCE_MS);
    await flush();
    expect(VoiceEngine.state()).toBe('speaking');
    VoiceEngine.setMuted(true);
    expect(streams[0].stop).toHaveBeenCalledTimes(1);
    expect(VoiceEngine.state()).toBe('speaking');
  });

  it('lets go of a microphone that only answers after it was turned off', async () => {
    held = [];
    begin();
    VoiceEngine.setMuted(true);
    held[0]();
    await flush();
    expect(streams[0].stop).toHaveBeenCalledTimes(1);
    expect(frame).toBeNull();
  });

  it('keeps one microphone, not two, when turned off and straight back on', async () => {
    held = [];
    begin();
    VoiceEngine.setMuted(true);
    VoiceEngine.setMuted(false);
    expect(gum).toHaveBeenCalledTimes(2);
    held[0]();
    held[1]();
    await flush();
    expect(streams[0].stop).toHaveBeenCalledTimes(1);
    expect(streams[1].stop).not.toHaveBeenCalled();
    VoiceEngine.stop();
    expect(streams[1].stop).toHaveBeenCalledTimes(1);
    expect(streams[0].stop).toHaveBeenCalledTimes(1);
  });
});

describe('stopping', () => {
  it('lets go of everything and reports off', async () => {
    const { opts, seen } = begin();
    sr().onresult(said('hello'));
    vi.advanceTimersByTime(VoiceEngine.SILENCE_MS);
    VoiceEngine.stop();
    expect(opts.stopAsk).toHaveBeenCalledTimes(1);
    expect(CoreVoice.stop).toHaveBeenCalled();
    expect(VoiceEngine.state()).toBe('off');
    expect(seen.states.at(-1)).toBe('off');
    await flush();
    expect(spoken).toEqual([]);
    vi.advanceTimersByTime(5000);
    expect(made).toHaveLength(1);
  });
});

describe('VoiceEngine in the Android app, which can hold one microphone question', () => {
  let answer, asked;
  const raf = globalThis.requestAnimationFrame, caf = globalThis.cancelAnimationFrame;
  beforeEach(() => {
    asked = 0;
    globalThis.NativeApp = { platform: () => 'android' };
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: () => { asked++; return new Promise((yes, no) => { answer = { yes: () => yes({ getTracks: () => [{ stop() {} }] }), no: (name) => no(Object.assign(new Error('no'), { name })) }; }); } } });
    window.AudioContext = class { createAnalyser() { return { fftSize: 0, getByteTimeDomainData: (b) => b.fill(128) }; } createMediaStreamSource() { return { connect() {} }; } close() {} };
    globalThis.requestAnimationFrame = () => 1; globalThis.cancelAnimationFrame = () => {};
  });
  afterEach(() => {
    VoiceEngine.stop();
    globalThis.requestAnimationFrame = raf; globalThis.cancelAnimationFrame = caf;
    delete globalThis.NativeApp; delete window.AudioContext; delete navigator.mediaDevices;
  });

  it('listens once the meter\'s question is answered, and not before', async () => {
    const { seen } = begin();
    expect(asked).toBe(1);
    expect(seen.states).toEqual(['listening']);
    expect(made).toHaveLength(0);
    answer.yes(); await flush(); await flush();
    expect(made).toHaveLength(1);
    expect(sr().on).toBe(true);
    // Turned off and on again: the same order.
    VoiceEngine.setMuted(true);
    VoiceEngine.setMuted(false);
    expect(asked).toBe(2);
    expect(made).toHaveLength(1);
    answer.yes(); await flush(); await flush();
    expect(made).toHaveLength(2);
  });

  it('takes a no for a no, and does not ask again', async () => {
    const { seen } = begin();
    answer.no('NotAllowedError'); await flush(); await flush();
    expect(seen.errors).toEqual(['mic-blocked']);
    expect(made).toHaveLength(0);
    expect(VoiceEngine.state()).toBe('off');
  });

  it('listens without the meter where only the meter cannot be had', async () => {
    begin();
    answer.no('NotReadableError'); await flush(); await flush();
    expect(made).toHaveLength(1);
  });

  it('starts nothing when it was ended while the question was up', async () => {
    begin();
    VoiceEngine.stop();
    answer.yes(); await flush(); await flush();
    expect(made).toHaveLength(0);
  });

  it('asks for both at once elsewhere, as browsers allow', () => {
    NativeApp.platform = () => 'web';
    begin();
    expect(asked).toBe(1);
    expect(made).toHaveLength(1);
  });
});

describe('VoiceEngine.speakable', () => {
  it('reads a table a row at a time, without the dashes under its headings', () => {
    const table = '| Day | Task | Time |\n| --- | :---: | ---: |\n| Monday | Outline | 1 hour |\n| Tuesday | **Draft** | 2 hours |';
    expect(VoiceEngine.speakable('The plan:\n\n' + table + '\n\nThat is all.'))
      .toBe('The plan: Day, Task, Time. Monday, Outline, 1 hour. Tuesday, Draft, 2 hours. That is all.');
    expect(VoiceEngine.speakable('Day | Task\n--- | ---\nMonday | Outline')).toBe('Day, Task Monday, Outline');
    expect(VoiceEngine.speakable('One.\n\n---\n\nTwo -- or so.')).toBe('One. Two -- or so.');
  });

  it('is quick with a long line of spaces, dashes and bars', () => {
    const t0 = Date.now();
    for (const c of [' ', '-', '|', '| ', '-- ', '|--']) VoiceEngine.speakable('x' + c.repeat(60000) + 'x');
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('names the place where the rest can be read', () => {
    const long = 'A sentence of some length goes here. '.repeat(60);
    expect(VoiceEngine.speakable(long, undefined, 'in the chat')).toMatch(/ The rest is in the chat\.$/);
    expect(VoiceEngine.speakable('See:\n```js\nlet a;\n```', undefined, 'in the chat')).toBe('See: (code, in the chat)');
    // All of it, however it is marked, and one the reply never closed.
    expect(VoiceEngine.speakable('See:\n````md\n# App\n```js\nlet a;\n```\n````\nThat is it.')).toBe('See: (code, on screen) That is it.');
    expect(VoiceEngine.speakable('See:\n~~~js\nlet a;\n~~~\nThen:\n```js\nlet b;')).toBe('See: (code, on screen) Then: (code, on screen)');
  });

  it('turns a written reply into something a voice can say', () => {
    expect(VoiceEngine.speakable('## Status\n\n- **Draft 2** is done\n- See [the doc](https://x.test/a) or https://y.test\n\n```js\nlet a = 1;\n```\nUse `npm test`.'))
      .toBe('Status Draft 2 is done See the doc or a link (code, on screen) Use npm test.');
  });

  it('cuts a long reply at the end of a sentence and says the rest is on screen', () => {
    const long = ('This is one sentence of the reply. '.repeat(40)).trim();
    const out = VoiceEngine.speakable(long);
    expect(out.length).toBeLessThanOrEqual(VoiceEngine.SPEAK_MAX + 30);
    expect(out.endsWith('reply. The rest is on screen.')).toBe(true);
  });
});
