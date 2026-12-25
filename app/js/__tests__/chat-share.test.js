/**
 * ChatShare (lib/chat-share.js) and SharedChatView: a chat as a link.
 * Pinned:
 *   - the link holds the finished messages, with files by name only,
 *   - it reads back the same, compressed or not, and a broken link reads as none,
 *   - the shared page shows it read-only and escapes what it holds,
 *   - "Continue this chat" copies it into the reader's chats.
 */

import { describe, it, expect, beforeEach, onTestFinished } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const mocks = installViewMocks();
loadModule('lib/chat-store.js');
loadModule('lib/chat-share.js');
loadModule('views/shared-chat.js');

const chat = { title: 'Launch plan' };
const messages = [
  { role: 'user', text: 'Plan it', files: [{ name: 'brief.pdf', kind: 'pdf' }] },
  { role: 'assistant', text: 'Step **one**', model: 'claude-5-5-haiku' },
  { role: 'user', text: 'Shorter' },
  { role: 'assistant', text: 'Half way', status: 'stopped' },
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
      { r: 'a', x: 'Half way\n\n_Stopped._' },
    ] });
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
      { role: 'assistant', text: 'Half way\n\n_Stopped._', model: null, files: [] },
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
    el.querySelector('[data-act="continue"]').click();
    const [mine] = ChatStore.chats();
    expect(mine.title).toBe('<b>Plan</b>');
    expect(ChatStore.messages(mine.id).map(m => m.role + ':' + m.text)).toEqual(['user:<img src=x onerror=alert(1)>', 'assistant:Fine']);
    expect(mocks.Router.navigate).toHaveBeenCalledWith('#/chat/' + encodeURIComponent(mine.id));
    SharedChatView.destroy();
    el.remove();
  });

  it('says a broken link opens no chat', async () => {
    const el = document.createElement('div');
    await SharedChatView.render(el, { data: 'zbroken' });
    expect(el.querySelector('h2').textContent).toBe("This link doesn't open a chat");
    SharedChatView.destroy();
  });
});
