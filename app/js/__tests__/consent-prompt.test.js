import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

loadModule('lib/consent-prompt.js');

const account = 'person-a';
const user = { id: account, training_consent: true };
const find = selector => document.querySelector(selector);
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const click = async (selector = '.nice1-next') => { find(selector).click(); await settle(); };
const product = (items = []) => ({ data: { version: 'product-v1', items } });
const legacy = (consent, items = []) => ({ data: { version: 'nice1-v1', paused: true, enabled: false, has_consent: consent, items } });
const rating = { id: 'rating', rating: 'up', outcome: 'yes', reason: null, created_at: '2026-12-30T12:34:56Z' };
const old = { id: 'receipt', rating: 'down', example: true, created_at: rating.created_at };
let rpc;
const request = (action, payload = {}, prior = false) => [
  prior ? 'nice1_feedback' : 'product_feedback', {
    p_user_id: account, p_action: action, p_version: prior ? 'nice1-v1' : 'product-v1', p_payload: payload,
  },
];
const last = () => rpc.mock.calls.at(-1)[1].p_payload;
const settings = async () => {
  ConsentPrompt.mount(find('section'), account);
  await settle();
};
function start(overrides = {}) {
  ConsentPrompt.feedback({ userId: account, rating: 'down', ...overrides }, find('#trigger'));
}

beforeEach(() => {
  document.body.innerHTML = '<section><h3 tabindex="-1">Privacy</h3>' +
    '<div class="settings-row"><span id="product-status"></span><button id="product-manage" hidden></button><button id="product-clear" hidden></button></div>' +
    '<div class="settings-row" hidden><span id="nice1-status"></span><button id="nice1-manage" hidden></button><button id="nice1-withdraw" hidden></button></div>' +
    '</section><button id="trigger"></button>';
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  State.set('user', user);
  rpc = vi.fn(async (name, { p_action, p_payload }) => {
    if (name === 'nice1_feedback') return legacy(false);
    return p_action === 'submit' ? product([{ ...rating, ...p_payload }]) : product();
  });
  SB.client = { rpc };
});
afterEach(() => {
  State.set('user', null);
  SB.client = null;
  document.body.replaceChildren();
});

it('never opens a training prompt or reads consent to send a rating, even with a legacy opt-in', async () => {
  start({ question: 'Private prompt', model: 'Private model', correction: 'Private correction', reply: 'Private answer' });
  expect(find('dialog input, dialog textarea, dialog [contenteditable]')).toBeNull();
  expect(find('dialog').textContent).not.toMatch(/Private|NICE-1/);
  expect(document.activeElement).toBe(find('h2'));
  await click();
  expect(find('dialog').textContent).not.toMatch(/Private|NICE-1/);
  expect(find('dialog').textContent).toMatch(/No chat text.*never for model training/);
  expect(rpc).not.toHaveBeenCalled();
  await click();
  expect(rpc.mock.calls).toEqual([request('submit', { id: expect.any(String), rating: 'down', outcome: 'unknown' })]);
  expect(find('h2').textContent).toBe('Feedback sent');
  await click();
  expect(document.activeElement).toBe(find('#trigger'));
  expect(localStorage.length).toBe(0);
});

it('sends only the reviewed fixed choices and lets the user remove a reason', async () => {
  start({ rating: 'up' });
  find('#nice1-outcome').value = 'partly';
  find('#nice1-reason').value = 'clarity';
  await click();
  expect(find('dl').textContent).toContain('Clarity');
  await click('.nice1-back');
  expect(find('#nice1-outcome').value).toBe('partly');
  expect(find('#nice1-reason').value).toBe('clarity');
  find('#nice1-reason').value = '';
  await click();
  expect(find('dl').textContent).not.toContain('Reason');
  expect(rpc).not.toHaveBeenCalled();
  await click();
  expect(last()).toEqual({ id: expect.any(String), rating: 'up', outcome: 'partly' });
});

it.each(['accuracy', 'instructions', 'clarity', 'other'])('allows the optional reason %s', async reason => {
  start();
  find('#nice1-reason').value = reason;
  find('#nice1-outcome').value = 'no';
  await click();
  await click();
  expect(last()).toEqual({ id: expect.any(String), rating: 'down', outcome: 'no', reason });
});

it.each(['#nice1-outcome', '#nice1-reason'])('rejects unexpected values injected into %s', async selector => {
  start();
  find(selector).add(new Option('other', 'unexpected', true, true));
  await click();
  expect(find('[role=alert]').textContent).toContain('selections');
  expect(rpc).not.toHaveBeenCalled();
});

it('cancels on Escape or navigation, restores focus and stores no drafts', async () => {
  start();
  find('#nice1-outcome').value = 'partly';
  await click();
  find('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
  expect(document.activeElement).toBe(find('#trigger'));
  expect(find('dialog')).toBeNull();
  start();
  expect(find('#nice1-outcome').value).toBe('unknown');
  window.dispatchEvent(new Event('hashchange'));
  expect(find('dialog')).toBeNull();
  expect(rpc).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
});

it('rejects stale, anonymous, signed-out and unrecognized inputs before making a request', async () => {
  start({ userId: 'different-account' });
  start({ rating: 'invalid' });
  State.set('user', { ...user, is_anonymous: true });
  start();
  await settings();
  expect(find('section').hidden).toBe(true);
  State.set('user', null);
  start();
  expect(find('dialog')).toBeNull();
  expect(rpc).not.toHaveBeenCalled();
});

it('discards an outstanding response on account change', async () => {
  let finish;
  rpc.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  start();
  await click();
  find('.nice1-next').click();
  State.set('user', { id: 'other' });
  finish(product([{ ...rating, id: last().id }]));
  await settle();
  expect(find('dialog')).toBeNull();
  expect(rpc).toHaveBeenCalledTimes(1);
});

it('does not send twice or allow the review to change during a submission', async () => {
  start();
  await click();
  let finish;
  rpc.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  find('.nice1-next').click();
  find('.nice1-next').click();
  find('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
  expect(find('.nice1-back').disabled).toBe(true);
  expect(rpc).toHaveBeenCalledTimes(1);
  finish(product([{ ...rating, id: last().id }]));
  await settle();
  expect(find('h2').textContent).toBe('Feedback sent');
});

it('retries only on request with the same ID and requires a matching receipt', async () => {
  start();
  await click();
  rpc.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(product([rating]));
  await click();
  const payload = last();
  expect(find('[role=alert]').textContent).toContain('try again');
  await click();
  expect(find('[role=alert]').textContent).toContain('try again');
  await click();
  expect(find('h2').textContent).toBe('Feedback sent');
  expect(rpc.mock.calls).toEqual(Array(3).fill(request('submit', payload)));
});

it.each([
  ['product_auth_required', 'Sign in'],
  ['product_limit_reached', '100 ratings'],
  ['product_invalid_payload', 'selections'],
  ['product_id_conflict', 'previous rating'],
  ['product_version_changed', 'Update LaForge'],
  ['unexpected private detail', 'Couldn’t confirm'],
])('handles %s without reporting success or falling back to training', async (message, expected) => {
  rpc.mockResolvedValueOnce({ error: { message } });
  start();
  await click();
  await click();
  expect(find('[role=alert]').textContent).toContain(expected);
  expect(find('dialog').textContent).not.toContain(message);
  expect(rpc.mock.calls).toEqual([request('submit', last())]);
});

it('checks status independently and hides old controls when there are no past contributions', async () => {
  await settings();
  expect(find('#nice1-status').closest('.settings-row').hidden).toBe(true);
  expect(find('#product-status').textContent).toBe('No ratings yet');
  expect(find('#product-clear').hidden).toBe(true);
  expect(rpc.mock.calls).toEqual([request('status'), request('status', {}, true)]);
});

it('supports rating management if the legacy endpoint is stale, retrying only its status', async () => {
  rpc.mockResolvedValueOnce(product([rating])).mockResolvedValueOnce({ data: { version: 'nice1-v1', enabled: true, items: [] } });
  await settings();
  expect(find('#product-status').textContent).toBe('1 rating');
  expect(find('#nice1-manage').textContent).toBe('Retry');
  expect(find('#nice1-withdraw').hidden).toBe(true);
  await click('#nice1-manage');
  expect(find('#nice1-manage').hidden).toBe(true);
  expect(rpc.mock.calls.at(-1)).toEqual(request('status', {}, true));
});

it('deletes only a selected rating after confirmation, leaving past contributions alone', async () => {
  rpc.mockResolvedValueOnce(product([rating])).mockResolvedValueOnce(legacy(true, [old])).mockResolvedValueOnce(product([rating]));
  await settings();
  await click('#product-manage');
  await click('li button');
  await click('.nice1-back');
  expect(rpc.mock.calls).toEqual([request('status'), request('status', {}, true), request('status')]);
  await click('li button');
  await click();
  expect(rpc.mock.calls.at(-1)).toEqual(request('delete', { id: rating.id }));
  expect(find('#product-manage').hidden).toBe(true);
  expect(find('#nice1-status').textContent).toBe('1 contribution');
  await click();
  expect(document.activeElement).toBe(find('h3'));
});

it('requires confirmation to clear ratings', async () => {
  rpc.mockResolvedValueOnce(product([rating]));
  await settings();
  await click('#product-clear');
  await click('.nice1-back');
  expect(rpc).toHaveBeenCalledTimes(2);
  await click('#product-clear');
  await click();
  expect(rpc.mock.calls.at(-1)).toEqual(request('clear'));
  expect(find('#product-status').textContent).toBe('No ratings yet');
});

it('keeps previous contributions removable even when ratings are unavailable', async () => {
  rpc.mockRejectedValueOnce(new Error('private detail')).mockResolvedValueOnce(legacy(true, [old]))
    .mockResolvedValueOnce(legacy(true, [old])).mockResolvedValueOnce(legacy(true));
  await settings();
  expect(find('#product-manage').textContent).toBe('Retry');
  expect(find('section').textContent).not.toContain('private detail');
  await click('#nice1-manage');
  expect(find('li').textContent).toContain('Unhelpful with example');
  await click('li button');
  await click();
  expect(rpc.mock.calls.at(-1)).toEqual(request('delete', { id: old.id }, true));
  expect(find('#nice1-manage').hidden).toBe(true);
  expect(find('#nice1-withdraw').hidden).toBe(false);
});

it('withdraws prior consent only after confirmation and leaves ratings intact', async () => {
  rpc.mockResolvedValueOnce(product([rating])).mockResolvedValueOnce(legacy(true))
    .mockRejectedValueOnce(new Error('offline'));
  await settings();
  await click('#nice1-withdraw');
  await click();
  expect(find('#nice1-withdraw').hidden).toBe(false);
  expect(find('[role=alert]').textContent).toContain('try again');
  await click();
  expect(rpc.mock.calls.at(-1)).toEqual(request('disable', {}, true));
  expect(find('#nice1-status').closest('.settings-row').hidden).toBe(true);
  expect(find('#product-status').textContent).toBe('1 rating');
});
