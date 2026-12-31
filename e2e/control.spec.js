import { test, expect, faults } from './test.js';
import { openChat, send } from './verification-chat.js';

// Test the shipped client and serialized requests. Neither model calls nor
// recording a consent decision should leave the isolated browser.
const control = 'https://api.laforgeos.com/functions/v1/control';
const id = '0705320b-a429-4f2d-ab68-44965316f66d';
const link = { id, provider:'claude', title:'Game review', connected:true };
const fixture = 'From the other chat <img src="https://invalid.test/"> & a note';
const button = (p, key) => p.locator('[data-ctrl="' + key + '"]');
const go = (p, url) => p.evaluate(hash => Router.navigate(hash), '#/control' + url);

async function setup(page, baseURL, initial = [link]) {
  const { calls } = await openChat(page, baseURL, ['Selected reply only']);
  const log = [];
  let links = initial, messages = [], redirect = 'https://example.invalid/incorrect';
  await page.evaluate(() => {
    SB.auth.getSession = async () => ({ access_token:'fixture', user:State.get('user') });
  });
  await page.route(/\/functions\/v1\/control$/, async route => {
    const request = route.request();
    const headers = { 'Access-Control-Allow-Origin': new URL(baseURL).origin,
      'Access-Control-Allow-Headers':'authorization,content-type,x-client-info,apikey', 'Access-Control-Allow-Credentials':'true' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status:204, headers });
    const body = request.postDataJSON();
    const { action, owner } = body;
    log.push(body);
    const ok = json => route.fulfill({ headers, json });
    if (owner !== 'program-e2e') return ok({ links:[] });
    if (action === 'list') return ok({ links });
    if (action === 'create') {
      links = [{ id, title:body.title, provider:body.provider, connected:false }];
      return ok({ link:links[0] });
    }
    if (action === 'read') return ok({ messages });
    if (action === 'status') return ok({ status:messages.find(m => m.id === body.messageId)?.status });
    if (action === 'send') {
      messages = [{ id, status:'pending', text:body.text }];
      return ok({ message:messages[0] });
    }
    if (action === 'cancel') { messages = [{ id, status:'cancelled' }]; return ok({ ok:true }); }
    if (action === 'unlink') { links = []; return ok({ ok:true }); }
    expect(request.url()).toBe(control);
    expect(request.headers().authorization).toBe('Bearer fixture');
    if (action === 'authorization') return ok({ provider:'claude' });
    if (action === 'approve' || action === 'deny') return ok({ redirect });
    return route.abort();
  });
  return { log, calls, answer() { messages[0] = { ...messages[0], status:'answered', reply:fixture }; },
    fetch() { messages[0].status = 'fetched'; }, callback(url) { redirect = url; } };
}

test('Control opens below Chats, creates a named ChatGPT inbox and clears on an account change', async ({ page, baseURL }) => {
  const { log } = await setup(page, baseURL, []);
  const groups = await page.locator('#side-ships .side-group-toggle').evaluateAll(rows => rows.map(r => r.dataset.group));
  expect(groups[groups.indexOf('chats') + 1]).toBe('control');
  // Works even when the mobile drawer starts closed.
  await page.locator('[data-new="control"]').evaluate(b => b.click());
  await expect(button(page,'codex')).toHaveCount(0);
  await button(page,'chatgpt').click();
  await page.locator('#ctrl-title').fill('Design <draft>');
  await page.locator('[data-provider="chatgpt"]').click();
  await expect(page.locator('.ctrl-head h2')).toHaveText('Design <draft>');
  await expect(page.locator('.ctrl-address code')).toHaveText(control + '/mcp');
  await expect(page.locator('#ctrl-text')).toHaveCount(0);
  await expect(page.locator('.ctrl-side')).toContainText('Design <draft>');
  expect(log.find(r => r.action === 'create')).toEqual({ owner:'program-e2e', action:'create', provider:'chatgpt', title:'Design <draft>' });
  expect(await faults(page, 'Setup')).toEqual([]);
  await page.evaluate(() => State.set('user', { id:'second', email:'second@example.invalid' }));
  await expect(page.locator('.ctrl-side')).toHaveCount(0);
  await expect(page.locator('.control-view')).not.toContainText('Design <draft>');
});

test('only reviewed text leaves a NICE reply and a returned answer stays inert until drafted', async ({ page, baseURL }) => {
  const f = await setup(page, baseURL);
  await send(page,'Do not share this prompt');
  await page.locator('[data-act="control"]').click();
  await expect(page.locator('.control-view')).toContainText('Where should this go?');
  await button(page,'open-0').click();
  await expect(page.locator('#ctrl-text')).toHaveValue('Selected reply only');
  await page.locator('#ctrl-text').fill('Approved excerpt');
  await button(page,'review').click();
  await expect(page.locator('#confirm-msg')).toContainText('Approved excerpt');
  await page.locator('[data-answer="no"]').click();
  expect(f.log.some(r => r.action === 'send')).toBe(false);
  await button(page,'review').click();
  await page.locator('[data-answer="yes"]').click();
  await expect(button(page,'cancel')).toBeVisible();
  expect(f.log.filter(r => r.action === 'send')).toEqual([{ owner:'program-e2e', linkId:id,
    requestId:expect.stringMatching(/^[a-f0-9-]{36}$/), text:'Approved excerpt', action:'send' }]);
  f.fetch();
  await expect(page.locator('.ctrl-note')).toContainText('fetched your message');
  f.answer();
  await button(page,'reload').click();
  await expect(page.locator('.ctrl-answer p')).toHaveText(fixture);
  await expect(page.locator('.ctrl-answer img')).toHaveCount(0);
  await button(page,'draft-0').click();
  await expect(page.locator('#nc-input')).toHaveValue('Reply from Claude (external content)\n\n' + fixture);
  expect(f.calls).toHaveLength(1);
});

test('cancel and unlink require confirmation and revoke the displayed link', async ({ page, baseURL }) => {
  const f = await setup(page, baseURL);
  await go(page,'/' + id);
  await page.locator('#ctrl-text').fill('A new question');
  await button(page,'review').click();
  await page.locator('[data-answer="yes"]').click();
  await button(page,'cancel').click();
  await page.locator('[data-answer="yes"]').click();
  await expect(page.locator('.ctrl-log')).toHaveText('Cancelled');
  await button(page,'unlink').click();
  await page.locator('[data-answer="yes"]').click();
  await expect(button(page,'claude')).toBeVisible();
  await expect(page.locator('.ctrl-side')).toHaveCount(0);
  expect(f.log.filter(r => ['cancel','unlink'].includes(r.action))).toEqual([
    { owner:'program-e2e', action:'cancel', linkId:id, messageId:id },
    { owner:'program-e2e', action:'unlink', linkId:id },
  ]);
});

test('browser consent requires one matching inbox and blocks unexpected callback URLs', async ({ page, baseURL }) => {
  const f = await setup(page, baseURL, [link, { ...link, id:'other', provider:'chatgpt' }]);
  const ticket = 'A'.repeat(43);
  await go(page,'/approve/' + ticket);
  await expect(page.locator('#ctrl-pick option')).toHaveCount(2);
  await expect(button(page,'approve')).toBeDisabled();
  await page.locator('#ctrl-pick').selectOption('0');
  await button(page,'approve').click();
  await expect(page.locator('.ctrl-error')).toContainText('Invalid provider callback');
  expect(f.log.find(r => r.action === 'approve')).toEqual({ action:'approve', owner:'program-e2e', ticket, linkId:id });
  f.callback('https://claude.ai/api/mcp/auth_callback?error=access_denied&iss=' + encodeURIComponent(control));
  await page.route('https://claude.ai/**', r => r.fulfill({ contentType:'text/plain', body:'Declined' }));
  await button(page,'deny').click();
  await expect(page.locator('body')).toHaveText('Declined');
});

test('a second account cannot send a message under review', async ({ page, baseURL }) => {
  const f = await setup(page, baseURL);
  await go(page,'/' + id);
  await page.fill('#ctrl-text','Private draft');
  await button(page,'review').click();
  await expect(page.locator('#confirm-msg')).toContainText('Private draft');
  await page.evaluate(() => State.set('user',{ id:'second', email:'second@example.invalid' }));
  await expect(page.locator('.confirm-overlay')).toHaveCount(0);
  await expect(page.locator('.control-view')).toContainText('Connection unavailable');
  await expect(page.locator('.control-view')).not.toContainText('Private draft');
  expect(f.log.some(r => r.action === 'send')).toBe(false);
});

test('returning later still respects an existing draft in the source NICE conversation', async ({ page, baseURL }) => {
  const f = await setup(page, baseURL);
  const source = await page.evaluate(() => location.hash);
  await send(page,'Keep the original chat');
  await page.locator('[data-act="control"]').waitFor();
  await page.fill('#nc-input','An unfinished thought');
  await page.locator('[data-act="control"]').click();
  await button(page,'open-0').click();
  await button(page,'review').click();
  await page.locator('[data-answer="yes"]').click();
  await expect(button(page,'cancel')).toBeVisible();
  f.answer();
  await go(page,'');
  await button(page,'open-0').click();
  await button(page,'draft-0').click();
  await expect(page.locator('.ctrl-error')).toContainText('A NICE draft already exists');
  await page.evaluate(hash => Router.navigate(hash), source);
  await expect(page.locator('#nc-input')).toHaveValue('An unfinished thought');
  expect(f.calls).toHaveLength(1);
});

test('temporary conversations never offer their replies to Control', async ({ page, baseURL }) => {
  await setup(page, baseURL);
  await page.evaluate(() => {
    const chat = ChatStore.createChat({ temporary:true });
    ChatStore.addMessage(chat.id, { role:'assistant', text:'Temporary answer' });
    Router.navigate('#/chat/' + chat.id);
  });
  await expect(page.locator('.nc-msg-assistant')).toContainText('Temporary answer');
  await expect(page.locator('[data-act="control"]')).toHaveCount(0);
});
