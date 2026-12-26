import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

installViewMocks();
for (const lib of ['browser-panel', 'terminal-panel', 'line-diff', 'code-sessions', 'confirm', 'mode-menu',
  'code-git', 'code-results', 'code-checks', 'code-panels']) loadModule('lib/' + lib + '.js');
loadModule('views/code.js');

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const q = selector => document.querySelector(selector);
const tab = kind => q('#code-tab-' + kind).click();
const approve = () => q('[data-answer="yes"]').click();
const enter = (selector, text) => {
  const input = q(selector);
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
function check(kind, command) {
  tab(kind);
  enter('#code-' + kind + '-command', command);
  q('#code-' + kind + '-run').click();
}
function terminal(command) {
  tab('terminal');
  enter('#code-term-input', command);
  q('#code-term-form').dispatchEvent(new Event('submit', { cancelable: true }));
}
function pauseRun() {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  host.run.mockReturnValueOnce(pending);
  return finish;
}

const workspace = { root: '/work/project', name: 'project' };
const failure = {
  exitCode: 1,
  stdout: '✓ adds (4 ms)\n× divides 1ms\nTests  1 failed | 1 passed (2)',
  stderr: 'src/main.ts(2,3): error TS2304: Missing <img src=x>',
};
let host;
beforeEach(async () => {
  CodeView._test.reset();
  OwnKeys._test.reset();
  sessionStorage.clear();
  const listeners = new Set();
  host = {
    workspace: vi.fn(async () => workspace),
    openFolder: vi.fn(async () => null),
    onRunData(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    emit(data) { listeners.forEach(fn => fn(data)); },
    list: vi.fn(async path => ({ path, entries: ['package.json', 'pnpm-lock.yaml'].map(name => ({ name, type: 'file' })) })),
    read: vi.fn(async path => {
      const content = path === 'package.json'
        ? JSON.stringify({ scripts: { test: 'echo untrusted', lint: 'echo untrusted' } }) : 'first\nbroken\nlast';
      const totalLines = content.split('\n').length;
      return { path, content, startLine: 1, endLine: totalLines, totalLines };
    }),
    run: vi.fn(async () => ({ exitCode: 0, stdout: '', stderr: '' })),
    kill: vi.fn(async () => true),
    cancel: vi.fn(async () => true),
    flush: vi.fn(async () => true),
  };
  window.NiceDesktop = { code: host };
  await mountView(CodeView, { state: { user: { id: 'unit' } } });
  await tick();
});
afterEach(() => {
  q('[data-answer="no"]')?.click();
  CodeView.destroy();
  CodeView._test.reset();
  delete window.NiceDesktop;
});

describe('Desktop project commands', () => {
  it('suggests known scripts without running them and requires explicit approval of the folder and command', async () => {
    tab('git');
    tab('diagnostics');
    await tick();
    expect(q('#code-diagnostics-command').value).toBe('pnpm run lint');
    tab('tests');
    await tick();
    expect(q('#code-tests-command').value).toBe('pnpm test');
    expect(host.run).not.toHaveBeenCalled();
    q('#code-tests-run').click();
    expect(q('#confirm-msg').textContent).toContain(workspace.root);
    expect(q('#confirm-msg').textContent).toContain('pnpm test');
    expect(document.activeElement).toBe(q('[data-answer="no"]'));
    q('[data-answer="no"]').click();
    await tick();
    expect(host.run).not.toHaveBeenCalled();
    q('#code-tests-run').click();
    approve();
    await tick();
    expect(host.run).toHaveBeenCalledExactlyOnceWith('pnpm test', expect.objectContaining({ tag: expect.any(String) }));
  });

  it('rejects hidden controls and refuses approval if the workspace changed while the prompt was open', async () => {
    check('diagnostics', 'npm run lint\u202e');
    expect(q('.code-check-error').textContent).toContain('control characters');
    expect(q('.confirm-overlay')).toBeNull();
    check('diagnostics', 'tsc --noEmit');
    host.workspace.mockResolvedValueOnce({ root: '/work/another' });
    approve();
    await tick();
    expect(q('#code-diagnostics-command').value).toBe('tsc --noEmit');
    expect(q('.code-check-error').textContent).toContain('workspace changed');
    expect(host.run).not.toHaveBeenCalled();
  });

  it('blocks competing jobs and folder changes and stops a late process by tag and then by id', async () => {
    const finish = pauseRun();
    check('tests', 'node --test');
    approve();
    await tick();
    const { tag } = host.run.mock.calls[0][1];
    host.emit({ tag: 'another', stream: 'stdout', data: 'unrelated' });
    host.emit({ tag, stream: 'stdout', data: 'testing' });
    expect(q('.code-check-log').textContent).toBe('testing');
    check('diagnostics', 'npm run lint');
    await tick();
    expect(q('.code-check-error').textContent).toContain('Wait for the current task');
    terminal('other command');
    expect(q('#code-term-out').textContent).toContain('Wait for the project command');
    await CodeView.openFolder();
    expect(host.openFolder).not.toHaveBeenCalled();
    CodeView.openChat();
    expect(q('.code-job').hidden).toBe(false);
    expect(host.run).toHaveBeenCalledTimes(1);
    q('#code-job-stop').click();
    expect(host.cancel).toHaveBeenCalledWith(tag);
    expect(q('#code-job-stop').disabled).toBe(true);
    host.emit({ tag, stream: 'start', id: 42 });
    expect(host.kill).toHaveBeenCalledWith(42);
    finish({ exitCode: 0 });
    await tick();
    tab('tests');
    expect(q('.code-check-summary').textContent).toContain('Stopped');
    expect(q('.code-job').hidden).toBe(true);
    expect(q('#code-tests-run').disabled).toBe(false);
  });
});

describe('Project results in Code', () => {
  it('filters diagnostics from a check and does not add links outside the folder', async () => {
    host.run.mockResolvedValueOnce({ exitCode: 1, stderr: [
      'lib/a.c:11: warning: unused variable',
      'lib/b.c:2:3: error: missing declaration',
      '/other/project.c:3:4: error: outside',
    ].join('\n') });
    check('diagnostics', 'make check');
    approve();
    await tick();
    expect(document.querySelectorAll('.code-check-path')).toHaveLength(2);
    expect(q('.code-check-log').textContent).toContain('outside');
    q('.code-check-group button').click();
    expect(q('.code-check-row[data-status="warning"]').hidden).toBe(true);
    expect(q('.code-check-row[data-status="error"]').hidden).toBe(false);
    tab('tests');
    expect(q('.code-check-empty').textContent).toContain('No test run yet');
  });

  it('filters failures, opens the reported line and adds a diagnostic to the existing draft as text', async () => {
    host.run.mockResolvedValueOnce(failure);
    check('tests', 'pnpm test');
    approve();
    await tick();
    expect(q('.code-check-summary').textContent).toContain('Failed · exit 1');
    expect(q('.code-check-counts').textContent).toContain('1 failed');
    q('.code-check-group button').click();
    expect(q('.code-check-row[data-status="passed"]').hidden).toBe(true);
    expect(q('.code-check-row[data-status="failed"]').hidden).toBe(false);
    q('.code-check-issues').click();
    await tick();
    expect(q('.code-check-row img')).toBeNull();
    expect(q('.code-check-path').textContent).toBe('src/main.ts:2:3');
    enter('#code-input', 'Please explain');
    q('.code-check-add').click();
    expect(q('#code-input').value).toMatch(/^Please explain[\s\S]+src\/main\.ts:2:3.*TS2304.*Missing <img src=x>/);
    q('.code-check-path').click();
    await tick();
    expect(q('.code-file-path').textContent).toContain('src/main.ts');
    expect(q('.code-file-target').textContent).toBe('broken');
    tab('diagnostics');
    q('.code-check-clear').click();
    expect(q('.code-check-row')).toBeNull();
    tab('tests');
    expect(q('.code-check-issues')).toBeNull();
    expect(q('.code-check-counts').textContent).toContain('1 failed');
    expect(host.run).toHaveBeenCalledTimes(1);
  });

  it('displays results from a Code command without executing it again', async () => {
    const converse = vi.fn(() => ({ send: async () => ({ reply: 'Done.' }) }));
    const saved = globalThis.AgentExecutor;
    try {
      globalThis.AgentExecutor = { converse };
      enter('#code-input', 'Run the unit tests.');
      q('#code-send').click();
      await tick();
      const { onStep } = converse.mock.calls[0][1];
      onStep({ action: 'run_command', actionInput: { command: 'npm test' }, observation: JSON.stringify(failure) });
      tab('tests');
      expect(q('.code-check-summary').textContent).toContain('Code');
      expect(q('.code-check-counts').textContent).toContain('1 failed');
      tab('diagnostics');
      expect(q('.code-check-path').textContent).toBe('src/main.ts:2:3');
      expect(host.run).not.toHaveBeenCalled();
    } finally {
      if (saved === undefined) delete globalThis.AgentExecutor;
      else globalThis.AgentExecutor = saved;
    }
  });

  it('opens a distant error in a bounded page and shows the original line number', async () => {
    host.run.mockResolvedValueOnce({ exitCode: 1, stderr: 'big.c:25000:4: error: undefined symbol' });
    check('diagnostics', 'clang -fsyntax-only big.c');
    approve();
    await tick();
    host.read.mockResolvedValueOnce({
      content: 'ok\n'.repeat(999) + 'missing();', startLine: 24001, endLine: 25000, totalLines: 25000,
    });
    q('.code-check-path').click();
    await tick();
    expect(host.read).toHaveBeenCalledWith('big.c', { offset: 24000, limit: 2000 });
    expect(q('.code-file-target').textContent).toBe('missing();');
    expect(q('.code-file-nums').textContent).toMatch(/25000$/);
    q('#code-file-start').click();
    await tick();
    expect(q('.code-file-nums').textContent).toMatch(/^1\n/);
    expect(q('.code-file-target')).toBeNull();
  });

  it('distinguishes incomplete output, failing tests with exit zero and command errors', async () => {
    host.run.mockResolvedValueOnce({ timedOut: true, stdoutTruncated: true, stdout: 'partial' })
      .mockResolvedValueOnce({ ...failure, exitCode: 0 }).mockRejectedValueOnce(new Error('Shell unavailable'));
    check('tests', 'pnpm test');
    approve();
    await tick();
    expect(q('.code-check-summary').textContent).toContain('Timed out');
    expect(q('.code-check-summary').textContent).toContain('No complete test totals');
    expect(q('.code-check-summary').textContent).toContain('shortened');
    q('#code-tests-run').click();
    approve();
    await tick();
    expect(q('.code-check-summary').textContent).toContain('Failures reported · exit 0');
    check('diagnostics', 'tsc --noEmit');
    approve();
    await tick();
    expect(q('.code-check-summary').textContent).toContain('Command error');
    expect(q('.code-check-log').textContent).toContain('Shell unavailable');
    expect(q('#code-diagnostics-run').disabled).toBe(false);
  });

  it.each(['tests', 'diagnostics'])('reuses Terminal output and clears it with %s open during a branch switch', async kind => {
    host.run.mockResolvedValueOnce(failure);
    terminal('pnpm test');
    await tick();
    tab('tests');
    expect(q('.code-check-summary').textContent).toContain('Terminal');
    expect(host.run).toHaveBeenCalledTimes(1);
    tab('git');
    const status = '# branch.oid ' + 'a'.repeat(40) + '\0# branch.head ';
    host.run.mockResolvedValueOnce({ exitCode: 0, stdout: status + 'main\0* main\n  feature\n' });
    q('#code-git-refresh').click();
    expect(host.run).toHaveBeenCalledTimes(1);
    approve();
    await tick();
    const select = q('#code-git-branches');
    select.value = 'feature';
    select.dispatchEvent(new Event('change'));
    const finish = pauseRun();
    q('#code-git-switch').click();
    expect(q('#confirm-msg').textContent).toContain('feature');
    expect(host.run).toHaveBeenCalledTimes(2);
    approve();
    await tick();
    expect(q('#code-job-stop').hidden).toBe(true);
    tab(kind);
    expect(q('.code-check-row')).not.toBeNull();
    finish({ exitCode: 0, stdout: 'LAFORGE_BRANCH_CHANGED\n' + status + 'feature\0* feature\n  main\n' });
    await tick();
    expect(q('.code-check-empty')).not.toBeNull();
    tab('tests');
    expect(q('.code-check-report').textContent).toContain('No test run yet');
    tab('diagnostics');
    expect(q('.code-check-report').textContent).toContain('No checks yet');
    tab('git');
    expect(q('#code-git-current').textContent).toContain('feature');
  });
});

describe('Sharing project results with paired devices', () => {
  const project = () => CodeView.remote.snapshot().project;
  const share = () => q('#code-share-tools');
  it('shares only on request and stops sharing across accounts or after sign-out', async () => {
    tab('tests');
    expect(share().checked).toBe(false);
    host.run.mockResolvedValueOnce(failure);
    check('tests', 'pnpm test');
    approve();
    await tick();
    expect(project()).toEqual({ shared: false });
    share().click();
    expect(project()).toMatchObject({ shared: true, tests: { counts: { passed: 1, failed: 1 } } });
    expect(JSON.stringify(project())).not.toContain('pnpm test');
    expect(host.run).toHaveBeenCalledTimes(1);
    State.set('user', { id: 'unit', name: 'same account' });
    expect(share().checked).toBe(true);
    State.set('user', { id: 'other' });
    expect(project()).toEqual({ shared: false });
    expect(share().checked).toBe(false);
    State.set('user', { id: 'unit' });
    expect(share().checked).toBe(false);
    share().click();
    State.set('user', null);
    expect(share().closest('label').hidden).toBe(true);
    expect(project()).toEqual({ shared: false });
    share().click();
    expect(project()).toEqual({ shared: false });
  });

  it('reports changes to a waiting phone and clears the report on revocation or folder change', async () => {
    const change = vi.fn();
    const off = CodeView.remote.watch(change);
    try {
      tab('git');
      share().click();
      expect(project()).toMatchObject({ shared: true, git: null });
      host.run.mockResolvedValueOnce({ exitCode: 0, stdout: '# branch.oid ' + 'a'.repeat(40) + '\0# branch.head main\0? lib/demo.js\0* main\n' });
      q('#code-git-refresh').click();
      approve();
      await vi.waitFor(() => expect(change).toHaveBeenCalledWith(expect.objectContaining({
        project: expect.objectContaining({ git: expect.objectContaining({ branch: 'main', total: 1 }) }),
      })), { timeout: 2000 });
      tab('diagnostics');
      expect(share().checked).toBe(true);
      share().click();
      await vi.waitFor(() => expect(change.mock.lastCall[0].project).toEqual({ shared: false }), { timeout: 2000 });
      share().click();
      host.openFolder.mockResolvedValueOnce({ root: '/work/next', name: 'next' });
      await CodeView.openFolder();
      expect(CodeView.remote.snapshot().folder).toBe('next');
      expect(project()).toEqual({ shared: false });
      expect(share().checked).toBe(false);
      CodeView.openChat();
      expect(project()).toBeUndefined();
    } finally { off(); }
  });
});
