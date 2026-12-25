/**
 * Settings: two switches that did not say what was so.
 *   - Sync chats: when the choice could not be saved (storage full),
 *     ChatSync.setEnabled says false; the box must go back to what sync is.
 *   - Sound Effects: nothing in the app read it, so the row is gone, and
 *     Reset no longer names sounds among what it puts back.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

installViewMocks();
loadModule('views/settings.js');

const USER = { id: 'u1', email: 'founder@nicespaceship.com' };

afterEach(() => { SettingsView.destroy && SettingsView.destroy(); vi.unstubAllGlobals(); });

describe('Settings: Sync chats', () => {
  const flip = (box, to) => { box.checked = to; box.dispatchEvent(new Event('change')); };

  it('goes back to off when turning it on could not be saved', async () => {
    let on = false;
    const setEnabled = vi.fn(() => false);
    vi.stubGlobal('ChatSync', { enabled: () => on, setEnabled });
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    const box = el.querySelector('#set-chat-sync');
    expect(box.checked).toBe(false);
    flip(box, true);
    expect(setEnabled).toHaveBeenCalledWith(true);
    expect(box.checked).toBe(false);
  });

  it('goes back to on when turning it off could not be saved', async () => {
    const setEnabled = vi.fn(() => false);
    vi.stubGlobal('ChatSync', { enabled: () => true, setEnabled });
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    const box = el.querySelector('#set-chat-sync');
    expect(box.checked).toBe(true);
    flip(box, false);
    expect(setEnabled).toHaveBeenCalledWith(false);
    expect(box.checked).toBe(true);
  });

  it('says where chats are kept with it off: this browser, this account, not other devices', async () => {
    vi.stubGlobal('ChatSync', { enabled: () => false, setEnabled: vi.fn() });
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    const desc = el.querySelector('#settings-chats .settings-row-desc').textContent;
    expect(desc).toContain('Off, they are kept only in this browser, for this account, and your other devices don\'t have them.');
    expect(desc).not.toContain('on this device');
  });

  it('stays as clicked when the choice was saved', async () => {
    let on = false;
    vi.stubGlobal('ChatSync', { enabled: () => on, setEnabled: vi.fn((v) => { on = v; return true; }) });
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    const box = el.querySelector('#set-chat-sync');
    flip(box, true);
    expect(box.checked).toBe(true);
    flip(box, false);
    expect(box.checked).toBe(false);
  });
});

describe('Settings: what a screen reader calls each switch and list', () => {
  it('is the name beside it', async () => {
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    const names = ['#set-notif', '#set-toast-duration', '#set-high-contrast', '#set-training-consent'].map((id) => {
      const it = el.querySelector(id);
      return [it.getAttribute('aria-label'), it.closest('.settings-row').querySelector('.settings-row-name').textContent];
    });
    expect(names.map(([said]) => said)).toEqual(['Push notifications', 'Notice length', 'High contrast', 'Help improve La Forge']);
    names.forEach(([said, shown]) => expect(said).toBe(shown));
  });
});

describe('Settings: Sound Effects', () => {
  beforeEach(() => { vi.stubGlobal('Confirm', { ask: vi.fn(async () => false) }); });

  it('is not offered: nothing plays a sound', async () => {
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    expect(el.querySelector('#set-sound')).toBeNull();
    expect(el.textContent).not.toMatch(/Sound Effects/);
    expect(el.textContent).not.toMatch(/Play a sound/);
    // Push Notifications, beside it, is still there.
    expect(el.querySelector('#set-notif')).toBeTruthy();
  });

  it('is not named by Reset, on the page or in its question', async () => {
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    expect(el.querySelector('#btn-reset-settings').closest('.settings-row').textContent).not.toMatch(/sound/i);
    document.getElementById('btn-reset-settings').click();
    await new Promise((r) => setTimeout(r));
    const asked = Confirm.ask.mock.calls[0][0];
    expect(asked.title + ' ' + asked.message).not.toMatch(/sound/i);
    expect(asked.message).toBe('Notifications, notice length and high contrast go back to their defaults.');
  });
});
