import { test, expect } from './test.js';

// Synthetic setup only. Restrict the context before the app starts, including
// any requests made while the session and connector stubs are being installed.
test.use({ serviceWorkers: 'block' });

test('Supabase and Pages connect separately and only the chosen chat receives access', async ({ page, context, baseURL }) => {
  const site = new URL(baseURL);
  expect(['localhost', '127.0.0.1', '[::1]']).toContain(site.hostname);
  await context.routeWebSocket(/.*/, socket => socket.close());
  await context.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    return url.origin === site.origin && req.method() === 'GET' ? route.continue() : route.abort();
  });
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
    window.__projectCalls = [];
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
    await page.locator('.mcp-connect-btn' + target).click();
    const form = page.locator('#project-connector-form');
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
  expect(await page.evaluate(() => window.__projectCalls)).toEqual(projects.map(p => ['connect-project', p.catalogId]));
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

test('Pages review shows all source as text and requires a deliberate answer', async ({ page, context, baseURL }) => {
  const site = new URL(baseURL);
  expect(['localhost', '127.0.0.1', '[::1]']).toContain(site.hostname);
  await context.routeWebSocket(/.*/, socket => socket.close());
  await context.route('**/*', route => {
    const req = route.request();
    return new URL(req.url()).origin === site.origin && req.method() === 'GET' ? route.continue() : route.abort();
  });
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
