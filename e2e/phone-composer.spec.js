import { test, expect } from './test.js';
import { SIZES, form } from './devices.js';

/**
 * NICE's prompt, as a phone's assistant and a desktop's have it. Pinned:
 *   - a phone or a tablet at rest: one pill, the plus, the text and the mic (and voice
 *     where it can be had) on one line inside it, no model,
 *   - one of those in use, and a desktop: the text over one row, the
 *     plus at its left and the model, the mic and the filled circle at its
 *     right,
 *   - the filled circle is voice while the box is empty and Send once
 *     something is typed,
 *   - the plus opens a menu over the box (Files, Web search, Research,
 *     Image, Connectors); a tool picked shuts it and shows as a chip beside
 *     the plus, and the chip turns it off; Escape shuts it; Files opens the
 *     file picker,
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
const voice = async (page) => (await page.locator('#nc-voice').count()) > 0;

async function noOutlines(page) {
  const outlined = await page.locator('#nc-prompt button').evaluateAll(bs => bs
    .filter(b => b.offsetParent && !b.closest('.nc-ctx-wrap') && getComputedStyle(b).borderTopColor !== 'rgba(0, 0, 0, 0)'
      && getComputedStyle(b).backgroundColor === 'rgba(0, 0, 0, 0)')
    .map(b => b.id || b.className));
  expect(outlined).toEqual([]);
}

// The text over one row: the plus at its left; the model, the mic and the
// last button at its right, in that order.
async function rowUnderText(page, last) {
  const text = await box(page, '#nc-input');
  const plus = await box(page, '#nc-more');
  const model = await box(page, '#nc-model-wrap');
  const end = await box(page, last);
  expect(text.y + text.height).toBeLessThanOrEqual(plus.y + 1);
  for (const b of [model, end]) expect(Math.abs(mid(b) - mid(plus))).toBeLessThanOrEqual(4);
  expect(plus.x).toBeLessThan(model.x);
  expect(model.x).toBeLessThan(end.x);
  expect(model.width).toBeGreaterThan(60);
}

// The menu: over the box, shut by a pick (which leaves a chip), by Escape
// and by Files (which opens the picker).
async function menu(page) {
  const plus = page.locator('#nc-more');
  const list = page.locator('#nc-menu');
  await expect(list).toBeHidden();
  await plus.click();
  await expect(plus).toHaveAttribute('aria-expanded', 'true');
  await expect(list).toBeVisible();
  await expect(list.locator('.nc-mitem-name')).toHaveText(['Files', 'Web search', 'Research', 'Image', 'Connectors']);
  // (A phone's pill opens up as the plus is pressed: read it once it has.)
  await expect.poll(async () => {
    const m = await box(page, '#nc-menu'), p = await box(page, '#nc-prompt');
    return m.y + m.height - p.y;
  }).toBeLessThanOrEqual(1);
  await page.locator('#nc-browse').click();
  await expect(list).toBeHidden();
  const chip = page.locator('#nc-on .nc-chip');
  await expect(chip).toBeVisible();
  expect(Math.abs(mid(await box(page, '#nc-on .nc-chip')) - mid(await box(page, '#nc-more')))).toBeLessThanOrEqual(4);
  await chip.click();
  await expect(chip).toHaveCount(0);
  await expect(page.locator('#nc-browse')).toHaveAttribute('aria-pressed', 'false');

  await plus.click();
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await plus.click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#nc-attach').click()]);
  expect(chooser.isMultiple()).toBe(true);
  await expect(list).toBeHidden();
}

for (const size of ['phone', 'tablet']) {
  test.describe(`the prompt on a ${size}`, () => {
    test.beforeEach(() => {
      test.skip(!!form() && form() !== size, `checks the ${size} layout`);
    });

    test('rests as one pill and opens up while it is used', async ({ page }) => {
      await open(page, size);
      await page.evaluate(() => document.activeElement?.blur());
      await expect(page.locator('#nc-prompt')).not.toHaveClass(/is-open/);
      const prompt = await box(page, '#nc-prompt');
      const row = ['#nc-more', '#nc-input'];
      if (await page.locator('#nc-mic').count()) row.push('#nc-mic');
      // Voice where it can be had; Send waits for something to send.
      if (await voice(page)) row.push('#nc-voice');
      await expect(page.locator('#nc-send')).toBeHidden();
      const plus = await box(page, '#nc-more');
      let x = 0;
      for (const sel of row) {
        await expect(page.locator(sel)).toBeVisible();
        const b = await box(page, sel);
        expect(Math.abs(mid(b) - mid(plus)), `${sel} is on the plus's line`).toBeLessThanOrEqual(4);
        expect(b.x, `${sel} comes after the one before`).toBeGreaterThanOrEqual(x);
        expect(b.x + b.width, `${sel} ends inside the box`).toBeLessThanOrEqual(prompt.x + prompt.width + 0.5);
        x = b.x + b.width - 1;
      }
      await expect(page.locator('#nc-model-wrap')).toBeHidden();
      await noOutlines(page);

      // In use: the text over the row, the model's pill after the plus.
      await page.locator('#nc-input').fill('What is the tallest mountain in the Alps?');
      await expect(page.locator('#nc-prompt')).toHaveClass(/is-open/);
      await rowUnderText(page, '#nc-send');
      if (await voice(page)) await expect(page.locator('#nc-voice')).toBeHidden();
      // Emptied and left: a pill again.
      await page.locator('#nc-input').fill('');
      await page.evaluate(() => document.activeElement?.blur());
      await expect(page.locator('#nc-prompt')).not.toHaveClass(/is-open/);
    });

    test('opens the plus\'s menu over the box', async ({ page }) => {
      await open(page, size);
      await menu(page);
    });
  });
}

test('puts the text over one quiet row on a desktop, the tools in the plus\'s menu', async ({ page }) => {
  test.skip(!!form() && form() !== 'desktop', 'checks the desktop layout');
  await open(page, 'desktop');
  const empty = (await voice(page)) ? '#nc-voice' : '#nc-send';
  await rowUnderText(page, empty);
  if (empty === '#nc-voice') await expect(page.locator('#nc-send')).toBeHidden();
  await noOutlines(page);
  await page.locator('#nc-input').fill('Hello');
  await rowUnderText(page, '#nc-send');
  await page.locator('#nc-input').fill('');
  await menu(page);
});
