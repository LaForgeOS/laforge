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

// Match the RPC's return shape. Only the test can inspect the outgoing text.
async function fakeFeedback(page) {
  await page.evaluate(() => {
    const user = State.get('user');
    SB.auth.getSession = async () => ({ user, access_token: 'fixture' });
    let enabled = false;
    let items = [];
    window.feedbackWrites = [];
    SB.client.rpc = async (name, params) => {
      if (name !== 'nice1_feedback') return { error: { message: 'Offline' } };
      const { p_user_id, p_action, p_version, p_payload = {}, ...extra } = params;
      if (p_user_id !== user.id || p_version !== 'nice1-v1' || Object.keys(extra).length ||
          (p_action === 'status' && Object.keys(p_payload).length)) throw new Error('Bad feedback request');
      if (p_action !== 'status') window.feedbackWrites.push([p_action, structuredClone(p_payload)]);
      if (p_action === 'enable') enabled = true;
      if (p_action === 'disable') { enabled = false; items = []; }
      if (p_action === 'delete') items = items.filter(item => item.id !== p_payload.id);
      if (p_action === 'submit') {
        if (!enabled) throw new Error('Missing consent');
        const { id, rating, question } = p_payload;
        items = [{ id, rating, example: !!question, created_at: new Date().toISOString() }, ...items];
      }
      return { data: { version: p_version, enabled, items }, error: null };
    };
  });
  return () => page.evaluate(() => window.feedbackWrites);
}

async function checkDialog(page, dialog, name) {
  const fits = await dialog.evaluate(element => {
    const box = element.getBoundingClientRect();
    return box.left >= 0 && box.right <= innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1;
  });
  expect(fits).toBe(true);
  await page.screenshot({ path: test.info().outputPath(name + '.png') });
}

test('NICE-1 shares only reviewed feedback and lets the user delete one or withdraw all', async ({ page, baseURL }) => {
  const model = 'gemini-2-5-flash';
  const { calls } = await openChat(page, baseURL, ['A square has four sides.', 'A triangle has five sides.'], model);
  const chat = new URL(page.url()).hash;
  const writes = await fakeFeedback(page);
  const dialog = page.locator('dialog.nice1-dialog[open]');
  const button = name => dialog.getByRole('button', { name, exact: true });
  const toggle = page.locator('#set-training-consent');
  const switchLabel = page.locator('.settings-switch:has(#set-training-consent)');
  const status = page.locator('#set-privacy-section [role=status]');
  const settings = () => page.evaluate(() => Router.navigate('#/settings'));
  const enable = ['enable', {}];

  await settings();
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
  await expect(status).toHaveText('Off');
  await switchLabel.click();
  await button('Cancel').click();
  await expect(toggle).not.toBeChecked();
  expect(await writes()).toEqual([]);
  await switchLabel.click();
  await expect(dialog).toContainText('Help improve NICE-1?');
  await checkDialog(page, dialog, 'nice1-consent');
  await button('Turn on feedback').click();
  await expect(dialog).toBeHidden();
  await expect(toggle).toBeChecked();
  await expect(status).toHaveText('On · No feedback sent yet');
  await page.evaluate(hash => Router.navigate(hash), chat);

  // Asking a question, clicking the thumb and reviewing must not send it.
  const first = 'How many sides does a square have?';
  await send(page, first);
  await page.locator('.nc-msg-act[data-act="feedback-up"]').click();
  await expect(dialog.locator('#nice1-example')).not.toBeChecked();
  await expect(dialog.locator('#nice1-question')).toBeHidden();
  await button('Review feedback').click();
  await expect(dialog).not.toContainText(first);
  await expect(dialog).not.toContainText('A square has four sides.');
  expect(await writes()).toEqual([enable]);
  await button('Send feedback').click();
  await button('Done').click();
  const rating = ['submit', { id: expect.any(String), rating: 'up', outcome: 'unknown', model }];
  expect(await writes()).toEqual([enable, rating]);

  const original = 'For my draft, how many sides does a triangle have?';
  const edited = 'How many sides does a triangle have?';
  const correction = 'A triangle has three sides.';
  await send(page, original);
  await expect(page.locator('.nc-msg-assistant .nc-md').last()).toHaveText('A triangle has five sides.');
  await page.locator('.nc-msg-act[data-act="feedback-down"]').last().click();
  await dialog.locator('#nice1-outcome').selectOption('no');
  await dialog.locator('#nice1-reason').selectOption('accuracy');
  await dialog.locator('#nice1-example').check();
  await expect(dialog.locator('#nice1-question')).toHaveValue(original);
  await dialog.locator('#nice1-question').fill(edited);
  await dialog.locator('#nice1-correction').fill('Contact fixture@example.invalid');
  await button('Review feedback').click();
  await expect(dialog.getByRole('alert')).toContainText('Remove personal details');
  await expect(button('Send feedback')).toHaveCount(0);
  await dialog.locator('#nice1-correction').fill('Three.');
  await button('Review feedback').click();
  await button('Back').click();
  await expect(dialog.locator('#nice1-question')).toHaveValue(edited);
  await dialog.locator('#nice1-correction').fill(correction);
  await checkDialog(page, dialog, 'nice1-example');
  await button('Review feedback').click();
  await expect(dialog).toContainText(edited);
  await expect(dialog).toContainText(correction);
  await expect(dialog).not.toContainText('For my draft');
  await expect(dialog).not.toContainText('A triangle has five sides.');
  await checkDialog(page, dialog, 'nice1-review');
  expect(await writes()).toEqual([enable, rating]);
  await button('Send feedback').click();
  await button('Done').click();
  const example = ['submit', {
    id: expect.any(String), rating: 'down', outcome: 'no', reason: 'accuracy', model,
    question: edited, correction,
  }];
  const sent = await writes();
  expect(sent).toEqual([enable, rating, example]);
  expect(sent[1][1].id).not.toBe(sent[2][1].id);
  expect(calls).toHaveLength(2);

  await settings();
  await expect(status).toHaveText('2 contributions');
  await page.locator('#nice1-manage').click();
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await dialog.getByRole('button', { name: /^Delete Unhelpful with example/ }).click();
  await button('Delete feedback').click();
  await expect(dialog.getByRole('listitem')).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: /^Delete Helpful/ })).toBeVisible();
  const removed = [...sent, ['delete', { id: sent[2][1].id }]];
  expect(await writes()).toEqual(removed);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(status).toHaveText('1 contribution');
  await switchLabel.click();
  await button('Cancel').click();
  await expect(toggle).toBeChecked();
  expect(await writes()).toEqual(removed);
  await switchLabel.click();
  await button('Turn off and delete').click();
  await expect(dialog).toBeHidden();
  await expect(toggle).not.toBeChecked();
  await expect(status).toHaveText('Off');
  await expect(page.locator('#nice1-manage')).toBeHidden();
  expect(await writes()).toEqual([...removed, ['disable', {}]]);
});

test('a thumb needs consent and an account change discards the unsent review', async ({ page, baseURL }) => {
  await openChat(page, baseURL, ['There are eight days in a week.']);
  const writes = await fakeFeedback(page);
  const dialog = page.locator('dialog.nice1-dialog[open]');
  const thumb = page.getByRole('button', { name: 'Unhelpful reply', exact: true });
  await send(page, 'How many days are in a week?');
  await thumb.click();
  await expect(dialog).toContainText('Help improve NICE-1?');
  await expect(dialog.locator('#nice1-example')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(await writes()).toEqual([]);

  await thumb.click();
  await dialog.getByRole('button', { name: 'Turn on feedback' }).click();
  await dialog.locator('#nice1-example').check();
  const draft = 'A week has seven days.';
  await dialog.locator('#nice1-correction').fill(draft);
  await dialog.getByRole('button', { name: 'Review feedback' }).click();
  await expect(dialog).toContainText(draft);
  await page.evaluate(() => State.set('user', { id: 'other-user', email: 'other@example.invalid' }));
  await expect(page.locator('dialog.nice1-dialog')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(draft);
  expect(await writes()).toEqual([['enable', {}]]);
});

// Drive the real Supabase client to a local response double. A retry after
// a failed read or a missing grant must never issue another write by itself.
test('the database client sends only the approved fields and handles a withdrawn grant', async ({ page, baseURL }) => {
  await openChat(page, baseURL, ['A square has four sides.']);
  const requests = [];
  await page.route(/\/rest\/v1\/rpc\/nice1_feedback(?:\?|$)/, async route => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    expect(req.method()).toBe('POST');
    const body = req.postDataJSON();
    requests.push(body);
    if (body.p_action === 'status') return route.fulfill({ headers,
      json: { version: 'nice1-v1', enabled: true, items: [] } });
    return route.fulfill({ headers, status: 403, json: { code: '42501', message: 'nice1_consent_required' } });
  });
  await send(page, 'How many sides does a square have?');
  const thumb = page.getByRole('button', { name: 'Helpful reply', exact: true });
  await thumb.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Helpful reply' });
  await expect(dialog).toBeVisible();
  await dialog.getByText('Review feedback', { exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Review feedback' });
  await review.getByText('Send feedback', { exact: true }).click();
  await expect(review.getByRole('alert')).toContainText('Feedback is off');
  await page.keyboard.press('Escape');
  await expect(thumb).toBeFocused();
  const shared = { p_user_id: 'program-e2e', p_version: 'nice1-v1' };
  expect(requests).toEqual([
    { ...shared, p_action: 'status', p_payload: {} },
    { ...shared, p_action: 'submit', p_payload: {
      id: expect.any(String), outcome: 'unknown', rating: 'up', model: 'gemini-2-5-flash',
    } },
  ]);
});

test('feedback is keyboard accessible in the light and dark themes', async ({ page, baseURL }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openChat(page, baseURL, ['Four.', 'Four.']);
  for (const theme of ['nice', 'nice-dark']) {
    await setTheme(page, theme);
    const writes = await fakeFeedback(page);
    // Wait for the new answer. A previous thumb is still present while the
    // next reply streams, and focus should return to the one actually used.
    const thumbs = page.locator('[data-act="feedback-up"]');
    const index = await thumbs.count();
    await send(page, 'What is two plus two?');
    const thumb = thumbs.nth(index);
    await expect(thumb).toBeVisible();
    await thumb.press('Enter');
    const dialog = page.locator('.nice1-dialog');
    await expect(dialog).toContainText('Help improve NICE-1?');
    await expect(dialog.getByRole('heading')).toBeFocused();
    expect(await faults(page, theme + ' consent')).toEqual([]);
    await dialog.getByRole('button', { name: 'Turn on feedback' }).press('Enter');
    await dialog.locator('#nice1-example').press('Space');
    await expect(dialog.locator('#nice1-question')).toBeFocused();
    await dialog.locator('#nice1-correction').fill('Two plus two is four.');
    expect(await faults(page, theme + ' editor')).toEqual([]);
    await dialog.getByRole('button', { name: 'Review feedback' }).press('Enter');
    await expect(dialog).toContainText('Two plus two is four.');
    expect(await faults(page, theme + ' review')).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(thumb).toBeFocused();
    expect(await writes()).toEqual([['enable', {}]]);
  }
});
