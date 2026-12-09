import { test, expect } from '@playwright/test';

/**
 * Files stay in the conversation, across a reload: an image and a CSV
 * sent with one message are kept on the device (IndexedDB), and the next
 * question, asked after the page reloads, sends them again. The model is
 * a stand-in answering nice-ai's calls here: nothing reaches a real model.
 */

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

test('files sent with a message go again after a reload', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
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
