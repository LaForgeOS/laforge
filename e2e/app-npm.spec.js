import { test, expect } from './test.js';
import { readFileSync } from 'node:fs';
import { labelApp, mockNpm, requestsForOneInstall } from './npm-registry.js';

const headers = readFileSync('_headers', 'utf8');

test('installs an npm module into a sandbox, runs its helpers and reopens offline', async ({ page, baseURL }) => {
  // No actual registry calls. Use the real app CSP, worker, decompressor,
  // module linker and SQLite with a deterministic package from the fixture.
  const local = new URL(baseURL).origin;
  await page.routeWebSocket(/.*/, socket => socket.close());
  await page.route(url => url.origin !== local, route => route.abort());
  const requests = await mockNpm(page);
  await page.route(/\/app\/(index\.html)?(\?.*)?$/, async route => {
    const response = await route.fetch();
    const policy = headers.split('\n/app/*\n')[1].match(/Content-Security-Policy: (.+)/)[1];
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': policy } });
  });
  await page.goto('./#/');
  const result = await page.evaluate(async files => {
    if (typeof AppRunner === 'undefined') await LazyViews.load('AppWorkbench');
    const installed = await AppNpm.install(files);
    const results = [];
    for (const title of ['  Alpha  ', 'Beta']) {
      const packages = AppNpm.validate(files, JSON.parse(JSON.stringify(installed)));
      const app = await AppRunner.open(files, { packages });
      try {
        const screen = await app.act('add', { title });
        results.push({ text: screen.text, rows: await app.query('SELECT title FROM labels') });
      } finally { app.close(); }
    }
    return results;
  }, labelApp);
  expect(requests).toEqual(requestsForOneInstall);
  for (const [i, title] of ['ALPHA', 'BETA'].entries()) {
    expect(result[i].text).toContain(title);
    expect(result[i].rows).toEqual([{ title }]);
  }
});
