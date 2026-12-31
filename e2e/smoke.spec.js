import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { appPolicy } from '../scripts/csp-hashes.js';
import { test, expect, setTheme } from './test.js';
import AxeBuilder from '@axe-core/playwright';
import { chromiumOnly, onlyAt, notOnPhone } from './devices.js';

/**
 * LaForge E2E Smoke Tests
 *
 * Routes:
 *   #/            → NiceChatView ('Chat') — NICE: start a chat; #/project/:id and #/chat/:id
 *   #/code        → CodeView ('Code') — chat on the web and desktop, with folder tools on desktop
 *   #/connections → ConnectionsView ('Connectors')
 *   #/models      → VaultView ('Models')
 *   #/security    → SecurityView ('Security')
 *   #/settings    → SettingsView ('Settings')
 *   #/billing     → WalletView ('Credit'; #/wallet forwards)
 *   #/docs        → DocsView ('Documentation')
 *   #/theme-editor → ThemeEditorView ('Theme Editor')
 *
 * Redirects:
 *   #/integrations → #/connections; #/vault and #/connections?tab=models → #/models
 *   #/security?tab=integrations → #/connections, ?tab=models|vault → #/models, ?tab=wallet → #/billing
 */

// The live database is never asked: these run as a fake or signed-out user,
// and every request they made there was refused (about 10,000 a week in its logs).
test.beforeEach(async ({ page }) => {
  await page.route(/supabase\.co\//, (route) => route.abort());
});

/** Wait for the app to fully bootstrap (all 40+ scripts loaded + first render) */
async function waitForApp(page) {
  await page.goto('./');
  await page.waitForFunction(
    () => typeof State !== 'undefined' && typeof Router !== 'undefined',
    { timeout: 30000 }
  );
  // Wait for initial render to complete
  await page.locator('#app-view').waitFor({ state: 'visible', timeout: 15000 });
}

/** Navigate to a hash route and wait for the router to process it */
async function navigateTo(page, hash, expectedTitle) {
  await page.evaluate((h) => { window.location.hash = h; }, hash);
  if (expectedTitle) {
    // Wait for document.title to update (set by Router on every navigation)
    await page.waitForFunction(
      (t) => document.title.includes(t),
      expectedTitle,
      { timeout: 15000 }
    );
  } else {
    await page.waitForTimeout(1000);
  }
}

// Cloudflare adds its visit counter to every live page, a module script at the
// end of the body. Where a firewall swallows that address the app stayed blank.
test('the app starts though the visit counter never answers', async ({ page }) => {
  let asked = false;
  await page.route('https://static.cloudflareinsights.com/**', () => { asked = true; });
  await page.route(/\/app\/(\?.*)?$/, async (route) => {
    const res = await route.fetch();
    const counter = '<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js" crossorigin="anonymous"></script>';
    await route.fulfill({ response: res, body: (await res.text()).replace('</body>', counter + '</body>') });
  });
  await page.goto('./', { waitUntil: 'commit' });
  await expect(page.locator('#nc-input')).toBeVisible({ timeout: 10000 });
  expect([asked, await page.evaluate(() => document.readyState)]).toEqual([true, 'interactive']);
});

// ═══════════════════════════════════════════════════════════════════
// Smoke Tests — verify the app loads and basic navigation works
// ═══════════════════════════════════════════════════════════════════

test.describe('Smoke Tests', () => {
  test('app loads and renders', async ({ page }) => {
    await waitForApp(page);
    await expect(page.locator('#app-view')).toBeVisible();
    await expect(page.locator('#app-page-title')).toBeAttached();
  });

  test('sidebar navigation works', async ({ page }) => {
    notOnPhone('the docked sidebar; on a phone it is a drawer, which "responsive layout at mobile width" covers');
    await waitForApp(page);
    const sidebar = page.locator('#app-sidebar');
    await expect(sidebar).toBeVisible();
    // Desktop opens with the sidebar docked: the projects, and nothing else.
    // The sidebar has no logo; NICE in its header is Home.
    await expect(sidebar).toHaveClass(/\bopen\b/);
    await expect(sidebar.locator('use[href="#icon-nice"]')).toHaveCount(0);
    const nice = page.locator('.side-header .app-mode-btn[aria-label="NICE"]');
    await expect(nice).toHaveAttribute('href', '#/');
    // Icon-only, named on hover; back and forward sit beside the toggle.
    await expect(nice.locator('use[href="#icon-orchestrate"]')).toHaveCount(1);
    await expect(page.locator('#app-mode-code')).toHaveAttribute('data-tip', 'Code');
    await expect(page.locator('#app-nav-back')).toBeVisible();
    await expect(page.locator('#app-nav-forward')).toBeVisible();
    await expect(page.locator('.side-header-nav #side-search')).toBeVisible();
    await expect(page.locator('#side-search')).toHaveAttribute('data-tip', 'Search');
    await expect(page.locator('#side-search')).toHaveText('');
    await expect(page.locator('#app-mode-code')).toBeVisible();
    await expect(page.locator('.side-primary')).toHaveCount(0);
    await expect(page.locator('#side-ships')).toBeAttached();
    await expect(page.locator('#side-chats-folder')).toHaveCount(0);
    // Themes is a row in the account menu, then Scheduled, Connectors and Models.
    await page.locator('#side-more-btn').click();
    const rows = await page.locator('#side-popover .side-popover-item span:first-of-type').allTextContents();
    expect(rows).not.toContain('Blueprints');
    expect(rows.indexOf('Themes')).toBe(rows.indexOf('Connectors') - 2);
    expect(rows.indexOf('Scheduled')).toBe(rows.indexOf('Connectors') - 1);
    expect(rows.indexOf('Models')).toBe(rows.indexOf('Connectors') + 1);
    // Themes opens its own page; Use on a card switches the theme.
    await page.locator('#side-popover .side-popover-item', { hasText: 'Themes' }).click();
    await expect(page).toHaveURL(/#\/themes$/);
    // Choosing a page leaves the docked sidebar open.
    await expect(sidebar).toHaveClass(/\bopen\b/);
    await expect(page.locator('.theme-card[data-theme-card="nice-dark"]')).toHaveClass(/\bactive\b/);
    await page.locator('.themes-use[data-theme-id="matrix"]').click();
    expect(await page.getAttribute('html', 'data-theme')).toBe('matrix');
    // Then the voice screen, its core running, waiting for Start.
    await expect(page).toHaveURL(/#\/voice\?start=tap$/);
    await expect(page.locator('#jv-pp-reactor .tc-matrix')).toBeVisible();
    await page.evaluate(() => Router.navigate('#/themes'));
    await expect(page.locator('.theme-card[data-theme-card="matrix"] .themes-in-use')).toBeVisible();
    await page.evaluate(() => Theme.set('nice'));
    await navigateTo(page, '#/settings', 'Settings');
    // The header's toggle closes the sidebar: no rail is left, only the
    // LaForge mark floating top left, which opens it again (it takes keyboard
    // focus, and the page's header row starts after it). NICE goes Home.
    const toggle = page.locator('#app-sidebar-toggle');
    const float = page.locator('#app-float-toggle');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(float).toBeHidden();
    await toggle.click();
    await expect(sidebar).not.toHaveClass(/\bopen\b/);
    await expect(nice).toBeHidden();
    await expect(float).toBeVisible();
    await expect(float).toHaveAttribute('aria-label', 'Open sidebar');
    await expect(float).toHaveAttribute('aria-expanded', 'false');
    const mark = await float.boundingBox();
    const head = await page.locator('#app-page-head-title').boundingBox();
    expect(head.x).toBeGreaterThanOrEqual(mark.x + mark.width);
    // An explicit close persists until the mark opens it again.
    await page.reload();
    await expect(float).toBeVisible();
    await expect(sidebar).not.toHaveClass(/\bopen\b/);
    await float.focus();
    await page.keyboard.press('Enter');
    await expect(sidebar).toHaveClass(/\bopen\b/);
    await expect(float).toBeHidden();
    await nice.click();
    await page.waitForFunction(() => location.hash === '#/');
    // Code opens directly to a working prompt even without a desktop host.
    await page.locator('#app-mode-code').click();
    await page.waitForFunction(() => location.hash === '#/code');
    await expect(page.locator('.code-view #code-input')).toBeEditable();
    await expect(page.locator('.code-thread-empty')).toBeVisible();
    await expect(page.locator('#app-mode-code')).toHaveClass(/\bis-on\b/);
    await expect(nice).not.toHaveClass(/\bis-on\b/);
    await expect(page.locator('#nice-ai-panel, .nice-ai').first()).toBeHidden();
    await nice.click();
    await page.waitForFunction(() => location.hash === '#/');
    await expect(nice).toHaveClass(/\bis-on\b/);
    await expect(sidebar).toHaveClass(/\bopen\b/);
  });

  test('main views render without error', async ({ page }) => {
    await waitForApp(page);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    for (const hash of ['#/', '#/code', '#/connections', '#/security', '#/settings', '#/billing', '#/usage', '#/docs', '#/theme-editor']) {
      await page.evaluate((h) => { window.location.hash = h; }, hash);
      await page.waitForTimeout(2000); // Let router + view render complete
      await expect(page.locator('#app-view')).toBeVisible();
    }

    expect(errors.length).toBe(0);
  });

  test('documentation opens a section from its link and switches sections', async ({ page }) => {
    await waitForApp(page);
    await page.evaluate(() => { window.location.hash = '#/docs?s=models'; });
    await expect(page.locator('.docs-nav-btn.active[data-section="models"]')).toBeVisible();
    await page.locator('.docs-nav-btn[data-section="keyboard"]').click();
    await page.waitForFunction(() => location.hash === '#/docs?s=keyboard');
    // One scroller per view: the docs page scrolls in .app-view-content.
    expect(await page.locator('#docs-content').evaluate(el => getComputedStyle(el).overflowY)).toBe('visible');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa'])
      .disableRules(['color-contrast'])
      .analyze();
    expect(results.violations.filter(v => v.impact === 'critical')).toHaveLength(0);
    // axe files these under best-practice, so they run by name.
    const landmarks = await new AxeBuilder({ page })
      .withRules(['landmark-no-duplicate-main', 'landmark-main-is-top-level'])
      .analyze();
    expect(landmarks.violations.map(v => v.id)).toEqual([]);
  });

  test('command palette opens and closes', async ({ page }) => {
    await waitForApp(page);
    // Open via JS API (keyboard shortcuts unreliable in headless CI)
    const opened = await page.evaluate(() => {
      if (typeof CommandPalette === 'undefined') return false;
      CommandPalette.open();
      return document.getElementById('cmd-palette')?.classList.contains('open') || false;
    });
    if (opened) {
      await expect(page.locator('#cmd-palette.open')).toBeVisible();
      await page.keyboard.press('Escape');
    }
  });

  test('a theme made from LaForge is worn, kept over a reload, and edited from its card', async ({ page }) => {
    // Under the live site's policy, which says what a picture may be opened from.
    const policy = appPolicy(await readFile(join(__dirname, '..', '_headers'), 'utf8'));
    expect(policy).toContain('img-src');
    await page.route(/\/app\/(index\.html)?(\?.*)?$/, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': policy } });
    });
    await waitForApp(page);
    await page.evaluate(() => Router.navigate('#/theme-editor'));
    await page.locator('.te-start[href$="/nice-dark"]').click();
    await page.locator('.te-name').fill('Harbor');
    await page.locator('[data-hex="bg"]').fill('#0c1a1d');
    await page.locator('[data-hex="accent"]').fill('#f2a65a');
    await expect(page.locator('.te-app')).toHaveCSS('background-color', 'rgb(12, 26, 29)');
    // The page round it looks like it too, while the theme that is on stays on until Use.
    const bg = () => page.evaluate(() => document.documentElement.style.getPropertyValue('--bg'));
    const on = () => page.evaluate(() => Theme.current());
    await expect.poll(bg).toBe('#0c1a1d');
    expect(await on()).toBe('nice-dark');
    const editor = await page.evaluate(() => location.hash);
    await page.evaluate(() => Router.navigate('#/themes'));
    await expect.poll(bg).toBe('#0a0a0a');
    await page.evaluate((hash) => Router.navigate(hash), editor);
    await expect.poll(bg).toBe('#0c1a1d');
    await page.locator('#te-use').click();
    await expect(page.locator('#te-use')).toHaveText('In use');
    expect(await on()).toMatch(/^my-/);
    expect(await bg()).toBe('#0c1a1d');
    await page.reload();
    await expect.poll(bg).toBe('#0c1a1d');
    await page.evaluate(() => Router.navigate('#/themes'));
    const card = page.locator('.theme-card.active');
    await expect(card.locator('.tcg-no')).toHaveText('Custom');
    await expect(page.locator('.themes-change')).toHaveCount(1);
    await card.locator('.themes-change').click();
    await expect(page.locator('.te-name')).toHaveValue('Harbor');
    // Its code: the same theme, a part of the app, a reactor and its words.
    await page.locator('[data-side="code"]').click();
    const src = page.locator('#te-src');
    await expect(src).toHaveValue(/--accent: #f2a65a;/);
    await src.fill((await src.inputValue()).replace('#f2a65a', '#ff7755') + '\n.theme .prompt { border: 2px dashed var(--accent); }\n');
    await expect(page.locator('.te-app-prompt')).toHaveCSS('border-top-style', 'dashed');
    await page.locator('[data-file="drawing"]').click();
    await page.locator('#te-draw').click();
    await expect(page.locator('#te-stage .tc-own')).toBeVisible();
    // Nothing drawn past its edge shows over the page.
    await expect(page.locator('#te-stage .tc-own')).toHaveCSS('overflow', 'hidden');
    await page.locator('[data-file="words"]').click();
    await src.fill('assistant: Skipper\ngreeting: Welcome aboard');
    await expect(page.locator('.te-app-hello')).toHaveText('Welcome aboard');
    await page.locator('#te-save').click();
    await page.evaluate(() => Router.navigate('#/'));
    await expect(page.locator('.nc-greeting')).toContainText('Welcome aboard');
    await expect(page.locator('#nc-input')).toHaveAttribute('placeholder', 'Ask Skipper…');
    await expect(page.locator('#nc-prompt')).toHaveCSS('border-top-color', 'rgb(255, 119, 85)');
    await expect(page.locator('#nc-prompt')).toHaveCSS('border-top-style', 'dashed');
    await page.goBack();
    await page.locator('[data-side="design"]').click();
    // Its card, with a picture of the user's own.
    await page.locator('[data-tab="card"]').click();
    await page.locator('[data-pick="pattern"][data-is="rays"]').click();
    await page.locator('#te-line').fill('Fair winds');
    await expect(page.locator('#te-stage .tcg-line')).toHaveText('Fair winds');
    const choose = async (button, file) => {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator(button).click()]);
      await chooser.setFiles(file);
    };
    await choose('[data-art="picture"]', { name: 'dot.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
    await expect(page.locator('#te-stage .tcg-pic')).toBeVisible();
    // To a file, and back from it as one more.
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#te-file').click()]);
    expect(file.suggestedFilename()).toBe('Harbor theme.json');
    const buffer = await readFile(await file.path());
    await page.locator('#te-save').click();
    await page.evaluate(() => Router.navigate('#/theme-editor'));
    await choose('#te-open', { name: 'Harbor theme.json', mimeType: 'application/json', buffer });
    await expect(page.locator('.te-name')).toHaveValue('Harbor 2');
    await expect(page.locator('#te-stage .tcg')).toHaveAttribute('data-frame', 'rays');
    await expect(page.locator('#te-stage .tcg-pic')).toBeVisible();
    // And from the editor itself.
    await choose('#te-open', { name: 'Harbor theme.json', mimeType: 'application/json', buffer });
    await expect(page.locator('.te-name')).toHaveValue('Harbor 3');
  });

  test('a theme from the library is looked at, added and put on', async ({ page }) => {
    onlyAt('desktop', 'phone');
    const theme = { name: 'Orchard', base: 'nice-dark', colors: { bg: '#10180f', accent: '#9bd36a' }, fonts: {}, css: '.theme .prompt { border: 2px dashed var(--accent); }' };
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    await page.route(/\/rest\/v1\/rpc\/library_themes_page/, (route) => route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: cors }) : route.fulfill({ headers: cors, json: [{ no: 101, made_by: 'Ada', theme }] }));
    await waitForApp(page);
    await page.evaluate(() => Router.navigate('#/themes'));
    await page.locator('[data-tab-to="library"]').click();
    await page.locator('[data-look]').click();
    const look = page.locator('.tl-look');
    await expect(look).toContainText('#101 by Ada');
    await expect(look.locator('.te-app-prompt')).toHaveCSS('border-top-style', 'dashed');
    // The window's buttons are on screen, however small it is.
    await expect(look.locator('.tl-foot [data-add]')).toBeInViewport({ ratio: 1 });
    await look.locator('.tl-foot [data-add]').click();
    // Use takes its place, and the keyboard. A second press this soon is a double.
    await expect(look.locator('.tl-foot .themes-use')).toBeFocused();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#/voice'));
    await page.evaluate(() => Router.navigate('#/'));
    await expect(page.locator('#nc-prompt')).toHaveCSS('border-top-color', 'rgb(155, 211, 106)');
  });

  test('theme switching works', async ({ page }) => {
    await waitForApp(page);
    await page.evaluate(() => { Theme.set('grid'); });
    expect(await page.getAttribute('html', 'data-theme')).toBe('grid');
    await page.evaluate(() => { Theme.set('nice'); });
    expect(await page.getAttribute('html', 'data-theme')).toBe('nice');
  });

  test('choosing Code on a phone closes the drawer and opens chat with a link to Remote', async ({ page }) => {
    onlyAt('phone');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript((platform) => {
      window.Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => platform,
        nativePromise: async () => ({}),
        Plugins: { App: { addListener() {}, getLaunchUrl: async () => null }, SystemBars: { setStyle: async () => {} } },
      };
    }, test.info().project.name === 'iphone' ? 'ios' : 'android');
    await waitForApp(page);
    await page.locator('#mobile-sidebar-toggle').click();
    await page.locator('#app-mode-code').click();
    await expect(page).toHaveURL(/#\/code$/);
    await expect(page.locator('#app-sidebar')).not.toHaveClass(/\bopen\b/);
    await expect(page.locator('.app-main')).toHaveJSProperty('inert', false);
    await expect(page.locator('#code-input')).toBeInViewport();
    await page.locator('#code-remote-link').click();
    await expect(page.locator('.remote-pair-title')).toBeInViewport();
    await page.locator('#remote-chat-link').click();
    await expect(page.locator('#code-input')).toBeInViewport();
  });

  test('responsive layout at mobile width', async ({ page }) => {
    onlyAt('phone');
    await page.setViewportSize({ width: 375, height: 812 });
    await waitForApp(page);
    await expect(page.locator('#app-view')).toBeVisible();
    await expect(page.locator('#app-mobile-bar')).toBeVisible();
    // No bottom tab bar: the top bar is just the LaForge mark, which opens
    // the sidebar drawer, where the chats and the account menu live.
    await expect(page.locator('#app-tabbar')).toHaveCount(0);
    await expect(page.locator('#app-mobile-bar').getByRole('button')).toHaveCount(1);
    await expect(page.locator('#app-mobile-bar')).toHaveText('');
    await expect(page.locator('#app-sidebar')).not.toHaveClass(/\bopen\b/);
    const mark = page.locator('#mobile-sidebar-toggle');
    await expect(mark).toHaveAttribute('aria-label', 'Open menu');
    await expect(mark).toHaveAttribute('aria-expanded', 'false');
    await mark.click();
    await expect(page.locator('#app-sidebar')).toHaveClass(/\bopen\b/);
    await expect(mark).toHaveAttribute('aria-expanded', 'true');
    // The page slides aside past the screen's edge and is cut off there:
    // the layout keeps the screen's width, and the drawer's foot, the
    // account button, stays on screen (Chrome on Android once widened the
    // layout to hold the page and pushed it below).
    // Android widened it a frame or so after the slide ended: look after that.
    await page.locator('.app-main').evaluate((m) => Promise.all(m.getAnimations().map((a) => a.finished)));
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => innerWidth)).toBe(375);
    const account = await page.locator('#side-more-btn').boundingBox();
    expect(account.y + account.height).toBeLessThanOrEqual(812);
    // On a phone the drawer is the whole screen: no strip of page beside it.
    const drawer = await page.locator('#app-sidebar').boundingBox();
    expect([drawer.x, drawer.width]).toEqual([0, 375]);
    // Connectors is in the account menu, inside the drawer.
    await page.locator('#side-more-btn').click();
    await expect(page.locator('#side-popover .side-popover-item', { hasText: 'Connectors' })).toBeVisible();
    await page.keyboard.press('Escape');
    // In the drawer, NICE goes Home and closes the drawer; the header's
    // toggle closes it too.
    await page.evaluate(() => { location.hash = '#/settings'; });
    await page.waitForFunction(() => location.hash === '#/settings');
    await page.locator('#app-sidebar .app-mode-btn[aria-label="NICE"]').click();
    await page.waitForFunction(() => location.hash === '#/');
    await expect(page.locator('#app-sidebar')).not.toHaveClass(/\bopen\b/);
    await page.locator('#mobile-sidebar-toggle').click();
    await expect(page.locator('#app-sidebar')).toHaveClass(/\bopen\b/);
    await page.locator('#app-sidebar-toggle').click();
    await expect(page.locator('#app-sidebar')).not.toHaveClass(/\bopen\b/);
    // What works the list keeps the drawer: folding a group, and naming a
    // new project or renaming it in place. A new chat opens, so it closes.
    await page.locator('#mobile-sidebar-toggle').click();
    const fold = page.locator('.side-group-toggle[data-group="chats"]');
    await fold.click();
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await fold.click();
    await expect(fold).toHaveAttribute('aria-expanded', 'true');
    await page.locator('.side-group-add[data-new="project"]').click();
    const rename = page.locator('#side-ships .side-rename');
    await expect(rename).toBeVisible();
    await expect(page.locator('#app-sidebar')).toHaveClass(/\bopen\b/);
    await rename.fill('Launch');
    await rename.press('Enter');
    await expect(page.locator('#side-ships .side-project span')).toHaveText(['Launch']);
    await page.locator('.side-project-row .side-ship-more').click();
    await page.locator('#side-ship-menu').getByRole('menuitem', { name: 'Rename' }).click();
    await expect(rename).toBeVisible();
    await expect(page.locator('#app-sidebar')).toHaveClass(/\bopen\b/);
    await rename.press('Escape');
    await page.locator('.side-group-add[data-new="chat"]').click();
    await page.waitForFunction(() => location.hash.startsWith('#/chat/'));
    await expect(page.locator('#app-sidebar')).not.toHaveClass(/\bopen\b/);
  });
});

// A touch tablet (an iPad) shows the closed sidebar's floating mark too, but
// has no hover: the header rows must still start after the mark.
test.describe('Touch tablet', () => {
  test.use({ viewport: { width: 834, height: 1194 }, hasTouch: true });
  test('the closed sidebar\'s mark covers no page title', async ({ page }) => {
    onlyAt('tablet');
    await waitForApp(page);
    expect(await page.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(false);
    await navigateTo(page, '#/settings', 'Settings');
    const toggle = page.locator('#app-sidebar-toggle');
    if ((await toggle.getAttribute('aria-expanded')) === 'true') await toggle.click();
    const float = page.locator('#app-float-toggle');
    await expect(float).toBeVisible();
    await expect(page.locator('#app-page-head-title')).toHaveText('Settings');
    // Once the sidebar has closed (its width eases out), the header row's
    // content starts after its left padding: past the mark.
    await expect.poll(() => page.locator('.app-main').evaluate((m) => Math.round(m.getBoundingClientRect().left))).toBe(0);
    const mark = await float.boundingBox();
    const start = await page.locator('.page-head').evaluate((h) => h.getBoundingClientRect().left + parseFloat(getComputedStyle(h).paddingLeft));
    expect(start).toBeGreaterThanOrEqual(mark.x + mark.width);
  });
});

// The smallest phone turned on its side, signed out so the sign-in banner
// takes its share too: about 150px are left between the bar and the box.
test.describe('Phone on its side', () => {
  test.use({ viewport: { width: 667, height: 375 }, hasTouch: true });
  test('the start page shows New project and Temporary clear of the message box', async ({ page }) => {
    onlyAt('phone');
    await waitForApp(page);
    const dock = await page.locator('.nc-dock').boundingBox();
    for (const name of ['New project', 'Temporary']) {
      const button = page.locator('.nc-hero').getByRole('button', { name });
      await expect(button).toBeVisible();
      const box = await button.boundingBox();
      expect(box.y + box.height, `${name} ends above the box`).toBeLessThanOrEqual(dock.y);
      // Nothing lies over its middle.
      const onTop = await button.evaluate((b) => {
        const r = b.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return top === b || b.contains(top);
      });
      expect(onTop, `${name} can be tapped`).toBe(true);
    }
  });

  test('a long message grows the box to a third of the screen at most', async ({ page }) => {
    onlyAt('phone');
    await waitForApp(page);
    await page.locator('#nc-input').fill('A long message.\n'.repeat(40));
    await expect.poll(() => page.locator('#nc-input').evaluate((t) => t.getBoundingClientRect().height)).toBeGreaterThan(80);
    const height = await page.locator('#nc-input').evaluate((t) => t.getBoundingClientRect().height);
    expect(height).toBeLessThanOrEqual(375 / 3 + 1);
  });
});

// ═══════════════════════════════════════════════════════════════════
// Route Tests — verify navigation between views
// ═══════════════════════════════════════════════════════════════════

test.describe('Route Tests', () => {
  test('hash navigation renders correct views', async ({ page }) => {
    await waitForApp(page);
    await navigateTo(page, '#/security', 'Security');
    await navigateTo(page, '#/settings', 'Settings');
    await navigateTo(page, '#/', 'Chat');
    await navigateTo(page, '#/connections', 'Connectors');
    await navigateTo(page, '#/models', 'Models');
    await navigateTo(page, '#/code', 'Code');
  });
});

// ═══════════════════════════════════════════════════════════════════
// Accessibility — WCAG 2.1 AA checks
// ═══════════════════════════════════════════════════════════════════

test.describe('Accessibility', () => {
  test('skip-to-content link exists', async ({ page }) => {
    await waitForApp(page);
    await expect(page.locator('.skip-to-content')).toHaveCount(1);
  });

  test('home view passes critical a11y checks', async ({ page }) => {
    await waitForApp(page);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa'])
      .disableRules(['color-contrast'])
      .analyze();
    const critical = results.violations.filter(v => v.impact === 'critical');
    expect(critical).toHaveLength(0);
  });

  test('a page is said once, by its own name, which its tab has too', async ({ page }) => {
    await waitForApp(page);
    const [one, two] = await page.evaluate(() => ['Seeds to sow', 'Plan my week'].map((name) => {
      const c = ChatStore.createChat();
      ChatStore.addMessage(c.id, { role: 'user', text: 'Hello' });
      ChatStore.renameChat(c.id, name);
      return '#/chat/' + c.id;
    }));
    const go = async (hash, title) => {
      await page.evaluate(() => {
        window.__said = [];
        window.__ears?.disconnect();
        const ears = window.__ears = new MutationObserver((all) => all.forEach(m => { const t = m.target.textContent.trim(); if (t) window.__said.push(t); }));
        document.querySelectorAll('[aria-live]:not([aria-live="off"])').forEach(n => ears.observe(n, { childList: true, characterData: true, subtree: true }));
      });
      await page.evaluate((h) => { location.hash = h; }, hash);
      await expect(page).toHaveTitle(`${title} — LaForge`);
      await page.waitForTimeout(400);
      expect(await page.evaluate(() => window.__said)).toEqual([`Navigated to ${title}`]);
    };
    await go('#/usage', 'Usage');
    await go(one, 'Seeds to sow');
    await go(two, 'Plan my week');
    await page.evaluate(() => ChatStore.renameChat(location.hash.split('/').pop(), 'Plan my month'));
    await expect(page).toHaveTitle('Plan my month — LaForge');
  });

  test('what needs attention is said, and not by a dot alone', async ({ page }) => {
    onlyAt('desktop');
    await waitForApp(page);
    const account = page.locator('#side-more-btn'), row = page.locator('#side-popover [data-view="connections"]');
    await page.evaluate(() => State.set('mcp_connections', [{ id: 'c1', catalog_id: 'notion', name: 'Notion', status: 'error' }]));
    await expect(account).toHaveAccessibleName(/, needs attention$/);
    // Open, its button leaves it to the row.
    await account.click();
    await expect(row).toHaveAccessibleName(/^Connectors ?, needs attention$/);
    await expect(account).not.toHaveAccessibleName(/needs attention/);
    await page.evaluate(() => State.set('mcp_connections', []));
    await expect(row).toHaveAccessibleName('Connectors');
  });

  test('a notice is read out in its own words, a failure at once', async ({ page }) => {
    await waitForApp(page);
    // A region is only read from if it was there before the words were.
    await expect(page.locator('#notify-container')).toHaveAttribute('aria-live', 'polite');
    await page.evaluate(() => {
      window.__said = [];
      new MutationObserver(() => window.__said.push(document.getElementById('sr-announcer').textContent)).observe(document.getElementById('sr-announcer'), { childList: true });
      Notify.send({ title: 'Theme saved', message: 'It is on this device.', type: 'success' });
      Notify.send({ title: 'Could not save', message: 'Try again.', type: 'error' });
    });
    await expect(page.getByRole('status').filter({ hasText: 'Theme saved' })).toContainText('It is on this device.');
    await expect(page.getByRole('alert')).toContainText('Could not save');
    await expect(page.getByRole('alert')).not.toContainText('Theme saved');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.__said.filter(Boolean))).toEqual([]);
  });

  // It painted white words on the light grey the light theme gives the page,
  // and white on yellow where a theme's own ink on its accent is white.
  test('high contrast can be read on a light theme', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await waitForApp(page);
    await page.evaluate(() => document.documentElement.setAttribute('data-contrast', 'high'));
    for (const [theme, hash, title] of [['nice', '#/', 'Chat'], ['nice', '#/docs', 'Documentation'], ['office', '#/models', 'Models']]) {
      await setTheme(page, theme);
      await navigateTo(page, hash, title);
      await page.waitForFunction(() => !!Router.drawn());
      const { violations } = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
      expect(violations.flatMap(v => v.nodes.map(n => `${title}: ${n.target} ${n.any[0]?.message || ''}`))).toEqual([]);
    }
  });

  // Such a theme puts a color of its own in place of every fill.
  test('what is on looks on in a Windows contrast theme', async ({ page }) => {
    chromiumOnly('only Windows has contrast themes');
    await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
    await page.route(/supabase\.co\//, route => route.abort());
    await waitForApp(page);
    await page.evaluate(() => { State.set('user', { id: 'contrast-e2e', email: 'contrast@e2e.test' }); State.set('guestMode', false); });
    await navigateTo(page, '#/settings', 'Settings');
    const sw = page.locator('.settings-switch:has(#set-high-contrast)');
    const off = await sw.screenshot();
    await sw.click();
    const on = await sw.screenshot();
    await sw.evaluate(e => { e.style.opacity = 0; });
    const none = await sw.screenshot();
    expect([on.equals(off), on.equals(none), off.equals(none)]).toEqual([false, false, false]);

    const fill = (sel) => page.locator(sel).filter({ visible: true }).first().evaluate(e => getComputedStyle(e).backgroundColor);
    for (const [hash, title, chosen, other] of [
      ['#/models', 'Models', '.vault-kind [aria-pressed="true"]', '.vault-kind [aria-pressed="false"]'],
      ['#/connections', 'Connectors', '#mcp-view-grid', '#mcp-view-list'],
      ['#/docs', 'Documentation', '.docs-nav-btn.active', '.docs-nav-btn:not(.active)'],
    ]) {
      await navigateTo(page, hash, title);
      expect(await fill(chosen), title).not.toBe(await fill(other));
    }
    // A dot has nothing but its color to say what it says.
    await navigateTo(page, '#/settings', 'Settings');
    const dot = await page.evaluate(() => {
      const d = document.querySelector('.app-sidebar .nav-alert-dot');
      const c = getComputedStyle(Object.assign(d, { hidden: false }));
      return { dot: c.backgroundColor, page: getComputedStyle(document.body).backgroundColor };
    });
    expect(dot.dot).not.toBe(dot.page);
    await page.keyboard.press('ControlOrMeta+k');
    expect(await fill('.cmd-result.selected')).not.toBe(await fill('.cmd-result:not(.selected)'));
  });

  test('ARIA landmarks exist', async ({ page }) => {
    await waitForApp(page);
    expect(await page.locator('[role="navigation"], nav').count()).toBeGreaterThan(0);
  });

  test('sidebar links are keyboard navigable', async ({ page }) => {
    await waitForApp(page);
    // The sidebar header's toggle is the first control; Tab moves on.
    const toggle = page.locator('#app-sidebar-toggle');
    await toggle.focus();
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => document.activeElement?.tagName);
    expect(focused).toBeTruthy();
  });
});

// ═══════════════════════════════════════════════════════════════════
// Connectors and Models — pages of their own, as are Security and Wallet
// ═══════════════════════════════════════════════════════════════════

test.describe('Connectors and Models', () => {
  test('each has its own page, and old links land on the right one', async ({ page }) => {
    await waitForApp(page);
    await navigateTo(page, '#/connections', 'Connectors');
    await expect(page.locator('#intg-mcp-search')).toBeVisible();
    await navigateTo(page, '#/models', 'Models');
    await expect(page.locator('.vault-wrap')).toBeVisible();

    await navigateTo(page, '#/security', 'Security');
    await expect(page.locator('#sec-signin')).toBeVisible();
    await expect(page.locator('#sec-data')).toBeVisible();

    for (const [from, to] of [
      ['#/security?tab=models', /#\/models$/],
      ['#/security?tab=integrations', /#\/connections$/],
      ['#/security?tab=wallet', /#\/billing$/],
      ['#/wallet', /#\/billing$/],
      ['#/integrations', /#\/connections$/],
      ['#/vault', /#\/models$/],
      ['#/connections?tab=models', /#\/models$/],
    ]) {
      await page.evaluate((h) => { window.location.hash = h; }, from);
      await expect(page).toHaveURL(to);
    }
  });

  test('a sign-in that returns to the old Security address reaches Connectors with its query', async ({ page }) => {
    await waitForApp(page);
    await page.evaluate(() => { window.location.hash = '#/security?google_connected=true'; });
    await expect(page.locator('#intg-mcp-search')).toBeVisible();
    // Connectors reads the flag, then drops it from the address.
    await expect(page).toHaveURL(/#\/connections$/);
  });
});

// ═══════════════════════════════════════════════════════════════════
// Auth Flow — verify unauthenticated behavior
// ═══════════════════════════════════════════════════════════════════

test.describe('Auth Flow', () => {
  test('unauthenticated users can navigate without errors', async ({ page }) => {
    await waitForApp(page);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await navigateTo(page, '#/connections', 'Connectors');
    await navigateTo(page, '#/models', 'Models');
    await navigateTo(page, '#/security', 'Security');
    await navigateTo(page, '#/settings', 'Settings');

    expect(errors.length).toBe(0);
  });
});

// ═══════════════════════════════════════════════════════════════════
// Dashboard & Agentic Features
// ═══════════════════════════════════════════════════════════════════

async function expectSignInBrand(page) {
  const brand = page.locator('.auth-card .auth-brand');
  const logo = brand.getByRole('img', { name: 'LaForge' });
  await expect(logo).toBeVisible();
  await expect(brand).toHaveText('The open-source AI workspace');
  await expect(logo).toHaveCSS('mask-image', /laforge-lockup-light\.png/);
  const [box, tabs] = await Promise.all([brand.boundingBox(), page.locator('.auth-tabs').boundingBox()]);
  expect(box.y + box.height).toBeLessThan(tabs.y);
  expect(Math.abs(box.x + box.width / 2 - tabs.x - tabs.width / 2)).toBeLessThan(1);
  const wrap = await page.locator('.auth-wrap').boundingBox();
  const middle = wrap.x + wrap.width / 2;
  if (wrap.width >= 800 && page.viewportSize().width > page.viewportSize().height) {
    const art = await page.locator('.auth-core').boundingBox();
    expect(tabs.x).toBeGreaterThan(middle);
    expect(art.x + art.width / 2).toBeLessThan(middle);
  } else if (wrap.width < 650) {
    expect(Math.abs(tabs.x + tabs.width / 2 - middle)).toBeLessThan(1);
  }
}

test.describe('Sign-in window', () => {
  test.use({ signInWindow: true });
  test('uses the same current wordmark online and offline', async ({ request }) => {
    const logo = '/assets/laforge/laforge-lockup-light.png';
    const image = await request.get(logo);
    expect(image.ok()).toBe(true);
    const tag = createHash('sha256').update(await image.body()).digest('hex').slice(0, 12);
    // The website stamps picture URLs. An unpackaged checkout uses local paths.
    const built = (await (await request.get('./')).text()).includes('nice.bundle.min.js');
    const address = built ? logo + '?v=' + tag : logo;
    const css = await (await request.get('./css/app.css')).text();
    const worker = await (await request.get('./sw.js')).text();
    const references = css.match(/\/assets\/laforge\/laforge-lockup-light\.png[^"')\s]*/g);
    expect(new Set(references)).toEqual(new Set([address]));
    expect(worker).toContain("'" + address + "'");
  });

  test('comes up once as the app opens signed out, and closing it leaves the app', async ({ page }) => {
    await waitForApp(page);
    const box = page.locator('.auth-modal');
    await expect(box).toBeVisible();
    await expect(box).toHaveAccessibleName('Sign in to LaForge');
    await expect(box).toHaveAccessibleDescription('Sign in to chat and connect your apps, or close this to look around.');
    // The sign-in page's own form and picture, under the header: no title,
    // no card, nothing of the page beneath showing through.
    await expect(box.locator('.auth-card .auth-core .core-reactor')).toBeVisible();
    await expectSignInBrand(page);
    const at = await box.evaluate((b) => {
      const r = b.getBoundingClientRect(), x = b.querySelector('.auth-modal-close').getBoundingClientRect(), s = getComputedStyle(b.querySelector('.auth-card'));
      return { top: r.top, rest: innerHeight - r.bottom, solid: !/^rgba\(.*, 0?\.?\d*\)$|transparent/.test(getComputedStyle(b).backgroundColor), card: s.borderTopWidth + s.boxShadow + s.backgroundColor, close: x.top >= r.top, behind: document.elementFromPoint(r.left + 8, r.bottom - 8)?.closest('.auth-modal') === b };
    });
    // On a phone the header keeps 8px of air over the logo.
    expect(at).toEqual({ top: page.viewportSize().width <= 768 ? 60 : 52, rest: 0, solid: true, card: '0pxnonergba(0, 0, 0, 0)', close: true, behind: true });
    // The bar it replaced is gone, and the page starts at the top.
    await expect(page.locator('.app-banner')).toHaveCount(0);
    await expect(box.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
    await expect(box.locator('.auth-providers:visible button')).toHaveCount(1);
    await expect(box.getByRole('link', { name: 'Privacy', exact: true })).toBeVisible();
    // It has the keyboard, whatever the page under it does.
    await page.waitForTimeout(600);
    expect(await box.evaluate(b => b.contains(document.activeElement))).toBe(true);
    await box.getByRole('button', { name: 'Close' }).click();
    await expect(box).toHaveCount(0);
    // Not again this visit, on another page or after a reload.
    await page.evaluate(() => { location.hash = '#/models'; });
    await page.reload();
    await page.waitForFunction(() => typeof State !== 'undefined' && State.get('guestMode') === true);
    await page.waitForTimeout(900);
    await expect(box).toHaveCount(0);
  });

  test('fits a phone with its keyboard up: the form scrolls to its end', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await waitForApp(page);
    const box = page.locator('.auth-modal');
    await expect(box).toBeVisible();
    for (const tab of ['signup', 'signin']) {
      await box.locator(`.auth-tab[data-tab="${tab}"]`).click();
      // Whole at this size, the picture giving before the form does.
      expect(await box.evaluate(b => b.scrollHeight - b.clientHeight)).toBeLessThanOrEqual(0);
    }
    // A phone's keyboard shrinks what is seen of the page, not the page.
    const end = await box.evaluate((b) => {
      Object.defineProperty(window.visualViewport, 'height', { configurable: true, get: () => 367 });
      window.visualViewport.dispatchEvent(new Event('resize'));
      b.scrollTop = 9999;
      return b.querySelector('.auth-foot').getBoundingClientRect().bottom;
    });
    expect(end).toBeLessThanOrEqual(367);
  });

  test('opened from the voice screen, gives its reactor back as it was', async ({ page }) => {
    // WebKit on Linux has no speech recognition, and so no Start here.
    await page.addInitScript(() => { window.SpeechRecognition = window.webkitSpeechRecognition = class { start() {} stop() {} abort() {} }; });
    await waitForApp(page);
    await page.locator('.auth-modal-close').click();
    await page.evaluate(() => { location.hash = '#/voice'; });
    await expect(page.locator('#voice-start')).toBeVisible();
    const reactor = page.locator('.core-reactor');
    const is = () => reactor.evaluate(n => { const r = n.getBoundingClientRect(); return [n.parentElement.className, n.getAttribute('style') || '', ...[r.x, r.y, r.width, r.height].map(Math.round)].join(); });
    // The screen's entrance moves it: wait until it holds still.
    let was = '';
    await expect.poll(async () => { const now = await is(), still = now === was; was = now; return still; }, { intervals: [300] }).toBe(true);
    await page.locator('#voice-start').click();
    await expect(page.locator('.auth-modal .auth-core .core-reactor')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.auth-modal')).toHaveCount(0);
    await expect(reactor).toHaveCount(1);
    expect(await is()).toBe(was);
    // And it still moves with the voice.
    const frame = () => reactor.locator('canvas').evaluate(c => c.toDataURL());
    const one = await frame();
    await expect.poll(async () => await frame() !== one).toBe(true);
    await page.evaluate(() => CoreReactor.setState('speaking'));
    await expect(reactor).toHaveAttribute('data-state', 'speaking');
  });

  test('stays away from the sign-in page and a chat shared by link', async ({ page }) => {
    for (const at of ['profile', 'shared/x']) {
      await page.goto('./#/' + at);
      await page.reload();
      await page.waitForFunction(() => typeof State !== 'undefined' && State.get('guestMode') === true);
      await page.waitForTimeout(900);
      await expect(page.locator('.auth-modal')).toHaveCount(0);
    }
  });
});

test.describe('Sign-in page', () => {
  test('is its form alone: one heading, and the logo that opens the menu', async ({ page }) => {
    await waitForApp(page);
    await page.evaluate(() => { location.hash = '#/profile'; });
    await expect(page.locator('.auth-card')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in to LaForge' })).toBeVisible();
    await expectSignInBrand(page);
    // Its own heading does: no "Profile" row.
    await expect(page.locator('#app-page-head')).toBeHidden();
    // Over the form, NICE's core from the voice screen, moving.
    const core = page.locator('.auth-card canvas.tc-nice');
    await expect(core).toBeVisible();
    const frame = () => core.evaluate(c => c.toDataURL());
    await expect.poll(() => core.evaluate(c => c.width === Math.round(c.clientWidth * Math.min(devicePixelRatio || 1, 2)))).toBe(true);
    const was = await frame();
    await expect.poll(async () => (await frame()) !== was).toBe(true);
    // It is the voice screen's own, so another theme's voice reactor shows here too.
    await page.evaluate(() => Theme.set('hal-9000'));
    await expect(page.locator('.auth-card .jv-pp-reactor .hal-core')).toBeVisible();
    await page.evaluate(() => Theme.set('nice'));
    await expect(core).toBeVisible();
    // The form starts clear of the corner's logo, which opens the menu here as on every page.
    const phone = page.viewportSize().width <= 768;
    if (!phone && await page.locator('#app-sidebar.open').count()) await page.locator('#app-sidebar-toggle').click();
    const button = page.locator(phone ? '#mobile-sidebar-toggle' : '#app-float-toggle');
    await page.mouse.move(700, 500);
    await expect(button.locator('svg:visible')).toHaveCount(1);
    await expect(button.locator('svg:visible use')).toHaveAttribute('href', '#icon-laforge');
    const [b, c] = [await button.boundingBox(), await page.locator('.auth-tabs').boundingBox()];
    expect(c.y).toBeGreaterThanOrEqual(b.y + b.height);
    // On a computer the form keeps to the right and the core fills the page behind it.
    if (!phone && page.viewportSize().width > page.viewportSize().height) {
      const [wide, k] = [await page.locator('.auth-wrap').boundingBox(), await core.boundingBox()];
      expect(c.x).toBeGreaterThan(wide.x + wide.width / 2);
      expect(k.x + k.width / 2).toBeLessThan(wide.x + wide.width / 2);
      expect(k.width).toBeGreaterThan(wide.width * 0.8);
      expect(k.x + k.width).toBeGreaterThan(c.x);
      // Privacy and Terms go with the form, a little under its last buttons.
      // Read at one instant, as the closing menu may still be moving the page.
      const under = await page.evaluate(() => {
        const [tabs, last, foot] = ['.auth-tabs', '#form-signin .auth-providers', '.auth-foot p'].map(q => document.querySelector(q).getBoundingClientRect());
        return { gap: foot.top - last.bottom, off: Math.abs(foot.left + foot.width / 2 - tabs.left - tabs.width / 2) };
      });
      expect(under.gap).toBeGreaterThanOrEqual(24);
      expect(under.gap).toBeLessThanOrEqual(48);
      expect(under.off).toBeLessThanOrEqual(1);
    }
    await button.click();
    await expect(page.locator('#app-sidebar')).toHaveClass(/open/);
    // Its fields and buttons are pills of one height, signing in or up.
    const pills = () => page.locator('.auth-card').evaluate(card => [...card.querySelectorAll('input:not([type="checkbox"]), .auth-submit, [data-oauth]')]
      .filter(n => n.getClientRects().length)
      .map(n => ({ h: n.offsetHeight, round: parseFloat(getComputedStyle(n).borderTopLeftRadius) >= n.offsetHeight / 2 - 1 })));
    const signIn = await pills();
    expect(signIn).toHaveLength(4);
    const tall = await page.evaluate(() => matchMedia('(pointer: coarse)').matches) ? 44 : 40;
    expect(signIn.every(x => x.h === tall && x.round)).toBe(true);
    // When the provider check is offline, only Google is offered.
    await expect(page.locator('#form-signin .auth-providers button')).toHaveAccessibleName('Continue with Google');
    if (phone) await page.keyboard.press('Escape');
    // A forgotten password starts from the email typed here.
    await page.locator('#si-forgot-btn').dispatchEvent('click');
    await expect(page.locator('#si-error')).toHaveText('Enter your email above first.');
    await page.locator('.auth-tab[data-tab="signup"]').dispatchEvent('click');
    await expect(page.getByRole('heading', { level: 1, name: 'Create your LaForge account' })).toBeAttached();
    expect((await pills()).every(x => x.h === tall && x.round)).toBe(true);
    // Every other page has its row back.
    await page.evaluate(() => { location.hash = '#/settings'; });
    await expect(page.locator('#app-page-head')).toBeVisible();
  });
});

test.describe('Dashboard', () => {
  test('the account button opens the account menu', async ({ page }) => {
    notOnPhone();
    await waitForApp(page);
    await setTheme(page, 'nice');
    const button = page.locator('#side-more-btn');
    const menu = page.locator('#side-popover');
    await expect(button).toContainText('Profile');
    await expect(menu).toBeHidden();
    await button.click();
    await expect(menu).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    // Signed out: the identity line offers sign-in, and there is nothing to log out of.
    await expect(menu.locator('#side-menu-id')).toHaveText('Sign in');
    await expect(menu.locator('#btn-logout')).toBeHidden();
    for (const label of ['Settings', 'Credit', 'Usage', 'Documentation', 'Connectors', 'Models', 'Security']) {
      await expect(menu.locator('.side-popover-item', { hasText: label }).first()).toBeVisible();
    }
    await expect(menu.locator('.side-popover-item', { hasText: 'Get apps and extensions' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(button).toBeFocused();
    // Rows NICE does not have are gone; Language lives in Settings.
    await button.click();
    for (const gone of ['Keyboard shortcuts', 'Send feedback', 'Learn more', 'View all plans', 'Share guest passes', 'View changelog', 'Get API keys', 'Language']) {
      await expect(menu.locator('.side-popover-item', { hasText: gone })).toHaveCount(0);
    }
    // Beside Themes, match system, light and dark: one is on, and the menu
    // stays open to show the change.
    const modes = menu.getByRole('group', { name: 'Light or dark' });
    const mode = (name) => modes.getByRole('menuitemradio', { name });
    const theme = () => page.getAttribute('html', 'data-theme');
    await expect(mode('Light')).toHaveAttribute('aria-checked', 'true');
    await mode('Dark').click();
    expect(await theme()).toBe('nice-dark');
    await expect(mode('Dark')).toHaveAttribute('aria-checked', 'true');
    await expect(modes.locator('[aria-checked="true"]')).toHaveCount(1);
    await page.emulateMedia({ colorScheme: 'light' });
    await mode('Match system').click();
    expect(await theme()).toBe('nice');
    await expect(mode('Match system')).toHaveAttribute('aria-checked', 'true');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'nice-dark');
    await mode('Light').click();
    expect(await theme()).toBe('nice');
    await expect(menu).toBeVisible();
    // A row navigates and closes the menu.
    await menu.locator('.side-popover-item', { hasText: 'Settings' }).click();
    await expect(page).toHaveTitle(/Settings/);
    await expect(menu).toBeHidden();
  });

  test('the account menu names no plan (tokens replaced plans)', async ({ page }) => {
    await waitForApp(page);
    await page.evaluate(() => { State.set('user', { id: 'acct-a', email: 'a@example.com' }); });
    await expect(page.locator('#hdr-username')).toHaveText('a');
    await expect(page.locator('.side-account-text')).toHaveText('a');
  });

  test('the shortcuts the account menu advertises work', async ({ page }) => {
    await waitForApp(page);
    await navigateTo(page, '#/', 'Chat');
    await page.keyboard.press('Control+,');
    await expect(page).toHaveTitle(/Settings/);
    // On layouts where that physical key types "-", Ctrl+minus stays the browser's zoom-out.
    const taken = await page.evaluate(() => {
      const e = new KeyboardEvent('keydown', { key: '-', code: 'Slash', ctrlKey: true, bubbles: true, cancelable: true });
      document.dispatchEvent(e);
      return e.defaultPrevented;
    });
    expect(taken).toBe(false);
    await expect(page.locator('#shortcut-help')).toBeHidden();
    await page.keyboard.press('Control+/');
    await expect(page.locator('#shortcut-help')).toBeVisible();
  });

  test('Code lists its recent folders in the sidebar instead of projects', async ({ page }) => {
    notOnPhone('the desktop folder picker uses the docked sidebar');
    await waitForApp(page);
    await page.evaluate(() => {
      Theme.set('nice');
      let folders = [
        { id: 'f1', root: '/Users/me/site', name: 'site', current: true },
        { id: 'f2', root: '/Users/me/api', name: 'api', current: false },
        { id: 'f3', root: '/Users/me/x" onmouseover="window.__pwned=1', name: 'x" onmouseover="window.__pwned=1 <b>', current: false },
      ];
      window.__calls = [];
      window.NiceDesktop = { code: {
        workspace: async () => folders.find(f => f.current),
        onRunData: () => () => {},
        list: async path => ({ path, entries: [], truncated: false }),
        recent: async () => folders,
        openRecent: async (id) => {
          window.__calls.push(['open', id]);
          for (const f of folders) f.current = f.id === id;
          return folders.find(f => f.current);
        },
        forgetRecent: async (id) => { window.__calls.push(['forget', id]); folders = folders.filter(f => f.id !== id); return true; },
        revealRecent: async (id) => { window.__calls.push(['reveal', id]); return true; },
      } };
    });
    await navigateTo(page, '#/code', 'Code');
    const rows = page.locator('#side-ships .side-folder');
    const names = page.locator('#side-ships .side-folder span');
    await expect(names).toHaveText(['site', 'api', 'x" onmouseover="window.__pwned=1 <b>']);
    // A quote in a folder's name or path stays inside its attribute.
    expect(await page.evaluate(() => document.querySelectorAll('#side-ships [onmouseover], #side-ships b b').length)).toBe(0);
    expect(await page.locator('#side-ships .side-folder[data-folder="f3"]').getAttribute('title')).toBe('/Users/me/x" onmouseover="window.__pwned=1');
    await expect(page.locator('#side-ships .side-ship')).toHaveCount(0);
    await expect(rows.first()).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#side-ships .side-folder-open')).toHaveText('Open folder');
    await expect(page.locator('#code-input')).toBeVisible();
    await rows.nth(1).click();
    await expect.poll(() => page.evaluate(() => window.__calls)).toEqual([['open', 'f2']]);
    await expect(rows.nth(1)).toHaveAttribute('aria-current', 'page');
    await expect(page).toHaveURL(/#\/code$/);
    // A folder can be picked and managed without reopening the sidebar.
    await expect(page.locator('#app-sidebar')).toHaveClass(/\bopen\b/);
    const row = page.locator('#side-ships .side-ship-row', { hasText: 'api' });
    await row.hover();
    await row.locator('.side-ship-more').click();
    const menu = page.locator('#side-ship-menu');
    await expect(menu.getByRole('menuitem')).toHaveText([/^Show in (Finder|folder)$/, 'Remove from list']);
    await menu.getByRole('menuitem', { name: /^Show in/ }).click();
    await expect.poll(() => page.evaluate(() => window.__calls.at(-1))).toEqual(['reveal', 'f2']);
    await row.hover();
    await row.locator('.side-ship-more').click();
    await menu.getByRole('menuitem', { name: 'Remove from list' }).click();
    await expect(names).toHaveText(['site', 'x" onmouseover="window.__pwned=1 <b>']);
    // The keyboard is on the folder that took its place.
    await expect(page.locator('#side-ships .side-ship-more[data-folder="f3"]')).toBeFocused();
    expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
    await navigateTo(page, '#/', 'Chat');
    await expect(page.locator('#side-ships .side-group-hdr h2')).toHaveText(['Projects', 'Chats', 'Control']);
    await expect(page.locator('#side-ships .side-folder')).toHaveCount(0);
    await page.evaluate(() => { delete window.NiceDesktop; });
  });

  test('NICE opens on a chat, with its projects and chats in the sidebar', async ({ page }) => {
    notOnPhone();
    await waitForApp(page);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.evaluate(() => { Theme.set('nice-dark'); });
    await navigateTo(page, '#/', 'Chat');
    await expect(page.locator('.nc-greeting')).toHaveText(/^Good (morning|afternoon|evening)/);
    await expect(page.locator('#nc-input')).toHaveAttribute('placeholder', 'Ask NICE…');
    await expect(page.locator('#nice-ai')).toBeHidden();
    // The switch: NICE on, and the sidebar lists Projects, Chats and Control.
    await expect(page.locator('.app-mode-btn[data-mode="nice"]')).toHaveClass(/\bis-on\b/);
    await expect(page.locator('#side-ships .side-group-hdr h2')).toHaveText(['Projects', 'Chats', 'Control']);
    await expect(page.locator('#side-ships .side-empty')).toHaveText(['No projects yet', 'No chats yet']);
    // A new project opens its page with its name ready to type in place.
    await page.locator('#side-ships .side-group-add[data-new="project"]').click();
    const rename = page.locator('#side-ships .side-rename');
    // The project page draws after the router's swap; the box keeps focus through it.
    await expect(page.locator('.nc.nc-project')).toBeVisible();
    await page.waitForTimeout(300);
    await expect(rename).toBeFocused();
    await rename.fill('Launch "Q1" <b>');
    await page.keyboard.press('Enter');
    await expect(page.locator('#side-ships .side-project span')).toHaveText(['Launch "Q1" <b>']);
    await expect(page.locator('.nc-greeting')).toHaveText('Launch "Q1" <b>');
    await expect(page.locator('#nc-input')).toHaveAttribute('placeholder', 'Start a chat in this project…');
    // A signed-out send asks for a sign-in and keeps the text.
    await page.locator('#nc-input').fill('Plan the launch');
    await page.keyboard.press('Enter');
    await expect(page.locator('.auth-modal')).toHaveAccessibleDescription('Sign in to chat with Gemini 3.5 Flash-Lite');
    await page.locator('.auth-modal-overlay.open .auth-modal-close').click();
    await expect(page.locator('#nc-input')).toHaveValue('Plan the launch');
    // A chat in the project shows under it, and opens with its messages.
    const chatId = await page.evaluate(() => {
      const p = ChatStore.projects()[0];
      const c = ChatStore.createChat({ projectId: p.id });
      ChatStore.addMessage(c.id, { role: 'user', text: 'Hello <i>there</i>' });
      ChatStore.addMessage(c.id, { role: 'assistant', text: 'Hi **back**', model: 'gemini-2-5-flash' });
      return c.id;
    });
    const chatRow = page.locator('#side-ships .side-chat-row.is-nested .side-chat');
    await expect(chatRow).toHaveText('Hello <i>there</i>');
    await chatRow.click();
    await page.waitForFunction((id) => location.hash === '#/chat/' + id, chatId);
    await expect(chatRow).toHaveAttribute('aria-current', 'page');
    // A chat selection leaves the sidebar open, including after a reload.
    await expect(page.locator('#app-sidebar')).toHaveClass(/\bopen\b/);
    await page.reload();
    await expect(page.locator('#app-sidebar')).toHaveClass(/\bopen\b/);
    await expect(page.locator('.nc-bubble')).toHaveText('Hello <i>there</i>');
    await expect(page.locator('.nc-msg-assistant .nc-who')).toHaveText('Gemini 3.5 Flash-Lite');
    await expect(page.locator('.nc-msg-assistant strong')).toHaveText('back');
    // Archive puts it under Archived and leaves for NICE; Unarchive brings it back.
    const row = page.locator('#side-ships .side-chat-row').first();
    await row.hover();
    await row.locator('.side-ship-more').click();
    await expect(page.locator('#side-ship-menu').getByRole('menuitem')).toHaveText(['Rename', 'Archive', 'Delete']);
    await page.locator('#side-ship-menu').getByRole('menuitem', { name: 'Archive' }).click();
    await page.waitForFunction(() => location.hash === '#/');
    await page.locator('.side-group-toggle[data-group="archived"]').click();
    expect(await page.locator('#side-ships .side-group-toggle').evaluateAll(rows => rows.map(b => b.dataset.group)))
      .toEqual(['projects', 'chats', 'control', 'archived']);
    const archivedRow = page.locator('#side-group-archived-list .side-chat-row');
    await expect(archivedRow).toHaveCount(1);
    await archivedRow.hover();
    await archivedRow.locator('.side-ship-more').click();
    await expect(page.locator('#side-ship-menu').getByRole('menuitem')).toHaveText(['Unarchive', 'Delete']);
    await page.locator('#side-ship-menu').getByRole('menuitem', { name: 'Unarchive' }).click();
    await expect(page.locator('.side-archived')).toHaveCount(0);
    // Delete asks in the app's own box (window.confirm can answer no unseen), then deletes.
    const back = page.locator('#side-ships .side-chat-row').first();
    await back.hover();
    await back.locator('.side-ship-more').click();
    await page.locator('#side-ship-menu').getByRole('menuitem', { name: 'Delete' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText("can't be undone");
    await dialog.getByRole('button', { name: 'Delete' }).click();
    await expect(page.locator('#side-ships .side-chat')).toHaveCount(0);
    // The switch holds NICE and Code only.
    await expect(page.locator('.app-mode .app-mode-btn')).toHaveCount(2);
    await expect(page.locator('.app-mode .app-mode-btn').nth(0)).toHaveAttribute('aria-label', 'NICE');
    await expect(page.locator('.app-mode .app-mode-btn').nth(1)).toHaveAttribute('aria-label', 'Code');
    // Settings keeps the mode it was opened from.
    await navigateTo(page, '#/settings', 'Settings');
    await expect(page.locator('.app-mode-btn[data-mode="nice"]')).toHaveClass(/\bis-on\b/);
    await expect(page.locator('#side-ships .side-group-hdr h2')).toHaveText(['Projects', 'Chats', 'Control']);
    await page.evaluate(() => { Theme.set('nice'); });
    expect(errors).toEqual([]);
  });

  test('NICE chat passes critical a11y checks', async ({ page }) => {
    await waitForApp(page);
    await navigateTo(page, '#/', 'Chat');
    await expect(page.locator('#nc-input')).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa'])
      .disableRules(['color-contrast'])
      .analyze();
    expect(results.violations.filter(v => v.impact === 'critical')).toHaveLength(0);
  });

  test('home view has no JS errors', async ({ page }) => {
    const errors = [];
    // Playwright blocks service workers (playwright.config.js) with a script
    // it runs in every frame; in the sandboxed preview frame (no
    // allow-same-origin) that script's own serviceWorker read throws. It is
    // the harness's error, not the app's.
    page.on('pageerror', (e) => { if (!/serviceWorker.*sandboxed/.test(e.message)) errors.push(e.message); });
    await waitForApp(page);
    await page.waitForTimeout(2000);
    expect(errors.length).toBe(0);
  });
});

test.describe('Agentic Features', () => {
  test('AgentExecutor.converse is available', async ({ page }) => {
    await waitForApp(page);
    const hasConverse = await page.evaluate(() => typeof AgentExecutor?.converse === 'function');
    expect(hasConverse).toBe(true);
  });

  test('ToolRegistry.deregister is available', async ({ page }) => {
    await waitForApp(page);
    const hasDeregister = await page.evaluate(() => typeof ToolRegistry?.deregister === 'function');
    expect(hasDeregister).toBe(true);
  });

});

// ═══════════════════════════════════════════════════════════════════
// Performance — load time and navigation speed
// ═══════════════════════════════════════════════════════════════════

test.describe('Performance', () => {
  test('app loads within 5 seconds', async ({ page }) => {
    const start = Date.now();
    await waitForApp(page);
    expect(Date.now() - start).toBeLessThan(5000);
  });

  test('no JS errors during rapid navigation', async ({ page }) => {
    await waitForApp(page);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    for (const hash of ['#/connections', '#/code', '#/security', '#/billing', '#/usage', '#/settings', '#/docs', '#/theme-editor', '#/']) {
      await page.evaluate((h) => { window.location.hash = h; }, hash);
      await page.waitForTimeout(500);
    }

    expect(errors.length).toBe(0);
  });
});
