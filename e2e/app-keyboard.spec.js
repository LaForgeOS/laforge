import { test, expect } from './test.js';
import { openChat, send } from './verification-chat.js';

const files = {
  'schema.sql': 'CREATE TABLE tickets(title TEXT);',
  'server.js': `export async function handle(action, fields, db) {
    if (action === 'add') await db.run('INSERT INTO tickets VALUES (?)', [fields.title]);
    if (action === 'remove') await db.run('DELETE FROM tickets', []);
    return { action, rows: await db.all('SELECT title FROM tickets ORDER BY rowid') };
  }`,
  'view.js': `import _ from 'lodash';
  export function render(state) {
    if (state.action === 'remove') return '<h1>All tickets removed</h1>';
    return '<h1>Tickets</h1><form data-action="add">'
      + '<label for="title">Title</label><input name="title" id="title" required>'
      + '<button type="button" data-action="cancel">Cancel</button>'
      + '<button type="submit" data-action="wrong" disabled>Unavailable</button>'
      + '<button type="submit">Add</button></form>'
      + state.rows.map(row => '<p>' + _.escape(row.title) + '</p>').join('')
      + (state.rows.length ? '<button data-action="remove">Remove all</button>' : '');
  }`,
};

async function openPreview(page, baseURL) {
  const local = new URL(baseURL).origin;
  await page.route(url => url.origin !== local, route => route.abort());
  await page.routeWebSocket(/.*/, socket => socket.close());
  await page.goto('./#/');
  await page.evaluate(async project => {
    if (typeof AppRunner === 'undefined') await LazyViews.load('AppWorkbench');
    const mount = document.createElement('div');
    mount.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:white';
    document.body.appendChild(mount);
    window.preview = await AppRunner.open(project, { mount });
    mount.firstChild.style.cssText = 'width:100%;height:100%;border:none';
  }, files);

  return page.frameLocator('.nc-app-frame');
}

test('native keyboard navigation, announcements and focus survive app renders', async ({ page, baseURL, browserName }) => {
  const app = await openPreview(page, baseURL);
  const title = app.getByRole('textbox', { name: 'Title' });
  const add = app.getByRole('button', { name: 'Add', exact: true });
  const status = app.getByRole('status');
  await expect(status).toHaveAttribute('aria-live', 'polite');
  await expect(status).toHaveAttribute('aria-atomic', 'true');
  await expect(status).toHaveText('');
  await title.fill('Maple');
  // Enter submits via Add, never the preceding Cancel or disabled submitter.
  await page.keyboard.press('Enter');
  await expect(app.getByText('Maple')).toBeVisible();
  await expect(title).toBeFocused();
  await expect(status).toHaveText('Add completed.');

  // WebKit's full keyboard navigation uses Option+Tab to include buttons.
  const tab = (back = false) => page.keyboard.press(
    (browserName === 'webkit' ? 'Alt+' : '') + (back ? 'Shift+' : '') + 'Tab');
  await tab();
  await expect(app.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await tab(true);
  await expect(title).toBeFocused();
  await page.keyboard.type('Birch');
  await tab();
  await tab();
  await expect(add).toBeFocused();
  await expect(add).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Space');
  await expect(app.getByText('Birch')).toBeVisible();
  await expect(add).toBeFocused();
  await tab();
  await expect(app.getByRole('button', { name: 'Remove all' })).toBeFocused();
  await page.keyboard.press('Space');
  // The focused control and every alternative control disappeared.
  await expect(app.getByRole('heading', { name: 'All tickets removed' })).toBeFocused();
  await expect(status).toHaveText('Remove completed.');
  await page.evaluate(() => window.preview.close());
});

test('repeated saves announce separately and a newer error cancels pending success', async ({ page, baseURL }) => {
  const app = await openPreview(page, baseURL);
  const title = app.getByRole('textbox', { name: 'Title' });
  const status = app.getByRole('status');
  async function save(name) {
    await title.fill(name);
    await title.press('Enter');
    await expect(app.getByText(name, { exact: true })).toBeVisible();
  }
  // VoiceOver suppressed the second identical message on the old node,
  // even after an empty interval. Require a fresh, single live region.
  await save('Oak');
  await expect(status).toHaveText('Add completed.');
  const first = await status.evaluateHandle(node => node);
  await save('Pine');
  await expect(status).toHaveText('Add completed.');
  expect(await first.evaluate(node => node.isConnected)).toBe(false);
  await first.dispose();
  await expect(status).toHaveCount(1);
  await save('Elm');
  // A failed host action does not pass through the manual submit handler.
  // Reporting the error itself must cancel the outstanding announcement.
  await page.evaluate(() => window.preview.act('missing', {}).catch(() => {}));
  await expect(app.getByRole('alert')).toContainText('No available button');
  // Observe beyond the delayed success window using the frame's real
  // clock. WebKit does not install Playwright's clock in an opaque frame.
  await status.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
  await expect(status).toHaveText('');
  await page.evaluate(() => window.preview.close());
});

async function repair(page, baseURL, broken, fixed) {
  const fence = (name, body) => '~~~' + name + '\n' + body + '\n~~~';
  const project = source => Object.entries(source).map(([name, code]) => fence(name, code)).join('\n');
  const checks = [
    { action:'add', fields:{ title:'Maple' }, text:'Maple', sql:'SELECT title FROM tickets', rows:[{ title:'Maple' }] },
    { action:'load', text:'Maple', sql:'SELECT COUNT(*) AS n FROM tickets', rows:[{ n:1 }] },
  ];
  const { calls, messages } = await openChat(page, baseURL, [project(fixed)]);
  await page.getByRole('button', { name: /^Add files and tools/ }).click();
  await page.getByRole('button', { name: 'Build and verify', exact: true }).click();
  await page.getByRole('button', { name: 'Full app', exact: true }).click();
  await send(page, project({ ...broken, checks: JSON.stringify(checks) }));
  const reply = page.locator('.nc-msg-assistant');
  await expect(reply).toContainText('2/2 app checks passed');
  await expect(reply).toContainText('1 repair');
  expect(calls).toHaveLength(1);
  expect((await messages())[1].appBuild.files).toEqual(fixed);
  return { reply, prompt: JSON.stringify(calls[0].messages) };
}

test('repairs reversed focus order and a field hidden from screen readers in one pass', async ({ page, baseURL }) => {
  const fixed = { ...files, 'style.css': 'form { display:flex; flex-direction:column }' };
  const broken = {
    ...fixed,
    'view.js': fixed['view.js'].replace('<input name=', '<input aria-hidden="true" name='),
    'style.css': 'form { display:flex; flex-direction:column-reverse }',
  };
  const { reply, prompt } = await repair(page, baseURL, broken, fixed);
  await expect(reply).toContainText(/Repaired and rechecked · .*screen reader semantics.*focus order/);
  expect(prompt).toMatch(/FAIL +Accessibility · initial view · [^·]*focus order/i);
  expect(prompt).toMatch(/FAIL +Accessibility · initial view · [^·]*screen reader/i);
  await page.getByRole('button', { name: 'Open app' }).click();
  const app = page.frameLocator('.nc-app-frame');
  await expect(app.getByRole('textbox', { name: 'Title' })).toBeVisible();
  const tree = await app.locator('#app').ariaSnapshot();
  expect(tree).toMatch(/textbox "Title"[\s\S]*button "Cancel"[\s\S]*button "Add"/);
});

test('repairs an assertive form while preserving a separate live count', async ({ page, baseURL }) => {
  const fixed = {
    ...files,
    'view.js': files['view.js'].replace('</form>', `</form><p aria-live="polite">Tickets saved: ' + state.rows.length + '</p>`),
  };
  const broken = {
    ...fixed,
    'view.js': fixed['view.js'].replace('<form ', '<form aria-live="assertive" '),
  };
  const { reply, prompt } = await repair(page, baseURL, broken, fixed);
  expect(prompt).toMatch(/FAIL +Accessibility · initial view · Screen reader announcements/);
  await expect(reply).toContainText('Repaired and rechecked · screen reader announcements');
  await page.getByRole('button', { name: 'Open app' }).click();
  const app = page.frameLocator('.nc-app-frame');
  await expect(app.locator('form')).not.toHaveAttribute('aria-live');
  const count = app.locator('p[aria-live="polite"]');
  await expect(count).toHaveText('Tickets saved: 0');
  await app.getByRole('textbox', { name: 'Title' }).fill('Elm');
  await page.keyboard.press('Enter');
  await expect(count).toHaveText('Tickets saved: 1');
});
