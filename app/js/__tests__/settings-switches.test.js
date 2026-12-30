/**
 * Settings: two switches that did not say what was so.
 *   - Sync chats: when the choice could not be saved (storage full),
 *     ChatSync.setEnabled says false; the box must go back to what sync is.
 *     Off, the copy still in the account can be seen, and removed.
 *   - Sound Effects: nothing in the app read it, so the row is gone, and
 *     Reset no longer names sounds among what it puts back.
 *   - System notices: off, it hid failures too, so that switch is gone.
 *   - Language: a menu with one choice, which did nothing, is gone.
 *   - Import: a button, which a keyboard can reach.
 *   - Push notifications: on only when the browser lets them through.
 *   - All of them, with storage full: each goes back to what is kept, and
 *     says why in plain words.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/memory-store.js');
loadModule('views/settings.js');

const USER = { id: 'u1', email: 'founder@nicespaceship.com' };

beforeEach(() => { vi.stubGlobal('Notification', { permission: 'granted' }); });
afterEach(() => { SettingsView.destroy && SettingsView.destroy(); vi.unstubAllGlobals(); });

describe('Settings: Push notifications', () => {
  it('are said to come only while LaForge is open: nothing sends one to a closed app', async () => {
    vi.stubGlobal('Notification', { permission: 'granted' });
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    expect(el.querySelector('#set-notif').closest('.settings-row').querySelector('.settings-row-desc').textContent)
      .toBe('Alerts when you\'re in another app, as long as LaForge is open.');
  });
});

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
    let behind = 'Your newest chats are only on this device. The last copy was 3h ago, and LaForge keeps trying.';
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

describe('Settings: product feedback', () => {
  it('offers rating management and withdrawal without any training switches', async () => {
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    const section = el.querySelector('#set-privacy-section');
    expect(section.querySelector('input, [role=switch]')).toBeNull();
    expect(section.textContent).toContain('Product feedback');
    expect(section.querySelector('#product-clear').textContent).toBe('Delete all ratings');
    expect(section.querySelector('#nice1-withdraw').textContent).toBe('Withdraw consent');
    expect(section.querySelector('#nice1-withdraw').closest('.settings-row').hidden).toBe(true);
  });
});

describe('Settings: what a screen reader calls each switch and list', () => {
  it('is the name beside it', async () => {
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    const names = ['#set-notif', '#set-toast-duration', '#set-high-contrast'].map((id) => {
      const it = el.querySelector(id);
      return [it.getAttribute('aria-label'), it.closest('.settings-row').querySelector('.settings-row-name').textContent];
    });
    expect(names.map(([said]) => said)).toEqual(['Push notifications', 'Notice length', 'High contrast']);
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

  it('has no switch that hides notices, and how long one stays is with the rest', async () => {
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    expect(el.textContent).not.toContain('Notification types');
    expect(el.textContent).not.toContain('General system notifications');
    const section = el.querySelector('#set-toast-duration').closest('.settings-section');
    expect(section.querySelector('#set-notif')).toBeTruthy();
    expect([...section.querySelectorAll('input')].map(i => i.id)).toEqual(['set-notif']);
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

describe('Settings: its words', () => {
  it('has names in sentence case, and names no site a LaForge user has not heard of', async () => {
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    const names = [...el.querySelectorAll('.settings-row-name, .settings-section-title')].map(n => n.textContent.replace(/LaForge|NICE-1/g, '').trim());
    expect(names.length).toBeGreaterThan(15);
    expect(names.filter(n => / [A-Z]/.test(n))).toEqual([]);
    expect(el.textContent).not.toMatch(/High Contrast|nicespaceship\.com|WCAG/);
    vi.stubGlobal('Confirm', { ask: vi.fn(async () => false) });
    document.getElementById('btn-clear-cache').click();
    await new Promise((r) => setTimeout(r));
    expect(Confirm.ask.mock.calls[0][0].message).toBe('The theme, font, notifications and high contrast on this device go back to their defaults. The themes you made, your chats and account stay.');
  });

  it('offers no menu with a single choice', async () => {
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    expect([...el.querySelectorAll('select')].filter(s => s.options.length < 2)).toEqual([]);
    expect(el.textContent).not.toContain('Language');
  });

  it('does not say the settings are kept with the account: they stay on the device', async () => {
    const { el } = await mountView(SettingsView);
    expect(el.textContent).toContain('Sign in to open Settings');
    expect(el.textContent).not.toMatch(/kept with/);
  });
});

describe('Settings: Import data', () => {
  it('is a button like the one above it, which opens the choice of a file', async () => {
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    const buttons = [...el.querySelectorAll('button')].map(b => b.textContent.trim());
    expect(buttons.slice(buttons.indexOf('Export'), buttons.indexOf('Export') + 2)).toEqual(['Export', 'Import']);
    const file = el.querySelector('#btn-import-file');
    const opened = vi.fn();
    file.addEventListener('click', opened);
    [...el.querySelectorAll('button')].find(b => b.textContent.trim() === 'Import').click();
    expect(opened).toHaveBeenCalledTimes(1);
    vi.stubGlobal('DataIO', { importData: vi.fn() });
    const json = new File(['{}'], 'laforge.json', { type: 'application/json' });
    Object.defineProperty(file, 'files', { configurable: true, value: [json] });
    file.dispatchEvent(new Event('change'));
    expect(DataIO.importData).toHaveBeenCalledWith(json);
  });
});

describe('Settings: Push notifications', () => {
  // What the browser answers when it is asked.
  const browser = (permission, answer) => {
    vi.stubGlobal('Notification', { permission });
    Notify.requestPermission = vi.fn(async () => { Notification.permission = answer; return answer === 'granted'; });
    Notify.subscribePush = vi.fn(async () => null);
  };
  const open = async () => {
    localStorage.clear();
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    const box = el.querySelector('#set-notif');
    return { el, box, says: () => box.closest('.settings-row').querySelector('.settings-row-desc').textContent };
  };
  const flip = async (box, to) => { box.checked = to; box.dispatchEvent(new Event('change')); await new Promise(r => setTimeout(r)); };
  const BLOCKED = 'Your browser blocks these. Allow them in its site settings.';

  it('is off until the browser has been asked, and on once it says yes', async () => {
    browser('default', 'granted');
    const { box, says } = await open();
    expect(box.checked).toBe(false);
    expect(says()).toBe("Alerts when you're in another app, as long as LaForge is open.");
    await flip(box, true);
    expect(Notify.requestPermission).toHaveBeenCalledTimes(1);
    expect(Notify.subscribePush).toHaveBeenCalledTimes(1);
    expect(box.checked).toBe(true);
    await flip(box, false);
    expect(box.checked).toBe(false);
    expect(JSON.parse(localStorage.getItem(Utils.KEYS.settings)).notifications).toBe(false);
  });

  it('goes back to off when the browser says no, and says where to allow them', async () => {
    browser('default', 'denied');
    const { box, says } = await open();
    await flip(box, true);
    expect(box.checked).toBe(false);
    expect(says()).toBe(BLOCKED);
  });

  it('is off, and says why, where the browser blocks them already', async () => {
    browser('denied', 'denied');
    const { box, says } = await open();
    expect(box.checked).toBe(false);
    expect(says()).toBe(BLOCKED);
  });

  it('is not offered where there are none, as in the phone apps', async () => {
    vi.stubGlobal('Notification', undefined);
    delete globalThis.Notification;
    localStorage.clear();
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    expect(el.querySelector('#set-notif')).toBeNull();
    expect(el.textContent).not.toContain('Push notifications');
    expect(el.querySelector('#set-toast-duration')).toBeTruthy();
  });
});

describe('Settings with storage full', () => {
  const real = localStorage.setItem;
  const full = () => { localStorage.setItem = () => { throw new DOMException("Failed to execute 'setItem' on 'Storage': exceeded the quota.", 'QuotaExceededError'); }; };
  const flip = (box) => { box.checked = !box.checked; box.dispatchEvent(new Event('change')); };
  const told = () => Notify.send.mock.calls.map(([n]) => [n.title, n.message, n.type]);
  beforeEach(() => { localStorage.clear(); Notify.send.mockClear(); });
  afterEach(() => { localStorage.setItem = real; document.documentElement.removeAttribute('data-contrast'); });

  it('puts each control back to what is kept, and says it was not saved', async () => {
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    full();
    const push = el.querySelector('#set-notif'), was = push.checked;
    flip(push);
    expect(push.checked).toBe(was);
    flip(el.querySelector('#set-high-contrast'));
    expect(el.querySelector('#set-high-contrast').checked).toBe(false);
    expect(document.documentElement.hasAttribute('data-contrast')).toBe(false);
    const long = el.querySelector('#set-toast-duration');
    long.value = '10';
    long.dispatchEvent(new Event('change'));
    expect(long.value).toBe('5');
    const line = ['Setting not saved', 'This browser is out of storage, so the change was not kept.', 'error'];
    expect(told()).toEqual([line, line, line]);
    // Memory says so itself.
    Notify.send.mockClear();
    flip(el.querySelector('#set-memory'));
    expect(el.querySelector('#set-memory').checked).toBe(true);
    expect(told().map(t => t[0])).toEqual(['Memory not saved']);
  });

  it('keeps the change when LaForge can make room for it', async () => {
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    localStorage.setItem('nice-mcp-defs-u1-c1', '{}');
    let tight = true;
    localStorage.setItem = function (k, v) { if (tight && localStorage.getItem('nice-mcp-defs-u1-c1')) throw new DOMException('full', 'QuotaExceededError'); return real.call(localStorage, k, v); };
    flip(el.querySelector('#set-high-contrast'));
    tight = false;
    expect(el.querySelector('#set-high-contrast').checked).toBe(true);
    expect(localStorage.getItem(Utils.KEYS.highContrast)).toBe('1');
    expect(Notify.send).not.toHaveBeenCalled();
  });
});

// The phone apps sell nothing: the button opens the Credit page, and says no more.
describe('Settings: Credit', () => {
  it.each([[true, 'Add credit'], [false, 'Open']])('with buying %s, the button says %s', async (canBuy, says) => {
    vi.stubGlobal('Subscription', { ...globalThis.Subscription, canBuy: () => canBuy });
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    expect(el.querySelector('#btn-buy-tokens-settings').textContent.trim()).toBe(says);
  });
});
