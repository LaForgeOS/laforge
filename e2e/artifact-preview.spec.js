import { test, expect } from '@playwright/test';
import { SIZES, onlyAt } from './devices.js';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * A page a reply wrote, previewed beside the chat, under the site's own
 * security policies (_headers): La Forge's on the app, the preview frame's
 * own on it. Pinned:
 *   - the page's inline script runs in the frame,
 *   - the frame has no origin: its script can't read La Forge's storage,
 *   - it fits beside the chat on a desktop and over it on a phone.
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

// Blocking service workers (as some configs do) has Playwright touch
// navigator.serviceWorker in every frame, which throws in a frame with no
// origin: the app's own code never does.
test.use({ serviceWorkers: 'allow' });

const PAGE = '<!DOCTYPE html><html><body><p id="out">waiting</p><script>let seen; try { seen = localStorage.length } catch (e) { seen = "blocked" } document.getElementById("out").textContent = "ran: " + (6 * 7) + ", storage: " + seen;</script></body></html>';

for (const [name, { viewport: size }] of Object.entries(SIZES)) {
  test(`previews a reply's page under the site's policies, ${size.width}px`, async ({ page }) => {
    onlyAt(name);
    await page.setViewportSize(size);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const app = policy('/app/*'), frame = policy('/public/artifact-frame.html');
    expect(app).toBeTruthy();
    expect(frame).toBeTruthy();
    await page.route(/\/app\/(index\.html)?(\?.*)?$/, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': app } });
    });
    await page.route(/\/public\/artifact-frame\.html/, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': frame } });
    });
    await page.route(/supabase\.co\//, (route) => route.abort());
    await page.goto('./#/');
    await page.waitForFunction(() => typeof NiceChatView !== 'undefined' && !!document.querySelector('#app-view'), null, { timeout: 30000 });
    await page.evaluate((html) => {
      State.set('user', { id: 'art-e2e', email: 'art@e2e.test' }); State.set('guestMode', false);
      localStorage.setItem('secret-e2e', 'x');
      const c = ChatStore.createChat();
      ChatStore.addMessage(c.id, { role: 'user', text: 'Make a page' });
      ChatStore.addMessage(c.id, { role: 'assistant', text: 'Here it is:\n\n```html\n' + html + '\n```' });
      Router.navigate('#/chat/' + c.id);
    }, PAGE);
    // The chat drawn (the router swaps the page in), not the page before it.
    await page.waitForFunction(() => !!Router.drawn() && !!document.querySelector('[data-act="artifact"]'));
    await page.click('[data-act="artifact"]');
    const out = page.frameLocator('.nc-artifact-frame').locator('#out');
    await expect(out).toHaveText('ran: 42, storage: blocked');
    const box = await page.locator('.nc-artifact').boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width + 1);
    await page.screenshot({ path: test.info().outputPath(`preview-${size.width}.png`) });
    expect(errors).toEqual([]);
  });
}
