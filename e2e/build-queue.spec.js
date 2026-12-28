import { test, expect } from './test.js';
import { openChat } from './verification-chat.js';

// Each batch starts two app builds, a publication recheck and a JavaScript
// build in the same turn of the event loop. Count real isolated frames
// before any of them can load, then verify all results without model calls.
test('build modes admit one, two or three independent runs without losing checks', async ({ page, baseURL }) => {
  const { calls } = await openChat(page, baseURL, []);
  for (const [mode, limit] of [['eco', 1], ['auto', 2], ['performance', 3]]) {
    const result = await page.evaluate(async mode => {
      if (typeof AppCheck === 'undefined') await LazyViews.load('AppWorkbench');
      ComputeControls.setModes({ build: mode });
      const files = {
        'schema.sql': 'CREATE TABLE notes(title TEXT);',
        'server.js': `export async function handle(action, fields, db) {
          if (action === 'add') await db.run('INSERT INTO notes VALUES (?)', [fields.title]);
          return db.all('SELECT title FROM notes');
        }`,
        'view.js': `export function render(rows) {
          return '<h1>Notes</h1><form data-action="add"><label>Title<input name="title"></label><button>Add</button></form>'
            + '<p>' + rows.map(row => row.title).join(' ') + '</p>';
        }`,
      };
      const checks = title => [
        { action: 'add', fields: { title }, text: title, sql: 'SELECT title FROM notes', rows: [{ title }] },
        { action: 'load', text: title, sql: 'SELECT COUNT(*) AS n FROM notes', rows: [{ n: 1 }] },
      ];
      const { signal } = new AbortController();
      const io = {
        signal, active: () => true, step: () => {},
        open: project => AppRunner.open(project, { signal, audit: true }),
        check: (code, name, args) => CodeRunner.check(code, name, args, signal),
        send: async () => { throw Error('Unexpected model request'); },
      };
      const batch = [
        AppCheck.run(AppCheck.draft(files, checks('Birch')), io),
        AppCheck.run(AppCheck.draft(files, checks('Maple')), io),
        AppCheck.recheck(files, checks('Oak'), {}, io),
        ProgramCheck.run('Check: square(3) => 9\n~~~js\nfunction square(n) {return n*n;}\n~~~', io),
      ];
      const count = () => document.querySelectorAll('.nc-app-frame').length;
      const frames = count(), waiting = ComputeControls.buildQueue.waiting();
      const [one, two, , js] = await Promise.all(batch);
      return { frames, waiting, left: count(), apps: [one.text, two.text], js: js.text };
    }, mode);
    expect(result).toMatchObject({ frames: limit, waiting: 4 - limit, left: 0 });
    for (const reply of result.apps) {
      expect(reply).toContain('2/2 app checks passed');
      expect(reply).toContain('6 images checked');
      expect(reply).toContain('Local run only');
    }
    expect(result.js).toContain('1/1 checks passed');
    expect(result.js).toContain('Local run only');
  }
  expect(calls).toHaveLength(0);
});
