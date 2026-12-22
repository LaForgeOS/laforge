import { test, expect } from '@playwright/test';
import { SIZES, form } from './devices.js';

/**
 * NICE's prompt on a phone: one row, as a phone's assistant has it. Pinned:
 *   - the plus, the chevron, the text, the model and the mic (or Send, where
 *     the browser can't dictate) on one line, inside the box,
 *   - the other tools folded away until the chevron opens them, on a row
 *     below, and a dot on the chevron when one of them is on,
 *   - Send in the mic's place once something is typed,
 *   - a message past one line takes the box's width, over the buttons,
 *   - on a desktop the toolbar is as it was: every tool showing, no chevron.
 */

test.beforeEach(async ({ page }) => {
  // Signed out: nothing goes to the server.
  await page.route(/supabase\.co\//, (route) => route.abort());
});

const open = async (page, size) => {
  if (!form()) await page.setViewportSize(SIZES[size].viewport);
  await page.goto('./');
  await page.locator('#nc-input').waitFor({ state: 'visible', timeout: 30000 });
};

const box = (page, sel) => page.locator(sel).first().boundingBox();
const mid = (b) => b.y + b.height / 2;

test.describe('the prompt on a phone', () => {
  test.beforeEach(() => {
    test.skip(!!form() && form() !== 'phone', 'checks the phone layout');
  });

  test('is one row, with the other tools behind the chevron', async ({ page }) => {
    await open(page, 'phone');
    const mic = await page.locator('#nc-mic').count() > 0;
    const action = mic ? '#nc-mic' : '#nc-send';
    if (mic) await expect(page.locator('#nc-send')).toBeHidden();
    const prompt = await box(page, '#nc-prompt');
    const row = [];
    for (const sel of ['#nc-add', '#nc-more', '#nc-input', '#nc-model-wrap', action]) {
      await expect(page.locator(sel)).toBeVisible();
      row.push([sel, await box(page, sel)]);
    }
    const line = mid(row[0][1]);
    for (const [sel, b] of row) {
      expect(Math.abs(mid(b) - line), `${sel} is on the plus's line`).toBeLessThanOrEqual(4);
      expect(b.x, `${sel} starts inside the box`).toBeGreaterThanOrEqual(prompt.x);
      expect(b.x + b.width, `${sel} ends inside the box`).toBeLessThanOrEqual(prompt.x + prompt.width + 0.5);
    }
    // Left to right: plus, chevron, text, model, mic.
    for (let i = 1; i < row.length; i++) expect(row[i][1].x).toBeGreaterThan(row[i - 1][1].x);
    // The model's name shows, cut short if it must be, never squeezed out.
    expect((await box(page, '#nc-model-wrap')).width).toBeGreaterThan(60);

    // The tools are folded away; the chevron opens them on a row below.
    const more = page.locator('#nc-more');
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#nc-browse')).toBeHidden();
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#nc-browse')).toBeVisible();
    await expect(page.locator('#nc-ctx-wrap')).toBeVisible();
    // (The box grows up from the foot of the screen, so the row moved.)
    expect((await box(page, '#nc-browse')).y).toBeGreaterThan(mid(await box(page, '#nc-add')) + 10);
    // A tool turned on, the row folded: the chevron carries a dot.
    await page.locator('#nc-browse').click();
    await expect(page.locator('#nc-browse')).toHaveAttribute('aria-pressed', 'true');
    await more.click();
    await expect(page.locator('#nc-browse')).toBeHidden();
    const dot = await more.evaluate(el => getComputedStyle(el, '::after').content);
    expect(dot).not.toBe('none');
  });

  test('puts Send in the mic\'s place, and gives a long message the width', async ({ page }) => {
    await open(page, 'phone');
    const input = page.locator('#nc-input');
    await input.fill('Hi');
    await expect(page.locator('#nc-send')).toBeVisible();
    await expect(page.locator('#nc-mic')).toBeHidden();
    // One line: still one row.
    expect(Math.abs(mid(await box(page, '#nc-input')) - mid(await box(page, '#nc-add')))).toBeLessThanOrEqual(4);

    await input.fill('A longer question that runs past one line on a phone, so the text takes the whole width of the box');
    const prompt = await box(page, '#nc-prompt');
    const text = await box(page, '#nc-input');
    const add = await box(page, '#nc-add');
    expect(text.width).toBeGreaterThan(prompt.width * 0.85);
    expect(text.y + text.height).toBeLessThanOrEqual(add.y + 1);
    // The buttons share the row under it, Send at the right.
    const send = await box(page, '#nc-send');
    expect(Math.abs(mid(send) - mid(add))).toBeLessThanOrEqual(4);
    expect(send.x).toBeGreaterThan(prompt.x + prompt.width * 0.8);

    // Emptied: one row again, the mic back.
    await input.fill('');
    expect(Math.abs(mid(await box(page, '#nc-input')) - mid(await box(page, '#nc-add')))).toBeLessThanOrEqual(4);
    if (await page.locator('#nc-mic').count()) await expect(page.locator('#nc-mic')).toBeVisible();
  });
});

test('keeps every tool in the toolbar on a desktop', async ({ page }) => {
  test.skip(!!form() && form() !== 'desktop', 'checks the desktop layout');
  await open(page, 'desktop');
  await expect(page.locator('#nc-more')).toBeHidden();
  await expect(page.locator('#nc-browse')).toBeVisible();
  await expect(page.locator('#nc-send')).toBeVisible();
  // The text above the toolbar, as before.
  expect((await box(page, '#nc-input')).y + 10).toBeLessThan((await box(page, '#nc-add')).y);
});
