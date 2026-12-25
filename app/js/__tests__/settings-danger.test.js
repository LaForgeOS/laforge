/**
 * Settings → Danger Zone: Reset and Clear.
 *
 * Clear removed the saved theme and font and left the page as it was, so
 * the app kept the old look until the next start while Themes already
 * named the default. Reset said every setting on the page went back, and
 * put back only the notification ones.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

installViewMocks();
loadModule('views/settings.js');

const USER = { id: 'u1', email: 'founder@nicespaceship.com' };
const root = document.documentElement;
const click = async (id) => {
  document.getElementById(id).click();
  await new Promise((r) => setTimeout(r)); // flush the async handler
};

// Theme and Font as nice.js has them, as far as a start goes: each applies
// what is saved, or its default.
function applySaved() {
  vi.stubGlobal('Theme', {
    current: () => localStorage.getItem(Utils.KEYS.theme) || 'nice',
    init: vi.fn(() => {
      const t = localStorage.getItem(Utils.KEYS.theme) || 'nice';
      root.setAttribute('data-theme', t);
      localStorage.setItem(Utils.KEYS.theme, t);
    }),
  });
  vi.stubGlobal('Font', {
    current: () => localStorage.getItem(Utils.KEYS.font) || 'auto',
    name: (f) => f,
    init: vi.fn(() => {
      const f = localStorage.getItem(Utils.KEYS.font) || 'auto';
      if (f === 'auto') root.removeAttribute('data-font'); else root.setAttribute('data-font', f);
      localStorage.setItem(Utils.KEYS.font, f);
    }),
  });
  Theme.init(); Font.init();
  Theme.init.mockClear(); Font.init.mockClear();
}

beforeEach(() => {
  vi.stubGlobal('Confirm', { ask: vi.fn(async () => true) });
  vi.stubGlobal('Notification', { permission: 'granted' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  ['data-theme', 'data-font', 'data-contrast'].forEach(a => root.removeAttribute(a));
});

describe('SettingsView: Clear', () => {
  beforeEach(() => {
    localStorage.setItem(Utils.KEYS.theme, 'matrix');
    localStorage.setItem(Utils.KEYS.font, 'pixel');
    localStorage.setItem(Utils.KEYS.guiSettings, JSON.stringify({ theme: 'matrix', '--accent': '#ff00aa' }));
    localStorage.setItem(Utils.KEYS.highContrast, '1');
    localStorage.setItem(Utils.KEYS.settings, JSON.stringify({ sound: true }));
    localStorage.setItem(Utils.KEYS.chats('u1'), '[{"id":"c1"}]');
    root.setAttribute('data-contrast', 'high');
    applySaved();
  });

  it('changes the look now, not at the next start', async () => {
    await mountView(SettingsView, { state: { user: USER } });
    expect(root.getAttribute('data-theme')).toBe('matrix');
    await click('btn-clear-cache');
    expect(Theme.current()).toBe('nice');
    expect(root.getAttribute('data-theme')).toBe('nice');
    expect(root.hasAttribute('data-font')).toBe(false);
    expect(root.hasAttribute('data-contrast')).toBe(false);
  });

  it('stops following the system, so the look is the one a new device has', async () => {
    localStorage.setItem('ns-theme-auto', '1');
    await mountView(SettingsView, { state: { user: USER } });
    await click('btn-clear-cache');
    expect(localStorage.getItem('ns-theme-auto')).toBeNull();
    expect(Utils.KEYS.themeAuto).toBe('ns-theme-auto');
  });

  it('removes the look and High Contrast with the rest, and keeps the chats and the themes made here', async () => {
    localStorage.setItem(Utils.KEYS.myThemes, '[{"id":"my-harbor"}]');
    await mountView(SettingsView, { state: { user: USER } });
    await click('btn-clear-cache');
    for (const k of ['settings', 'guiSettings', 'highContrast']) expect(localStorage.getItem(Utils.KEYS[k])).toBeNull();
    // Theme and Font write their defaults back as they apply them.
    expect(localStorage.getItem(Utils.KEYS.theme)).toBe('nice');
    expect(localStorage.getItem(Utils.KEYS.font)).toBe('auto');
    expect(localStorage.getItem(Utils.KEYS.chats('u1'))).toBe('[{"id":"c1"}]');
    expect(localStorage.getItem(Utils.KEYS.myThemes)).toBe('[{"id":"my-harbor"}]');
    expect(document.getElementById('set-high-contrast').checked).toBe(false);
    // The page is drawn again, and the keyboard is still on the button.
    expect(document.activeElement).toBe(document.getElementById('btn-clear-cache'));
  });

  it('says what it resets before doing it, and does nothing on Cancel', async () => {
    Confirm.ask.mockResolvedValue(false);
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    await click('btn-clear-cache');
    const asked = Confirm.ask.mock.calls[0][0];
    expect(asked.title + ' ' + asked.message).toMatch(/theme/i);
    expect(asked.title + ' ' + asked.message).not.toMatch(/cache/i);
    expect(el.querySelector('#btn-clear-cache').closest('.settings-row').textContent).not.toMatch(/cache/i);
    expect(localStorage.getItem(Utils.KEYS.theme)).toBe('matrix');
    expect(Theme.init).not.toHaveBeenCalled();
  });
});

describe('SettingsView: Reset', () => {
  it('puts back what it says it puts back', async () => {
    localStorage.setItem(Utils.KEYS.settings, JSON.stringify({ notifications: false, toastDuration: 10 }));
    localStorage.setItem(Utils.KEYS.highContrast, '1');
    localStorage.setItem(Utils.KEYS.theme, 'matrix');
    root.setAttribute('data-contrast', 'high');
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    expect(document.getElementById('set-high-contrast').checked).toBe(true);
    expect(document.getElementById('set-notif').checked).toBe(false);
    await click('btn-reset-settings');
    expect(document.getElementById('set-notif').checked).toBe(true);
    expect(document.getElementById('set-toast-duration').value).toBe('5');
    expect(document.getElementById('set-high-contrast').checked).toBe(false);
    expect(root.hasAttribute('data-contrast')).toBe(false);
    expect(localStorage.getItem(Utils.KEYS.highContrast)).toBeNull();
    // The theme is not a setting on this page.
    expect(localStorage.getItem(Utils.KEYS.theme)).toBe('matrix');
    // It no longer promises every setting on the page.
    const asked = Confirm.ask.mock.calls[0][0];
    expect(asked.title + ' ' + asked.message).not.toMatch(/every setting|all settings/i);
    expect(el.querySelector('#btn-reset-settings').closest('.settings-row').textContent).not.toMatch(/all settings/i);
    expect(document.activeElement).toBe(document.getElementById('btn-reset-settings'));
  });
});
