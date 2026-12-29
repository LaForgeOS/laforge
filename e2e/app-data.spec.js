import { test, expect } from './test.js';

const files = {
  'schema.sql': 'CREATE TABLE notes(id INTEGER PRIMARY KEY, title TEXT); CREATE TABLE labels(id INTEGER REFERENCES notes(id) ON DELETE CASCADE);',
  'server.js': `export async function handle(action, fields, db) {
    if (action === 'add') {
      const item = await db.run('INSERT INTO notes(title) VALUES (?)', [fields.title]);
      await db.run('INSERT INTO labels(id) VALUES (?)', [item.lastInsertRowid]);
      if (fields.title === 'broken') throw new Error('Invalid note');
    }
    if (action === 'remove') await db.run('DELETE FROM notes WHERE id=?', [fields.id]);
    return { notes: await db.all('SELECT * FROM notes ORDER BY id') };
  }`,
  'view.js': `export function render(state) {
    if (state.notes.some(n => n.title === 'bad view')) return '<script>bad</script>';
    return '<form data-action="add"><label>Title<input name="title"></label><button>Add</button></form>'
      + state.notes.map(n => '<p>' + n.title + ' <button data-action="remove" data-id="' + n.id + '">Remove</button></p>').join('');
  }`,
};

async function mount(page) {
  await page.evaluate(async project => {
    if (typeof AppRunner === 'undefined') await LazyViews.load('AppWorkbench');
    const mount = document.createElement('div');
    mount.id = 'db-preview';
    mount.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:white';
    document.body.appendChild(mount);
    window.events = [];
    window.opts = {
      mount, storageKey: await AppData.key(project, {}, 'user:chat:reply'),
      onStorage: (type, message) => window.events.push({ type, message }),
    };
    window.preview = await AppRunner.open(project, window.opts);
    mount.firstChild.style.cssText = 'width:100%;height:100%;border:none';
  }, files);
}

test.beforeEach(async ({ page, baseURL }) => {
  const local = new URL(baseURL).origin;
  await page.route(url => url.origin !== local, route => route.abort());
  await page.routeWebSocket(/.*/, socket => socket.close());
  await page.goto('./#/');
  await mount(page);
});

test('explicit device data survives a full reload and deletion persists without reseeding', async ({ page }) => {
  const iframe = page.frameLocator('#db-preview iframe');
  await expect(iframe.getByRole('button', { name: 'Add' })).toBeVisible();
  await iframe.getByLabel('Title').fill("Baker's dozen");
  await iframe.getByRole('button', { name: 'Add' }).click();
  await expect.poll(() => page.evaluate(() => window.events.at(-1).type)).toBe('saved');
  await page.reload();
  await mount(page);
  await expect(iframe.getByText("Baker's dozen")).toBeVisible();
  expect(await page.evaluate(() => window.events.at(-1).type)).toBe('restored');
  await iframe.getByRole('button', { name: 'Remove' }).click();
  await expect.poll(() => page.evaluate(() => window.events.at(-1).type)).toBe('saved');
  await page.reload();
  await mount(page);
  await expect(iframe.getByRole('button', { name: 'Add' })).toBeVisible();
  await expect(iframe.getByText("Baker's dozen")).toHaveCount(0);
  expect(await page.evaluate(() => window.preview.query('SELECT * FROM labels'))).toEqual([]);
});

test('a failed action rolls back and verification, users, packages and edits stay separated', async ({ page }) => {
  const result = await page.evaluate(async project => {
    const original = window.preview;
    const errors = [];
    for (const title of ['broken', 'bad view']) {
      try { await original.act('add', { title }); }
      catch (e) { errors.push(e.message); }
    }
    await original.act('add', { title: 'Good' });
    const rows = await original.query('SELECT id, title FROM notes');
    // Foreign keys must remain enabled after a snapshot reopens SQLite.
    await original.act('remove', { id: '1' });
    const labels = await original.query('SELECT * FROM labels');
    await original.act('add', { title: 'Private' });
    original.close();
    const temporary = await AppRunner.open(project);
    const fresh = temporary.state.value.notes;
    temporary.close();
    const key = await AppData.key(project, {}, 'another');
    const another = await AppRunner.open(project, { ...window.opts, storageKey: key });
    const other = another.state.value.notes;
    another.close();
    for (const [files, options] of [
      [project, { storageKey: key }],
      [{ ...project, 'style.css': 'h1 {color:red}' }, window.opts],
      [project, { ...window.opts, packages: { different: {} } }],
    ]) {
      try { (await AppRunner.open(files, options)).close(); }
      catch (e) { errors.push(e.message); }
    }
    const restored = await AppRunner.open(project, window.opts);
    const saved = restored.state.value.notes;
    restored.close();
    return { rows, labels, fresh, saved, other, errors };
  }, files);
  expect(result.rows).toEqual([{ id: 1, title: 'Good' }]);
  expect(result.labels).toEqual([]);
  expect(result.fresh).toEqual([]);
  expect(result.other).toEqual([]);
  expect(result.saved).toEqual([{ id: 1, title: 'Private' }]);
  expect(result.errors).toEqual([
    'Invalid note', expect.stringContaining('Unsupported element'), expect.stringContaining('Only an interactive'),
    expect.stringContaining('different version'), expect.stringContaining('different version'),
  ]);
});

test('stale previews cannot replace saved data or undo a reset', async ({ page }) => {
  const result = await page.evaluate(async project => {
    const original = window.preview;
    const errors = [];
    const stale = await AppRunner.open(project, window.opts);
    await original.act('add', { title: 'Latest' });
    try { await stale.act('add', { title: 'Older' }); }
    catch (e) { errors.push(e.message); }
    stale.close();
    const newest = await AppRunner.open(project, window.opts);
    const saved = newest.state.value.notes;
    await AppData.clear(window.opts.storageKey);
    try { await newest.act('add', { title: 'Should not survive' }); }
    catch (e) { errors.push(e.message); }
    original.close();
    newest.close();
    const fresh = await AppRunner.open(project, window.opts);
    const cleared = fresh.state.value.notes;
    fresh.close();
    const warnings = window.events.filter(e => e.type === 'error');
    return { saved, cleared, errors, warnings };
  }, files);
  expect(result.saved).toEqual([{ id: 1, title: 'Latest' }]);
  expect(result.cleared).toEqual([]);
  expect(result.errors).toHaveLength(2);
  for (const message of result.errors) expect(message).toContain('The saved database changed');
  expect(result.warnings).toHaveLength(2);
});

test('saves writes made by a view trigger even when SQLite reports zero directly affected rows', async ({ page }) => {
  const result = await page.evaluate(async files => {
    window.preview.close();
    const project = {
      ...files,
      'schema.sql': files['schema.sql'] + `
        CREATE VIEW inbox AS SELECT title FROM notes;
        CREATE TRIGGER receive INSTEAD OF INSERT ON inbox
        BEGIN INSERT INTO notes(title) VALUES (NEW.title); END;`,
      'server.js': `export async function handle(action, fields, db) {
        if (action === 'add') await db.run('INSERT INTO inbox(title) VALUES (?)', [fields.title]);
        return { notes: await db.all('SELECT * FROM notes') };
      }`,
    };
    const options = { ...window.opts, storageKey: await AppData.key(project, {}, 'inbox') };
    const app = await AppRunner.open(project, options);
    await app.act('add', { title: 'Delivered' });
    app.close();
    const restored = await AppRunner.open(project, options);
    const result = restored.state.value.notes;
    restored.close();
    return result;
  }, files);
  expect(result).toEqual([{ id: 1, title: 'Delivered' }]);
});

test('a rejected concurrent save never displays the uncommitted change', async ({ page }) => {
  const frame = page.frameLocator('#db-preview iframe');
  await page.evaluate(async () => {
    await window.preview.act('add', { title: 'Committed' });
    await AppData.clear(window.opts.storageKey);
  });
  await frame.getByLabel('Title').fill('Rejected');
  await frame.getByRole('button', { name: 'Add' }).click();
  await expect(frame.getByRole('alert')).toContainText('The saved database changed');
  await expect(frame.getByText('Committed')).toBeVisible();
  await expect(frame.getByText('Rejected')).toHaveCount(0);
});

test('claiming local SQLite data invalidates guest writers and preserves existing account rows and resets', async ({ page }) => {
  const result = await page.evaluate(async files => {
    const source = window.opts.storageKey;
    const target = await AppData.key(files, {}, 'claimed');
    const seed = async title => window.preview.act('add', { title });
    await seed('Guest');
    const saved = (await AppData.attach(source, files, {})).bytes;
    await AppData.move(source, target);
    const guest = await AppData.attach(source, files, {});
    let error;
    try { await seed('Stale write'); } catch (e) { error = e.message; }
    const same = async () => {
      const { bytes } = await AppData.attach(target, files, {});
      return bytes?.length === saved.length && bytes.every((n, i) => n === saved[i]);
    };
    const moved = await same();
    const bytes = saved.slice();
    bytes[bytes.length - 1] ^= 1;
    await guest.save(bytes);
    await AppData.move(source, target);
    const preserved = await same();
    await AppData.clear(target);
    await (await AppData.attach(source, files, {})).save(saved);
    await AppData.move(source, target);
    const reset = (await AppData.attach(target, files, {})).bytes === null;
    const empty = await AppData.attach(source, files, {});
    await AppData.move(source, target);
    let stale;
    try { await empty.save(saved); } catch (e) { stale = e.message; }
    return { moved, cleared: !guest.bytes, preserved, reset, error, stale };
  }, files);
  expect(result).toEqual({ moved: true, cleared: true, preserved: true, reset: true,
    error: expect.stringContaining('The saved database changed'), stale: expect.stringContaining('The saved database changed') });
});

test('deleting a project erases its saved app and invalidates a still-open preview', async ({ page }) => {
  const result = await page.evaluate(async files => {
    window.preview.close();
    const uid = 'app-storage-e2e';
    State.set('user', { id: uid, email: 'storage@e2e.test' });
    State.set('guestMode', false);
    const project = ChatStore.createProject('Private');
    const chat = ChatStore.createChat({ projectId: project.id });
    const m = ChatStore.addMessage(chat.id, { role: 'assistant', text: 'App' });
    ChatStore.updateMessage(chat.id, m.id, { appBuild: { passed: true, files } });
    const key = await AppData.key(files, {}, JSON.stringify([uid, chat.id, m.id]));
    const app = await AppRunner.open(files, { ...window.opts, storageKey: key });
    await app.act('add', { title: 'Private note' });
    const saved = !!(await AppData.attach(key, files, {})).bytes;
    const synced = JSON.stringify(ChatStore.syncItems()).includes('Private note');
    ChatStore.deleteProject(project.id);
    await ChatStore.pending();
    let error;
    try { await app.act('add', { title: 'Late edit' }); }
    catch (e) { error = e.message; }
    app.close();
    const { bytes } = await AppData.attach(key, files, {});
    return { saved, synced, error, bytes };
  }, files);
  expect(result).toEqual({ saved: true, synced: false, error: expect.stringContaining('The saved database changed'), bytes: null });
});

test('a persistent app cannot access host stores and cannot claim a failed save', async ({ page }) => {
  const result = await page.evaluate(async files => {
    window.preview.close();
    const project = {
      ...files,
      'server.js': `export async function handle(action, fields, db) {
        let hostStorage = false;
        try { indexedDB.open("laforge-app-data"); hostStorage = true; } catch {}
        if (action === 'add') await db.run('INSERT INTO notes(title) VALUES (?)', [fields.title]);
        return { hostStorage, network:typeof fetch, notes:await db.all('SELECT * FROM notes') };
      }`,
    };
    const options = { ...window.opts, storageKey: await AppData.key(project, {}, 'test') };
    const before = await AppRunner.open(project, options);
    const initial = before.state.value;
    await before.act('add', { title: 'Saved' });
    // WebKit can replace the IDBFactory wrapper between turns. Deny
    // access on the window itself while the worker prepares its save.
    const original = Object.getOwnPropertyDescriptor(window, 'indexedDB');
    Object.defineProperty(window, 'indexedDB', {
      configurable: true,
      get() { throw new DOMException('Storage blocked', 'SecurityError'); },
    });
    let failure;
    try {
      await before.act('add', { title: 'Never saved' });
    } catch (e) { failure = e.message; }
    finally {
      if (original) Object.defineProperty(window, 'indexedDB', original);
      else delete window.indexedDB;
      before.close();
    }
    const status = window.events.at(-1);
    const fresh = await AppRunner.open(project, options);
    const rows = fresh.state.value.notes;
    fresh.close();
    return { initial, status, failure, rows };
  }, files);
  expect(result.initial).toEqual({ hostStorage: false, network: 'undefined', notes: [] });
  expect(result.failure).toContain('storage is unavailable');
  expect(result.status).toEqual({ type: 'error', message: result.failure });
  expect(result.rows).toEqual([{ id: 1, title: 'Saved' }]);
});
