import { test, expect } from '@playwright/test';

/**
 * A project's instructions and files at a phone's, a tablet's and a desktop's size:
 * written on the project's page, saved with ⌘/Ctrl+Enter, shown under its
 * name, and sent with a message in one of its chats. The model is a
 * stand-in answering nice-ai's calls here: nothing reaches a real model.
 * Pinned:
 *   - the instructions go in the system prompt of the project's chats,
 *   - the box and the saved text fit the page, and a project with many
 *     chats still scrolls up to its name,
 *   - nothing on the page throws.
 */

const SIZES = {
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  tablet: { viewport: { width: 820, height: 1180 }, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 900 } },
};

const RULES = 'Answer as our head roaster.\nPrices are in pounds.\nKeep replies under 150 words, and never recommend a competitor by name, even when asked which roaster is best.';

for (const [size, device] of Object.entries(SIZES)) {
  test.describe(`Project instructions, ${size}`, () => {
    test.use(device);

    test('are written on the project page and go with its chats', async ({ page }) => {
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const systems = [];
      await page.route(/supabase\.co\//, (route) => route.abort());
      await page.route(/\/functions\/v1\/nice-ai/, async (route) => {
        const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        const body = JSON.parse(route.request().postData() || '{}');
        systems.push(body.messages[0].content);
        const ev = (d) => `event: message\ndata: ${JSON.stringify(d)}\n\n`;
        return route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'text/event-stream' }, body: ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Noted.' } }) + ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }) + ev({ type: 'message_stop' }) });
      });
      await page.goto('./#/');
      await page.waitForFunction(() => typeof NiceChatView !== 'undefined' && !!document.querySelector('#app-view'), null, { timeout: 30000 });
      // Thirty chats, so the page has to scroll.
      const id = await page.evaluate(() => {
        State.set('user', { id: 'nice-e2e', email: 'nice@e2e.test' }); State.set('guestMode', false);
        const p = ChatStore.createProject('Roastery');
        for (let i = 1; i <= 30; i++) ChatStore.renameChat(ChatStore.createChat({ projectId: p.id }).id, 'Chat ' + i);
        Router.navigate('#/project/' + p.id);
        return p.id;
      });
      await page.waitForFunction(() => !!Router.drawn() && !!document.querySelector('.nc-hero-project'));

      await page.click('[data-act="instr-edit"]');
      await expect(page.locator('#nc-instr-text')).toBeFocused();
      await page.keyboard.type(RULES);
      await expect(page.locator('#nc-instr-count')).toHaveText(`${RULES.length} / 6,000`);
      const editing = await page.evaluate(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect();
        return { box: r('#nc-instr-text'), save: r('[data-act="instr-save"]'), page: document.documentElement.scrollWidth };
      });
      const width = device.viewport.width;
      expect(editing.box.left).toBeGreaterThanOrEqual(0);
      expect(editing.box.right).toBeLessThanOrEqual(width);
      expect(editing.save.right).toBeLessThanOrEqual(width);
      expect(editing.page).toBeLessThanOrEqual(width);
      await page.screenshot({ path: test.info().outputPath(`editing-${size}.png`) });
      await page.keyboard.press('ControlOrMeta+Enter');

      await expect(page.locator('.nc-instr-shown')).toBeVisible();
      expect(await page.evaluate((pid) => ChatStore.project(pid).instructions, id)).toBe(RULES);
      // Scrolled to the top, the project's name is in view, under no edge.
      const top = await page.evaluate(() => {
        const hero = document.querySelector('.nc-hero-project');
        hero.scrollTop = 0;
        return { name: document.querySelector('.nc-hero-project .nc-greeting').getBoundingClientRect().top, hero: hero.getBoundingClientRect().top, scrolls: hero.scrollHeight > hero.clientHeight };
      });
      expect(top.scrolls).toBe(true);
      expect(top.name).toBeGreaterThanOrEqual(top.hero);
      await page.screenshot({ path: test.info().outputPath(`saved-${size}.png`) });

      // A file with a long name: the list fits, and the file goes too.
      await page.setInputFiles('#nc-pfile', { name: 'wholesale-price-list-for-cafes-and-shops-2026.csv', mimeType: 'text/csv', buffer: Buffer.from('bag,price\n250g,9.50\n1kg,32.00\n') });
      await expect(page.locator('.nc-pfile-name')).toHaveText('wholesale-price-list-for-cafes-and-shops-2026.csv');
      const list = await page.evaluate(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect();
        return { row: r('.nc-pfile'), x: r('.nc-pfile .nc-file-x'), page: document.documentElement.scrollWidth };
      });
      expect(list.row.right).toBeLessThanOrEqual(width);
      expect(list.x.right).toBeLessThanOrEqual(list.row.right);
      expect(list.page).toBeLessThanOrEqual(width);
      await page.evaluate(() => { document.querySelector('.nc-hero-project').scrollTop = 0; });
      await page.screenshot({ path: test.info().outputPath(`files-${size}.png`) });

      await page.fill('#nc-input', 'Price a 250g bag');
      await page.press('#nc-input', 'Enter');
      await expect.poll(() => systems.length).toBe(1);
      expect(systems[0]).toContain('This chat is in the user\'s project "Roastery"');
      expect(systems[0]).toContain('<project_instructions>\n' + RULES + '\n</project_instructions>');
      expect(systems[0]).toContain('<project_file name="wholesale-price-list-for-cafes-and-shops-2026.csv">\nbag,price\n250g,9.50\n1kg,32.00\n\n</project_file>');
      expect(errors).toEqual([]);
    });
  });
}
