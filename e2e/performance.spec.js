import { test, expect } from './test.js';
import { openChat, send } from './verification-chat.js';

async function panel(page) {
  await page.getByRole('button', { name: /^Add files and tools/ }).click();
  await page.getByRole('button', { name: 'Performance', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Performance' });
  await expect(modal).toBeVisible();
  expect(await modal.evaluate(d => d.scrollWidth <= d.clientWidth)).toBe(true);
  return modal;
}

test('the panel and toolbar share real model effort levels, including on builds', async ({ page, baseURL }) => {
  const { calls } = await openChat(page, baseURL, ['~~~js\nfunction sum(a,b){return a+b;}\n~~~', 'OK'], 'gpt-oss-120b');
  const modal = await panel(page);
  const cloud = modal.getByRole('group', { name: 'Cloud AI effort' });
  await expect(cloud.getByRole('radio', { name: 'Default' })).toBeChecked();
  await expect(cloud.getByRole('radio', { name: 'Max' })).toHaveCount(0);
  await cloud.getByRole('radio', { name: 'Low' }).check();
  await modal.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('#nc-more')).toBeFocused();
  await expect(page.getByRole('button', { name: 'Effort Low' })).toBeVisible();
  await page.locator('#nc-more').click();
  await page.getByRole('button', { name: 'Build and verify', exact: true }).click();
  await page.getByRole('button', { name: 'Build performance', exact: true }).click();
  await expect(cloud.getByRole('radio', { name: 'Low' })).toBeChecked();
  await modal.getByRole('button', { name: 'Done' }).click();
  await send(page, 'Write sum(a,b).\nCheck: sum(2,5) => 7');
  await expect(page.locator('.nc-msg-assistant .nc-md')).toContainText('1/1 checks passed');
  expect(calls[0]).toMatchObject({ effort: 'low', model: 'gpt-oss-120b' });
  // Touch layouts collapse the toolbar after sending.
  await page.locator('#nc-input').click();
  await page.getByRole('button', { name: 'Effort Low' }).click();
  await page.getByRole('option', { name: 'High' }).click();
  await panel(page);
  await expect(cloud.getByRole('radio', { name: 'High' })).toBeChecked();
  await cloud.getByRole('radio', { name: 'Default' }).check();
  await modal.getByRole('button', { name: 'Done' }).click();
  await send(page, 'Acknowledge.');
  await expect(page.locator('.nc-msg-assistant .nc-md').last()).toHaveText('OK');
  expect(calls[1]).not.toHaveProperty('effort');
});

test('fixed effort models, desktop boundary, persistent build choices and no draft loss', async ({ page, baseURL }) => {
  const { calls } = await openChat(page, baseURL, ['OK']);
  await page.locator('#nc-input').fill('Keep this draft.');
  const modal = await panel(page);
  await expect(modal.getByRole('group', { name: 'Cloud AI effort' }).getByRole('radio')).toHaveCount(0);
  await expect(modal.getByRole('group', { name: 'Local AI performance' })).toContainText('LaForge desktop');
  const builds = modal.getByRole('group', { name: 'Build performance' });
  await expect(builds.getByRole('radio', { name: 'Balanced' })).toBeChecked();
  await builds.getByRole('radio', { name: 'Parallel' }).check();
  await expect(builds).toContainText('Up to 3 builds at once');
  await modal.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('#nc-input')).toHaveValue('Keep this draft.');
  expect(await page.evaluate(() => ComputeControls.buildLimit())).toBe(3);
  await panel(page);
  await builds.getByRole('radio', { name: 'Eco' }).check();
  await expect(builds).toContainText('One build at a time');
  if (await page.evaluate(() => matchMedia('(pointer:fine)').matches)) {
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await panel(page);
  }
  await modal.getByRole('button', { name: 'Done' }).click();
  await page.locator('#nc-input').fill('');
  await panel(page);
  await modal.getByRole('button', { name: /Change model/ }).click();
  await expect(page.locator('#nc-model .bp-cselect-trigger')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#nc-model .bp-cselect-menu')).toBeVisible();
  expect(calls).toHaveLength(0);
  await page.reload();
  await page.waitForFunction(() => !!window.ComputeControls);
  expect(await page.evaluate(() => ComputeControls.buildLimit())).toBe(1);
});
