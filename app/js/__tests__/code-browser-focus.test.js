/**
 * Code's Browser tab and the keyboard, through the real Code view and the
 * real BrowserPanel: the agent opening its first page brings the tab up,
 * and must not take the keyboard from the message the user is writing.
 * The user going to the tab themselves still gets the address bar.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/browser-panel.js');
loadModule('lib/terminal-panel.js');
loadModule('lib/line-diff.js');
loadModule('lib/code-sessions.js');
loadModule('lib/confirm.js');
loadModule('lib/mode-menu.js');
loadModule('views/code.js');

const tick = () => new Promise(r => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 5; i++) await tick(); };

/* window.NiceDesktop.code and .browser, shaped like desktop/preload.js. */
function fakeCode() {
  let ws = null;
  return {
    openFolder: vi.fn(async () => (ws = { root: '/Users/me/project', name: 'project' })),
    workspace: vi.fn(async () => ws),
    list: vi.fn(async (dir) => ({ path: dir, entries: dir === '.' ? [{ name: 'a.js', type: 'file' }] : [], truncated: false })),
    read: vi.fn(async (p) => ({ path: p, content: 'x', totalLines: 1, startLine: 1, endLine: 1 })),
    run: vi.fn(async () => ({ id: 1, exitCode: 0, stdout: '', stderr: '', timedOut: false, killed: false })),
    kill: vi.fn(async () => true),
    cancel: vi.fn(async () => true),
    onRunData: vi.fn(() => () => {}),
  };
}
function fakeBrowser() {
  let st = null;
  const listeners = new Set();
  return {
    state: vi.fn(async () => st),
    place: vi.fn(async () => true),
    open: vi.fn(async () => st),
    back: vi.fn(async () => st), forward: vi.fn(async () => st), reload: vi.fn(async () => st), stop: vi.fn(async () => st),
    onState: vi.fn((fn) => { listeners.add(fn); return () => listeners.delete(fn); }),
  };
}

describe('Code\'s Browser tab and the keyboard', () => {
  let raf, el, opts;
  beforeEach(async () => {
    raf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
    globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
    CodeView._test.reset();
    localStorage.removeItem(Utils.KEYS.codeSessions);
    const code = fakeCode();
    window.NiceDesktop = { code, browser: fakeBrowser() };
    await code.openFolder();
    // A turn under way: the model has not answered yet.
    globalThis.AgentExecutor = { converse: vi.fn(() => ({ send: vi.fn(() => new Promise(() => {})) })) };
    ({ el } = await mountView(CodeView, { state: { user: { id: 'u1' } } }));
    await flush();
    el.querySelector('#code-input').value = 'go';
    el.querySelector('#code-prompt').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    opts = AgentExecutor.converse.mock.calls[0][1];
  });
  afterEach(() => {
    CodeView._test.reset();
    delete window.NiceDesktop;
    delete globalThis.AgentExecutor;
    globalThis.requestAnimationFrame = raf;
    delete globalThis.cancelAnimationFrame;
  });

  it('stays in the message the user is writing when the agent opens its first page', async () => {
    el.querySelector('#code-mode .mode-menu-item[data-value="full"]').click();
    const prompt = el.querySelector('#code-input');
    prompt.focus();
    prompt.value = 'and then';
    expect(el.querySelector('#code-browser-url')).toBeNull();
    await expect(opts.onApprovalNeeded({ tool: 'browser_open', input: { url: 'localhost:3000' } })).resolves.toBe(true);
    await flush();
    // The Browser tab came up, with no page in it yet.
    expect(el.querySelector('#code-browser-url')).not.toBeNull();
    expect(el.querySelector('#code-browser-empty').textContent).toContain('Nothing is open');
    expect(document.activeElement).toBe(prompt);
  });

  it('goes to the address bar when the user picks the Browser tab with no page open', async () => {
    const tab = el.querySelector('#code-tab-browser');
    // A click on a button puts the keyboard on it.
    tab.focus();
    tab.click();
    await flush();
    expect(document.activeElement).toBe(el.querySelector('#code-browser-url'));
  });

  // views/code.js says who asked for the tab: _renderPanel(enter) hands
  // `enter` to _renderBrowser, which passes `focus: !!enter` to
  // BrowserPanel.mount.
  it('goes to the address bar when the Browser tab\'s key is pressed from the prompt box', async () => {
    const prompt = el.querySelector('#code-input');
    prompt.focus();
    prompt.value = 'half a thought';
    const mac = /Mac/i.test(navigator.platform || '');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'B', shiftKey: true, metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true }));
    await flush();
    expect(el.querySelector('#code-browser-url')).not.toBeNull();
    expect(document.activeElement).toBe(el.querySelector('#code-browser-url'));
  });

  it('stays out of the address bar when the agent opens its first page while the user types in the Terminal tab', async () => {
    el.querySelector('#code-mode .mode-menu-item[data-value="full"]').click();
    el.querySelector('#code-tab-terminal').click();
    await flush();
    const term = el.querySelector('#code-term-input');
    term.focus();
    term.value = 'npm run';
    expect(document.activeElement).toBe(term);
    await expect(opts.onApprovalNeeded({ tool: 'browser_open', input: { url: 'localhost:3000' } })).resolves.toBe(true);
    await flush();
    // The Browser tab took the terminal's place; what the user types next
    // must not land in its address bar.
    expect(el.querySelector('#code-browser-url')).not.toBeNull();
    expect(document.activeElement).not.toBe(el.querySelector('#code-browser-url'));
  });
});
