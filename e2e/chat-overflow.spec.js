import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './test.js';

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ context, baseURL }) => {
  const site = new URL(baseURL);
  expect(['localhost', '127.0.0.1', '[::1]']).toContain(site.hostname);
  await context.routeWebSocket(/.*/, socket => socket.close());
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === site.origin && route.request().method() === 'GET' && /^\/(app|assets|public)\//.test(url.pathname)
      ? route.continue() : route.abort();
  });
});

test('a full browser keeps offline messages across reload and syncs them once', async ({ page }) => {
  // Only the simulated account's table survives navigation in the test runner.
  // The app must recover its own changes from the browser before reconnecting.
  const helper = readFileSync(join(process.cwd(), 'app/js/__tests__/helpers/sync-table.js'), 'utf8');
  await page.addInitScript({ content: `(() => { ${helper.replace('export function syncTable', 'function syncTable')}
    window.accountTable = syncTable();
  })();` });
  const signIn = async saved => {
    await page.locator('#nc-input').waitFor();
    await page.evaluate(snapshot => {
      if (snapshot) {
        window.dispatchEvent(new Event('offline'));
        accountTable.rows = new Map(snapshot.rows);
        accountTable.clock = snapshot.clock;
      }
      const from = SB.client.from.bind(SB.client);
      SB.client.from = name => name === ChatSync.TABLE ? accountTable.client.from(name) : from(name);
      State.set('user', { id: 'quota-e2e', email: 'quota@example.invalid' });
      State.set('guestMode', false);
    }, saved);
  };

  await page.goto('./#/');
  await signIn();
  const { id, rows, clock } = await page.evaluate(async () => {
    const { id } = ChatStore.createChat({ title: 'Quota test' });
    ChatStore.addMessage(id, { role: 'user', text: 'First message' });
    ChatSync.setEnabled(true);
    await ChatSync.sync();
    return { id, rows: [...accountTable.rows], clock: accountTable.clock };
  });
  expect(new Map(rows).get('chat:' + id).data.messages).toHaveLength(1);

  const messages = await page.evaluate(id => {
    window.dispatchEvent(new Event('offline'));
    // Find this engine's real quota. Leave enough room for startup and
    // the small sync record, but too little for the next message.
    localStorage.setItem('quota-reserve', 'x'.repeat(8192));
    for (let n = 1048576, i = 0; n >= 8192 && i < 32; ) {
      try { localStorage.setItem('quota-fill-' + i++, 'x'.repeat(n)); }
      catch (e) { if (e.name !== 'QuotaExceededError') throw e; n /= 2; }
    }
    localStorage.removeItem('quota-reserve');
    if (Utils.hasRoom(32768)) throw new Error('Could not reproduce a full localStorage');
    ChatStore.addMessage(id, { role: 'user', text: 'Offline '.repeat(4096) });
    ChatStore.addMessage(id, { role: 'assistant', text: 'Offline answer' });
    return ChatStore.messages(id);
  }, id);
  expect(messages).toHaveLength(3);

  // Reload right away, without polling the database or waiting for sync.
  await page.reload();
  await signIn({ rows, clock });
  expect(await page.evaluate(async id => {
    const copy = await FileStore.chatCopy(Utils.KEYS.chats('quota-e2e'));
    return JSON.parse(copy.text).messages[id];
  }, id)).toEqual(messages);
  expect(await page.evaluate(id => ({
    online: SB.isOnline(), sync: ChatSync.enabled(), unsaved: ChatStore.unsaved(),
    messages: ChatStore.messages(id), writes: accountTable.writes,
  }), id)).toEqual({ online: false, sync: true, unsaved: 0, messages, writes: [] });

  for (let i = 0; i < 2; i++) {
    const result = await page.evaluate(async id => {
      window.dispatchEvent(new Event('offline'));
      const synced = new Promise(resolve => document.addEventListener(ChatSync.EVENT, () => resolve(), { once: true }));
      window.dispatchEvent(new Event('online'));
      await synced;
      return { messages: accountTable.rows.get('chat:' + id).data.messages, writes: accountTable.writes };
    }, id);
    expect(result).toEqual({ messages, writes: ['chat:' + id] });
  }
});

test('a guest can export unsaved messages and recover without another edit', async ({ page }) => {
  await page.goto('./#/');
  await page.locator('#nc-input').waitFor();
  const { id, messages } = await page.evaluate(async () => {
    const { id } = ChatStore.createChat({ title: 'Travel' });
    ChatStore.addMessage(id, { role: 'user', text: 'Saved first' });
    // Refuse only writes to this guest's chat list. Reads and the rest
    // of the app's storage still work as they do at the quota limit.
    const key = Utils.KEYS.chats(null);
    const set = Storage.prototype.setItem;
    const put = IDBObjectStore.prototype.put;
    Storage.prototype.setItem = function (k, value) {
      if (this === localStorage && k === key) throw new DOMException('Full', 'QuotaExceededError');
      return set.call(this, k, value);
    };
    IDBObjectStore.prototype.put = function (row, ...rest) {
      if (row.key === key) throw new DOMException('Full', 'QuotaExceededError');
      return put.call(this, row, ...rest);
    };
    window.makeSpace = () => { Storage.prototype.setItem = set; };
    ChatStore.addMessage(id, { role: 'user', text: 'Offline question' });
    await ChatStore.pending();
    ChatStore.addMessage(id, { role: 'assistant', text: 'Later answer' });
    await ChatStore.pending();
    return { id, messages: ChatStore.messages(id) };
  });
  const bar = page.locator('#chat-save-warning');
  await expect(bar.getByRole('alert')).toContainText('Not saved on this device');
  await expect(bar.locator('summary')).toHaveText('1 chat · 2 messages');
  await bar.locator('summary').press('Enter');
  await expect(bar.getByText('Travel — 2 new messages')).toBeVisible();
  await bar.getByRole('button', { name: 'Retry now' }).click();
  await expect(bar.getByRole('alert')).toContainText('Retry failed');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    bar.getByRole('button', { name: 'Export chats' }).press('Enter'),
  ]);
  const saved = JSON.parse(readFileSync(await download.path(), 'utf8'));
  expect(Object.keys(saved.localStorage)).toEqual(['nice-chats-guest']);
  expect(JSON.parse(saved.localStorage['nice-chats-guest']).messages[id]).toEqual(messages);
  await download.delete();
  await expect(bar).toBeVisible();
  expect(await page.evaluate(() => ChatStore.unsaved())).toBeTruthy();
  // No edit, focus event or network transition after space becomes available.
  await page.evaluate(() => window.makeSpace());
  await expect(bar).toHaveCount(0, { timeout: 35000 });
  await page.reload();
  await page.locator('#nc-input').waitFor();
  expect(await page.evaluate(id => ChatStore.messages(id), id)).toEqual(messages);
});

test('a database held open has no readable attachments or overflow chats after local cleanup', async ({ page }) => {
  await page.goto('./#/');
  await page.waitForFunction(() => typeof Router !== 'undefined' && !!Router.drawn());
  const result = await page.evaluate(async () => {
    await FileStore.put('test-msg', [{ name: 'test.txt', kind: 'text', text: 'test' }], { synced: true });
    await FileStore.putChatCopy({ key: 'nice-chats-guest', text: 'test' });
    function read(request) {
      return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    const other = await read(indexedDB.open('nice-files'));
    const keys = () => read(other.transaction('files').objectStore('files').getAllKeys());
    try {
      const before = await keys(), cleared = await FileStore.clearAll();
      // A new window must be able to restore even while the old handle stays open.
      const next = await read(indexedDB.open('nice-files'));
      try {
        const after = await read(next.transaction('files').objectStore('files').getAllKeys());
        return { before, cleared, after };
      } finally { next.close(); }
    } finally { other.close(); }
  });
  expect(result.before).toEqual(['guest:test-msg', 'nice-chats-guest']);
  expect(result.cleared).toBe(true);
  expect(result.after).toEqual([]);
});

test('a guest note follows its first account after a storage retry and reload', async ({ page }) => {
  await page.goto('./#/');
  await page.locator('#nc-input').waitFor();
  const text = 'Example handoff';
  await page.evaluate(text => {
    MemoryStore.add(text);
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === Utils.KEYS.memory('first')) throw new DOMException('Full', 'QuotaExceededError');
      return set.call(this, key, value);
    };
    try { State.set('user', { id: 'first' }); }
    finally { Storage.prototype.setItem = set; }
  }, text);
  await page.reload();
  await page.locator('#nc-input').waitFor();
  const result = await page.evaluate(async () => {
    const notes = () => MemoryStore.list().map(n => n.text);
    const guest = notes();
    let backup;
    const save = Utils.saveFile;
    Utils.saveFile = async (_, file) => { backup = JSON.parse(await file.text()); return true; };
    try { await DataIO.exportData(); } finally { Utils.saveFile = save; }
    State.set('user', { id: 'second' });
    const second = notes();
    State.set('user', { id: 'first' });
    return { guest, exported: Object.hasOwn(backup.localStorage, Utils.KEYS.memory(null)), second, first: notes() };
  });
  expect(result).toEqual({ guest: [], exported: false, second: [], first: [text] });
});
