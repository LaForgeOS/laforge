import { test, expect, hadSignInWindow } from './test.js';

/**
 * A chat shared by link: made from the chat's menu, opened by someone else
 * (another browser, signed out) at a phone's and a desktop's size. Pinned:
 *   - the link is compressed and holds the conversation,
 *   - the shared page shows it read-only and fits the page,
 *   - "Continue this chat" makes it the reader's own chat.
 */

test('a chat shared by link opens for someone else and continues as theirs', async ({ browser, browserName }) => {
  // Only Chromium takes clipboard permissions; Safari lets a page write to
  // the clipboard from a click without one. What the app copies is kept as
  // it goes to the clipboard, so every engine reads it the same way.
  const owner = await browser.newContext({ serviceWorkers: 'block', ...(browserName === 'chromium' ? { permissions: ['clipboard-write'] } : {}) });
  await owner.addInitScript(() => {
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = (text) => write(text).then(() => { window.__copied = text; });
  });
  await hadSignInWindow(owner);
  const page = await owner.newPage();
  await page.route(/supabase\.co\//, (route) => route.abort());
  await page.goto('./#/');
  await page.waitForFunction(() => typeof NiceChatView !== 'undefined' && !!document.querySelector('#app-view'), null, { timeout: 30000 });
  await page.evaluate(() => {
    State.set('user', { id: 'share-e2e', email: 'share@e2e.test' }); State.set('guestMode', false);
    const c = ChatStore.createChat();
    ChatStore.addMessage(c.id, { role: 'user', text: 'Plan a launch for a coffee roastery' });
    ChatStore.addMessage(c.id, { role: 'assistant', text: '## The plan\n\n1. Pick a date\n2. **Tell** the regulars\n\n' + 'More detail. '.repeat(200), model: 'claude-5-5-haiku' });
    ChatStore.renameChat(c.id, 'Launch plan');
    Router.navigate('#/chat/' + c.id);
  });
  await page.waitForSelector('.nc-msg-assistant');
  await page.click('[data-act="chat-menu"]');
  await page.click('.nc-chat-menu [data-act="share"]');
  await page.click('text=Copy link');
  await expect(page.getByText('Link copied')).toBeVisible();
  const url = await page.evaluate(() => window.__copied);
  expect(url).toContain('#/shared/z');
  // Compressed: much shorter than the conversation it holds.
  expect(url.length).toBeLessThan(1200);

  for (const size of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const reader = await browser.newContext({ viewport: size, serviceWorkers: 'block' });
    const r = await reader.newPage();
    const errors = [];
    r.on('pageerror', (e) => errors.push(e.message));
    await r.route(/supabase\.co\//, (route) => route.abort());
    await r.goto(url.replace(/^https?:\/\/[^/]+\/app\//, './'));
    await expect(r.locator('.nc-shared .nc-title')).toHaveText('Launch plan');
    await expect(r.locator('.nc-shared .nc-md h3')).toHaveText('The plan');
    await expect(r.locator('.nc-shared .nc-who')).toHaveText('Claude Haiku 5.5');
    await expect(r.locator('#nc-input')).toHaveCount(0);
    expect(await r.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    const btn = await r.locator('[data-act="continue"]').boundingBox();
    expect(btn.x + btn.width).toBeLessThanOrEqual(size.width);
    await r.screenshot({ path: test.info().outputPath(`shared-${size.width}.png`) });
    await r.click('[data-act="continue"]');
    await expect(r.locator('.nc-title')).toHaveText('Launch plan');
    await expect(r.locator('#nc-input')).toBeVisible();
    expect(await r.evaluate(() => { const c = ChatStore.chats()[0]; return ChatStore.messages(c.id).map(m => m.role); })).toEqual(['user', 'assistant']);
    expect(errors).toEqual([]);
    await reader.close();
  }
  await owner.close();
});
