import { test, expect } from './test.js';
import { chromiumOnly, onlyAt } from './devices.js';

// All prompts and replies are synthetic. Only assets on the local test
// server can be fetched, even if the model stub stops matching the app.
test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
});

const input = page => page.locator('.code-view #code-input');
const newChat = page => page.locator('#side-ships [data-code-chat=""]');
const sidebar = page => page.locator('#app-sidebar');

test('Code opens on the web with editable starters and keeps a blocked draft', async ({ page }) => {
  await page.goto('./#/code');
  const prompt = input(page);
  await expect(prompt).toBeInViewport();
  await expect(prompt).toBeEditable();
  await expect(page.locator('.code-thread-empty')).toBeVisible();
  await expect(page.locator('#code-open-folder, [data-panel]')).toHaveCount(0);
  await page.locator('[data-code-starter]').first().click();
  await expect(prompt).toHaveValue(/\S/);
  await expect(page.locator('#code-thread .code-msg-user')).toHaveCount(0);
  const draft = (await prompt.inputValue()) + ' In TypeScript.';
  await prompt.fill(draft);
  await page.locator('#code-send').click();
  await expect(page.locator('.auth-modal')).toHaveAccessibleDescription(/Sign in to chat with Code/i);
  await page.locator('.auth-modal-close').click();
  await expect(prompt).toHaveValue(draft);
  await page.reload();
  await expect(prompt).toHaveValue(draft);
  await page.waitForFunction(() => State.get('guestMode') === true);
  await page.evaluate(() => State.set('user', { id: '00000000-0000-4000-8000-000000000001' }));
  await expect(prompt).toHaveValue('');
  await page.locator('#code-resume').click();
  await expect(prompt).toHaveValue(draft);
  await expect(page.locator('#code-thread .code-msg-user')).toHaveCount(0);
});

test('a web Code chat gets a reply without desktop tools and reopens from the sidebar', async ({ page }) => {
  await page.goto('./#/code');
  await expect(input(page)).toBeEditable();
  await page.waitForFunction(() => State.get('guestMode') === true);
  await page.evaluate(() => {
    window.__requests = [];
    SB.functions.invoke = async (name, { body } = {}) => {
      if (name !== 'nice-ai') return { error: { message: 'Offline' } };
      window.__requests.push(body.tools || []);
      return { data: {
        model: body.model, stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 10 },
        content: [{ type: 'text', text: 'An empty array has length zero.' }],
      }, error: null };
    };
    State.set('user', { id: '00000000-0000-4000-8000-000000000001', email: 'code@example.test' });
  });
  await input(page).fill('Explain [].length');
  await page.locator('#code-send').click();
  const thread = page.locator('#code-thread');
  await expect(thread).toContainText('An empty array has length zero.');
  expect(await page.evaluate(() => window.__requests)).toEqual([[]]);
  const narrow = page.viewportSize().width <= 768;
  const pick = async row => {
    if (narrow) await page.locator('#mobile-sidebar-toggle').click();
    await row.click();
    if (narrow) await expect(sidebar(page)).not.toHaveClass(/\bopen\b/);
    else await expect(sidebar(page)).toHaveClass(/\bopen\b/);
  };
  // An account page keeps the last sidebar, whose picks should return to Code.
  await page.evaluate(() => { location.hash = '#/settings'; });
  await expect(page.locator('.settings-danger')).toBeVisible();
  await pick(newChat(page));
  await expect(page).toHaveURL(/#\/code$/);
  await expect(thread.locator('.code-thread-empty')).toBeVisible();
  await pick(page.locator('#side-ships [data-code-chat]:not([data-code-chat=""])'));
  await expect(thread).toContainText('An empty array has length zero.');
  await expect(input(page)).toBeEditable();
});

test('New chat closes the narrow Code drawer and leaves the prompt reachable', async ({ page }) => {
  onlyAt('phone');
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('./#/code');
  await expect(input(page)).toBeInViewport();
  await page.locator('#mobile-sidebar-toggle').click();
  await expect(sidebar(page)).toHaveClass(/\bopen\b/);
  await newChat(page).click();
  await expect(sidebar(page)).not.toHaveClass(/\bopen\b/);
  await expect(page.locator('.app-main')).toHaveJSProperty('inert', false);
  await input(page).fill('Review this function');
  await expect(input(page)).toHaveValue('Review this function');
});

test('desktop Code starts without a folder and carries a first draft into a chosen folder', async ({ page }) => {
  chromiumOnly('the desktop folder picker runs in Electron');
  await page.addInitScript(() => {
    const folder = { id: 'site', name: 'site', root: '/test/site', current: true };
    let current = null;
    window.NiceDesktop = { code: {
      onRunData: () => () => {},
      workspace: async () => current,
      recent: async () => current ? [current] : [],
      openFolder: async () => { current = folder; return current; },
      list: async path => ({ path, entries: [], truncated: false }),
    } };
  });
  await page.goto('./#/code');
  await expect(input(page)).toBeEditable();
  await expect(newChat(page)).toBeVisible();
  await input(page).fill('Trace the entry point');
  await page.locator('#code-open-folder').click();
  await expect(page.locator('#code-change-folder')).toContainText('site');
  await expect(input(page)).toHaveValue('Trace the entry point');
  await expect(page.locator('[data-tab="files"]')).toBeVisible();
  await newChat(page).click();
  await expect(sidebar(page)).toHaveClass(/\bopen\b/);
  await expect(page.locator('#code-open-folder')).toBeVisible();
  await expect(page.locator('[data-panel="files"]')).toHaveCount(0);
  await expect(input(page)).toHaveValue('');
  await page.setViewportSize({ width: 768, height: 800 });
  await page.locator('#mobile-sidebar-toggle').click();
  await page.locator('.side-folder').click();
  await expect(sidebar(page)).not.toHaveClass(/\bopen\b/);
  await expect(input(page)).toHaveValue('Trace the entry point');
  await expect(input(page)).toBeInViewport();
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(sidebar(page)).toHaveClass(/\bopen\b/);
});
