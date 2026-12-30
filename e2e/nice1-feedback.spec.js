import { test, expect, setTheme, faults } from './test.js';
import { openChat, send } from './verification-chat.js';

// Only the local app can load. openChat also fulfills nice-ai requests in
// memory with fixture replies. No service workers or live sessions.
test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ context, baseURL }) => {
  const site = new URL(baseURL);
  expect(['localhost', '127.0.0.1', '[::1]']).toContain(site.hostname);
  await context.routeWebSocket(/.*/, socket => socket.close());
  await context.route('**/*', route => {
    const req = route.request();
    return new URL(req.url()).origin === site.origin && req.method() === 'GET'
      ? route.continue() : route.abort();
  });
});

const dialogFor = page => page.locator('dialog.nice1-dialog[open]');
const settings = page => page.evaluate(() => Router.navigate('#/settings'));
const button = (dialog, name) => dialog.getByRole('button', { name, exact: true });
const ratingId = expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

// On iPad the dialog's first Delete button can overlap Manage. Open with
// Enter so a quick click on Delete isn't caught by the double-tap guard.
async function openManager(page, name) {
  const manage = button(page, name);
  await expect(manage).toBeVisible();
  await manage.press('Enter');
}

// Use the real browser client. Inspect the requests *after* serialization,
// keeping product ratings and old contribution receipts in separate stores.
async function feedbackAPI(page, { ratings = [], legacy = [], rejectSubmit = false } = {}) {
  await page.evaluate(() => {
    const user = State.get('user');
    SB.auth.getSession = async () => ({ user, access_token: 'fixture' });
  });
  const writes = [];
  let consent = legacy.length > 0;
  await page.route(/\/rest\/v1\/rpc\/(product_feedback|nice1_feedback)(?:\?|$)/, async route => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    expect(req.method()).toBe('POST');
    const rpc = new URL(req.url()).pathname.split('/').pop();
    const product = rpc === 'product_feedback';
    const version = product ? 'product-v1' : 'nice1-v1';
    const body = req.postDataJSON();
    const { p_action: action, p_payload: payload } = body;
    expect(body).toEqual({ p_version: version, p_user_id: 'program-e2e',
      p_action: expect.any(String), p_payload: action === 'status' ? {} : expect.any(Object) });
    if (action !== 'status') writes.push([rpc, action, payload]);
    if (product) {
      expect(['status', 'submit', 'delete', 'clear']).toContain(action);
      if (action === 'submit') {
        if (rejectSubmit) return route.fulfill({ headers, status: 403,
          json: { code: '42501', message: 'product_auth_required' } });
        ratings = [{ reason: null, ...payload, created_at: new Date().toISOString() }, ...ratings];
      }
      if (action === 'delete') ratings = ratings.filter(item => item.id !== payload.id);
      if (action === 'clear') ratings = [];
      return route.fulfill({ headers, json: { version, items: ratings } });
    }
    expect(['status', 'delete', 'disable']).toContain(action);
    if (action === 'delete') legacy = legacy.filter(item => item.id !== payload.id);
    if (action === 'disable') { consent = false; legacy = []; }
    return route.fulfill({ headers,
      json: { version, paused: true, enabled: false, has_consent: consent, items: legacy } });
  });
  return writes;
}

async function checkDialog(page, dialog, name) {
  const fits = await dialog.evaluate(element => {
    const box = element.getBoundingClientRect();
    return box.left >= 0 && box.right <= innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1;
  });
  expect(fits).toBe(true);
  await page.screenshot({ path: test.info().outputPath(name + '.png') });
}

test('product feedback sends only reviewed ratings and lets the user delete one or all', async ({ page, baseURL }) => {
  const model = 'gemini-2-5-flash';
  const { calls } = await openChat(page, baseURL, ['A square has four sides.', 'A triangle has five sides.'], model);
  const writes = await feedbackAPI(page);
  const dialog = dialogFor(page);
  const click = name => button(dialog, name).click();

  const first = 'How many sides does a square have?';
  await send(page, first);
  await button(page, 'Helpful reply').click();
  await expect(dialog.locator('textarea, input, [contenteditable]')).toHaveCount(0);
  await expect(dialog).not.toContainText(first);
  await checkDialog(page, dialog, 'product-rating');
  await click('Review feedback');
  await expect(dialog).toContainText(/no chat text/i);
  await expect(dialog).toContainText(/never.*train/i);
  await expect(dialog).not.toContainText(first);
  await expect(dialog).not.toContainText('A square has four sides.');
  await expect(dialog).not.toContainText(model);
  expect(writes).toEqual([]);
  await click('Send feedback');
  await click('Done');
  const rating = ['product_feedback', 'submit', { id: ratingId, rating: 'up', outcome: 'unknown' }];
  expect(writes).toEqual([rating]);

  await send(page, 'How many sides does a triangle have?');
  await expect(page.locator('.nc-msg-assistant .nc-md').last()).toHaveText('A triangle has five sides.');
  await button(page, 'Unhelpful reply').nth(1).click();
  await dialog.locator('#nice1-outcome').selectOption('partly');
  await dialog.locator('#nice1-reason').selectOption('accuracy');
  await click('Review feedback');
  await click('Back');
  await expect(dialog.locator('#nice1-outcome')).toHaveValue('partly');
  await expect(dialog.locator('#nice1-reason')).toHaveValue('accuracy');
  await dialog.locator('#nice1-outcome').selectOption('no');
  await click('Review feedback');
  await expect(dialog).toContainText('Accuracy');
  await expect(dialog).toContainText('Unhelpful');
  await expect(dialog).not.toContainText('A triangle has five sides.');
  await checkDialog(page, dialog, 'product-review');
  expect(writes).toEqual([rating]);
  await click('Send feedback');
  await click('Done');
  const detailed = ['product_feedback', 'submit', {
    id: ratingId, rating: 'down', outcome: 'no', reason: 'accuracy',
  }];
  expect(writes).toEqual([rating, detailed]);
  expect(writes[0][2].id).not.toBe(writes[1][2].id);
  expect(calls).toHaveLength(2);

  await settings(page);
  const status = page.locator('#product-status');
  await expect(status).toHaveText('2 ratings');
  await expect(page.locator('#set-training-consent')).toHaveCount(0);
  await expect(page.locator('#nice1-manage')).toBeHidden();
  await openManager(page, 'Manage ratings');
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await dialog.getByRole('button', { name: /^Delete Unhelpful/ }).click();
  await click('Delete rating');
  await expect(dialog.getByRole('listitem')).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: /^Delete Helpful/ })).toBeVisible();
  const removed = [rating, detailed, ['product_feedback', 'delete', { id: writes[1][2].id }]];
  expect(writes).toEqual(removed);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(status).toHaveText('1 rating');
  await page.locator('#product-clear').click();
  await click('Cancel');
  expect(writes).toEqual(removed);
  await page.locator('#product-clear').click();
  await click('Delete all ratings');
  await expect(status).toHaveText('No ratings yet');
  await expect(page.locator('#product-manage')).toBeHidden();
  expect(writes).toEqual([...removed, ['product_feedback', 'clear', {}]]);
});

test('prior NICE-1 receipts can be removed and consent withdrawn without touching ratings', async ({ page, baseURL }) => {
  await openChat(page, baseURL, []);
  const created_at = '2026-12-30T12:00:00Z';
  const writes = await feedbackAPI(page, {
    ratings: [{ id: 'product', rating: 'up', outcome: 'yes', reason: null, created_at }],
    legacy: [
      { id: 'old-1', rating: 'up', example: true, created_at },
      { id: 'old-2', rating: 'down', example: false, created_at },
    ],
  });
  const dialog = dialogFor(page);
  await settings(page);
  await expect(page.locator('#product-status')).toHaveText('1 rating');
  await expect(page.locator('#set-training-consent')).toHaveCount(0);
  await openManager(page, 'Manage contributions');
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await dialog.getByRole('button', { name: /^Delete Helpful/ }).click();
  await button(dialog, 'Delete contribution').click();
  await expect(dialog.getByRole('listitem')).toHaveCount(1);
  await button(dialog, 'Done').click();
  await page.locator('#nice1-withdraw').click();
  await button(dialog, 'Cancel').click();
  expect(writes).toEqual([['nice1_feedback', 'delete', { id: 'old-1' }]]);
  await page.locator('#nice1-withdraw').click();
  await button(dialog, 'Withdraw and delete').click();
  await expect(page.locator('#nice1-withdraw')).toBeHidden();
  await expect(page.locator('#nice1-manage')).toBeHidden();
  await expect(page.locator('#product-status')).toHaveText('1 rating');
  expect(writes).toEqual([['nice1_feedback', 'delete', { id: 'old-1' }], ['nice1_feedback', 'disable', {}]]);
});

test('canceling or changing accounts discards the unsent rating', async ({ page, baseURL }) => {
  await openChat(page, baseURL, ['There are eight days in a week.']);
  const writes = await feedbackAPI(page);
  const dialog = dialogFor(page);
  const thumb = button(page, 'Unhelpful reply');
  await send(page, 'How many days are in a week?');
  await thumb.click();
  await button(dialog, 'Cancel').click();
  await expect(dialog).toBeHidden();
  expect(writes).toEqual([]);

  await thumb.click();
  await dialog.locator('#nice1-reason').selectOption('accuracy');
  await button(dialog, 'Review feedback').click();
  await expect(dialog).toContainText('Accuracy');
  await page.evaluate(() => State.set('user', { id: 'other-user', email: 'other@example.invalid' }));
  await expect(dialog).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('a rejected product rating never falls back to training or retries itself', async ({ page, baseURL }) => {
  await openChat(page, baseURL, ['A square has four sides.']);
  const writes = await feedbackAPI(page, { rejectSubmit: true });
  await send(page, 'How many sides does a square have?');
  const thumb = button(page, 'Helpful reply');
  await thumb.press('Enter');
  const dialog = dialogFor(page);
  await button(dialog, 'Review feedback').click();
  await button(dialog, 'Send feedback').click();
  await expect(dialog.getByRole('alert')).toContainText(/sign in/i);
  await page.keyboard.press('Escape');
  await expect(thumb).toBeFocused();
  expect(writes).toEqual([['product_feedback', 'submit', { id: ratingId, rating: 'up', outcome: 'unknown' }]]);
});

test('feedback is keyboard accessible in the light and dark themes', async ({ page, baseURL }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openChat(page, baseURL, ['Four.', 'Four.']);
  const writes = await feedbackAPI(page);
  for (const theme of ['nice', 'nice-dark']) {
    await setTheme(page, theme);
    // Wait for the new answer. A previous thumb is still present while the
    // next reply streams, and focus should return to the one actually used.
    const thumbs = page.locator('[data-act="feedback-up"]');
    const index = await thumbs.count();
    await send(page, 'What is two plus two?');
    const thumb = thumbs.nth(index);
    await expect(thumb).toBeVisible();
    await thumb.press('Enter');
    const dialog = dialogFor(page);
    await expect(dialog.getByRole('heading')).toBeFocused();
    expect(await faults(page, theme + ' editor')).toEqual([]);
    await button(dialog, 'Review feedback').press('Enter');
    await expect(dialog.getByRole('heading')).toBeFocused();
    expect(await faults(page, theme + ' review')).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(thumb).toBeFocused();
    expect(writes).toEqual([]);
  }
});
