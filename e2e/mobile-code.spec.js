import { test, expect } from './test.js';

// Exercise the bundled mobile views with an in-memory model and paired host.
// No external service, user account or desktop command is involved.
test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page, context, baseURL }) => {
  const origin = new URL(baseURL).origin;
  expect(new URL(origin).hostname).toMatch(/^(localhost|127\.0\.0\.1|\[::1\])$/);
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await context.routeWebSocket('**/*', socket => socket.close());
  await page.addInitScript(platform => {
    window.Capacitor = {
      isNativePlatform: () => true, getPlatform: () => platform, nativePromise: async () => ({}),
      Plugins: { App: { addListener() {}, getLaunchUrl: async () => null }, SystemBars: { setStyle: async () => {} } },
    };
  }, ['iphone', 'ipad', 'webkit'].includes(test.info().project.name) ? 'ios' : 'android');
  await page.goto('./#/code');
  await page.waitForFunction(() => State.get('guestMode') === true);
  await expect(page.locator('#code-input')).toBeEditable();
});

const signIn = page => page.evaluate(() => {
  const user = { id: '00000000-0000-4000-8000-000000000001', email: 'mobile@example.test' };
  State.set('user', user);
  window.calls = [];
  SB.functions.invoke = async (name, { body } = {}) => {
    if (name !== 'nice-ai') return { error: { message: 'Offline' } };
    window.calls.push(body.tools || []);
    return { data: {
      model: body.model, stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 10 },
      content: [{ type: 'text', text: 'An empty array has length zero.' }],
    }, error: null };
  };
});

test('mobile Code answers standalone and keeps the local conversation separate from Remote', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const box = page.locator('#code-input');
  await expect(box).toBeInViewport();
  await expect(page.locator('.remote-console, #code-open-folder, #code-tab-tests')).toHaveCount(0);
  await page.locator('[data-code-starter]').first().click();
  const draft = await box.inputValue();
  expect(draft.trim()).toBeTruthy();
  await page.locator('#code-send').click();
  await expect(page.locator('.auth-modal')).toHaveAccessibleDescription(/Sign in to chat with Code/i);
  await page.locator('.auth-modal-close').click();
  await expect(box).toHaveValue(draft);
  await signIn(page);
  await box.fill('Explain [].length');
  await page.locator('#code-send').click();
  await expect(page.locator('#code-thread')).toContainText('length zero');
  expect(await page.evaluate(() => window.calls)).toEqual([[]]);
  await box.fill('Follow up');
  await page.locator('#code-remote-link').click();
  await expect(page.locator('.remote-pair-title')).toBeVisible();
  await expect(page.locator('#remote-tools-toggle')).toHaveCount(0);
  await page.locator('#mobile-sidebar-toggle').click();
  await expect(page.locator('.side-code-remote')).toHaveAttribute('aria-current', 'page');
  const chat = page.locator('.side-code-chat:not([data-code-chat=""])').first();
  await expect(chat).not.toHaveAttribute('aria-current', 'page');
  await chat.click();
  await expect(page.locator('#app-sidebar')).not.toHaveClass(/\bopen\b/);
  await expect(box).toHaveValue('Follow up');
  await expect(page.locator('#code-thread')).toContainText('length zero');
});

test('shared project results fit a phone drawer and expanded tablet panel without running commands', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.evaluate(() => {
    window.sent = [];
    Remote.pairs = () => [{ id: 'qa', role: 'host', name: 'My computer', user: State.get('user').id }];
    Remote.connect = async (host, receive, status) => {
      window.sendSnap = project => receive({ t: 'snap', s: { folder: 'cart', thread: [], project } });
      window.linkState = status;
      setTimeout(() => status('up'), 50);
      return { close() {}, send: async m => {
        window.sent.push(m.t);
        if (m.t === 'hello') window.sendSnap();
        return true;
      } };
    };
  });
  await page.locator('#code-remote-link').click();
  const tools = page.locator('#remote-tools'), results = page.locator('#remote-results');
  const toggle = page.locator('#remote-tools-toggle');
  const remote = page.locator('#remote-input');
  await expect(remote).toBeEditable();
  await remote.fill('Unsent question');
  await toggle.click();
  await expect(tools).toHaveAttribute('data-layout', 'drawer');
  await expect(results).toContainText('Update LaForge');
  await page.evaluate(() => window.sendSnap({ shared: false }));
  await expect(results).toContainText('Share tool results');
  await page.evaluate(() => window.sendSnap({
    shared: true,
    git: { branch: 'fix/cart', tracking: '1 ahead', clean: false, total: 1, files: [{ group: 'Staged', path: 'src/cart.ts' }] },
    tests: { status: 'Failed', counts: { passed: 2, failed: 1, skipped: 0 }, rows: [{ name: 'empty cart', status: 'failed' }] },
    diagnostics: { status: 'Failed', rows: [{ severity: 'error', path: 'cart.ts', line: 2, column: 7, message: 'Invalid price type.' }] },
  }));
  await expect(results).toContainText('fix/cart');
  await expect(results).toContainText('src/cart.ts');
  await page.locator('#remote-tab-tests').click();
  await expect(results).toContainText('1 failed');
  await expect(results).toContainText('empty cart');
  await page.keyboard.press('ArrowRight');
  await expect(results).toContainText('cart.ts:2:7');
  await page.setViewportSize({ width: 820, height: 390 });
  await expect(tools).toHaveAttribute('data-layout', 'drawer');
  await expect(page.locator('#remote-tools-close')).toBeInViewport();
  await page.setViewportSize({ width: 660, height: 1024 });
  await expect(tools).toHaveAttribute('data-layout', 'stack');
  await expect(remote).toBeInViewport();
  const stacked = await remote.boundingBox();
  expect(stacked.y + stacked.height).toBeLessThanOrEqual((await tools.boundingBox()).y);
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(tools).toHaveAttribute('data-layout', 'side');
  await expect(results).toContainText('Invalid price type.');
  await expect(remote).toBeInViewport();
  const bounds = await remote.boundingBox();
  expect(bounds.x + bounds.width).toBeLessThanOrEqual((await tools.boundingBox()).x);
  await page.evaluate(() => window.linkState('down'));
  await expect(results).toContainText('Disconnected');
  await expect(results).not.toContainText('cart.ts');
  await page.evaluate(() => window.linkState('up'));
  await expect(results).toContainText('Update LaForge');
  await page.keyboard.press('Escape');
  await expect(tools).toBeHidden();
  await expect(toggle).toBeFocused();
  await expect(remote).toHaveValue('Unsent question');
  expect(await page.evaluate(() => window.sent)).toEqual(['hello', 'hello']);
  await page.locator('#remote-chat-link').click();
  await expect(page.locator('#code-input')).toHaveValue('');
  await expect(page.locator('#code-input')).not.toBeFocused();
  await page.locator('#code-remote-link').click();
  await expect(remote).toHaveValue('Unsent question');
  expect(await page.evaluate(() => window.sent)).toEqual(['hello', 'hello', 'hello']);
});

test('Code keeps a multiline draft and Send reachable with a landscape keyboard', async ({ page, context }) => {
  // A Pixel 7 resizes its whole WebView. WKWebView can retain the larger
  // layout viewport and only resize the visual viewport above the keyboard.
  const ios = await page.locator('html').evaluate(el => el.classList.contains('native-ios'));
  await page.setViewportSize({ width: 390, height: 844 });
  await context.setOffline(true);
  await expect(page.locator('#offline-banner')).toBeVisible();
  const draft = 'First line\nSecond line\nThird line';
  await page.locator('#code-input').fill(draft);
  await page.setViewportSize(ios ? { width: 852, height: 393 } : { width: 914, height: 150 });
  if (ios) await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => 169 });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await expect(page.locator('#code-input')).toHaveValue(draft);
  await expect.poll(() => page.evaluate(() => {
    const v = visualViewport;
    return ['code-input', 'code-add', 'code-send'].filter(id => {
      const el = document.getElementById(id);
      const r = el.getBoundingClientRect();
      return !r.width || !r.height || r.top < v.offsetTop || r.bottom > v.offsetTop + v.height ||
        !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    });
  })).toEqual([]);
});

test('resizing a tablet with an open report preserves the selected tab without a resize loop', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 1024 });
  await signIn(page);
  await page.evaluate(() => {
    window.resizeErrors = [];
    window.addEventListener('error', e => {
      if (e.message?.includes('ResizeObserver')) window.resizeErrors.push(e.message);
    });
    Remote.pairs = () => [{ id: 'tablet', role: 'host', user: State.get('user').id }];
    Remote.connect = async (_, receive) => {
      setTimeout(() => receive({ t: 'snap', s: { folder: 'demo', thread: [], project: { shared: true } } }), 0);
      return { close() {}, send: async () => true };
    };
  });
  await page.locator('#code-remote-link').click();
  const tools = page.locator('#remote-tools');
  const resize = width => page.locator('.app-view-content').evaluate((el, w) => { el.style.width = w + 'px'; }, width);
  await expect(page.locator('#remote-input')).toBeEditable();
  await resize(540);
  await page.locator('#remote-tools-toggle').click();
  await page.locator('#remote-tab-tests').click();
  for (const [width, layout] of [[540, 'stack'], [980, 'side'], [540, 'stack']]) {
    await resize(width);
    await expect(tools).toHaveAttribute('data-layout', layout);
    await expect(page.locator('#remote-tab-tests')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#remote-results')).toBeInViewport();
  }
  expect(await page.evaluate(() => window.resizeErrors)).toEqual([]);
});
