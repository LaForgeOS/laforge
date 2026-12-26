import { test, expect, setTheme, faults } from './test.js';
import { chromiumOnly } from './devices.js';

// The renderer and confirmation dialogs are real. The folder, process
// events and command output all come from this in-memory desktop host.
test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ context, baseURL, page }) => {
  chromiumOnly('the project tools run in Electron');
  const origin = new URL(baseURL).origin;
  expect(new URL(origin).hostname).toMatch(/^(localhost|127\.0\.0\.1|\[::1\])$/);
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await context.routeWebSocket('**/*', socket => socket.close());
  await page.setViewportSize({ width: 1360, height: 820 });
  await page.addInitScript(() => {
    const folder = { id: 'cart', root: '/test/cart', name: 'cart', current: true };
    const none = async () => null;
    const scripts = { test: 'node --test', typecheck: 'tsc --noEmit' };
    const commands = window.__commands = [];
    let emit = () => {}, finish;
    window.NiceDesktop = {
      browser: { state: none, place: none, onState: () => () => {} },
      code: {
        workspace: async () => folder, recent: async () => [folder], openFolder: async () => folder,
        list: async path => ({ path, entries: [{ name: 'package.json', type: 'file' }], truncated: false }),
        read: async path => {
          const content = path === 'package.json' ? JSON.stringify({ scripts }) : '// cart\nconst price: number = "1";';
          const totalLines = content.split('\n').length;
          return { path, content, totalLines, startLine: 1, endLine: totalLines };
        },
        search: async () => ({ matches: [], filesSearched: 1 }),
        onRunData: fn => { emit = fn; return () => { emit = () => {}; }; },
        kill: async id => { finish(id); return true; },
        run: async (command, { tag }) => {
          const id = commands.push(command);
          emit({ id, tag, stream: 'start', data: '' });
          const out = { id, exitCode: 0, stdout: '', stderr: '', timedOut: false, killed: false };
          if (command.startsWith('git ')) {
            const switched = command.includes(' switch ');
            const head = switched ? 'feature/tax' : 'main';
            const fields = ['# branch.oid ' + 'a'.repeat(40), '# branch.head ' + head];
            if (id === 1) fields.push('? cart.ts');
            const prefix = switched ? 'LAFORGE_BRANCH_CHANGED\n' : '';
            return { ...out, stdout: prefix + fields.join('\0') + '\0* ' + head + '\n  stable\n' };
          }
          if (command === 'node --test') return { ...out, exitCode: 1, stdout: [
            'TAP version 13', 'ok 1 - empty cart', 'not ok 2 - total', '  ---',
            "  location: '/test/cart/cart.test.js:5:2'", "  error: 'unexpected price'", '  ...',
            '1..2', '# tests 2', '# pass 1', '# fail 1', '# skipped 0',
          ].join('\n') };
          if (command === 'npm run typecheck') return { ...out, exitCode: 2,
            stderr: 'cart.ts(2,7): error TS2322: Invalid price type.' };
          if (command === 'npm test') {
            emit({ id, tag, stream: 'stdout', data: 'Starting cart tests' });
            return new Promise(resolve => {
              finish = target => { if (target === id) resolve({ ...out, exitCode: null, killed: true }); };
            });
          }
          throw new Error('Unexpected command: ' + command);
        },
      },
    };
  });
  await page.goto('./#/code');
  await expect(page.locator('#code-input')).toBeVisible();
  if (await page.locator('.code-view.code-panel-closed').count()) await page.locator('[data-panel="files"]').click();
});

const commands = page => page.evaluate(() => window.__commands);
async function approve(page, command) {
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('/test/cart');
  await expect(dialog).toContainText(command);
  await expect(dialog.locator('[data-answer="no"]')).toBeFocused();
  await dialog.locator('[data-answer="yes"]').click();
}

test('Git refresh and branch changes each need approval and a dirty tree locks branch controls', async ({ page }) => {
  await page.locator('#code-tab-git').click();
  const refresh = page.locator('#code-git-refresh');
  await refresh.click();
  await expect(page.getByRole('alertdialog')).toContainText('git ');
  await page.keyboard.press('Escape');
  await expect(refresh).toBeEnabled();
  expect(await commands(page)).toEqual([]);
  await refresh.click();
  await approve(page, 'status --porcelain');
  await expect(page.locator('#code-git-current')).toHaveText('main');
  await expect(page.locator('#code-git-files')).toContainText('cart.ts');
  await expect(page.locator('#code-git-branches')).toBeDisabled();
  await expect(page.locator('#code-git-name')).toBeDisabled();
  await refresh.click();
  await approve(page, 'status --porcelain');
  await page.locator('#code-git-branches').selectOption('stable');
  await expect(page.locator('#code-git-switch')).toBeEnabled();
  await page.locator('#code-git-name').fill('bad name');
  await expect(page.locator('#code-git-create')).toBeDisabled();
  await page.locator('#code-git-name').fill('feature/tax');
  await page.locator('#code-git-create').click();
  expect(await commands(page)).toHaveLength(2);
  await approve(page, 'feature/tax');
  await expect(page.locator('#code-git-current')).toHaveText('feature/tax');
  expect(await commands(page)).toEqual([expect.stringContaining(' status '), expect.stringContaining(' status '),
    expect.stringMatching(/ switch .* -c feature\/tax /)]);
});

test('Tests and Diagnostics share failures, open source files and add context without sending', async ({ page }) => {
  const prompt = page.locator('#code-input');
  await prompt.fill('Review the cart');
  await page.locator('#code-tab-tests').click();
  const input = page.locator('#code-tests-command');
  await expect(input).toHaveValue('npm test');
  await input.fill('   ');
  await page.locator('#code-tests-run').click();
  await expect(page.locator('.code-check-error')).toBeVisible();
  await input.fill('node --test');
  await input.press('Enter');
  expect(await commands(page)).toEqual([]);
  await approve(page, 'node --test');
  await expect(page.locator('.code-check-counts')).toContainText('1 passed');
  await expect(page.locator('.code-check-counts')).toContainText('1 failed');
  await page.getByRole('button', { name: 'Failures only' }).click();
  await expect(page.locator('.code-check-row:visible')).toHaveCount(1);
  await page.locator('.code-check-issues').click();
  await expect(page.locator('#code-tab-diagnostics')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.code-check-row')).toContainText('unexpected price');
  await expect(page.locator('#code-diagnostics-command')).toHaveValue('npm run typecheck');
  await page.locator('#code-diagnostics-run').click();
  expect(await commands(page)).toEqual(['node --test']);
  await approve(page, 'npm run typecheck');
  const error = page.locator('.code-check-row').filter({ hasText: 'TS2322' });
  await error.locator('.code-check-add').click();
  await expect(prompt).toHaveValue(/Review the cart[\s\S]*cart\.ts:2:7.*TS2322/);
  await expect(page.locator('.code-msg-user')).toHaveCount(0);
  await error.locator('.code-check-path').click();
  await expect(page.locator('.code-file-path')).toHaveText('cart.ts');
  await expect(page.locator('.code-file-target')).toContainText('const price');
  await page.locator('#code-tab-tests').click();
  await expect(input).toHaveValue('node --test');
  await expect(page.locator('.code-check-row[data-status="failed"]')).toContainText('total');
  expect(await commands(page)).toEqual(['node --test', 'npm run typecheck']);
});

test('a running test streams output and can be stopped from another tab', async ({ page }) => {
  await page.locator('#code-tab-tests').click();
  await expect(page.locator('#code-tests-command')).toHaveValue('npm test');
  await page.locator('#code-tests-run').click();
  await approve(page, 'npm test');
  await expect(page.locator('.code-check-log')).toContainText('Starting cart tests');
  await expect(page.locator('#code-tests-run')).toBeDisabled();
  await page.locator('#code-tab-diagnostics').click();
  await page.locator('#code-job-stop').click();
  await page.locator('#code-tab-tests').click();
  await expect(page.locator('.code-check-summary')).toContainText('Stopped');
  await expect(page.locator('#code-tests-run')).toBeEnabled();
  expect(await commands(page)).toEqual(['npm test']);
});

test('all eight tools stay reachable by keyboard in a narrow panel without running commands', async ({ page }) => {
  const tabs = page.locator('.code-panel-tab');
  const ids = await tabs.evaluateAll(nodes => nodes.map(node => node.dataset.tab));
  expect([...ids].sort()).toEqual(['browser', 'diagnostics', 'diff', 'files', 'git', 'search', 'terminal', 'tests']);
  const close = page.locator('#code-panel-close');
  for (const size of [{ width: 568, height: 320 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    await tabs.first().focus();
    await page.keyboard.press('Home');
    for (const id of ids) {
      const tab = page.locator('#code-tab-' + id);
      await expect(tab).toBeFocused();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await expect(tab).toBeInViewport({ ratio: 0.99 });
      await expect(close).toBeInViewport({ ratio: 0.99 });
      await expect(page.locator('#code-panel-body')).toHaveAttribute('aria-labelledby', 'code-tab-' + id);
      await page.keyboard.press('ArrowRight');
    }
    await expect(tabs.first()).toBeFocused();
    await expect(page.locator('#code-input')).toBeInViewport();
    await close.click();
    const launch = page.locator('[data-panel="tests"]');
    await launch.focus();
    await expect(launch).toBeInViewport({ ratio: 0.99 });
    await launch.press('Enter');
    await expect(page.locator('#code-tests-command')).toBeFocused();
  }
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(await commands(page)).toEqual([]);
});

test('project results fit every theme and pass the light and dark accessibility checks', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#code-tab-git').click();
  await page.locator('#code-git-refresh').click();
  await approve(page, ' status ');
  await expect(page.locator('.code-git-file')).toBeVisible();
  await page.locator('#code-tab-tests').click();
  await page.locator('#code-tests-command').fill('node --test');
  await page.locator('#code-tests-run').click();
  await approve(page, 'node --test');
  await expect(page.locator('.code-check-counts')).toBeVisible();
  await page.locator('#code-tab-git').click();
  await page.locator('#code-git-refresh').click();
  await approve(page, ' status ');
  await expect(page.locator('#code-git-current')).toHaveText('main');
  const themes = await page.evaluate(() => Theme.list().map(t => t.id || t));
  const found = [];
  for (const theme of themes) {
    await setTheme(page, theme);
    await page.locator('.code-view').evaluate(el => el.style.setProperty('--code-panel-w', '320px'));
    for (const tab of ['git', 'tests', 'diagnostics']) {
      await page.locator('#code-tab-' + tab).click();
      const result = tab === 'git' ? '#code-git-branches' : '.code-check-row';
      await expect(page.locator(result).first()).toBeVisible();
      const clipped = await page.locator('.code-panel').evaluate(el => {
        const body = el.querySelector('.code-panel-body');
        const header = el.querySelector('.code-panel-hdr');
        return body.scrollWidth > body.clientWidth + 1 || header.scrollWidth > header.clientWidth + 1;
      });
      if (clipped) found.push(theme + ' ' + tab + ' overflow');
      if (['nice', 'nice-dark'].includes(theme)) found.push(...await faults(page, theme + ' ' + tab));
    }
  }
  expect(found).toEqual([]);
  expect(await commands(page)).toHaveLength(3);
});

test('a paired mobile app receives only the project results explicitly shared by this desktop', async ({ page, browser, baseURL }) => {
  const phone = await browser.newContext({ baseURL, serviceWorkers: 'block', viewport: { width: 390, height: 844 }, hasTouch: true });
  const origin = new URL(baseURL).origin;
  try {
    await phone.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await phone.routeWebSocket('**/*', socket => socket.close());
    await phone.addInitScript(() => {
      sessionStorage.setItem('nice-signin-offered', '1');
      window.Capacitor = {
        isNativePlatform: () => true, getPlatform: () => 'android', nativePromise: async () => ({}),
        Plugins: { App: { addListener() {}, getLaunchUrl: async () => null }, SystemBars: { setStyle: async () => {} } },
      };
    });
    const mobile = await phone.newPage();
    await mobile.goto('./#/code');
    // Relay only local broadcast envelopes. Pairing, project selection,
    // consent, serialization and both renderers use the app's own code.
    for (const [here, there] of [[page, mobile], [mobile, page]]) {
      await here.waitForFunction(() => State.get('guestMode') === true);
      await here.exposeFunction('relay', packet => there.evaluate(p => window.receiveLocal(p), packet));
      await here.evaluate(() => {
        if (window.NiceDesktop) window.NiceDesktop.isDesktop = true;
        State.set('user', { id: '00000000-0000-4000-8000-000000000001', email: 'code@example.test' });
        SB.client.channel = topic => ({
          on(type, { event }, fn) {
            window.receiveLocal = p => { if (p.topic === topic && p.event === event) fn(p); };
            return this;
          },
          subscribe(fn) { setTimeout(() => fn('SUBSCRIBED'), 0); },
          async send(p) { await window.relay({ ...p, topic }); return 'ok'; },
        });
      });
    }
    const link = await page.evaluate(async () => (await RemoteHost.pair()).link);
    expect(await mobile.evaluate(url => RemoteView.acceptLink(url), link)).toBe('');
    await mobile.locator('#remote-tools-toggle').click();
    const report = mobile.locator('#remote-results');
    await expect(report).toContainText('Share tool results');
    await page.locator('#code-tab-git').click();
    await page.locator('#code-git-refresh').click();
    await approve(page, ' status ');
    await expect(page.locator('#code-git-current')).toHaveText('main');
    await page.locator('#code-share-tools').check();
    await expect(report).toContainText('main');
    await expect(report).toContainText('cart.ts');
    await mobile.locator('#remote-tab-tests').click();
    await page.locator('#code-tab-tests').click();
    await page.locator('#code-tests-command').fill('node --test');
    await page.locator('#code-tests-run').click();
    await approve(page, 'node --test');
    await expect(report).toContainText('1 passed');
    await expect(report).toContainText('1 failed');
    await expect(report).toContainText('cart.test.js:5');
    await mobile.locator('#remote-tab-diagnostics').click();
    await page.locator('#code-tab-diagnostics').click();
    await page.locator('#code-diagnostics-command').fill('npm run typecheck');
    await page.locator('#code-diagnostics-run').click();
    await approve(page, 'npm run typecheck');
    await expect(report).toContainText('cart.ts:2:7');
    await expect(report).toContainText('Invalid price type.');
    await expect(report).not.toContainText('/test/cart');
    await page.locator('#code-share-tools').uncheck();
    await expect(report).toContainText('Share tool results');
    await expect(report).not.toContainText('Invalid price type.');
    expect(await commands(page)).toHaveLength(3);
  } finally { await phone.close(); }
});
