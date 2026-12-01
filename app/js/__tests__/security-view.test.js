/**
 * Security shows only what La Forge really holds for the account: how you
 * sign in, the apps you connected, your own API keys (desktop), what Code may
 * do and where chats are kept. No sample threats, score or checklist.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

const mocks = installViewMocks();
loadModule('views/security.js');

const USER = {
  id: 'u1', email: 'founder@example.com', last_sign_in_at: '2026-11-30T18:00:00Z',
  app_metadata: { provider: 'google', providers: ['google'] },
};
const mount = (state) => mountView(SecurityView, { state });
const flush = () => new Promise((r) => setTimeout(r));

function stubOwnKeys(groups) {
  const g = new Map(groups);
  vi.stubGlobal('OwnKeys', {
    EVENT: 'nice:own-keys', available: () => true, groups: () => g,
    load: vi.fn(() => Promise.resolve(g)), openKeys: vi.fn(),
  });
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

  it('escapes the email', async () => {
    const { el } = await mount({ user: { ...USER, email: '<img src=x onerror=alert(1)>' }, mcp_connections: [] });
    expect(el.querySelector('#sec-signin img')).toBeNull();
  });

  it('signs out of every device after confirming', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true));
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

  it('stops listening once it is destroyed', async () => {
    const { el } = await mount({ user: USER, mcp_connections: [] });
    SecurityView.destroy();
    mocks.State.set('mcp_connections', [{ id: 'a', name: 'GitHub', status: 'connected' }]);
    expect(el.textContent).not.toContain('GitHub');
  });

  it('on the website, says own keys and Code live in the desktop app', async () => {
    const { el } = await mount({ user: USER, mcp_connections: [] });
    expect(el.querySelector('#sec-keys').textContent).toContain('Only in the desktop app');
    expect(el.querySelector('#sec-code')).toBeNull();
    expect(el.querySelector('#sec-data').textContent).toContain('saved in this browser');
  });

  it('in the desktop app, lists the providers with a key and opens API keys', async () => {
    stubOwnKeys([['anthropic', { label: 'Anthropic', models: [], error: null }], ['openai', { label: 'OpenAI', models: [], error: 'Invalid key' }]]);
    const { el } = await mount({ user: USER, mcp_connections: [] });
    const keys = el.querySelector('#sec-keys').textContent;
    expect(keys).toContain('Anthropic');
    expect(keys).toContain('The key no longer works: Invalid key');
    expect(el.querySelector('#sec-code')).toBeTruthy();
    el.querySelector('#sec-manage-keys').click();
    expect(OwnKeys.openKeys).toHaveBeenCalled();
  });

  it('exports data through DataIO', async () => {
    const { el } = await mount({ user: USER, mcp_connections: [] });
    el.querySelector('#sec-export').click();
    expect(DataIO.exportData).toHaveBeenCalled();
  });
});
