import { test, expect } from './test.js';

test.use({ serviceWorkers: 'block' });

test('a narrow prompt shows an enabled connector and can turn it off by keyboard', async ({ page, context, baseURL }) => {
  const site = new URL(baseURL);
  expect(['localhost', '127.0.0.1', '[::1]']).toContain(site.hostname);
  await context.routeWebSocket(/.*/, socket => socket.close());
  await context.route('**/*', route => {
    const u = new URL(route.request().url());
    if (site.origin === u.origin && route.request().method() === 'GET') return route.continue();
    return route.abort();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./#/');
  await page.locator('#nc-input').waitFor();
  await page.evaluate(() => {
    State.set('mcp_connections', [{ id: 'test', status: 'connected', name: 'Tickets', available_tools: ['list_issues'], enabled_tools: ['list_issues'] }]);
    const chat = ChatStore.createChat({ title: 'Restore selection' });
    ChatStore.setChatConnectors(chat.id, ['test']);
    Router.navigate('#/chat/' + chat.id);
  });
  const plus = page.locator('#nc-more');
  await expect(plus).toHaveAccessibleName(/connectors on/);
  await expect(page.locator('#nc-access-browser')).toHaveCount(0);
  await page.locator('#nc-input').fill('Review a ticket');
  const active = page.locator('#nc-access-connectors');
  await expect(active).toBeVisible();
  await expect(active).toHaveAccessibleName('Choose connectors, 1 on');
  await active.press('Enter');
  await page.locator('.nc-conn-menu [data-conn="test"]').press('Enter');
  await page.keyboard.press('Escape');
  await expect(plus).toBeFocused();
  await expect(plus).toHaveAccessibleName('Add files and tools');
  await expect(page.locator('#nc-input')).toHaveValue('Review a ticket');
});
