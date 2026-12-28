import { test, expect } from './test.js';
import { openChat, send } from './verification-chat.js';

// Only the model is scripted. The chat, code frame, worker and comparison
// against the original examples all run in the browser.
const examples = 'Write add(a,b)\nCheck: add(1,2) => 3\nCheck: add(2,3) => 5';
const js = expression => '```js\nfunction add(a, b) { return ' + expression + '; }\n```';
const broken = js('a - b');
const fixed = js('a + b');

async function build(page, prompt) {
  await page.getByRole('button', { name: /^Add files and tools/ }).click();
  await page.getByRole('button', { name: 'Build and verify', exact: true }).click();
  await send(page, prompt);
}

test('repairs code against the supplied checks and returns to ordinary chat', async ({ page, baseURL }) => {
  const { calls, messages } = await openChat(page, baseURL, [broken, fixed, 'An addition function.']);
  await build(page, examples);
  const reply = page.locator('.nc-msg-assistant .nc-md');
  await expect(reply).toContainText('2/2 checks passed');
  await expect(reply).toContainText('1 repair');
  await expect(reply.locator('.nc-code pre code')).toContainText('return a + b;');
  await expect(reply.locator('pre code').last()).toContainText('PASS  add(1, 2) → 3');
  await expect(reply).not.toContainText('return a - b;');
  expect(calls).toHaveLength(2);
  for (const call of calls) {
    expect(call.tools || []).toEqual([]);
    expect(call.web_search).toBeFalsy();
    expect(call.billing_step_id).toBeTruthy();
  }
  expect(calls[0].billing_step_id).not.toBe(calls[1].billing_step_id);
  const saved = await messages();
  expect(saved.map(m => m.role)).toEqual(['user', 'assistant']);
  expect(saved[1]).toMatchObject({ tokensIn: 200, tokensOut: 40, costMicros: 0 });

  await send(page, 'What did you write?');
  await expect(reply.last()).toHaveText('An addition function.');
  expect(calls).toHaveLength(3);
  expect(JSON.stringify(calls[2].messages)).not.toContain('return a - b;');
});

test('plans three distinct examples before writing code from plain language', async ({ page, baseURL }) => {
  const plan = JSON.stringify({ name: 'add', tests: [
    { args: [1, 2], expected: 3 }, { args: [-3, 1], expected: -2 }, { args: [0, 0], expected: 0 },
  ] });
  const { calls } = await openChat(page, baseURL, [plan, fixed], 'gemma-4-31b');
  await build(page, 'Write a JavaScript function named add that sums two numbers.');
  const reply = page.locator('.nc-msg-assistant .nc-md');
  await expect(reply).toContainText('3/3 checks passed');
  await expect(reply.locator('.nc-code pre code')).toContainText('return a + b;');
  expect(calls.map(c => c.model)).toEqual(['gemma-4-31b', 'gemma-4-31b']);
});

test('reports partial success after two unsuccessful repairs', async ({ page, baseURL }) => {
  const { calls } = await openChat(page, baseURL, [broken, js('a * b'), js('a * b + 1')]);
  await build(page, examples);
  const reply = page.locator('.nc-msg-assistant .nc-md');
  await expect(reply).toContainText('Verification failed');
  await expect(reply).toContainText('1/2 checks passed');
  await expect(reply).toContainText('2 repairs');
  expect(calls).toHaveLength(3);
});

test('a repair that lands after Stop cannot publish a verified reply', async ({ page, baseURL }) => {
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  const { calls, messages } = await openChat(page, baseURL, [broken, delayed, 'Ready.']);
  try {
    await build(page, examples);
    await expect.poll(() => calls.length).toBe(2);
    await page.locator('#nc-stop').press('Enter');
    await expect(page.locator('.nc-msg-assistant .nc-note')).toContainText('Stopped');
  } finally {
    release(fixed);
  }
  await send(page, 'Are you ready?');
  await expect(page.locator('.nc-msg-assistant').last().locator('.nc-md')).toHaveText('Ready.');
  expect((await messages())[1]).toMatchObject({ status: 'stopped', text: '' });
  expect(calls).toHaveLength(3);
});

test('editing invalidates a pass and Check & fix prepares the same checks without sending', async ({ page, baseURL }) => {
  const { calls } = await openChat(page, baseURL, [fixed]);
  await build(page, examples + '\n' + fixed);
  const reply = page.locator('.nc-msg-assistant .nc-md');
  await expect(reply).toContainText('Local run only');
  expect(calls).toHaveLength(0);

  await reply.locator('[data-act="artifact"]').click();
  await page.locator('#nc-artifact-edit').fill('function add(a, b) { return a - b; }');
  await page.locator('[data-act="artifact-save"]').click();
  await page.locator('[data-act="artifact-close"]').click();
  await expect(reply).toContainText('This version has not been checked');
  await expect(reply).not.toContainText('checks passed');
  await reply.getByRole('button', { name: 'Check & fix' }).click();
  await expect(page.locator('#nc-input')).toHaveValue(/return a - b;[\s\S]*Check: add\(1, 2\) => 3\nCheck: add\(2, 3\) => 5/);
  expect(calls).toHaveLength(0);
  await page.locator('#nc-send').press('Enter');
  await expect(reply.last()).toContainText('2/2 checks passed');
  await expect(reply.last()).toContainText('1 repair');
  expect(calls).toHaveLength(1);
});
