import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

for (const name of ['code-results', 'code-checks', 'code-git', 'code-panels']) loadModule('lib/' + name + '.js');

const root = '/work/private/project';
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const ok = stdout => ({ stdout, exitCode: 0 });
const status = (files = '', branch = 'main') =>
  '# branch.oid ' + 'a'.repeat(40) + '\0# branch.head ' + branch + '\0' +
  '# branch.upstream origin/' + branch + '\0# branch.ab +2 -1\0' + files + '* ' + branch + '\n  feature\n';
const empty = { git: null, tests: null, diagnostics: null, running: '' };
const q = selector => document.querySelector(selector);
const mount = tab => panels.mount(document.body, tab);
async function refresh(stdout) {
  host.run.mockResolvedValueOnce(ok(stdout));
  mount('git');
  q('#code-git-refresh').click();
  await tick();
}

let host, panels, updates, active, refreshPanel;
beforeEach(() => {
  vi.stubGlobal('Confirm', { ask: vi.fn(async () => true) });
  host = {
    run: vi.fn(), workspace: vi.fn(async () => ({ root })),
    read: vi.fn(), list: vi.fn(async () => ({ entries: [] })),
  };
  updates = [];
  active = vi.fn(() => true);
  refreshPanel = vi.fn();
  panels = CodePanels.create({
    root, host, active, available: () => true, update: vi.fn(), refreshPanel,
    summaryChanged: () => updates.push(panels.summary()),
  });
});
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('Read-only Code project summary', () => {
  it('does no work on read, exposes only parsed Git status and drops invalidated files', async () => {
    expect(panels.summary()).toEqual(empty);
    expect(updates).toEqual([]);
    expect(host.workspace).not.toHaveBeenCalled();
    expect(host.list).not.toHaveBeenCalled();
    expect(host.read).not.toHaveBeenCalled();
    expect(host.run).not.toHaveBeenCalled();
    await refresh(status('1 .M N... 100644 100644 100644 abc def src/index.js\0' +
      '2 R. N... 100644 100644 100644 abc def R100 new.txt\0old name.txt\0? manual/guide.md\0'));
    expect(updates[0]).toEqual({ ...empty, running: 'git' });
    const expected = {
      branch: 'main', tracking: 'origin/main · 2 ahead · 1 behind', total: 3, clean: false, updated: expect.any(Number),
      files: [{ group: 'Staged', path: 'new.txt', code: 'R' }, { group: 'Unstaged', path: 'src/index.js', code: 'M' },
        { group: 'Untracked', path: 'manual/guide.md', code: '' }],
    };
    expect(updates.at(-1)).toEqual({ ...empty, git: expected });
    updates.at(-1).git.files[0].path = 'changed';
    expect(panels.summary().git).toEqual(expected);
    expect(host.run).toHaveBeenCalledOnce();
    panels.invalidate();
    expect(updates.at(-1)).toEqual(empty);
  });

  it('combines diagnostics from observed commands, omits assertion details and reflects both clear actions', () => {
    const tap = ['ok 1 - add', 'not ok 2 - divide', '  ---', "  location: '" + root + "/unit.js:7:2'",
      '  error: |-', '    actual private value', '    expected private value', '  ...', '# tests 2', '# pass 1', '# fail 1'].join('\n');
    panels.observe('node --test --private', { stdout: tap, exitCode: 1, stderr: 'private stderr' }, 'private source');
    panels.observe('private shell command', ok('src/util.ts(9,1): warning TS1234: Unused field\nprivate output'), 'private');
    expect(updates.at(-1)).toEqual({
      ...empty,
      tests: { status: 'Failed · exit 1', updated: expect.any(Number), counts: { passed: 1, failed: 1, skipped: 0, total: 2 },
        rows: [{ name: 'divide', status: 'failed', path: 'unit.js', line: 7 }, { name: 'add', status: 'passed' }] },
      diagnostics: { status: 'Finished · exit 0', updated: expect.any(Number), rows: [
        { severity: 'warning', code: 'TS1234', message: 'Unused field', path: 'src/util.ts', line: 9, column: 1 },
        { severity: 'error', message: 'Test failed', path: 'unit.js', line: 7, column: 2 },
      ] },
    });
    expect(JSON.stringify(updates)).not.toContain('private');
    expect(host.run).not.toHaveBeenCalled();
    mount('diagnostics');
    q('.code-check-clear').click();
    expect(updates.at(-1).diagnostics).toBeNull();
    expect(updates.at(-1).tests.counts.failed).toBe(1);
    mount('tests');
    q('.code-check-clear').click();
    expect(updates.at(-1)).toEqual(empty);
  });

  it('hides absolute paths, traversal, URL credentials, key material and signal text in parsed fields', async () => {
    await refresh(status('? /Users/private/file\0? ../private/file\0? C:\\private\\test\0? public.js\0', 'ghp_private'));
    const stdout = ['✓ C:\\Users\\private\\sample', '✓ opens /home/private/data', '✓ API_TOKEN: private',
      '✓ Bearer private', '✓ https://private@example.org', '✓ src/lib > normal array', 'Tests  6 passed (6)',
      'foo.js:9:1: error: Failed to open file:///private/data', 'foo.js:1:2: warning: sk-private',
      'foo.js:8:2: error: DB_PASSWORD=private', 'foo.js:7:2: error: Check \u202eprivate'].join('\n');
    panels.observe('npm test', { signal: 'private', stdout }, 'Code');
    const summary = panels.summary();
    expect(JSON.stringify(updates)).not.toContain('private');
    expect(summary.git).toMatchObject({ branch: 'Branch hidden', tracking: '', total: 4, truncated: true,
      files: [{ group: 'Untracked', path: 'public.js', code: '' }] });
    expect(summary.tests.rows.at(-1).name).toBe('src/lib > normal array');
    expect(summary.tests.truncated).toBe(true);
    expect(summary.diagnostics.truncated).toBe(true);
    expect(summary.diagnostics.rows).toHaveLength(4);
    expect(summary.diagnostics.rows.every(row => row.message === 'Details hidden')).toBe(true);
  });

  it('reports running only after approval, replaces old results and clears them on branch switch', async () => {
    panels.observe('npm test', ok('✓ old\nTests  1 passed (1)'), 'Code');
    mount('tests');
    q('input').value = 'npm test';
    Confirm.ask.mockResolvedValueOnce(false);
    q('#code-tests-run').click();
    await tick();
    expect(host.run).not.toHaveBeenCalled();
    expect(updates).toHaveLength(1);
    let complete;
    host.run.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    q('#code-tests-run').click();
    await tick();
    expect(updates.at(-1)).toEqual({ ...empty, running: 'tests' });
    complete({ ...ok('✓ new\nTests  1 passed (1)'), stderrTruncated: true });
    await tick();
    expect(updates.at(-1)).toMatchObject({ running: '', tests: { truncated: true, rows: [{ name: 'new' }] } });
    await refresh(status());
    expect(panels.summary().git.clean).toBe(true);
    const branches = q('#code-git-branches');
    branches.value = 'feature';
    branches.dispatchEvent(new Event('change'));
    host.run.mockResolvedValueOnce(ok('LAFORGE_BRANCH_CHANGED\n' + status('', 'feature')));
    q('#code-git-switch').click();
    await tick();
    expect(updates.at(-1)).toMatchObject({ git: { branch: 'feature' }, tests: null, diagnostics: null, running: '' });
    expect(refreshPanel).toHaveBeenCalledWith(true);
  });

  it('clears desktop and shared results on a branch change detected during a later refresh', async () => {
    await refresh(status());
    panels.observe('npm test', ok('✓ old\nTests  1 passed (1)'), 'Code');
    panels.observe('lint', ok('main.ts(1,1): error E1: Old diagnostics'), 'Terminal');
    panels.invalidate();
    await refresh(status());
    expect(panels.summary().tests.counts.total).toBe(1);
    expect(panels.summary().diagnostics.rows).toHaveLength(1);
    expect(refreshPanel).not.toHaveBeenCalled();
    panels.invalidate();
    await refresh(status('', 'next'));
    expect(updates.at(-1)).toMatchObject({ git: { branch: 'next' }, tests: null, diagnostics: null });
    expect(refreshPanel).toHaveBeenCalledExactlyOnceWith(true);
    mount('tests');
    expect(q('.code-check-empty').textContent).toContain('No test run yet');
    mount('diagnostics');
    expect(q('.code-check-empty').textContent).toContain('No checks yet');
  });

  it('ignores stale refreshes and never returns data from an inactive workspace', async () => {
    await refresh(status());
    let finish;
    host.run.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    q('#code-git-refresh').click();
    await tick();
    panels.invalidate();
    finish(ok(status('', 'next')));
    await tick();
    expect(updates.at(-1)).toEqual(empty);
    await refresh(status());
    panels.observe('npm test', ok('✓ old\nTests  1 passed (1)'), 'Code');
    expect(panels.summary().git.branch).toBe('main');
    active.mockReturnValue(false);
    expect(panels.summary()).toEqual(empty);
    const before = updates.length;
    panels.invalidate();
    expect(updates).toHaveLength(before);
  });

  it('bounds serialized UTF-8 bytes across all panels, signals each cut and keeps failures first', async () => {
    const many = fn => Array.from({ length: 100 }, (_, n) => fn(n));
    const wide = '測試'.repeat(50);
    await refresh(status(many(i => '? ' + wide + i + '.js\0').join('')));
    const name = '😀"'.repeat(44);
    const tests = [...many(i => '✓ ' + name + i), '× important failure', 'Tests  1 failed | 100 passed (101)'];
    panels.observe('npm test', ok(tests.join('\n')), 'Code');
    panels.observe('lint', ok(many(i => 'a.ts(12,2): error E1: ' + name + i).join('\n')), 'Terminal');
    const snapshot = panels.summary();
    expect(snapshot.tests.rows[0]).toEqual({ name: 'important failure', status: 'failed' });
    expect(snapshot.tests.counts.total).toBe(101);
    for (const panel of [snapshot.git, snapshot.tests, snapshot.diagnostics]) {
      expect(panel.truncated).toBe(true);
      expect((panel.files || panel.rows).length).toBeGreaterThan(1);
    }
    expect(Buffer.byteLength(JSON.stringify(snapshot))).toBeLessThanOrEqual(12000);
  });
});
