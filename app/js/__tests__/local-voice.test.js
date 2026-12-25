/**
 * LocalVoice (lib/local-voice.js): a voice made on this device, and
 * CoreVoice's use of it. Pinned here:
 *   - the model loads once, however many ask, and reports its progress,
 *   - speech is queued piece by piece as it is made, in order, with no gaps,
 *   - onStart fires at the first sound and onEnd once the last has played,
 *   - stop() ends it at once, and a failure says so; either way onEnd fires once,
 *   - a theme with provider 'phonon' is spoken here and nothing goes to a server,
 *   - writing the model cannot spell is said by the device's own voice for
 *     that language, or not at all, and said so,
 *   - a character's voice is shaped from the catalog: played lower or higher
 *     (pitch) and through a machine's sheen (fx), and Delamain's is one.
 */

import { describe, it, expect, beforeEach, afterEach, onTestFinished, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const mocks = installViewMocks();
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

  it('ends at once when the last piece was heard before the model was done', async () => {
    const onEnd = vi.fn();
    const done = LocalVoice.speak('Hello there.', { voice: 'Delia' }, { onEnd });
    await flush();
    ctx.currentTime = 30; // everything queued has played out
    tts.release();
    await done;
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(LocalVoice.isSpeaking()).toBe(false);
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

describe('LocalVoice, writing the model cannot spell', () => {
  // As a Mac's browser lists them: novelty voices first, then a language's own.
  const mac = [
    { name: 'Eddy (Japanese (Japan))', lang: 'ja-JP', localService: true }, { name: 'Google 日本語', lang: 'ja-JP', localService: false }, { name: 'Kyoko', lang: 'ja-JP', localService: true },
    { name: 'Eddy (Chinese (Taiwan))', lang: 'zh-TW', localService: true }, { name: 'Meijia', lang: 'zh-TW', localService: true }, { name: 'Tingting', lang: 'zh-CN', localService: true },
    { name: 'Lesya', lang: 'uk_UA', localService: true }, { name: 'Milena', lang: 'ru-RU', localService: true }, { name: 'Majed', lang: 'ar-001', localService: true },
  ];
  let voices, said, synth;
  beforeEach(() => {
    voices = mac; said = [];
    synth = window.speechSynthesis = Object.assign(new EventTarget(), { getVoices: () => voices, speak: (u) => said.push(u), cancel: vi.fn() });
    globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  });
  afterEach(() => { LocalVoice.stop(); delete window.speechSynthesis; delete globalThis.SpeechSynthesisUtterance; vi.unstubAllGlobals(); vi.useRealTimers(); });
  const hooks = () => { const told = []; return { told, onStart: () => told.push('start'), onError: (why) => told.push(why), onEnd: () => told.push('end') }; };

  it('knows which language a text is in by its letters, the user\'s own first where two share them', () => {
    for (const [text, lang] of [
      ['Good afternoon. 你好 means hello.', ''], ['Très bien, à bientôt !', ''], ['12:30, 45 %', ''], ['', ''],
      ['こんにちは。明日の天気は晴れです。', 'ja'], ['東京都庁舎 展望室 入場無料 ご案内', 'ja'], ['今天天气很好，我们去公园吧。', 'zh-CN'], ['오늘 날씨가 좋네요.', 'ko'],
      ['Сегодня хорошая погода.', 'ru'], ['مرحبا، كيف حالك؟', 'ar'], ['आज मौसम अच्छा है।', 'hi'], ['Καλημέρα σας.', 'el'], ['שלום, מה שלומך?', 'he'], ['สวัสดีครับ', 'th'], ['ខ្ញុំសុខសប្បាយទេ។', 'km'],
      // With the names of programs in it, longer than its own few characters.
      ['要在 Python 中读取 CSV 文件，可以使用 pandas 库的 read_csv 函数。', 'zh-CN'], ['React の useEffect は描画の後に動きます。', 'ja'], ['JavaScript에서 Array.prototype.map 함수로 새 배열을 만듭니다.', 'ko'],
      ['To thank someone in Chinese, say 非常感谢你.', ''],
    ]) expect(LocalVoice.tongue(text), text).toBe(lang);
    vi.stubGlobal('navigator', { languages: ['en-US', 'uk-UA', 'zh-TW'] });
    expect(LocalVoice.tongue('Сьогодні гарна погода.')).toBe('uk-UA');
    expect(LocalVoice.tongue('今天天氣很好。')).toBe('zh-TW');
    expect(LocalVoice.tongue('こんにちは。')).toBe('ja');
  });

  it('knows another language in its own letters too, where the device has a voice for it', async () => {
    const texts = [
      ['Il fera beau demain dans le nord, mais des averses sont prévues au sud.', 'fr'], ['Bonjour ! Comment puis-je vous aider ?', 'fr'],
      ['¡Hola! ¿En qué puedo ayudarte hoy?', 'es'], ['Morgen wird es im Norden schön, aber im Süden sind Schauer möglich.', 'de'], ['Non sono sicuro di aver capito la domanda.', 'it'],
      ['Não tenho certeza se entendi a sua pergunta.', 'pt'], ['Ik weet niet zeker of ik je vraag begrijp.', 'nl'], ['Nie wiem, czy dobrze rozumiem. Może to być coś innego?', 'pl'],
    ];
    // English, with names and words of other languages in it.
    const english = ['Good afternoon. How can I help you?', 'To thank someone in French, say « merci pour votre aide ».', 'The restaurant is called Le Petit Prince de la Rue des Fleurs.',
      'Los Angeles, San Francisco, El Paso, Las Cruces', 'Ludwig van Beethoven and Vincent van Gogh never met.', 'Do no harm.', 'Ask for less at once.', 'Rent a van.', '12:30'];
    // This one has none for these: the model reads them.
    for (const [text] of texts) expect(LocalVoice.tongue(text), text).toBe('');
    voices = [...mac, ...['fr-FR', 'es-MX', 'de-DE', 'it-IT', 'pt-BR', 'nl-NL', 'pl-PL', 'da-DK', 'hu-HU', 'cs-CZ'].map(lang => ({ name: 'V-' + lang, lang, localService: true }))];
    for (const [text, lang] of texts) expect(LocalVoice.tongue(text), text).toBe(lang);
    for (const text of english) expect(LocalVoice.tongue(text), text).toBe('');
    LocalVoice.speak(texts[0][0], { voice: 'Harper' }, hooks());
    await flush();
    expect(said.map(u => [u.voice.name, u.lang])).toEqual([['V-fr-FR', 'fr-FR']]);
    expect(tts.calls).toEqual([]);
    vi.stubGlobal('navigator', { languages: ['en-US', 'fr-CA'] });
    expect(LocalVoice.tongue(texts[0][0])).toBe('fr-CA');
  });

  it('is said by the device\'s own voice for the language, with nothing made or fetched', async () => {
    const h = hooks();
    LocalVoice.speak('こんにちは。明日の天気は晴れです。', { voice: 'Harper', speed: 1.1 }, h);
    await flush();
    expect(said.map(u => [u.text, u.voice.name, u.lang])).toEqual([['こんにちは。明日の天気は晴れです。', 'Kyoko', 'ja-JP']]);
    expect([loads, tts.calls.length]).toEqual([0, 0]);
    expect(LocalVoice.byDevice()).toBe(true);
    said[0].onstart();
    expect(LocalVoice.isSpeaking()).toBe(true);
    said[0].onend();
    expect(h.told).toEqual(['start', 'end']);
    expect([LocalVoice.isSpeaking(), LocalVoice.byDevice()]).toEqual([false, false]);

    // An Android phone writes a language its own way.
    vi.stubGlobal('navigator', { languages: ['uk-UA'] });
    LocalVoice.speak('Сьогодні гарна погода.', {}, hooks());
    await flush();
    expect(said.at(-1).voice.name).toBe('Lesya');

    // English with a word of it is the model's still.
    LocalVoice.speak('Good afternoon. 你好 means hello.', { voice: 'Harper' }, hooks());
    await flush();
    expect(tts.calls.map(c => c.voice)).toEqual(['Harper']);
    expect(said).toHaveLength(2);
  });

  it('stops at once, and waits for the list of voices where it comes late', async () => {
    voices = [];
    const h = hooks();
    LocalVoice.speak('Привет.', {}, h);
    await flush();
    expect(said).toEqual([]);
    voices = mac;
    synth.dispatchEvent(new Event('voiceschanged'));
    await flush();
    expect(said.map(u => u.voice.name)).toEqual(['Milena']);
    said[0].onstart();
    synth.cancel.mockClear();
    LocalVoice.stop();
    expect(synth.cancel).toHaveBeenCalledTimes(1);
    said[0].onerror({ error: 'canceled' });
    expect(h.told).toEqual(['start', 'end']);
  });

  it('says so where the device has no voice for it, or its voice never starts', async () => {
    voices = mac.filter(v => !/^ja/.test(v.lang) || !v.localService);
    const none = hooks();
    LocalVoice.speak('こんにちは。', {}, none);
    await flush();
    expect(none.told).toEqual(['language', 'end']);
    expect([said.length, loads]).toEqual([0, 0]);

    vi.useFakeTimers();
    voices = mac;
    const never = hooks();
    LocalVoice.speak('こんにちは。', {}, never);
    await flush();
    expect(said).toHaveLength(1);
    vi.advanceTimersByTime(6000);
    expect(never.told).toEqual(['language', 'end']);

    delete window.speechSynthesis;
    const nothing = hooks();
    LocalVoice.speak('こんにちは。', {}, nothing);
    await flush();
    expect(nothing.told).toEqual(['language', 'end']);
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
    });
    return made;
  };
  afterEach(() => { ['createGain', 'createDelay', 'createBiquadFilter', 'createOscillator'].forEach(k => { delete window.AudioContext.prototype[k]; }); });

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

  it('plays it plain where the effect cannot be built, or is not one it knows', async () => {
    LocalVoice.speak('Hello.', { fx: 'synthetic' }, {});
    await flush();
    expect(ctx.sources[0].to).toBe(ctx.meter);
    withEffects();
    LocalVoice.speak('Hello.', { fx: 'underwater' }, {});
    await flush();
    expect(ctx.sources.at(-1).to).toBe(ctx.meter);
  });

  it('gives Delamain a voice made on the device and shaped, and every provider\'s voice a free stand-in', () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../nice.js'), 'utf8');
    const entry = src.slice(src.indexOf("id:'cyberpunk'"), src.indexOf("id:'rx-78-2'"));
    const voice = entry.slice(entry.lastIndexOf('voice:{'));
    expect(voice).toContain("provider:'phonon'");
    expect(voice).toContain("fx:'synthetic'");
    expect(voice).toMatch(/pitch:0\.\d+/);
    expect(voice).not.toContain('elevenlabs');
    const provided = src.match(/voice:\{ provider:'elevenlabs'[^\n]*/g);
    expect(provided).toHaveLength(9);
    provided.slice(1).forEach(line => expect(line).toMatch(/spare:'[A-Z][a-z]+'/));
    expect(src.slice(src.indexOf("id:'hal-9000'"), src.indexOf("id:'grid'"))).toMatch(/spare:'[A-Z][a-z]+'/);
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

describe('CoreVoice, once credit for a provider\'s voice has run out', () => {
  const realTheme = globalThis.Theme, realFetch = globalThis.fetch, realSB = globalThis.SB;
  const hal = (voice) => { globalThis.Theme = { ...realTheme, current: () => 'hal-9000', getTheme: () => ({ id: 'hal-9000', voice }) }; };
  beforeEach(() => {
    globalThis.SB = { _key: 'k', client: { supabaseUrl: 'https://x.test', auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) } } };
    mocks.Notify.send.mockClear();
  });
  afterEach(() => { globalThis.Theme = realTheme; globalThis.fetch = realFetch; globalThis.SB = realSB; });
  const settle = async () => { for (let i = 0; i < 4; i++) await new Promise(r => setTimeout(r, 0)); };

  it('asks for the voice again once there is more credit, and not before', async () => {
    hal({ provider: 'elevenlabs', voice: 'hal', spare: 'Harper' });
    CoreVoice._reset();
    const credit = (dollars) => State.set('token_balance', { balance_micros: dollars * 1e6 });
    onTestFinished(() => { State.set('token_balance', null); CoreVoice._reset(); });
    credit(1);
    globalThis.fetch = vi.fn(async () => ({ status: 402, ok: false }));
    const say = async () => { CoreVoice.speak('Good evening, Dave.', {}); await settle(); CoreVoice.stop(); };
    await say();
    credit(0.5); // spent on a chat since
    await say();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    credit(50);
    await say();
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });

  // One page load: the refusal is remembered until the next, so the steps run in order.
  it('speaks that reply and the next in the theme\'s free stand-in, and says so once', async () => {
    hal({ provider: 'elevenlabs', voice: 'hal', model: 'eleven_flash_v2_5', spare: 'Harper' });
    globalThis.fetch = vi.fn(async () => ({ status: 402, ok: false }));
    const onStart = vi.fn(), onEnd = vi.fn(), onError = vi.fn();
    CoreVoice.speak('Good evening, Dave.', { onStart, onEnd, onError });
    await settle();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(tts.calls).toEqual([{ text: 'Good evening, Dave.', voice: 'Harper', speed: 1 }]);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(mocks.Notify.send).toHaveBeenCalledTimes(1);
    expect(mocks.Notify.send.mock.calls[0][0].message).toMatch(/free voice/);
    expect(CoreVoice.isSpeaking()).toBe(true);
    expect(CoreVoice.canSpeak()).toBe(true);
    CoreVoice.stop();
    expect(onEnd).toHaveBeenCalledTimes(1);

    // The next reply asks the provider nothing.
    CoreVoice.speak('I am sorry, Dave.', { onEnd });
    await settle();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(tts.calls.at(-1)).toEqual({ text: 'I am sorry, Dave.', voice: 'Harper', speed: 1 });
    expect(mocks.Notify.send).toHaveBeenCalledTimes(1);
    CoreVoice.stop();

    // No stand-in named: the model's own first voice speaks.
    hal({ provider: 'elevenlabs', voice: 'hal' });
    CoreVoice.speak('Still here.', {});
    await settle();
    expect(tts.calls.at(-1)).toEqual({ text: 'Still here.', voice: undefined, speed: 1 });
    CoreVoice.stop();

    // Where no voice can be made on the device, the reply stays unspoken and the caller hears why.
    delete window.AudioContext;
    const quiet = { onEnd: vi.fn(), onError: vi.fn() };
    CoreVoice.speak('Anyone?', quiet);
    await settle();
    expect(quiet.onError).toHaveBeenCalledWith('credit');
    expect(quiet.onEnd).toHaveBeenCalledTimes(1);
    expect(CoreVoice.canSpeak()).toBe(false);
  });
});
