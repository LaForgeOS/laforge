import { test, expect } from './test.js';
import { SIZES, onlyAt } from './devices.js';

/**
 * NICE at work across projects and chats, at a phone's, a tablet's and a
 * desktop's size: a project made and named, a chat in it and a loose one,
 * then NICE (#/nice) sending into a chat and starting one in the project
 * on a model it picks. The model is a stand-in answering nice-ai's calls
 * here: nothing reaches a real model. Pinned:
 *   - each reply lands in its chat, and NICE's own message there is marked as its,
 *   - NICE's steps and replies say what it did,
 *   - on a desktop the chats it wrote in show whole beside NICE: its
 *     conversation keeps room to read, each chat is wide enough to read and
 *     keeps its title, and nothing spills off the page,
 *   - on a phone and a tablet each is a line on the reply that used it, and
 *     the reply's model, tokens and steps are behind its Details,
 *   - a reply asked for word for word is the chat's own, to the letter,
 *   - nothing on the page throws.
 */

const said = (m) => typeof m.content === 'string' ? m.content : (m.content || []).filter(p => p.type === 'text').map(p => p.text).join('\n');
const isAsk = (m) => m.role === 'user' && !(Array.isArray(m.content) && m.content.some(p => p.type === 'tool_result'));

// What the stand-in model says to one call to nice-ai.
function answer(body) {
  const conv = body.messages.slice(1);
  let at = conv.length - 1;
  while (at > 0 && !isAsk(conv[at])) at--;
  const ask = said(conv[at]);
  if (!(body.tools || []).length) return { text: 'Noted: ' + ask.slice(0, 60) };
  const got = conv.slice(at + 1).flatMap(m => Array.isArray(m.content) ? m.content.filter(p => p.type === 'tool_result') : []).map(p => JSON.parse(p.content));
  const use = (name, input) => ({ tool: { type: 'tool_use', id: 'toolu_' + got.length + '_' + name, name, input } });
  if (got.length === 0) return use('list_projects_and_chats', {});
  const project = got[0].projects[0];
  if (/word for word/i.test(ask)) return got.length === 1 ? use('read_chat', { chat_id: project.chats.find(c => c.title === 'Draft the pricing page').id }) : { text: got[1].messages.filter(m => m.quote_as).at(-1).quote_as };
  if (got.length === 1 && /^ask/i.test(ask)) return use('send_to_chat', { chat_id: project.chats[0].id, message: 'Make it shorter.' });
  if (got.length === 1) return use('start_chat', { message: 'Write a tagline.', model: 'Claude Haiku', project_id: project.id, title: 'Tagline' });
  return { text: 'Done: ' + (got[1].error || got[1].reply) };
}

async function standIn(page) {
  // The stand-in user is not a real account: nothing goes to the server for it.
  await page.route(/supabase\.co\//, (route) => route.abort());
  await page.route(/\/functions\/v1\/nice-ai/, async (route) => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = JSON.parse(route.request().postData() || '{}');
    const r = answer(body);
    if (body.stream) {
      const ev = (d) => `event: message\ndata: ${JSON.stringify(d)}\n\n`;
      return route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'text/event-stream' }, body: ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: r.text } }) + ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }) + ev({ type: 'message_stop' }) });
    }
    return route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify({ content: [r.tool || { type: 'text', text: r.text }], stop_reason: r.tool ? 'tool_use' : 'end_turn', model: body.model, usage: { input_tokens: 100, output_tokens: 20 } }) });
  });
}

const send = async (page, text) => { await page.fill('#nc-input', text); await page.press('#nc-input', 'Enter'); };
// The page swapped in (the router fades the last one out first).
const drawn = (page) => page.waitForFunction(() => !!Router.drawn() && !!document.querySelector('#nc-input'), null, { timeout: 15000 });
// The open chat's reply has landed.
const settled = (page) => page.waitForFunction(() => {
  const d = JSON.parse(localStorage.getItem(Utils.KEYS.chats('nice-e2e')) || 'null');
  const id = decodeURIComponent(location.hash.split('/').pop());
  const c = d && (location.hash === '#/nice' ? d.chats.find(x => x.conductor) : d.chats.find(x => x.id === id));
  const m = (c && d.messages[c.id]) || [];
  const last = m[m.length - 1];
  return !!last && last.role === 'assistant' && !last.status && !document.querySelector('#nc-stop');
}, null, { timeout: 15000 });
const store = (page) => page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem(Utils.KEYS.chats('nice-e2e')));
  return { projects: d.projects.map(p => p.name), chats: d.chats.filter(c => !c.conductor).map(c => ({ title: c.title, model: c.model, inProject: !!c.project_id, msgs: (d.messages[c.id] || []).map(m => m.role + (m.from ? '/' + m.from : '') + ':' + (m.status || 'ok')) })) };
});

for (const [size, device] of Object.entries(SIZES)) {
  test.describe(`NICE across projects and chats, ${size}`, () => {
    test.use(device);

    test('makes a project and chats, then NICE works in them and shows them beside it', async ({ page }) => {
      onlyAt(size);
      test.setTimeout(90000);
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await standIn(page);
      await page.goto('./#/');
      await page.waitForFunction(() => typeof NiceChatView !== 'undefined' && !!document.querySelector('#app-view'), null, { timeout: 30000 });
      await page.evaluate(() => { State.set('user', { id: 'nice-e2e', email: 'nice@e2e.test' }); State.set('guestMode', false); });

      // A project, named as it is made, with a chat in it; a loose chat.
      await page.evaluate(() => NiceChatView.newProject());
      await page.waitForSelector('.side-rename');
      await page.keyboard.type('Launch site');
      await page.keyboard.press('Enter');
      await drawn(page);
      await send(page, 'Draft the pricing page');
      await settled(page);
      await page.evaluate(() => NiceChatView.newChat(null));
      await drawn(page);
      await send(page, 'Name a coffee shop');
      await settled(page);

      // NICE sends into the project's chat, then starts one there on the model it picks.
      await page.evaluate(() => Router.navigate('#/nice'));
      await drawn(page);
      await page.waitForSelector('.nc-head-conductor');
      await send(page, 'ask the pricing chat to make it shorter');
      await settled(page);
      await send(page, 'start a tagline chat');
      await settled(page);
      await expect(page.locator('.nc-pane')).toHaveCount(2);

      const s = await store(page);
      expect(s.projects).toEqual(['Launch site']);
      expect(s.chats.find(c => c.title === 'Draft the pricing page')).toMatchObject({ inProject: true, msgs: ['user:ok', 'assistant:ok', 'user/conductor:ok', 'assistant:ok'] });
      // Opened empty by New chat, it keeps the model its first message went to.
      expect(s.chats.find(c => c.title === 'Name a coffee shop')).toMatchObject({ inProject: false, model: 'gemini-2-5-flash', msgs: ['user:ok', 'assistant:ok'] });
      expect(s.chats.find(c => c.title === 'Tagline')).toMatchObject({ inProject: true, model: 'claude-5-5-haiku', msgs: ['user/conductor:ok', 'assistant:ok'] });
      const steps = await page.locator('.nc-thread .nc-step').allTextContents();
      expect(steps).toEqual(['Looked over your projects and chats', 'Asked Gemini 3.5 Flash-Lite in "Draft the pricing page"', 'Looked over your projects and chats', 'Started a chat with Claude Haiku 5.5: "Tagline"']);
      await expect(page.locator('.nc-thread .nc-msg-assistant').last()).toContainText('Done: Noted: Write a tagline.');

      if (size === 'desktop') {
        const box = await page.evaluate(() => {
          const r = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
          // On a desktop the stage only places its parts (display: contents):
          // its room is the view's, under the header.
          const view = document.querySelector('.nc-stage').parentElement;
          const stage = r(view), head = r(view.querySelector('.nc-head'));
          stage.t = head.b; stage.h = stage.b - head.b;
          const panes = document.querySelector('#nc-panes');
          return {
            stage, thread: r(document.querySelector('#nc-thread')), panes: r(panes), dock: r(document.querySelector('.nc-dock')),
            each: [...panes.querySelectorAll('.nc-pane')].map(p => ({ w: p.getBoundingClientRect().width, title: p.querySelector('.nc-pane-title').getBoundingClientRect().width })),
            wide: document.documentElement.scrollWidth <= innerWidth,
          };
        });
        // Its conversation keeps a third of the stage or more, and the chats stay inside it.
        expect(box.thread.h).toBeGreaterThanOrEqual(box.stage.h / 3);
        expect(box.panes.b).toBeLessThanOrEqual(box.stage.b + 1);
        expect(box.panes.r).toBeLessThanOrEqual(box.stage.r + 1);
        // Each chat is wide enough to read, with its title showing.
        for (const p of box.each) {
          expect(p.w).toBeGreaterThanOrEqual(Math.min(280, box.panes.w * 0.7));
          expect(p.title).toBeGreaterThanOrEqual(40);
        }
        // On a desktop the message box sits under its conversation, not under
        // the chats, which run the whole height beside both.
        expect(box.dock.r).toBeLessThanOrEqual(box.panes.l + 1);
        expect(box.dock.t).toBeGreaterThanOrEqual(box.thread.b - 1);
        expect(box.panes.b).toBeGreaterThan(box.dock.t);
        // The divider between them: dragged left it widens the chats and
        // narrows the conversation by as much, and the width is saved; a
        // double-click puts the default back.
        const divider = page.getByRole('separator', { name: 'Resize the chats beside the conversation' });
        const at = await divider.boundingBox();
        const x = at.x + at.width / 2, y = at.y + at.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x - 150, y, { steps: 5 });
        await page.mouse.up();
        const widths = () => page.evaluate(() => ['#nc-panes', '#nc-thread'].map(q => Math.round(document.querySelector(q).getBoundingClientRect().width)));
        const [panes, thread] = await widths();
        expect(Math.abs(panes - (box.panes.w + 150))).toBeLessThanOrEqual(1);
        expect(Math.abs(thread - (box.thread.w - 150))).toBeLessThanOrEqual(1);
        expect(await page.evaluate(() => localStorage.getItem(Utils.KEYS.nicePanesWidth))).toBe(String(panes));
        await divider.dblclick();
        expect((await widths())[0]).toBe(Math.round(box.panes.w));
        // Each has a tab in the header, inside it and clear of the page's
        // width. Hidden, a chat comes back lit from its tab.
        const tabs = page.locator('.nc-tab');
        await expect(page.locator('.nc-tab-name')).toHaveText(['Draft the pricing page', 'Tagline']);
        const head = await page.locator('.nc-head').boundingBox();
        const row = await page.locator('#nc-tabs').boundingBox();
        expect(row.y).toBeGreaterThanOrEqual(head.y);
        expect(row.y + row.height).toBeLessThanOrEqual(head.y + head.height);
        expect(row.x + row.width).toBeLessThanOrEqual(head.x + head.width);
        const first = page.locator('.nc-pane', { hasText: 'Draft the pricing page' });
        await first.locator('.nc-pane-close').click();
        await expect(first).toHaveCount(0);
        await expect(tabs.first()).toHaveAccessibleName('Draft the pricing page, not shown');
        await tabs.first().click();
        await expect(first).toHaveClass(/is-lit/);
        await expect(first).toBeInViewport();
        await expect(first).not.toHaveClass(/is-lit/);
        expect(box.wide).toBe(true);
        await expect(page.locator('.nc-used').first()).toBeHidden();
        // Over a reply, the model's name alone: its chevron opens the steps.
        const reply = page.locator('.nc-thread .nc-msg-assistant').last();
        const about = reply.getByRole('button', { name: 'Tokens and steps' });
        await expect(reply.locator('.nc-step').first()).toBeHidden();
        await about.click();
        await expect(reply.locator('.nc-step').first()).toBeVisible();
        await about.press('Enter');
        await expect(reply.locator('.nc-step').first()).toBeHidden();
      } else {
        // Safari asks once whether to keep a copy of the chats: answered, it goes.
        const no = page.getByRole('button', { name: 'Not now' });
        if (await no.isVisible()) await no.click();
        await expect(no).toBeHidden();
        // The conversation has the page: no chats under it, no tabs over it.
        for (const q of ['#nc-panes', '#nc-tabs', '.nc-stage > .pane-resizer', '.nc-thread .nc-step', '.nc-thread .nc-cost']) await expect(page.locator(q).first()).toBeHidden();
        const reply = page.locator('.nc-thread .nc-msg-assistant').last();
        const line = reply.locator('.nc-used-row');
        await expect(line).toHaveText('TaglineClaude Haiku 5.5');
        await expect(line).toBeInViewport();
        const fit = await page.evaluate(() => {
          const h = (q) => document.querySelector(q).getBoundingClientRect().height;
          const small = [...document.querySelectorAll('.nc-thread :is(a, button)')].filter(b => b.checkVisibility() && b.getBoundingClientRect().width > 1 && b.getBoundingClientRect().height < 44).map(b => b.className);
          return { room: h('#nc-thread') / (h('#nc-thread') + h('.nc-dock')), small, wide: document.documentElement.scrollWidth <= innerWidth };
        });
        expect(fit.room).toBeGreaterThanOrEqual(0.85);
        expect(fit.small).toEqual([]);
        expect(fit.wide).toBe(true);
        // Room at both sides, and the words and the message box on the same two lines.
        const sides = await page.evaluate(() => {
          const r = (q) => document.querySelector(q).getBoundingClientRect();
          const page = r('.nc'), words = r('.nc-thread-inner'), prompt = r('#nc-prompt');
          return { left: words.left - page.left, right: page.right - words.right, box: [prompt.left - words.left, prompt.right - words.right].map(Math.abs) };
        });
        expect(sides.left).toBeGreaterThanOrEqual(22);
        expect(sides.right).toBeGreaterThanOrEqual(22);
        for (const off of sides.box) expect(off).toBeLessThanOrEqual(1);

        // Its details: over the page, closed by Escape and by a press outside, focus back where it was.
        const more = reply.getByRole('button', { name: 'Details: model, tokens and cost' });
        const sheet = page.getByRole('dialog', { name: 'Reply details' });
        await more.click();
        await expect(sheet).toContainText('Looked over your projects and chats');
        await expect(sheet.locator('dt').first()).toHaveText('Model');
        const at = await sheet.boundingBox();
        expect(Math.round(at.y + at.height)).toBe(await page.evaluate(() => innerHeight));
        await page.keyboard.press('Escape');
        await expect(sheet).toHaveCount(0);
        await expect(more).toBeFocused();
        await more.click();
        await page.mouse.click(at.x + 20, 20);
        await expect(sheet).toHaveCount(0);

        // The line opens its chat, and Back returns.
        await line.click();
        await page.waitForFunction(() => location.hash.startsWith('#/chat/'));
        await expect(page.locator('.nc-title')).toHaveText('Tagline');
        await page.goBack();
        await page.waitForSelector('.nc-head-conductor');
        await drawn(page);
      }

      // Word for word: the reply in the chat, not a copy written out again.
      await send(page, 'what did the pricing chat say, word for word?');
      await settled(page);
      const said = await page.evaluate(() => {
        const last = (id) => ChatStore.messages(id).at(-1).text;
        return { nice: last(ChatStore.conductorChat().id), chat: last(ChatStore.chats().find(c => c.title === 'Draft the pricing page').id) };
      });
      expect(said.nice).toBe('> ' + said.chat);
      await expect(page.locator('.nc-thread .nc-msg-assistant').last().locator('.monitor-quote')).toHaveText(said.chat);

      // Its conversation goes from its menu, once that is confirmed, and
      // nothing else goes with it.
      const items = page.locator('#side-ship-menu').getByRole('menuitem');
      const options = async () => {
        if (!await page.evaluate(() => document.querySelector('.app-sidebar').classList.contains('open'))) await page.locator(size === 'phone' ? '#mobile-sidebar-toggle' : '#app-float-toggle').click();
        await page.getByRole('button', { name: 'NICE options' }).click();
      };
      const remove = async (answer) => {
        await options();
        await items.filter({ hasText: 'Delete conversation' }).click();
        const ask = page.getByRole('alertdialog', { name: 'Delete the conversation with NICE?' });
        await expect(ask).toContainText('Your chats and its notes about you stay.');
        await ask.getByRole('button', { name: answer }).click();
        await expect(ask).toHaveCount(0);
      };
      await remove('Cancel');
      expect(await page.evaluate(() => ChatStore.messages(ChatStore.conductorChat().id).length)).toBe(6);
      await remove('Delete');
      await expect(page.locator('.nc-conductor-hint')).toHaveCount(1);
      await expect(page.locator('.nc-msg')).toHaveCount(0);
      await expect(page.locator('.nc-pane')).toHaveCount(0);
      expect((await store(page)).chats.map(c => c.title).sort()).toEqual(['Draft the pricing page', 'Name a coffee shop', 'Tagline']);
      // With nothing said, there is nothing to delete.
      await options();
      await expect(items).toHaveText(['Rename']);
      await page.keyboard.press('Escape');
      expect(errors).toEqual([]);
    });
  });
}
