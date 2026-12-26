import { test, expect, setTheme, faults, alone } from './test.js';
import { chromiumOnly } from './devices.js';

// The folder tools run in the desktop app, which uses Chromium (Electron).
test.beforeEach(() => chromiumOnly('the folder tools run in the desktop app'));

// The live database is never asked: these run as a fake or signed-out user,
// and every request they made there was refused (about 10,000 a week in its logs).
test.beforeEach(async ({ page }) => {
  await page.route(/supabase\.co\//, (route) => route.abort());
});

/**
 * Code's layout, in a real browser: what jsdom can't measure. The desktop
 * app's folder host is stood in for (window.NiceDesktop.code), so the page
 * draws the workspace as the app does. Sizes: a wide window, and 800×600,
 * where the panel sits under the chat and the chat column is short.
 */

const ROOT = '/Users/me/project';

/** Opens Code on a folder, with `sessions` already saved for it. */
async function openCode(page, { width, height, sessions = [], browser = false, terminal = '' }) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(({ root, sessions, browser, terminal }) => {
    const ws = { root, name: 'project' };
    // The app's browser, as far as a screenshot needs it: a picture big
    // enough to change the thread's height when it arrives.
    const shot = async () => {
      const c = document.createElement('canvas');
      c.width = 800; c.height = 500;
      c.getContext('2d').fillRect(0, 0, 800, 500);
      return { url: 'http://localhost:3000/', title: 'App', width: 800, height: 500, dataUrl: c.toDataURL('image/png') };
    };
    const none = async () => null;
    // A shell that says the same to everyone who opens it.
    let say = () => {};
    const shell = { open: async () => { setTimeout(() => say({ id: 1, data: terminal }), 50); return { id: 1 }; }, write: none, resize: none, kill: none, onData: (fn) => { say = fn; return () => {}; }, onExit: () => () => {} };
    window.NiceDesktop = { ...(terminal ? { terminal: shell } : {}), ...(browser ? { browser: { state: none, place: none, open: none, back: none, forward: none, reload: none, stop: none, onState: () => () => {}, screenshot: shot } } : {}), code: {
      openFolder: async () => ws, openRecent: async () => ws, workspace: async () => ws, recents: async () => [],
      search: async (pattern, options) => {
        window.__search = { pattern, options };
        return { matches: [{ path: 'src/cart.ts', line: 42, text: 'return items.length;' }], filesSearched: 3 };
      },
      list: async (dir) => ({ path: dir, entries: [{ name: 'README.md', type: 'file' }], truncated: false }),
      read: async (path) => ({ path, content: '# hi', totalLines: 1, startLine: 1, endLine: 1 }),
      run: async () => ({ id: 1, exitCode: 0, stdout: '', stderr: '', timedOut: false, killed: false }),
      kill: async () => true, cancel: async () => true, onRunData: () => () => {},
    } };
    localStorage.removeItem('nice-code-drafts');
    if (sessions.length) localStorage.setItem('nice-code-sessions', JSON.stringify({ v: 1, folders: { [root]: sessions } }));
    else localStorage.removeItem('nice-code-sessions');
  }, { root: ROOT, sessions, browser, terminal });
  await page.goto('./#/code');
  await page.locator('.code-view #code-input').waitFor({ state: 'visible', timeout: 30000 });
  // The web fonts arrive after the first paint (Utils.useWebFonts) and
  // reflow the thread when they do: measure the page they leave. Offline,
  // the sheet never arrives and the system font stays.
  await page.waitForFunction(() => document.getElementById('web-fonts')?.media !== 'print', null, { timeout: 10000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready);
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

/** How far the thread is from showing its last line, in pixels. */
const fromFoot = (page) => page.locator('#code-thread').evaluate(el => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));

/** The page laid out and painted, twice over: what was changed has been seen. */
const settled = (page) => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 0)))));

/** A scripted model in place of the hosted one, and someone signed in. */
const scriptModel = (page, script) => page.evaluate((script) => {
  SB.functions.invoke = async (name, opts) => {
    if (name !== 'nice-ai') return { data: null, error: { message: 'offline test' } };
    const { hold, ...next } = script.shift() || { content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn' };
    // A reply marked `hold` waits for the test to let it go.
    if (hold) await new Promise(go => { window.__letGo = go; });
    return { data: { ...next, usage: { input_tokens: 10, output_tokens: 10 }, model: opts.body.model }, error: null };
  };
  State.set('user', { id: '00000000-0000-4000-8000-000000000001', email: 'test@example.com' });
}, script);
/** Lets the reply the scripted model is holding go. */
const letGo = async (page) => {
  await page.waitForFunction(() => typeof window.__letGo === 'function');
  await page.evaluate(() => { const go = window.__letGo; window.__letGo = null; go(); });
};
const taskScript = () => [
  { content: [{ type: 'tool_use', id: 'tu_1', name: 'update_tasks', input: { tasks: Array.from({ length: 8 }, (_, i) => ({ text: 'Task number ' + (i + 1) + ' with a fairly long description', status: i < 2 ? 'done' : 'pending' })) } }], stop_reason: 'tool_use' },
  { content: [{ type: 'text', text: 'Stopping here.' }], stop_reason: 'end_turn' },
];

test.describe('Code layout', () => {
  test('Files and Search add references to a draft without sending it', async ({ page }) => {
    await openCode(page, { width: 1380, height: 820 });
    const prompt = page.locator('#code-input');
    await prompt.fill('Review this');
    await page.locator('.code-tree-row', { hasText: 'README.md' }).click();
    await page.locator('#code-file-reference').click();
    await expect(prompt).toHaveValue(/README\.md/);
    await expect(page.locator('.code-chat-tools')).toBeHidden();
    await page.locator('#code-panel-close').click();
    await page.locator('[data-panel="search"]').click();
    await expect(page.locator('.code-chat-tools')).toBeHidden();
    await expect(page.locator('[data-tab="search"]')).toHaveAttribute('aria-selected', 'true');
    await page.locator('#code-search-glob').fill('*.ts');
    await page.locator('#code-search-case').check();
    const query = page.locator('#code-search-input');
    await query.fill('items.length');
    await query.press('Enter');
    const row = page.locator('.code-search-match');
    await expect(row.locator('mark')).toHaveText('items.length');
    expect(await page.evaluate(() => window.__search)).toEqual({
      pattern: 'items\\.length', options: { glob: '*.ts', ignoreCase: false },
    });
    await row.click();
    await expect(prompt).toHaveValue(/Review this/);
    await expect(prompt).toHaveValue(/README\.md/);
    await expect(prompt).toHaveValue(/src\/cart\.ts:42/);
    await expect(prompt).toBeFocused();
    await expect(page.locator('.code-msg-user')).toHaveCount(0);
  });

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

  test('a wide window keeps the conversation, the reader\'s messages and the prompt to one column', async ({ page }) => {
    const thread = Array.from({ length: 3 }, (_, i) => turn(i)).flat();
    const edges = () => page.evaluate(() => {
      const t = document.querySelector('#code-thread').getBoundingClientRect();
      const msgs = [...document.querySelectorAll('#code-thread .code-msg')].map(e => e.getBoundingClientRect()).filter(r => r.width);
      const p = document.querySelector('.code-prompt').getBoundingClientRect();
      return { thread: [t.left, t.right], text: [Math.min(...msgs.map(r => r.left)), Math.max(...msgs.map(r => r.right))], prompt: [p.left, p.right] };
    });
    await openCode(page, { width: 2200, height: 900, sessions: [session(1, thread)] });
    let e = await edges();
    expect(e.thread[1] - e.thread[0]).toBeGreaterThan(820);
    // No wider than a comfortable line, and in the middle of what room there is.
    expect(e.text[1] - e.text[0]).toBeLessThanOrEqual(761);
    expect(Math.abs((e.text[0] - e.thread[0]) - (e.thread[1] - e.text[1]))).toBeLessThanOrEqual(2);
    // The prompt keeps to the same column, a little past the text on each side.
    expect(e.prompt[0]).toBeLessThanOrEqual(e.text[0]);
    expect(e.text[0] - e.prompt[0]).toBeLessThanOrEqual(12);
    expect(e.prompt[1]).toBeGreaterThanOrEqual(e.text[1]);
    expect(e.prompt[1] - e.text[1]).toBeLessThanOrEqual(12);
    // A narrow one uses all it has.
    await page.setViewportSize({ width: 800, height: 600 });
    e = await edges();
    expect(e.text[0] - e.thread[0]).toBeLessThanOrEqual(24);
    expect(e.prompt[0] - e.thread[0]).toBeLessThanOrEqual(16);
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

  test('a session is renamed in its row of the menu, which keeps its shape', async ({ page }) => {
    const sessions = Array.from({ length: 3 }, (_, i) => session(i + 1, turn(i)));
    await openCode(page, { width: 800, height: 600, sessions });
    await page.locator('#code-session').click();
    const row = page.locator('#code-session-pop .code-session-row').first();
    const box = (loc) => loc.evaluate(el => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) }; });
    const before = await box(row);
    // The row's buttons are reached by the keyboard, and name what they do.
    await expect(row.locator('[data-rename]')).toHaveAttribute('aria-label', 'Rename Session number 3');
    await row.locator('.code-session-item').press('F2');
    const input = row.locator('input.code-session-edit');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('Session number 3');
    // The box takes the name's place: the row is no taller or wider, and its buttons stay in it.
    const during = await box(row);
    expect(during.left).toBe(before.left);
    expect(during.right).toBe(before.right);
    expect(Math.abs((during.bottom - during.top) - (before.bottom - before.top))).toBeLessThanOrEqual(2);
    const field = await box(input);
    const del = await box(row.locator('[data-forget]'));
    expect(field.right).toBeLessThanOrEqual((await box(row.locator('[data-rename]'))).left);
    expect(del.right).toBeLessThanOrEqual(during.right);
    // Typed over and kept with Enter: the menu stays, and the header says the new name.
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('The login work');
    await page.keyboard.press('Enter');
    await expect(row.locator('.code-session-name')).toHaveText('The login work');
    await expect(page.locator('#code-session-pop')).toBeVisible();
    await expect(row.locator('.code-session-item')).toBeFocused();
    await expect(page.locator('#code-session .code-session-title')).toHaveText('The login work');
    // A click on another session while typing keeps the name and opens that session.
    const second = page.locator('#code-session-pop .code-session-row').nth(1);
    await second.locator('[data-rename]').click();
    // The name comes selected, to type over; End goes to add to it.
    await page.keyboard.press('End');
    await page.keyboard.type(' renamed');
    await row.locator('.code-session-item').click();
    await expect(page.locator('#code-session-pop')).toBeHidden();
    await page.locator('#code-session').click();
    await expect(page.locator('#code-session-pop .code-session-name').nth(2)).toHaveText('Session number 2 renamed');
    // The names are kept as they were given, in the order the sessions had.
    const kept = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('nice-code-sessions')).folders)[0].map(x => x.title));
    expect(kept.sort()).toEqual(['Session number 1', 'Session number 2 renamed', 'The login work']);
    await expect(page.locator('#code-session-pop .code-session-name')).toHaveText(['New session', 'The login work', 'Session number 2 renamed', 'Session number 1']);
  });

  test('Code shares the NICE prompt layout and keeps permissions and Send available without voice', async ({ page }) => {
    const panel = form => form.evaluate(el => {
      const style = getComputedStyle(el);
      const size = sel => el.querySelector(sel).getBoundingClientRect().height;
      return {
        background: style.backgroundColor, radius: style.borderRadius, padding: style.padding,
        width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height,
        input: size('textarea'), add: size('button[aria-label^="Add files"]'), send: size('button[type="submit"]'),
      };
    });
    const size = { width: 1520, height: 960 };
    await page.setViewportSize(size);
    await page.goto('./');
    await page.locator('#nc-input').fill('Compare the plans');
    const nice = await panel(page.locator('#nc-prompt'));
    await page.goto('about:blank');
    await openCode(page, size);
    await page.locator('#code-panel-close').click();
    const code = page.locator('#code-prompt');
    await expect(code.locator('a[href="#/voice"], .nc-mic, .nc-voice')).toHaveCount(0);
    await expect(code.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
    await page.locator('#code-input').fill('Compare the plans');
    expect(await panel(code)).toEqual(nice);
    const model = code.locator('#code-model .mode-menu-trigger');
    const send = code.locator('#code-send');
    const mode = code.locator('#code-mode .mode-menu-trigger');
    const rect = await model.boundingBox();
    expect(rect.x).toBeGreaterThan((await mode.boundingBox()).x + 200);
    expect((await send.boundingBox()).x - rect.x - rect.width).toBeLessThan(12);
    for (const width of [800, 520, 360]) {
      await page.setViewportSize({ width, height: 600 });
      await page.locator('#code-input').fill('');
      await page.locator('#code-session').focus();
      for (const button of [mode, model, send]) {
        await expect(button).toBeVisible();
        const box = await button.boundingBox();
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
    }
  });

  test('the square Stop button replaces Send while Code works and drops a late reply', async ({ page }) => {
    await openCode(page, { width: 1520, height: 960 });
    const input = page.locator('#code-input');
    const send = page.locator('#code-send');
    const working = page.locator('.code-msg-working');
    await expect(send).toHaveAccessibleName('Send');
    await scriptModel(page, ['click', 'Escape'].map(() => ({
      hold: true, content: [{ type: 'text', text: 'Discard this reply.' }], stop_reason: 'end_turn',
    })));
    for (const method of ['click', 'Escape']) {
      await input.fill('Review the latest changes');
      const meter = page.locator('#code-ctx');
      const estimate = await meter.getAttribute('aria-label');
      expect(estimate).toMatch(/about [1-9]/);
      await input.press('Enter');
      await page.waitForFunction(() => typeof window.__letGo === 'function');
      await expect(working).toContainText('Working…');
      expect(await meter.getAttribute('aria-label')).toBe(estimate);
      await expect(send).toHaveAccessibleName('Stop');
      const square = send.locator('.nc-stop-square');
      await expect(square).toBeVisible();
      const box = await square.boundingBox();
      expect(box.width).toBe(box.height);
      await input.fill('My next draft');
      if (method === 'click') await send.click();
      else await input.press('Escape');
      await expect(send).toHaveAccessibleName('Stopping');
      await expect(send).toHaveAttribute('aria-disabled', 'true');
      await letGo(page);
      await expect(working).toHaveCount(0);
      await expect(send).toHaveAccessibleName('Send');
      await expect(send).toBeEnabled();
      await expect(square).toHaveCount(0);
      await expect(input).toHaveValue('My next draft');
      await expect(page.locator('#code-thread')).not.toContainText('Discard this reply.');
    }
  });

  test('the model menu opens inside the window, and its button gives way in a narrow prompt', async ({ page }) => {
    const rect = (loc) => loc.evaluate(el => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) }; });
    for (const [width, height] of [[1280, 800], [800, 600], [520, 600]]) {
      await openCode(page, { width, height });
      // The signed-out start-up is over.
      await page.waitForFunction(() => State.get('guestMode') === true);
      const trigger = page.locator('#code-model .mode-menu-trigger');
      const pop = page.locator('#code-model .mode-menu-pop');
      // No native select: the model is a button that names it.
      await expect(page.locator('.code-prompt select')).toHaveCount(0);
      await expect(trigger).toHaveAttribute('aria-label', /^Model: ./);
      await trigger.click();
      await expect(pop).toBeVisible();
      const menu = await rect(pop);
      // Under the banner above the app, when there is one.
      const head = await page.evaluate(() => { const b = document.getElementById('app-banners'); return b ? Math.round(b.getBoundingClientRect().bottom) : 0; });
      expect(menu.top).toBeGreaterThanOrEqual(head);
      expect(menu.bottom).toBeLessThanOrEqual(height);
      expect(menu.left).toBeGreaterThanOrEqual(0);
      expect(menu.right).toBeLessThanOrEqual(width);
      // Beside its button, never over it (a button mid-window has room for
      // the whole list on neither side): a second click closes it, and picks nothing.
      const button = await rect(trigger);
      expect(menu.bottom <= button.top || menu.top >= button.bottom, 'the menu lies over its button at ' + width + 'x' + height).toBe(true);
      const model = await page.locator('#code-model').getAttribute('data-value');
      await trigger.click();
      await expect(pop).toBeHidden();
      expect(await page.locator('#code-model').getAttribute('data-value')).toBe(model);
      await trigger.click();
      await expect(pop).toBeVisible();
      // Its last row is still reached, and seen.
      await page.keyboard.press('End');
      expect(await pop.evaluate(el => { const a = document.activeElement.getBoundingClientRect(), p = el.getBoundingClientRect(); return el.contains(document.activeElement) && a.top >= p.top && a.bottom <= p.bottom; })).toBe(true);
      await page.keyboard.press('Escape');
      await trigger.click();
      // Its rows sit under their group's name, the current model checked and in hand.
      await expect(pop.locator('.mode-menu-group-name').first()).toHaveText('LaForge');
      // What is true of every priced model is said once, as the group's description.
      const about = await pop.locator('.mode-menu-group').first().getAttribute('aria-describedby');
      await expect(page.locator('[id="' + about + '"]')).toHaveText(/asks first/);
      await expect(pop.locator('.mode-menu-item[aria-checked="true"]')).toBeFocused();
      await expect(pop.locator('.mode-menu-key')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(pop).toBeHidden();
      await expect(trigger).toBeFocused();
      // A long name is cut short before the bar's controls leave the prompt's box.
      await page.locator('#code-model .mode-menu-label').evaluate(el => { el.textContent = 'A model with a very long name indeed '.repeat(5); });
      const prompt = await rect(page.locator('.code-prompt'));
      for (const sel of ['#code-model .mode-menu-trigger', '#code-mode .mode-menu-trigger', '#code-send']) {
        const r = await rect(page.locator(sel));
        expect(r.left, sel + ' at ' + width).toBeGreaterThanOrEqual(prompt.left);
        expect(r.right, sel + ' at ' + width).toBeLessThanOrEqual(prompt.right);
      }
      expect(await page.locator('#code-model .mode-menu-label').evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
    }
  });

  test('typing a model\'s name in the menu goes to it, and nowhere else', async ({ page }) => {
    await openCode(page, { width: 1280, height: 800 });
    const menu = page.locator('#code-model');
    const pop = menu.locator('.mode-menu-pop');
    const model = () => menu.getAttribute('data-value');
    const was = await model();
    await menu.locator('.mode-menu-trigger').click();
    await expect(pop).toBeVisible();
    // "gp" is also the app's chord for Profile, "gh" for Home, and "?" opens the shortcuts: none of them here.
    await page.keyboard.type('gp');
    await expect(pop.locator('.mode-menu-item:focus .mode-menu-name-text')).toHaveText(/^GP/i);
    expect(new URL(page.url()).hash).toBe('#/code');
    await page.waitForTimeout(800);
    await page.keyboard.type('gh');
    await page.keyboard.type('?');
    expect(new URL(page.url()).hash).toBe('#/code');
    await expect(page.locator('#shortcut-help.open')).toHaveCount(0);
    await expect(pop).toBeVisible();
    // A name of two words is typed with its space, which presses nothing.
    await page.waitForTimeout(800);
    await page.keyboard.type('claude s');
    await expect(pop.locator('.mode-menu-item:focus .mode-menu-name-text')).toHaveText(/^Claude S/);
    await expect(pop).toBeVisible();
    expect(await model()).toBe(was);
    // With nothing being typed, Space presses the row in hand, as Enter does.
    await page.waitForTimeout(800);
    const picked = await pop.locator('.mode-menu-item:focus').getAttribute('data-value');
    await page.keyboard.press('Space');
    await expect(pop).toBeHidden();
    expect(await model()).toBe(picked);
    expect(new URL(page.url()).hash).toBe('#/code');
  });

  test('the model menu shows every model\'s name whole, in every theme', async ({ page }) => {
    await openCode(page, { width: 1280, height: 800 });
    const themes = await page.evaluate(() => Theme.list().map(t => t.id || t));
    expect(themes.length).toBeGreaterThan(5);
    for (const id of themes) {
      await setTheme(page, id);
      await page.locator('.code-view #code-input').waitFor({ state: 'visible' });
      await page.locator('#code-model .mode-menu-trigger').click();
      const pop = page.locator('#code-model .mode-menu-pop');
      await expect(pop).toBeVisible();
      const seen = await pop.evaluate(el => {
        const r = el.getBoundingClientRect();
        return {
          rows: el.querySelectorAll('.mode-menu-item').length,
          cut: [...el.querySelectorAll('.mode-menu-name-text')].filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.textContent),
          // A note that has wrapped, or run under its name.
          wrapped: [...el.querySelectorAll('.mode-menu-item')].filter(i => i.getBoundingClientRect().height > 44).length,
          inside: r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight,
          opaque: getComputedStyle(el).backgroundColor,
        };
      });
      expect(seen.rows, id).toBeGreaterThan(1);
      expect(seen.cut, id).toEqual([]);
      expect(seen.wrapped, id).toBe(0);
      expect(seen.inside, id).toBe(true);
      expect(seen.opaque, id).not.toMatch(/rgba\(.*,\s*0(\.\d+)?\)$/);
      await page.keyboard.press('Escape');
      await expect(pop).toBeHidden();
    }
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
    // One call that sets a task list, then an answer.
    await scriptModel(page, taskScript());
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

  test('a reopened session shows its latest message', async ({ page }) => {
    const thread = Array.from({ length: 12 }, (_, i) => turn(i)).flat();
    const sessions = [session(2, thread), session(1, turn(0))];
    for (const size of [{ width: 1280, height: 800 }, { width: 800, height: 600 }]) {
      // On opening the folder, with its latest session.
      await openCode(page, { ...size, sessions });
      await expect(page.locator('.code-thread .code-msg').last()).toContainText('Reopened.');
      expect(await page.locator('#code-thread').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
      await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
      // And on coming back to it from another session.
      await page.locator('#code-session').click();
      await page.locator('#code-session-pop .code-session-row .code-session-item').nth(1).click();
      await expect(page.locator('#code-session')).toContainText('Session number 1');
      await page.locator('#code-session').click();
      await page.locator('#code-session-pop .code-session-row .code-session-item').filter({ hasText: 'Session number 2' }).click();
      await expect(page.locator('.code-thread .code-msg').last()).toContainText('Reopened.');
      await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
    }
    // It keeps to the last line as the window changes size around it. (A
    // real window is laid out at each size on the way. The signed-out
    // start-up is over by now, so each reading is of a page at rest.)
    await page.waitForFunction(() => State.get('guestMode') === true);
    await settled(page);
    for (const height of [700, 640, 600]) {
      await page.setViewportSize({ width: 800, height });
      await settled(page);
      await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
    }
    // And as a draft grows in the prompt.
    await page.locator('#code-input').click();
    for (let i = 0; i < 4; i++) { await page.keyboard.type('line'); await page.keyboard.press('Shift+Enter'); }
    await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
    // And as more is typed on a line of it: the prompt measures itself by
    // shrinking and growing back, and ends the size it was.
    await page.keyboard.type('more');
    await settled(page);
    expect(await fromFoot(page)).toBeLessThanOrEqual(1);
    await page.locator('#code-input').fill('');
  });

  test('a thread the reader has moved stays where they put it', async ({ page }) => {
    const thread = Array.from({ length: 12 }, (_, i) => turn(i)).flat();
    await openCode(page, { width: 1280, height: 800, sessions: [session(1, thread)] });
    // Once the page has settled.
    await page.waitForFunction(() => State.get('guestMode') === true);
    await settled(page);
    await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
    const top = () => page.locator('#code-thread').evaluate(el => Math.round(el.scrollTop));
    // Where it comes to rest: a wheel or a key scrolls over several frames.
    const rest = async () => { let was = -1, now = await top(); while (now !== was) { await page.waitForTimeout(150); was = now; now = await top(); } return now; };
    const stays = async (at) => {
      // The window changes size, a draft grows, time passes: it has not moved.
      await page.setViewportSize({ width: 1280, height: 700 });
      await settled(page);
      await page.locator('#code-input').fill(lines(4));
      await settled(page);
      expect(await top()).toBe(at);
      await page.locator('#code-input').fill('');
      await page.setViewportSize({ width: 1280, height: 800 });
      await settled(page);
      expect(await top()).toBe(at);
    };
    // By the wheel.
    await page.locator('#code-thread').hover();
    await page.mouse.wheel(0, -400);
    await expect.poll(() => fromFoot(page)).toBeGreaterThan(300);
    await stays(await rest());
    // Back at the foot it keeps to it again.
    await page.locator('#code-thread').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await settled(page);
    await page.setViewportSize({ width: 1280, height: 700 });
    await settled(page);
    await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1280, height: 800 });
    await settled(page);
    // By the keyboard, long after a click on a message's text: the keys go
    // to the page, not to the thread.
    await page.locator('.code-thread .code-msg-user').last().click();
    await page.waitForTimeout(1300);
    await page.keyboard.press('PageUp');
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => fromFoot(page)).toBeGreaterThan(300);
    await stays(await rest());
    // By something that sends no key or wheel at all (a screen reader, a script).
    await page.locator('#code-thread').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await settled(page);
    await page.waitForTimeout(1100);
    await page.locator('#code-thread').evaluate(el => el.scrollBy(0, -250));
    await stays(await rest());
    // A step opened at the foot: the reader stays with what they opened.
    await page.locator('#code-thread').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await settled(page);
    await page.locator('.code-thread details summary').last().click();
    await settled(page);
    expect(await fromFoot(page)).toBeGreaterThan(4);
    await stays(await rest());
  });

  test('a running turn leaves the reader where they have scrolled to', async ({ page }) => {
    const thread = Array.from({ length: 12 }, (_, i) => turn(i)).flat();
    await openCode(page, { width: 1280, height: 800, sessions: [session(1, thread)] });
    await page.waitForFunction(() => State.get('guestMode') === true);
    await settled(page);
    const top = () => page.locator('#code-thread').evaluate(el => Math.round(el.scrollTop));
    const rest = async () => { let was = -1, now = await top(); while (now !== was) { await page.waitForTimeout(150); was = now; now = await top(); } return now; };
    const up = async () => {
      await page.locator('#code-thread').hover();
      await page.mouse.wheel(0, -500);
      await expect.poll(() => fromFoot(page)).toBeGreaterThan(300);
      return rest();
    };
    // Signed out, the message can't go: the reason is shown, and shown
    // again from wherever the reader is when they try once more.
    await page.locator('#code-input').fill('Do a job');
    await page.locator('#code-input').press('Enter');
    await expect(page.locator('.code-msg-error')).toHaveCount(1);
    await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
    await up();
    await page.locator('#code-input').press('Enter');
    await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
    await expect(page.locator('.code-msg-error')).toHaveCount(1);

    const long = Array.from({ length: 30 }, (_, i) => 'Line ' + (i + 1) + ' of what was found.').join('\n\n');
    await scriptModel(page, [
      { hold: true, content: [{ type: 'text', text: 'Reading the file first.' }, { type: 'tool_use', id: 'tu_1', name: 'read_file', input: { path: 'README.md' } }], stop_reason: 'tool_use' },
      { hold: true, content: [{ type: 'text', text: 'Now the tests.' }, { type: 'tool_use', id: 'tu_2', name: 'run_command', input: { command: 'npm test' } }], stop_reason: 'tool_use' },
      { hold: true, content: [{ type: 'text', text: long }], stop_reason: 'end_turn' },
    ]);
    // Their own message is shown, and the turn is followed from its foot.
    await up();
    await page.locator('#code-input').press('Enter');
    await expect(page.locator('.code-msg-working')).toBeVisible();
    await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
    // They scroll up to read: a step lands below, and they stay.
    let at = await up();
    await letGo(page);
    await expect(page.locator('#code-thread')).toContainText('Reading the file first.');
    await expect(page.locator('#code-thread')).toContainText('README.md');
    await settled(page);
    expect(await top()).toBe(at);
    // A question the turn waits on is shown, with the focus on its answer.
    await letGo(page);
    await expect(page.locator('.code-ask [data-answer="once"]')).toBeFocused();
    await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
    // Answered from further up: the card going, the step, and the turn's
    // last message leave them there.
    at = await up();
    // A question just shown ignores Enter for a moment, so a key meant for
    // the prompt box cannot answer it.
    await page.waitForTimeout(800);
    await page.keyboard.press('Enter');
    await expect(page.locator('.code-ask')).toHaveCount(0);
    await expect(page.locator('#code-thread')).toContainText('npm test');
    await settled(page);
    expect(await top()).toBe(at);
    await letGo(page);
    await expect(page.locator('#code-thread')).toContainText('Line 30 of what was found.');
    await expect(page.locator('.code-msg-working')).toHaveCount(0);
    await settled(page);
    expect(await top()).toBe(at);
    expect(await fromFoot(page)).toBeGreaterThan(600);
    // Back at the foot by their own scroll, the next turn is followed.
    await page.locator('#code-thread').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await settled(page);
    await scriptModel(page, [{ hold: true, content: [{ type: 'text', text: long }], stop_reason: 'end_turn' }]);
    await page.locator('#code-input').fill('And again');
    await page.locator('#code-input').press('Enter');
    await expect(page.locator('.code-msg-working')).toBeVisible();
    await letGo(page);
    await expect(page.locator('.code-msg-working')).toHaveCount(0);
    await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
  });

  test('a turn is followed past a screenshot, whose picture arrives late', async ({ page }) => {
    const thread = Array.from({ length: 12 }, (_, i) => turn(i)).flat();
    await openCode(page, { width: 1280, height: 800, sessions: [session(1, thread)], browser: true });
    const look = (id) => ({ hold: true, content: [{ type: 'tool_use', id, name: 'browser_screenshot', input: {} }], stop_reason: 'tool_use' });
    await scriptModel(page, [
      look('tu_1'),
      { hold: true, content: [{ type: 'tool_use', id: 'tu_2', name: 'read_file', input: { path: 'README.md' } }], stop_reason: 'tool_use' },
      look('tu_3'),
      { hold: true, content: [{ type: 'text', text: 'It looks right.' }], stop_reason: 'end_turn' },
    ]);
    await page.locator('#code-input').fill('Look at the page');
    await page.locator('#code-input').press('Enter');
    const shots = page.locator('.code-thread .code-step-shot');
    const loaded = (n) => expect.poll(() => shots.evaluateAll(all => all.filter(i => i.complete && i.naturalHeight > 0).length)).toBe(n);
    // The reader touches nothing: after each step, the last line is shown.
    await letGo(page);
    await loaded(1);
    await settled(page);
    expect(await shots.first().evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThan(100);
    await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
    await letGo(page);
    await expect(page.locator('#code-thread')).toContainText('README.md');
    await settled(page);
    await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
    await letGo(page);
    await loaded(2);
    await settled(page);
    await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
    await letGo(page);
    await expect(page.locator('#code-thread')).toContainText('It looks right.');
    await expect(page.locator('.code-msg-working')).toHaveCount(0);
    await settled(page);
    expect(await fromFoot(page)).toBeLessThanOrEqual(1);
  });

  test('what arrives under a reader further up is offered, one press away', async ({ page }) => {
    // Leave a full page above the reader even with compact fallback fonts.
    const thread = Array.from({ length: 20 }, (_, i) => turn(i)).flat();
    const long = Array.from({ length: 30 }, (_, i) => 'Line ' + (i + 1) + ' of what was found.').join('\n\n');
    const latest = page.locator('#code-latest');
    const top = () => page.locator('#code-thread').evaluate(el => Math.round(el.scrollTop));
    // Where it comes to rest: a wheel scrolls over several frames.
    const rest = async () => {
      let was = -1, now = await top();
      while (now !== was) { await page.waitForTimeout(150); was = now; now = await top(); }
      return now;
    };
    const up = async () => {
      await page.locator('#code-thread').hover();
      await page.mouse.wheel(0, -500);
      await expect.poll(() => fromFoot(page)).toBeGreaterThan(300);
      return rest();
    };
    for (const [width, height] of [[1280, 800], [800, 600]]) {
      await openCode(page, { width, height, sessions: [session(1, thread)] });
      await scriptModel(page, [
        { hold: true, content: [{ type: 'text', text: 'Reading the file first.' }, { type: 'tool_use', id: 'tu_1', name: 'read_file', input: { path: 'README.md' } }], stop_reason: 'tool_use' },
        { hold: true, content: [{ type: 'text', text: long }], stop_reason: 'end_turn' },
      ]);
      await page.locator('#code-input').fill('Do a job');
      await page.locator('#code-input').press('Enter');
      await expect(page.locator('.code-msg-working')).toBeVisible();
      // Scrolling up alone offers nothing.
      const at = await up();
      await expect(latest).toBeHidden();
      // A step lands below: offered, over the thread's lower edge, inside
      // the chat column, and the reader has not moved.
      await letGo(page);
      await expect(page.locator('#code-thread')).toContainText('Reading the file first.');
      await expect(latest).toBeVisible();
      expect(await top()).toBe(at);
      const box = await latest.boundingBox();
      const m = await measure(page);
      const chat = await page.locator('.code-chat').boundingBox();
      expect(box.y).toBeGreaterThanOrEqual(m.thread.top);
      expect(Math.round(box.y + box.height)).toBeLessThanOrEqual(m.thread.bottom);
      expect(box.x).toBeGreaterThanOrEqual(chat.x);
      expect(box.x + box.width).toBeLessThanOrEqual(chat.x + chat.width);
      expect(box.height).toBeLessThan(40);
      expect(m.view.room).toBe(0);
      // The wheel over it scrolls the thread under it.
      await latest.hover();
      await page.mouse.wheel(0, -120);
      await expect.poll(top).toBeLessThan(at);
      await expect(latest).toBeVisible();
      // With Ctrl it is a zoom or a pinch: the thread stays. (Sent as an
      // event: what a real Ctrl+wheel does besides is the platform's.)
      const here = await rest();
      const turnWheel = (deltaY, deltaMode, ctrlKey) => latest.evaluate((el, init) => { el.dispatchEvent(new WheelEvent('wheel', init)); }, { deltaY, deltaMode, ctrlKey });
      await turnWheel(-120, 0, true);
      expect(await rest()).toBe(here);
      // The same with the Control key held, off the Mac.
      const onPlatform = (name) => page.evaluate((name) => { Object.defineProperty(Navigator.prototype, 'platform', { configurable: true, get: () => name }); }, name);
      const real = await page.evaluate(() => navigator.platform);
      await onPlatform('Linux x86_64');
      await page.keyboard.down('Control');
      await turnWheel(-120, 0, true);
      await page.keyboard.up('Control');
      expect(await rest()).toBe(here);
      // On a Mac a wheel with the Control key held scrolls, as it does over
      // the thread. A pinch says Ctrl with no key held, and scrolls nothing.
      await onPlatform('MacIntel');
      await turnWheel(-120, 0, true);
      expect(await rest()).toBe(here);
      await page.keyboard.down('Control');
      await turnWheel(-120, 0, true);
      expect(await rest()).toBe(here - 120);
      await turnWheel(120, 0, true);
      expect(await rest()).toBe(here);
      await page.keyboard.up('Control');
      await turnWheel(-120, 0, true);
      expect(await rest()).toBe(here);
      // The key down before the page could hear it: the pointer says so as it moves.
      const pointer = (ctrlKey) => page.evaluate((ctrlKey) => { document.body.dispatchEvent(new MouseEvent('mousemove', { ctrlKey, bubbles: true })); }, ctrlKey);
      await pointer(true);
      await turnWheel(-120, 0, true);
      expect(await rest()).toBe(here - 120);
      await turnWheel(120, 0, true);
      expect(await rest()).toBe(here);
      await pointer(false);
      await turnWheel(-120, 0, true);
      expect(await rest()).toBe(here);
      await onPlatform(real);
      // By the wheel itself, where the browser is on a Mac.
      if (/Mac/i.test(real)) {
        await page.keyboard.down('Control');
        await page.mouse.wheel(0, -120);
        await expect.poll(top).toBe(here - 120);
        await page.mouse.wheel(0, 120);
        await expect.poll(top).toBe(here);
        await page.keyboard.up('Control');
        expect(await rest()).toBe(here);
      }
      // A wheel that counts in lines scrolls by the thread's line, and one
      // that counts in pages by what the thread shows.
      const { line, high } = await page.locator('#code-thread').evaluate(el => {
        const s = getComputedStyle(el);
        return { line: parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.2, high: el.clientHeight };
      });
      expect(line).toBeGreaterThan(10);
      await turnWheel(-3, 1);
      expect(Math.abs(await top() - (here - 3 * line))).toBeLessThanOrEqual(1);
      expect(here - 3 * line).toBeGreaterThan(high);
      await turnWheel(-1, 2);
      expect(Math.abs(await top() - (here - 3 * line - high))).toBeLessThanOrEqual(1);
      await expect(latest).toBeVisible();
      // One press: the latest line, and the turn is followed again.
      await latest.click();
      await expect(latest).toBeHidden();
      await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
      // Offered again for the turn's last message; from the keyboard the
      // focus goes on to the prompt box.
      await up();
      await letGo(page);
      await expect(page.locator('#code-thread')).toContainText('Line 30 of what was found.');
      await expect(latest).toBeVisible();
      await latest.focus();
      await page.keyboard.press('Enter');
      await expect(latest).toBeHidden();
      await expect(page.locator('#code-input')).toBeFocused();
      await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
      // Gone, too, when the reader scrolls down to the foot themselves.
      await scriptModel(page, [{ hold: true, content: [{ type: 'text', text: long }], stop_reason: 'end_turn' }]);
      await page.locator('#code-input').fill('And again');
      await page.locator('#code-input').press('Enter');
      await expect(page.locator('.code-msg-working')).toBeVisible();
      await up();
      await letGo(page);
      await expect(latest).toBeVisible();
      await page.locator('#code-thread').hover();
      await page.mouse.wheel(0, 20000);
      await expect(latest).toBeHidden();
      await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
    }
  });

  test('the way down keeps its fill under the pointer, in every theme', async ({ page }) => {
    const thread = Array.from({ length: 12 }, (_, i) => turn(i)).flat();
    await openCode(page, { width: 1280, height: 800, sessions: [session(1, thread)] });
    const themes = await page.evaluate(() => Theme.list().map(t => t.id));
    expect(themes.length).toBeGreaterThan(8);
    const latest = page.locator('#code-latest');
    const fill = () => latest.evaluate(el => getComputedStyle(el).backgroundColor);
    for (const id of themes) {
      await setTheme(page, id);
      await settled(page);
      // Shown by hand over a reader further up: a turn in each theme would
      // say no more about how it is painted.
      await page.locator('#code-thread').hover();
      await page.mouse.wheel(0, -500);
      await expect.poll(() => fromFoot(page), id).toBeGreaterThan(300);
      await latest.evaluate(el => { el.hidden = false; });
      await page.mouse.move(0, 0);
      const rest = await fill();
      await latest.hover();
      // Opaque both ways (an `rgb(`, with no alpha): most themes' hover
      // wash is see-through, and message text would show through it.
      expect(rest, id).toMatch(/^rgb\(/);
      expect(await fill(), id).toBe(rest);
      expect(await latest.evaluate(el => getComputedStyle(el).backgroundImage), id).not.toBe('none');
    }
  });

  test('axe finds nothing wrong with Code, in the light and the dark LaForge', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openCode(page, { width: 1280, height: 800, sessions: [session(1, [...turn(0, 'error'), ...turn(1)])] });
    const found = [];
    for (const theme of ['nice', 'nice-dark']) {
      await setTheme(page, theme);
      await page.locator('#code-input').waitFor();
      found.push(...await faults(page, theme));
      for (const [press, there] of [['#code-session', '#code-session-pop'], ['#code-model .mode-menu-trigger', '#code-model .mode-menu-pop']]) {
        await page.locator(press).click();
        await page.locator(there).waitFor();
        found.push(...await faults(page, `${theme} ${there}`));
        await page.keyboard.press('Escape');
      }
    }
    expect(found).toEqual([]);
  });

  test('coming back to Code shows the latest message above an open task list', async ({ page }) => {
    const thread = Array.from({ length: 12 }, (_, i) => turn(i)).flat();
    await openCode(page, { width: 1280, height: 800, sessions: [session(1, thread)] });
    await scriptModel(page, taskScript());
    await page.locator('#code-input').fill('Do a job');
    await page.locator('#code-input').press('Enter');
    await expect(page.locator('#code-thread')).toContainText('Stopping here.');
    await expect(page.locator('.code-task').first()).toBeVisible();
    // Another page and back: the view is drawn again, task list and all.
    await page.evaluate(() => { location.hash = '#/settings'; });
    await expect(page.locator('.code-view')).toHaveCount(0);
    await page.evaluate(() => { location.hash = '#/code'; });
    await expect(page.locator('.code-task').first()).toBeVisible();
    await expect(page.locator('#code-thread')).toContainText('Stopping here.');
    await expect.poll(() => fromFoot(page)).toBeLessThanOrEqual(1);
  });
});

test("no word stands alone in Code's own notes", async ({ page }) => {
  await openCode(page, { width: 1180, height: 800 });
  await page.addStyleTag({ content: '.code-thread-empty { max-width:var(--at, 360px) !important; }' });
  for (const at of [180, 220, 260, 300, 340, 360]) {
    await page.evaluate((w) => document.documentElement.style.setProperty('--at', w + 'px'), at);
    expect(await alone(page, '.code-thread-empty p'), `${at}px`).toEqual([]);
  }
  await page.getByRole('button', { name: /^Permission mode:/ }).click();
  await expect(page.locator('.mode-menu-note').first()).toBeVisible();
  expect(await alone(page, '.mode-menu-note')).toEqual([]);
  await page.keyboard.press('Escape');
  await page.locator('#code-tab-diff').click();
  await expect(page.locator('.code-tree-err').first()).toBeVisible();
  for (const width of [800, 900, 1024, 1180, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    for (const at of [13, 14, 15]) {
      await page.evaluate((px) => { document.querySelector('.code-tree-err').style.fontSize = px + 'px'; }, at);
      expect(await alone(page, '.code-tree-err'), `Diff in a ${width}px window, ${at}px letters`).toEqual([]);
    }
  }
});

// 16-BIT sets the words of a page larger than the terminal's: only the top
// of every line in it showed.
test('the terminal shows every line whole in every theme', async ({ page }) => {
  await openCode(page, { width: 1300, height: 850, terminal: '$ ls -la\r\n\x1b[34mgypsy|jumped\x1b[0m README.md\r\n' + 'x'.repeat(400) + '\r\n$ ' });
  await page.locator('#code-tab-terminal').click();
  await expect(page.locator('.xterm-rows')).toContainText('gypsy|jumped');
  for (const id of await page.evaluate(() => Theme.list().map(t => t.id))) {
    await setTheme(page, id);
    if (!(await page.locator('.xterm-rows').isVisible())) await page.locator('#code-tab-terminal').click();
    // Each line's words inside its row and the panel, lines that don't touch,
    // and letters as wide as the columns they are counted in.
    await expect.poll(() => page.evaluate(() => {
      const panel = document.querySelector('.term-holder').getBoundingClientRect(), screen = document.querySelector('.xterm-screen').getBoundingClientRect();
      const rows = [...document.querySelectorAll('.xterm-rows > div')].filter(row => row.textContent.trim());
      const wrong = rows.length > 3 ? [] : ['no lines'];
      let full = false;
      for (const row of rows) {
        const r = row.getBoundingClientRect(), span = row.querySelector('span'), words = document.createRange();
        words.selectNodeContents(row);
        const w = words.getBoundingClientRect(), text = row.textContent.trim().slice(0, 12);
        if (r.top - w.top > 1 || w.bottom - r.bottom > 1) wrong.push('cut: ' + text);
        if (w.right > panel.right + 1) wrong.push('too wide: ' + text);
        if (r.height < 1.1 * parseFloat(getComputedStyle(span).fontSize)) wrong.push('touches the next: ' + text);
        if (/^x+$/.test(text) && !full) { full = true; if (Math.abs(w.width - screen.width) > 4) wrong.push(`${Math.round(w.width)} of ${Math.round(screen.width)} px wide: ` + text); }
      }
      return wrong;
    }), { message: id }).toEqual([]);
  }
});
