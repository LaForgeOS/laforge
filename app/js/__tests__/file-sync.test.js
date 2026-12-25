/**
 * The files of synced chats in the account: FileSync (lib/file-sync.js)
 * against a stand-in for the chat-files bucket. Pinned:
 *   - off (sync off, or signed out), nothing goes up or comes down,
 *   - a file goes up as one JSON object a file, in the user's own folder,
 *     and one too large for the bucket stays on the device,
 *   - a file this device lacks comes down, is kept here, and what doesn't
 *     look like a file is left out,
 *   - tidy sends up kept files the account lacks, and lets go of files
 *     no chat uses after a day, not before,
 *   - clear takes them all out, for a user who wants no copy there,
 *   - a message whose files went up only in part is sent again, and another
 *     device doesn't take the part for the whole,
 *   - what could not go up is said, and why,
 *   - FileStore asks the account for what it doesn't have, and sends up
 *     what it keeps, but not what it was just given.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { loadModule } from './helpers/view-harness.js';
import { Blob as NodeBlob } from 'node:buffer';

// jsdom's Blob can't be read back as text; the browser's (and Node's) can.
globalThis.Blob = NodeBlob;

const DAY = 24 * 60 * 60 * 1000;
let objects, removed, user, syncing, kept, local, stored, broken;

function bucket() {
  return {
    list: async (folder, { limit, offset }) => ({
      data: [...objects.entries()].filter(([p]) => p.startsWith(folder + '/')).sort().slice(offset, offset + limit)
        .map(([p, o]) => ({ name: p.slice(folder.length + 1), updated_at: new Date(o.at).toISOString(), metadata: { size: o.body.length } })),
      error: null,
    }),
    upload: async (path, blob, opts) => {
      expect(opts).toMatchObject({ upsert: true, contentType: 'application/json' });
      if (broken(path)) return { data: null, error: { message: 'Failed to fetch' } };
      objects.set(path, { body: await blob.text(), at: Date.now() });
      return { data: { path }, error: null };
    },
    download: async (path) => (objects.has(path) ? { data: new Blob([objects.get(path).body]), error: null } : { data: null, error: { message: 'Object not found' } }),
    remove: async (paths) => { paths.forEach(p => { objects.delete(p); removed.push(p); }); return { data: [], error: null }; },
  };
}

beforeEach(() => {
  objects = new Map(); removed = []; user = { id: 'u1' }; syncing = true; kept = []; local = new Map(); stored = []; broken = () => false;
  globalThis.State = { get: (k) => (k === 'user' ? user : null), _reset() {} };
  globalThis.SB = { client: { storage: { from: (name) => { expect(name).toBe('chat-files'); return bucket(); } } }, isOnline: () => true };
  globalThis.ChatSync = { enabled: () => syncing, EVENT: 'chat-sync' };
  globalThis.ChatStore = { fileMessageIds: () => kept };
  globalThis.FileStore = {
    put: vi.fn(async (key, files, opts) => { stored.push([key, files, opts]); local.set(key, files); return true; }),
    getMany: vi.fn(async (keys) => new Map(keys.filter(k => local.has(k)).map(k => [k, local.get(k)]))),
  };
  loadModule('lib/file-sync.js');
});

const PIC = { kind: 'image', name: 'fox.png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' };
const NOTE = { kind: 'text', name: 'notes.md', text: '# Plan' };

describe('FileSync', () => {
  it('is off with sync off or signed out, and then nothing moves', async () => {
    syncing = false;
    expect(FileSync.on()).toBe(false);
    expect(await FileSync.upload('m1', [PIC])).toBe(false);
    objects.set('u1/m1.0.json', { body: JSON.stringify(PIC), at: Date.now() });
    expect((await FileSync.fetch(['m1'])).size).toBe(0);
    syncing = true; user = null;
    expect(FileSync.on()).toBe(false);
    expect(await FileSync.tidy(true)).toBe(false);
    expect(objects.size).toBe(1);
  });

  it('sends each file up as its own JSON object in the user\'s folder, leaving one too large here', async () => {
    const big = { kind: 'pdf', name: 'huge.pdf', dataUrl: 'data:application/pdf;base64,' + 'A'.repeat(FileSync.MAX_FILE) };
    expect(await FileSync.upload('m1', [PIC, big, NOTE])).toBe(true);
    expect([...objects.keys()].sort()).toEqual(['u1/m1.0.json', 'u1/m1.2.json']);
    expect(JSON.parse(objects.get('u1/m1.0.json').body)).toEqual(PIC);
    expect(JSON.parse(objects.get('u1/m1.2.json').body)).toEqual(NOTE);
  });

  it('brings down a file this device lacks, keeps it here, and leaves out what isn\'t a file', async () => {
    objects.set('u1/m1.0.json', { body: JSON.stringify(PIC), at: Date.now() });
    objects.set('u1/m1.1.json', { body: JSON.stringify({ kind: 'image', name: 'x', dataUrl: 'javascript:alert(1)' }), at: Date.now() });
    objects.set('u2/m2.0.json', { body: JSON.stringify(NOTE), at: Date.now() });
    const got = await FileSync.fetch(['m1', 'm2', 'nope']);
    expect([...got.keys()]).toEqual(['m1']);
    expect(got.get('m1')).toEqual([PIC]);
    expect(stored).toEqual([['m1', [PIC], { synced: true }]]);
  });

  it('tidies: sends up what the account lacks, and lets go of what no chat uses after a day', async () => {
    kept = ['m1', 'pfile-p1', 'm3'];
    local.set('m1', [PIC]);
    local.set('pfile-p1', [NOTE]);
    objects.set('u1/m3.0.json', { body: JSON.stringify(NOTE), at: Date.now() - 2 * DAY });
    objects.set('u1/old.0.json', { body: JSON.stringify(NOTE), at: Date.now() - 2 * DAY });
    objects.set('u1/new.0.json', { body: JSON.stringify(NOTE), at: Date.now() - 60 * 1000 });
    expect(await FileSync.tidy(true)).toBe(true);
    expect(removed).toEqual(['u1/old.0.json']);
    expect([...objects.keys()].sort()).toEqual(['u1/m1.0.json', 'u1/m3.0.json', 'u1/new.0.json', 'u1/pfile-p1.0.json']);
    expect(FileStore.getMany).toHaveBeenCalledWith(['m1', 'pfile-p1'], { local: true });
    // Not again until ten minutes on.
    removed.length = 0;
    objects.set('u1/older.0.json', { body: '{}', at: Date.now() - 2 * DAY });
    expect(await FileSync.tidy()).toBe(false);
    expect(objects.has('u1/older.0.json')).toBe(true);
  });

  it('goes by the server\'s clock when it lets go, not by one that is a day ahead', async () => {
    globalThis.SB.now = () => Date.now() - 1.5 * DAY;
    objects.set('u1/new.0.json', { body: JSON.stringify(NOTE), at: Date.now() - 1.5 * DAY - 60 * 1000 });
    objects.set('u1/old.0.json', { body: JSON.stringify(NOTE), at: Date.now() - 3 * DAY });
    await FileSync.tidy(true);
    expect(removed).toEqual(['u1/old.0.json']);
  });

  it('takes every file of this account out of the account when asked, and can send them up again', async () => {
    for (let i = 0; i < 1250; i++) objects.set(`u1/m${i}.0.json`, { body: '{}', at: Date.now() });
    objects.set('u2/theirs.0.json', { body: '{}', at: Date.now() });
    await FileSync.upload('mine', [PIC]);
    syncing = false;
    expect(await FileSync.clear()).toBe(true);
    expect([...objects.keys()]).toEqual(['u2/theirs.0.json']);
    syncing = true; kept = ['mine']; local.set('mine', [PIC]);
    await FileSync.tidy(true);
    expect([...objects.keys()].sort()).toEqual(['u1/mine.0.json', 'u2/theirs.0.json']);
  });

  // Another device took them out: ChatSync says so.
  it('sends up again at once what it sent before, when told that the account has it no more', async () => {
    kept = ['mine']; local.set('mine', [PIC]);
    await FileSync.tidy(true);
    objects.clear();
    FileSync.forget();
    await FileSync.tidy();
    expect([...objects.keys()]).toEqual(['u1/mine.0.json']);
  });

  // The line dropped after the first of two: the other device had one for good.
  it('sends a message\'s files again when only some went up, and gives no device a part as the whole', async () => {
    kept = ['m1'];
    local.set('m1', [PIC, NOTE]);
    broken = (path) => path.endsWith('m1.0.json');
    expect(await FileSync.upload('m1', [PIC, NOTE])).toBe(false);
    expect([...objects.keys()]).toEqual(['u1/m1.1.json']);
    // Another device asks meanwhile: it sees what is there, and asks again next time.
    FileSync._reset();
    expect((await FileSync.fetch(['m1'])).get('m1')).toEqual([NOTE]);
    expect(stored).toEqual([]);
    broken = () => false;
    await FileSync.tidy(true);
    expect([...objects.keys()].sort()).toEqual(['u1/m1.0.json', 'u1/m1.1.json']);
    expect((await FileSync.fetch(['m1'])).get('m1')).toEqual([PIC, NOTE]);
    expect(stored).toEqual([['m1', [PIC, NOTE], { synced: true }]]);
  });

  // With one file too large for the account, the others went up again at every start.
  it('leaves a file that is there already when it tries a message again', async () => {
    kept = ['m1'];
    const huge = { kind: 'pdf', name: 'huge.pdf', dataUrl: 'data:application/pdf;base64,' + 'A'.repeat(FileSync.MAX_FILE) };
    local.set('m1', [huge, PIC, NOTE]);
    await FileSync.upload('m1', [huge, PIC, NOTE]);
    expect([...objects.keys()].sort()).toEqual(['u1/m1.1.json', 'u1/m1.2.json']);
    const sent = [...objects.values()];
    objects.delete('u1/m1.2.json');
    // The next start.
    FileSync._reset();
    await FileSync.tidy(true);
    expect([...objects.keys()].sort()).toEqual(['u1/m1.1.json', 'u1/m1.2.json']);
    expect(sent).toContain(objects.get('u1/m1.1.json'));
    expect(sent).not.toContain(objects.get('u1/m1.2.json'));
    expect(FileSync.behind()).toBe('A file is too large to copy to your account, so it is only on this device.');
  });

  it('says what is only on this device and why, and takes it back once it has gone up', async () => {
    const told = vi.fn();
    document.addEventListener('chat-sync', told);
    kept = ['m1', 'm2', 'm3'];
    expect(FileSync.behind()).toBe('');
    broken = () => true;
    await FileSync.upload('m1', [PIC]);
    expect(FileSync.behind()).toBe('Some of your files are only on this device so far. La Forge keeps trying.');
    expect(told).toHaveBeenCalledTimes(1);
    broken = () => false;
    await FileSync.upload('m1', [PIC]);
    expect(FileSync.behind()).toBe('');
    await FileSync.upload('m2', [{ kind: 'pdf', name: 'huge.pdf', dataUrl: 'data:application/pdf;base64,' + 'A'.repeat(FileSync.MAX_FILE) }]);
    expect(FileSync.behind()).toBe('A file is too large to copy to your account, so it is only on this device.');
    // Its message deleted: nothing is behind any more. Nor is another account's.
    kept = ['m1'];
    expect(FileSync.behind()).toBe('');
    kept = ['m2'];
    user = { id: 'u2' };
    expect(FileSync.behind()).toBe('');
    document.removeEventListener('chat-sync', told);
  });

  it('says so when the account has no room left for files', async () => {
    kept = ['m1'];
    objects.set('u1/old.0.json', { body: { length: FileSync.MAX_TOTAL - 10 }, at: Date.now() });
    expect(await FileSync.upload('m1', [PIC])).toBe(false);
    expect(FileSync.behind()).toBe('Your account has no room for more files, so your newest ones are only on this device.');
  });

  it('says when the files could not be taken out', async () => {
    objects.set('u1/m1.0.json', { body: '{}', at: Date.now() });
    const real = bucket();
    for (const remove of [async () => ({ data: null, error: { message: 'down' } }), async () => ({ data: [], error: null })]) {
      globalThis.SB.client.storage.from = () => ({ ...real, remove });
      expect(await FileSync.clear()).toBe(false);
    }
    globalThis.SB.client.storage.from = () => ({ ...real, list: async () => ({ data: null, error: { message: 'down' } }) });
    expect(await FileSync.clear()).toBe(false);
  });
});

describe('FileStore with FileSync', () => {
  beforeEach(() => {
    globalThis.FileSync = { on: () => true, upload: vi.fn(async () => true), fetch: vi.fn(async (keys) => new Map(keys.map(k => [k, [PIC]]))) };
    loadModule('lib/file-store.js');
  });

  it('asks the account for what this device lacks, unless told to look here only', async () => {
    const got = await FileStore.getMany(['m1', 'm2']);
    expect(FileSync.fetch).toHaveBeenCalledWith(['m1', 'm2']);
    expect(got.get('m2')).toEqual([PIC]);
    FileSync.fetch.mockClear();
    expect((await FileStore.getMany(['m1'], { local: true })).size).toBe(0);
    expect(FileSync.fetch).not.toHaveBeenCalled();
  });

  it('sends up what it keeps, but not what it was given from the account', async () => {
    await FileStore.put('m1', [PIC]);
    expect(FileSync.upload).toHaveBeenCalledWith('m1', [PIC]);
    FileSync.upload.mockClear();
    await FileStore.put('m2', [PIC], { synced: true });
    expect(FileSync.upload).not.toHaveBeenCalled();
  });
});
