import { test, expect, faults } from './test.js';
import { openChat, send } from './verification-chat.js';

// Test the shipped client and serialized requests. Neither model calls nor
// recording a consent decision should leave the isolated browser.
const control = 'https://api.laforgeos.com/functions/v1/control';
const id = '0705320b-a429-4f2d-ab68-44965316f66d';
const link = { id, provider:'claude', title:'Game review', connected:true };
const grok = { ...link, provider:'grok', title:'Grok review' };
const grokCallback = 'https://grok.com/connectors-oauth-exchange-code/';
const fixture = 'From the other chat <img src="https://invalid.test/"> & a note';
const button = (p, key) => p.locator('[data-ctrl="' + key + '"]');
const go = (p, url) => p.evaluate(hash => Router.navigate(hash), '#/control' + url);

// Measure contrast after the view has finished fading in.
async function checkSetup(page) {
  await page.locator('#app-view').evaluate(async el => {
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(el.getAnimations().map(a => a.finished));
  });
  expect(await faults(page, 'Setup')).toEqual([]);
}

async function setup(page, baseURL, initial = [link], { provider = 'claude', legacy = false, waiting = false } = {}) {
  const { calls } = await openChat(page, baseURL, ['Selected reply only']);
  const log = [];
  let links = initial, messages = waiting ? [{ id, text:'Approved excerpt', status:'pending' }] : [];
  let redirect = 'https://example.invalid/incorrect';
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
      if (legacy && body.provider === 'grok') {
        return route.fulfill({ status:400, headers, json:{ code:'invalid', error:'Check the request and try again.' } });
      }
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
    if (action === 'authorization') return ok({ provider });
    if (action === 'approve' || action === 'deny') return ok({ redirect });
    return route.abort();
  });
  return { log, calls, answer() { messages[0] = { ...messages[0], status:'answered', reply:fixture }; },
    fetch() { messages[0].status = 'fetched'; }, callback(url) { redirect = url; } };
}

test('Relay opens below Chats, creates a named ChatGPT inbox and clears on an account change', async ({ page, baseURL }) => {
  const { log } = await setup(page, baseURL, []);
  const groups = await page.locator('#side-ships .side-group-toggle').evaluateAll(rows => rows.map(r => r.dataset.group));
  expect(groups[groups.indexOf('chats') + 1]).toBe('control');
  const menu = page.locator('#mobile-sidebar-toggle');
  if (await menu.isVisible()) await menu.click();
  await expect(page.locator('#side-group-control')).toHaveText('Relay');
  await page.getByRole('button', { name:'Add a Relay connection' }).click();
  await expect(button(page,'codex')).toHaveCount(0);
  await button(page,'chatgpt').click();
  await expect(page).toHaveTitle('Relay — LaForge');
  await page.locator('#ctrl-title').fill('Design <draft>');
  await page.locator('[data-provider="chatgpt"]').click();
  await expect(page.locator('.ctrl-head h2')).toHaveText('Design <draft>');
  await expect(page.locator('.ctrl-address code')).toHaveText(control + '/mcp');
  await expect(page.locator('#ctrl-text')).toHaveCount(0);
  await expect(page.locator('.ctrl-side')).toContainText('Design <draft>');
  expect(log.find(r => r.action === 'create')).toEqual({ owner:'program-e2e', action:'create', provider:'chatgpt', title:'Design <draft>' });
  await checkSetup(page);
  await page.evaluate(() => State.set('user', { id:'second', email:'second@example.invalid' }));
  await expect(page.locator('.ctrl-side')).toHaveCount(0);
  await expect(page.locator('.control-view')).not.toContainText('Design <draft>');
});

test('All connections returns to the Relay list after each provider when signed out', async ({ page, baseURL }) => {
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(baseURL).origin
    ? route.continue() : route.abort());
  await page.goto('./#/control/new');
  for (const provider of ['claude', 'chatgpt', 'grok']) {
    await button(page, provider).click();
    await expect(page.locator('.control-view [data-ctrl="signin"]')).toBeVisible();
    await page.getByText('All connections', { exact:true }).click();
    await expect(page.locator('.ctrl-row b')).toHaveText(['Claude', 'ChatGPT', 'Grok']);
  }
});

test('a signed-in user can switch providers without creating an inbox', async ({ page, baseURL }) => {
  const { log } = await setup(page, baseURL, []);
  await go(page, '');
  await button(page, 'grok').click();
  await page.locator('#ctrl-title').fill('Unused name');
  await page.getByRole('button', { name:'All connections' }).click();
  await button(page, 'claude').click();
  await expect(page.locator('#ctrl-title')).toHaveValue('');
  expect(log.some(r => r.action === 'create')).toBe(false);
});

test('Grok setup uses a custom connector and waits for authorization before sending', async ({ page, baseURL }) => {
  const { log } = await setup(page, baseURL, []);
  await go(page,'/new');
  await button(page,'grok').click();
  await page.locator('#ctrl-title').fill('Project review');
  await page.locator('[data-provider="grok"]').click();
  await expect(page.locator('.ctrl-head h2')).toContainText('Project review');
  await expect(page.locator('.ctrl-meta')).toContainText('Setup needed');
  await expect(page.locator('.ctrl-note a')).toHaveAttribute('href', 'https://grok.com/connectors');
  await expect(page.locator('.ctrl-note')).toContainText('Add a custom connector');
  await expect(page.locator('.ctrl-note')).toContainText('New Connector → Custom');
  await expect(page.locator('.ctrl-note')).toContainText('In Add MCP Server, name it LaForge');
  await expect(page.locator('.ctrl-note')).toContainText('OAuth with PKCE');
  await expect(page.locator('.ctrl-note')).toContainText('laforge-control-grok');
  await expect(page.locator('.ctrl-address code')).toHaveText(control + '/mcp');
  await expect(page.locator('#ctrl-text')).toHaveCount(0);
  expect(log.filter(r => r.action === 'create')).toEqual([{ action:'create', owner:'program-e2e', provider:'grok', title:'Project review' }]);
  await checkSetup(page);
});

for (const [provider, name, href] of [
  ['claude', 'Claude', 'https://claude.ai/customize/connectors'],
  ['chatgpt', 'ChatGPT', 'https://chatgpt.com/plugins'],
  ['grok', 'Grok', 'https://grok.com/connectors'],
]) {
  test(name + ' setup links directly to provider settings and toggles details', async ({ page, baseURL }) => {
    const { log } = await setup(page, baseURL, [{ ...link, provider, title:name + ' review', connected:false }]);
    await go(page,'/' + id);
    const note = page.locator('.ctrl-note');
    const open = note.getByRole('link', { name:'Open ' + name, exact:true });
    await expect(open).toBeVisible();
    await expect(open).toHaveAttribute('href', href);
    await expect(open).toHaveAttribute('target', '_blank');
    await expect(open).toHaveAttribute('rel', 'noopener noreferrer');
    const show = note.getByText('Show setup details', { exact:true });
    const hide = note.getByText('Hide setup details', { exact:true });
    await expect(show).toBeVisible();
    await expect(hide).toBeHidden();
    await show.click();
    await expect(hide).toBeVisible();
    await expect(show).toBeHidden();
    await hide.click();
    await expect(show).toBeVisible();
    await expect(hide).toBeHidden();
    await expect(page.locator('#ctrl-text')).toHaveCount(0);
    expect(log.some(r => r.action === 'send')).toBe(false);
  });
}

test('Grok status checks preserve setup details and focus restores the draft without sharing', async ({ page, baseURL }) => {
  const pending = { ...grok, connected:false };
  const { log, calls } = await setup(page, baseURL, [pending]);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable:true, value:{ writeText: async text => { window.copied = text; } } });
  });
  await send(page,'Do not share this prompt');
  await page.locator('[data-act="control"]').click();
  await expect(page.locator('.control-view')).toContainText('Where should this go?');
  await button(page,'open-0').click();
  await expect(button(page,'copy')).toHaveText('Copy URL');
  await button(page,'copy').click();
  await expect(button(page,'copy')).toHaveText('Copied');
  expect(await page.evaluate(() => window.copied)).toBe(control + '/mcp');
  await page.getByText('Show setup details', { exact:true }).click();
  const details = page.getByText('Hide setup details', { exact:true });
  await expect(details).toBeVisible();
  const before = log.filter(r => r.action === 'list').length;
  await expect(button(page,'check')).toHaveText('Check status');
  await button(page,'check').click();
  await expect(page.locator('.ctrl-check-result')).toHaveText(/^Still waiting\b/);
  expect(log.filter(r => r.action === 'list').length).toBeGreaterThan(before);
  await expect(details).toBeVisible();
  await expect(page.locator('#ctrl-text')).toHaveCount(0);
  expect(log.some(r => r.action === 'send')).toBe(false);

  pending.connected = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('.ctrl-meta')).toContainText('Connected');
  await expect(button(page,'check')).toHaveCount(0);
  await expect(page.locator('#ctrl-text')).toBeVisible();
  await expect(page.locator('#ctrl-text')).toHaveValue('Selected reply only');
  expect(log.some(r => r.action === 'send')).toBe(false);
  expect(calls).toHaveLength(1);
});

test('a slow connection check leaves Copy URL and Unlink available', async ({ page, baseURL }) => {
  const f = await setup(page, baseURL, [{ ...grok, connected:false }]);
  await go(page,'/' + id);
  await expect(button(page,'check')).toBeVisible();
  const held = Promise.withResolvers();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable:true, value:{ writeText: async () => {} } });
  });
  await page.route(/\/functions\/v1\/control$/, async route => {
    const req = route.request();
    if (req.method() === 'POST' && req.postDataJSON().action === 'list') await held.promise;
    return route.fallback();
  });
  try {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(button(page,'check')).toBeDisabled();
    await button(page,'copy').click();
    await expect(button(page,'copy')).toHaveText('Copied', { timeout:1500 });
    await button(page,'unlink').click();
    await expect(page.locator('.confirm-box')).toBeVisible();
    await page.locator('[data-answer="no"]').click();
    expect(f.log.some(r => r.action === 'unlink')).toBe(false);
  } finally { held.resolve(); }
  await expect(button(page,'check')).toBeEnabled();
});

test('an older server cannot silently create a different inbox for Grok', async ({ page, baseURL }) => {
  const { log } = await setup(page, baseURL, [], { legacy:true });
  await go(page,'/new');
  await button(page,'grok').click();
  await page.locator('#ctrl-title').fill('Design review');
  await page.locator('[data-provider="grok"]').click();
  await expect(page.locator('.ctrl-error')).toContainText('Grok inboxes are unavailable');
  await expect(page.locator('#ctrl-title')).toHaveValue('Design review');
  await expect(page.locator('.ctrl-side')).toHaveCount(0);
  expect(log.filter(r => r.action === 'create').map(r => r.provider)).toEqual(['grok']);
  await button(page,'choose').click();
  await expect(button(page,'claude')).toBeVisible();
  await expect(button(page,'chatgpt')).toBeVisible();
});

test('desktop Relay offers local Codex threads alongside the three shared inboxes', async ({ page, baseURL }) => {
  await setup(page, baseURL, []);
  await page.evaluate(() => {
    window.NiceDesktop = { codex: { list: async () => ({ threads:[{ id:'local-fixture', title:'Local design' }] }) } };
  });
  await go(page,'/new');
  await expect(page.locator('.ctrl-row b')).toHaveText(['Claude', 'ChatGPT', 'Grok', 'Codex']);
  await button(page,'codex').click();
  await expect(button(page,'thread')).toContainText('Local design');
});

for (const [name, inbox] of [['Claude',link], ['Grok',grok]]) {
  test(`only reviewed text reaches ${name} and a returned answer stays inert until drafted`, async ({ page, baseURL }) => {
    const f = await setup(page, baseURL, [inbox]);
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable:true, value:{ writeText: async text => { window.copied = text; } } });
    });
    await send(page,'Do not share this prompt');
    await expect(page.locator('[data-act="control"]')).toHaveText('Relay');
    await page.locator('[data-act="control"]').click();
    await expect(page.locator('.control-view')).toContainText('Where should this go?');
    await button(page,'open-0').click();
    await expect(page.locator('#ctrl-text')).toHaveValue('Selected reply only');
    await page.locator('#ctrl-text').fill('Approved excerpt');
    await button(page,'review').click();
    await expect(page.locator('.confirm-box .modal-title')).toHaveText('Share with ' + name + '?');
    await expect(page.locator('#confirm-msg')).toContainText('Approved excerpt');
    await page.locator('[data-answer="no"]').click();
    expect(f.log.some(r => r.action === 'send')).toBe(false);
    await button(page,'review').click();
    await page.locator('[data-answer="yes"]').click();
    await expect(button(page,'cancel')).toBeVisible();
    expect(f.log.filter(r => r.action === 'send')).toEqual([{ owner:'program-e2e', linkId:id,
      requestId:expect.stringMatching(/^[a-f0-9-]{36}$/), text:'Approved excerpt', action:'send' }]);
    const openChatLink = page.locator('.ctrl-note').getByRole('link', { name:'Open ' + name });
    await expect(openChatLink).toHaveAttribute('href', name === 'Claude' ? 'https://claude.ai' : 'https://grok.com');
    await page.getByText('Show prompt', { exact:true }).click();
    await button(page,'instructions').click();
    await expect(button(page,'instructions')).toHaveText('Copied');
    const prompt = await page.evaluate(() => window.copied);
    await expect(page.locator('.ctrl-details p')).toHaveText(prompt);
    expect(prompt).toMatch(/control_fetch.*control_reply.*messageId/);
    expect(prompt).not.toMatch(/Approved excerpt|Selected reply only|Do not share/);
    f.fetch();
    await expect(page.locator('.ctrl-note')).toContainText('fetched your message');
    await expect(button(page,'instructions')).toHaveCount(0);
    f.answer();
    if (name === 'Claude') await button(page,'reload').click();
    await expect(page.locator('.ctrl-answer p')).toHaveText(fixture);
    await expect(page.locator('.ctrl-answer img')).toHaveCount(0);
    await button(page,'draft-0').click();
    await expect(page.locator('#nc-input')).toHaveValue('Reply from ' + name + ' (external content)\n\n' + fixture);
    expect(f.calls).toHaveLength(1);
  });
}

async function waitingInbox(page, baseURL) {
  await page.clock.install();
  const f = await setup(page, baseURL, [grok], { waiting:true });
  await go(page,'/' + id);
  await expect(button(page,'cancel')).toBeVisible();
  return f;
}

async function visibility(page, hidden) {
  await page.evaluate(hidden => {
    Object.defineProperty(document, 'hidden', { configurable:true, value:hidden });
    Object.defineProperty(document, 'visibilityState', { configurable:true, value:hidden ? 'hidden' : 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

test('Codex keeps the whole exchange when a reply arrives while minimized', async ({ page, baseURL }) => {
  const { log, calls } = await setup(page, baseURL, []);
  await page.evaluate(() => {
    const turns = [{ role:'user', text:'First question' }, { role:'assistant', text:'Same answer' }];
    window.codexSends = [];
    window.NiceDesktop = { isDesktop:true, codex:{
      list: async () => ({ threads:[{ id:'qa', title:'QA thread' }] }),
      read: async () => {
        if (document.hidden) throw Error('Open LaForge to use Relay.');
        return turns.slice();
      },
      send: (thread, text) => new Promise(resolve => {
        window.codexSends.push({ thread, text });
        window.finishTurn = () => {
          turns.push({ role:'user', text }, { role:'assistant', text:'Same answer' });
          resolve({ text:'Same answer' });
        };
      }),
    } };
  });
  await go(page,'/new');
  await button(page,'codex').click();
  await button(page,'thread').click();
  const history = page.locator('.ctrl-log p');
  await expect(history).toHaveText(['First question', 'Same answer']);
  await page.locator('#ctrl-text').fill('Second question');
  await button(page,'review').click();
  await page.locator('[data-answer="yes"]').click();
  await expect(button(page,'stop')).toBeVisible();
  await visibility(page, true);
  await expect(page.locator('.ctrl-answer p')).toHaveText(['Same answer']);
  await page.evaluate(() => window.finishTurn());
  const expected = ['First question', 'Same answer', 'Second question', 'Same answer'];
  await expect(history).toHaveText(expected, { timeout:2500 });
  await visibility(page, false);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(history).toHaveText(expected);
  await expect(button(page,'draft-1')).toBeVisible();
  await expect(page.locator('#ctrl-text')).toHaveValue('');
  expect(await page.evaluate(() => window.codexSends)).toEqual([{ thread:'qa', text:'Second question' }]);
  expect(log.some(r => r.action === 'send')).toBe(false);
  expect(calls).toHaveLength(0);
});

test('Relay can use the prompt and receive an answer after sharing even if the inbox list stalls', async ({ page, baseURL }) => {
  await page.clock.install();
  const f = await setup(page, baseURL, [grok]);
  await go(page,'/' + id);
  await page.locator('#ctrl-text').fill('Reviewed message');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable:true, value:{ writeText: async () => {} } });
  });
  const held = Promise.withResolvers();
  await page.route(/\/functions\/v1\/control$/, async route => {
    const req = route.request();
    if (req.method() === 'POST' && req.postDataJSON().action === 'list') await held.promise;
    return route.fallback();
  });
  try {
    await button(page,'review').click();
    await page.locator('[data-answer="yes"]').click();
    await button(page,'instructions').click();
    await expect(button(page,'instructions')).toHaveText('Copied', { timeout:1500 });
    f.answer();
    await page.clock.fastForward(5100);
    await expect(page.locator('.ctrl-answer p')).toHaveText(fixture, { timeout:2500 });
    expect(f.log.filter(r => r.action === 'send')).toHaveLength(1);
    expect(f.calls).toHaveLength(0);
  } finally { held.resolve(); }
});

test('Relay checks a waiting reply on return even after a long hidden interval', async ({ page, baseURL }) => {
  const f = await waitingInbox(page, baseURL);
  await visibility(page, true);
  await page.clock.fastForward(60000);
  expect(f.log.filter(r => r.action === 'status')).toHaveLength(0);
  f.answer();
  await visibility(page, false);
  await expect(page.locator('.ctrl-answer p')).toHaveText(fixture, { timeout:2500 });
  await page.clock.fastForward(60000);
  expect(f.log.filter(r => r.action === 'status')).toHaveLength(1);
  expect(f.calls).toHaveLength(0);
});

test('desktop Relay can receive a reply while the window stays hidden', async ({ page, baseURL }) => {
  const f = await waitingInbox(page, baseURL);
  await page.evaluate(() => { window.NiceDesktop = { isDesktop:true }; });
  await visibility(page, true);
  f.answer();
  await page.clock.fastForward(30000);
  await expect(page.locator('.ctrl-answer p')).toHaveText(fixture, { timeout:2500 });
  expect(f.log.filter(r => r.action === 'status')).toHaveLength(1);
});

for (const action of ['status', 'read']) {
  test('Relay retries a failed ' + action + ' without refreshing or sending again', async ({ page, baseURL }) => {
    const f = await waitingInbox(page, baseURL);
    let failed = false;
    await page.route(/\/functions\/v1\/control$/, route => {
      const req = route.request();
      if (!failed && req.method() === 'POST' && req.postDataJSON().action === action) {
        failed = true;
        return route.abort();
      }
      return route.fallback();
    });
    f.answer();
    await page.clock.fastForward(5100);
    await expect(page.locator('.ctrl-note')).toContainText('Retrying', { timeout:2500 });
    expect(failed).toBe(true);
    if (action === 'read') await page.evaluate(() => window.dispatchEvent(new Event('online')));
    else await page.clock.fastForward(30000);
    await expect(page.locator('.ctrl-answer p')).toHaveText(fixture, { timeout:2500 });
    await expect(page.locator('.ctrl-error')).toBeEmpty();
    expect(f.log.some(r => r.action === 'send')).toBe(false);
    expect(f.calls).toHaveLength(0);
  });
}

test('Relay coalesces wake events and ignores a late answer after an account change', async ({ page, baseURL }) => {
  const f = await waitingInbox(page, baseURL);
  const held = Promise.withResolvers();
  let reads = 0;
  await page.route(/\/functions\/v1\/control$/, async route => {
    const req = route.request();
    if (req.method() === 'POST' && req.postDataJSON().action === 'read') {
      reads++;
      await held.promise;
    }
    return route.fallback();
  });
  f.answer();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  try {
    await expect.poll(() => reads, { timeout:2500 }).toBe(1);
    await visibility(page, false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.clock.fastForward(6000);
    await page.evaluate(() => State.set('user', { id:'second', email:'second@example.invalid' }));
    await expect(page.locator('.control-view')).toContainText('Connection unavailable');
  } finally { held.resolve(); }
  await page.clock.fastForward(60000);
  await expect(page.locator('.ctrl-answer')).toHaveCount(0);
  expect(f.log.filter(r => r.action === 'status')).toHaveLength(1);
  expect(reads).toBe(1);
});

test('Relay stops checking a removed inbox, including on reconnect', async ({ page, baseURL }) => {
  const f = await waitingInbox(page, baseURL);
  let checks = 0;
  await page.route(/\/functions\/v1\/control$/, route => {
    const req = route.request();
    if (req.method() !== 'POST' || req.postDataJSON().action !== 'status') return route.fallback();
    checks++;
    return route.fulfill({ status:404, headers:{ 'Access-Control-Allow-Origin':new URL(baseURL).origin },
      json:{ code:'not_found', error:'No such inbox.' } });
  });
  await page.clock.fastForward(5100);
  await expect(page.locator('.ctrl-error')).toContainText('no longer available');
  await expect(page.locator('.ctrl-note')).not.toContainText('Retrying');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.clock.fastForward(60000);
  expect(checks).toBe(1);
  expect(f.log.filter(r => r.action === 'read')).toHaveLength(1);
});

test('Relay stops checking after leaving a waiting inbox and reads the reply on return', async ({ page, baseURL }) => {
  const f = await waitingInbox(page, baseURL);
  await go(page,'');
  await expect(button(page,'open-0')).toBeVisible();
  f.answer();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.clock.fastForward(60000);
  await expect(page.locator('.ctrl-answer')).toHaveCount(0);
  await button(page,'open-0').click();
  await expect(page.locator('.ctrl-answer p')).toHaveText(fixture);
  expect(f.log.filter(r => r.action === 'status')).toHaveLength(0);
});

test('Relay waits for the cancel decision and resumes if the user keeps waiting', async ({ page, baseURL }) => {
  const f = await waitingInbox(page, baseURL);
  await button(page,'cancel').click();
  await expect(page.locator('.confirm-box')).toBeVisible();
  f.answer();
  await page.clock.fastForward(6000);
  expect(f.log.some(r => r.action === 'status')).toBe(false);
  await page.locator('[data-answer="no"]').click();
  await page.clock.fastForward(1500);
  await expect(page.locator('.ctrl-answer p')).toHaveText(fixture);
  expect(f.log.some(r => r.action === 'cancel')).toBe(false);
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

test('Grok consent offers only Grok inboxes and accepts only its exact callback', async ({ page, baseURL }) => {
  const f = await setup(page, baseURL, [{ ...link, id:'other' }, { ...grok, connected:false }], { provider:'grok' });
  const ticket = 'G'.repeat(43);
  const params = '?iss=' + encodeURIComponent(control) + '&state=fixture&code=fixture';
  await go(page, '/approve/' + ticket);
  await expect(page.locator('.control-view h2')).toContainText('Connect Grok?');
  await expect(page.locator('#ctrl-pick option')).toHaveText(['Select an inbox', 'Grok review · ' + id.slice(0,8)]);
  await expect(button(page,'approve')).toBeDisabled();
  await page.locator('#ctrl-pick').selectOption('0');
  f.callback(grokCallback.slice(0,-1) + params);
  await button(page,'approve').click();
  await expect(page.locator('.ctrl-error')).toContainText('Invalid provider callback');
  expect(f.log.find(r => r.action === 'approve')).toEqual({ action:'approve', owner:'program-e2e', ticket, linkId:id });
  await page.route('https://grok.com/**', route => route.fulfill({ contentType:'text/plain', body:'Approved' }));
  f.callback(grokCallback + params);
  await button(page,'approve').click();
  await expect(page.locator('body')).toHaveText('Approved');
  await expect(page).toHaveURL(grokCallback + params);
});

test('Grok cannot grant access to a Claude inbox when no Grok inbox exists', async ({ page, baseURL }) => {
  const f = await setup(page, baseURL, [link], { provider:'grok' });
  await go(page, '/approve/' + 'G'.repeat(43));
  await expect(page.locator('.control-view')).toContainText('Create an inbox in Relay first');
  await expect(page.locator('#ctrl-pick')).toHaveCount(0);
  await expect(button(page,'approve')).toHaveCount(0);
  f.callback(grokCallback + '?error=access_denied&iss=' + encodeURIComponent(control));
  await page.route('https://grok.com/**', route => route.fulfill({ contentType:'text/plain', body:'Declined' }));
  await button(page,'deny').click();
  await expect(page.locator('body')).toHaveText('Declined');
  expect(f.log.some(r => r.action === 'approve')).toBe(false);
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

test('temporary conversations never offer their replies to Relay', async ({ page, baseURL }) => {
  await setup(page, baseURL);
  await page.evaluate(() => {
    const chat = ChatStore.createChat({ temporary:true });
    ChatStore.addMessage(chat.id, { role:'assistant', text:'Temporary answer' });
    Router.navigate('#/chat/' + chat.id);
  });
  await expect(page.locator('.nc-msg-assistant')).toContainText('Temporary answer');
  await expect(page.locator('[data-act="control"]')).toHaveCount(0);
});
