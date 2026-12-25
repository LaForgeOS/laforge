/**
 * The Profile page (profile.js): its header row, off while the sign-in card
 * is up, which has a heading of its own, and back once signed in; and the
 * photo, each account's own on a device two people share.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('views/wallet.js');
loadModule('views/profile.js');

describe('the Profile header row', () => {
  let el, user, changed;
  const head = () => document.getElementById('app-page-head');
  beforeEach(() => {
    document.body.innerHTML = '<header id="app-page-head"><h1>Profile</h1></header><div id="app-view"></div>';
    el = document.getElementById('app-view');
    user = null;
    State.get = (k) => (k === 'user' ? user : null);
    State.onScoped = (k, fn) => { if (k === 'user') changed = fn; };
  });

  it('is off for the sign-in card, whose title is the page\'s heading', () => {
    ProfileView.render(el);
    expect(head().hidden).toBe(true);
    expect(el.querySelector('h1').textContent).toBe('Sign in to La Forge');
  });

  it('comes back on signing in, and goes again on signing out', () => {
    ProfileView.render(el);
    changed({ id: 'u1', email: 'a@example.com', user_metadata: {} });
    expect(head().hidden).toBe(false);
    expect(el.querySelector('.auth-wrap')).toBeNull();
    changed(null);
    expect(head().hidden).toBe(true);
  });
});

describe('the credit on the Profile page', () => {
  it('is not $0.00 until it is known, and follows what it becomes', () => {
    document.body.innerHTML = '<header id="app-page-head"></header><div id="app-view"></div>';
    const el = document.getElementById('app-view'), told = {};
    const state = { user: { id: 'a1b2c3d4-0000', email: 'a@example.com', user_metadata: {} } };
    State.get = (k) => state[k];
    State.onScoped = (k, fn) => { told[k] = fn; };
    const left = () => el.querySelector('#profile-credit').textContent;
    const now = (k, v) => { state[k] = v; told[k](v); return left(); };
    ProfileView.render(el);
    expect(left()).toBe('…');
    expect(now('balance_read', false)).toBe('Could not load');
    expect(now('token_balance', { balance_micros: 24_350_000, held_micros: 0 })).toBe('$24.35');
  });
});

describe('copying the referral link', () => {
  it('says so, with the link, when the browser does not let it be copied', async () => {
    document.body.innerHTML = '<header id="app-page-head"></header><div id="app-view"></div>';
    const el = document.getElementById('app-view');
    State.get = (k) => (k === 'user' ? { id: 'a1b2c3d4-0000', email: 'a@example.com', user_metadata: {} } : null);
    State.onScoped = () => {};
    Notify.toast = vi.fn();
    ProfileView.render(el);
    const btn = el.querySelector('#btn-copy-referral');
    const press = async (clipboard) => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
      btn.click();
      await new Promise(r => setTimeout(r));
    };
    const link = expect.stringMatching(/^https?:\/\/.*\/app\/#\/\?ref=a1b2c3d4$/);
    await press({ writeText: async () => { throw new DOMException('Write permission denied.', 'NotAllowedError'); } });
    await press(undefined);
    expect(Notify.toast.mock.calls).toEqual([['The link could not be copied', link], ['The link could not be copied', link]]);
    expect(btn.textContent.trim()).toBe('Copy referral link');
    await press({ writeText: async () => {} });
    expect(btn.textContent).toBe('Copied');
    delete navigator.clipboard;
  });
});

describe('changing the profile photo', () => {
  it('is a button with a name and a camera on show, which opens the file picker', () => {
    document.body.innerHTML = '<header id="app-page-head"></header><div id="app-view"></div>';
    const el = document.getElementById('app-view');
    State.get = (k) => (k === 'user' ? { id: 'u1', email: 'a@example.com', user_metadata: {} } : null);
    State.onScoped = () => {};
    ProfileView.render(el);
    const btn = el.querySelector('#profile-avatar-wrap');
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.getAttribute('aria-label')).toBe('Change profile photo');
    expect(btn.querySelector('.profile-avatar-badge svg')).toBeTruthy();
    const input = el.querySelector('#profile-avatar-input');
    expect(btn.contains(input)).toBe(false);
    let opened = 0;
    input.click = () => { opened++; };
    btn.click();
    expect(opened).toBe(1);
  });
});

describe('choosing a photo', () => {
  const PHOTO = 'data:image/jpeg;base64,QU5OQQ==';
  const anna = { id: 'anna', email: 'anna@example.com', user_metadata: {} };
  const bob = { id: 'bob', email: 'bob@example.com', user_metadata: {} };
  let el, user, said, readable, updateUser;

  // jsdom draws nothing: a picture that loads or not, and a canvas's answer.
  class Picture { set src(_v) { setTimeout(() => (readable ? this.onload : this.onerror)?.()); } }

  beforeEach(() => {
    document.body.innerHTML = '<header id="app-page-head"></header><span id="hdr-user"></span><span id="hdr-username"></span><div id="app-view"></div>';
    el = document.getElementById('app-view');
    said = [];
    readable = true;
    updateUser = vi.fn(async () => ({ error: null }));
    State.get = (k) => (k === 'user' ? user : null);
    State.onScoped = () => {};
    globalThis.Notify.toast = (...a) => { said.push(a); };
    vi.stubGlobal('SB', { client: { auth: { updateUser } } });
    vi.stubGlobal('Image', Picture);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage() {} });
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(PHOTO);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const open = (who) => { user = who; ProfileView.render(el); };
  async function choose(name = 'me.jpg', { type = 'image/jpeg', size } = {}) {
    const input = el.querySelector('#profile-avatar-input');
    const file = new File(['x'], name, { type });
    if (size) Object.defineProperty(file, 'size', { value: size });
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => { if (!said.length) throw new Error('nothing said'); }, { timeout: 1000 });
  }
  const photo = () => el.querySelector('.profile-avatar-img')?.getAttribute('src') || null;

  it('keeps it for the account that chose it: the next person here sees their own letters', async () => {
    updateUser.mockResolvedValue({ error: new Error('offline') });
    open(anna);
    await choose();
    expect(said[0][0]).toBe('Photo updated');
    open(bob);
    expect(photo()).toBeNull();
    expect(el.querySelector('.profile-avatar').textContent).toBe('BO');
    open(anna);
    expect(photo()).toBe(PHOTO);
  });

  it('draws the account\'s own in the menu\'s button too, never the last person\'s', async () => {
    open(anna);
    await choose();
    const src = readFileSync(resolve(__dirname, '..', 'nice.js'), 'utf-8');
    const draw = src.match(/\n  function _updateHeaderUser\(\) \{\n[\s\S]*?\n  \}\n/);
    const header = (who) => {
      user = who;
      new Function('State', 'Utils', 'Terminology', `${draw[0]} _updateHeaderUser();`)(State, Utils, Terminology);
      return document.querySelector('#hdr-user img')?.getAttribute('src') || document.getElementById('hdr-user').textContent;
    };
    expect(header(bob)).toBe('B');
    expect(header(anna)).toBe(PHOTO);
  });

  it('is kept small, as the account\'s token takes it along with every request', async () => {
    const sizes = [];
    HTMLCanvasElement.prototype.toDataURL.mockImplementation(function (type, q) {
      const url = 'data:image/jpeg;base64,'.padEnd(Math.round(this.width * this.width * q * 0.6), 'x');
      sizes.push([this.width, q, url.length]);
      return url;
    });
    open(anna);
    await choose();
    const kept = updateUser.mock.calls.at(-1)[0].data.avatar_url;
    expect(kept.length).toBeLessThanOrEqual(3000);
    expect(photo()).toBe(kept);
    expect(sizes[0].slice(0, 2)).toEqual([128, 0.85]); // the sharpest first
  });

  it('says so when the picture cannot be read, as an iPhone\'s HEIC in Chrome', async () => {
    readable = false;
    open(anna);
    await choose('IMG_0001.HEIC', { type: 'image/heic' });
    expect(said).toEqual([['That picture could not be read', 'Choose a JPEG or PNG.']]);
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('takes a photo straight from a camera, and refuses one far too large', async () => {
    open(anna);
    await choose('camera.jpg', { size: 12 * 1024 * 1024 });
    expect(said[0][0]).toBe('Photo updated');
    said.length = 0;
    await choose('poster.png', { type: 'image/png', size: 21 * 1024 * 1024 });
    expect(said).toEqual([['That image is too large', 'Choose one under 20 MB.']]);
  });

  it('still saves it to the account when this device has no room for it', async () => {
    open(anna);
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    await choose();
    expect(updateUser).toHaveBeenCalledWith({ data: { avatar_url: PHOTO } });
    expect(said[0]).toEqual(['Photo updated', '']);
  });
});

describe('changing your name', () => {
  let user, updateUser, said, form, input, save;
  const type = (v) => { input.value = v; input.dispatchEvent(new Event('input', { bubbles: true })); };
  beforeEach(() => {
    document.body.innerHTML = '<header id="app-page-head"></header><div id="app-view"></div>';
    user = { id: 'a1b2c3d4-0000', email: 'anna@example.com', user_metadata: { full_name: 'From Google' } };
    State.get = (k) => (k === 'user' ? user : null);
    State.onScoped = () => {};
    said = [];
    globalThis.Notify.toast = (...a) => { said.push(a); };
    updateUser = vi.fn(async () => ({ error: null }));
    vi.stubGlobal('SB', { client: { auth: { updateUser } } });
    ProfileView.render(document.getElementById('app-view'));
    form = document.getElementById('profile-name-form');
    [input, save] = [form.querySelector('input'), form.querySelector('button')];
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('saves the one typed, and only a new one', async () => {
    expect([input.value, save.disabled]).toEqual(['anna', true]); // what the app calls them now
    type('   ');
    expect(save.disabled).toBe(true);
    type(' Anna Berg ');
    expect(save.disabled).toBe(false);
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(updateUser).toHaveBeenCalledWith({ data: { display_name: 'Anna Berg' } });
    await vi.waitFor(() => expect(said).toEqual([['Name saved', undefined]]));
    type('anna');
    form.dispatchEvent(new Event('submit', { cancelable: true })); // Enter with nothing to save
    expect(updateUser).toHaveBeenCalledTimes(1);
  });

  it('says so when it could not be saved, and keeps what was typed', async () => {
    updateUser.mockResolvedValue({ error: new Error('Too many requests') });
    type('Anna Berg');
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(said).toEqual([['Your name could not be saved', 'Too many requests']]));
    expect([input.value, save.disabled]).toEqual(['Anna Berg', false]);
  });
});

it('signs out as the account menu does, which says nothing of being signed out', async () => {
  document.body.innerHTML = '<header id="app-page-head"></header><div id="app-view"></div>';
  State.get = (k) => (k === 'user' ? { id: 'a1b2c3d4-0000', email: 'a@example.com', user_metadata: {} } : undefined);
  globalThis.NICE = { signOut: vi.fn(async () => {}) };
  const before = globalThis.SB;
  globalThis.SB = { ...before, auth: { ...(before || {}).auth, signOut: vi.fn(async () => {}) } };
  try {
    ProfileView.render(document.getElementById('app-view'));
    document.getElementById('profile-sign-out').click();
    await Promise.resolve();
    expect(NICE.signOut).toHaveBeenCalledTimes(1);
    expect(SB.auth.signOut).not.toHaveBeenCalled();
  } finally { delete globalThis.NICE; globalThis.SB = before; }
});
