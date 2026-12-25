import { test, expect } from './test.js';
import { chromiumOnly } from './devices.js';
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

/**
 * Files stay in the conversation, across a reload: an image and a CSV
 * sent with one message are kept on the device (IndexedDB), and the next
 * question, asked after the page reloads, sends them again. The model is
 * a stand-in answering nice-ai's calls here: nothing reaches a real model.
 */

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

test('files sent with a message go again after a reload', async ({ page }) => {
  const errors = [];
  // Safari also calls each request that the reload below cuts off an error.
  // That is the browser's, not the app's.
  page.on('pageerror', (e) => { if (!/due to access control checks/.test(e.message)) errors.push(e.message); });
  const bodies = [];
  await page.route(/supabase\.co\//, (route) => route.abort());
  await page.route(/\/functions\/v1\/nice-ai/, async (route) => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = JSON.parse(route.request().postData() || '{}');
    bodies.push(body);
    // A reply that may run code on the CSV comes whole, as tool turns do.
    if (!body.stream) return route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify({ content: [{ type: 'text', text: 'Noted.' }], stop_reason: 'end_turn', model: body.model, usage: { input_tokens: 100, output_tokens: 5 } }) });
    const ev = (d) => `event: message\ndata: ${JSON.stringify(d)}\n\n`;
    return route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'text/event-stream' }, body: ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Noted.' } }) + ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }) + ev({ type: 'message_stop' }) });
  });
  const ready = () => page.waitForFunction(() => typeof NiceChatView !== 'undefined' && !!document.querySelector('#app-view'), null, { timeout: 30000 });
  const signIn = () => page.evaluate(() => { State.set('user', { id: 'files-e2e', email: 'files@e2e.test' }); State.set('guestMode', false); });
  await page.goto('./#/');
  await ready();
  await signIn();
  const id = await page.evaluate(() => { const c = ChatStore.createChat(); Router.navigate('#/chat/' + c.id); return c.id; });
  // The page swapped in (the router fades the last one out first).
  await page.waitForFunction(() => !!Router.drawn() && !!document.querySelector('.nc-head') && !!document.querySelector('#nc-input'));
  await page.setInputFiles('#nc-file', [
    { name: 'dot.png', mimeType: 'image/png', buffer: PNG },
    { name: 'sales.csv', mimeType: 'text/csv', buffer: Buffer.from('region,total\nNorth,120\nSouth,80\n') },
  ]);
  await expect(page.locator('#nc-files .nc-file')).toHaveCount(2);
  await page.fill('#nc-input', 'Which region sold more?');
  await page.press('#nc-input', 'Enter');
  await expect.poll(() => bodies.length).toBe(1);
  await expect(page.locator('.nc-msg-assistant .nc-md')).toHaveText('Noted.');
  // With a data file in the chat, the reply may run code on it.
  expect((bodies[0].tools || []).map(t => t.name)).toContain('run_code');
  // Kept on the device, not in the chats' record.
  await expect.poll(() => page.evaluate(() => new Promise((resolve) => {
    const r = indexedDB.open('nice-files');
    r.onsuccess = () => { const q = r.result.transaction('files').objectStore('files').getAll(); q.onsuccess = () => resolve(q.result.map(x => x.files.map(f => f.name).join(','))); };
    r.onerror = () => resolve([]);
  }))).toEqual(['dot.png,sales.csv']);
  expect(await page.evaluate(() => localStorage.getItem(Utils.KEYS.chats('files-e2e')))).not.toContain('data:image');

  await page.reload();
  await ready();
  await signIn();
  await page.evaluate((cid) => Router.navigate('#/chat/' + cid), id);
  await page.waitForSelector('.nc-msg-user');
  await page.fill('#nc-input', 'And by how much?');
  await page.press('#nc-input', 'Enter');
  await expect.poll(() => bodies.length).toBe(2);
  const first = bodies[1].messages.find(m => m.role === 'user');
  const parts = Array.isArray(first.content) ? first.content : [{ type: 'text', text: first.content }];
  const text = parts.filter(p => p.type === 'text').map(p => p.text).join('\n');
  expect(text).toContain('North,120');
  expect(parts.some(p => (p.type === 'image_url' && /^data:image\/png/.test(p.image_url.url)) || (p.type === 'image' && p.source))).toBe(true);
  expect(errors).toEqual([]);
});

// A file is let go where the hand is, not always on the message box: the
// browser would open it, in place of the page or in a tab of its own.
test('a file dropped beside the message box is added, and one dropped on the menu opens nothing', async ({ page, context }) => {
  chromiumOnly('only Chromium can be told to drag a file in');
  await page.route(/supabase\.co\//, (route) => route.abort());
  const file = test.info().outputPath('sales.csv');
  writeFileSync(file, 'region,total\nNorth,120\n');
  await page.goto('./#/');
  await page.waitForFunction(() => typeof NiceChatView !== 'undefined' && !!document.querySelector('#nc-input'), null, { timeout: 30000 });
  const cdp = await context.newCDPSession(page);
  const drag = async (x, y, ...types) => { for (const type of types) await cdp.send('Input.dispatchDragEvent', { type, x, y, data: { items: [], files: [file], dragOperationsMask: 1 } }); };
  const box = await page.locator('#nc-prompt').boundingBox();
  const x = box.x + 80, y = box.y - 120;
  await drag(x, y, 'dragEnter', 'dragOver');
  await expect(page.locator('#nc-prompt')).toHaveClass(/is-drop/); // where it will go
  await drag(x, y, 'drop');
  await expect(page.locator('#nc-files .nc-file')).toHaveText(/sales\.csv/);
  await expect(page.locator('#nc-prompt')).not.toHaveClass(/is-drop/);
  const menu = await page.locator('.app-sidebar').boundingBox();
  await drag(menu.x + 60, menu.y + menu.height / 2, 'dragEnter', 'dragOver', 'drop');
  await page.evaluate(() => Router.navigate('#/docs'));
  await page.locator('.docs-content p').first().waitFor();
  await drag(x, y, 'dragEnter', 'dragOver', 'drop');
  await page.waitForTimeout(700);
  expect(context.pages().map(p => new URL(p.url()).protocol)).toEqual(['http:']);
  await page.evaluate(() => Router.navigate('#/'));
  await expect(page.locator('#nc-files .nc-file')).toHaveCount(1);
});

// What a provider refuses, it refuses with every later message too: a
// picture goes as a kind they all read, or is refused as it is added.
test('a picture of another kind goes as a PNG, and one no browser opens is refused', async ({ page }) => {
  await page.route(/supabase\.co\//, (route) => route.abort());
  const app = readFileSync(join(__dirname, '..', '_headers'), 'utf8').match(/^\/app\/\*\n(?:\s.*\n)*?\s+Content-Security-Policy: (.*)$/m)[1];
  await page.route(/\/app\/(index\.html)?(\?.*)?$/, async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': app } });
  });
  await page.goto('./#/');
  await page.waitForFunction(() => typeof NiceChatView !== 'undefined' && !!document.querySelector('#nc-file'), null, { timeout: 30000 });
  // Two by two pixels, 24 bits each.
  const bmp = Buffer.alloc(70);
  bmp.write('BM'); bmp.writeUInt32LE(70, 2); bmp.writeUInt32LE(54, 10); bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(2, 18); bmp.writeInt32LE(2, 22); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28);
  await page.setInputFiles('#nc-file', [
    { name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect width="40" height="20" fill="red"/></svg>') },
    { name: 'shot.bmp', mimeType: 'image/bmp', buffer: bmp },
    { name: 'damaged.png', mimeType: 'image/png', buffer: PNG.subarray(0, 20) },
  ]);
  await expect(page.locator('#nc-files .nc-file-name')).toHaveText(['logo.png', 'shot.png']);
  await expect(page.getByText("Couldn't read damaged.png")).toBeVisible();
  const read = await page.evaluate(async () => {
    const svg = await AttachmentUtils.read(new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><rect width="40" height="20" fill="red"/></svg>'], 'a.svg', { type: 'image/svg+xml' }));
    const c = document.createElement('canvas');
    const pic = new Image();
    pic.src = svg.dataUrl;
    await pic.decode();
    c.width = c.height = 1;
    c.getContext('2d').drawImage(pic, pic.naturalWidth / 2, pic.naturalHeight / 2, 1, 1, 0, 0, 1, 1);
    return { type: svg.dataUrl.slice(0, 14), long: Math.max(pic.naturalWidth, pic.naturalHeight), middle: [...c.getContext('2d').getImageData(0, 0, 1, 1).data] };
  });
  expect(read).toMatchObject({ type: 'data:image/png', long: 2048, middle: [255, 0, 0, 255] });
});
