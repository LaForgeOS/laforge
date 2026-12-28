import { test, expect } from './test.js';
import { openChat, send } from './verification-chat.js';

const checks = [
  { action: 'load', text: 'Notes', sql: 'SELECT title FROM notes', rows: [] },
  { action: 'add', fields: { title: 'Maple' }, text: 'Maple', sql: 'SELECT title FROM notes', rows: [{ title: 'Maple' }] },
];
const block = (name, body) => '~~~' + name + '\n' + body + '\n~~~';
const app = [
  block('sql schema.sql', 'CREATE TABLE notes(title TEXT)'),
  block('js server.js', `export async function handle(action, fields, db) {
    if (action === 'add') await db.run('INSERT INTO notes VALUES (?)', [fields.title]);
    return db.all('SELECT title FROM notes');
  }`),
  block('js view.js', `import _ from 'lodash';
    export function render(rows) {
      return '<h1>Notes</h1><form data-action="add"><label>Title<input name="title"></label><button>Add</button></form>' +
        rows.map(r => '<p>' + _.escape(r.title) + '</p>').join('');
    }`),
].join('\n');
const style = css => app + '\n' + block('css style.css', 'h1 { color: #243b80 }\n' + css);
const broken = style('@media(min-width:1000px){h1{filter:opacity(.01)}} @media(max-width:500px){form{min-width:740px}}');

async function verify(page, baseURL, files, answers) {
  const chat = await openChat(page, baseURL, answers);
  await page.getByRole('button', { name: /^Add files and tools/ }).click();
  for (const name of ['Build and verify', 'Full app'])
    await page.getByRole('button', { name, exact: true }).click();
  await send(page, files + '\n' + block('checks', JSON.stringify(checks)));
  return { ...chat, reply: page.locator('.nc-msg-assistant') };
}

test('repairs pixel and mobile-only failures, rechecks both screenshots and shows a local comparison', async ({ page, baseURL }) => {
  const proposal = style('form { max-width:100% }').replace('notes(title TEXT)', 'notes(title TEXT UNIQUE)');
  const { calls, messages, reply } = await verify(page, baseURL, broken, [proposal]);
  await expect(reply).toContainText('2/2 app checks passed');
  await expect(reply).toContainText('Repaired and rechecked · desktop and mobile layouts');
  await expect(reply).toContainText('PASS Screenshots · desktop 1280×800 and mobile 390×844 · 4 images checked');
  expect(calls).toHaveLength(1);
  const request = JSON.stringify(calls);
  expect(request).toContain('desktop 1280×800 · Invisible text in h1');
  expect(request).toContain('mobile 390×844 · Horizontal overflow');
  expect(request).not.toContain('mobile 390×844 · Invisible text in h1');
  expect(request).not.toContain('desktop 1280×800 · Horizontal overflow');
  const history = await messages();
  expect(history[1].appBuild.files['schema.sql']).not.toContain('UNIQUE');
  expect(JSON.stringify(history) + request).not.toContain('data:image/');
  await page.getByRole('button', { name: 'Open app', exact: true }).click();
  const check = page.getByRole('button', { name: 'Check layouts', exact: true });
  await check.click();
  const panel = page.locator('.aw-layouts');
  const images = panel.locator('.aw-shots img');
  await expect(images).toHaveCount(2);
  await expect.poll(() => images.evaluateAll(imgs => imgs.map(i => [i.naturalWidth, i.naturalHeight]))).toEqual([[1280,800],[390,844]]);
  await panel.getByRole('button', { name: 'Inspect mobile screenshot' }).click();
  await expect(panel.locator('.aw-detail img')).toBeVisible();
  await panel.getByRole('button', { name: 'Back to comparison' }).click();
  await panel.getByRole('button', { name: 'Close comparison' }).click();
  await expect(check).toBeFocused();
  await expect(page.locator('.aw-layouts')).toHaveCount(0);
  expect(calls).toHaveLength(1);
});

test('a clipped post-save view fails on mobile, exhausts repairs and blocks publishing', async ({ page, baseURL }) => {
  const clipped = style('@media(max-width:500px){p{height:3px;overflow:hidden}}');
  const { calls, reply } = await verify(page, baseURL, clipped, [clipped, clipped]);
  await expect(reply).toContainText('Verification failed');
  await expect(reply).toContainText('FAIL Screenshot · 2. add · mobile 390×844 · Clipped');
  expect(calls).toHaveLength(2);
  await page.getByRole('button', { name: 'Open app', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Deploy', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Check layouts', exact: true }).click();
  await expect(page.locator('.aw-layouts')).toContainText('Clipped');
  await expect(page.locator('.aw-shots img')).toHaveCount(2);
  expect(calls).toHaveLength(2);
});
