import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

loadModule('lib/consent-prompt.js');

const account = 'person-a';
const model = 'gemini-2-5-flash';
const version = 'nice1-v1';
const find = selector => document.querySelector(selector);
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const click = async (selector = '.nice1-next') => { find(selector).click(); await settle(); };
const result = (enabled, items = []) => ({ data: { enabled, version, items } });
const item = { id: 'receipt', rating: 'up', created_at: '2026-12-30T12:34:56Z', example: false };
const user = { id: account, training_consent: true };
let rpc;
const actions = () => rpc.mock.calls.map(([,params]) => params.p_action);
const last = () => rpc.mock.calls.at(-1)[1].p_payload;
const settings = async () => {
  ConsentPrompt.mount(find('section'), account);
  await settle();
};
async function start(overrides = {}) {
  ConsentPrompt.feedback({ userId: account, rating: 'down', model, question: 'My question',
    reply: 'Never send this reply', history: ['Earlier message'], ...overrides }, find('#trigger'));
  await settle();
}

beforeEach(() => {
  document.body.innerHTML = '<section><input type="checkbox" id="set-training-consent" disabled>' +
    '<button id="nice1-manage" hidden></button><span role="status"></span></section><button id="trigger"></button>';
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  State.set('user', user);
  rpc = vi.fn().mockResolvedValue(result(true));
  SB.client = { rpc };
});
afterEach(() => {
  State.set('user', null);
  SB.client = null;
  document.body.replaceChildren();
});

it('keeps old training opt-ins off and does not write on render, open or cancel', async () => {
  rpc.mockResolvedValue(result(false));
  await settings();
  const toggle = find('#set-training-consent');
  expect(toggle.checked).toBe(false);
  expect(toggle.disabled).toBe(false);
  await click('#set-training-consent');
  expect(toggle.checked).toBe(false);
  expect(find('dialog').textContent).toContain('evaluate and train');
  await click('.nice1-back');
  expect(find('dialog')).toBeNull();
  expect(document.activeElement).toBe(toggle);
  expect(rpc.mock.calls).toEqual([['nice1_feedback', {
    p_user_id: account, p_action: 'status', p_version: version, p_payload: {},
  }]]);
  expect(localStorage.length).toBe(0);
});

it('fails closed when status is unavailable and retries a read without changing the setting', async () => {
  rpc.mockRejectedValueOnce(new Error('private backend detail'));
  await settings();
  expect(find('#set-training-consent').disabled).toBe(true);
  expect(find('section').textContent).not.toContain('private backend detail');
  expect(find('#nice1-manage').textContent).toBe('Retry');
  await click('#nice1-manage');
  expect(find('#set-training-consent').checked).toBe(true);
  expect(actions()).toEqual(['status','status']);
});

it('does not grant consent on an unconfirmed change or a stale server version', async () => {
  rpc.mockResolvedValueOnce(result(false)).mockResolvedValueOnce({ data: { enabled: true, version: 'old', items: [] } });
  await settings();
  await click('#set-training-consent');
  await click();
  expect(find('[role=alert]').textContent).toContain('Update LaForge');
  expect(find('#set-training-consent').checked).toBe(false);
  expect(actions()).toEqual(['status','enable']);
});

it('requires a separate grant before opening the editor and never submits from opt-in', async () => {
  rpc.mockResolvedValueOnce(result(false));
  await start();
  expect(find('#nice1-example')).toBeNull();
  await click();
  expect(find('#nice1-example').checked).toBe(false);
  expect(find('#nice1-question').value).toBe('');
  await click('.nice1-back');
  expect(actions()).toEqual(['status','enable']);
  expect(last()).toEqual({});
});

it('sends a rating with no message, response or other context and retries using the same ID', async () => {
  await start();
  await click();
  expect(find('dialog').textContent).toContain('No chat text');
  expect(actions()).toEqual(['status']);
  rpc.mockRejectedValueOnce(new Error('offline'));
  await click();
  const payload = last();
  expect(payload).toEqual({ id: expect.any(String), rating: 'down', model, outcome: 'unknown' });
  expect(find('[role=alert]').textContent).toContain('try again');
  rpc.mockResolvedValueOnce(result(true, [{ ...item, id: payload.id }]));
  await click();
  expect(last()).toEqual(payload);
  expect(find('h2').textContent).toBe('Feedback sent');
  expect(actions()).toEqual(['status','submit','submit']);
});

it('renders the exact edited example as plain text even if the text matches an option label', async () => {
  await start();
  find('#nice1-outcome').value = 'partly';
  find('#nice1-reason').value = 'clarity';
  await click('#nice1-example');
  const answer = '<img src=x> & new answer';
  find('#nice1-question').value = 'Skip';
  find('#nice1-correction').value = answer;
  await click();
  expect(find('dialog img')).toBeNull();
  expect(find('dl').textContent).toContain('Skip');
  expect(find('dl').textContent).toContain(answer);
  expect(find('dl').textContent).not.toContain('My question');
  expect(actions()).toEqual(['status']);
  rpc.mockResolvedValueOnce({ error: { message: 'nice1_consent_required' } });
  await click();
  expect(last()).toEqual({ id: expect.any(String), rating: 'down', model, outcome: 'partly',
    reason: 'clarity', question: 'Skip', correction: answer });
  expect(find('[role=alert]').textContent).toContain('Feedback is off');
});

it('removes both fields and reason after going back and deselecting the example', async () => {
  await start();
  await click('#nice1-example');
  find('#nice1-reason').value = 'accuracy';
  find('#nice1-correction').value = 'My own answer';
  await click();
  await click('.nice1-back');
  expect(find('#nice1-correction').value).toBe('My own answer');
  find('#nice1-reason').value = '';
  await click('#nice1-example');
  expect(find('#nice1-correction').value).toBe('');
  await click();
  await click();
  expect(last()).toEqual({ id: expect.any(String), model, rating: 'down', outcome: 'unknown' });
});

it.each(['name@example.invalid', 'name＠example.invalid', 'call 555-0100', 'https://example.invalid',
  'token = test', 'sk-testonly', 'abc\u200bdef', 'x'.repeat(32), 'Bearer example', '  '])(
  'keeps risky or incomplete examples off the network (%#)', async value => {
    await start({ question: value });
    await click('#nice1-example');
    expect(find('#nice1-question').value.trim()).toBe('');
    find('#nice1-question').value = 'Question';
    find('#nice1-correction').value = value;
    await click();
    expect(find('[role=alert]').textContent).toBeTruthy();
    expect(find('dl')).toBeNull();
    expect(actions()).toEqual(['status']);
  });

it('rejects stale, anonymous, signed-out and unrecognized inputs before making a request', async () => {
  await start({ userId: 'different-account' });
  await start({ model: 'custom-server' });
  await start({ rating: 'invalid' });
  State.set('user', { ...user, is_anonymous: true });
  await start();
  State.set('user', null);
  await start();
  expect(find('dialog')).toBeNull();
  expect(rpc).not.toHaveBeenCalled();
});

it('discards an outstanding response on account change and leaves no stored draft on navigation', async () => {
  let finish;
  rpc.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await start();
  State.set('user', { id: 'other' });
  finish(result(true));
  await settle();
  expect(find('dialog')).toBeNull();
  State.set('user', user);
  await start();
  await click('#nice1-example');
  find('#nice1-correction').value = 'Discard me';
  window.dispatchEvent(new Event('hashchange'));
  expect(find('dialog')).toBeNull();
  expect(localStorage.length).toBe(0);
  expect(actions()).toEqual(['status','status']);
});

it('does not send twice or allow the review to change during a submission', async () => {
  await start();
  await click();
  let finish;
  rpc.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  find('.nice1-next').click();
  find('.nice1-next').click();
  find('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
  expect(find('.nice1-back').disabled).toBe(true);
  expect(actions()).toEqual(['status','submit']);
  finish(result(true, [{ ...item, id: last().id }]));
  await settle();
  expect(find('h2').textContent).toBe('Feedback sent');
});

it('deletes only the selected receipt after confirmation and preserves consent', async () => {
  rpc.mockResolvedValue(result(true, [item]));
  await settings();
  await click('#nice1-manage');
  await click('li button');
  await click('.nice1-back');
  expect(actions()).toEqual(['status','status']);
  await click('li button');
  rpc.mockResolvedValueOnce(result(true));
  await click();
  expect(actions().at(-1)).toBe('delete');
  expect(last()).toEqual({ id: item.id });
  expect(find('#nice1-manage').hidden).toBe(true);
  expect(find('#set-training-consent').checked).toBe(true);
});

it('does not claim withdrawal until confirmed, then reflects the purge', async () => {
  rpc.mockResolvedValueOnce(result(true, [item])).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(result(false));
  await settings();
  await click('#set-training-consent');
  await click();
  expect(find('#set-training-consent').checked).toBe(true);
  expect(find('[role=status]').textContent).toBe('1 contribution');
  await click();
  expect(find('#set-training-consent').checked).toBe(false);
  expect(find('#nice1-manage').hidden).toBe(true);
  expect(actions()).toEqual(['status','disable','disable']);
});
