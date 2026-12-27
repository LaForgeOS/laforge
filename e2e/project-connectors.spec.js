import { test, expect, setTheme } from './test.js';

// Synthetic setup only. Restrict the context before the app starts, including
// any requests made while the session and connector stubs are being installed.
test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ context, baseURL }) => {
  const site = new URL(baseURL);
  expect(['localhost', '127.0.0.1', '[::1]']).toContain(site.hostname);
  await context.routeWebSocket(/.*/, socket => socket.close());
  await context.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    return url.origin === site.origin && req.method() === 'GET' ? route.continue() : route.abort();
  });
});

async function expectFrameless(cards) {
  const framed = await cards.evaluateAll(elements => elements.filter(el => {
    const style = getComputedStyle(el);
    return style.borderWidth !== '0px' || style.boxShadow !== 'none' || style.outlineStyle !== 'none';
  }).map(el => el.querySelector('[role="heading"]')?.textContent || el.dataset.model));
  expect(framed).toEqual([]);
}

test('each model filter explains itself without changing the selection', async ({ page, hasTouch, browserName }) => {
  await page.goto('./#/models');
  const group = page.locator('.vault-kind');
  await expect(group).toBeVisible();
  await expect(group).not.toHaveAttribute('title');
  await page.evaluate(() => {
    window.NiceDesktop = { llm: { providers: async () => [], models: async () => [] } };
  });
  await setTheme(page, 'nice-dark');
  const popup = page.locator('.side-tip');
  for (const [name, words] of [['All', 'Chat and Code'], ['Open-weight', 'learned settings'], ['Closed', 'weights private'], ['Keys', 'API keys']]) {
    const button = group.getByRole('button', { name, exact: true });
    await expect(button).toHaveAttribute('aria-description', new RegExp(words));
    if (hasTouch) await button.dispatchEvent('pointerdown', { pointerType: 'touch' });
    else await button.hover();
    await expect(popup).toBeVisible();
    await expect(popup).toContainText(words);
    const bounds = await popup.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(page.viewportSize().width + 1);
    if (hasTouch) {
      await button.dispatchEvent('pointerup', { pointerType: 'touch' });
      await button.dispatchEvent('click', { detail: 1 });
    }
    await page.keyboard.press('Escape');
    await expect(popup).toBeHidden();
  }
  await expect(group.locator('[data-kind="all"]')).toHaveAttribute('aria-pressed', 'true');
  if (!hasTouch) {
    // WebKit uses Option+Tab to include buttons in keyboard navigation.
    const next = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
    await page.keyboard.press(next);
    await group.locator('[data-kind="open"]').focus();
    await expect(popup).toBeVisible();
    await expect(popup).toContainText('learned settings');
    await page.keyboard.press(next);
    await expect(group.locator('[data-kind="closed"]')).toBeFocused();
    await expect(popup).toBeVisible();
    await expect(popup).toContainText('weights private');
  }
});

test('model cards stay frameless with color logos as models are switched on and off', async ({ page }) => {
  await page.goto('./#/models');
  await page.locator('.vault-model-card').first().waitFor({ state: 'attached' });
  await page.waitForFunction(() => State.get('guestMode') === true);
  const locked = page.locator('.vault-model-card.vault-model-locked:not([hidden])').first();
  await expect(locked.locator('input')).toBeDisabled();
  await expectFrameless(locked);

  await page.evaluate(() => {
    State.set('user', { id: 'qa-account' });
    State.set('guestMode', false);
    State.set('enabled_models', {});
  });
  const info = page.getByRole('button', { name: 'How credit works' });
  const details = page.locator('#vault-credit-details');
  for (const theme of ['nice', 'nice-dark']) {
    await setTheme(page, theme);
    for (const view of ['grid', 'list']) {
      await page.locator(`.intg-view-toggle [data-view="${view}"]`).click();
      const layout = view === 'grid' ? '.mcp-catalog-card' : '.intg-list-row';
      const cards = page.locator(layout + '.vault-model-card:not([hidden])');
      await expect(page.locator('.vault-subsection-title')).toHaveText(['Free', 'Paid']);
      await expect(details).toBeHidden();
      const gaps = await page.locator('.vault-model-grid').evaluateAll(grids =>
        grids.map(grid => grid.getBoundingClientRect().top -
          grid.parentElement.querySelector('.vault-subsection-title').getBoundingClientRect().bottom));
      expect(Math.abs(gaps[0] - gaps[1])).toBeLessThan(1);
      await info.click();
      await expect(details).toBeVisible();
      await info.click();
      await expect(details).toBeHidden();
      const logo = cards.locator('svg[aria-label="Google"]').first();
      await expect(logo).toHaveCSS('filter', 'none');
      await expect(cards.locator('svg[aria-label="OpenAI"]').first()).toHaveCSS('color', 'rgb(25, 163, 127)');
      await expectFrameless(cards);

      const paid = cards.filter({ has: page.locator('input:enabled') }).first();
      const toggle = paid.locator('.vault-toggle-slider');
      await expect(paid.locator('input')).not.toBeChecked();
      await toggle.click();
      await expect(paid.locator('input')).toBeChecked();
      await expectFrameless(paid);
      await toggle.click();
      await expect(paid.locator('input')).not.toBeChecked();
      await expectFrameless(paid);
    }
  }
});

test('connector cards stay frameless with color logos across connection states and views', async ({ page }) => {
  await page.goto('./#/connections');
  await page.locator('#intg-mcp-search').waitFor();
  await page.waitForFunction(() => State.get('guestMode') === true);
  await page.evaluate(() => {
    const rows = [
      { id: 'worker', catalog_id: 'cloudflare', status: 'connected' },
      { id: 'pages', catalog_id: 'cf-pages', status: 'error' },
      { id: 'custom', name: 'Test server', status: 'error' },
    ];
    const db = SB.db;
    SB.db = table => table === 'mcp_connections' ? { list: async () => rows } : db(table);
    State.set('user', { id: 'qa-account' });
    State.set('guestMode', false);
    State.set('mcp_connections', rows);
  });

  for (const theme of ['nice', 'nice-dark']) {
    await setTheme(page, theme);
    for (const view of ['grid', 'list']) {
      await page.locator('#mcp-view-' + view).click();
      const cards = page.locator('#intg-mcp-grid > ' + (view === 'grid' ? '.mcp-catalog-card' : '.intg-list-row'));
      const card = id => cards.filter({ has: page.locator('[data-catalog-id="' + id + '"]') });
      await expect(card('cloudflare').locator('svg').first()).toHaveCSS('filter', 'none');
      await expect(card('cloudflare')).toContainText('Connected');
      await expect(card('cf-pages')).toContainText('Reconnect');
      await expect(card('supabase')).toContainText('Connect');
      await expectFrameless(cards);
    }
  }
  const pages = page.locator('#intg-mcp-grid > .intg-list-row').filter({ hasText: 'Cloudflare Pages' });
  await page.evaluate(() => State.set('mcp_connections', null));
  await expect(pages).toContainText('Loading');
  await expectFrameless(pages);
  await page.evaluate(() => State.set('mcp_connections', [{ id: 'pages', catalog_id: 'cf-pages', status: 'connected' }]));
  await expect(pages).toContainText('Connected');
  await expectFrameless(pages);
});

test('Supabase and Pages connect separately and only the chosen chat receives access', async ({ page }) => {
  const projects = [
    { catalogId: 'supabase', label: 'Supabase', project: 'abcdefghijklmnopqrst', token: 'sbp_fc' + 'synthetic'.repeat(4),
      id: '10000000-0000-4000-8000-000000000001', tools: ['supabase_project', 'supabase_tables', 'supabase_functions', 'supabase_migrations'] },
    { catalogId: 'cf-pages', label: 'Cloudflare Pages', project: 'fixture-site', accountId: 'a'.repeat(32), token: 'pages-fixture-'.repeat(3),
      id: '10000000-0000-4000-8000-000000000002', tools: ['cf_pages_project', 'cf_pages_status', 'cf_pages_deploy'] },
  ];
  await page.goto('./#/connections');
  await page.locator('#intg-mcp-search').waitFor();
  await page.waitForFunction(() => State.get('guestMode') === true);
  await page.evaluate(fixtures => {
    const user = { id: '10000000-0000-4000-8000-000000000003', email: 'project@example.invalid' };
    const connections = [];
    const db = SB.db;
    SB.db = table => table === 'mcp_connections' ? {
      list: async ({ userId }) => userId === user.id ? connections.slice() : [],
    } : db(table);
    SB.auth.getSession = async () => ({ user, access_token: 'synthetic' });
    window.__projectCalls = [];
    const fetch = window.fetch;
    window.fetch = async (url, init) => {
      const start = String(url).match(/\/functions\/v1\/(cf-pages|supabase)-oauth\/start$/);
      if (!start) return fetch(url, init);
      if (init.method !== 'POST' || init.headers.Authorization !== 'Bearer synthetic') throw new Error('Unexpected login request');
      window.__projectCalls.push(['start', start[1]]);
      return Response.json({ code: 'not_configured' }, { status: 503 });
    };
    SB.functions.invoke = async (fn, { body } = {}) => {
      if (fn !== 'mcp-gateway') return { error: { message: 'Offline' } };
      window.__projectCalls.push([body.action, body.catalogId]);
      const fixture = fixtures.find(f => f.catalogId === body.catalogId);
      if (!fixture || body.action !== 'connect-project' || body.expectedUserId !== user.id ||
          body.project !== fixture.project || body.token !== fixture.token || body.accountId !== fixture.accountId) {
        return { error: { context: { status: 400 } } };
      }
      connections.push({
        id: fixture.id, user_id: user.id, status: 'connected', catalog_id: fixture.catalogId,
        name: fixture.label + ' · ' + fixture.project, available_tools: fixture.tools,
      });
      return { data: { ok: true, connectionId: fixture.id } };
    };
    State.set('user', user);
    State.set('guestMode', false);
    State.set('mcp_connections', []);
  }, projects);

  for (const project of projects) {
    const target = '[data-catalog-id="' + project.catalogId + '"]';
    await page.locator('.mcp-manual-btn' + target).click();
    const form = page.locator('#project-connector-form');
    await expect(form).toBeVisible();
    await expect(form.locator('#project-login-note')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(form).toHaveCount(0);
    await page.locator('.mcp-connect-btn' + target).click();
    await expect(form.locator('#project-login-note')).toContainText(project.label + ' sign-in');
    const secret = form.locator('#project-connector-token');
    const submit = form.locator('button[type="submit"]');
    await expect(secret).toHaveAttribute('type', 'password');
    if (project.accountId) await form.locator('#project-connector-account').fill(project.accountId);
    await form.locator('#project-connector-project').fill(project.project);
    await secret.fill('invalid');
    await submit.click();
    await expect(form.locator('#project-connector-error')).toHaveText(/token/i);
    await expect(secret).toHaveValue('');
    await secret.fill(project.token);
    await submit.click();
    await expect(form).toHaveCount(0);
    await expect(page.locator('.mcp-disconnect-btn' + target)).toBeVisible();
    await expect(page.locator('.intg-project-name').filter({ hasText: project.project })).toBeVisible();
  }
  expect(await page.evaluate(() => window.__projectCalls)).toEqual(projects.flatMap(p => [
    ['start', p.catalogId], ['connect-project', p.catalogId],
  ]));
  expect(await page.evaluate(tokens => {
    const stored = JSON.stringify([localStorage, sessionStorage, State.get('mcp_connections')]);
    return tokens.some(t => stored.includes(t) || document.body.innerHTML.includes(t) || location.href.includes(t));
  }, projects.map(p => p.token))).toBe(false);

  const chatId = await page.evaluate(() => {
    const chat = ChatStore.createChat({ title: 'Test project' });
    Router.navigate('#/chat/' + chat.id);
    return chat.id;
  });
  await page.locator('#nc-more').click();
  await page.locator('#nc-connectors').click();
  for (const project of projects) {
    const item = page.locator('.nc-conn-menu [data-conn="' + project.id + '"]');
    await expect(item).toHaveAttribute('aria-checked', 'false');
    await expect(item).toContainText(project.project);
    await item.click();
    await expect(item).toHaveAttribute('aria-checked', 'true');
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('.nc-conn-menu')).toHaveCount(0);
  expect(await page.evaluate(id => ChatStore.chat(id).connectors, chatId)).toEqual(projects.map(p => p.id));
  expect(await page.evaluate(() => ChatStore.createChat({ title: 'New chat' }).connectors || [])).toEqual([]);
});

test('Pages review shows all source as text and requires a deliberate answer', async ({ page }) => {
  await page.goto('./#/');
  await page.locator('#nc-input').waitFor();
  await page.waitForFunction(() => State.get('guestMode') === true);
  const open = environment => page.evaluate(environment => {
    State.set('user', { id: 'qa-account' });
    const site = {
      environment, files: [
        {path: 'chess/index.html', content: '<script>window.untrusted = true;</script>'},
        {path: 'chess/app.js', content: 'a'.repeat(1500)},
      ],
    };
    SB.functions.invoke = async (name, { body }) => {
      if (name === 'mcp-gateway' && body.action === 'prepare-deployment' && body.digest?.length === 64 && !body.input) {
        return { data: { project: 'sample-site', accountId: 'a'.repeat(32), ticket: 'test-only' } };
      }
      return { error: 'offline' };
    };
    window.reviewResult = McpBridge.reviewDeployment('test', site, () => true, new AbortController().signal);
  }, environment);
  await open('production');
  const box = page.getByRole('alertdialog');
  await expect(box).toContainText('Replace the production site?');
  await expect(box).toContainText('sample-site');
  await expect(box).toContainText('entire live site');
  await page.keyboard.press('Enter');
  await expect(box).toBeVisible();
  await box.locator('summary').first().click();
  await expect(box.locator('pre').first()).toHaveText('<script>window.untrusted = true;</script>');
  await expect(box.locator('script')).toHaveCount(0);
  await box.locator('summary').last().click();
  expect(await box.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => window.reviewResult)).toBe(false);
  await open('preview');
  await expect(box).toContainText('preview link');
  await box.getByRole('button', {name:'Publish preview'}).click();
  expect(await page.evaluate(() => window.reviewResult)).toBe(true);
});

test('provider login returns to an explicit project choice with no credentials to copy', async ({ page }) => {
  await page.goto('./#/connections');
  await page.locator('#intg-mcp-search').waitFor();
  await page.waitForFunction(() => State.get('guestMode') === true);
  const setup = 'q'.repeat(43);
  const accountId = 'a'.repeat(32);
  const pages = 'test-pages';
  const supabase = 's'.repeat(20);
  await page.evaluate(({ setup, accountId, pages, supabase }) => {
    const user = { id: '10000000-0000-4000-8000-000000000001', email: 'fixture@example.invalid' };
    const connections = [];
    const db = SB.db;
    SB.db = table => table === 'mcp_connections' ? {
      list: async () => connections.slice(),
    } : db(table);
    SB.auth.getSession = async () => ({ user, access_token: 'synthetic' });
    State.set('user', user);
    State.set('guestMode', false);
    State.set('mcp_connections', []);
    const fetch = window.fetch;
    window.__setupCalls = [];
    window.fetch = async (url, init) => {
      const match = String(url).match(/\/functions\/v1\/(cf-pages|supabase)-oauth\/(projects|select|cancel)$/);
      if (!match) return fetch(url, init);
      const [, service, action] = match;
      const payload = JSON.parse(init.body);
      if (payload.setup !== setup || payload.expectedUserId !== user.id ||
          init.method !== 'POST' || init.headers.Authorization !== 'Bearer synthetic') throw new Error('Bad setup request');
      window.__setupCalls.push(service + '/' + action);
      if (action === 'cancel') return Response.json({ ok: true });
      if (service === 'cf-pages' && !payload.accountId) return Response.json({ accounts: [{ id: accountId, name: 'Test account' }] });
      if (service === 'cf-pages' && payload.accountId !== accountId) throw new Error('Wrong account');
      const id = service === 'cf-pages' ? pages : supabase;
      if (action === 'projects') return Response.json({ projects: [{ id, name: 'Fixture site' }] });
      if (payload.project !== id) throw new Error('Wrong project');
      const connectionId = '10000000-0000-4000-8000-000000000002';
      connections.push({ id: connectionId, catalog_id: service, name: 'Cloudflare Pages · ' + id, status: 'connected', available_tools: ['cf_pages_project'] });
      return Response.json({ ok: true, connectionId });
    };
  }, { setup, accountId, pages, supabase });

  const begin = service => page.evaluate(({ service, setup }) => {
    location.hash = '#/connections?service=' + service + '&setup=' + setup;
  }, { service, setup });
  const picker = page.locator('#modal-project-picker');
  await expect(page.getByRole('button', { name: 'Connect Cloudflare Pages', exact: true })).toBeVisible();
  await begin('cf-pages');
  await expect(picker).toBeVisible();
  await expect(page).toHaveURL(/#\/connections$/);
  await expect(picker.locator('input')).toHaveCount(0);
  await picker.getByLabel('Cloudflare account').selectOption(accountId);
  const submit = picker.getByRole('button', { name: 'Connect project' });
  await expect(submit).toBeDisabled();
  await picker.getByLabel('Pages project', { exact: true }).selectOption(pages);
  await expect(picker.getByRole('alert', { includeHidden: true })).toBeEmpty();
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(picker).toHaveCount(0);
  await expect(page.locator('.intg-project-name')).toHaveText(pages);
  await begin('supabase');
  await picker.getByLabel('Supabase project').selectOption(supabase);
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__setupCalls)).toEqual([
    'cf-pages/projects', 'cf-pages/projects', 'cf-pages/select', 'supabase/projects', 'supabase/cancel',
  ]);
  expect(await page.evaluate(ticket => JSON.stringify([
    location.href, document.body.innerHTML, State.get('mcp_connections'), localStorage, sessionStorage,
  ]).includes(ticket), setup)).toBe(false);
});
