/**
 * Remote: pairing links, sealed messages, and the computer's side
 * (RemoteHost) answering a paired phone.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
eval(readFileSync(resolve(here, '../lib/remote.js'), 'utf-8')
  .replace(/^const Remote\s*=/m, 'globalThis.Remote =')
  .replace(/^const RemoteHost\s*=/m, 'globalThis.RemoteHost ='));

// A fake Realtime: channels by topic, every message to the other members.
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
          subscribe(cb) { members.add(ch); cb('SUBSCRIBED'); return ch; },
          async send({ payload }) { for (const m of members) if (m !== ch && m.handler) await m.handler({ payload }); return 'ok'; },
        };
        return ch;
      },
      removeChannel(ch) { for (const m of topics.values()) m.delete(ch); },
    },
  };
}

const flush = () => new Promise(r => setTimeout(r, 0));
// Messages are sealed and opened off the main thread, which takes as long as
// the machine is busy: wait until none is under way, not for a set time.
let sealing = 0;
for (const op of ['encrypt', 'decrypt', 'importKey', 'digest']) {
  const real = crypto.subtle[op].bind(crypto.subtle);
  crypto.subtle[op] = async (...args) => { sealing++; try { return await real(...args); } finally { sealing--; } };
}
const settled = async () => { for (let quiet = 0; quiet < 5;) { await flush(); quiet = sealing ? 0 : quiet + 1; } };

describe('Remote pairing links', () => {
  beforeEach(() => { localStorage.clear(); });

  it('makes a link that reads back as the same pairing, and keeps the pairing pending', () => {
    const { pair, link } = Remote.newPairing({ name: 'your Mac', userId: 'u1' });
    expect(link.startsWith('com.laforgeos.app://pair#')).toBe(true);
    const read = Remote.readPairLink(link);
    expect(read).toMatchObject({ id: pair.id, key: pair.key, name: 'your Mac', userId: 'u1' });
    expect(Remote.pairs()).toEqual([expect.objectContaining({ id: pair.id, role: 'remote', pending: true })]);
  });

  it('refuses links that are not pairing codes', () => {
    expect(Remote.readPairLink('https://example.com')).toBeNull();
    expect(Remote.readPairLink('com.laforgeos.app://pair#not-json')).toBeNull();
    expect(Remote.readPairLink('com.laforgeos.app://auth#access_token=x')).toBeNull();
  });

  it('drops a pairing no phone took up in time', () => {
    const { pair } = Remote.newPairing({ name: 'x', userId: 'u1' });
    Remote.updatePair(pair.id, { expires: Date.now() - 1 });
    Remote.sweep();
    expect(Remote.pairs()).toEqual([]);
  });
});

describe('Remote sealed messages', () => {
  // The same pair as each side keeps it.
  const phoneSide = { id: 'p1', key: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', role: 'host' };
  const computerSide = { ...phoneSide, role: 'remote' };

  it('opens what the other side sealed, once', async () => {
    const sealed = await Remote.seal(phoneSide, { t: 'get' });
    expect(await Remote.open(computerSide, sealed)).toEqual({ t: 'get' });
    expect(await Remote.open(computerSide, sealed)).toBeNull();
  });

  it("doesn't open its own side's messages, old ones, or ones under another key", async () => {
    expect(await Remote.open(phoneSide, await Remote.seal(phoneSide, { t: 'get' }))).toBeNull();
    expect(await Remote.open(computerSide, await Remote.seal(phoneSide, { t: 'get' }, Date.now() - 10 * 60 * 1000))).toBeNull();
    const fresh = await Remote.seal(phoneSide, { t: 'get' });
    expect(await Remote.open({ ...computerSide, key: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB' }, fresh)).toBeNull();
    expect(await Remote.open({ ...computerSide, id: 'p2' }, fresh)).toBeNull();
  });

  it('names the channel after the key, not the pairing id', async () => {
    const a = await Remote.topic(phoneSide);
    expect(a).toMatch(/^laforge-remote-[0-9a-f]{32}$/);
    expect(a).not.toContain(phoneSide.id);
    expect(await Remote.topic(computerSide)).toBe(a);
    expect(await Remote.topic({ ...phoneSide, key: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB' })).not.toBe(a);
  });
});

describe('RemoteHost', () => {
  let code, phone, got, user, pairId;
  // What RemoteHost gave Code to call on every change. It asks once and
  // keeps it, so the first test's is every test's.
  let tell = null;
  // And what it gave State to call when someone signs in or out.
  let account = null;
  const signIn = async (who) => { user = who; account(who); await settled(); };

  beforeEach(async () => {
    localStorage.clear();
    globalThis.SB = fakeSB();
    user = { id: 'u1' };
    globalThis.State = { get: (k) => (k === 'user' ? user : null), on: (k, fn) => { if (k === 'user') account = fn; }, off: () => {}, _reset: () => {} };
    globalThis.Notify = { send: vi.fn() };
    window.NiceDesktop = { isDesktop: true, platform: 'darwin' };
    code = {
      snapshot: vi.fn(() => ({ folder: 'site', busy: false, thread: [{ role: 'user', text: 'hi' }], ask: null })),
      send: vi.fn(async () => ''),
      answer: vi.fn(() => true),
      plan: vi.fn(async () => ''),
      stop: vi.fn(),
      watch: vi.fn(() => () => {}),
    };
    globalThis.CodeView = { remote: code };
    // The computer makes a code; the phone reads it and joins.
    const { link } = await RemoteHost.pair();
    if (!tell && code.watch.mock.calls.length) tell = code.watch.mock.calls[0][0];
    const read = Remote.readPairLink(link);
    pairId = read.id;
    const mine = got = [];
    // The phone keeps its own copy of the pair; here it shares the
    // computer's storage, so it's held apart from Remote.pairs().
    const asPhone = { id: read.id, key: read.key, role: 'host' };
    let ch = await Remote.connect(asPhone, (b) => mine.push(b));
    phone = {
      send: async (b) => { await ch.send(b); await settled(); },
      // Sharing the computer's storage, the phone's channel is closed with
      // the pair when the computer drops it. Whoever holds the code can
      // still join: this is them doing so.
      rejoin: async () => { ch = await Remote.connect(asPhone, (b) => mine.push(b)); },
    };
  });

  it('pairs on hello from the same account, and sends where Code stands', async () => {
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    const p = Remote.pairs().find(x => x.role === 'remote');
    expect(p).toMatchObject({ pending: false, name: 'iPhone' });
    expect(got.at(-1)).toMatchObject({ t: 'snap', s: { folder: 'site' } });
    expect(Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: 'Remote paired' }));
  });

  it('refuses a phone signed in to another account, and does nothing for it', async () => {
    await phone.send({ t: 'hello', device: 'iPhone', user: 'someone-else' });
    expect(got.at(-1)).toMatchObject({ t: 'refused' });
    await phone.send({ t: 'send', text: 'rm -rf', user: 'someone-else' });
    expect(code.send).not.toHaveBeenCalled();
    expect(Remote.pairs().find(x => x.role === 'remote').pending).toBe(true);
  });

  it('answers nothing but hello before the pairing is taken up', async () => {
    await phone.send({ t: 'send', text: 'hi', user: 'u1' });
    expect(code.send).not.toHaveBeenCalled();
  });

  it('passes messages, answers and stops to Code once paired', async () => {
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    await phone.send({ t: 'send', text: 'run the tests', user: 'u1' });
    expect(code.send).toHaveBeenCalledWith('run the tests');
    expect(got.some(b => b.t === 'sent' && b.why === '')).toBe(true);
    await phone.send({ t: 'answer', ok: true, always: false, ask: 7, user: 'u1' });
    expect(code.answer).toHaveBeenCalledWith(true, false, 7);
    await phone.send({ t: 'stop', user: 'u1' });
    expect(code.stop).toHaveBeenCalled();
  });

  it('counts the phone\'s messages, answers and stops as use, for the idle sign-out', async () => {
    globalThis.IdleTimeout = { use: vi.fn() };
    try {
      await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
      await phone.send({ t: 'get', user: 'u1' });
      expect(IdleTimeout.use).not.toHaveBeenCalled();
      await phone.send({ t: 'send', text: 'run the tests', user: 'u1' });
      expect(IdleTimeout.use).toHaveBeenCalledTimes(1);
      await phone.send({ t: 'answer', ok: true, always: false, ask: 7, user: 'u1' });
      await phone.send({ t: 'stop', user: 'u1' });
      expect(IdleTimeout.use).toHaveBeenCalledTimes(3);
      // Not from a phone on another account.
      await phone.send({ t: 'send', text: 'x', user: 'someone-else' });
      expect(IdleTimeout.use).toHaveBeenCalledTimes(3);
    } finally { delete globalThis.IdleTimeout; }
  });

  it('passes on no answer that does not name its question', async () => {
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    await phone.send({ t: 'answer', ok: true, always: true, user: 'u1' });
    await phone.send({ t: 'answer', ok: true, always: false, ask: '', user: 'u1' });
    await phone.send({ t: 'answer', ok: true, always: false, ask: { id: 7 }, user: 'u1' });
    expect(code.answer).not.toHaveBeenCalled();
    await phone.send({ t: 'answer', ok: false, always: false, ask: 'r-3', user: 'u1' });
    expect(code.answer).toHaveBeenCalledWith(false, false, 'r-3');
  });

  /* A pairing code works for ten minutes, and not after Cancel. */

  it('gives nothing to a code that ran out, even when nothing swept it', async () => {
    Remote.updatePair(pairId, { expires: Date.now() - 60 * 60 * 1000 });
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    await phone.send({ t: 'send', text: 'run this', user: 'u1' });
    expect(got).toEqual([]);
    expect(code.send).not.toHaveBeenCalled();
    expect(Notify.send).not.toHaveBeenCalled();
    expect(Remote.pairs()).toEqual([]);
    expect(RemoteHost._links.size).toBe(0);
    // Nor later, to whoever still holds the code.
    await phone.rejoin();
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    expect(got).toEqual([]);
    expect(Remote.pairs()).toEqual([]);
  });

  it('does not even tell a code that ran out that its account is wrong', async () => {
    Remote.updatePair(pairId, { expires: Date.now() - 1000 });
    await phone.send({ t: 'hello', device: 'iPhone', user: 'someone-else' });
    expect(got).toEqual([]);
    expect(Remote.pairs()).toEqual([]);
  });

  it('gives nothing to a code the Remote page already swept away', async () => {
    Remote.updatePair(pairId, { expires: Date.now() - 1000 });
    Remote.sweep();
    expect(Remote.pairs()).toEqual([]);
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    expect(got).toEqual([]);
    expect(Notify.send).not.toHaveBeenCalled();
    expect(RemoteHost._links.size).toBe(0);
  });

  it('stops listening for a code that was swept', () => {
    Remote.updatePair(pairId, { expires: Date.now() - 1000 });
    RemoteHost.sweep();
    expect(Remote.pairs()).toEqual([]);
    expect(RemoteHost._links.size).toBe(0);
  });

  it('cancels a code: it is forgotten and no longer listened for', async () => {
    const changed = vi.fn();
    document.addEventListener(RemoteHost.CHANGED, changed);
    RemoteHost.cancel(pairId);
    document.removeEventListener(RemoteHost.CHANGED, changed);
    expect(changed).toHaveBeenCalled();
    expect(Remote.pairs()).toEqual([]);
    expect(RemoteHost._links.size).toBe(0);
    await phone.rejoin();
    tell({ folder: 'site', busy: true, thread: [{ role: 'user', text: 'secret' }], ask: null });
    await settled();
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    expect(got).toEqual([]);
  });

  it('sends nothing more to a pair that was removed from storage alone', async () => {
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    // Removed without RemoteHost hearing of it (the Remote page's Cancel
    // once did this): the link RemoteHost holds must not go on being used.
    Remote.removePair(pairId);
    await phone.rejoin();
    got.length = 0;
    tell({ folder: 'site', busy: true, thread: [{ role: 'user', text: 'secret' }], ask: null });
    await settled();
    expect(got).toEqual([]);
    await phone.send({ t: 'get', user: 'u1' });
    expect(got).toEqual([]);
  });

  it('shows the work to a phone only once it has taken up its code', async () => {
    tell({ folder: 'site', busy: true, thread: [{ role: 'user', text: 'secret' }], ask: null });
    await settled();
    expect(got).toEqual([]);
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    got.length = 0;
    tell({ folder: 'site', busy: true, thread: [{ role: 'user', text: 'now you may' }], ask: null });
    await settled();
    expect(got).toEqual([expect.objectContaining({ t: 'snap', s: expect.objectContaining({ busy: true }) })]);
  });

  /* A phone that is waiting hears as soon as the computer is back. */

  it('tells a phone that followed the work where Code stands as soon as it listens again', async () => {
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    // The channel dropped, and is back.
    RemoteHost._links.forEach(l => l.close());
    RemoteHost._links.clear();
    got.length = 0;
    await RemoteHost.start();
    await settled();
    expect(got).toEqual([expect.objectContaining({ t: 'snap', s: expect.objectContaining({ folder: 'site' }) })]);
  });

  // La Forge opened again here: a new page, which has heard no phone yet.
  async function openAgain() {
    RemoteHost._links.forEach(l => l.close());
    RemoteHost._links.clear();
    got.length = 0;
    const src = readFileSync(resolve(here, '../lib/remote.js'), 'utf-8');
    const opened = new Function(src + '\nreturn RemoteHost;')();
    const before = account;
    await opened.start();
    const changed = account;
    account = before;
    await settled();
    return { changed, tell: code.watch.mock.calls.at(-1)[0], close: () => opened._links.forEach(l => l.close()) };
  }

  // The phone may have been signed out while La Forge was closed here.
  it('shows a paired phone nothing after La Forge was opened again until the phone has spoken, and says it is there', async () => {
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    const again = await openAgain();
    again.tell({ folder: 'site', busy: true, thread: [{ role: 'user', text: 'secret' }], ask: null });
    await settled();
    expect(got).toEqual([{ t: 'here' }]);
    await phone.send({ t: 'get', user: 'u1' });
    expect(got.slice(1)).toEqual([expect.objectContaining({ t: 'snap' })]);
    again.close();
  });

  it('says so once the session is back, when that takes longer than the channel, and to its own phones only', async () => {
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    user = null;
    const again = await openAgain();
    expect(got).toEqual([]);
    const now = async (who) => { user = who; again.changed(who); await settled(); };
    await now({ id: 'u2' });
    expect(got).toEqual([]);
    await now({ id: 'u1' });
    await now({ id: 'u1', is_admin: false });
    expect(got).toEqual([{ t: 'here' }]);
    again.close();
  });

  /* Who is shown the work: the account signed in here, on both sides. */
  const work = { folder: 'site', busy: true, thread: [{ role: 'user', text: 'secret' }], ask: null };

  it('sends a phone nothing more once it is signed out, until it is signed in again', async () => {
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    got.length = 0;
    await phone.send({ t: 'hello', device: 'iPhone', user: '' });
    expect(got).toEqual([{ t: 'refused', why: 'Sign in to La Forge on this device first, with the same account as your computer.' }]);
    tell(work);
    await settled();
    expect(got).toHaveLength(1);
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    tell(work);
    await settled();
    expect(got.slice(1).map(b => b.t)).toEqual(['snap', 'snap']);
  });

  it('shows the work of whoever signs in here next to no phone of the account before', async () => {
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    got.length = 0;
    await signIn({ id: 'u2' });
    expect(got).toEqual([{ t: 'refused', why: 'This device and your computer are signed in to different La Forge accounts.' }]);
    tell(work);
    await settled();
    await phone.send({ t: 'get', user: 'u1' });
    expect(got.map(b => b.t)).toEqual(['refused', 'refused']);
    // Back in the first account, the phone follows again once it has spoken.
    await signIn({ id: 'u1' });
    tell(work);
    await settled();
    expect(got.slice(2)).toEqual([{ t: 'here' }]);
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    expect(got.at(-1).t).toBe('snap');
  });

  it('tells the phones that followed when nobody is signed in here any more, and not on every change to the account', async () => {
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    got.length = 0;
    await signIn({ id: 'u1', is_admin: false });
    expect(got).toEqual([]);
    await signIn(null);
    await signIn(null);
    expect(got).toEqual([{ t: 'refused', why: 'Sign in to La Forge on your computer first.' }]);
    tell(work);
    await settled();
    expect(got).toHaveLength(1);
  });

  it('shows nothing to a phone whose message Code was still taking when its account was signed out here', async () => {
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    let taken;
    code.send.mockImplementationOnce(() => new Promise(r => { taken = r; }));
    await phone.send({ t: 'send', id: '1', text: 'run the tests', user: 'u1' });
    got.length = 0;
    await signIn(null);
    taken('');
    await settled();
    expect(got.map(b => b.t)).not.toContain('snap');
  });

  it('keeps with a pair whose it is', async () => {
    expect(Remote.pairs()[0].user).toBe('u1');
    // One from before this was kept is given its account when its phone speaks.
    Remote.updatePair(pairId, { user: undefined });
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    expect(Remote.pairs()[0].user).toBe('u1');
  });

  it('passes on what the phone says to a plan it names, and why it could not be done', async () => {
    await phone.send({ t: 'plan', to: 'edits', plan: 'p-1', user: 'u1' });
    expect(code.plan).not.toHaveBeenCalled();   // not paired yet
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    await phone.send({ t: 'plan', to: 'edits', user: 'u1' });
    expect(code.plan).not.toHaveBeenCalled();   // names none
    got.length = 0;
    await phone.send({ t: 'plan', to: 'edits', plan: 'p-1', user: 'u1' });
    expect(code.plan).toHaveBeenCalledWith('edits', 'p-1');
    expect(got.map(b => b.t)).toEqual(['snap']);
    code.plan.mockResolvedValueOnce('Open a folder in Code on your computer first.');
    await phone.send({ t: 'plan', to: 'ask', plan: 'p-1', user: 'u1' });
    expect(got).toContainEqual({ t: 'sent', why: 'Open a folder in Code on your computer first.' });
  });

  it('says nothing unasked to a code nobody has scanned', async () => {
    RemoteHost._links.forEach(l => l.close());
    RemoteHost._links.clear();
    await RemoteHost.start();
    await settled();
    expect(got).toEqual([]);
  });

  /* A snapshot is cut to what the channel carries, measured as it is sent. */
  // Cutting a long snapshot seals it more than once, which can take longer
  // than a few ticks on a busy machine: wait for the snapshot itself.
  const snapSent = () => vi.waitFor(() => { const s = got.at(-1); expect(s && s.t).toBe('snap'); return s; }, { timeout: 5000 });

  const sealedSize = async (snap) => (await Remote.seal({ id: 'p1', key: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', role: 'remote' }, { t: 'snap', s: snap })).length;

  it.each([
    ['Japanese', 'あ'],
    ['Russian', 'ж'],
    ['English', 'a'],
  ])('sends a long thread in %s', async (_name, ch) => {
    code.snapshot = vi.fn(() => ({ folder: 'site', busy: false, ask: null, thread: Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: ch.repeat(4000) })) }));
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    const snap = await snapSent();
    expect(snap).toMatchObject({ t: 'snap', s: { folder: 'site' } });
    expect(snap.s.thread.length).toBeGreaterThan(0);
    // The newest messages are the ones kept.
    expect(snap.s.thread.at(-1).text).toBe(ch.repeat(4000));
    expect(await sealedSize(snap.s)).toBeLessThanOrEqual(Remote.MAX_CHARS);
  });

  it('keeps a question whole ahead of the thread', async () => {
    const detail = '$ ' + '語'.repeat(19998);
    code.snapshot = vi.fn(() => ({
      folder: 'site', busy: true, out: '',
      thread: Array.from({ length: 40 }, () => ({ role: 'assistant', text: 'я'.repeat(4000) })),
      ask: { id: 'r-1', kind: 'run', question: 'Allow Code to run this command?', detail, always: '' },
    }));
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    const snap = await snapSent();
    expect(snap.t).toBe('snap');
    expect(snap.s.ask.detail).toBe(detail);
    expect(snap.s.ask.cut).toBeFalsy();
    expect(snap.s.thread.length).toBeLessThan(40);
    expect(await sealedSize(snap.s)).toBeLessThanOrEqual(Remote.MAX_CHARS);
  });

  it('cuts one message, then the question, when even those are too much, and says the question was cut', async () => {
    // Control characters are six bytes each as they are sent.
    const detail = '$ ' + '\u0001'.repeat(19998);
    code.snapshot = vi.fn(() => ({
      folder: 'site', busy: true, out: 'x'.repeat(1500),
      thread: [{ role: 'tool', title: 'Run', text: 'ы'.repeat(4000), detail: 'ы'.repeat(1500) }],
      ask: { id: 'r-1', kind: 'run', question: 'Allow Code to run this command?', detail, always: '' },
    }));
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    const snap = await snapSent();
    expect(snap.t).toBe('snap');
    expect(snap.s.ask.id).toBe('r-1');
    expect(snap.s.ask.cut).toBe(true);
    expect(snap.s.ask.left).toBeGreaterThan(0);
    expect(snap.s.ask.detail.length + snap.s.ask.left).toBeGreaterThanOrEqual(detail.length);
    expect(await sealedSize(snap.s)).toBeLessThanOrEqual(Remote.MAX_CHARS);
    // Code's own snapshot is left as it was.
    expect(code.snapshot.mock.results[0].value.ask.cut).toBeUndefined();
  });

  it('cuts a single message that is too long on its own', async () => {
    code.snapshot = vi.fn(() => ({ folder: 'site', busy: false, ask: null, thread: [{ role: 'assistant', text: 'あ'.repeat(200000) }] }));
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    const snap = await snapSent();
    expect(snap.t).toBe('snap');
    expect(snap.s.thread).toHaveLength(1);
    expect(snap.s.thread[0].text.length).toBeGreaterThan(20000);
    expect(snap.s.thread[0].text.endsWith('…')).toBe(true);
    expect(await sealedSize(snap.s)).toBeLessThanOrEqual(Remote.MAX_CHARS);
  });

  it('forgets the phone when it unpairs itself, or when removed here', async () => {
    await phone.send({ t: 'hello', device: 'iPhone', user: 'u1' });
    await phone.send({ t: 'bye', user: 'u1' });
    expect(Remote.pairs().filter(x => x.role === 'remote')).toEqual([]);
  });

  it('only listens in the desktop app', async () => {
    localStorage.clear();
    window.NiceDesktop = undefined;
    const spy = vi.spyOn(SB.client, 'channel');
    Remote.savePair({ id: 'x', key: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', role: 'remote', name: 'iPhone' });
    await RemoteHost.start();
    expect(spy).not.toHaveBeenCalled();
  });
});
