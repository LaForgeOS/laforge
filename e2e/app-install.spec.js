import { test, expect } from './test.js';
import { openChat, send } from './verification-chat.js';
import { digest, labelApp, mockNpm, requestsForOneInstall } from './npm-registry.js';

const plan = JSON.stringify({ title: 'Labeler', checks: [
  { action: 'add', fields: { title: '  Maple  ' }, text: 'MAPLE', sql: 'SELECT title FROM labels', rows: [{ title: 'MAPLE' }] },
  { action: 'load', text: 'MAPLE', sql: 'SELECT COUNT(*) AS n FROM labels', rows: [{ n: 1 }] },
] });
const source = files => Object.entries(files)
  .map(([path, code]) => '```' + path.split('.').pop() + ' ' + path + '\n' + code + '\n```').join('\n');
const project = source(labelApp);
const broken = project.replace('INSERT INTO labels', 'INSERT INTO missing_table');

async function propose(page, baseURL, replies) {
  const chat = await openChat(page, baseURL, [plan, ...replies]);
  const requests = await mockNpm(page);
  await page.getByRole('button', { name: /^Add files and tools/ }).click();
  await page.getByRole('button', { name: 'Build and verify', exact: true }).click();
  await page.getByRole('button', { name: 'Full app', exact: true }).click();
  await send(page, 'Build a label maker that uses the example-labeler npm module to save uppercase labels.');
  const dialog = page.getByRole('alertdialog', { name: 'Install npm packages for this app?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('example-labeler@1.0.0');
  await expect(dialog).toContainText('registry.npmjs.org');
  expect(requests).toEqual([]);
  expect(chat.calls).toHaveLength(2);
  return { ...chat, requests, dialog, reply: page.locator('.nc-msg-assistant') };
}

test('installs a model-proposed manifest only after approval and runs its module', async ({ page, baseURL }) => {
  const { dialog, requests, calls, messages, reply } = await propose(page, baseURL, [project]);
  await dialog.getByRole('button', { name: 'Install packages' }).click();
  await expect(reply).toContainText('2/2 app checks passed');
  await expect(reply).toContainText('0 repairs');
  await expect(reply).toContainText('MAPLE');
  expect(requests).toEqual(requestsForOneInstall);
  expect(calls).toHaveLength(2);
  const result = (await messages())[1].appBuild;
  expect(result.files).toEqual(labelApp);
  expect(result.packages['example-labeler']).toMatchObject({ version: '1.0.0', integrity: digest });
  expect(result.passed).toBe(true);
});

test('a repair reuses the approved package and pinned manifest when the model omits it', async ({ page, baseURL }) => {
  const repaired = { ...labelApp };
  delete repaired['package.json'];
  const { dialog, requests, calls, messages, reply } = await propose(page, baseURL, [broken, source(repaired)]);
  await dialog.getByRole('button', { name: 'Install packages' }).click();
  await expect(reply).toContainText('2/2 app checks passed');
  await expect(reply).toContainText('1 repair');
  expect(calls).toHaveLength(3);
  expect(JSON.stringify(calls[2].messages)).toContain('no such table: missing_table');
  expect(requests).toEqual(requestsForOneInstall);
  expect((await messages())[1].appBuild.files).toEqual(labelApp);
});

test('denying installation sends no package requests and spends no repairs', async ({ page, baseURL }) => {
  const { dialog, requests, calls, messages, reply } = await propose(page, baseURL, [project]);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(reply).toContainText('Installation canceled');
  expect(requests).toEqual([]);
  expect(calls).toHaveLength(2);
  expect((await messages())[1].appBuild).toBeUndefined();
  await expect(page.locator('.nc-app-frame')).toHaveCount(0);
});
