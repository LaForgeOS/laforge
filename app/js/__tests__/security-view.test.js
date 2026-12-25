/**
 * Security shows only what La Forge really holds for the account: how you
 * sign in, the apps you connected, your own API keys (desktop), what Code may
 * do and where chats are kept. No sample threats, score or checklist.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

const mocks = installViewMocks();
loadModule('views/security.js');

const USER = {
  id: 'u1', email: 'founder@example.com', last_sign_in_at: '2026-11-30T18:00:00Z',
  app_metadata: { provider: 'google', providers: ['google'] },
};
const mount = (state) => mountView(SecurityView, { state });
const flush = () => new Promise((r) => setTimeout(r));

function stubOwnKeys(groups, servers = []) {
  const g = new Map(groups);
  vi.stubGlobal('OwnKeys', {
    EVENT: 'nice:own-keys', available: () => true, groups: () => g,
    isCustom: (id) => servers.some(s => s.id === id), providerList: () => servers,
    load: vi.fn(() => Promise.resolve(g)), openKeys: vi.fn(), KEYS_ROUTE: '#/models?show=keys',
  });
  return g;
}

beforeEach(() => {
  window.location.hash = '#/security';
  vi.stubGlobal('NICE', { signOut: vi.fn().mockResolvedValue(undefined) });
  vi.stubGlobal('DataIO', { exportData: vi.fn() });
});
afterEach(() => {
  SecurityView.destroy();
  vi.unstubAllGlobals();
});

describe('SecurityView', () => {
  it('has no sample threats, score or checklist', async () => {
    const { el } = await mount({ user: USER, mcp_connections: [] });
    expect(el.textContent).not.toMatch(/203\.0\.113|Threat|Checklist|Posture|\/100/);
    expect(el.querySelector('input[type="checkbox"]')).toBeNull();
  });

  it('shows the account email, sign-in method and last sign-in', async () => {
    const { el } = await mount({ user: USER, mcp_connections: [] });
    const signin = el.querySelector('#sec-signin').textContent;
    expect(signin).toContain('founder@example.com');
    expect(signin).toContain('Signed in with Google');
    expect(signin).toContain('Last sign-in');
  });

  it('changes the password of someone who signs in with one, and nobody else\'s', async () => {
    const openPasswordChange = vi.fn();
    vi.stubGlobal('AuthModal', { openPasswordChange });
    const google = await mount({ user: USER, mcp_connections: [] });
    expect(google.el.querySelector('#sec-password')).toBeNull();
    const { el } = await mount({ user: { ...USER, app_metadata: { providers: ['google', 'email'] } }, mcp_connections: [] });
    el.querySelector('#sec-password').click();
    expect(openPasswordChange).toHaveBeenCalledWith('founder@example.com', expect.any(Function));
    // The rows were drawn again meanwhile: the keyboard is on the new button.
    openPasswordChange.mock.calls[0][1]();
    expect(document.activeElement.id).toBe('sec-password');
  });

  it('escapes the email', async () => {
    const { el } = await mount({ user: { ...USER, email: '<img src=x onerror=alert(1)>' }, mcp_connections: [] });
    expect(el.querySelector('#sec-signin img')).toBeNull();
  });

  it('signs out of every device after confirming', async () => {
    vi.stubGlobal('Confirm', { ask: vi.fn(async () => true) });
    const { el } = await mount({ user: USER, mcp_connections: [] });
    el.querySelector('#sec-signout-everywhere').click();
    await flush();
    expect(NICE.signOut).toHaveBeenCalledWith({ scope: 'global' });
  });

  it('asks a signed-out visitor to sign in and offers no sign-out or delete', async () => {
    const { el } = await mount({ user: null });
    expect(el.querySelector('#sec-signin').textContent).toContain('Not signed in');
    expect(el.querySelector('#sec-signout-everywhere')).toBeNull();
    expect(el.querySelector('#sec-data').textContent).not.toContain('Delete your account');
  });

  it('with sync off, says chats are kept in this browser for this account, and what sign-in does to signed-out ones', async () => {
    vi.stubGlobal('ChatSync', { enabled: () => false });
    let { el } = await mount({ user: USER, mcp_connections: [] });
    let data = el.querySelector('#sec-data').textContent;
    expect(data).toContain('Chats stay in this browser');
    expect(data).toContain('saved in this browser only, under this account');
    expect(data).toContain('your other devices don\'t have them');
    expect(data).not.toContain('on this device');
    SecurityView.destroy();
    ({ el } = await mount({ user: null }));
    data = el.querySelector('#sec-data').textContent;
    expect(data).toContain('When you sign in, they move to that account.');
    expect(data).not.toContain('turn on sync');
  });

  it('lists connected apps and marks a broken one', async () => {
    const { el } = await mount({ user: USER, mcp_connections: [
      { id: 'a', name: 'GitHub', status: 'connected', created_at: '2026-11-01T00:00:00Z' },
      { id: 'b', name: 'Slack', status: 'error' },
    ] });
    const rows = el.querySelectorAll('#sec-connections .settings-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('GitHub');
    expect(rows[0].querySelector('.dot-g')).toBeTruthy();
    expect(rows[1].textContent).toContain('Stopped working');
    expect(rows[1].querySelector('.dot-r')).toBeTruthy();
  });

  it('repaints when the connections arrive', async () => {
    const { el } = await mount({ user: USER });
    expect(el.querySelector('#sec-connections').textContent).toContain('Loading');
    mocks.State.set('mcp_connections', []);
    expect(el.querySelector('#sec-connections').textContent).toContain('No apps connected');
  });

  it('says when the connections could not be read, with a way to try again', async () => {
    let waits = false;
    const tryAgain = vi.fn(() => { waits = false; });
    vi.stubGlobal('McpBridge', { failed: () => waits, tryAgain, FAILED: 'nice:connections-failed' });
    const { el } = await mount({ user: USER });
    document.body.append(el);
    const apps = () => el.querySelector('[data-body="connections"]').textContent.replace(/\s+/g, ' ').trim();
    const fail = () => { waits = true; document.dispatchEvent(new CustomEvent('nice:connections-failed')); };
    expect(apps()).toBe('Loading your connections…');
    fail();
    expect(apps()).toBe('Your connections did not load Try again');
    expect(document.activeElement.id).not.toBe('sec-apps-again'); // comes by itself: takes no focus
    el.querySelector('#sec-apps-again').focus();
    fail(); // a try of its own, meanwhile
    expect(document.activeElement.id).toBe('sec-apps-again');
    el.querySelector('#sec-apps-again').click();
    expect(tryAgain).toHaveBeenCalledTimes(1);
    expect(apps()).toBe('Loading your connections…');
    fail();
    expect(document.activeElement.id).toBe('sec-apps-again');
    mocks.State.set('mcp_connections', []);
    expect(apps()).toContain('No apps connected');
    el.remove();
  });

  it('does not say the chats are in the account while the newest are not', async () => {
    let behind = 'Your newest chats are only on this device. The last copy was 2 hours ago, and La Forge keeps trying.';
    vi.stubGlobal('ChatSync', { enabled: () => true, behind: () => behind, EVENT: 'nice:chat-synced' });
    const { el } = await mount({ user: USER, mcp_connections: [] });
    const data = () => el.querySelector('#sec-data').textContent;
    expect(data()).toContain(behind);
    expect(data()).not.toContain('saved in this browser and in your account');
    behind = '';
    document.dispatchEvent(new CustomEvent('nice:chat-synced'));
    expect(data()).toContain('saved in this browser and in your account');
  });

  it('stops listening once it is destroyed', async () => {
    const { el } = await mount({ user: USER, mcp_connections: [] });
    SecurityView.destroy();
    mocks.State.set('mcp_connections', [{ id: 'a', name: 'GitHub', status: 'connected' }]);
    expect(el.textContent).not.toContain('GitHub');
  });

  it('calls the phone app an app, not a browser', async () => {
    vi.stubGlobal('NativeApp', { isApp: () => true });
    const { el } = await mount({ user: USER, mcp_connections: [] });
    const data = el.querySelector('#sec-data').textContent;
    expect(data).toContain('saved in this app');
    expect(data).not.toContain('browser');
  });

  it('on the website, says own keys and Code live in the desktop app', async () => {
    const { el } = await mount({ user: USER, mcp_connections: [] });
    expect(el.querySelector('#sec-keys').textContent).toContain('Only in the desktop app');
    expect(el.querySelector('#sec-code')).toBeNull();
    expect(el.querySelector('#sec-data').textContent).toContain('saved in this browser');
  });

  it('in the desktop app, lists the providers with a key and links to Models › Keys', async () => {
    stubOwnKeys([['anthropic', { label: 'Anthropic', models: [], error: null }], ['openai', { label: 'OpenAI', models: [], error: 'Invalid key' }]]);
    const { el } = await mount({ user: USER, mcp_connections: [] });
    await flush();
    const keys = el.querySelector('#sec-keys').textContent;
    expect(keys).toContain('Anthropic');
    expect(keys).toContain('The key no longer works: Invalid key');
    expect(el.querySelector('#sec-code')).toBeTruthy();
    const link = [...el.querySelectorAll('#sec-keys a')].find(a => a.textContent === 'Manage API keys');
    expect(link.getAttribute('href')).toBe('#/models?show=keys');
  });

  it('lists a server the user added by what is saved for it, not as a key', async () => {
    stubOwnKeys(
      [['cabc12345', { label: 'Ollama', models: [], error: null }], ['c0000beef', { label: 'Gateway', models: [], error: 'Could not reach Gateway: ENOTFOUND' }]],
      [{ id: 'cabc12345', label: 'Ollama', custom: true, keyed: false }, { id: 'c0000beef', label: 'Gateway', custom: true, keyed: true }],
    );
    const { el } = await mount({ user: USER, mcp_connections: [] });
    await flush();
    const keys = el.querySelector('#sec-keys').textContent;
    expect(keys).toContain('Your server. No key saved.');
    expect(keys).toContain('Could not reach Gateway: ENOTFOUND. Its key is saved on this computer.');
    expect(keys).not.toContain('Key saved on this computer.');
  });

  it('says it is checking keys until they have loaded, not that there are none', async () => {
    stubOwnKeys([]);
    let finish;
    OwnKeys.load = vi.fn(() => new Promise((r) => { finish = r; }));
    const { el } = await mount({ user: USER, mcp_connections: [] });
    expect(el.querySelector('#sec-keys').textContent).toContain('Checking your keys');
    finish(new Map());
    await flush();
    expect(el.querySelector('#sec-keys').textContent).toContain('No keys saved');
  });

  it('keeps the Manage API keys button the same element when keys or the account change', async () => {
    const g = stubOwnKeys([]);
    const { el } = await mount({ user: USER, mcp_connections: [] });
    await flush();
    const btn = el.querySelector('#sec-manage-keys');
    g.set('anthropic', { label: 'Anthropic', models: [], error: null });
    document.dispatchEvent(new CustomEvent(OwnKeys.EVENT, { detail: { kind: 'keys' } }));
    mocks.State.set('user', { ...USER });
    mocks.State.set('mcp_connections', [{ id: 'a', name: 'GitHub', status: 'connected' }]);
    expect(el.querySelector('#sec-manage-keys')).toBe(btn);
    expect(el.querySelector('#sec-keys').textContent).toContain('Anthropic');
  });

  it('stops listening for key changes once it is destroyed', async () => {
    const g = stubOwnKeys([]);
    const { el } = await mount({ user: USER, mcp_connections: [] });
    await flush();
    SecurityView.destroy();
    g.set('anthropic', { label: 'Anthropic', models: [], error: null });
    document.dispatchEvent(new CustomEvent(OwnKeys.EVENT, { detail: { kind: 'keys' } }));
    expect(el.textContent).not.toContain('Anthropic');
  });

  it('escapes connection names and provider errors', async () => {
    stubOwnKeys([['openai', { label: 'OpenAI', models: [], error: '<img src=x onerror=alert(2)>' }]]);
    const { el } = await mount({ user: USER, mcp_connections: [{ id: 'a', name: '<img src=x onerror=alert(1)>', status: 'connected' }] });
    await flush();
    expect(el.querySelector('img')).toBeNull();
  });

  it('does not promise Code asks before reading pages', async () => {
    stubOwnKeys([]);
    const { el } = await mount({ user: USER, mcp_connections: [] });
    const code = el.querySelector('#sec-code').textContent;
    expect(code).toContain('reads the pages in its browser');
  });

  it('calls the permission modes what Code\'s own menu calls them', async () => {
    stubOwnKeys([]);
    const { el } = await mount({ user: USER, mcp_connections: [] });
    const code = el.querySelector('#sec-code').textContent;
    const menu = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../views/code.js'), 'utf8');
    for (const [name, said] of [['Full access', 'Full access covers everything.'], ['Ask first', 'go back to Ask first when']]) {
      expect(menu).toContain(`label: '${name}'`);
      expect(code).toContain(said);
    }
  });

  it('turns the sign-out button back on and says why when it fails', async () => {
    vi.stubGlobal('Confirm', { ask: vi.fn(async () => true) });
    NICE.signOut.mockRejectedValueOnce(new Error('Network down'));
    const { el } = await mount({ user: USER, mcp_connections: [] });
    const btn = el.querySelector('#sec-signout-everywhere');
    btn.click();
    await flush();
    expect(btn.disabled).toBe(false);
    expect(mocks.Notify.send).toHaveBeenCalledWith(expect.objectContaining({ message: 'Network down', type: 'error' }));
  });

  it('two-step sign-in: offers to turn it on when off', async () => {
    vi.stubGlobal('TwoStep', { EVENT: 'nice:two-step', factor: vi.fn(async () => null), openSetup: vi.fn(async () => {}), turnOff: vi.fn() });
    const { el } = await mount({ user: USER, mcp_connections: [] });
    await flush();
    const btn = el.querySelector('#sec-two-step-btn');
    expect(el.querySelector('#sec-two-step').textContent).toContain('Off');
    expect(btn.textContent).toBe('Turn on');
    btn.click();
    await flush();
    expect(TwoStep.openSetup).toHaveBeenCalled();
  });

  it('two-step sign-in: shows it on and turns it off after confirming', async () => {
    vi.stubGlobal('Confirm', { ask: vi.fn(async () => true) });
    vi.stubGlobal('TwoStep', { EVENT: 'nice:two-step', factor: vi.fn(async () => ({ id: 'f1', created_at: '2026-12-01T00:00:00Z' })), openSetup: vi.fn(), turnOff: vi.fn(async () => {}) });
    const { el } = await mount({ user: USER, mcp_connections: [] });
    await flush();
    expect(el.querySelector('#sec-two-step .dot-g')).toBeTruthy();
    el.querySelector('#sec-two-step-btn').click();
    await flush();
    expect(TwoStep.turnOff).toHaveBeenCalledWith('f1');
  });

  it('two-step sign-in: rechecks when it changes, and says so when it cannot check', async () => {
    let on = false;
    vi.stubGlobal('TwoStep', { EVENT: 'nice:two-step', factor: vi.fn(async () => (on ? { id: 'f1' } : null)), openSetup: vi.fn(), turnOff: vi.fn() });
    const { el } = await mount({ user: USER, mcp_connections: [] });
    await flush();
    on = true;
    document.dispatchEvent(new CustomEvent('nice:two-step'));
    await flush();
    expect(el.querySelector('#sec-two-step-btn').textContent).toBe('Turn off');
    TwoStep.factor.mockRejectedValueOnce(new Error('offline'));
    document.dispatchEvent(new CustomEvent('nice:two-step'));
    await flush();
    expect(el.querySelector('#sec-two-step').textContent).toContain('Could not check');
  });

  it('recovery codes: shows how many are left and makes new ones after confirming', async () => {
    vi.stubGlobal('Confirm', { ask: vi.fn(async () => true) });
    vi.stubGlobal('TwoStep', {
      EVENT: 'nice:two-step', factor: vi.fn(async () => ({ id: 'f1' })), openSetup: vi.fn(), turnOff: vi.fn(),
      recoveryStatus: vi.fn(async () => ({ left: 2, total: 10 })), newCodes: vi.fn(async () => ['AAAA-BBBB-CCCC-DDDD']), showCodes: vi.fn(async () => {}),
    });
    const { el } = await mount({ user: USER, mcp_connections: [] });
    await flush(); await flush();
    const box = el.querySelector('#sec-two-step');
    expect(box.textContent).toContain('2 of 10 recovery codes left');
    expect(box.querySelector('.dot-a')).toBeTruthy();
    TwoStep.recoveryStatus.mockResolvedValueOnce({ left: 10, total: 10 });
    el.querySelector('#sec-codes-btn').click();
    await flush(); await flush();
    expect(Confirm.ask).toHaveBeenCalled();
    expect(TwoStep.showCodes).toHaveBeenCalledWith(['AAAA-BBBB-CCCC-DDDD']);
    expect(el.querySelector('#sec-two-step').textContent).toContain('10 of 10 recovery codes left');
  });

  it('recovery codes: offers to make them when there are none, without asking first', async () => {
    vi.stubGlobal('Confirm', { ask: vi.fn(async () => true) });
    vi.stubGlobal('TwoStep', {
      EVENT: 'nice:two-step', factor: vi.fn(async () => ({ id: 'f1' })), openSetup: vi.fn(), turnOff: vi.fn(),
      recoveryStatus: vi.fn(async () => ({ left: 0, total: 0 })), newCodes: vi.fn(async () => ['X']), showCodes: vi.fn(async () => {}),
    });
    const { el } = await mount({ user: USER, mcp_connections: [] });
    await flush(); await flush();
    const btn = el.querySelector('#sec-codes-btn');
    expect(btn.textContent).toBe('Make codes');
    btn.click();
    await flush();
    expect(Confirm.ask).not.toHaveBeenCalled();
    expect(TwoStep.newCodes).toHaveBeenCalled();
  });

  it('two-step sign-in: the keyboard stays on the button that was pressed, or the one in its place', async () => {
    let on = true;
    vi.stubGlobal('Confirm', { ask: vi.fn(async () => { document.activeElement.blur(); return true; }) }); // a button that is off loses it
    vi.stubGlobal('TwoStep', {
      EVENT: 'nice:two-step', factor: vi.fn(async () => (on ? { id: 'f1' } : null)), openSetup: vi.fn(),
      turnOff: vi.fn(async () => { on = false; document.dispatchEvent(new CustomEvent('nice:two-step')); }),
      recoveryStatus: vi.fn(async () => ({ left: 9, total: 10 })), newCodes: vi.fn(async () => ['X']), showCodes: vi.fn(async () => {}),
    });
    const { el } = await mount({ user: USER, mcp_connections: [] });
    await flush(); await flush();
    for (const [id, then] of [['sec-codes-btn', 'New codes'], ['sec-two-step-btn', 'Turn on']]) {
      const btn = el.querySelector('#' + id);
      btn.focus(); btn.click();
      await flush(); await flush();
      expect(document.activeElement).toBe(el.querySelector('#' + id));
      expect(document.activeElement).not.toBe(btn);
      expect(document.activeElement.textContent).toBe(then);
    }
  });

  it('recovery codes: a failed check says so and leaves two-step shown as on', async () => {
    vi.stubGlobal('TwoStep', {
      EVENT: 'nice:two-step', factor: vi.fn(async () => ({ id: 'f1' })), openSetup: vi.fn(), turnOff: vi.fn(),
      recoveryStatus: vi.fn(async () => { throw new Error('offline'); }),
    });
    const { el } = await mount({ user: USER, mcp_connections: [] });
    await flush(); await flush();
    const box = el.querySelector('#sec-two-step');
    expect(box.textContent).toContain('Could not check your recovery codes');
    expect(box.querySelector('#sec-two-step-btn').textContent).toBe('Turn off');
  });

  it('two-step sign-in: signed out, there is nothing to turn on', async () => {
    const { el } = await mount({ user: null });
    expect(el.querySelector('#sec-two-step-btn')).toBeNull();
  });

  it('exports data through DataIO', async () => {
    const { el } = await mount({ user: USER, mcp_connections: [] });
    el.querySelector('#sec-export').click();
    expect(DataIO.exportData).toHaveBeenCalled();
  });
});
