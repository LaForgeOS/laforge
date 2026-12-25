/**
 * RemoteView (views/remote.js): the phone's side of Remote, and the
 * computer's pairing page. Pinned here:
 *   - an answer names the question that was on screen, its buttons wait
 *     for the computer once tapped, and come back if the question is still
 *     there or the computer goes quiet,
 *   - a question too long to show whole can only be denied from the phone,
 *   - a phone told the computer isn't answering keeps trying, so it comes
 *     back by itself when La Forge is opened there,
 *   - it finds out by itself when the computer goes quiet, or when its own
 *     connection is lost, and says which of the two it is,
 *   - a message stays the user's until the computer has it: turned down,
 *     unsent or unanswered, it is put back in the box,
 *   - a pairing link is judged once the session is known, and one that
 *     failed can be scanned again,
 *   - Cancel on the computer's code calls the pairing off at RemoteHost,
 *   - what Code does on the computer is on screen only while this device is
 *     signed in to that computer's account,
 *   - a plan can be answered from the phone, as on the computer.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const mocks = installViewMocks();
loadModule('lib/remote.js');
loadModule('views/remote.js');

// A fake Realtime: channels by topic, every message to the other members.
// As with the real one, a channel is joined a moment after it is asked for.
function fakeSB() {
  const topics = new Map();
  return {
    client: {
      channel(topic) {
        const members = topics.get(topic) || new Set();
        topics.set(topic, members);
        const ch = {
          handler: null,
          on(_t, _f, fn) { ch.handler = fn; return ch; },
          subscribe(cb) { members.add(ch); ch.say = cb; setImmediate(() => cb('SUBSCRIBED')); return ch; },
          async send({ payload }) { for (const m of members) if (m !== ch && m.handler) await m.handler({ payload }); return 'ok'; },
        };
        return ch;
      },
      removeChannel(ch) { for (const m of topics.values()) m.delete(ch); },
    },
  };
}

const KEY = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const hostPair = { id: 'p1', key: KEY, role: 'host', name: 'your Mac' };          // as the phone keeps it
const asComputer = { id: 'p1', key: KEY, role: 'remote', name: 'iPhone' };        // as the computer keeps it

// Sealing is real crypto: it finishes on the event loop, not on a timer,
// and after as many turns of it as the machine takes (twelve turns were
// over before the first seal on the CI runner). So the crypto in flight is
// counted, and the loop is turned until none has been for twelve turns.
// REMOTE_TEST_SLOW_CRYPTO=40 makes every seal take that many turns more,
// which is how a slow runner is tried here.
const sealing = { n: 0, slow: Number(process.env.REMOTE_TEST_SLOW_CRYPTO) || 0 };
for (const m of ['digest', 'importKey', 'encrypt', 'decrypt']) {
  const real = crypto.subtle[m].bind(crypto.subtle);
  Object.defineProperty(crypto.subtle, m, { configurable: true, writable: true, value: async (...a) => {
    sealing.n++;
    try {
      const out = await real(...a);
      for (let i = 0; i < sealing.slow; i++) await new Promise(r => setImmediate(r));
      return out;
    } finally { sealing.n--; }
  } });
}
const settle = async () => {
  for (let quiet = 0, i = 0; quiet < 12 && i < 20000; i++) {
    await new Promise(r => setImmediate(r));
    quiet = sealing.n ? 0 : quiet + 1;
  }
};
const SNAP = { folder: 'site', model: 'Sonnet', busy: false, thread: [{ role: 'user', text: 'hi' }], ask: null };

let el, computer;
/* The computer, played by the test: it joins the pair's channel, keeps what
   the phone said, and answers as told (reply(body) → a body, bodies or nothing). */
async function attachComputer(reply = () => ({ t: 'snap', s: SNAP })) {
  const heard = [];
  const c = { heard, reply, link: null, say: async (body) => { await c.link.send(body); await settle(); } };
  c.link = await Remote.connect(asComputer, async (body) => {
    heard.push(body);
    const out = c.reply(body);
    for (const b of [].concat(out || [])) await c.link.send(b);
  });
  computer = c;
  return c;
}
async function openPhone() {
  Remote.savePair(hostPair);
  RemoteView.render(el);
  await settle();
}
const q = (sel) => el.querySelector(sel);
const statusText = () => q('.remote-status-text').textContent;
const type = (text) => { q('#remote-input').value = text; q('#remote-prompt').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true })); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  globalThis.SB = fakeSB();
  State.set('user', { id: 'u1' });
  delete window.NiceDesktop;
  delete window.Capacitor;
  el = document.createElement('div');
  document.body.appendChild(el);
  computer = null;
});
afterEach(() => {
  RemoteView.destroy();
  if (computer) computer.link.close();
  vi.useRealTimers();
  delete window.NiceDesktop; delete window.Capacitor; delete globalThis.RemoteHostStub;
});

describe('RemoteView on the phone: answering a question', () => {
  const ask = { id: 'r-1', kind: 'run', cost: false, question: 'Allow Code to run this command?', detail: '$ npm test', always: 'Always allow npm test' };
  const asking = (over = {}) => ({ ...SNAP, busy: true, ask: { ...ask, ...over } });
  const btn = (which) => q(`.code-ask [data-answer="${which}"]`);

  it('names the question it answers', async () => {
    await attachComputer(() => ({ t: 'snap', s: asking() }));
    await openPhone();
    expect(q('.code-ask').dataset.ask).toBe('r-1');
    computer.reply = () => null;
    btn('always').click();
    await settle();
    expect(computer.heard.at(-1)).toMatchObject({ t: 'answer', ask: 'r-1', ok: true, always: true, user: 'u1' });
  });

  it('sends one answer for two taps, and holds the buttons until the computer replies', async () => {
    await attachComputer(() => ({ t: 'snap', s: asking() }));
    await openPhone();
    computer.reply = () => null;
    btn('once').click();
    await settle();
    expect(btn('once').disabled).toBe(true);
    expect(btn('always').disabled).toBe(true);
    expect(btn('deny').disabled).toBe(true);
    btn('once').click();
    btn('always').click();
    await settle();
    expect(computer.heard.filter(b => b.t === 'answer')).toHaveLength(1);
  });

  it('gives the buttons back when the same question is still there', async () => {
    await attachComputer(() => ({ t: 'snap', s: asking() }));
    await openPhone();
    computer.reply = () => null;
    btn('once').click();
    await settle();
    expect(btn('once').disabled).toBe(true);
    // The answer was lost: the computer's next word is the same question.
    await computer.say({ t: 'snap', s: asking() });
    expect(btn('once').disabled).toBe(false);
    btn('deny').click();
    await settle();
    expect(computer.heard.filter(b => b.t === 'answer')).toHaveLength(2);
    expect(computer.heard.at(-1)).toMatchObject({ t: 'answer', ask: 'r-1', ok: false });
  });

  it('gives the buttons back when the computer stops answering', async () => {
    await attachComputer(() => ({ t: 'snap', s: asking() }));
    await openPhone();
    computer.reply = () => null;
    btn('once').click();
    await settle();
    expect(btn('once').disabled).toBe(true);
    vi.advanceTimersByTime(6100);
    expect(statusText()).toContain("isn't answering");
    expect(btn('once').disabled).toBe(false);
  });

  it('shows a new question with live buttons', async () => {
    await attachComputer(() => ({ t: 'snap', s: asking() }));
    await openPhone();
    computer.reply = () => null;
    btn('once').click();
    await settle();
    await computer.say({ t: 'snap', s: asking({ id: 'r-2', detail: '$ rm -rf build', always: '' }) });
    expect(q('.code-ask').dataset.ask).toBe('r-2');
    expect(q('.code-ask-pre').textContent).toBe('$ rm -rf build');
    expect(btn('once').disabled).toBe(false);
  });

  it('offers only Deny for a command too long to show whole', async () => {
    await attachComputer(() => ({ t: 'snap', s: asking({ cut: true, left: 30000, detail: '$ echo aaa\n…' }) }));
    await openPhone();
    expect(btn('once')).toBeNull();
    expect(btn('always')).toBeNull();
    expect(btn('deny')).toBeTruthy();
    expect(q('.code-ask').textContent).toContain('Too long to show here. Answer it on your computer.');
  });

  it('offers only Deny for a cut question of a kind it does not know', async () => {
    await attachComputer(() => ({ t: 'snap', s: asking({ kind: 'something-new', cut: true }) }));
    await openPhone();
    expect(btn('once')).toBeNull();
    expect(btn('always')).toBeNull();
    expect(btn('deny')).toBeTruthy();
  });

  it('says how much of a long edit is not shown, and still takes the answer', async () => {
    await attachComputer(() => ({ t: 'snap', s: asking({ kind: 'edit', question: 'Allow Code to edit a.js?', cut: true, left: 1234, always: 'Allow all edits this session' }) }));
    await openPhone();
    expect(btn('once')).toBeTruthy();
    expect(q('.code-ask').textContent).toContain('1,234 more characters are not shown here');
    expect(q('.code-ask').textContent).not.toContain('Too long to show');
  });
});

describe('RemoteView on the phone: the conversation', () => {
  it('names the files sent with a message, which can be files alone', async () => {
    await attachComputer(() => ({ t: 'snap', s: { folder: 'proj', model: 'M', busy: false, working: '', out: '', ask: null, thread: [{ role: 'user', text: '', files: ['plan.md', '<b>.txt'] }] } }));
    await openPhone();
    expect([...el.querySelectorAll('.code-msg-user .nc-file-name')].map(n => n.textContent)).toEqual(['plan.md', '<b>.txt']);
  });
});

describe('RemoteView on the phone: a computer that was away', () => {
  it('comes back by itself once La Forge is open on the computer', async () => {
    await openPhone();
    expect(statusText()).toBe('Reaching your Mac…');
    vi.advanceTimersByTime(6100);
    expect(statusText()).toBe("Your Mac isn't answering. Open La Forge there and keep it running.");
    expect(q('#remote-input').disabled).toBe(true);
    // The user opens La Forge on the Mac, and touches nothing on the phone.
    await attachComputer();
    vi.advanceTimersByTime(5100);
    await settle();
    expect(computer.heard[0]).toMatchObject({ t: 'hello', user: 'u1' });
    expect(statusText()).toBe('site · Sonnet');
    expect(q('#remote-input').disabled).toBe(false);
  });

  it('still says so after six seconds: trying again does not keep it on Reaching', async () => {
    await openPhone();
    vi.advanceTimersByTime(5100);
    expect(statusText()).toBe('Reaching your Mac…');
    vi.advanceTimersByTime(1000);
    expect(statusText()).toContain("isn't answering");
    vi.advanceTimersByTime(30000);
    expect(statusText()).toContain("isn't answering");
  });

  it('stops trying once the computer answers, and when the page is left', async () => {
    await openPhone();
    vi.advanceTimersByTime(6100);
    await attachComputer();
    vi.advanceTimersByTime(5100);
    await settle();
    const hellos = () => computer.heard.filter(b => b.t === 'hello').length;
    expect(hellos()).toBe(1);
    vi.advanceTimersByTime(30000);
    await settle();
    expect(hellos()).toBe(1);
    // Away again, then the page is left: nothing more is sent.
    computer.reply = () => null;
    type('hello there');
    await settle();
    vi.advanceTimersByTime(6100);
    expect(statusText()).toContain("isn't answering");
    RemoteView.destroy();
    const before = computer.heard.length;
    vi.advanceTimersByTime(30000);
    await settle();
    expect(computer.heard.length).toBe(before);
  });

  it('asks again when La Forge is opened again on the computer, so what it shows is not from before', async () => {
    await attachComputer(() => ({ t: 'snap', s: { ...SNAP, busy: true } }));
    await openPhone();
    expect(el.textContent).toContain('Stop');
    computer.reply = () => ({ t: 'snap', s: SNAP });
    const n = computer.heard.length;
    await computer.say({ t: 'here' });
    expect(computer.heard.slice(n)).toEqual([{ t: 'hello', device: expect.any(String), user: 'u1' }]);
    expect(el.textContent).not.toContain('Stop');
  });

  it('does not try while the page is hidden', async () => {
    await openPhone();
    vi.advanceTimersByTime(6100);
    await attachComputer();
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    vi.advanceTimersByTime(20000);
    await settle();
    expect(computer.heard).toEqual([]);
    vis.mockRestore();
  });
});

describe('RemoteView on the phone: a connection that ends without a word', () => {
  const pass = async (ms) => { for (let t = 0; t < ms; t += 1000) { vi.advanceTimersByTime(1000); await settle(); } };
  const busy = { ...SNAP, busy: true, working: 'Working…' };
  afterEach(() => vi.restoreAllMocks());

  it('says the computer is gone within half a minute, and no longer that it is working', async () => {
    await attachComputer(() => ({ t: 'snap', s: busy }));
    await openPhone();
    expect(statusText()).toBe('site · Sonnet');
    expect(el.textContent).toContain('Working…');
    // The Mac goes to sleep: no goodbye.
    computer.link.close();
    await pass(32000);
    expect(statusText()).toBe("Your Mac isn't answering. Open La Forge there and keep it running.");
    expect(q('.remote-status .status-dot').className).toContain('dot-r');
    // Told to a screen reader, and once.
    const said = q('.remote-status-text'), words = said.firstChild;
    expect(said.getAttribute('role')).toBe('status');
    await pass(3000);
    expect(said.firstChild).toBe(words);
    expect(el.textContent).not.toContain('Working…');
    expect(q('#remote-thread').textContent).toContain('hi');
  });

  it('leaves the box open to someone typing in it, and sends nothing until the computer is back', async () => {
    await attachComputer();
    await openPhone();
    const input = q('#remote-input');
    input.focus(); input.value = 'Half a sentence';
    computer.link.close();
    await pass(32000);
    expect(statusText()).toBe("Your Mac isn't answering. Open La Forge there and keep it running.");
    expect(input.disabled).toBe(false);
    expect(document.activeElement).toBe(input);
    q('#remote-prompt').dispatchEvent(new Event('submit', { cancelable: true }));
    expect(input.value).toBe('Half a sentence');
    input.blur();
    await pass(6000);
    expect(input.disabled).toBe(true);
  });

  it('stays connected to a computer that has nothing to say, and asks it only while it is quiet and the page is in front', async () => {
    await attachComputer();
    await openPhone();
    const asked = () => computer.heard.filter(b => b.t === 'get').length;
    await pass(60000);
    expect(statusText()).toBe('site · Sonnet');
    expect(asked()).toBe(2);
    // While Code works there the computer speaks by itself.
    for (let i = 0; i < 12; i++) { await computer.say({ t: 'snap', s: busy }); await pass(5000); }
    expect(asked()).toBe(2);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await pass(60000);
    expect(asked()).toBe(2);
    expect(statusText()).toBe('site · Sonnet');
  });

  it('says when it is this device that lost the connection, and comes back with it', async () => {
    await attachComputer();
    let phone = null;
    const channel = SB.client.channel;
    SB.client.channel = (...a) => (phone = channel(...a));
    await openPhone();
    const send = phone.send;
    phone.send = async () => 'error';
    phone.say('CHANNEL_ERROR');
    expect(statusText()).toBe('Lost the connection. Trying again…');
    expect(q('#remote-input').disabled).toBe(true);
    const line = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await pass(5000);
    expect(statusText()).toBe('This device is offline.');
    line.mockReturnValue(true);
    phone.send = send;
    phone.say('SUBSCRIBED');
    await settle();
    expect(statusText()).toBe('site · Sonnet');
    expect(q('#remote-input').disabled).toBe(false);
  });
});

describe('RemoteView on the phone: a message that did not go', () => {
  it('puts the message back when the computer turns it down', async () => {
    await attachComputer((b) => (b.t === 'send' ? [{ t: 'sent', id: b.id || '', why: 'Code is still working on the last message.' }, { t: 'snap', s: SNAP }] : { t: 'snap', s: SNAP }));
    await openPhone();
    type('a long prompt, typed on a phone');
    expect(q('#remote-input').value).toBe('');
    await settle();
    expect(q('#remote-input').value).toBe('a long prompt, typed on a phone');
    expect(q('.code-msg-error').textContent).toBe('Code is still working on the last message.');
  });

  it('leaves the box empty once the computer has the message', async () => {
    await attachComputer((b) => (b.t === 'send' ? [{ t: 'sent', id: b.id || '', why: '' }, { t: 'snap', s: SNAP }] : { t: 'snap', s: SNAP }));
    await openPhone();
    type('run the tests');
    await settle();
    expect(computer.heard.at(-1)).toMatchObject({ t: 'send', text: 'run the tests' });
    expect(q('#remote-input').value).toBe('');
    vi.advanceTimersByTime(30000);
    expect(q('#remote-input').value).toBe('');
    expect(q('.code-msg-error')).toBeNull();
  });

  it('puts the message back when it could not be sent', async () => {
    await attachComputer();
    await openPhone();
    // The channel refuses everything from here on.
    vi.spyOn(SB.client, 'channel');
    const real = Remote.connect;
    RemoteView.destroy();
    Remote.connect = async (...a) => { const link = await real(...a); const send = link.send; link.send = async (b) => (b.t === 'send' ? false : send(b)); return link; };
    try {
      RemoteView.render(el);
      await settle();
      type('do not lose me');
      await settle();
      expect(q('#remote-input').value).toBe('do not lose me');
      expect(q('.code-msg-error').textContent).toBe("That message didn't go. Send it again.");
    } finally { Remote.connect = real; }
  });

  it('puts the message back when nothing is heard, and says it may have arrived', async () => {
    await attachComputer();
    await openPhone();
    computer.reply = () => null;
    type('are you there');
    await settle();
    expect(q('#remote-input').value).toBe('');
    vi.advanceTimersByTime(6100);
    expect(statusText()).toContain("isn't answering");
    expect(q('#remote-input').value).toBe('are you there');
    // Back again: the note says what to check.
    await computer.say({ t: 'snap', s: SNAP });
    expect(q('.code-msg-error').textContent).toBe('That message may not have reached Code. Look at the thread before you send it again.');
    expect(q('#remote-input').value).toBe('are you there');
  });

  it('takes the message back out when the computer says, late, that it has it', async () => {
    await attachComputer();
    await openPhone();
    computer.reply = () => null;
    type('slow but sure');
    await settle();
    const sent = computer.heard.at(-1);
    vi.advanceTimersByTime(6100);
    expect(q('#remote-input').value).toBe('slow but sure');
    await computer.say({ t: 'sent', id: sent.id, why: '' });
    expect(q('#remote-input').value).toBe('');
    expect(q('.code-msg-error')).toBeNull();
  });

  it('leaves alone what was typed since', async () => {
    await attachComputer();
    await openPhone();
    computer.reply = () => null;
    type('first');
    await settle();
    const sent = computer.heard.at(-1);
    q('#remote-input').value = 'second, half typed';
    await computer.say({ t: 'sent', id: sent.id, why: 'Code is still working on the last message.' });
    expect(q('#remote-input').value).toBe('second, half typed');
  });
});

describe('RemoteView on the phone: whose work it shows', () => {
  const secret = { ...SNAP, thread: [{ role: 'user', text: 'secret work' }] };
  const thread = () => q('#remote-thread').textContent;
  const SIGN_IN = 'Sign in to La Forge on this device first, with the same account as your computer.';
  const OTHER = 'This device and your computer are signed in to different La Forge accounts.';
  const hellos = (c) => c.heard.filter(b => b.t === 'hello').map(b => b.user);

  it('asks a signed-out device to sign in, says nothing to the computer, and connects once it is signed in', async () => {
    State.set('user', null);
    const c = await attachComputer(() => ({ t: 'snap', s: secret }));
    await openPhone();
    expect(statusText()).toBe(SIGN_IN);
    expect(c.heard).toEqual([]);
    State.set('user', { id: 'u1' });
    await settle();
    expect(hellos(c)).toEqual(['u1']);
    expect(thread()).toContain('secret work');
  });

  it('clears the screen when the device is signed out, and shows nothing sent after that', async () => {
    const c = await attachComputer(() => ({ t: 'snap', s: secret }));
    await openPhone();
    expect(thread()).toContain('secret work');
    State.set('user', { id: 'u1', is_admin: true });   // the same person
    expect(thread()).toContain('secret work');
    State.set('user', null);
    expect(thread()).not.toContain('secret work');
    expect(statusText()).toBe(SIGN_IN);
    await c.say({ t: 'snap', s: secret });
    expect(thread()).not.toContain('secret work');
    expect(q('#remote-input').disabled).toBe(true);
  });

  it('asks nothing of a computer that was paired by another account', async () => {
    const c = await attachComputer(() => ({ t: 'snap', s: secret }));
    Remote.savePair({ ...hostPair, user: 'u1' });
    State.set('user', { id: 'u2' });
    RemoteView.render(el);
    await settle();
    expect(statusText()).toBe(OTHER);
    expect(c.heard).toEqual([]);
    // Unpairing is still offered.
    expect(q('[data-act="forget"]')).not.toBeNull();
  });

  it('clears the screen when the computer turns it away, keeps asking, and comes back by itself', async () => {
    let ok = true;
    const c = await attachComputer((b) => (ok ? { t: 'snap', s: secret } : { t: 'refused', why: OTHER }));
    await openPhone();
    ok = false;
    type('one more thing');
    await settle();
    expect(statusText()).toBe(OTHER);
    expect(thread()).not.toContain('secret work');
    expect(q('#remote-input').value).toBe('one more thing');   // it did not go
    const before = hellos(c).length;
    vi.advanceTimersByTime(5000);
    await settle();
    expect(hellos(c).length).toBe(before + 1);
    expect(statusText()).toBe(OTHER);
    ok = true;
    vi.advanceTimersByTime(5000);
    await settle();
    expect(statusText()).toBe('site · Sonnet');
    expect(thread()).toContain('secret work');
    // The reason is past: it is no error in the thread.
    expect(thread()).not.toContain(OTHER);
  });

  it('waits for a session that is still being restored', async () => {
    State._reset();
    const c = await attachComputer();
    await openPhone();
    expect(statusText()).toBe('Reaching your Mac…');
    expect(c.heard).toEqual([]);
    State.set('user', { id: 'u1' });
    await settle();
    expect(hellos(c)).toEqual(['u1']);
    expect(statusText()).toBe('site · Sonnet');
  });

  it('keeps with a pairing which account it was made for', () => {
    const { link } = Remote.newPairing({ name: 'your Mac', userId: 'u1' });
    localStorage.clear();
    expect(RemoteView.acceptLink(link)).toBe('');
    expect(Remote.pairs()[0]).toMatchObject({ role: 'host', user: 'u1' });
  });
});

// The whole thread was drawn again with every word from the computer, in a
// live region: a screen reader read all of it out each time.
describe('RemoteView on the phone: read out by a screen reader', () => {
  const said = (text) => ({ role: 'assistant', text });
  const step = { role: 'tool', title: 'Read a.js', detail: 'x', status: 'ok' };
  const msgs = () => [...el.querySelectorAll('#remote-thread > *')];
  const live = (n) => n.closest('[aria-live]').getAttribute('aria-live');

  it('adds what is new to the thread, and leaves the rest as it is', async () => {
    const thread = [{ role: 'user', text: 'one' }, step, said('two')];
    const c = await attachComputer(() => ({ t: 'snap', s: { ...SNAP, thread } }));
    await openPhone();
    const old = msgs();
    expect(old[0].textContent).toBe('You said: one');
    expect(old.map(live)).toEqual(['off', 'off', 'off']);
    old[1].open = true;
    thread.push(said('three'));
    await c.say({ t: 'snap', s: { ...SNAP, thread, busy: true, out: 'line 1' } });
    expect(old.map(n => n.isConnected)).toEqual([true, true, true]);
    expect(live(msgs()[3])).toBe('polite');
    // A running command's output comes a line at a time: it is not read out.
    expect(live(q('.code-working-out'))).toBe('off');
    // The computer sends the last messages only: the first one leaves.
    const three = msgs()[3];
    thread.shift();
    thread.push(said('four'));
    await c.say({ t: 'snap', s: { ...SNAP, thread, busy: true, out: 'line 1\nline 2' } });
    expect(msgs().slice(0, 4).map(n => n.textContent.trim())).toEqual(['Read a.jsx', 'two', 'three', 'four']);
    expect([...old, three].map(n => n.isConnected)).toEqual([false, true, true, true]);
    expect(old[1].open).toBe(true);
    expect(q('.code-working-out').textContent).toBe('line 1\nline 2');
    await c.say({ t: 'snap', s: { ...SNAP, thread } });
    expect(msgs()).toHaveLength(4);
  });

  it('reads a question that waits when the page is opened, once', async () => {
    const ask = { id: 'r-1', kind: 'run', cost: false, question: 'Allow Code to run this command?', detail: '$ npm test' };
    await attachComputer((b) => (b.t === 'answer' ? null : { t: 'snap', s: { ...SNAP, busy: true, ask } }));
    await openPhone();
    const card = q('.code-ask');
    expect(live(card)).toBe('polite');
    card.querySelector('[data-answer="once"]').click();
    await settle();
    expect(q('.code-ask')).toBe(card);
    expect(card.querySelector('[data-answer="once"]').disabled).toBe(true);
  });
});

describe('RemoteView on the phone: a plan', () => {
  const planned = { ...SNAP, plan: { id: 'p-1' } };
  const btn = (to) => q(`.code-plan [data-plan="${to}"]`);

  it('offers what the computer offers, and sends one answer that names the plan', async () => {
    const c = await attachComputer((b) => (b.t === 'plan' ? null : { t: 'snap', s: planned }));
    await openPhone();
    expect([...el.querySelectorAll('.code-plan [data-plan]')].map(b => b.textContent)).toEqual(['Yes, accept edits', 'Yes, ask first', 'Keep planning']);
    btn('ask').click();
    btn('edits') && btn('edits').click();
    await settle();
    expect(c.heard.filter(b => b.t === 'plan')).toEqual([{ t: 'plan', to: 'ask', plan: 'p-1', user: 'u1' }]);
    expect(btn('ask').disabled).toBe(true);
    // Carried out: the card goes with the next word from the computer.
    await c.say({ t: 'snap', s: { ...SNAP, busy: true } });
    expect(q('.code-plan')).toBeNull();
  });

  it('says why a go-ahead could not go out, and gives the buttons back', async () => {
    const c = await attachComputer((b) => (b.t === 'plan' ? [{ t: 'sent', why: 'Open a folder in Code on your computer first.' }, { t: 'snap', s: planned }] : { t: 'snap', s: planned }));
    await openPhone();
    btn('edits').click();
    await settle();
    expect(q('#remote-thread').textContent).toContain('Open a folder in Code on your computer first.');
    expect(btn('edits').disabled).toBe(false);
    expect(c.heard.filter(b => b.t === 'plan')).toHaveLength(1);
  });
});

describe('RemoteView.listen: pairing links', () => {
  let app, link, launch;
  beforeEach(() => {
    State._reset();   // the session is not restored yet
    link = Remote.newPairing({ name: 'your Mac', userId: 'u1' }).link;
    localStorage.clear();
    app = { open: null, addListener: vi.fn((name, fn) => { if (name === 'appUrlOpen') app.open = fn; }), getLaunchUrl: vi.fn(() => launch) };
    launch = Promise.resolve(null);
    window.Capacitor = { Plugins: { App: app } };
  });
  const hosts = () => Remote.pairs().filter(p => p.role === 'host');
  const toasts = () => Notify.send.mock.calls.map(c => c[0].title);

  it('takes the same link again after a failed try', async () => {
    State.set('user', null);   // known to be signed out
    RemoteView.listen();
    await settle();
    app.open({ url: link });
    expect(toasts()).toEqual(["Couldn't pair"]);
    expect(Notify.send.mock.calls[0][0].message).toContain('Sign in to La Forge on this device first');
    expect(hosts()).toEqual([]);
    // They sign in, and scan the same code.
    State.set('user', { id: 'u1' });
    vi.advanceTimersByTime(30000);
    app.open({ url: link });
    expect(toasts()).toEqual(["Couldn't pair", 'Paired']);
    expect(hosts()).toHaveLength(1);
  });

  it('judges a link that started the app once the session is restored', async () => {
    launch = Promise.resolve({ url: link });
    RemoteView.listen();
    await settle();
    expect(toasts()).toEqual([]);
    expect(hosts()).toEqual([]);
    State.set('user', { id: 'u1' });
    expect(toasts()).toEqual(['Paired']);
    expect(hosts()).toHaveLength(1);
    // Later changes to the account pair nothing again.
    State.set('user', { id: 'u1', is_admin: false });
    expect(toasts()).toEqual(['Paired']);
  });

  it('says to sign in as soon as the session is known to be none', async () => {
    launch = Promise.resolve({ url: link });
    RemoteView.listen();
    await settle();
    State.set('user', null);
    expect(toasts()).toEqual(["Couldn't pair"]);
    expect(hosts()).toEqual([]);
    State.set('user', { id: 'u1' });
    expect(hosts()).toEqual([]);
  });

  it('gives up waiting for the session after ten seconds', async () => {
    launch = Promise.resolve({ url: link });
    RemoteView.listen();
    await settle();
    vi.advanceTimersByTime(9000);
    expect(toasts()).toEqual([]);
    vi.advanceTimersByTime(1500);
    expect(toasts()).toEqual(["Couldn't pair"]);
    // The link is no longer held: signing in later pairs nothing by itself.
    State.set('user', { id: 'u1' });
    expect(hosts()).toEqual([]);
  });

  it('takes a link once when it comes as the launch link and as an open event', async () => {
    State.set('user', { id: 'someone-else' });
    launch = Promise.resolve({ url: link });
    RemoteView.listen();
    app.open({ url: link });
    await settle();
    expect(toasts()).toEqual(["Couldn't pair"]);
  });

  it('takes the link that started the app once, however often Android hands it back', async () => {
    State.set('user', { id: 'u1' });
    launch = Promise.resolve({ url: link });
    RemoteView.listen();
    await settle();
    expect(toasts()).toEqual(['Paired']);
    // Days later, the code long run out and the computer unpaired: the app
    // is started again, and is given the same link.
    Remote.removePair(hosts()[0].id);
    vi.advanceTimersByTime(86400000);
    RemoteView.listen();
    app.open({ url: link });   // it comes as an open event as well
    await settle();
    expect(toasts()).toEqual(['Paired']);
    expect(hosts()).toEqual([]);
    // One scanned while the app runs is a new try, and is told how it went.
    vi.advanceTimersByTime(3000);
    app.open({ url: link });
    expect(toasts()).toEqual(['Paired', "Couldn't pair"]);
    // And so is another code that starts it.
    launch = Promise.resolve({ url: Remote.newPairing({ name: 'your Mac', userId: 'u1' }).link });
    RemoteView.listen();
    await settle();
    expect(toasts()).toEqual(['Paired', "Couldn't pair", 'Paired']);
  });

  it('tries a code that failed again at the next start, and says nothing more once it has run out', async () => {
    State.set('user', { id: 'someone-else' });
    launch = Promise.resolve({ url: link });
    RemoteView.listen();
    await settle();
    expect(Notify.send.mock.calls[0][0].message).toContain('a different La Forge account');
    // They sign in with the right account, and scan it with the app closed.
    State.set('user', { id: 'u1' });
    vi.advanceTimersByTime(20000);
    RemoteView.listen();
    await settle();
    expect(toasts()).toEqual(["Couldn't pair", 'Paired']);
    // One that never paired is not told again and again that it is too old.
    State.set('user', { id: 'someone-else' });
    const other = Remote.newPairing({ name: 'your PC', userId: 'u1' }).link;
    launch = Promise.resolve({ url: other });
    RemoteView.listen();
    await settle();
    vi.advanceTimersByTime(86400000);
    RemoteView.listen();
    app.open({ url: other });
    await settle();
    expect(toasts()).toEqual(["Couldn't pair", 'Paired', "Couldn't pair"]);
  });

  it('takes it again after a start with nobody signed in', async () => {
    State.set('user', null);
    launch = Promise.resolve({ url: link });
    RemoteView.listen();
    await settle();
    expect(toasts()).toEqual(["Couldn't pair"]);
    State.set('user', { id: 'u1' });
    vi.advanceTimersByTime(3000);
    RemoteView.listen();   // the page loads again, signed in
    await settle();
    expect(toasts()).toEqual(["Couldn't pair", 'Paired']);
  });

  it('refuses a link that names no account, which the app never makes', () => {
    State.set('user', { id: 'u1' });
    const made = Remote.newPairing({ name: "Someone else's computer", userId: '' }).link;
    localStorage.clear();
    expect(RemoteView.acceptLink(made)).toContain('a different La Forge account');
    expect(hosts()).toEqual([]);
    expect(RemoteView.acceptLink(link)).toBe('');
    expect(hosts().map(p => p.name)).toEqual(['your Mac']);
  });

  it('holds only the newest link while it waits', async () => {
    const other = Remote.newPairing({ name: 'your PC', userId: 'u1' }).link;
    localStorage.clear();
    RemoteView.listen();
    await settle();
    app.open({ url: link });
    app.open({ url: other });
    State.set('user', { id: 'u1' });
    expect(toasts()).toEqual(['Paired']);
    expect(hosts().map(p => p.name)).toEqual(['your PC']);
  });
});

describe('RemoteView with no computer paired', () => {
  afterEach(() => { delete globalThis.NativeApp; });
  const text = () => {
    const el = document.createElement('div');
    RemoteView.render(el);
    return el.textContent.replace(/\s+/g, ' ');
  };

  it('gives the steps in the phone app', () => {
    globalThis.NativeApp = { isApp: () => true };
    expect(text()).toContain('Open the Camera on this device');
  });

  it("says in a phone's browser that Remote is in the app, with no steps that can't work", () => {
    expect(text()).toContain('Remote is in the La Forge app');
    expect(text()).not.toContain('Camera');
  });

  it('speaks to an Android phone as well as an iPhone', () => {
    expect(text()).not.toMatch(/iPhone|iPad/);
    globalThis.NativeApp = { isApp: () => true };
    expect(text()).toContain('Click Pair a phone or tablet.');
  });
});

describe('RemoteView on the computer', () => {
  it('lists the devices of whoever is signed in, and none to nobody', () => {
    window.NiceDesktop = { isDesktop: true, platform: 'darwin' };
    const real = globalThis.RemoteHost;
    globalThis.RemoteHost = { CHANGED: real.CHANGED, sweep: vi.fn(), forget: vi.fn() };
    Remote.savePair({ ...asComputer, id: 'a', name: 'My iPhone', user: 'u1' });
    Remote.savePair({ ...asComputer, id: 'b', name: 'Their iPad', user: 'u2' });
    Remote.savePair({ ...asComputer, id: 'c', name: 'From before' });
    const names = () => [...el.querySelectorAll('.remote-row-name')].map(n => n.textContent);
    try {
      RemoteView.render(el);
      expect(names()).toEqual(['My iPhone', 'From before']);
      State.set('user', { id: 'u2' });
      RemoteView.render(el);
      expect(names()).toEqual(['Their iPad', 'From before']);
      // A double press removes one: the next has its place by the second.
      const press = (detail) => q('[data-forget]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
      document.body.appendChild(el);
      press(1); press(2);
      expect(RemoteHost.forget.mock.calls).toEqual([['b']]);
      State.set('user', null);
      RemoteView.render(el);
      expect(names()).toEqual([]);
      expect(el.textContent).toContain('Sign in to La Forge to pair a phone or see the paired ones.');
      expect(q('.remote-h')).toBeNull();
    } finally { globalThis.RemoteHost = real; }
  });

  it('calls a pairing off at RemoteHost when Cancel is clicked', async () => {
    window.NiceDesktop = { isDesktop: true, platform: 'darwin' };
    globalThis.qrcode = () => ({ addData() {}, make() {}, getModuleCount: () => 1, isDark: () => false });
    const real = globalThis.RemoteHost;
    const made = Remote.newPairing({ name: 'your Mac', userId: 'u1' });
    globalThis.RemoteHost = { CHANGED: real.CHANGED, pair: vi.fn(async () => made), cancel: vi.fn((id) => Remote.removePair(id)), sweep: vi.fn(() => Remote.sweep()), forget: vi.fn() };
    try {
      RemoteView.render(el);
      q('#remote-pair').click();
      await settle();
      expect(q('#remote-qr')).toBeTruthy();
      expect(RemoteHost.sweep).toHaveBeenCalled();
      q('#remote-pair-cancel').click();
      expect(RemoteHost.cancel).toHaveBeenCalledWith(made.pair.id);
      expect(q('#remote-qr')).toBeNull();
      expect(q('#remote-pair')).toBeTruthy();
    } finally { globalThis.RemoteHost = real; delete globalThis.qrcode; }
  });

  it('says the code keeps working for any phone of the account until it is removed, not only once', async () => {
    window.NiceDesktop = { isDesktop: true, platform: 'darwin' };
    globalThis.qrcode = () => ({ addData() {}, make() {}, getModuleCount: () => 1, isDark: () => false });
    const real = globalThis.RemoteHost;
    const made = Remote.newPairing({ name: 'your Mac', userId: 'u1' });
    globalThis.RemoteHost = { CHANGED: real.CHANGED, pair: vi.fn(async () => made), cancel: vi.fn((id) => Remote.removePair(id)), sweep: vi.fn(() => Remote.sweep()), forget: vi.fn() };
    try {
      RemoteView.render(el);
      expect(q('#remote-pair').textContent).toBe('Pair a phone or tablet');
      q('#remote-pair').click();
      await settle();
      expect(el.textContent).not.toMatch(/iPhone|iPad/);
      const said = q('#remote-left').textContent;
      expect(said).toMatch(/^This code works for \d+:\d\d more\./);
      expect(said).not.toMatch(/only once/);
      expect(said).toMatch(/until you remove it under Paired devices/);
      expect(q('.remote-h').textContent).toBe('Paired devices');
      vi.advanceTimersByTime(1000);
      expect(q('#remote-left').textContent).not.toBe(said);
      q('#remote-pair-cancel').click();
    } finally { globalThis.RemoteHost = real; delete globalThis.qrcode; }
  });
});
