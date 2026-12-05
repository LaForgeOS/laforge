import { test, expect } from '@playwright/test';

/**
 * Code's layout, in a real browser: what jsdom can't measure. The desktop
 * app's folder host is stood in for (window.NiceDesktop.code), so the page
 * draws the workspace as the app does. Sizes: a wide window, and 800×600,
 * where the panel sits under the chat and the chat column is short.
 */

const ROOT = '/Users/me/project';

/** Opens Code on a folder, with `sessions` already saved for it. */
async function openCode(page, { width, height, sessions = [] }) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(({ root, sessions }) => {
    const ws = { root, name: 'project' };
    window.NiceDesktop = { code: {
      openFolder: async () => ws, openRecent: async () => ws, workspace: async () => ws, recents: async () => [],
      list: async (dir) => ({ path: dir, entries: [{ name: 'README.md', type: 'file' }], truncated: false }),
      read: async (path) => ({ path, content: '# hi', totalLines: 1, startLine: 1, endLine: 1 }),
      run: async () => ({ id: 1, exitCode: 0, stdout: '', stderr: '', timedOut: false, killed: false }),
      kill: async () => true, cancel: async () => true, onRunData: () => () => {},
    } };
    localStorage.removeItem('nice-code-drafts');
    if (sessions.length) localStorage.setItem('nice-code-sessions', JSON.stringify({ v: 1, folders: { [root]: sessions } }));
    else localStorage.removeItem('nice-code-sessions');
  }, { root: ROOT, sessions });
  await page.goto('./#/code');
  await page.locator('.code-view #code-input').waitFor({ state: 'visible', timeout: 30000 });
  // The panel open, as it is by default: under the chat in a narrow window.
  if (await page.locator('.code-view.code-panel-closed').count()) await page.locator('[data-panel="files"]').click();
}

/** Where things are, in whole pixels. */
const measure = (page) => page.evaluate(() => {
  const box = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height) };
  };
  const view = document.querySelector('#app-view');
  return {
    view: { scrollTop: view.scrollTop, room: view.scrollHeight - view.clientHeight },
    chat: box('.code-chat'), header: box('.code-chat-hdr'), thread: box('.code-thread'), tasks: box('.code-tasks:not([hidden])'),
    prompt: box('.code-prompt'), input: box('#code-input'), bar: box('.code-prompt-bar'), menu: box('#code-session-pop:not([hidden])'),
  };
});

const turn = (i, status = 'ok') => [
  { role: 'user', text: 'Please run the tests, attempt ' + i },
  { role: 'tool', title: 'Run npm test', status, detail: 'FAIL src/a.test.js' },
  { role: 'assistant', text: 'The tests failed on attempt ' + i + '. I will look at the failure and try another way.', final: true },
];
const session = (n, thread) => ({ id: 's' + n, title: 'Session number ' + n, createdAt: n, updatedAt: n, thread });
const lines = (n) => Array.from({ length: n }, (_, i) => 'line ' + (i + 1)).join('\n');

test.describe('Code layout', () => {
  test('a long thread with failed steps never lets the page scroll away', async ({ page }) => {
    // Each failed step holds text for screen readers only, far down the thread.
    const thread = Array.from({ length: 12 }, (_, i) => turn(i, 'error')).flat();
    await openCode(page, { width: 1280, height: 800, sessions: [session(1, thread)] });
    await expect(page.locator('.code-thread .sr-only').first()).toBeAttached();
    // That text is placed inside the thread's own scroller.
    expect(await page.locator('.code-thread .sr-only').first().evaluate(el => el.offsetParent.id)).toBe('code-thread');
    await page.locator('#code-input').click();
    await page.keyboard.type('hello');
    let m = await measure(page);
    expect(m.view).toEqual({ scrollTop: 0, room: 0 });
    // A session switch puts the focus back in the prompt.
    await page.locator('#code-session').click();
    await page.locator('#code-session-pop .code-session-new').click();
    await page.locator('#code-session').click();
    await page.locator('#code-session-pop .code-session-row .code-session-item').first().click();
    await expect(page.locator('.code-thread .code-msg').first()).toBeVisible();
    m = await measure(page);
    expect(m.view).toEqual({ scrollTop: 0, room: 0 });
    expect(m.prompt.bottom).toBeLessThanOrEqual(m.chat.bottom);
  });

  test('the session menu stays inside a short chat column, and scrolls', async ({ page }) => {
    const sessions = Array.from({ length: 14 }, (_, i) => session(i + 1, turn(i)));
    await openCode(page, { width: 800, height: 600, sessions });
    await page.locator('#code-session').click();
    await expect(page.locator('#code-session-pop .code-session-row')).toHaveCount(14);
    const m = await measure(page);
    expect(m.menu.top).toBeGreaterThanOrEqual(m.header.bottom);
    expect(m.menu.bottom).toBeLessThanOrEqual(m.chat.bottom);
    expect(await page.locator('#code-session-pop').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    // The keyboard reaches the last one inside it. (Measured together: a
    // banner that lands late moves the column and the menu as one.)
    await page.keyboard.press('End');
    const end = await page.evaluate(() => {
      const menu = document.querySelector('#code-session-pop').getBoundingClientRect();
      const rows = document.querySelectorAll('#code-session-pop .code-session-row');
      const last = rows[rows.length - 1].getBoundingClientRect();
      return { menuBottom: Math.round(menu.bottom), lastBottom: Math.round(last.bottom), chatBottom: Math.round(document.querySelector('.code-chat').getBoundingClientRect().bottom) };
    });
    expect(end.lastBottom).toBeLessThanOrEqual(end.menuBottom);
    expect(end.menuBottom).toBeLessThanOrEqual(end.chatBottom);
  });

  test('a long draft keeps the prompt inside a short chat column', async ({ page }) => {
    await openCode(page, { width: 800, height: 600 });
    const empty = await measure(page);
    await page.locator('#code-input').fill(lines(9));
    const m = await measure(page);
    expect(m.prompt.bottom).toBeLessThanOrEqual(m.chat.bottom);
    expect(m.bar.bottom).toBeLessThanOrEqual(m.prompt.bottom);
    expect(m.thread.height).toBeGreaterThanOrEqual(72);
    // The text box gave way, and still shows more than a line or two.
    expect(m.input.height).toBeGreaterThan(empty.input.height * 3);
    expect(await page.locator('#code-input').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    // With the panel closed the column is tall, and the draft shows whole.
    await page.locator('#code-panel-close').click();
    expect(await page.locator('#code-input').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(false);
  });

  test('an open task list gives way before the prompt does', async ({ page }) => {
    await openCode(page, { width: 800, height: 600 });
    // A scripted model in place of the hosted one: one call that sets a
    // task list, then an answer.
    await page.evaluate(() => {
      const tasks = Array.from({ length: 8 }, (_, i) => ({ text: 'Task number ' + (i + 1) + ' with a fairly long description', status: i < 2 ? 'done' : 'pending' }));
      const script = [
        { content: [{ type: 'tool_use', id: 'tu_1', name: 'update_tasks', input: { tasks } }], stop_reason: 'tool_use' },
        { content: [{ type: 'text', text: 'Stopping here.' }], stop_reason: 'end_turn' },
      ];
      SB.functions.invoke = async (name, opts) => {
        if (name !== 'nice-ai') return { data: null, error: { message: 'offline test' } };
        const next = script.shift() || { content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn' };
        return { data: { ...next, usage: { input_tokens: 10, output_tokens: 10 }, model: opts.body.model }, error: null };
      };
      State.set('user', { id: '00000000-0000-4000-8000-000000000001', email: 'test@example.com' });
    });
    await page.locator('#code-input').fill('Do a job');
    await page.locator('#code-input').press('Enter');
    await expect(page.locator('#code-thread')).toContainText('Stopping here.');
    const folded = await measure(page);
    const box = page.locator('.code-tasks-box');
    if (!(await box.evaluate(el => el.open))) await page.locator('.code-tasks-box summary').click();
    await expect(page.locator('.code-task').first()).toBeVisible();
    // Each task's text for screen readers is placed inside the list's own scroller.
    expect(await page.locator('.code-task .sr-only').first().evaluate(el => el.offsetParent.id)).toBe('code-tasks');
    let m = await measure(page);
    // The prompt keeps its whole box, controls inside it.
    expect(m.prompt.height).toBe(folded.prompt.height);
    expect(m.bar.bottom).toBeLessThanOrEqual(m.prompt.bottom);
    expect(m.prompt.bottom).toBeLessThanOrEqual(m.chat.bottom);
    expect(m.thread.height).toBeGreaterThanOrEqual(72);
    expect(m.view.room).toBe(0);
    // Two rows of added files on top: they give way to one row.
    await page.locator('#code-file').setInputFiles(Array.from({ length: 4 }, (_, i) => ({ name: 'a-rather-long-file-name-for-the-notes-' + i + '.txt', mimeType: 'text/plain', buffer: Buffer.from('notes') })));
    await expect(page.locator('#code-files .nc-file')).toHaveCount(4);
    m = await measure(page);
    expect(m.bar.bottom).toBeLessThanOrEqual(m.prompt.bottom);
    expect(m.prompt.bottom).toBeLessThanOrEqual(m.chat.bottom);
    expect(m.thread.height).toBeGreaterThanOrEqual(72);
    // A long draft as well: the list is down to its summary line before
    // the text box loses a line.
    await page.locator('#code-input').fill(lines(9));
    m = await measure(page);
    expect(m.tasks.height).toBeLessThan(folded.tasks.height + 4);
    expect(m.bar.bottom).toBeLessThanOrEqual(m.prompt.bottom);
    expect(m.prompt.bottom).toBeLessThanOrEqual(m.chat.bottom);
    expect(m.thread.height).toBeGreaterThanOrEqual(72);
  });
});
