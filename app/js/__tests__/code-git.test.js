import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { loadModule } from './helpers/view-harness.js';

loadModule('lib/code-git.js');

const ok = stdout => ({ stdout, exitCode: 0, stderr: '' });
const head = '# branch.oid ' + 'a'.repeat(40) + '\0# branch.head main\0';
const clean = ok(head + '* main\n  feat/demo\n');
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

function panel(result = clean) {
  const run = vi.fn(async () => result);
  const reference = vi.fn(), refreshPanel = vi.fn(), active = vi.fn(() => true);
  const { el, focus, invalidate } = CodeGit.create({ run, reference, refreshPanel, active });
  document.body.replaceChildren(el);
  const get = id => el.querySelector('#code-git-' + id);
  async function click(id) { get(id).click(); await tick(); }
  function type(name) { get('name').value = name; get('name').dispatchEvent(new Event('input')); }
  async function choose(name) {
    get('branches').value = name;
    get('branches').dispatchEvent(new Event('change'));
    await click('switch');
  }
  return { run, reference, refreshPanel, active, get, click, type, choose, el, focus, invalidate };
}

describe('Code Git controls', () => {
  it('runs only on request and handles staged, unstaged, renamed, untracked and conflicted files verbatim', async () => {
    const status = head + '# branch.upstream origin/main\0# branch.ab +2 -3\0' +
      '1 MM N... 100644 100644 100644 abc def two edits.js\0' +
      '2 R. N... 100644 100644 100644 abc def R100 new.txt\0old name.txt\0' +
      'u UU N... 100644 100644 100644 100644 abc def fed conflict.txt\0' +
      '? <img src=x>\nweird.txt\0* main\n  feat/demo\n';
    const { run, reference, el, click, get, focus } = panel(ok(status));
    focus();
    expect(document.activeElement).toBe(get('refresh'));
    expect(run).not.toHaveBeenCalled();
    await click('refresh');
    expect(run).toHaveBeenCalledOnce();
    expect(get('current').textContent).toBe('main');
    expect(get('track').textContent).toBe('origin/main · 2 ahead · 3 behind');
    expect([...el.querySelectorAll('h3')].map(h => h.textContent)).toEqual(['Conflicts (1)', 'Staged (2)', 'Unstaged (1)', 'Untracked (1)']);
    const paths = [...el.querySelectorAll('.code-git-file')];
    expect(paths[2].title).toContain('Renamed from old name.txt');
    expect(el.querySelector('img')).toBeNull();
    paths.at(-1).click();
    expect(reference).toHaveBeenCalledWith('<img src=x>\nweird.txt');
    expect(get('branches').disabled).toBe(true);
    expect(get('create').disabled).toBe(true);
  });

  it('prevents option and shell characters in typed and Git-supplied names', async () => {
    const { run, el, click, get, type, choose } = panel(ok(head + '* main\n  a&echo\n  feat/demo\n'));
    await click('refresh');
    await choose('a&echo');
    for (const name of ['-f', 'HEAD', 'a..b', 'ab.lock', 'feat/.hidden', 'x|cmd', 'x;echo', 'a b', 'bad%PATH%', '$(echo)', 'a"b', 'main', 'feat/demo']) {
      type(name);
      expect(get('create').disabled, name).toBe(true);
      el.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    }
    expect(run).toHaveBeenCalledOnce();
    type('feature/one-2.0');
    run.mockResolvedValueOnce(null);
    await click('create');
    expect(run.mock.lastCall[0]).toContain(' -c feature/one-2.0 &&');
    expect(run.mock.lastCall[1].mutates).toBe(true);
    expect(get('name').value).toBe('feature/one-2.0');
    expect(get('current').textContent).toBe('main');
  });

  it('ignores a late result or retained file row after leaving the project', async () => {
    const { run, reference, el, click, get, invalidate, active } = panel(ok(head + '? test.txt\0* main\n'));
    await click('refresh');
    const path = el.querySelector('.code-git-file');
    let resolve;
    run.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    await click('refresh');
    await click('refresh');
    expect(run).toHaveBeenCalledTimes(2);
    invalidate();
    path.click();
    resolve(clean);
    await tick();
    expect(reference).not.toHaveBeenCalled();
    expect(get('controls').hidden).toBe(true);
    active.mockReturnValue(false);
    await click('refresh');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it.each([
    [{ ...clean, stdoutTruncated: true }, /cut short/],
    [{ ...clean, timedOut: true }, /stopped/],
    [ok('partial'), /incomplete/],
    [{ exitCode: 127, stderr: 'git: command not found' }, /not found/],
    [{ exitCode: 128, stderr: 'fatal: not a git repository' }, /root folder/],
  ])('never reports clean or enables a switch after a failed refresh %s', async (result, hint) => {
    const { run, click, get } = panel();
    await click('refresh');
    run.mockResolvedValueOnce(result);
    await click('refresh');
    expect(get('status').textContent).toMatch(hint);
    expect(get('controls').hidden).toBe(true);
    expect(get('switch').disabled).toBe(true);
  });

  it('shows an unborn or detached branch accurately', async () => {
    const { get, click, run } = panel(ok('# branch.oid (initial)\0# branch.head trunk\0'));
    await click('refresh');
    expect(get('status').textContent).toMatch(/first commit/);
    expect(get('create').disabled).toBe(true);
    run.mockResolvedValueOnce(ok(head.replace('main', '(detached)') + '* (HEAD detached at aaaaaaa)\n  main\n'));
    await click('refresh');
    expect(get('current').textContent).toBe('Detached at aaaaaaaa');
    expect(get('branches').disabled).toBe(false);
  });

  it('creates and switches local branches, guards against stale edits and refuses a parent repository', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'laforge-git-test-'));
    const env = {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: dir,
      GIT_CONFIG_GLOBAL: join(dir, 'no-global-config'), GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
    };
    let cwd = dir;
    const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
    const { get, run, click, type, choose, refreshPanel } = panel();
    run.mockImplementation(async command => {
      const { status, stdout, stderr } = spawnSync(command, { cwd, env, shell: true, encoding: 'utf8' });
      return { exitCode: status, stdout, stderr };
    });
    try {
      git('init', '-q', '-b', 'main');
      writeFileSync(join(dir, 'file.txt'), 'first');
      git('add', 'file.txt');
      git('commit', '-qm', 'Fixture');
      await click('refresh');
      expect(get('current').textContent).toBe('main');
      type('feat/demo');
      await click('create');
      expect(git('branch', '--show-current')).toBe('feat/demo');
      expect(get('current').textContent).toBe('feat/demo');
      await choose('main');
      expect(git('branch', '--show-current')).toBe('main');
      expect(refreshPanel).toHaveBeenCalledTimes(2);
      writeFileSync(join(dir, 'file.txt'), 'pending');
      await choose('feat/demo');
      expect(git('branch', '--show-current')).toBe('main');
      expect(get('status').textContent).toMatch(/local changes/);
      await click('refresh');
      expect(get('files').textContent).toContain('file.txt');
      expect(get('branches').disabled).toBe(true);
      cwd = join(dir, 'subfolder');
      mkdirSync(cwd);
      await click('refresh');
      expect(get('controls').hidden).toBe(true);
      expect(get('status').textContent).toMatch(/root folder/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
