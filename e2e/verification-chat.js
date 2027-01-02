// The shell exists while IndexedDB is still restoring chats. Wait for the
// first view and signed-out session so startup cannot replace the test user.
// On reload the chat has no composer until its owner is set again.
export async function enterChat(page, user, { model, chatId } = {}) {
  await page.waitForFunction(() => typeof NiceChatView !== 'undefined'
    && Router.drawn() === NiceChatView && State.get('user') === null, null, { timeout: 30000 });
  const id = await page.evaluate(({ user, model, chatId }) => {
    State.set('user', user);
    State.set('guestMode', false);
    const id = chatId ?? ChatStore.createChat({ model }).id;
    Router.navigate('#/chat/' + id);
    return id;
  }, { user, model, chatId });
  await page.waitForFunction(({ id, owner }) => {
    return State.get('user')?.id === owner && Router.path() === '/chat/' + id
      && Router.drawn() === NiceChatView && !!document.querySelector('.nc-head')
      && !!document.querySelector('#nc-input');
  }, { id, owner: user.id });
  return id;
}

export async function openChat(page, baseURL, replies, model = 'gemini-2-5-flash') {
  const calls = [];
  const local = new URL(baseURL).origin;
  await page.route(url => url.origin !== local, route => route.abort());
  await page.routeWebSocket(/.*/, socket => socket.close());
  await page.route(/\/functions\/v1\/nice-ai(?:\?|$)/, async route => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const body = route.request().postDataJSON();
    const index = calls.push(body) - 1;
    if (index >= replies.length) return route.fulfill({ status: 400, headers, json: { error: 'Unexpected model request' } });
    const text = await replies[index];
    const usage = { input_tokens: 100, output_tokens: 20 };
    if (!body.stream) return route.fulfill({
      headers, json: { model: body.model, content: [{ type: 'text', text }], stop_reason: 'end_turn', usage },
    });
    const event = data => 'event: message\ndata: ' + JSON.stringify(data) + '\n\n';
    return route.fulfill({
      headers, contentType: 'text/event-stream',
      body: event({ type: 'content_block_delta', delta: { type: 'text_delta', text } })
        + event({ type: 'usage', usage })
        + event({ type: 'message_delta', delta: { stop_reason: 'end_turn' } })
        + event({ type: 'message_stop' }),
    });
  });
  await page.goto('./#/');
  const id = await enterChat(page, { id: 'program-e2e', email: 'program@e2e.test' }, { model });
  return { calls, messages: () => page.evaluate(chatId => ChatStore.messages(chatId), id) };
}

export async function send(page, prompt) {
  await page.locator('#nc-input').fill(prompt);
  await page.locator('#nc-send').press('Enter');
}
