import { test, expect } from './test.js';
import { openChat, send } from './verification-chat.js';

const checks = [
  { action: 'add', fields: { title: 'Maple' }, text: 'Maple', sql: 'SELECT title FROM notes', rows: [{ title: 'Maple' }] },
  { action: 'load', text: 'Maple', sql: 'SELECT COUNT(*) AS n FROM notes', rows: [{ n: 1 }] },
];
const files = {
  'schema.sql': 'CREATE TABLE notes(id INTEGER PRIMARY KEY, title TEXT);',
  'lib/clean.js': "import _ from 'lodash'; export function clean(v) { return _.trim(v); }",
  'server.js': `import {clean} from './lib/clean.js';
export async function handle(action, fields, db) {
  if (action === 'add') await db.run('INSERT INTO notes(title) VALUES (?)', [clean(fields.title)]);
  return await db.all('SELECT title FROM notes ORDER BY id');
}`,
  'view.js': `export function render(rows) {
    return '<h1>Notebook</h1><form data-action="add"><label>Name<input name="title" required></label><button>Add</button></form><p>' + (rows.map(r => r.title).join(', ') || 'No notes yet') + '</p>';
  }`,
  'style.css': 'h1 { color: teal; }',
};
const fence = (info,body) => '```'+info+'\n'+body+'\n```';
const project = Object.entries(files).map(([name,body]) => fence(name.split('.').pop()+' '+name,body)).join('\n');
const broken = project.replace('INSERT INTO notes(', 'INSERT INTO wrong_table(');
const plan = JSON.stringify({title:'Notebook',checks});

async function verifyApp(page, text) {
  await page.getByRole('button', { name: /^Add files and tools/ }).click();
  await page.getByRole('button', { name: 'Build and verify', exact: true }).click();
  await page.getByRole('button', { name: 'Full app', exact: true }).click();
  await expect(page.getByRole('button',{name:/Verify app is on/})).toBeVisible();
  await send(page, text);
}

test('a SQLite repair keeps the original view, styles and request through preview, reset and local recheck', async ({ page, baseURL }) => {
  const request = 'Build a notebook with a title field and a teal heading. Show No notes yet when empty.';
  // Both versions pass the model's checks. Only the server needs to change.
  const proposal = project.replace('<h1>Notebook</h1>', '').replace(" || 'No notes yet'", '').replace('color: teal', 'color: red');
  const { calls, messages } = await openChat(page, baseURL, [plan, broken, proposal]);
  await verifyApp(page, request);
  const reply = page.locator('.nc-msg-assistant');
  await expect(reply).toContainText('2/2 app checks passed');
  await expect(reply).toContainText('1 repair');
  expect(calls).toHaveLength(3);
  expect(JSON.stringify(calls[2].messages)).toMatch(/no such table: wrong_table/);
  expect(new Set(calls.map(c=>c.billing_step_id)).size).toBe(3);
  expect(calls.every(c=>!c.tools?.length && !c.web_search)).toBeTruthy();
  const saved = await messages();
  expect(saved[0].verify).toBe('app');
  expect(saved[1]).toMatchObject({appBuild:{requirements:request,passed:true},tokensIn:300,tokensOut:60});
  expect(saved[1].appBuild.files).toEqual(files);
  await expect(page.locator('.nc-app-frame')).toHaveCount(0);
  await page.getByRole('button',{name:'Open app'}).click();
  const app=page.frameLocator('.nc-app-frame');
  await expect(app.getByRole('heading',{name:'Notebook'})).toHaveCSS('color', 'rgb(0, 128, 128)');
  await expect(app.getByText('No notes yet')).toBeVisible();
  await expect(app.locator('p').filter({hasText:'Maple'})).toHaveCount(0);
  await expect(page.locator('.aw-runtime')).toHaveText('Saved on this device');
  await expect(page.locator('.aw-runtime')).not.toHaveAttribute('role');
  await expect(page.locator('.aw-runtime')).not.toHaveAttribute('aria-live');
  await expect(page.locator('.aw-error')).toHaveAttribute('role', 'alert');
  // An unchanged textContent assignment still mutates the live region.
  const parentUpdates = await page.locator('.nc-workbench').evaluateHandle(dialog => {
    const changes = [];
    const observer = new MutationObserver(records => changes.push(...records.map(r => r.target.textContent)));
    for (const node of dialog.querySelectorAll('[role="status"],[role="alert"],[aria-live]'))
      observer.observe(node, { childList:true, characterData:true, subtree:true });
    return { observer, changes };
  });
  await app.getByLabel('Name').fill('Copper');
  await app.getByRole('button',{name:'Add'}).click();
  await expect(app.getByText('Copper')).toBeVisible();
  await expect(app.getByText('No notes yet')).toHaveCount(0);
  await expect(page.locator('.aw-runtime')).toHaveText('Saved on this device');
  expect(await parentUpdates.evaluate(({ observer, changes }) => {
    observer.disconnect();
    return changes;
  })).toEqual([]);
  await parentUpdates.dispose();
  await page.getByRole('button',{name:'Close workbench'}).click();
  await page.getByRole('button',{name:'Open app'}).click();
  await expect(page.locator('.aw-runtime')).toHaveText('Restored from this device');
  await expect(app.getByText('Copper')).toBeVisible();
  await page.getByRole('button',{name:'Reset database'}).click();
  await page.getByRole('button',{name:'Reset saved data'}).click();
  await expect(app.getByRole('heading',{name:'Notebook'})).toBeVisible();
  await expect(app.getByText('No notes yet')).toBeVisible();
  await expect(app.getByText('Copper')).toHaveCount(0);
  await page.locator('.aw-revise').click();
  await expect(page.locator('#nc-input')).toHaveValue(/lib\/clean.js[\s\S]+checks[\s\S]+Maple/);
  const draft = await page.locator('#nc-input').inputValue();
  expect(draft.split(/```|~~~/)[0].trim()).toBe(request);
  expect(draft).toContain(files['view.js']);
  expect(draft).toContain(files['style.css']);
  await expect(page.locator('.nc-app-frame')).toHaveCount(0);
  await page.locator('#nc-send').press('Enter');
  await expect(reply.last()).toContainText('Local run only');
  await expect(reply.last()).toContainText('2/2 app checks passed');
  expect(calls).toHaveLength(3);
});

test('requires matching database rows even when the visible text is correct', async ({page,baseURL})=>{
  const wrong=project.replace('clean(fields.title)', "'Fake'").replace('r => r.title', "r => 'Maple'");
  const {calls,messages}=await openChat(page,baseURL,[wrong,wrong]);
  await verifyApp(page,wrong+'\n'+fence('checks',JSON.stringify(checks)));
  const reply=page.locator('.nc-msg-assistant');
  await expect(reply).toContainText('Verification failed');
  await expect(reply).toContainText('1/2 app checks passed');
  await expect(reply).toContainText('2 repairs');
  expect((await messages())[1].appBuild.passed).toBe(false);
  expect(calls).toHaveLength(2);
});
