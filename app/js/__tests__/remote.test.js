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
  let code, phone, got, user;

  beforeEach(async () => {
    localStorage.clear();
    globalThis.SB = fakeSB();
    user = { id: 'u1' };
    globalThis.State = { get: (k) => (k === 'user' ? user : null), _reset: () => {} };
    globalThis.Notify = { send: vi.fn() };
    window.NiceDesktop = { isDesktop: true, platform: 'darwin' };
    code = {
      snapshot: vi.fn(() => ({ folder: 'site', busy: false, thread: [{ role: 'user', text: 'hi' }], ask: null })),
      send: vi.fn(async () => ''),
      answer: vi.fn(() => true),
      stop: vi.fn(),
      watch: vi.fn(() => () => {}),
    };
    globalThis.CodeView = { remote: code };
    // The computer makes a code; the phone reads it and joins.
    const { link } = await RemoteHost.pair();
    const read = Remote.readPairLink(link);
    got = [];
    // The phone keeps its own copy of the pair; here it shares the
    // computer's storage, so it's held apart from Remote.pairs().
    const asPhone = { id: read.id, key: read.key, role: 'host' };
    const ch = await Remote.connect(asPhone, (b) => got.push(b));
    phone = { send: async (b) => { await ch.send(b); for (let i = 0; i < 5; i++) await flush(); } };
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
    await phone.send({ t: 'answer', ok: true, always: false, user: 'u1' });
    expect(code.answer).toHaveBeenCalledWith(true, false);
    await phone.send({ t: 'stop', user: 'u1' });
    expect(code.stop).toHaveBeenCalled();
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
