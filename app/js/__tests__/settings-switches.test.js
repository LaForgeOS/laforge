/**
 * Settings: two switches that did not say what was so.
 *   - Sync chats: when the choice could not be saved (storage full),
 *     ChatSync.setEnabled says false; the box must go back to what sync is.
 *     Off, the copy still in the account can be seen, and removed.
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

  it('says under the switch what has not been copied, and stops once it has', async () => {
    let behind = 'Your newest chats are only on this device. The last copy was 3h ago, and La Forge keeps trying.';
    vi.stubGlobal('ChatSync', { enabled: () => true, setEnabled: vi.fn(() => true), EVENT: 'nice:chat-synced', behind: () => behind });
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    const line = el.querySelector('#settings-chats [role=status]');
    expect(line.textContent).toBe(behind);
    behind = '';
    document.dispatchEvent(new CustomEvent('nice:chat-synced'));
    expect(line.textContent).toBe('');
    // Left, the page listens no more.
    SettingsView.destroy();
    behind = 'x';
    document.dispatchEvent(new CustomEvent('nice:chat-synced'));
    expect(line.textContent).toBe('');
  });

  it('says where chats are kept with it off: this browser, this account, not other devices', async () => {
    vi.stubGlobal('ChatSync', { enabled: () => false, setEnabled: vi.fn() });
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    const desc = el.querySelector('#settings-chats .settings-row-desc').textContent;
    expect(desc).toContain('Off, new ones are kept only in this browser, for this account, and your other devices don\'t have them.');
    expect(desc).not.toContain('on this device');
    expect(desc).not.toContain('clear');
  });

  it('says so where the browser clears them by itself', async () => {
    vi.stubGlobal('ChatSync', { enabled: () => false, setEnabled: vi.fn(), clears: () => 'This browser clears chats after a week away.' });
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    expect(el.querySelector('#settings-chats .settings-row-desc').textContent).toContain('This browser clears chats after a week away.');
  });

  // Turned off, everything synced before stays in the account, and only
  // deleting the account took it out.
  describe('the copy left in the account', () => {
    const settle = () => new Promise(r => setTimeout(r, 0));
    const row = (el) => el.querySelector('#settings-chat-copy');
    let sync, left;
    beforeEach(() => {
      left = true;
      sync = { on: false, enabled: () => sync.on, setEnabled: (v) => { sync.on = v; return true; }, hasCopy: vi.fn(async () => left), removeCopy: vi.fn(async () => { left = false; return true; }) };
      vi.stubGlobal('ChatSync', sync);
      vi.stubGlobal('Confirm', { ask: vi.fn(async () => true) });
    });

    it('is shown while sync is off and there is one', async () => {
      const { el } = await mountView(SettingsView, { state: { user: USER } });
      await settle();
      expect(row(el).hidden).toBe(false);
      const box = el.querySelector('#set-chat-sync');
      flip(box, true); await settle();
      expect(row(el).hidden).toBe(true);
      flip(box, false); await settle();
      expect(row(el).hidden).toBe(false);
      left = false;
      const again = await mountView(SettingsView, { state: { user: USER } });
      await settle();
      expect(row(again.el).hidden).toBe(true);
    });

    it('goes when asked and answered, and the row with it', async () => {
      const { el } = await mountView(SettingsView, { state: { user: USER } });
      await settle();
      Confirm.ask.mockResolvedValueOnce(false);
      row(el).querySelector('button').click(); await settle();
      expect(sync.removeCopy).not.toHaveBeenCalled();
      row(el).querySelector('button').click(); await settle();
      expect(Confirm.ask.mock.lastCall[0].message).toMatch(/Turn sync off on your other devices first/i);
      expect(sync.removeCopy).toHaveBeenCalledTimes(1);
      expect(row(el).hidden).toBe(true);
    });

    it('stays, and says so, when it could not be removed', async () => {
      const said = vi.spyOn(Notify, 'send');
      sync.removeCopy.mockResolvedValue(false);
      const { el } = await mountView(SettingsView, { state: { user: USER } });
      await settle();
      const button = row(el).querySelector('button');
      button.click(); await settle();
      expect(row(el).hidden).toBe(false);
      expect(button.disabled).toBe(false);
      expect(said.mock.lastCall[0]).toMatchObject({ title: 'Copy not removed', type: 'error' });
      said.mockRestore();
    });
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
