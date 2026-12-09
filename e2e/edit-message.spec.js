import { test, expect } from '@playwright/test';

/**
 * Editing a sent message at a phone's, a tablet's and a desktop's size:
 * Edit under the user's message opens it in place, the box fits the page,
 * and sending it replaces the reply with a new one. The model is a
 * stand-in answering nice-ai's calls here: nothing reaches a real model.
 */

const SIZES = {
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  tablet: { viewport: { width: 820, height: 1180 }, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 900 } },
};

for (const [size, device] of Object.entries(SIZES)) {
  test.describe(`Edit a sent message, ${size}`, () => {
    test.use(device);

    test('opens it in place and sends it again', async ({ page }) => {
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const asked = [];
      await page.route(/supabase\.co\//, (route) => route.abort());
      await page.route(/\/functions\/v1\/nice-ai/, async (route) => {
        const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        const body = JSON.parse(route.request().postData() || '{}');
        const last = body.messages[body.messages.length - 1];
        asked.push(typeof last.content === 'string' ? last.content : last.content.map(p => p.text || '').join(''));
        const ev = (d) => `event: message\ndata: ${JSON.stringify(d)}\n\n`;
        return route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'text/event-stream' }, body: ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Try Crumb & Co.' } }) + ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }) + ev({ type: 'message_stop' }) });
      });
      await page.goto('./#/');
      await page.waitForFunction(() => typeof NiceChatView !== 'undefined' && !!document.querySelector('#app-view'), null, { timeout: 30000 });
      await page.evaluate(() => {
        State.set('user', { id: 'nice-e2e', email: 'nice@e2e.test' }); State.set('guestMode', false);
        const c = ChatStore.createChat();
        ChatStore.renameChat(c.id, 'Names');
        ChatStore.addMessage(c.id, { role: 'user', text: 'Name a cafe by the sea, something short that would look good on a sign' });
        ChatStore.addMessage(c.id, { role: 'assistant', text: 'Tide & Bean', model: 'gemini-2-5-flash' });
        Router.navigate('#/chat/' + c.id);
      });
      await page.waitForSelector('.nc-msg-user');
      const edit = page.locator('.nc-msg-user [data-act="edit"]');
      if (size === 'desktop') await page.hover('.nc-msg-user .nc-bubble');
      await expect(edit).toBeVisible();
      await edit.click();
      const box = page.locator('.nc-edit-text');
      await expect(box).toBeFocused();
      await box.fill('Name a bakery by the sea');
      const fit = await page.evaluate(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect();
        return { box: r('.nc-edit-text'), send: r('[data-act="edit-send"]'), page: document.documentElement.scrollWidth };
      });
      const width = device.viewport.width;
      expect(fit.box.left).toBeGreaterThanOrEqual(0);
      expect(fit.box.right).toBeLessThanOrEqual(width);
      expect(fit.send.right).toBeLessThanOrEqual(width);
      expect(fit.page).toBeLessThanOrEqual(width);
      await page.screenshot({ path: test.info().outputPath(`editing-${size}.png`) });
      await page.keyboard.press('Enter');
      await expect(page.locator('.nc-msg-assistant .nc-md')).toHaveText('Try Crumb & Co.');
      await expect(page.locator('.nc-msg-user .nc-bubble')).toHaveText('Name a bakery by the sea');
      await expect(page.locator('.nc-msg')).toHaveCount(2);
      expect(asked).toEqual(['Name a bakery by the sea']);
      expect(errors).toEqual([]);
    });
  });
}
