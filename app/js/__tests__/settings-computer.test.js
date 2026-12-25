/**
 * Settings → Code → "Let Code use your computer" (desktop app, Mac only).
 * Off by default; turning it on goes through the desktop app, which asks
 * again and then macOS asks for its two permissions.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

installViewMocks();
loadModule('views/settings.js');

const USER = { id: 'u1', email: 'u@example.com' };
const tick = () => new Promise((r) => setTimeout(r));
const section = () => document.getElementById('settings-computer');

function computer(st) {
  let state = { supported: true, enabled: false, accessibility: false, screen: 'not-determined', hotkey: '⌘⇧Esc', ...st };
  return {
    status: vi.fn(async () => state),
    setEnabled: vi.fn(async (on) => (state = { ...state, enabled: on })),
    openPrivacy: vi.fn(async () => true),
  };
}

afterEach(() => { delete window.NiceDesktop; });

describe('SettingsView — computer control', () => {
  it('is not there on the web or on Linux', async () => {
    await mountView(SettingsView, { state: { user: USER } });
    expect(section()).toBeNull();
    window.NiceDesktop = { platform: 'linux', computer: computer() };
    await mountView(SettingsView, { state: { user: USER } });
    expect(section()).toBeNull();
  });

  it('starts off, turns on through the desktop app and then shows what macOS still needs', async () => {
    const api = computer();
    window.NiceDesktop = { platform: 'darwin', computer: api };
    await mountView(SettingsView, { state: { user: USER } });
    await tick();
    const box = section();
    expect(box.hidden).toBe(false);
    const sw = box.querySelector('#set-computer');
    expect(sw.checked).toBe(false);
    expect(box.textContent).toContain('⌘⇧Esc');
    expect(box.querySelector('[data-computer-privacy]')).toBeNull();
    sw.checked = true;
    sw.dispatchEvent(new Event('change', { bubbles: true }));
    await tick(); await tick();
    expect(api.setEnabled).toHaveBeenCalledWith(true);
    expect(box.querySelector('#set-computer').checked).toBe(true);
    expect(box.textContent).toContain('Accessibility: Not allowed');
    expect(box.textContent).toContain('Screen Recording: Not asked yet');
    box.querySelector('[data-computer-privacy="screen"]').click();
    expect(api.openPrivacy).toHaveBeenCalledWith('screen');
  });

  it('is there without an account too: Code works signed out, and the switch is this computer\'s', async () => {
    const api = computer({ enabled: true, accessibility: true, screen: 'granted' });
    window.NiceDesktop = { platform: 'darwin', computer: api };
    await mountView(SettingsView, { state: { user: null } });
    await tick();
    const sw = section().querySelector('#set-computer');
    expect(section().hidden).toBe(false);
    expect(sw.checked).toBe(true);
    sw.checked = false;
    sw.dispatchEvent(new Event('change', { bubbles: true }));
    await tick(); await tick();
    expect(api.setEnabled).toHaveBeenCalledWith(false);
    // The account's own settings still ask for a sign-in.
    expect(document.querySelector('.app-empty h2').textContent).toBe('Sign in to open Settings');
    expect(document.getElementById('set-notif')).toBeNull();
  });

  it('on Windows, asks for no permissions and says which apps are out of reach', async () => {
    const api = computer({ enabled: true, accessibility: true, screen: 'granted', hotkey: 'Ctrl+Shift+F12' });
    window.NiceDesktop = { platform: 'win32', computer: api };
    await mountView(SettingsView, { state: { user: USER } });
    await tick();
    const box = section();
    expect(box.hidden).toBe(false);
    expect(box.querySelector('#set-computer').checked).toBe(true);
    expect(box.textContent).toContain('Ctrl+Shift+F12');
    expect(box.textContent).toContain('run as administrator');
    expect(box.querySelector('[data-computer-privacy]')).toBeNull();
  });
});
