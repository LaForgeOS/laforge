import { test, expect } from './test.js';
import { SIZES, onlyAt } from './devices.js';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * A page a reply wrote, previewed beside the chat, under the site's own
 * security policies: LaForge's (_headers) on the app, the preview frame's
 * own in the frame's own tag, which is served here with no headers. Pinned:
 *   - the page's inline script runs in the frame,
 *   - the frame has no origin: its script can't read LaForge's storage,
 *   - the frame's policy holds for the page written into it: https only,
 *   - it fits beside the chat on a desktop and over it on a phone,
 *   - a loop in it that never ends is stopped, and LaForge goes on.
 */

// The Content-Security-Policy _headers gives a path.
function policy(path) {
  const lines = readFileSync(join(__dirname, '..', '_headers'), 'utf8').split('\n');
  const at = lines.findIndex(l => l.trim() === path);
  for (let i = at + 1; i < lines.length && /^\s/.test(lines[i]); i++) {
    const m = lines[i].trim().match(/^Content-Security-Policy:\s*(.+)$/);
    if (m) return m[1];
  }
  return null;
}

// Playwright's built-in worker blocker raises a page error inside an
// originless iframe. Remove the API before any app code or route mocks
// instead, keeping the page error assertion below intact.
test.use({ serviceWorkers: 'allow' });
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => { delete Navigator.prototype.serviceWorker; });
});

const PAGE = '<!DOCTYPE html><html><body><p id="out">waiting</p><script>let seen; try { seen = localStorage.length } catch (e) { seen = "blocked" } const say = (net) => { document.getElementById("out").textContent = "ran: " + (6 * 7) + ", storage: " + seen + ", http: " + net; }; fetch(document.baseURI, { mode: "no-cors" }).then(() => say("open"), () => say("blocked"));</script></body></html>';

// A chat with this page in its reply, previewed.
async function preview(page, html) {
  await page.route(/supabase\.co\//, (route) => route.abort());
  await page.goto('./#/');
  await page.waitForFunction(() => typeof NiceChatView !== 'undefined' && !!document.querySelector('#app-view'), null, { timeout: 30000 });
  expect(await page.evaluate(() => 'serviceWorker' in navigator)).toBe(false);
  await page.evaluate((html) => {
    State.set('user', { id: 'art-e2e', email: 'art@e2e.test' }); State.set('guestMode', false);
    localStorage.setItem('secret-e2e', 'x');
    const c = ChatStore.createChat();
    ChatStore.addMessage(c.id, { role: 'user', text: 'Make a page' });
    ChatStore.addMessage(c.id, { role: 'assistant', text: 'Here it is:\n\n```html\n' + html + '\n```' });
    Router.navigate('#/chat/' + c.id);
  }, html);
  // The chat drawn (the router swaps the page in), not the page before it.
  await page.waitForFunction(() => !!Router.drawn() && !!document.querySelector('[data-act="artifact"]'));
  await page.click('[data-act="artifact"]');
  return page.frameLocator('.nc-artifact-frame').locator('#out');
}

for (const [name, { viewport: size }] of Object.entries(SIZES)) {
  test(`previews a reply's page under the site's policies, ${size.width}px`, async ({ page }) => {
    onlyAt(name);
    await page.setViewportSize(size);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const app = policy('/app/*');
    expect(app).toBeTruthy();
    await page.route(/\/app\/(index\.html)?(\?.*)?$/, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': app } });
    });
    const out = await preview(page, PAGE);
    await expect(out).toHaveText('ran: 42, storage: blocked, http: blocked');
    const box = await page.locator('.nc-artifact').boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width + 1);
    await page.screenshot({ path: test.info().outputPath(`preview-${size.width}.png`) });
    expect(errors).toEqual([]);
  });
}

// Safari runs the frame on LaForge's own thread, which stood still with it.
test('stops a page whose loop never ends, and LaForge goes on', async ({ page }) => {
  onlyAt('desktop');
  const out = await preview(page, '<!DOCTYPE html><p id="out">waiting</p><script>setTimeout(() => { try { for (let n = 0; ; n++); } catch { document.getElementById("out").textContent = document.compatMode + ", stopped"; } }, 300)</script>');
  await expect(out).toHaveText('CSS1Compat, stopped', { timeout: 20000 });
  await expect(page.locator('.nc-artifact-state')).toHaveText('The page ran too long and was stopped');
  await page.click('[data-act="artifact-close"]');
  await expect(page.locator('.nc-artifact')).toHaveCount(0);
});
