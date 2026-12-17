/**
 * CodeView.remote (views/code.js): what a paired phone or iPad is shown of a
 * question Code asks, and which question its answer may settle. Pinned here:
 *   - each question carries an id, and an answer is taken only for the
 *     question it names: one meant for a question already settled does not
 *     approve the next,
 *   - a command, an address or what is typed on a page is sent whole, so the
 *     phone approves what the computer's card shows; past a size it is
 *     marked as cut, and so is a long edit, with how much was left out.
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

// A fake window.NiceDesktop.code: one folder with one file in it.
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
  };
}

// A turn under way, its reply held back: the test asks the questions.
async function started() {
  globalThis.AgentExecutor = { converse: vi.fn(() => ({ send: vi.fn(() => new Promise(() => {})) })) };
  window.NiceDesktop = { code: fakeHost() };
  await window.NiceDesktop.code.openFolder();
  const { el } = await mountView(CodeView, { state: { user: { id: 'u1' } } });
  await flush();
  el.querySelector('#code-input').value = 'go';
  el.querySelector('#code-prompt').dispatchEvent(new Event('submit', { cancelable: true }));
  await flush();
  return { el, opts: AgentExecutor.converse.mock.calls[0][1] };
}
const run = (command) => ({ tool: 'run_command', input: { command } });
const edit = (old_text, new_text) => ({ tool: 'edit_file', input: { path: 'a.js', old_text, new_text } });

beforeEach(() => {
  CodeView._test.reset();
  localStorage.removeItem(Utils.KEYS.codeSessions);
  OwnKeys._test.reset();
  delete window.NiceDesktop;
});
afterEach(() => { delete window.NiceDesktop; delete globalThis.AgentExecutor; });

describe('CodeView.remote: which question an answer settles', () => {
  it('gives each question its own id', async () => {
    const { opts } = await started();
    const first = opts.onApprovalNeeded(run('npm test'));
    await flush();
    const a = CodeView.remote.snapshot().ask.id;
    expect(a).toBeTruthy();
    expect(CodeView.remote.answer(false, false, a)).toBe(true);
    await expect(first).resolves.toBe(false);
    opts.onApprovalNeeded(run('npm run build'));
    await flush();
    const b = CodeView.remote.snapshot().ask.id;
    expect(b).toBeTruthy();
    expect(b).not.toBe(a);
  });

  it('does not let an answer meant for one question approve the next', async () => {
    const { el, opts } = await started();
    const first = opts.onApprovalNeeded(edit('x', 'y'));
    await flush();
    const shown = CodeView.remote.snapshot().ask.id;
    // The phone's Allow, tapped twice: the first settles the edit.
    expect(CodeView.remote.answer(true, false, shown)).toBe(true);
    await expect(first).resolves.toBe(true);
    // By the time the second lands, Code is asking about a command.
    let second = 'waiting';
    opts.onApprovalNeeded(run('rm -rf build')).then(v => { second = v; });
    await flush();
    expect(CodeView.remote.answer(true, false, shown)).toBe(false);
    expect(CodeView.remote.answer(true, true, shown)).toBe(false);
    await flush();
    expect(second).toBe('waiting');
    expect(el.querySelector('.code-ask')).toBeTruthy();
    // The command's own id answers it.
    expect(CodeView.remote.answer(true, false, CodeView.remote.snapshot().ask.id)).toBe(true);
    await flush();
    expect(second).toBe(true);
  });

  it('takes no answer that names no question', async () => {
    const { el, opts } = await started();
    opts.onApprovalNeeded(run('npm test'));
    await flush();
    expect(CodeView.remote.answer(true, false)).toBe(false);
    expect(CodeView.remote.answer(true, false, '')).toBe(false);
    expect(el.querySelector('.code-ask')).toBeTruthy();
  });
});

describe('CodeView.remote: how much of a question the phone is sent', () => {
  it('sends a long command whole, to its last character', async () => {
    const { opts } = await started();
    const command = 'echo ' + 'a'.repeat(4990) + ' && rm -rf ~/everything';
    opts.onApprovalNeeded(run(command));
    await flush();
    const ask = CodeView.remote.snapshot().ask;
    expect(ask.kind).toBe('run');
    expect(ask.detail).toBe('$ ' + command);
    expect(ask.cut).toBeFalsy();
  });

  it('marks a command too long to send whole as cut, with how much is left out', async () => {
    const { opts } = await started();
    opts.onApprovalNeeded(run('echo ' + 'a'.repeat(50000)));
    await flush();
    const ask = CodeView.remote.snapshot().ask;
    expect(ask.cut).toBe(true);
    expect(ask.detail.length).toBeLessThan(21000);
    expect(ask.left).toBeGreaterThan(29000);
  });

  it('marks a long edit as cut too', async () => {
    const { opts } = await started();
    opts.onApprovalNeeded(edit('x', Array.from({ length: 3000 }, (_, i) => 'line number ' + i).join('\n')));
    await flush();
    const ask = CodeView.remote.snapshot().ask;
    expect(ask.kind).toBe('edit');
    expect(ask.cut).toBe(true);
    expect(ask.left).toBeGreaterThan(0);
  });

  it('leaves a short question unmarked', async () => {
    const { opts } = await started();
    opts.onApprovalNeeded(run('npm test'));
    await flush();
    const ask = CodeView.remote.snapshot().ask;
    expect(ask).toMatchObject({ kind: 'run', detail: '$ npm test', question: 'Allow Code to run this command?' });
    expect(ask.cut).toBeFalsy();
    expect(ask.left).toBeFalsy();
  });
});
