import { test, expect } from './test.js';
import { openChat, send } from './verification-chat.js';

// The model's examples pass even when the view treats titles as markup
// or drops all but the latest title. The host must catch both mistakes.
const sql = 'SELECT title FROM notes ORDER BY id';
const checks = [
  { action: 'add', fields: { title: 'Maple' }, text: 'Maple', sql, rows: [{ title: 'Maple' }] },
  { action: 'load', fields: {}, text: 'Maple', sql, rows: [{ title: 'Maple' }] },
];
const files = {
  'schema.sql': 'CREATE TABLE notes(id INTEGER PRIMARY KEY, title TEXT);',
  'server.js': `export async function handle(action, fields, db) {
    if (action === 'add') await db.run('INSERT INTO notes(title) VALUES (?)', [fields.title]);
    return db.all('${sql}');
  }`,
  'view.js': `import _ from 'lodash';
  export function render(rows) {
    return '<h1>Notes</h1><form data-action="add"><label>Title<input name="title"></label><button>Add</button></form>'
      + '<ul>' + rows.map(row => '<li>' + _.escape(row.title) + '</li>').join('') + '</ul>';
  }`,
};
const project = Object.entries(files).map(([name, body]) => '~~~' + name + '\n' + body + '\n~~~').join('\n');

test('repairs unsafe rendering and rejects a partial list when replaying saved checks', async ({ page, baseURL }) => {
  const { calls, messages } = await openChat(page, baseURL, [
    JSON.stringify({ title: 'Notes', checks }),
    project.replace('_.escape(row.title)', 'row.title'),
    project,
  ]);
  await page.getByRole('button', { name: /^Add files and tools/ }).click();
  await page.getByRole('button', { name: 'Build and verify', exact: true }).click();
  await page.getByRole('button', { name: 'Full app', exact: true }).click();
  await send(page, 'Build a small notes list. Add each title and list all titles in insertion order, even on reload.');

  await expect(page.locator('.nc-msg-assistant')).toContainText('4/4 app checks passed');
  expect(calls).toHaveLength(3);
  expect(JSON.stringify(calls[2].messages)).toContain('Unsupported element in view');
  const { appBuild } = (await messages())[1];
  expect(appBuild).toMatchObject({ passed: true, files });
  expect(appBuild.checks.slice(0, 2)).toMatchObject(checks);
  const probe = appBuild.checks[2].fields.title;
  expect(probe).toContain('&');
  expect(probe).toMatch(/<[^>]+>/);
  expect(probe).toMatch(/['"]/);
  const rows = [{ title: 'Maple' }, { title: probe }];
  expect(appBuild.checks.slice(2)).toMatchObject([{ action: 'add', rows }, { action: 'load', rows }]);

  const result = await page.evaluate(async ({ files, checks }) => {
    const io = { active: () => true, signal: new AbortController().signal };
    await AppCheck.recheck(files, checks, {}, io);
    const partial = { ...files, 'view.js': files['view.js'].replace('rows.map', 'rows.slice(-1).map') };
    try { await AppCheck.recheck(partial, checks, {}, io); }
    catch (error) { return error.message; }
  }, appBuild);
  expect(result).toContain('Check & fix');
  await expect(page.locator('.nc-app-frame')).toHaveCount(0);

  await page.getByRole('button', { name: 'Open app' }).click();
  const app = page.frameLocator('.nc-app-frame');
  const title = app.getByLabel('Title');
  await title.fill('River Atlas');
  await title.press('Enter');
  await expect(app.getByRole('listitem')).toHaveText(['River Atlas']);
  await title.fill('Orbit & Comet <A>');
  await app.getByRole('button', { name: 'Add' }).click();
  await expect(app.getByRole('listitem')).toHaveText(['River Atlas', 'Orbit & Comet <A>']);
  expect(calls).toHaveLength(3);
});

test('a missing table must be repaired in code without changing the acceptance query', async ({ page, baseURL }) => {
  const { calls, messages } = await openChat(page, baseURL, [
    JSON.stringify({ title: 'Reading Shelf', checks }),
    project.replaceAll('notes', 'books'),
    project,
  ]);
  await page.getByRole('button', { name: /^Add files and tools/ }).click();
  await page.getByRole('button', { name: 'Build and verify', exact: true }).click();
  await page.getByRole('button', { name: 'Full app', exact: true }).click();
  await send(page, 'Create a reading list of book titles, in the order I added them.');
  await expect(page.locator('.nc-msg-assistant')).toContainText('4/4 app checks passed');
  expect(calls).toHaveLength(3);
  const repair = JSON.stringify(calls[2].messages);
  expect(repair).toContain('no such table: notes');
  expect(repair).toContain('CREATE TABLE notes');
  const { appBuild, steps } = (await messages())[1];
  expect(steps.map(s => s.title)).toContain('Run 1 · 0/4 app checks passed');
  expect(appBuild).toMatchObject({ passed: true, files });
  expect(appBuild.checks.every(c => c.sql === sql)).toBe(true);
});

test('recovers a missing Add return and Lodash import locally on fresh SQLite', async ({ page, baseURL }) => {
  const broken = project.replace("import _ from 'lodash';", '')
    .replace("if (action === 'add') await", "if (action === 'add') { await")
    .replace("return db.all('" + sql + "');", "} else if (action === 'load') { return await db.all('" + sql + "'); }");
  const { calls, messages } = await openChat(page, baseURL, [JSON.stringify({ title: 'Notes', checks }), broken]);
  await page.getByRole('button', { name: /^Add files and tools/ }).click();
  await page.getByRole('button', { name: 'Build and verify', exact: true }).click();
  await page.getByRole('button', { name: 'Full app', exact: true }).click();
  await send(page, 'List titles in the order I added them.');
  const answer = page.locator('.nc-msg-assistant');
  await expect(answer).toContainText('4/4 app checks passed');
  await expect(answer).toContainText('1 local repair');
  const { appBuild, steps } = (await messages())[1];
  expect(calls).toHaveLength(2);
  expect(steps.map(s => s.title)).toContain('Before local repair · 0/4 app checks passed');
  expect(appBuild.files['schema.sql']).toBe(files['schema.sql']);
  expect(appBuild.files['server.js']).not.toContain('else if');
  expect(appBuild.files['view.js']).toContain('import _ from "lodash"');
  expect(appBuild.checks).toEqual(JSON.parse(steps.find(s => s.title === 'Fixed app checks').output));
  await page.getByRole('button', { name: 'Open app' }).click();
  const frame = page.frameLocator('.nc-app-frame');
  await frame.getByLabel('Title').fill('Jane & "A" <book>');
  await frame.getByLabel('Title').press('Enter');
  await expect(frame.getByRole('listitem')).toHaveText(['Jane & "A" <book>']);
});
