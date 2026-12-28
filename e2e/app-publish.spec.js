import { join } from 'node:path';
import { test, expect } from './test.js';
import { openChat, send } from './verification-chat.js';
import { labelApp, mockNpm, requestsForOneInstall } from './npm-registry.js';

const checks = [
  { action: 'add', fields: { title: '  Maple  ' }, text: 'MAPLE', sql: 'SELECT title FROM labels', rows: [{ title: 'MAPLE' }] },
  { action: 'load', text: 'MAPLE', sql: 'SELECT COUNT(*) AS n FROM labels', rows: [{ n: 1 }] },
];
const source = Object.entries(labelApp)
  .map(([path, code]) => '```' + path.split('.').pop() + ' ' + path + '\n' + code + '\n```').join('\n');
const url = 'https://batch.example-fixture.pages.dev';
const submission = {
  project: 'example-fixture', deploymentId: 'batch-123', environment: 'preview', live: true, status: 'success', url,
};

test('reviews a verified app, deploys it with npm, and reopens its own local database', async ({ page, baseURL }) => {
  // openChat blocks external requests. Intercept the gateway and serve the
  // exact snapshot it receives on a separate, simulated Pages origin.
  const { calls, messages } = await openChat(page, baseURL, []);
  const requests = await mockNpm(page);
  const site = new Map();
  const assets = new Set();
  const sent = [];
  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
  await page.route(/\/functions\/v1\/mcp-gateway$/, async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const body = request.postDataJSON();
    sent.push(body);
    if (body.action === 'prepare-deployment') return route.fulfill({ headers, json: {
      project: submission.project, accountId: 'a'.repeat(32), ticket: 'one-use-review',
    } });
    if (body.tool === 'cf_pages_deploy') {
      for (const f of body.input.files) site.set('/' + f.path, f.content);
      return route.fulfill({ headers, json: { result: JSON.stringify({ ...submission, live: false, status: 'pending' }) } });
    }
    if (body.tool === 'cf_pages_status') return route.fulfill({ headers, json: { result: JSON.stringify(submission) } });
    return route.abort();
  });
  await page.route(url + '/**', route => {
    const { pathname } = new URL(route.request().url());
    const key = pathname === '/' ? '/index.html' : pathname;
    if (!site.has(key)) return route.abort();
    const contentType = key.endsWith('.js') ? 'text/javascript' : key.endsWith('.json') ? 'application/json' : 'text/html';
    return route.fulfill({ contentType, body: site.get(key) });
  });
  await page.route('https://laforgeos.com/app/vendor/runtime/v2/**', route => {
    const { pathname } = new URL(route.request().url());
    if (!/^\/app\/vendor\/runtime\/v2\/(?:program|database)\.js$/.test(pathname)) return route.abort();
    assets.add(pathname.split('/').pop());
    return route.fulfill({ path: join(__dirname, '..', pathname), headers, contentType: 'text/javascript' });
  });
  await page.getByRole('button', { name: /^Add files and tools/ }).click();
  await page.getByRole('button', { name: 'Build and verify', exact: true }).click();
  await page.getByRole('button', { name: 'Full app', exact: true }).click();
  await send(page, source + '\n```checks\n' + JSON.stringify(checks) + '\n```');
  await page.getByRole('button', { name: 'Install packages' }).click();
  await expect(page.locator('.nc-msg-assistant')).toContainText('2/2 app checks passed');
  await page.getByRole('button', { name: 'Open app' }).click();
  const preview = page.frameLocator('.nc-app-frame');
  await preview.getByRole('textbox').fill('private');
  await preview.getByRole('button', { name: 'Add' }).click();
  await expect(preview.locator('body')).toContainText('PRIVATE');
  await page.evaluate(() => State.set('mcp_connections', [{
    id: 'pages-fixture', catalog_id: 'cf-pages', status: 'connected', available_tools: ['cf_pages_status', 'cf_pages_deploy'],
  }]));
  await page.getByRole('button', { name: 'Deploy', exact: true }).click();
  await expect(page.getByLabel('Cloudflare Pages environment')).toHaveValue('preview');
  await page.getByRole('button', { name: 'Review deployment' }).click();
  const review = page.getByRole('alertdialog');
  await expect(review).toContainText('example-fixture');
  await expect(review).toContainText('project.json');
  expect(sent.map(b => b.action)).toEqual(['prepare-deployment']);
  await review.getByRole('button', { name: 'Publish preview' }).click();
  await expect(page.getByRole('link', { name: url })).toHaveAttribute('href', url);
  expect(sent.map(b => b.tool || b.action)).toEqual(['prepare-deployment', 'cf_pages_deploy', 'cf_pages_status']);
  const { files, packages } = (await messages())[1].appBuild;
  expect(JSON.parse(site.get('/project.json'))).toEqual({ files, packages });
  expect(site.get('/index.html')).not.toContain('example-labeler');
  expect(calls).toHaveLength(0);
  await page.goto(url);
  const iframe = page.frameLocator('iframe');
  await expect(iframe.getByRole('textbox')).toBeVisible();
  await expect(page.locator('iframe')).toHaveAttribute('sandbox', 'allow-scripts');
  expect([...assets].sort()).toEqual(['database.js', 'program.js']);
  await expect(iframe.locator('body')).not.toContainText(/PRIVATE|MAPLE/);
  await iframe.getByRole('textbox').fill('  fern  ');
  await iframe.getByRole('button', { name: 'Add' }).click();
  await expect(iframe.locator('body')).toContainText('FERN');
  await expect(page.locator('#status')).toContainText('Saved');
  // Storage progress is still readable, but only the app announces success.
  await expect(page.locator('#status')).toBeVisible();
  await expect(page.locator('#status')).not.toHaveAttribute('role');
  await expect(page.locator('#status')).not.toHaveAttribute('aria-live');
  await page.reload();
  await expect(iframe.locator('body')).toContainText('FERN');
  await expect(page.locator('#status')).toContainText('Restored');
  expect(requests).toEqual(requestsForOneInstall);
  expect(sent).toHaveLength(3);
});
