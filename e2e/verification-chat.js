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
  await page.waitForFunction(() => typeof NiceChatView !== 'undefined' && !!document.querySelector('#app-view'));
  const id = await page.evaluate(selected => {
    State.set('user', { id: 'program-e2e', email: 'program@e2e.test' });
    State.set('guestMode', false);
    const chat = ChatStore.createChat({ model: selected });
    Router.navigate('#/chat/' + chat.id);
    return chat.id;
  }, model);
  await page.waitForFunction(() => !!Router.drawn() && !!document.querySelector('.nc-head') && !!document.querySelector('#nc-input'));
  return { calls, messages: () => page.evaluate(chatId => ChatStore.messages(chatId), id) };
}

export async function send(page, prompt) {
  await page.locator('#nc-input').fill(prompt);
  await page.locator('#nc-send').press('Enter');
}
