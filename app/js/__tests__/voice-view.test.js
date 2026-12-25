/**
 * VoiceView (#/voice) and the choice of the conductor's voice. Pinned here:
 *   - the choice is kept per account and per theme (the two looks of a
 *     theme share one), and a choice from before that is NICE's,
 *   - in any theme it stands in for the theme's own voice, with none of a
 *     character's settings carried over,
 *   - the screen offers the choice in every theme that speaks, and fetches
 *     the model when the list first needs it,
 *   - the list groups the model's voices, marks the one in use, and a click
 *     keeps it and plays a line in it,
 *   - a character's own voice heads its theme's list; one from a provider
 *     is kept without being played, since it costs credit, and its price
 *     is on it: picked there, nothing is asked,
 *   - else the price is asked about before the conversation starts; closed
 *     with no answer, the screen waits for Start,
 *   - the microphone is off while the list is open, and back as it was after,
 *   - picking the theme's own voice keeps nothing, so it follows the theme,
 *   - the centerpiece is put back over the stage when the menu opens or
 *     closes, since on a phone that slides the page without resizing it,
 *   - the tap that opens the screen, and any tap on it, takes the browser's
 *     leave to play sound; a tap elsewhere does not,
 *   - a microphone that is blocked or cannot be used is said in words that
 *     fit where the app runs, and stays said once the conversation ended,
 *   - Start shows only while no conversation runs, and a screen left during
 *     the first download and come back to starts one conversation, not two.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const mocks = installViewMocks();
loadModule('lib/chat-store.js');
loadModule('lib/conductor.js');
loadModule('lib/core-voice.js');
loadModule('views/voice.js');
// jsdom plays no sound: the taps in these tests are counted, not played.
CoreVoice.prime = vi.fn();

const VOICES = [
  { name: 'Delia', gender: 'female', locale: 'en-us', description: 'Low, grounded and quick to the point.' },
  { name: 'Harper', gender: 'female', locale: 'en-us', description: 'Modern, confident <b>and</b> friendly.' },
  { name: 'Miles', gender: 'male', locale: 'en-us', description: 'Warm and steady.' },
  { name: 'Hugh', gender: 'male', locale: 'en-gb', description: 'Dry and precise.' },
  { name: 'Old Mortlake', gender: 'male', locale: 'characters', description: 'A creaking storyteller.' },
];
const realTheme = globalThis.Theme;
let el, engine, themeVoice, themeId;
const PAIRS = { 'nice-dark': 'nice', 'office-dark': 'office' };
const PERSONA = { nice: 'NICE', 'nice-dark': 'NICE', 'hal-9000': 'HAL', cyberpunk: 'Delamain', office: 'Dwight', 'office-dark': 'Dwight' };

function theme(voice, id = 'nice') {
  themeVoice = voice; themeId = id;
  globalThis.Theme = { ...realTheme, current: () => themeId, pairOf: (i) => (PAIRS[i] ? { light: PAIRS[i], dark: i } : Object.values(PAIRS).includes(i) ? { light: i, dark: i + '-dark' } : null),
    getTheme: () => ({ id: themeId, persona: { name: PERSONA[themeId] || 'NICE' }, reactor: false, voice: themeVoice }) };
}
const HAL = { provider: 'elevenlabs', voice: 'hal', model: 'eleven_flash_v2_5', label: 'HAL 9000', spare: 'Miles', settings: { stability: 0.9 } };
const DELAMAIN = { provider: 'phonon', voice: 'Hugh', speed: 1.03, pitch: 0.96, fx: 'synthetic', label: 'Delamain' };

beforeEach(() => {
  localStorage.clear();
  State.set('user', { id: 'u1', email: 'ben@test.com' });
  ChatStore._reset();
  theme({ provider: 'phonon', voice: 'Delia', speed: 1 });
  engine = { muted: false, state: 'listening' };
  globalThis.VoiceEngine = {
    supported: () => true,
    start: vi.fn((opts) => { engine.opts = opts; engine.state = 'listening'; opts.onState('listening'); return true; }),
    stop: vi.fn(), interrupt: vi.fn(),
    setMuted: vi.fn((on) => { engine.muted = !!on; engine.state = on ? 'muted' : 'listening'; }),
    muted: () => engine.muted, state: () => engine.state, speakable: (t) => t,
  };
  globalThis.LocalVoice = { supported: () => true, loaded: () => true, voices: () => VOICES, load: vi.fn(async () => {}), speak: vi.fn(), stop: vi.fn(), isSpeaking: () => false };
  globalThis.NiceChatView = { voiceTurn: vi.fn(), stopVoiceTurn: vi.fn() };
  el = document.createElement('div');
  document.body.appendChild(el);
});
afterEach(() => {
  VoiceView.destroy();
  el.remove();
  globalThis.Theme = realTheme;
  delete globalThis.VoiceEngine; delete globalThis.LocalVoice; delete globalThis.NiceChatView;
});

const open = async () => { VoiceView.render(el); await new Promise(r => setTimeout(r, 0)); };

it('says on the page itself whether it listens, for the theme\'s core, and takes that back when it closes', async () => {
  const on = () => document.documentElement.dataset.voice;
  VoiceView.render(el);
  expect(on()).toBe('off');
  await new Promise(r => setTimeout(r, 0));
  expect(on()).toBe('listening');
  engine.opts.onState('muted');
  expect([on(), el.querySelector('.voice-view').dataset.state]).toEqual(['muted', 'muted']);
  VoiceView.destroy();
  expect(on()).toBeUndefined();
});

describe('the choice of voice', () => {
  it('is kept per account and says so when it changes', () => {
    const seen = vi.fn();
    document.addEventListener(ChatStore.EVENT, seen);
    expect(Conductor.voiceChoice()).toBe('');
    expect(Conductor.setVoice('  Harper ')).toBe('Harper');
    expect(seen.mock.calls.at(-1)[0].detail).toEqual({ type: 'conductor-voice' });
    seen.mockClear();
    Conductor.setVoice('Harper');
    expect(seen).not.toHaveBeenCalled();
    document.removeEventListener(ChatStore.EVENT, seen);
    State.set('user', { id: 'u2' });
    ChatStore._reset();
    expect(Conductor.voiceChoice()).toBe('');
  });

  it('is kept per theme, with the two looks of a theme sharing one', () => {
    Conductor.setVoice('Harper');
    theme(HAL, 'hal-9000');
    expect(Conductor.voiceChoice()).toBe('');
    Conductor.setVoice('Miles');
    theme({ provider: 'elevenlabs', voice: 'dwight' }, 'office-dark');
    Conductor.setVoice('Hugh');
    theme({ provider: 'elevenlabs', voice: 'dwight' }, 'office');
    expect(Conductor.voiceChoice()).toBe('Hugh');
    theme(HAL, 'hal-9000');
    expect(Conductor.voiceChoice()).toBe('Miles');
    theme({ provider: 'phonon', voice: 'Delia', speed: 1 }, 'nice-dark');
    expect(Conductor.voiceChoice()).toBe('Harper');
    // Clearing one theme's choice leaves the others.
    Conductor.setVoice('');
    expect(Conductor.voiceChoice()).toBe('');
    theme(HAL, 'hal-9000');
    expect(Conductor.voiceChoice()).toBe('Miles');
  });

  it('reads a choice made before choices were kept per theme as NICE\'s', () => {
    // The store as an earlier version left it: one choice, in the old field.
    const key = Utils.KEYS.chats('u1');
    Conductor.setVoice('Miles');
    const data = JSON.parse(localStorage.getItem(key));
    delete data.conductor_voices;
    data.conductor_voice = 'Harper';
    localStorage.setItem(key, JSON.stringify(data));
    ChatStore._reset();
    expect(Conductor.voiceChoice()).toBe('Harper');
    theme(HAL, 'hal-9000');
    expect(Conductor.voiceChoice()).toBe('');
    // Changing NICE's choice retires the old field.
    theme({ provider: 'phonon', voice: 'Delia', speed: 1 });
    Conductor.setVoice('');
    expect(Conductor.voiceChoice()).toBe('');
    expect(JSON.parse(localStorage.getItem(key)).conductor_voice).toBeUndefined();
  });

  it('stands in for the theme\'s own voice in any theme, and carries none of a character\'s settings', () => {
    expect(CoreVoice.getConfig()).toEqual({ provider: 'phonon', voice: 'Delia', speed: 1 });
    expect(CoreVoice.ownVoice()).toBeNull();
    Conductor.setVoice('Harper');
    expect(CoreVoice.getConfig()).toEqual({ provider: 'phonon', voice: 'Harper', speed: 1 });

    // A provider's voice: its own until the user picks, then a plain free one.
    theme(HAL, 'hal-9000');
    expect(CoreVoice.getConfig()).toEqual(HAL);
    expect(CoreVoice.isLocal()).toBe(false);
    expect(CoreVoice.ownVoice()).toEqual({ ...HAL, free: false });
    Conductor.setVoice('Miles');
    expect(CoreVoice.getConfig()).toEqual({ provider: 'phonon', voice: 'Miles', speed: 1, label: 'HAL 9000' });
    expect(CoreVoice.isLocal()).toBe(true);
    expect(CoreVoice.themeVoice()).toEqual(HAL);

    // A character shaped on the device: the pick is plain, without his pitch or effect.
    theme(DELAMAIN, 'cyberpunk');
    expect(CoreVoice.getConfig()).toEqual(DELAMAIN);
    expect(CoreVoice.ownVoice()).toEqual({ ...DELAMAIN, free: true });
    Conductor.setVoice('Harper');
    expect(CoreVoice.getConfig()).toEqual({ provider: 'phonon', voice: 'Harper', speed: 1, label: 'Delamain' });
  });

  it('is offered wherever the theme speaks and a voice can be made here', () => {
    expect(CoreVoice.canChoose()).toBe(true);
    theme(HAL, 'hal-9000');
    expect(CoreVoice.canChoose()).toBe(true);
    theme(null, 'my-theme');
    expect(CoreVoice.canChoose()).toBe(false);
    theme(HAL, 'hal-9000');
    LocalVoice.supported = () => false;
    expect(CoreVoice.canChoose()).toBe(false);
    // Without a voice made here, a pick cannot be spoken: the theme's own stands.
    Conductor.setVoice('Miles');
    expect(CoreVoice.getConfig()).toEqual(HAL);
  });
});

describe('VoiceView, choosing the voice', () => {
  it('shows the voice in use in every theme that speaks', async () => {
    await open();
    const b = el.querySelector('#voice-pick');
    expect(b.hidden).toBe(false);
    expect(b.textContent).toBe('Delia');
    expect(b.getAttribute('aria-label')).toBe('Voice: Delia. Choose another');
    // A character's theme names the character's voice until another is picked.
    VoiceView.destroy();
    theme(HAL, 'hal-9000');
    await open();
    expect(el.querySelector('#voice-pick').hidden).toBe(false);
    expect(el.querySelector('#voice-pick').textContent).toBe('HAL 9000');
    Conductor.setVoice('Miles');
    VoiceView.destroy();
    await open();
    expect(el.querySelector('#voice-pick').textContent).toBe('Miles');
    // A theme with no voice has nothing to choose.
    VoiceView.destroy();
    theme(null, 'my-theme');
    await open();
    expect(el.querySelector('#voice-pick').hidden).toBe(true);
  });

  it('stays shut at the second press of a double on Start, which it takes the place of', async () => {
    await open();
    const press = (detail) => el.querySelector('#voice-pick').dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
    press(2);
    expect(el.querySelector('#voice-picker').hidden).toBe(true);
    press(0);
    expect(el.querySelector('#voice-picker').hidden).toBe(false);
  });

  it('heads a character\'s list with its own voice, and keeps a provider\'s without playing it', async () => {
    theme(HAL, 'hal-9000');
    await open();
    el.querySelector('#voice-pick').click();
    const panel = el.querySelector('#voice-picker');
    const options = [...panel.querySelectorAll('.voice-option')];
    expect(options[0].hasAttribute('data-own')).toBe(true);
    expect(options[0].querySelector('strong').textContent).toBe('HAL 9000');
    expect(options[0].querySelector('span').textContent).toBe('From your credit, $0.08 per 1,000 characters.');
    expect(options[0].getAttribute('aria-pressed')).toBe('true');
    expect(panel.querySelector('.voice-picker-note').textContent).toMatch(/free/);
    expect(options.slice(1).map(o => o.dataset.voice)).toEqual(['Delia', 'Harper', 'Miles', 'Hugh', 'Old Mortlake']);

    // A free voice: kept for this theme, played, and named on the button.
    panel.querySelector('[data-voice="Miles"]').click();
    expect(Conductor.voiceChoice()).toBe('Miles');
    expect(LocalVoice.speak).toHaveBeenCalledWith('Hi, I\'m HAL. This is how I sound.', { voice: 'Miles', speed: 1 }, {});
    expect(panel.querySelector('.voice-option[aria-pressed="true"]').dataset.voice).toBe('Miles');
    expect(el.querySelector('#voice-pick').textContent).toBe('Miles');

    // Back to HAL's own: nothing kept, and nothing played, since it costs credit.
    LocalVoice.speak.mockClear();
    options[0].click();
    expect(Conductor.voiceChoice()).toBe('');
    expect(LocalVoice.speak).not.toHaveBeenCalled();
    expect(LocalVoice.stop).toHaveBeenCalled();
    expect(el.querySelector('#voice-status').textContent).toBe('HAL 9000 uses credit, so it is not played here.');
    expect(localStorage.getItem(Utils.KEYS.voicePrice('u1'))).toBe('0.08'); // its price was on the button
    expect(el.querySelector('#voice-pick').textContent).toBe('HAL 9000');
    expect(options[0].getAttribute('aria-pressed')).toBe('true');
  });

  it('plays a character\'s own voice where it is made on the device', async () => {
    theme(DELAMAIN, 'cyberpunk');
    Conductor.setVoice('Harper');
    await open();
    el.querySelector('#voice-pick').click();
    const own = el.querySelector('.voice-option[data-own]');
    expect(own.querySelector('span').textContent).toBe('The voice made for Delamain. Free, made on this device.');
    expect(own.getAttribute('aria-pressed')).toBe('false');
    // Hugh is the catalog voice Delamain is shaped from: picking him plain is a real choice.
    el.querySelector('[data-voice="Hugh"]').click();
    expect(Conductor.voiceChoice()).toBe('Hugh');
    own.click();
    expect(Conductor.voiceChoice()).toBe('');
    expect(LocalVoice.speak).toHaveBeenLastCalledWith('Hi, I\'m Delamain. This is how I sound.', { ...DELAMAIN, free: true }, {});
  });

  it('fetches the model when the list first needs it, and says how far along it is', async () => {
    theme(HAL, 'hal-9000');
    let ready = false, progress, finish;
    LocalVoice.loaded = () => ready;
    LocalVoice.load = vi.fn((onProgress) => { progress = onProgress; return new Promise((res) => { finish = () => { ready = true; res(); }; }); });
    await open();
    expect(LocalVoice.load).not.toHaveBeenCalled(); // HAL's own voice needs no model
    el.querySelector('#voice-pick').click();
    const panel = el.querySelector('#voice-picker');
    expect(panel.hidden).toBe(false);
    expect(panel.querySelector('#voice-picker-wait').textContent).toBe('Getting the free voices ready…');
    expect(panel.querySelector('.voice-option')).toBeNull();
    progress(41.6);
    expect(panel.querySelector('#voice-picker-wait').textContent).toBe('Getting the free voices ready… 42%');
    finish();
    await new Promise(r => setTimeout(r, 0));
    expect(panel.querySelectorAll('.voice-option')).toHaveLength(6);
    expect(engine.muted).toBe(true);
  });

  it('says so when the model will not load', async () => {
    theme(HAL, 'hal-9000');
    LocalVoice.loaded = () => false;
    LocalVoice.load = vi.fn(() => Promise.reject(new Error('offline')));
    await open();
    el.querySelector('#voice-pick').click();
    await new Promise(r => setTimeout(r, 0));
    expect(el.querySelector('#voice-picker-wait').textContent).toMatch(/could not be loaded/);
  });

  it('lists the voices in groups, with the one in use marked, and turns the microphone off meanwhile', async () => {
    await open();
    el.querySelector('#voice-pick').click();
    const panel = el.querySelector('#voice-picker');
    expect(panel.hidden).toBe(false);
    expect(el.querySelector('#voice-pick').getAttribute('aria-expanded')).toBe('true');
    expect([...panel.querySelectorAll('h3')].map(h => h.textContent)).toEqual(['American women', 'American men', 'British men', 'Characters']);
    expect([...panel.querySelectorAll('.voice-option')].map(o => o.dataset.voice)).toEqual(['Delia', 'Harper', 'Miles', 'Hugh', 'Old Mortlake']);
    expect(panel.querySelector('.voice-option[aria-pressed="true"]').dataset.voice).toBe('Delia');
    // What the catalog says about a voice is shown as text, never as markup.
    expect(panel.querySelector('[data-voice="Harper"] span').textContent).toBe('Modern, confident <b>and</b> friendly.');
    expect(panel.querySelector('[data-voice="Harper"] b')).toBeNull();
    expect(VoiceEngine.interrupt).toHaveBeenCalled();
    expect(engine.muted).toBe(true);
    expect(el.querySelector('#voice-status').textContent).toBe('Pick a voice to hear it.');
  });

  it('keeps the voice clicked, plays a line in it, and is used from then on', async () => {
    await open();
    el.querySelector('#voice-pick').click();
    el.querySelector('[data-voice="Hugh"]').click();
    expect(Conductor.voiceChoice()).toBe('Hugh');
    expect(LocalVoice.speak).toHaveBeenCalledWith('Hi, I\'m NICE. This is how I sound.', { voice: 'Hugh', speed: 1 }, {});
    expect(el.querySelector('.voice-option[aria-pressed="true"]').dataset.voice).toBe('Hugh');
    expect(el.querySelector('#voice-pick').textContent).toBe('Hugh');
    expect(CoreVoice.getConfig().voice).toBe('Hugh');
    // Picking the theme's own voice keeps nothing: it follows the theme again.
    el.querySelector('[data-voice="Delia"]').click();
    expect(Conductor.voiceChoice()).toBe('');
    expect(CoreVoice.getConfig().voice).toBe('Delia');
  });

  it('closes on its cross or Escape, stops the sample, and puts the microphone back as it was', async () => {
    await open();
    el.querySelector('#voice-pick').click();
    el.querySelector('#voice-picker [data-act="close"]').click();
    expect(el.querySelector('#voice-picker').hidden).toBe(true);
    expect(LocalVoice.stop).toHaveBeenCalled();
    expect(engine.muted).toBe(false);
    expect(document.activeElement).toBe(el.querySelector('#voice-pick'));

    // Muted before it opened: still muted after.
    engine.muted = true; engine.state = 'muted';
    el.querySelector('#voice-pick').click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(el.querySelector('#voice-picker').hidden).toBe(true);
    expect(engine.muted).toBe(true);
    expect(mocks.Router.navigate).not.toHaveBeenCalledWith('#/nice');
    // With the list closed, Escape leaves.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(mocks.Router.navigate).toHaveBeenCalledWith('#/nice');
  });
});

describe('VoiceView, placing the centerpiece', () => {
  let side, where;
  const xy = () => [document.documentElement.style.getPropertyValue('--reactor-x'), document.documentElement.style.getPropertyValue('--reactor-y')];
  const frames = () => new Promise(r => setTimeout(r, 60));
  beforeEach(() => {
    globalThis.CoreReactor = { paint: vi.fn(), setVisible: vi.fn() };
    globalThis.Theme = { ...globalThis.Theme, getTheme: () => ({ id: 'hal-9000', persona: { name: 'HAL' }, reactor: { html: () => '<div></div>' }, voice: themeVoice }) };
    side = document.createElement('aside'); side.id = 'app-sidebar'; side.className = 'app-sidebar open';
    document.body.appendChild(side);
    // The page as it is with the phone menu open: slid 280px to the right.
    where = { left: 280, top: 100, width: 390, height: 400 };
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () { return this.id === 'voice-stage' ? where : { left: 0, top: 0, width: 0, height: 0 }; });
  });
  afterEach(() => { side.remove(); delete globalThis.CoreReactor; vi.restoreAllMocks(); });

  it('follows the page when the menu closes after the screen opens', async () => {
    await open();
    expect(xy()).toEqual(['475px', '300px']);
    // The menu closes: the page slides back, and the stage with it, at the same size.
    where = { ...where, left: 0 };
    side.classList.remove('open');
    await frames();
    expect(xy()).toEqual(['195px', '300px']);
  });

  it('follows a slide already under way when the screen opens', async () => {
    await open();
    where = { ...where, left: 0 };
    await frames();
    expect(xy()).toEqual(['195px', '300px']);
  });

  it('is placed against the page while the open menu slides the page aside', async () => {
    // The page holds the centerpiece; a transform on it makes it the frame
    // the fixed centerpiece is placed in, so the slide must not count twice.
    const main = document.createElement('main'); main.className = 'app-main';
    main.style.transform = 'translateX(280px)';
    const re = document.createElement('div'); re.id = 'jv-pp-reactor';
    main.appendChild(re); document.body.appendChild(main);
    HTMLElement.prototype.getBoundingClientRect.mockImplementation(function () {
      return this.id === 'voice-stage' ? where : this === main ? { left: 280, top: 0, width: 390, height: 844 } : { left: 0, top: 0, width: 0, height: 0 };
    });
    await open();
    expect(xy()).toEqual(['195px', '300px']);
    main.remove();
  });

  it('follows the page\'s entrance, which may start after the slide is over', async () => {
    side.classList.remove('open');
    where = { ...where, left: 0 };
    await open();
    await new Promise(r => setTimeout(r, 500));
    // The router's rise starts late (as in Safari): the page comes in from
    // a little lower, and settles where it belongs.
    where = { ...where, top: 106 };
    el.dispatchEvent(new Event('animationstart'));
    await frames();
    expect(xy()).toEqual(['195px', '306px']);
    where = { ...where, top: 100 };
    el.dispatchEvent(new Event('animationcancel'));
    expect(xy()).toEqual(['195px', '300px']);
    // An animation inside the page is not the page's entrance.
    where = { ...where, top: 140 };
    const inner = el.querySelector('#voice-stage');
    inner.dispatchEvent(new Event('animationend', { bubbles: true }));
    expect(xy()).toEqual(['195px', '300px']);
  });

  it('settles where the page does when the rise ends with no event (WebKit, a slow machine)', async () => {
    side.classList.remove('open');
    where = { ...where, left: 0 };
    await open();
    await new Promise(r => setTimeout(r, 500));
    // The router puts the rise on: the page starts 6px low.
    where = { ...where, top: 106 };
    el.classList.add('view-enter');
    await frames();
    expect(xy()).toEqual(['195px', '306px']);
    // Its timer takes the class off before the animation ran: no end, no
    // cancel, and the page is back where it belongs.
    await new Promise(r => setTimeout(r, 500));
    where = { ...where, top: 100 };
    el.classList.remove('view-enter');
    await frames();
    expect(xy()).toEqual(['195px', '300px']);
  });

  it('stops following once the screen is left', async () => {
    await open();
    VoiceView.destroy();
    where = { ...where, left: 0 };
    side.classList.remove('open');
    el.classList.add('view-enter');
    await frames();
    expect(xy()).toEqual(['', '']);
  });
});

describe('VoiceView, when a turn goes wrong', () => {
  const status = () => el.querySelector('#voice-status');
  // The engine reports the error, then listens again at once.
  const fail = (code) => { engine.opts.onError(code); engine.opts.onState('listening'); };

  it('keeps the reason on screen while it listens again', async () => {
    await open();
    fail('voice-blocked');
    expect(status().textContent).toMatch(/holding the sound back/);
    expect(status().classList.contains('is-problem')).toBe(true);
    fail('busy');
    expect(status().textContent).toMatch(/already on its way/);
    fail('voice-language');
    expect(status().textContent).toBe('This device has no voice for that language. The reply is on screen.');
  });

  // It asked to hear it again whatever had happened: with no connection, a
  // sign-in that had ended or no free messages left, it failed again.
  it('gives the reason the chat gives', async () => {
    await open();
    engine.opts.onError('no-reply', "GPT-6 Luna and the others tried can't answer right now. Try again in a minute.");
    engine.opts.onState('listening');
    expect(status().textContent).toBe("GPT-6 Luna and the others tried can't answer right now. Try again in a minute.");
    expect(status().classList.contains('is-problem')).toBe(true);
    engine.opts.onError('no-reply', 'TypeError: x is not a function');
    expect(status().textContent).toBe('No reply came back. Say it again.');
  });

  it('counts talking as being there, and a noise with no words as not', async () => {
    vi.stubGlobal('IdleTimeout', { use: vi.fn() });
    onTestFinished(() => vi.unstubAllGlobals());
    await open();
    engine.opts.onHeard('');
    expect(IdleTimeout.use).not.toHaveBeenCalled();
    engine.opts.onHeard('what is next');
    expect(IdleTimeout.use).toHaveBeenCalledTimes(1);
  });

  it('puts listening back once the user speaks again', async () => {
    await open();
    fail('no-reply');
    engine.opts.onHeard('');
    expect(status().textContent).toMatch(/No reply came back/);
    engine.opts.onHeard('try again');
    expect(status().textContent).toBe('Listening…');
    expect(status().classList.contains('is-problem')).toBe(false);
  });

  it('gives way to the next state, and says nothing for a turn the user spoke over', async () => {
    await open();
    fail('voice-credit');
    engine.opts.onState('thinking');
    expect(status().textContent).toBe('Thinking…');
    engine.opts.onState('listening');
    expect(status().textContent).toBe('Listening…');
    engine.opts.onError('stopped');
    engine.opts.onState('listening');
    expect(status().textContent).toBe('Listening…');
  });
});

describe('VoiceView, when the microphone cannot be used', () => {
  const status = () => el.querySelector('#voice-status');
  // The engine reports the error, then ends the conversation.
  const end = (code) => { engine.opts.onError(code); engine.state = 'off'; engine.opts.onState('off'); };
  afterEach(() => { delete window.NiceDesktop; });

  it('says no microphone could be used, and keeps saying it once the conversation has ended', async () => {
    await open();
    end('mic-missing');
    expect(status().textContent).toBe('The microphone could not be used. Check that one is connected and no other app is holding it, then start again.');
    expect(status().classList.contains('is-problem')).toBe(true);
    expect(el.querySelector('#voice-start').hidden).toBe(false);
  });

  it('names the site for a blocked microphone on the web', async () => {
    await open();
    end('mic-blocked');
    expect(status().textContent).toBe('The microphone is blocked. Allow it for this site, then start again.');
  });

  it.each([
    ['darwin', 'The microphone is blocked. Allow La Forge in System Settings, under Privacy & Security, Microphone, then start again.'],
    ['win32', 'The microphone is blocked. Allow La Forge in Settings, under Privacy & security, Microphone, then start again.'],
    ['linux', 'The microphone is blocked. Allow La Forge in your system settings, then start again.'],
  ])('names where to allow it in the desktop app, which has no site (%s)', async (platform, words) => {
    window.NiceDesktop = { isDesktop: true, platform };
    await open();
    end('mic-blocked');
    expect(status().textContent).toBe(words);
    expect(status().classList.contains('is-problem')).toBe(true);
  });
});

describe('VoiceView, its controls', () => {
  it('puts the focus on the stage, so Space interrupts from the start', async () => {
    await open();
    const stage = el.querySelector('#voice-stage');
    expect(document.activeElement).toBe(stage);
    expect(stage.tabIndex).toBe(0);
    stage.click(); // what Space does to a button in focus
    expect(VoiceEngine.interrupt).toHaveBeenCalled();
  });

  it('draws a frame round the stage for a key, not for a click or a tap', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    const asked = () => focus.mock.calls[focus.mock.contexts.findLastIndex(c => c.id === 'voice-stage')][0];
    try {
      document.dispatchEvent(new Event('pointerdown'));
      await open();
      expect(asked()).toEqual({ preventScroll: true, focusVisible: false });
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await open();
      expect(asked()).toEqual({ preventScroll: true, focusVisible: true });
    } finally { focus.mockRestore(); }
  });

  it('leaves the keyboard with the question about a theme that is hard to read', async () => {
    const ask = document.body.appendChild(document.createElement('div'));
    ask.className = 'theme-keep';
    ask.innerHTML = '<button>Go back</button>';
    ask.firstChild.focus();
    try {
      await open();
      expect(document.activeElement).toBe(ask.firstChild);
    } finally { ask.remove(); }
  });

  it('leaves the focus alone in a page just opened by its address', async () => {
    Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { hasBeenActive: false } });
    try {
      await open();
      expect(document.activeElement).toBe(document.body);
    } finally { delete navigator.userActivation; }
  });

  it('says where the whole reply is, and when the voice broke off', async () => {
    VoiceEngine.speakable = vi.fn((t) => t);
    await open();
    engine.opts.onSaid('A reply.');
    expect(VoiceEngine.speakable).toHaveBeenCalledWith('A reply.', undefined, 'in the chat');
    engine.opts.onError('voice-cut');
    expect(el.querySelector('#voice-status').textContent).toBe('The voice stopped early. The reply is in the chat.');
  });

  it('shows no name in its header, and gives it to a screen reader', async () => {
    await open();
    const head = el.querySelector('.voice-head');
    expect(head.querySelector('h1').className).toBe('sr-only');
    expect(head.querySelector('h1').textContent).not.toBe('');
    expect(head.querySelector('use[href="#icon-sparkle"]')).toBeNull();
  });

  it('follow the conversation: Start when it is off, the microphone button while it runs', async () => {
    await open();
    const start = el.querySelector('#voice-start'), mute = el.querySelector('#voice-mute');
    expect(start.hidden).toBe(true);
    expect(mute.hidden).toBe(false);
    engine.state = 'off';
    engine.opts.onState('off');
    expect(start.hidden).toBe(false);
    expect(mute.hidden).toBe(true);
    // It runs again without Start having been clicked (a start that replaced another).
    engine.state = 'listening';
    engine.opts.onState('listening');
    expect(start.hidden).toBe(true);
    expect(mute.hidden).toBe(false);
  });
});

describe('the price of a voice from credit', () => {
  const tick = () => new Promise(r => setTimeout(r, 0));
  let answer;
  beforeEach(() => {
    theme(HAL, 'hal-9000');
    CoreVoice._reset();
    globalThis.Confirm = { ask: vi.fn(() => new Promise(r => { answer = r; })) };
  });
  afterEach(() => { delete globalThis.Confirm; });

  it('is asked about before the conversation starts, which goes on in the voice picked', async () => {
    await open();
    expect(Confirm.ask).toHaveBeenCalledWith(expect.objectContaining({ title: 'Use the HAL 9000 voice?' }));
    expect(VoiceEngine.start).not.toHaveBeenCalled();
    answer(false); await tick();
    expect(VoiceEngine.start).toHaveBeenCalledTimes(1);
    expect(el.querySelector('#voice-pick').textContent).toBe('Miles');
  });

  it('left unanswered, waits for Start and is asked about again', async () => {
    await open();
    const start = el.querySelector('#voice-start');
    answer(null); await tick();
    expect(VoiceEngine.start).not.toHaveBeenCalled();
    expect(start.hidden).toBe(false);
    start.click();
    expect(Confirm.ask).toHaveBeenCalledTimes(2);
    answer(true); await tick();
    expect(VoiceEngine.start).toHaveBeenCalledTimes(1);
    // Taken: the next time it starts at once.
    await open(); await tick();
    expect(Confirm.ask).toHaveBeenCalledTimes(2);
    expect(VoiceEngine.start).toHaveBeenCalledTimes(2);
  });

  it('starts nothing on a screen that was left meanwhile', async () => {
    await open();
    VoiceView.destroy();
    answer(true); await tick();
    expect(VoiceEngine.start).not.toHaveBeenCalled();
  });
});

describe('leave to play sound', () => {
  const prime = CoreVoice.prime;
  beforeEach(() => { prime.mockClear(); });
  const tap = (html, sel) => {
    const box = document.createElement('div');
    box.innerHTML = html;
    document.body.appendChild(box);
    box.querySelector(sel).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    box.remove();
  };

  it('is taken by the tap on the talk button', () => {
    tap('<a class="side-voice"><svg><use></use></svg></a>', 'svg');
    expect(prime).toHaveBeenCalledTimes(1);
  });

  it('is taken by a tap anywhere on the voice screen', () => {
    tap('<div class="voice-view"><button class="x">Mute</button></div>', '.x');
    expect(prime).toHaveBeenCalledTimes(1);
  });

  it('is not taken by a tap elsewhere in the app', () => {
    tap('<a class="side-link">Chats</a>', '.side-link');
    expect(prime).not.toHaveBeenCalled();
  });
});

describe('VoiceView in the desktop app, where the words are made on the device', () => {
  const status = () => el.querySelector('#voice-status').textContent;
  let load;
  beforeEach(() => {
    VoiceEngine.hearsLocally = () => true;
    load = null;
    globalThis.LocalHearing = {
      loaded: vi.fn(() => false),
      load: vi.fn((onProgress) => new Promise((res, rej) => { load = { onProgress, res, rej }; })),
    };
  });
  afterEach(() => { delete globalThis.LocalHearing; });

  it('fetches the model that hears first, says how far along it is, then starts', async () => {
    await open();
    expect(VoiceEngine.start).not.toHaveBeenCalled();
    expect(status()).toBe('Getting ready to hear you…');
    load.onProgress(37.6);
    expect(status()).toBe('Getting ready to hear you… 38%');
    load.res();
    await new Promise(r => setTimeout(r, 0));
    expect(VoiceEngine.start).toHaveBeenCalledTimes(1);
  });

  it('says so when the model will not download, and offers to start again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await open();
    load.rej(new Error('offline'));
    await new Promise(r => setTimeout(r, 0));
    expect(VoiceEngine.start).not.toHaveBeenCalled();
    expect(status()).toMatch(/speech model could not be downloaded/);
    const start = el.querySelector('#voice-start');
    expect(start.hidden).toBe(false);
    start.click();
    expect(status()).toBe('Getting ready to hear you…');
    load.res();
    await new Promise(r => setTimeout(r, 0));
    expect(VoiceEngine.start).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('starts at once when the model is already here', async () => {
    LocalHearing.loaded = () => true;
    await open();
    expect(LocalHearing.load).not.toHaveBeenCalled();
    expect(VoiceEngine.start).toHaveBeenCalledTimes(1);
  });

  /* Leaving during the download and coming back: the router hands every
     view the same container, so the first visit's wait must not start a
     conversation of its own when the download ends. */
  describe('left during the download, and come back to', () => {
    let loads;
    const tick = () => new Promise(r => setTimeout(r, 0));
    beforeEach(() => {
      loads = [];
      LocalHearing.load = vi.fn(() => new Promise((res) => loads.push(res)));
      // As the real engine does: a second start ends the first conversation.
      VoiceEngine.start = vi.fn((opts) => {
        if (engine.opts) engine.opts.onState('off');
        engine.opts = opts; engine.state = 'listening'; opts.onState('listening');
        return true;
      });
    });

    it('starts one conversation, with the microphone button and no Start', async () => {
      await open();
      VoiceView.destroy();
      await open();
      expect(loads).toHaveLength(2);
      loads.forEach(res => res());
      await tick();
      expect(VoiceEngine.start).toHaveBeenCalledTimes(1);
      expect(el.querySelector('#voice-start').hidden).toBe(true);
      expect(el.querySelector('#voice-mute').hidden).toBe(false);
    });

    it('starts none when the screen was left and not come back to', async () => {
      await open();
      VoiceView.destroy();
      loads.forEach(res => res());
      await tick();
      expect(VoiceEngine.start).not.toHaveBeenCalled();
    });

    it('starts one when Start was clicked before leaving', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      LocalHearing.load = vi.fn(() => Promise.reject(new Error('offline')));
      await open();
      await tick();
      LocalHearing.load = vi.fn(() => new Promise((res) => loads.push(res)));
      el.querySelector('#voice-start').click();
      VoiceView.destroy();
      await open();
      expect(loads).toHaveLength(2);
      loads.forEach(res => res());
      await tick();
      expect(VoiceEngine.start).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });
  });
});

// The harness's router has no hashQuery: read the address as the real one does.
const readAddress = () => { Router.hashQuery = () => Object.fromEntries(new URLSearchParams(window.location.hash.split('?')[1] || '')); };
const forgetAddress = () => { delete Router.hashQuery; window.location.hash = ''; };

describe('opened by its address, before the account is known', () => {
  const status = () => el.querySelector('#voice-status').textContent;
  const start = () => el.querySelector('#voice-start');
  beforeEach(() => { readAddress(); State.set('user', undefined); vi.spyOn(Utils, 'hasAuthSession').mockReturnValue(true); });
  afterEach(() => { forgetAddress(); vi.restoreAllMocks(); });

  it('waits for the account, then for Start, in place of asking someone signed in to sign in', async () => {
    await open();
    expect([status(), start().hidden]).toEqual(['Loading…', true]);
    State.set('user', { id: 'u1', email: 'ben@test.com' });
    expect([status(), start().hidden, el.querySelector('.voice-view').dataset.state]).toEqual(['', false, 'ready']);
    // Nobody pressed anything yet: the microphone is off.
    expect(VoiceEngine.start).not.toHaveBeenCalled();
    start().click();
    await new Promise(r => setTimeout(r, 0));
    expect([VoiceEngine.start.mock.calls.length, status()]).toEqual([1, 'Listening…']);
    // The account read again changes nothing for the conversation.
    State.set('user', { id: 'u1', email: 'ben@test.com', is_admin: true });
    expect([status(), start().hidden]).toEqual(['Listening…', true]);
  });

  it('asks for a sign-in once the kept session turns out to be over', async () => {
    await open();
    State.set('user', null);
    expect([status(), start().hidden]).toEqual(['Sign in to talk.', false]);
  });

  it('takes those words back when the account stays in after all, as it does offline', async () => {
    await open();
    State.set('user', null);
    State.set('user', { id: 'u1', email: 'ben@test.com' });
    expect([status(), start().hidden, el.querySelector('.voice-view').dataset.state]).toEqual(['', false, 'ready']);
    expect(VoiceEngine.start).not.toHaveBeenCalled();
  });

  it('waits for Start when the page is drawn again too, as when the system turns dark', async () => {
    await open();
    State.set('user', { id: 'u1', email: 'ben@test.com' });
    await open();
    expect([VoiceEngine.start.mock.calls.length, start().hidden]).toEqual([0, false]);
  });

  it('leaves the page alone once it was left', async () => {
    await open();
    VoiceView.destroy();
    el.innerHTML = '<p>Another page</p>';
    State.set('user', { id: 'u1' });
    expect(el.innerHTML).toBe('<p>Another page</p>');
  });
});

describe('opened by picking a theme', () => {
  beforeEach(readAddress);
  afterEach(forgetAddress);

  it('runs the core and leaves the microphone off until Start', async () => {
    window.location.hash = '#/voice?start=tap';
    await open();
    expect(VoiceEngine.start).not.toHaveBeenCalled();
    // Not "off", which dims the core and holds it still.
    expect(el.querySelector('.voice-view').dataset.state).toBe('ready');
    expect(el.querySelector('#voice-start').hidden).toBe(false);
    el.querySelector('#voice-start').click();
    await new Promise(r => setTimeout(r, 0));
    expect(VoiceEngine.start).toHaveBeenCalledTimes(1);
    // Asked for now: a redraw goes on listening.
    expect(window.location.hash).toBe('#/voice');
  });
});
