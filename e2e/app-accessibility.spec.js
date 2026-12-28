import { test, expect } from './test.js';
import { openChat, send } from './verification-chat.js';

// Start with an action so the verifier must inspect the initial screen
// even though it is not one of the user's explicit checks.
const checks = [
  { action: 'add', fields: { title: 'Maple' }, text: 'Maple', sql: 'SELECT title FROM tickets', rows: [{ title: 'Maple' }] },
  { action: 'load', text: 'Maple', sql: 'SELECT COUNT(*) AS n FROM tickets', rows: [{ n: 1 }] },
];
const fence = (name, body) => '~~~' + name + '\n' + body + '\n~~~';
const project = [
  fence('sql schema.sql', 'CREATE TABLE tickets(title TEXT);'),
  fence('js server.js', `export async function handle(action, fields, db) {
    if (action === 'add') await db.run('INSERT INTO tickets VALUES (?)', [fields.title]);
    return db.all('SELECT title FROM tickets');
  }`),
  fence('js view.js', `import _ from 'lodash';
  export function render(rows) {
    const form = '<form data-action="add"><label for="ticket">Title</label><input id="ticket" name="title"><button>Add</button></form>';
    return '<h1>Tickets</h1>' + (rows.length ? '<p>' + _.escape(rows[0].title) + '</p>' : form);
  }`),
].join('\n');
const orphan = project.replace(' for="ticket"', '');

async function verify(page, baseURL, files, repairs) {
  const chat = await openChat(page, baseURL, repairs, 'gemma-4-31b');
  await page.getByRole('button', { name: /^Add files and tools/ }).click();
  await page.getByRole('button', { name: 'Build and verify', exact: true }).click();
  await page.getByRole('button', { name: 'Full app', exact: true }).click();
  await send(page, files + '\n' + fence('checks', JSON.stringify(checks)));
  return { ...chat, reply: page.locator('.nc-msg-assistant') };
}

test('repairs an unassociated initial label even when all text and rows match', async ({ page, baseURL }) => {
  // Keep only the label repair, even if the model also rewrites working data code.
  const proposal = project.replace('title TEXT', 'title TEXT UNIQUE').replace('[fields.title]', '[fields.title.trim()]');
  const { calls, messages, reply } = await verify(page, baseURL, orphan, [proposal]);
  await expect(reply).toContainText('1 repair');
  await expect(reply).toContainText('2/2 app checks passed');
  await expect(reply).toContainText('PASS Accessibility · 3 rendered views checked');
  expect(calls).toHaveLength(1);
  expect(JSON.stringify(calls[0].messages)).toMatch(/FAIL +Accessibility · initial view · .*label/i);
  const { files, passed } = (await messages())[1].appBuild;
  expect(passed).toBe(true);
  expect(files['schema.sql']).not.toContain('UNIQUE');
  expect(files['server.js']).not.toContain('.trim()');

  await page.getByRole('button', { name: 'Open app' }).click();
  const app = page.frameLocator('.nc-app-frame');
  const field = app.getByRole('textbox', { name: 'Title', exact: true });
  await expect(field).toBeVisible();
  await app.locator('label').click();
  await expect(field).toBeFocused();
  await expect(page.getByRole('button', { name: 'Deploy', exact: true })).toBeEnabled();

  // Reusing the repaired files should not spend another model call.
  await page.locator('.aw-revise').click();
  await page.locator('#nc-send').press('Enter');
  await expect(reply.last()).toContainText('Local run only');
  await expect(reply.last()).toContainText('2/2 app checks passed');
  expect(calls).toHaveLength(1);
});

test('an unnamed button introduced after a save exhausts repairs and blocks deployment', async ({ page, baseURL }) => {
  const unnamed = project.replace('</p>', '</p><button data-action="remove"></button>');
  const { calls, messages, reply } = await verify(page, baseURL, unnamed, [unnamed, unnamed]);
  await expect(reply).toContainText('Verification failed');
  await expect(reply).toContainText('2 repairs');
  await expect(reply).toContainText(/FAIL +Accessibility · 1\. add · button-name/);
  expect(calls).toHaveLength(2);
  expect((await messages())[1].appBuild.passed).toBe(false);
  await page.getByRole('button', { name: 'Open app' }).click();
  await expect(page.getByRole('button', { name: 'Deploy', exact: true })).toBeDisabled();
});

test('fixing the label cannot bypass a remaining SQLite mismatch', async ({ page, baseURL }) => {
  const wrong = files => files.replace('[fields.title]', '["Different"]').replace('_.escape(rows[0].title)', '"Maple"');
  const { calls, messages, reply } = await verify(page, baseURL, wrong(orphan), [wrong(project), project]);
  await expect(reply).toContainText('2 repairs');
  await expect(reply).toContainText('2/2 app checks passed');
  expect(calls).toHaveLength(2);
  expect(JSON.stringify(calls[1].messages)).toMatch(/FAIL.*SQLite.*Different.*expected.*Maple/);
  expect((await messages())[1].appBuild.passed).toBe(true);
});

test('a stale frame without an audit report cannot earn a pass or spend repairs', async ({ page, baseURL }) => {
  await page.route('**/public/app-audit.html*', route =>
    route.continue({ url: new URL('/public/app-frame.html', baseURL).href }));
  const { calls, messages, reply } = await verify(page, baseURL, project, []);
  await expect(reply).toContainText('Accessibility checks are unavailable');
  expect(calls).toHaveLength(0);
  expect((await messages())[1].appBuild).toBeUndefined();
  await expect(page.locator('.nc-app-frame')).toHaveCount(0);
});
