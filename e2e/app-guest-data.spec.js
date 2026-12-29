import { test, expect } from './test.js';

// Seed only the verified reply. All database reads and writes go through
// Open app in a signed-out NICE Chat, including after a page reload.
const build = {
  title: 'Tasks', passed: true,
  checks: [{ action: 'add', fields: { title: 'Sample', priority: 'Normal' }, text: 'Sample',
    sql: 'SELECT title FROM tasks', rows: [{ title: 'Sample' }] }],
  files: {
    'schema.sql': 'CREATE TABLE tasks(id INTEGER PRIMARY KEY, title TEXT, priority TEXT, done INTEGER DEFAULT 0);',
    'server.js': `export async function handle(action, fields, db) {
      if (action === 'add') await db.run('INSERT INTO tasks(title,priority) VALUES (?,?)', [fields.title,fields.priority]);
      if (action === 'toggle') await db.run('UPDATE tasks SET done=1-done WHERE id=?', [fields.id]);
      return db.all('SELECT * FROM tasks ORDER BY id');
    }`,
    'view.js': `import _ from 'lodash';
    export function render(rows) {
      return '<form data-action="add"><label>Title<input name="title"></label>'
        + '<label>Priority<select name="priority"><option>Normal</option><option>High</option></select></label>'
        + '<button>Add</button></form><ul>'
        + rows.map(t => '<li>' + _.escape(t.title) + ' ' + _.escape(t.priority)
          + ' <button data-action="toggle" data-id="' + t.id + '">' + (t.done ? 'Reopen' : 'Done') + '</button></li>').join('')
        + '</ul>';
    }`,
  },
};

test.beforeEach(async ({ page, baseURL }) => {
  const local = new URL(baseURL).origin;
  await page.route(url => url.origin !== local, route => route.abort());
  await page.routeWebSocket(/.*/, socket => socket.close());
  await page.goto('./#/');
  await page.locator('#nc-input').waitFor();
});

async function board(page, temporary = false) {
  await page.evaluate(({ build, temporary }) => {
    const chat = ChatStore.createChat({ title: 'Tasks', temporary });
    for (const text of ['Build', 'Build again']) {
      ChatStore.addMessage(chat.id, { role: 'user', text });
      const reply = ChatStore.addMessage(chat.id, { role: 'assistant', text: 'Verified' });
      ChatStore.updateMessage(chat.id, reply.id, { appBuild: build });
    }
    Router.navigate('#/chat/' + chat.id);
  }, { build, temporary });
  const app = page.frameLocator('.nc-app-frame');
  const rows = app.locator('li');
  const open = async (i = 0) => {
    await page.getByRole('button', { name: 'Open app', exact: true }).nth(i).click();
    await expect(app.locator('input[name=title]')).toBeVisible();
  };
  const close = () => page.getByRole('button', { name: 'Close workbench' }).click();
  const add = async (title, priority) => {
    await app.locator('input[name=title]').fill(title);
    await app.locator('select[name=priority]').selectOption({ label: priority });
    await app.getByRole('button', { name: 'Add' }).click();
    await expect(rows.last()).toHaveText(title + ' ' + priority + ' Done');
  };
  return { open, close, add, rows };
}

test('guest SQLite follows the saved card across reloads, independently of other replies and chat exports', async ({ page }) => {
  const { open, close, add, rows } = await board(page);
  const record = () => page.evaluate(() => [ChatStore.exportRecord(), ChatStore.syncItems()]);
  const before = await record();
  await open();
  await add('River Atlas', 'Normal');
  await add('Orbit & Comet <A>', 'High');
  await rows.first().getByRole('button', { name: 'Done' }).click();
  const completed = ['River Atlas Normal Reopen', 'Orbit & Comet <A> High Done'];
  await expect(rows).toHaveText(completed);
  expect(await record()).toEqual(before);

  await page.reload();
  await open(1);
  await expect(rows).toHaveCount(0);
  await close();
  await open();
  await expect(page.locator('.aw-runtime')).toHaveText('Restored from this device');
  await expect(rows).toHaveText(completed);
  await rows.first().getByRole('button', { name: 'Reopen' }).click();
  await expect(rows.first()).toHaveText('River Atlas Normal Done');
  await page.reload();
  await open();
  await expect(rows).toHaveText(['River Atlas Normal Done', completed[1]]);
  await page.getByRole('button', { name: 'Reset database' }).click();
  await page.getByRole('button', { name: 'Reset saved data' }).click();
  // The old frame goes away before the reset transaction commits.
  await expect(page.frameLocator('.nc-app-frame').locator('input[name=title]')).toBeVisible();
  await expect(page.locator('.aw-runtime')).toHaveText('Saved on this device');
  await expect(rows).toHaveCount(0);
  await page.reload();
  await open();
  await expect(rows).toHaveCount(0);
});

test('temporary chats discard app data when the preview closes', async ({ page }) => {
  const { open, close, add, rows } = await board(page, true);
  await open();
  await add('Not saved', 'High');
  await expect(page.locator('.aw-runtime')).toHaveText('Temporary database');
  await close();
  await open();
  await expect(rows).toHaveCount(0);
});

test('reloading unrelated chats keeps the draft, deleting the card closes the preview and clears its rows', async ({ page }) => {
  const { open, add } = await board(page);
  await open();
  await add('Private', 'Normal');
  // Narrow screens show only one workbench pane at a time.
  const files = page.getByRole('group', { name: 'Workspace' }).getByRole('button', { name: 'Files' });
  if (await files.isVisible()) await files.click();
  const editor = page.locator('.nc-workbench textarea');
  await editor.fill('draft');
  await page.evaluate(() => {
    window.dispatchEvent(new StorageEvent('storage', { key: Utils.KEYS.chats(null) }));
  });
  await expect(editor).toHaveValue('draft');
  const removed = await page.evaluate(async () => {
    const c = ChatStore.chats()[0];
    const m = ChatStore.messages(c.id).find(m => m.appBuild);
    const key = await AppData.key(m.appBuild.files, {}, ChatStore.appStorageScope(c.id, m.id));
    const saved = !!(await AppData.attach(key, m.appBuild.files, {})).bytes;
    ChatStore.removeMessage(c.id, m.id);
    await ChatStore.pending();
    return saved && !(await AppData.attach(key, m.appBuild.files, {})).bytes;
  });
  expect(removed).toBe(true);
  await expect(page.locator('.nc-workbench')).toHaveCount(0);
});

test('a guest database follows its chat into the account that adopts it', async ({ page }) => {
  const { open, close, add, rows } = await board(page);
  await open();
  await add('Local only', 'Normal');
  await close();
  await page.evaluate(async () => {
    State.set('user', { id: 'adopter', email: 'adopter@e2e.test' });
    State.set('guestMode', false);
    await ChatStore.pending();
  });
  await open();
  await expect(rows).toHaveText(['Local only Normal Done']);
  expect(await page.evaluate(() => JSON.stringify(ChatStore.syncItems()))).not.toContain('Local only');
});
