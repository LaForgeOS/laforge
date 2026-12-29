import { test, expect } from './test.js';
import { openChat, send } from './verification-chat.js';

const request = 'Build a small app called Task Board. Start empty. Let me add a task using a Title field, a Priority dropdown with Normal and High, and an Add button. Show each title literally with its priority. Each task needs a Done button that changes to Reopen when completed. Add All, Open and Completed filters. Always show the total number of open tasks, even when filtered. Save the tasks, priorities and completion status in SQLite so they survive a reload. Make it easy to use on a phone and a desktop.';
const plan = {
  title: 'Task Board', text: 'Title', select: 'Priority', options: ['Normal', 'High'],
  add: 'Add', finish: 'Done', undo: 'Reopen', filters: ['All', 'Open', 'Completed'],
};
const files = {
  'schema.sql': 'CREATE TABLE items(id INTEGER PRIMARY KEY, label TEXT, choice TEXT, done INTEGER DEFAULT 0);',
  'server.js': `export async function handle(action, fields, db) {
    if (action === 'add') await db.run('INSERT INTO items(label,choice) VALUES (?,?)', [fields.label,fields.choice]);
    if (action === 'done' || action === 'reopen')
      await db.run('UPDATE items SET done=? WHERE id=?', [action === 'done' ? 1 : 0, fields.id]);
    const all = await db.all('SELECT * FROM items ORDER BY id');
    const open = all.filter(item => !item.done);
    const rows = action === 'open' ? open : action === 'completed' ? all.filter(item => item.done) : all;
    return { rows, count: open.length };
  }`,
  'view.js': `import _ from 'lodash';
  export function render({ rows, count }) {
    return '<h1>Task Board</h1><form data-action="add"><label>Title<input name="label" required></label>'
      + '<label>Priority<select name="choice"><option>Normal</option><option>High</option></select></label>'
      + '<button type="submit">Add</button></form><p>Open: ' + count + '</p>'
      + '<button data-action="all">All</button> <button data-action="open">Open</button> <button data-action="completed">Completed</button>'
      + '<ul>' + rows.map(item => '<li>' + _.escape(item.label) + ' (' + _.escape(item.choice) + ') '
        + '<button data-id="' + item.id + '" data-action="' + (item.done ? 'reopen' : 'done') + '">'
        + (item.done ? 'Reopen' : 'Done') + '</button></li>').join('') + '</ul>';
  }`,
};
const fence = ([name, body]) => '~~~' + name.split('.').pop() + ' ' + name + '\n' + body + '\n~~~';
const project = Object.entries(files).map(fence).join('\n');

test('repairs only the board view and replays frozen checks for filters and the global count', async ({ page, baseURL }) => {
  const { calls, messages } = await openChat(page, baseURL, [
    JSON.stringify(plan),
    project.replace('data-action="open"', 'data-filter="open"'),
    fence(['view.js', files['view.js']]),
  ]);
  await page.getByRole('button', { name: /^Add files and tools/ }).click();
  await page.getByRole('button', { name: 'Build and verify', exact: true }).click();
  await page.getByRole('button', { name: 'Full app', exact: true }).click();
  await send(page, request);

  await expect(page.locator('.nc-msg-assistant')).toContainText('8/8 app checks passed');
  expect(calls).toHaveLength(3);
  expect(JSON.stringify(calls[2].messages)).toContain('Unsupported attribute in view: data-filter');
  const { appBuild, steps } = (await messages())[1];
  expect(steps.map(step => step.title)).toContain('Run 1 · 0/8 app checks passed');
  expect(appBuild).toMatchObject({ passed: true, requirements: request, files });
  const { checks } = appBuild;
  // Chat history caps diagnostic output, while appBuild stores the full suite.
  const shown = steps.find(step => step.title === 'Fixed app checks').output;
  expect(shown).toContain(checks[1].fields.label.replaceAll('"', '\\"'));
  expect(JSON.stringify(checks, null, 2).startsWith(shown)).toBe(true);
  expect(checks.map(check => check.action)).toEqual(['add', 'add', 'done', 'load', 'completed', 'open', 'all', 'reopen']);
  expect(checks.slice(0, 2).map(check => check.fields.choice)).toEqual(plan.options);
  expect(checks[1].fields.label).toMatch(/<[^>]+>/);
  expect(checks[3].rows).toEqual(checks[2].rows);

  // All three regressions preserve SQLite. Check extra visible rows, a
  // filter-dependent count, and a larger number with the same first digit.
  const errors = await page.evaluate(async ({ files, checks }) => {
    const io = { active: () => true, signal: new AbortController().signal };
    await AppCheck.recheck(files, checks, {}, io);
    const server = files['server.js'];
    const failures = [];
    for (const changed of [
      server.replace('all.filter(item => item.done)', 'all'),
      server.replace('count: open.length', 'count: rows.filter(item => !item.done).length'),
      server.replace('count: open.length', 'count: open.length * 10'),
    ]) {
      try { await AppCheck.recheck({ ...files, 'server.js': changed }, checks, {}, io); }
      catch (error) { failures.push(error.message); }
    }
    return failures;
  }, appBuild);
  expect(errors).toHaveLength(3);
  for (const message of errors) expect(message).toContain('Check & fix');
  await expect(page.locator('.nc-app-frame')).toHaveCount(0);
  expect(calls).toHaveLength(3);
});

test('repairs only the handler when both filters show every row despite correct SQLite data', async ({ page, baseURL }) => {
  const unfiltered = project.replace(/const rows = [^;]+;/, 'const rows = all;');
  const { calls, messages } = await openChat(page, baseURL, [
    JSON.stringify(plan),
    unfiltered,
    fence(['server.js', files['server.js']]),
  ]);
  await page.getByRole('button', { name: /^Add files and tools/ }).click();
  await page.getByRole('button', { name: 'Build and verify', exact: true }).click();
  await page.getByRole('button', { name: 'Full app', exact: true }).click();
  await send(page, request);

  await expect(page.locator('.nc-msg-assistant')).toContainText('8/8 app checks passed');
  expect(calls).toHaveLength(3);
  expect(JSON.stringify(calls[2].messages)).toContain('Correct only server.js');
  const { appBuild, steps } = (await messages())[1];
  expect(appBuild.files).toEqual(files);
  const runs = steps.filter(step => /^Run \d+ · /.test(step.title));
  expect(runs.map(step => step.title)).toEqual(['Run 1 · 6/8 app checks passed', 'Run 2 · 8/8 app checks passed']);
  const failures = runs[0].output.split('\n').filter(line => line.startsWith('FAIL  '));
  expect(failures).toHaveLength(2);
  for (const [i, action] of ['completed', 'open'].entries()) {
    const check = appBuild.checks[i + 4];
    expect(failures[i]).toContain(`FAIL  ${i + 5}. ${action} · expected to hide ${JSON.stringify(check.hides[0])}`);
    expect(JSON.parse(failures[i].split(' · SQLite ')[1])).toEqual(appBuild.checks[3].rows);
  }
});
