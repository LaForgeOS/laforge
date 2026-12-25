/**
 * FileStore (lib/file-store.js) and the files it can't keep, or no longer
 * should. Pinned:
 *   - a picture kept neither here nor in the account is said, once,
 *   - a store the browser closed is opened again,
 *   - prune() drops the files of messages that are gone; past MAX_BYTES,
 *     the oldest the account has a copy of, and never one kept only here.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';
import { fakeIDB } from './helpers/idb.js';

installViewMocks();
loadModule('lib/file-store.js');

const real = globalThis.indexedDB;
const pic = (name = 'a.png') => [{ kind: 'image', name, dataUrl: 'data:image/png;base64,AAAA' }];
let idb;
beforeEach(() => {
  idb = globalThis.indexedDB = fakeIDB();
  FileStore._reset();
  State.set('user', { id: 'u1' });
  Notify.send = vi.fn();
  globalThis.FileSync = { on: () => true, upload: vi.fn(async () => false), kept: async () => new Map(), fetch: async () => new Map() };
});
afterEach(() => { globalThis.indexedDB = real; delete globalThis.FileSync; FileStore._reset(); });
const settle = () => new Promise(r => setTimeout(r, 5));

describe('FileStore when the browser will not keep a file', () => {
  it('says so once, when the account has no copy either', async () => {
    idb.full = true;
    expect(await FileStore.put('m1', pic())).toBe(false);
    await settle();
    expect(Notify.send).toHaveBeenCalledTimes(1);
    expect(Notify.send.mock.calls[0][0]).toMatchObject({ title: 'Pictures and files not saved', persistent: true });
    await FileStore.put('m2', pic());
    await settle();
    expect(Notify.send).toHaveBeenCalledTimes(1);
  });

  it('says nothing when it is kept, or safe in the account', async () => {
    expect(await FileStore.put('m1', pic())).toBe(true);
    idb.full = true;
    FileSync.upload = vi.fn(async () => true);
    expect(await FileStore.put('m2', pic())).toBe(false);
    // One that came from the account is there still.
    expect(await FileStore.put('m3', pic(), { synced: true })).toBe(false);
    await settle();
    expect(Notify.send).not.toHaveBeenCalled();
  });

  it('says so where the store does not open at all, and tries again later', async () => {
    idb.noOpen = true;
    expect(await FileStore.put('m1', pic())).toBe(false);
    await settle();
    expect(Notify.send).toHaveBeenCalledTimes(1);
    idb.noOpen = false;
    expect(await FileStore.put('m1', pic())).toBe(true);
  });

  it('opens the store again after the browser closed it', async () => {
    await FileStore.put('m1', pic('before.png'));
    idb.shutAll();
    const back = await FileStore.getMany(['m1'], { local: true });
    expect(back.get('m1')[0].name).toBe('before.png');
    expect(await FileStore.put('m2', pic())).toBe(true);
    expect(idb.opened).toBe(2);
  });
});

describe('FileStore.prune', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const old = async (msg, days, size, files = pic()) => {
    await FileStore.put(msg, files);
    // As kept that long ago, and that large.
    idb.seed('nice-files', 'files', { key: 'u1:' + msg, user: 'u1', msg, at: Date.now() - days * DAY, size, files });
  };
  const left = () => idb.rows('nice-files', 'files').map(r => r.msg).sort();
  const MB = 1024 * 1024;

  it('lets go of the files of messages that are gone', async () => {
    await old('gone', 2, 1);
    await old('kept', 2, 1);
    await FileStore.put('just-sent', pic());
    await FileStore.prune(['kept']);
    expect(left()).toEqual(['just-sent', 'kept']);
  });

  it('past its size, lets go of the oldest the account has, never of one kept only here', async () => {
    await old('only-here', 9, 90 * MB);
    await old('half-there', 8, 90 * MB, [...pic('1.png'), ...pic('2.png')]);
    await old('there', 7, 90 * MB);
    await old('there-too', 6, 90 * MB);
    FileSync.kept = async () => new Map([['there', 1], ['there-too', 1], ['half-there', 1]]);
    await FileStore.prune(['only-here', 'half-there', 'there', 'there-too']);
    expect(left()).toEqual(['half-there', 'only-here']);
  });

  it('keeps everything a chat uses when the account has none of it', async () => {
    await old('a', 9, 150 * MB);
    await old('b', 8, 150 * MB);
    await FileStore.prune(['a', 'b']);
    delete globalThis.FileSync;
    await FileStore.prune(['a', 'b']);
    expect(left()).toEqual(['a', 'b']);
  });
});
