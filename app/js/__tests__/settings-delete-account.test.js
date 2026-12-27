/**
 * SettingsView account-deletion gate tests.
 *
 * Account deletion is irreversible: the delete-account edge function deletes
 * the caller's own uid (FKs cascade personal rows / anonymize community
 * content). The client side is the last guard before that call, so this pins:
 *   - the type-to-confirm gate (button disabled until the input trims to
 *     exactly "DELETE"),
 *   - the submit handler's own re-check (a direct form submit with the wrong
 *     text never reaches the edge function),
 *   - the not-connected short-circuit,
 *   - the success teardown (invoke with the confirm body → signOut → wipe
 *     local state → sign the user out of State), which the window says
 *     before the page leaves,
 *   - that nothing shuts the window while the account is being deleted, and
 *   - error surfacing + button re-enable on failure.
 *
 * Ben owns the live end-to-end deletion test (a throwaway account); this unit
 * suite covers the client logic that decides whether that call fires at all.
 * Mounted via the view-harness; drives real DOM events. SB.auth is overridden
 * to the real object shape (the harness mocks it as a function, but the lib
 * and settings.js both treat SB.auth as an object with signOut()).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

const mocks = installViewMocks();
loadModule('lib/confirm.js');
loadModule('views/settings.js');

const USER = { id: 'u1', email: 'founder@nicespaceship.com' };

const els = () => ({
  modal:  document.getElementById('modal-delete-account'),
  input:  document.getElementById('delete-account-confirm'),
  btn:    document.getElementById('confirm-delete-account'),
  error:  document.getElementById('delete-account-error'),
  openBtn:document.getElementById('btn-delete-account'),
  cancel: document.getElementById('cancel-delete-account'),
  form:   document.getElementById('delete-account-form'),
});

const type = (input, val) => {
  input.value = val;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
};
const submit = async (form) => {
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r)); // flush the async handler
};
const mount = () => mountView(SettingsView, { state: { user: USER } });
// The box that says the account is deleted. Closing it leaves the app.
const told = () => document.querySelector('.confirm-overlay');
const leave = async () => { told().querySelector('button').click(); await new Promise((r) => setTimeout(r)); };
// What the client gives for an answer that is not a success, as supabase-js does.
const answered = (status, body) => Object.assign(new Error('Edge Function returned a non-2xx status code'),
  { name: 'FunctionsHttpError', context: { status, json: async () => { if (typeof body === 'string') throw new SyntaxError('Unexpected token'); return body; } } });
const failing = (error) => { mocks.SB.isReady = () => true; mocks.SB.functions = { invoke: vi.fn().mockResolvedValue({ data: null, error }) }; };

beforeEach(() => {
  mocks.SB.isReady = () => false; // most gate tests never touch the network
  mocks.SB.functions = { invoke: vi.fn().mockResolvedValue({ data: { ok: true }, error: null }) };
  mocks.SB.auth = { signOut: vi.fn().mockResolvedValue({}) };
});
afterEach(() => {
  // Restore the shared SB mock so a later test can't inherit a prior spy.
  vi.unstubAllGlobals();
  mocks.SB.isReady = () => false;
  mocks.SB.functions = { invoke: vi.fn() };
  mocks.SB.auth = { signOut: vi.fn() };
});

describe('SettingsView — account-deletion confirm gate', () => {
  it('starts with the confirm button disabled', async () => {
    await mount();
    expect(els().btn.disabled).toBe(true);
  });

  it('enables the button only when the input is exactly DELETE', async () => {
    await mount();
    const { input, btn } = els();
    type(input, 'delete');  expect(btn.disabled).toBe(true);
    type(input, 'DELET');   expect(btn.disabled).toBe(true);
    type(input, 'DELETE');  expect(btn.disabled).toBe(false);
    type(input, '');        expect(btn.disabled).toBe(true);
  });

  it('trims surrounding whitespace before matching', async () => {
    await mount();
    const { input, btn } = els();
    type(input, '  DELETE  ');
    expect(btn.disabled).toBe(false);
  });

  it('opens the modal on the danger button and resets it on cancel', async () => {
    await mount();
    const { modal, input, btn, error, openBtn, cancel } = els();
    openBtn.click();
    expect(modal.classList.contains('open')).toBe(true);
    type(input, 'DELETE');
    error.textContent = 'stale error';
    cancel.click();
    expect(modal.classList.contains('open')).toBe(false);
    expect(input.value).toBe('');
    expect(btn.disabled).toBe(true);
    expect(error.textContent).toBe('');
  });
});

describe('SettingsView — account-deletion submit', () => {
  it('never calls the edge function when the confirmation text is wrong', async () => {
    await mount();
    const { input, form } = els();
    type(input, 'nope');
    await submit(form);
    expect(mocks.SB.functions.invoke).not.toHaveBeenCalled();
  });

  it('blocks deletion and reports it when SB is not connected', async () => {
    await mount();
    const { input, btn, error, form } = els();
    type(input, 'DELETE');
    await submit(form);
    expect(mocks.SB.functions.invoke).not.toHaveBeenCalled();
    expect(error.textContent).toBe('Not connected. Try again.');
    expect(btn.disabled).toBe(false);
  });

  it('invokes delete-account and tears down the session on success', async () => {
    mocks.SB.isReady = () => true;
    vi.stubGlobal('location', { href: '' });
    await mount();
    const { input, form } = els();
    // The page lets go of the account before it signs out, so the auth
    // listener does not report the sign-out as one that came from outside.
    let userAtSignOut = 'not called';
    mocks.SB.auth.signOut.mockImplementation(async () => { userAtSignOut = mocks.State.get('user'); return {}; });
    type(input, 'DELETE');
    await submit(form);

    expect(mocks.SB.functions.invoke).toHaveBeenCalledWith('delete-account', { body: { confirm: 'DELETE' } });
    // The account is gone, so every session on it ends, not just this one.
    expect(mocks.SB.auth.signOut).toHaveBeenCalledWith({ scope: 'global' });
    expect(userAtSignOut).toBeNull();
    expect(mocks.State.get('user')).toBeNull();
    await leave();
    expect(location.href).toBe('/');
  });

  // It used to put up a notice and leave the page at once: nobody saw it.
  it.each([
    ['its button', () => leave()],
    ['Escape', () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
  ])('says the account is deleted, and leaves the page on %s', async (_how, close) => {
    mocks.SB.isReady = () => true;
    vi.stubGlobal('location', { href: '' });
    await mount();
    const { modal, input, form, openBtn } = els();
    openBtn.click();
    type(input, 'DELETE');
    await submit(form);
    expect(modal.classList.contains('open')).toBe(false);
    expect(told().textContent).toMatch(/Your account is deleted/);
    expect(told().querySelectorAll('button').length).toBe(1);
    expect(location.href).toBe('');
    // What the page wrote after the clearing goes too.
    localStorage.setItem('nice-audit-log', '[]');
    close();
    await vi.waitFor(() => expect(location.href).toBe('/'));
    expect(localStorage.getItem('nice-audit-log')).toBeNull();
  });

  it('says what it clears on this device, and no longer that chats stay', async () => {
    await mount();
    const said = els().modal.textContent;
    expect(said).not.toMatch(/stay in it/);
    expect(document.getElementById('delete-account-device').textContent)
      .toBe('LaForge will also try to clear chats, files, pictures and settings for every account used in this browser.');
  });

  it('says in the desktop app that the user\'s own API keys stay', async () => {
    window.NiceDesktop = { isDesktop: true };
    try {
      await mount();
      const said = document.getElementById('delete-account-device').textContent;
      expect(said).toMatch(/every account used in this app/);
      expect(said).toMatch(/Your own API keys stay in the app; remove them on Models > Keys\./);
    } finally { delete window.NiceDesktop; }
  });

  it('clears the files and pictures kept on this device once the account is deleted', async () => {
    mocks.SB.isReady = () => true;
    vi.stubGlobal('location', { href: '' });
    vi.stubGlobal('FileStore', { clearAll: vi.fn(async () => true) });
    await mount();
    const { input, form } = els();
    type(input, 'DELETE');
    await submit(form);
    expect(FileStore.clearAll).toHaveBeenCalledTimes(1);
    expect(told().textContent).toContain('Chats, files, pictures and settings were cleared from this browser.');
    await leave();
    expect(location.href).toBe('/');
  });

  it('keeps ownership until the last guest record can be removed', async () => {
    mocks.SB.isReady = () => true;
    vi.stubGlobal('location', { href: '' });
    vi.stubGlobal('FileStore', { clearAll: vi.fn(async () => true) });
    await mount();
    const key = Utils.KEYS.memory(null);
    localStorage.setItem(key, 'fixture');
    Utils.claimGuest(key, 'first');
    const remove = localStorage.removeItem.bind(localStorage);
    const bulk = vi.spyOn(localStorage, 'clear').mockImplementation(() => {});
    const one = vi.spyOn(localStorage, 'removeItem').mockImplementation(k => {
      if (k !== key) remove(k);
    });
    try {
      type(els().input, 'DELETE');
      await submit(els().form);
      expect(told().textContent).toContain('Some data may still be on this device');
      expect(Utils.guestOwner(key)).toBe('first');
      await leave();
      expect(Utils.guestOwner(key)).toBe('first');
    } finally {
      bulk.mockRestore();
      one.mockRestore();
      localStorage.clear();
    }
  });

  it.each(['throws', 'ignored', 'one key blocked'])('tries each remaining key when bulk removal is refused (%s)', async reason => {
    mocks.SB.isReady = () => true;
    vi.stubGlobal('location', { href: '' });
    vi.stubGlobal('FileStore', { clearAll: vi.fn(async () => true) });
    await mount();
    localStorage.setItem('nice-chats-u1', 'fixture');
    localStorage.setItem('nice-chats-guest', 'fixture');
    const remove = localStorage.removeItem.bind(localStorage);
    const clear = vi.spyOn(localStorage, 'clear').mockImplementation(() => {
      if (reason === 'throws') throw new Error('denied');
    });
    const individual = vi.spyOn(localStorage, 'removeItem').mockImplementation(key => {
      if (key === 'nice-chats-u1' && reason === 'one key blocked') throw new Error('denied');
      remove(key);
    });
    try {
      const { input, form } = els();
      type(input, 'DELETE');
      await submit(form);
      expect(localStorage.getItem('nice-chats-guest')).toBeNull();
      expect(localStorage.getItem('nice-chats-u1')).toBe(reason === 'one key blocked' ? 'fixture' : null);
      expect(told().textContent).toContain(reason === 'one key blocked' ? 'Some data may still' : 'were cleared');
      await leave();
      expect(mocks.SB.functions.invoke).toHaveBeenCalledTimes(1);
    } finally { individual.mockRestore(); clear.mockRestore(); }
  });

  it.each(['database blocked', 'storage denied', 'chat still present', 'missing file store', 'desktop'])('warns when local cleanup is uncertain (%s)', async (reason) => {
    mocks.SB.isReady = () => true;
    vi.stubGlobal('location', { href: '' });
    vi.stubGlobal('FileStore', reason === 'missing file store' ? undefined : {
      clearAll: vi.fn(async () => reason !== 'database blocked' && reason !== 'desktop'),
    });
    if (reason === 'desktop') vi.stubGlobal('NiceDesktop', { isDesktop: true });
    await mount();
    localStorage.setItem('nice-chats-u1', 'fixture');
    const clear = vi.spyOn(localStorage, 'clear');
    const remove = vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {});
    try {
      if (reason === 'storage denied') clear.mockImplementationOnce(() => { throw new Error('blocked'); });
      if (reason === 'chat still present') clear.mockImplementationOnce(() => {});
      const { input, form } = els();
      type(input, 'DELETE');
      await submit(form);
      const said = told().textContent;
      expect(said).toContain('Your account is deleted');
      expect(said).toContain('Some data may still be on this device.');
      expect(said).toContain(reason === 'desktop' ? 'Quit LaForge' : 'Close all LaForge tabs');
      expect(said).not.toContain('were cleared');
      await leave();
      expect(location.href).toBe('/');
      expect(mocks.SB.functions.invoke).toHaveBeenCalledTimes(1);
    } finally { remove.mockRestore(); clear.mockRestore(); }
  });

  it('still leaves the page when the files cannot be cleared, or take too long', async () => {
    mocks.SB.isReady = () => true;
    vi.stubGlobal('location', { href: '' });
    vi.stubGlobal('FileStore', { clearAll: vi.fn(async () => { throw new Error('blocked'); }) });
    await mount();
    let f = els();
    type(f.input, 'DELETE');
    await submit(f.form);
    expect(told().textContent).toContain('Some data may still be on this device.');
    await leave();
    expect(location.href).toBe('/');

    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      location.href = '';
      vi.stubGlobal('FileStore', { clearAll: vi.fn(() => new Promise(() => {})) });
      await mount();
      f = els();
      type(f.input, 'DELETE');
      f.form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
      for (let i = 0; i < 10; i++) await Promise.resolve();
      expect(told()).toBeNull();
      await vi.advanceTimersByTimeAsync(2000);
      expect(told()).toBeTruthy();
      expect(told().textContent).toContain('Some data may still be on this device.');
    } finally { vi.useRealTimers(); }
  });

  it('leaves the files alone when the account was not deleted', async () => {
    failing(answered(500, { error: 'Server exploded' }));
    vi.stubGlobal('FileStore', { clearAll: vi.fn(async () => true) });
    await mount();
    const { input, form } = els();
    type(input, 'DELETE');
    await submit(form);
    expect(FileStore.clearAll).not.toHaveBeenCalled();
  });

  it('takes only the server\'s own word that it is deleted', async () => {
    // A company's web filter, an empty answer, an answer without the ok.
    for (const data of ['<html>Blocked by your company</html>', null, '', {}, { ok: false }]) {
      mocks.SB.isReady = () => true;
      mocks.SB.functions = { invoke: vi.fn().mockResolvedValue({ data, error: null }) };
      vi.stubGlobal('FileStore', { clearAll: vi.fn(async () => true) });
      await mount();
      const { input, form, error } = els();
      type(input, 'DELETE');
      await submit(form);
      expect(error.textContent).toBe('LaForge did not answer. Reload the page to see if your account is still there.');
      expect(told()).toBeNull();
      expect([FileStore.clearAll.mock.calls.length, mocks.SB.auth.signOut.mock.calls.length, mocks.State.get('user')]).toEqual([0, 0, USER]);
    }
  });

  it('says what the server said and lets the person try again', async () => {
    const said = "Couldn't delete your files. Your account is unchanged; try again.";
    failing(answered(500, { error: said }));
    await mount();
    const { modal, input, btn, error, form, openBtn, cancel } = els();
    openBtn.click();
    type(input, 'DELETE');
    await submit(form);

    expect(error.textContent).toBe(said);
    expect(modal.classList.contains('open')).toBe(true);
    expect([btn.disabled, input.disabled, cancel.disabled]).toEqual([false, false, false]);
    expect(btn.textContent).toBe('Delete my account');
    expect(mocks.SB.auth.signOut).not.toHaveBeenCalled();
    expect(mocks.State.get('user')).toEqual(USER); // session untouched on failure
  });

  it('never prints the client\'s own words, and says when the account may be gone already', async () => {
    const lost = 'LaForge did not answer. Reload the page to see if your account is still there.';
    const gone = Object.assign(new Error('Failed to send a request to the Edge Function'), { name: 'FunctionsFetchError', context: new TypeError('Failed to fetch') });
    for (const [error, words] of [
      [answered(500, 'upstream error'), 'Your account was not deleted. Try again.'],
      [answered(500, { error: 'Database error deleting user' }), 'Your account was not deleted. Try again.'],
      [answered(401, { error: 'Unauthorized' }), 'Your sign-in has ended. Sign in again, then delete your account.'],
      [answered(504, '<html>504</html>'), lost],
      [gone, lost],
    ]) {
      failing(error);
      await mount();
      type(els().input, 'DELETE');
      await submit(els().form);
      expect(els().error.textContent).toBe(words);
      document.body.innerHTML = '';
    }
  });

  it('does not send it off when the device is offline', async () => {
    mocks.SB.isReady = () => true;
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await mount();
    type(els().input, 'DELETE');
    await submit(els().form);
    expect(els().error.textContent).toBe("You're offline. Try again when you're back online.");
    expect(mocks.SB.functions.invoke).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  // Cancel shut the window while the server was deleting: it looked called
  // off, and the account was gone all the same.
  it('stays up from the press to the answer, whatever is pressed', async () => {
    mocks.SB.isReady = () => true;
    vi.stubGlobal('location', { href: '', hash: '#/settings' });
    let answer;
    mocks.SB.functions = { invoke: vi.fn(() => new Promise((r) => { answer = r; })) };
    await mount();
    const { modal, input, btn, form, openBtn, cancel } = els();
    const isOpen = () => modal.classList.contains('open');
    openBtn.click();
    type(input, 'DELETE');
    await submit(form);
    expect(btn.textContent).toBe('Deleting…');
    cancel.click();
    modal.querySelector('.modal-close').click();
    modal.click();
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(isOpen()).toBe(true);
    // Nor can it be sent twice, by typing the word again or by Enter.
    type(input, 'DELETE');
    expect(btn.disabled).toBe(true);
    await submit(form);
    expect(mocks.SB.functions.invoke).toHaveBeenCalledTimes(1);
    answer({ data: null, error: answered(500, 'no') });
    await vi.waitFor(() => expect(btn.disabled).toBe(false));
    cancel.click();
    expect(isOpen()).toBe(false);
  });
});

describe('SettingsView — a delete that ends without a word', () => {
  const press = () => { type(els().input, 'DELETE'); els().form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); };

  it('gives the window back when no answer ever comes', async () => {
    mocks.SB.isReady = () => true;
    mocks.SB.functions = { invoke: vi.fn(() => new Promise(() => {})) };
    await mount();
    const { modal, btn, error, openBtn, cancel } = els();
    openBtn.click();
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      press();
      // The server's own limit is 150 seconds.
      await vi.advanceTimersByTimeAsync(160000);
      expect(btn.textContent).toBe('Deleting…');
      await vi.advanceTimersByTimeAsync(60000);
    } finally { vi.useRealTimers(); }
    expect(error.textContent).toBe('LaForge did not answer. Reload the page to see if your account is still there.');
    expect(btn.disabled).toBe(false);
    cancel.click();
    expect(modal.classList.contains('open')).toBe(false);
  });

  it('says why it failed on the page the person went to meanwhile', async () => {
    mocks.SB.isReady = () => true;
    let answer;
    mocks.SB.functions = { invoke: vi.fn(() => new Promise((r) => { answer = r; })) };
    await mount();
    press();
    document.body.innerHTML = '';
    answer({ data: null, error: answered(500, { error: "Couldn't delete your files. Your account is unchanged; try again." }) });
    await vi.waitFor(() => expect(mocks.Notify.send).toHaveBeenCalledTimes(1));
    expect(mocks.Notify.send.mock.calls[0][0]).toMatchObject({ title: 'Delete account', message: "Couldn't delete your files. Your account is unchanged; try again.", type: 'error' });
  });
});

describe('SettingsView — the Delete account window with the keyboard', () => {
  it('has the keyboard, and Escape shuts and empties it', async () => {
    await mount();
    const { modal, input, btn, openBtn } = els();
    openBtn.focus();
    openBtn.click();
    expect(modal.classList.contains('open')).toBe(true);
    expect(modal.querySelector('[role="dialog"]').contains(document.activeElement)).toBe(true);
    type(input, 'DELETE');
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(modal.classList.contains('open')).toBe(false);
    expect([input.value, btn.disabled]).toEqual(['', true]);
    expect(document.activeElement).toBe(openBtn);
  });

  it('reads out why it failed', async () => {
    await mount();
    expect(els().error.getAttribute('role')).toBe('alert');
    expect(els().input.getAttribute('aria-describedby')).toBe('delete-account-error');
  });
});
