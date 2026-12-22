import { test, expect } from '@playwright/test';
import { SIZES, form } from './devices.js';

/**
 * NICE's prompt, the same at every size: bare icons, no outlines, a plus
 * that opens a tray of named chips (Files and the tools), Send a filled
 * circle in the mic's place once there is something to send. Pinned:
 *   - a phone: the plus, the text, the model and the mic (or Send, where
 *     the browser can't dictate) on one row, inside the box; a message
 *     past one line takes the box's width, over the buttons,
 *   - a tablet or a desktop: the text on top, the plus, the model and the
 *     mic on a row under it; a tool that is on shows as a chip beside the
 *     plus with the tray shut,
 *   - everywhere: the tray opens below the row and shuts again (also with
 *     Escape), Files opens the file picker, and a phone's plus carries a
 *     dot while a tool is on and the tray is shut,
 *   - no button in the prompt is outlined (the context ring is a ring).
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
const action = async (page) => (await page.locator('#nc-mic').count()) ? '#nc-mic' : '#nc-send';

// The tray: shut, opened with the plus below the row, Web turned on, shut
// with Escape; Files opens the picker.
async function tray(page) {
  const plus = page.locator('#nc-more');
  await expect(plus).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#nc-attach')).toBeHidden();
  await expect(page.locator('#nc-browse')).toBeHidden();
  await plus.click();
  await expect(plus).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#nc-attach')).toBeVisible();
  await expect(page.locator('#nc-browse')).toContainText('Web');
  expect((await box(page, '#nc-attach')).y).toBeGreaterThan(mid(await box(page, '#nc-more')) + 10);
  await page.locator('#nc-browse').click();
  await expect(page.locator('#nc-browse')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#nc-browse').press('Escape');
  await expect(plus).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#nc-attach')).toBeHidden();
  // Files: the tray shuts and the picker opens.
  await plus.click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#nc-attach').click()]);
  expect(chooser.isMultiple()).toBe(true);
  await expect(plus).toHaveAttribute('aria-expanded', 'false');
}

async function noOutlines(page) {
  const outlined = await page.locator('#nc-prompt button').evaluateAll(bs => bs
    .filter(b => b.offsetParent && !b.closest('.nc-tools, .nc-ctx-wrap') && getComputedStyle(b).borderTopColor !== 'rgba(0, 0, 0, 0)'
      && getComputedStyle(b).backgroundColor === 'rgba(0, 0, 0, 0)')
    .map(b => b.id || b.className));
  expect(outlined).toEqual([]);
}

test.describe('the prompt on a phone', () => {
  test.beforeEach(() => {
    test.skip(!!form() && form() !== 'phone', 'checks the phone layout');
  });

  test('is one row, with Files and the tools in a tray behind the plus', async ({ page }) => {
    await open(page, 'phone');
    const last = await action(page);
    if (last === '#nc-mic') await expect(page.locator('#nc-send')).toBeHidden();
    const prompt = await box(page, '#nc-prompt');
    const row = [];
    for (const sel of ['#nc-more', '#nc-input', '#nc-model-wrap', last]) {
      await expect(page.locator(sel)).toBeVisible();
      row.push([sel, await box(page, sel)]);
    }
    const line = mid(row[0][1]);
    for (const [sel, b] of row) {
      expect(Math.abs(mid(b) - line), `${sel} is on the plus's line`).toBeLessThanOrEqual(4);
      expect(b.x, `${sel} starts inside the box`).toBeGreaterThanOrEqual(prompt.x);
      expect(b.x + b.width, `${sel} ends inside the box`).toBeLessThanOrEqual(prompt.x + prompt.width + 0.5);
    }
    // Left to right: plus, text, model, mic.
    for (let i = 1; i < row.length; i++) expect(row[i][1].x).toBeGreaterThan(row[i - 1][1].x);
    // The model's name shows, cut short if it must be, never squeezed out.
    expect((await box(page, '#nc-model-wrap')).width).toBeGreaterThan(60);
    await noOutlines(page);

    await tray(page);
    // Web is on and the tray is shut: a dot on the plus, no chip in the row.
    await expect(page.locator('#nc-browse')).toBeHidden();
    const dot = await page.locator('#nc-more').evaluate(el => getComputedStyle(el, '::after').content);
    expect(dot).not.toBe('none');
  });

  test('puts Send in the mic\'s place, and gives a long message the width', async ({ page }) => {
    await open(page, 'phone');
    const input = page.locator('#nc-input');
    await input.fill('Hi');
    await expect(page.locator('#nc-send')).toBeVisible();
    await expect(page.locator('#nc-mic')).toBeHidden();
    // One line: still one row.
    expect(Math.abs(mid(await box(page, '#nc-input')) - mid(await box(page, '#nc-more')))).toBeLessThanOrEqual(4);

    await input.fill('A longer question that runs past one line on a phone, so the text takes the whole width of the box');
    const prompt = await box(page, '#nc-prompt');
    const text = await box(page, '#nc-input');
    const plus = await box(page, '#nc-more');
    expect(text.width).toBeGreaterThan(prompt.width * 0.85);
    expect(text.y + text.height).toBeLessThanOrEqual(plus.y + 1);
    // The buttons share the row under it, Send at the right.
    const send = await box(page, '#nc-send');
    expect(Math.abs(mid(send) - mid(plus))).toBeLessThanOrEqual(4);
    expect(send.x).toBeGreaterThan(prompt.x + prompt.width * 0.8);

    // Emptied: one row again, the mic back.
    await input.fill('');
    expect(Math.abs(mid(await box(page, '#nc-input')) - mid(await box(page, '#nc-more')))).toBeLessThanOrEqual(4);
    if (await page.locator('#nc-mic').count()) await expect(page.locator('#nc-mic')).toBeVisible();
  });
});

for (const size of ['tablet', 'desktop']) {
  test(`puts the text over one quiet row on a ${size}, the tools in the plus's tray`, async ({ page }) => {
    test.skip(!!form() && form() !== size, `checks the ${size} layout`);
    await open(page, size);
    const text = await box(page, '#nc-input');
    const plus = await box(page, '#nc-more');
    const last = await box(page, await action(page));
    const model = await box(page, '#nc-model-wrap');
    expect(text.y + text.height).toBeLessThanOrEqual(plus.y + 1);
    for (const b of [last, model]) expect(Math.abs(mid(b) - mid(plus))).toBeLessThanOrEqual(4);
    expect(plus.x).toBeLessThan(model.x);
    expect(model.x).toBeLessThan(last.x);
    await noOutlines(page);

    await tray(page);
    // Web is on and the tray is shut: its chip sits beside the plus.
    const web = await box(page, '#nc-browse');
    expect(Math.abs(mid(web) - mid(await box(page, '#nc-more')))).toBeLessThanOrEqual(4);
    // A tap on the chip turns it off and takes it away.
    await page.locator('#nc-browse').click();
    await expect(page.locator('#nc-browse')).toBeHidden();
  });
}
