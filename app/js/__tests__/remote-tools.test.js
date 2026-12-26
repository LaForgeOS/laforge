/** Mobile project results come from existing snapshots only. Nothing
 * in the tools panel can launch a command or send a message. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const { State, Router } = installViewMocks();
loadModule('views/remote.js');

const project = {
  shared: true,
  git: { branch: 'feature/menu', tracking: 'origin/main · 1 ahead', clean: false, total: 1, updated: 1700000000000,
    files: [{ group: 'Unstaged', path: 'src/menu.js', code: 'M' }] },
  tests: { status: 'Failed · exit 1', counts: { passed: 8, failed: 1, skipped: 2, total: 11 },
    rows: [{ name: 'opens menu', status: 'failed', path: 'menu.test.js', line: 23 }], truncated: true },
  diagnostics: { status: 'Finished · exit 0',
    rows: [{ severity: 'warning', code: 'TS100', message: 'Unused variable', path: 'menu.js', line: 6, column: 12 }] },
};
let host, pairs, receive, status, send;
const get = id => host.querySelector('#remote-' + id);
const click = id => get(id).click();
const results = () => get('results').textContent;
const snap = (p, folder = 'workspace') => receive({ t: 'snap', s: { folder, thread: [], project: p } });
const open = () => { RemoteView.render(host); snap(project); click('tools-toggle'); };
const key = k => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));

beforeEach(() => {
  State.set('user', { id: 'test' });
  pairs = [{ role: 'host', id: 'pair', user: 'test' }];
  send = vi.fn(async () => true);
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('innerHeight', 844);
  vi.stubGlobal('NativeApp', { isApp: () => true });
  vi.stubGlobal('Remote', {
    pairs: () => pairs,
    removePair: () => { pairs = []; },
    savePair: pair => pairs.push(pair),
    readPairLink: () => ({ id: 'test-host', userId: 'test' }),
    connect: async (_, body, connection) => {
      receive = body;
      status = connection;
      return { send, close: vi.fn() };
    },
  });
  host = document.body.appendChild(document.createElement('div'));
});

afterEach(() => {
  RemoteView.destroy();
  vi.unstubAllGlobals();
});

describe('Paired project tools', () => {
  it('links to Code chat both before and after pairing and routes a new pairing to Remote', () => {
    pairs = [];
    RemoteView.render(host);
    expect(get('chat-link').getAttribute('href')).toBe('#/code');
    expect(get('tools-toggle')).toBeNull();
    expect(RemoteView.acceptLink('synthetic')).toBe('');
    expect(Router.navigate).toHaveBeenCalledWith('#/remote');
    expect(get('chat-link').getAttribute('href')).toBe('#/code');
    expect(get('tools-toggle')).toBeTruthy();
  });

  it('restores an unsent draft only to the same account, computer and folder after a chat visit', async () => {
    open();
    await Promise.resolve();
    get('input').value = 'Run the tests in this project';
    RemoteView.destroy();
    host.replaceChildren();
    RemoteView.render(host);
    expect(get('input').value).toBe('');
    snap(project);
    expect(get('input').value).toBe('Run the tests in this project');
    expect(send).not.toHaveBeenCalled();
    RemoteView.destroy();
    host.replaceChildren();
    RemoteView.render(host);
    snap(project, 'other');
    expect(get('input').value).toBe('');
    get('input').value = 'Another prompt';
    RemoteView.destroy();
    host.replaceChildren();
    pairs[0].id = 'second';
    RemoteView.render(host);
    snap(project, 'other');
    expect(get('input').value).toBe('');
    get('input').value = 'Do not show this to the next account';
    State.set('user', { id: 'other' });
    expect(get('input').value).toBe('');
  });

  it('forgets the parked draft on sign-out and waits for a fresh report before restoring one', () => {
    open();
    get('input').value = 'Old message';
    RemoteView.destroy();
    host.replaceChildren();
    State.set('user', null);
    State.set('user', { id: 'test' });
    RemoteView.render(host);
    snap(project);
    expect(get('input').value).toBe('');

    get('input').value = 'Waiting for the computer';
    RemoteView.destroy();
    host.replaceChildren();
    RemoteView.render(host);
    status('down');
    snap(project);
    expect(get('input').value).toBe('');
    status('live');
    snap(project);
    expect(get('input').value).toBe('Waiting for the computer');
    get('input').value = '';
    snap(project);
    expect(get('input').value).toBe('');
  });

  it('leaves web Remote alone', () => {
    NativeApp.isApp = () => false;
    RemoteView.render(host);
    snap(project);
    expect(get('tools-toggle')).toBeNull();
    expect(get('chat-link')).toBeNull();
    expect(get('input').disabled).toBe(false);
  });

  it('displays Git, test counts, shortened results and diagnostic locations, preserving a draft without sending anything', async () => {
    open();
    await Promise.resolve();
    const input = get('input');
    input.value = 'Keep this draft';
    expect(results()).toContain('feature/menu');
    expect(results()).toContain('origin/main · 1 ahead');
    expect(results()).toContain('1 changed file');
    expect(results()).toContain('Updated');
    expect(results()).toContain('src/menu.js');
    click('tab-tests');
    expect(results()).toContain('Failed · exit 1');
    expect(results()).toContain('8 passed · 1 failed · 2 skipped');
    expect(results()).toContain('menu.test.js:23');
    expect(results()).toContain('shortened');
    click('tab-diagnostics');
    expect(results()).toContain('warning · TS100');
    expect(results()).toContain('Unused variable');
    expect(results()).toContain('menu.js:6:12');
    expect(get('tools').querySelector('[data-act],[data-plan],[data-answer]')).toBeNull();
    click('tools-close');
    expect(get('input')).toBe(input);
    expect(input.value).toBe('Keep this draft');
    expect(send).not.toHaveBeenCalled();
  });

  it('removes old results on a folder change, unsupported desktop, disabled sharing and a new run', () => {
    open();
    snap(project, '');
    expect(results()).toContain('Open a folder');
    snap(undefined);
    expect(results()).toContain('Update LaForge');
    snap({ ...project, shared: false });
    expect(results()).toContain('Share tool results');
    expect(results()).not.toContain('feature/menu');
    snap({ shared: true }, 'another folder');
    expect(get('tools-context').textContent).toContain('another folder');
    expect(results()).toContain('Refresh');
    click('tab-tests');
    expect(results()).toContain('Run tests');
    snap({ ...project, running: 'tests' });
    expect(results()).toContain('running');
    expect(results()).not.toContain('menu.test.js');
    click('tab-diagnostics');
    snap({ shared: true });
    expect(results()).toContain('Run check');
  });

  it('remains disconnected until a fresh snapshot, even after an acknowledgement, restart or browser offline event', () => {
    open();
    status('down');
    expect(results()).toContain('Disconnected');
    expect(host.textContent).not.toContain('feature/menu');
    status('up');
    receive({ t: 'sent' });
    expect(results()).toContain('Waiting');
    snap(project);
    expect(results()).toContain('feature/menu');
    receive({ t: 'here' });
    expect(results()).not.toContain('feature/menu');
    snap(project);
    window.dispatchEvent(new Event('offline'));
    expect(results()).not.toContain('feature/menu');
    receive({ t: 'sent' });
    expect(results()).not.toContain('feature/menu');
  });

  it('clears stale data on refusal, account switches, late replies and unpairing', () => {
    open();
    receive({ t: 'refused', why: 'Access revoked' });
    expect(results()).toContain('Access revoked');
    snap(project);
    const old = receive;
    State.set('user', { id: 'other' });
    old({ t: 'snap', s: { project, folder: 'old', thread: [] } });
    expect(results()).toContain('different LaForge accounts');
    expect(host.textContent).not.toContain('feature/menu');
    State.set('user', { id: 'test' });
    snap(project);
    receive({ t: 'unpaired' });
    expect(get('tools')).toBeNull();
    expect(host.textContent).not.toContain('feature/menu');
    expect(get('chat-link')).toBeTruthy();
  });

  it('treats all shared values as text and has explicit empty states', () => {
    open();
    const name = '<button data-act="stop">bad</button>';
    snap({ ...project, git: { branch: name, clean: true }, tests: { rows: [{ name, status: 'failed' }] },
      diagnostics: { rows: [] } }, name);
    expect(results()).toContain('Working tree clean');
    expect(results()).toContain(name);
    click('tab-tests');
    expect(results()).toContain(name);
    expect(results()).toContain('No complete test totals');
    expect(get('tools').querySelector('[data-act]')).toBeNull();
    click('tab-diagnostics');
    expect(results()).toContain('No diagnostic locations');
  });

  it('selects a drawer or side panel by usable width and height and handles keyboard and native Back', () => {
    open();
    expect(get('tools').dataset.layout).toBe('drawer');
    expect(get('tools').open).toBe(true);
    expect(document.activeElement).toBe(get('tab-git'));
    key('ArrowLeft');
    expect(document.activeElement).toBe(get('tab-diagnostics'));
    expect(get('tab-diagnostics').getAttribute('aria-selected')).toBe('true');
    expect(get('results').getAttribute('aria-labelledby')).toBe('remote-tab-diagnostics');
    key('Home');
    key('ArrowRight');
    expect(document.activeElement).toBe(get('tab-tests'));
    let width = 768;
    Object.defineProperty(host.querySelector('.remote-console'), 'clientWidth', { get: () => width });
    window.dispatchEvent(new Event('resize'));
    expect(get('tools').dataset.layout).toBe('side');
    expect(get('tools').open).toBe(true);
    expect(results()).toContain('opens menu');
    width = 600;
    window.dispatchEvent(new Event('resize'));
    expect(get('tools').dataset.layout).toBe('stack');
    expect(results()).toContain('opens menu');
    width = 844;
    window.innerHeight = 390;
    window.dispatchEvent(new Event('resize'));
    expect(get('tools').dataset.layout).toBe('drawer');
    key('Escape');
    expect(get('tools-toggle').getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(get('tools-toggle'));
    click('tools-toggle');
    get('tools').dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(get('tools').open).toBe(false);
    expect(document.activeElement).toBe(get('tools-toggle'));
    expect(results()).toBe('');
  });
});
