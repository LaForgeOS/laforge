/**
 * VoiceView (#/voice) and the choice of NICE's voice. Pinned here:
 *   - the choice is kept per account, and stands in for the theme's voice
 *     only where the voice is made on the device,
 *   - the screen offers the choice only there, once the model is in,
 *   - the list groups the model's voices, marks the one in use, and a click
 *     keeps it and plays a line in it,
 *   - the microphone is off while the list is open, and back as it was after,
 *   - picking the theme's own voice keeps nothing, so it follows the theme,
 *   - a character's voice (fixed) is not the user's to choose.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const mocks = installViewMocks();
loadModule('lib/chat-store.js');
loadModule('lib/conductor.js');
loadModule('lib/core-voice.js');
loadModule('views/voice.js');

const VOICES = [
  { name: 'Delia', gender: 'female', locale: 'en-us', description: 'Low, grounded and quick to the point.' },
  { name: 'Harper', gender: 'female', locale: 'en-us', description: 'Modern, confident <b>and</b> friendly.' },
  { name: 'Miles', gender: 'male', locale: 'en-us', description: 'Warm and steady.' },
  { name: 'Hugh', gender: 'male', locale: 'en-gb', description: 'Dry and precise.' },
  { name: 'Old Mortlake', gender: 'male', locale: 'characters', description: 'A creaking storyteller.' },
];
const realTheme = globalThis.Theme;
let el, engine, themeVoice;

function theme(voice) {
  themeVoice = voice;
  globalThis.Theme = { ...realTheme, current: () => 'nice', getTheme: () => ({ id: 'nice', persona: { name: 'NICE' }, reactor: false, voice: themeVoice }) };
}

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

  it('stands in for the theme\'s voice where it is made on the device, and nowhere else', () => {
    expect(CoreVoice.getConfig()).toEqual({ provider: 'phonon', voice: 'Delia', speed: 1 });
    Conductor.setVoice('Harper');
    expect(CoreVoice.getConfig()).toEqual({ provider: 'phonon', voice: 'Harper', speed: 1 });
    theme({ provider: 'elevenlabs', voice: 'hal', model: 'eleven_turbo_v2_5' });
    expect(CoreVoice.getConfig()).toEqual({ provider: 'elevenlabs', voice: 'hal', model: 'eleven_turbo_v2_5' });
  });

  it('does not replace a character\'s voice, though it is made on the device too', () => {
    expect(CoreVoice.canChoose()).toBe(true);
    Conductor.setVoice('Harper');
    const own = { provider: 'phonon', voice: 'Hugh', speed: 0.95, pitch: 0.96, fx: 'synthetic', fixed: true };
    theme(own);
    expect(CoreVoice.getConfig()).toEqual(own);
    expect(CoreVoice.isLocal()).toBe(true);
    expect(CoreVoice.canChoose()).toBe(false);
    theme({ provider: 'elevenlabs', voice: 'hal' });
    expect(CoreVoice.canChoose()).toBe(false);
  });
});

describe('VoiceView, choosing the voice', () => {
  it('shows the voice in use, and only where it is made on the device', async () => {
    await open();
    const b = el.querySelector('#voice-pick');
    expect(b.hidden).toBe(false);
    expect(b.textContent).toBe('Delia');
    expect(b.getAttribute('aria-label')).toBe('Voice: Delia. Choose another');
    VoiceView.destroy();
    theme({ provider: 'elevenlabs', voice: 'hal' });
    await open();
    expect(el.querySelector('#voice-pick').hidden).toBe(true);
    // A character's own voice is not offered either.
    VoiceView.destroy();
    theme({ provider: 'phonon', voice: 'Hugh', fixed: true });
    await open();
    expect(el.querySelector('#voice-pick').hidden).toBe(true);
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
