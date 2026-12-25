/**
 * ChatShare (lib/chat-share.js) and SharedChatView: a chat as a link.
 * Pinned:
 *   - the link holds the finished messages, with files by name only, a word
 *     where a picture was, and a reply's web sources,
 *   - a chat the page that opens it would cut is not made a link at all,
 *   - it reads back the same, compressed or not, and a broken link reads as none,
 *   - the shared page shows it read-only and escapes what it holds,
 *   - "Continue this chat" copies it into the reader's chats.
 */

import { describe, it, expect, beforeEach, onTestFinished } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const mocks = installViewMocks();
loadModule('lib/markdown.js');
loadModule('lib/chat-store.js');
loadModule('lib/chat-share.js');
loadModule('lib/chat-image.js');
loadModule('views/shared-chat.js');

const chat = { title: 'Launch plan' };
const messages = [
  { role: 'user', text: 'Plan it', files: [{ name: 'brief.pdf', kind: 'pdf' }] },
  { role: 'assistant', text: 'Step **one**', model: 'claude-5-5-haiku' },
  { role: 'user', text: 'Shorter' },
  { role: 'assistant', text: 'Half way', status: 'stopped' },
  { role: 'assistant', text: 'And then', status: 'stopped', cut: true },
  { role: 'assistant', text: '', status: 'pending' },
];

beforeEach(() => {
  localStorage.clear();
  State.set('user', { id: 'u1' });
  ChatStore._reset();
});

describe('ChatShare', () => {
  it('packs the finished messages, files by name only', () => {
    expect(ChatShare.pack(chat, messages)).toEqual({ v: 1, t: 'Launch plan', m: [
      { r: 'u', x: 'Plan it', f: ['brief.pdf'] },
      { r: 'a', x: 'Step **one**', md: 'claude-5-5-haiku' },
      { r: 'u', x: 'Shorter' },
      { r: 'a', x: 'Half way\n\n*Stopped.*' },
      { r: 'a', x: 'And then\n\n*The reply was cut off before it finished.*' },
    ] });
  });

  it('says which replies were stopped, and which were cut off', () => {
    const { m } = ChatShare.pack(chat, [
      { role: 'assistant', text: 'Half way', status: 'stopped' },
      { role: 'assistant', text: 'Half a li', status: 'stopped', cut: true },
      // At the model's length limit.
      { role: 'assistant', text: 'As far as it got', cut: true },
    ]);
    expect(m.map(x => x.x)).toEqual(['Half way\n\n*Stopped.*', ...['Half a li', 'As far as it got'].map(t => t + '\n\n*The reply was cut off before it finished.*')]);
  });

  it('says where a picture was made, and lists a reply\'s web sources', () => {
    const { m } = ChatShare.pack(chat, [
      { role: 'user', text: 'A wide picture of a fox' },
      { role: 'assistant', text: '', model: 'gemini-2-5-flash-image', images: [{ name: 'fox.png' }] },
      { role: 'assistant', text: 'Two of them.', images: [{ name: 'a.png' }, { name: 'b.png' }] },
      { role: 'assistant', text: 'It rains.', sources: [{ url: 'https://example.com/a?b=<c>', title: 'The [wet] news' }, { url: 'https://example.org/' }] },
    ]);
    expect(m.map(x => x.x)).toEqual([
      'A wide picture of a fox',
      '*A picture was made here.*',
      'Two of them.\n\n*2 pictures were made here.*',
      'It rains.\n\nSources:\n- [The wet news](https://example.com/a?b=%3Cc%3E)\n- [https://example.org/](https://example.org/)',
    ]);
  });

  it('makes no link of a chat whose reader would get only a part of it', async () => {
    const many = (n) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: 'Message ' + (i + 1) }));
    const { url } = await ChatShare.link(chat, many(400));
    expect((await ChatShare.decode(url.split('#/shared/')[1])).messages.at(-1).text).toBe('Message 400');
    expect(await ChatShare.link(chat, many(401))).toEqual({ error: 'too-long' });
    const long = await ChatShare.link(chat, [{ role: 'user', text: 'x'.repeat(200000) }]);
    expect((await ChatShare.decode(long.url.split('#/shared/')[1])).messages[0].text).toHaveLength(200000);
    expect(await ChatShare.link(chat, [{ role: 'user', text: 'x'.repeat(200001) }])).toEqual({ error: 'too-long' });
  });

  it('reads a link back as it was made, and a broken one as nothing', async () => {
    const data = await ChatShare.encode(chat, messages);
    expect(data).toMatch(/^[zj][A-Za-z0-9_-]+$/);
    const back = await ChatShare.decode(data);
    expect(back.title).toBe('Launch plan');
    expect(back.messages).toEqual([
      { role: 'user', text: 'Plan it', model: null, files: ['brief.pdf'] },
      { role: 'assistant', text: 'Step **one**', model: 'claude-5-5-haiku', files: [] },
      { role: 'user', text: 'Shorter', model: null, files: [] },
      { role: 'assistant', text: 'Half way\n\n*Stopped.*', model: null, files: [] },
      { role: 'assistant', text: 'And then\n\n*The reply was cut off before it finished.*', model: null, files: [] },
    ]);
    expect(await ChatShare.decode(data.slice(0, 12))).toBeNull();
    expect(await ChatShare.decode('x' + data.slice(1))).toBeNull();
    expect(await ChatShare.decode('j' + btoa('{"v":2,"m":[]}').replace(/=+$/, ''))).toBeNull();
  });

  it('says when there is nothing to share', async () => {
    expect(await ChatShare.link(chat, [])).toEqual({ error: 'empty' });
    const r = await ChatShare.link(chat, messages);
    expect(r.url).toContain('#/shared/');
    expect(r.long).toBe(false);
  });

  it('makes a link to the site from the desktop app, whose own address opens nowhere else', async () => {
    onTestFinished(() => { delete window.NiceDesktop; });
    const here = await ChatShare.link(chat, messages);
    expect(here.url.startsWith(location.origin + location.pathname + '#/shared/')).toBe(true);
    window.NiceDesktop = { isDesktop: true };
    const desk = await ChatShare.link(chat, messages);
    expect(desk.url.startsWith('https://laforgeos.com/app/#/shared/')).toBe(true);
    // The same chat either way.
    expect(desk.url.split('#/shared/')[1]).toBe(here.url.split('#/shared/')[1]);
  });

  it('makes a link to the site from the phone app, whose page is on the phone', async () => {
    globalThis.NativeApp = { isApp: () => true };
    onTestFinished(() => { delete globalThis.NativeApp; });
    const { url } = await ChatShare.link(chat, messages);
    expect(url.startsWith('https://laforgeos.com/app/#/shared/')).toBe(true);
  });
});

describe('SharedChatView', () => {
  it('shows the shared chat read-only, escaped, and continues it as the reader\'s own', async () => {
    const data = await ChatShare.encode({ title: '<b>Plan</b>' }, [{ role: 'user', text: '<img src=x onerror=alert(1)>' }, { role: 'assistant', text: 'Fine', model: 'claude-5-5-haiku' }]);
    const el = document.createElement('div');
    document.body.appendChild(el);
    await SharedChatView.render(el, { data });
    expect(el.querySelector('.nc-title').textContent).toBe('<b>Plan</b>');
    expect(el.querySelector('.nc-bubble').textContent).toBe('<img src=x onerror=alert(1)>');
    // Whose it is, as its place on the right says: for a screen reader.
    expect(el.querySelector('.nc-msg-user .sr-only').textContent).toBe('They said: ');
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('#nc-input')).toBeNull();
    // Pressed twice, as on a double-click, it is still one copy.
    el.querySelector('[data-act="continue"]').click();
    el.querySelector('[data-act="continue"]').click();
    expect(ChatStore.chats()).toHaveLength(1);
    const [mine] = ChatStore.chats();
    expect(mine.title).toBe('<b>Plan</b>');
    expect(ChatStore.messages(mine.id).map(m => m.role + ':' + m.text)).toEqual(['user:<img src=x onerror=alert(1)>', 'assistant:Fine']);
    expect(mocks.Router.navigate).toHaveBeenCalledWith('#/chat/' + encodeURIComponent(mine.id));
    SharedChatView.destroy();
    el.remove();
  });

  it('draws the pictures, the sources and the end of a reply as a chat does', async () => {
    const data = await ChatShare.encode(chat, [
      { role: 'assistant', text: '', model: ChatImage.MODEL, images: [{ name: 'fox.png' }] },
      { role: 'assistant', text: 'It rains.', sources: [{ url: 'https://example.com/wet_(news)?q=a)b', title: 'The [wet] news' }] },
      { role: 'assistant', text: 'Half a li', status: 'stopped', cut: true },
      { role: 'assistant', text: 'Busy. Try again.', status: 'error' },
    ]);
    const el = document.createElement('div');
    await SharedChatView.render(el, { data });
    expect([...el.querySelectorAll('.nc-md')].map(n => n.textContent)).toEqual(['A picture was made here.', 'It rains.Sources:The wet news', 'Half a liThe reply was cut off before it finished.', 'This reply failed.']);
    expect([...el.querySelectorAll('.nc-md a')].map(a => a.href)).toEqual(['https://example.com/wet_%28news%29?q=a%29b']);
    expect(el.querySelector('.nc-who').textContent).toBe('Gemini 2.5 Flash Image');
    SharedChatView.destroy();
  });

  it('says a broken link opens no chat', async () => {
    const el = document.createElement('div');
    await SharedChatView.render(el, { data: 'zbroken' });
    expect(el.querySelector('h2').textContent).toBe("This link doesn't open a chat");
    SharedChatView.destroy();
  });
});
