/**
 * Code and the idle sign-out (views/code.js, lib/idle-timeout.js). Pinned:
 *   - a turn at work holds the sign-out off, and lets go when it ends,
 *   - a question waiting for the user lets go, so a device left alone with
 *     one still signs out; answering it holds again,
 *   - the desktop app hears when a turn starts and ends (views/code.js), so
 *     it can ask before it quits in the middle of one.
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

function fakeHost() {
  const ws = { root: '/Users/me/project', name: 'project' };
  return {
    openFolder: vi.fn(async () => ws),
    workspace: vi.fn(async () => ws),
    list: vi.fn(async (dir) => ({ path: dir, entries: [{ name: 'a.js', type: 'file' }], truncated: false })),
    read: vi.fn(async (p) => ({ path: p, content: 'x', totalLines: 1, startLine: 1, endLine: 1 })),
    run: vi.fn(async () => ({ id: 7, exitCode: 0, stdout: '', stderr: '', timedOut: false, killed: false })),
    kill: vi.fn(async () => true),
    cancel: vi.fn(async () => true),
    onRunData: vi.fn(() => () => {}),
    working: vi.fn(async () => true),
  };
}

let held;   // how many holds are taken and not let go
beforeEach(() => {
  CodeView._test.reset();
  localStorage.removeItem(Utils.KEYS.codeSessions);
  OwnKeys._test.reset();
  delete window.NiceDesktop;
  held = 0;
  globalThis.IdleTimeout = {
    hold: vi.fn(() => { held++; let done = false; return () => { if (!done) { done = true; held--; } }; }),
    use: vi.fn(),
  };
});
afterEach(() => { delete window.NiceDesktop; delete globalThis.AgentExecutor; delete globalThis.IdleTimeout; });

async function started() {
  let finish;
  globalThis.AgentExecutor = { converse: vi.fn(() => ({ send: vi.fn(() => new Promise(r => { finish = r; })) })) };
  window.NiceDesktop = { code: fakeHost() };
  await window.NiceDesktop.code.openFolder();
  const { el } = await mountView(CodeView, { state: { user: { id: 'u1' } } });
  await flush();
  expect(held).toBe(0);
  el.querySelector('#code-input').value = 'go';
  el.querySelector('#code-prompt').dispatchEvent(new Event('submit', { cancelable: true }));
  await flush();
  return { el, opts: AgentExecutor.converse.mock.calls[0][1], finish: (v) => finish(v) };
}

describe('Code and the idle sign-out', () => {
  it('holds it off while a turn works, and lets go when the turn ends', async () => {
    const { finish } = await started();
    expect(held).toBe(1);
    finish({ text: 'done' });
    await flush();
    expect(held).toBe(0);
  });

  it('lets go while a question waits for the user, and holds again once it is answered', async () => {
    const { opts } = await started();
    expect(held).toBe(1);
    const asked = opts.onApprovalNeeded({ tool: 'run_command', input: { command: 'npm test' } });
    await flush();
    expect(held).toBe(0);
    const id = CodeView.remote.snapshot().ask.id;
    expect(CodeView.remote.answer(false, false, id)).toBe(true);
    await expect(asked).resolves.toBe(false);
    expect(held).toBe(1);
  });

  it('tells the desktop app while a turn is under way, a question of its own included', async () => {
    const { opts, finish } = await started();
    const { working } = window.NiceDesktop.code;
    expect(working.mock.calls).toEqual([[true]]);
    opts.onApprovalNeeded({ tool: 'run_command', input: { command: 'npm test' } });
    await flush();
    expect(working.mock.calls).toEqual([[true]]);
    CodeView.remote.answer(false, false, CodeView.remote.snapshot().ask.id);
    finish({ text: 'done' });
    await flush();
    expect(working.mock.calls).toEqual([[true], [false]]);
  });
});
