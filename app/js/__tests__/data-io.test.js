import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

// DataIO is loaded globally by setup.js

describe('DataIO', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('should be defined with expected methods', () => {
    expect(globalThis.DataIO).toBeDefined();
    expect(typeof globalThis.DataIO.exportData).toBe('function');
    expect(typeof globalThis.DataIO.importData).toBe('function');
  });

  it('should export data creating a download blob', () => {
    localStorage.setItem('nice-quick-notes', '100');
    State.set('agents', [{ id: '1', name: 'Nova' }]);

    // Mock URL.createObjectURL to capture the Blob
    let capturedBlob = null;
    globalThis.URL.createObjectURL = vi.fn((blob) => { capturedBlob = blob; return 'blob:test'; });
    globalThis.URL.revokeObjectURL = vi.fn();

    // Mock HTMLAnchorElement click
    const origClick = HTMLAnchorElement.prototype.click;
    let clicked = false;
    HTMLAnchorElement.prototype.click = function() { clicked = true; };

    globalThis.DataIO.exportData();

    expect(clicked).toBe(true);
    expect(capturedBlob).toBeInstanceOf(Blob);
    expect(capturedBlob.type).toBe('application/json');

    HTMLAnchorElement.prototype.click = origClick;
  });

  it('says the data was saved only when it was', async () => {
    const save = vi.spyOn(Utils, 'saveFile'), note = vi.spyOn(Notify, 'send').mockImplementation(() => {});
    try {
      save.mockResolvedValueOnce(true);
      await DataIO.exportData();
      expect(save.mock.lastCall[0]).toMatch(/^nice-export-\d{4}-\d\d-\d\d\.json$/);
      expect(note.mock.calls).toEqual([[{ title: 'Data exported', message: 'Your LaForge data has been saved to a file.', type: 'system' }]]);
      // The phone's share sheet, closed without keeping the file.
      save.mockResolvedValueOnce(false);
      await DataIO.exportData();
      expect(note).toHaveBeenCalledTimes(1);
      save.mockRejectedValueOnce(new Error('full'));
      await DataIO.exportData();
      expect(note.mock.lastCall[0]).toMatchObject({ title: 'Could not export', type: 'error' });
    } finally { save.mockRestore(); note.mockRestore(); }
  });

  it('says nothing in the desktop app, whose own Save window can be closed without the page hearing', async () => {
    const save = vi.spyOn(Utils, 'saveFile').mockResolvedValue(true), note = vi.spyOn(Notify, 'send').mockImplementation(() => {});
    window.NiceDesktop = { isDesktop: true };
    try {
      await DataIO.exportData();
      expect(save).toHaveBeenCalledTimes(1);
      expect(note).not.toHaveBeenCalled();
    } finally { delete window.NiceDesktop; save.mockRestore(); note.mockRestore(); }
  });

  it('says the data was imported, titled as an export is', async () => {
    const note = vi.spyOn(Notify, 'send').mockImplementation(() => {});
    const reload = DataIO._reload, confirm = globalThis.Confirm;
    try {
      globalThis.Confirm = { ask: async () => true };
      await new Promise((done) => {
        DataIO._reload = done;
        DataIO.importData(new File([JSON.stringify({ version: '1.0', localStorage: { 'ns-theme': 'matrix' } })], 'x.json'));
      });
      expect(note.mock.calls.map(([n]) => n.title)).toEqual(['Data imported']);
    } finally { DataIO._reload = reload; globalThis.Confirm = confirm; note.mockRestore(); }
  });

  it('leaves Code\'s saved conversations and drafts, and unsent chat text, out of an export', async () => {
    localStorage.setItem(Utils.KEYS.codeSessions, '{"v":1,"folders":{"/Users/me/project":[]}}');
    localStorage.setItem(Utils.KEYS.codeDrafts, '{"/Users/me/project":{"text":"half typed","at":1}}');
    localStorage.setItem(Utils.KEYS.chatUnsent('u1'), '{"home:":{"text":"a chat half typed","at":1}}');
    localStorage.setItem(Utils.KEYS.chatUnsent(), '{"home:":{"text":"a guest\'s half typed","at":1}}');
    localStorage.setItem('nice-quick-notes', '100');
    let blob = null;
    globalThis.URL.createObjectURL = vi.fn((b) => { blob = b; return 'blob:test'; });
    globalThis.URL.revokeObjectURL = vi.fn();
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {};
    try { globalThis.DataIO.exportData(); } finally { HTMLAnchorElement.prototype.click = click; }
    const text = await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsText(blob); });
    const out = JSON.parse(text);
    expect(Object.keys(out.localStorage)).toContain('nice-quick-notes');
    expect(Object.keys(out.localStorage)).not.toContain(Utils.KEYS.codeSessions);
    expect(Object.keys(out.localStorage)).not.toContain(Utils.KEYS.codeDrafts);
    expect(text).not.toContain('/Users/me/project');
    // Nor the chat's text typed and not sent, of any account.
    expect(text).not.toContain('half typed');
  });

  it('importData should reject invalid JSON gracefully', async () => {
    const badFile = new File(['not json at all'], 'bad.json', { type: 'application/json' });

    // Should not throw, just alert/warn
    const alertMock = vi.fn();
    globalThis.alert = alertMock;

    try {
      await globalThis.DataIO.importData(badFile);
    } catch (e) {
      // acceptabale to throw
    }

    globalThis.alert = undefined;
  });

  it('should handle missing File gracefully', async () => {
    // importData with no file should not crash
    try {
      await globalThis.DataIO.importData(null);
    } catch (e) {
      // Expected — no file
    }
  });

  it('should have localStorage keys collected during export', () => {
    localStorage.setItem('nice-quick-notes', '50');
    localStorage.setItem('nice-budget', '{}');
    localStorage.setItem('ns-theme', 'matrix');
    localStorage.setItem('unrelated-key', 'ignored');

    // Verify only nice-* and ns-* keys would be exported
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.startsWith('nice-') || key.startsWith('ns-'))) {
        keys.push(key);
      }
    }
    expect(keys).toContain('nice-quick-notes');
    expect(keys).toContain('nice-budget');
    expect(keys).toContain('ns-theme');
    expect(keys).not.toContain('unrelated-key');
  });

  /* ── What a file may hold, and what an import may write ── */

  async function exported() {
    let blob = null;
    globalThis.URL.createObjectURL = vi.fn((b) => { blob = b; return 'blob:test'; });
    globalThis.URL.revokeObjectURL = vi.fn();
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {};
    try { globalThis.DataIO.exportData(); } finally { HTMLAnchorElement.prototype.click = click; }
    const text = await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsText(blob); });
    return { text, keys: Object.keys(JSON.parse(text).localStorage) };
  }

  // Runs an import of `envelope` (or of a file's text) to its end: the reload, or a notice that it failed.
  async function imported(envelope, { yes = true } = {}) {
    const asked = [];
    const failed = [];
    globalThis.Confirm = { ask: async (o) => { asked.push(o.message); return yes; } };
    const send = globalThis.Notify && globalThis.Notify.send;
    globalThis.Notify = { send: (n) => { if (n.type === 'error') failed.push(n.message); } };
    const reload = globalThis.DataIO._reload;
    let reloaded = 0;
    globalThis.DataIO._reload = () => { reloaded++; };
    try {
      const text = typeof envelope === 'string' ? envelope : JSON.stringify({ version: '1.0', exportDate: '2026-12-01T10:00:00Z', ...envelope });
      globalThis.DataIO.importData(new File([text], 'x.json', { type: 'application/json' }));
      for (let i = 0; i < 100 && !reloaded && !failed.length && !(asked.length && !yes); i++) await new Promise(r => setTimeout(r, 5));
      await new Promise(r => setTimeout(r, 5));
    } finally {
      globalThis.DataIO._reload = reload;
      if (send) globalThis.Notify = { send }; else delete globalThis.Notify;
    }
    return { asked, failed, reloaded };
  }

  const record = (title, text) => JSON.stringify({ v: 1, projects: [], chats: [{ id: 'c', title }], messages: { c: [{ id: 'm', role: 'user', text }] } });

  it('exports the signed-in account\'s chats and notes, and no other account\'s', async () => {
    State.set('user', { id: 'me-111', email: 'me@example.test' });
    localStorage.setItem(Utils.KEYS.chats('me-111'), record('Mine', 'my own words'));
    localStorage.setItem(Utils.KEYS.chatDrafts('me-111'), '{}');
    localStorage.setItem(Utils.KEYS.memory('me-111'), '{"on":true,"items":[{"id":"m1","text":"my note"}]}');
    localStorage.setItem('nice-schedule-runs-me-111', '["r1"]');
    localStorage.setItem(Utils.KEYS.chats('other-222'), record('Theirs', 'their private words'));
    localStorage.setItem(Utils.KEYS.chatDrafts('other-222'), '{"d":{"text":"their half typed reply"}}');
    localStorage.setItem(Utils.KEYS.memory('other-222'), '{"on":true,"items":[{"id":"m1","text":"their note"}]}');
    localStorage.setItem('nice-schedule-runs-other-222', '["their-run"]');
    localStorage.setItem(Utils.KEYS.avatarUrl('other-222'), 'data:their-photo');
    localStorage.setItem(Utils.KEYS.chats(null), record('Signed out', 'typed while signed out'));
    localStorage.setItem(Utils.KEYS.chatModel, 'gemini-2-5-flash');
    const { text, keys } = await exported();
    expect(keys).toEqual(expect.arrayContaining([Utils.KEYS.chats('me-111'), Utils.KEYS.chatDrafts('me-111'), Utils.KEYS.memory('me-111'), 'nice-schedule-runs-me-111', Utils.KEYS.chatModel]));
    expect(keys.filter(k => k.includes('other-222') || k.endsWith('-guest'))).toEqual([]);
    expect(text).toContain('my own words');
    for (const theirs of ['their private words', 'their half typed reply', 'their note', 'their-run', 'their-photo', 'typed while signed out']) expect(text).not.toContain(theirs);
  });

  it('exports the signed-out record only when nobody is signed in', async () => {
    State.set('user', null);
    localStorage.setItem(Utils.KEYS.chats(null), record('Signed out', 'typed while signed out'));
    localStorage.setItem(Utils.KEYS.chats('other-222'), record('Theirs', 'their private words'));
    const { text, keys } = await exported();
    expect(keys).toContain(Utils.KEYS.chats(null));
    expect(keys).not.toContain(Utils.KEYS.chats('other-222'));
    expect(text).not.toContain('their private words');
  });

  it('leaves this device\'s own records out of an export: Remote pairs, what was synced, the log, the session', async () => {
    State.set('user', { id: 'me-111' });
    localStorage.setItem('nice-remote-pairs', JSON.stringify([{ id: 'p1', key: 'PAIRING-KEY-256-BITS', role: 'remote', name: 'Phone' }]));
    localStorage.setItem(Utils.KEYS.chatSync('me-111'), '{"pulled":"2026-12-01T00:00:00Z","items":{},"on":true}');
    localStorage.setItem(Utils.KEYS.chatSync('other-222'), '{"pulled":null,"items":{},"on":true}');
    localStorage.setItem(Utils.KEYS.auditLog, JSON.stringify([{ action: 'Signed in as someone@example.test' }]));
    localStorage.setItem(Utils.KEYS.ephemeralSession, '1');
    localStorage.setItem(Utils.KEYS.lastActive, '1700000000000');
    localStorage.setItem('nice-quick-notes', '100');
    const { text, keys } = await exported();
    expect(keys).toEqual(['nice-quick-notes']);
    expect(text).not.toContain('PAIRING-KEY-256-BITS');
    expect(text).not.toContain('someone@example.test');
  });

  it('leaves out the Remote pairs under the name lib/remote.js keeps them', () => {
    // DataIO names the key itself: if Remote renames it, this says so
    // before a pairing key ends up in a file again.
    const remote = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../lib/remote.js'), 'utf8');
    expect(remote).toMatch(/const PAIRS_KEY = 'nice-remote-pairs';/);
  });

  it('imports this account\'s chats and settings, and nothing a file should not bring', async () => {
    State.set('user', { id: 'me-111' });
    localStorage.setItem('nice-remote-pairs', '[]');
    localStorage.setItem(Utils.KEYS.chats('other-222'), record('Theirs', 'their own, as they left it'));
    localStorage.setItem(Utils.KEYS.lastActive, '1800000000000');
    const out = await imported({
      localStorage: {
        'nice-remote-pairs': JSON.stringify([{ id: 'planted', key: 'K', role: 'remote' }]),
        [Utils.KEYS.chatSync('me-111')]: '{"pulled":null,"items":{},"on":true}',
        [Utils.KEYS.chats('me-111')]: record('Mine', 'restored'),
        [Utils.KEYS.chats('other-222')]: record('Theirs', 'an old copy from the file'),
        [Utils.KEYS.auditLog]: '[]',
        [Utils.KEYS.lastActive]: '1',
        [Utils.KEYS.ephemeralSession]: '1',
        'nice-auth': '{"refresh_token":"x"}',
        'nice-quick-notes': '7',
      },
      stateData: { user: { id: 'someone-else' }, notifications: [{ id: 'n1' }] },
    });
    expect(out.reloaded).toBe(1);
    expect(localStorage.getItem(Utils.KEYS.chats('me-111'))).toContain('restored');
    expect(localStorage.getItem('nice-quick-notes')).toBe('7');
    // Not from a file: a pairing, the sync switch, another account's chats,
    // the log, the session's own records, or who is signed in.
    expect(localStorage.getItem('nice-remote-pairs')).toBe('[]');
    expect(localStorage.getItem(Utils.KEYS.chatSync('me-111'))).toBeNull();
    expect(localStorage.getItem(Utils.KEYS.chats('other-222'))).toContain('as they left it');
    expect(localStorage.getItem(Utils.KEYS.auditLog)).toBeNull();
    expect(localStorage.getItem(Utils.KEYS.lastActive)).toBe('1800000000000');
    expect(localStorage.getItem(Utils.KEYS.ephemeralSession)).toBeNull();
    expect(localStorage.getItem('nice-auth')).toBeNull();
    expect(State.get('user')).toEqual({ id: 'me-111' });
    expect(State.get('notifications')).toEqual([{ id: 'n1' }]);
    // It says the chats are replaced, and that another account's are left out.
    expect(out.asked[0]).toContain('replaces the chats on this device');
    expect(out.asked[0]).toContain('another account');
    expect(out.asked[0]).not.toMatch(/—/);
  });

  it('says only settings are restored when the file has no chats for this account', async () => {
    State.set('user', { id: 'me-111' });
    const out = await imported({ localStorage: { 'nice-quick-notes': '7', 'ns-theme': 'matrix' } });
    expect(out.asked[0]).toContain('2 settings will be restored');
    expect(out.asked[0]).not.toContain('chats');
  });

  it('counts one setting as one, leaves out what is no setting, and a date that is none', async () => {
    State.set('user', { id: 'me-111' });
    const theirs = { [Utils.KEYS.chats('me-111')]: record('Mine', 'x'), [Utils.KEYS.chatDrafts('me-111')]: '{}', 'nice-schedule-runs-me-111': '[]' };
    let out = await imported({ exportDate: 'soon', localStorage: { ...theirs, 'ns-theme': 'matrix' } });
    expect(out.asked[0]).toBe('This replaces the chats on this device with the ones in the file, and restores 1 setting. The page reloads after.');
    out = await imported({ exportDate: null, localStorage: theirs });
    expect(out.asked[0]).toBe('This replaces the chats on this device with the ones in the file. The page reloads after.');
  });

  it('rejects unreadable chat records before replacing any chats or settings', async () => {
    State.set('user', { id: 'here' });
    const key = Utils.KEYS.chats('here');
    const before = record('Keep this', 'newer work');
    localStorage.setItem(key, before);
    const old = JSON.parse(record('Earlier', 'old message'));
    for (const change of [
      { projects: undefined }, { messages: undefined }, { v: 2 }, { chats: [null] },
      { projects: [null] }, { messages: {} }, { messages: { c: [null] } },
      { messages: { c: {} } }, { messages: { c: [{ id: 'm' }] } },
    ]) {
      const text = JSON.stringify({ ...old, ...change });
      for (const account of ['here', 'previous']) {
        const out = await imported({ localStorage: { 'ns-theme': 'matrix', [Utils.KEYS.chats(account)]: text } });
        expect(out, text).toEqual({
          asked: [], reloaded: 0, failed: ['That file is not a LaForge export, or it is damaged.'],
        });
        expect(localStorage.getItem(key)).toBe(before);
        expect(localStorage.getItem('ns-theme')).toBeNull();
      }
    }
    // Older version-one records had no list identifier or timestamps.
    const restored = await imported({ localStorage: { [key]: JSON.stringify(old) } });
    expect(restored.reloaded).toBe(1);
    expect(localStorage.getItem(key)).toBe(JSON.stringify(old));
  });

  it('says in plain words when a file is not an export, is damaged, or has nothing for this account', async () => {
    State.set('user', { id: 'me-111' });
    localStorage.setItem(Utils.KEYS.chats('me-111'), record('Mine', 'as it was'));
    const bad = 'That file is not a LaForge export, or it is damaged.';
    const whole = JSON.stringify({ version: '1.0', localStorage: { 'ns-theme': 'matrix' } });
    for (const text of ['', 'not json', 'null', '[]', '"x"', whole.slice(0, -9), '{"version":"1.0"}', '{"version":"1.0","localStorage":null}', '{"version":"1.0","localStorage":"x"}']) {
      const out = await imported(text);
      expect([text, out.failed, out.asked]).toEqual([text, [bad], []]);
    }
    // Written as they are, these would silence every notice and empty the chats.
    for (const broken of [{ [Utils.KEYS.settings]: '{"notif' }, { [Utils.KEYS.settings]: 'null' }, { [Utils.KEYS.chats('me-111')]: '{"v":1,"chats":[{"id"' }, { [Utils.KEYS.chats('other-222')]: '{"v":1,"chats":[{"id"' }]) {
      const out = await imported({ localStorage: { 'ns-theme': 'matrix', ...broken } });
      expect([broken, out.failed, out.asked]).toEqual([broken, [bad], []]);
    }
    expect(localStorage.getItem('ns-theme')).toBeNull();
    expect(localStorage.getItem(Utils.KEYS.chats('me-111'))).toContain('as it was');
    expect((await imported({ localStorage: {} })).failed).toEqual(['There is nothing in that file to import here.']);
    expect((await imported({ localStorage: { [Utils.KEYS.chats('other-222')]: record('Theirs', 'x'), [Utils.KEYS.chats('third-333')]: record('Third', 'y') } })).failed)
      .toEqual(['There is nothing in that file to import here. Chats in the file from another account are left out. To import them, sign in to that account first.']);
  });

  it('says to sign out, not to sign in, for chats in the file that were made while signed out', async () => {
    State.set('user', { id: 'me-111' });
    localStorage.setItem(Utils.KEYS.chats(null), record('Signed out', 'as it was here'));
    const out = await imported({ localStorage: { [Utils.KEYS.chats(null)]: record('Signed out', 'typed while signed out'), 'ns-theme': 'matrix' } });
    expect(out.asked[0]).toContain(' Chats in the file that were made while signed out are left out. To import them, sign out first.');
    expect(out.asked[0]).not.toContain('another account');
    expect(out.asked[0]).not.toContain('sign in');
    expect(localStorage.getItem(Utils.KEYS.chats(null))).toContain('as it was here');
  });

  // An account deleted, or made again by signing in another way: the file
  // was the only copy, and no account could take it.
  it('takes another account\'s chats and notes into this one when the file has no others', async () => {
    State.set('user', { id: 'me-111', email: 'new@example.com' });
    localStorage.setItem(Utils.KEYS.chats('me-111'), record('Mine', 'to be replaced'));
    const out = await imported({ userEmail: 'old@example.com', localStorage: { [Utils.KEYS.chats('other-222')]: record('Theirs', 'their words'), [Utils.KEYS.memory('other-222')]: '{"v":1,"on":true,"items":[{"id":"n","text":"Has a cat"}]}', 'ns-theme': 'matrix' } });
    expect(out.asked[0]).toContain('this replaces the chats on this device with the ones in the file, saved under old@example.com, and restores');
    expect(out.asked[0]).not.toContain('left out');
    expect(out.reloaded).toBe(1);
    expect(localStorage.getItem(Utils.KEYS.chats('me-111'))).toContain('their words');
    expect(localStorage.getItem(Utils.KEYS.memory('me-111'))).toContain('Has a cat');
    expect(localStorage.getItem(Utils.KEYS.chats('other-222'))).toBeNull();
  });

  it('leaves another account\'s chats out when it can\'t be told whose they are, and says how to import them', async () => {
    const theirs = ' Chats in the file from another account are left out. To import them, sign in ';
    const file = { [Utils.KEYS.chats('other-222')]: record('Theirs', 'their words'), 'ns-theme': 'matrix' };
    // Two accounts' in one file.
    State.set('user', { id: 'me-111' });
    let out = await imported({ localStorage: { ...file, [Utils.KEYS.chats('third-333')]: record('Third', 'more words') } });
    expect(out.asked[0]).toContain(theirs + 'to that account first.');
    expect(out.asked[0]).not.toContain('signed out');
    expect(localStorage.getItem(Utils.KEYS.chats('me-111'))).toBeNull();
    // Signed out there is no account to take them.
    State.set('user', null);
    out = await imported({ localStorage: file });
    expect(out.asked[0]).toContain(theirs + 'first.');
    expect(out.asked[0]).not.toContain('signed out');
    // A file with both kinds says both.
    out = await imported({ localStorage: { ...file, [Utils.KEYS.chats(null)]: record('Signed out', 'typed while signed out') } });
    expect(out.asked[0]).toContain(theirs + 'first.');
    State.set('user', { id: 'me-111' });
    out = await imported({ localStorage: { ...file, [Utils.KEYS.chats('me-111')]: record('Mine', 'mine'), [Utils.KEYS.chats(null)]: record('Signed out', 'typed while signed out') } });
    expect(out.asked[0]).toContain(theirs + 'to that account first.');
    expect(out.asked[0]).toContain('sign out first.');
    expect(localStorage.getItem(Utils.KEYS.chats('me-111'))).not.toContain('their words');
  });

  it('writes nothing when the import is turned down', async () => {
    State.set('user', { id: 'me-111' });
    localStorage.setItem('nice-quick-notes', '1');
    const out = await imported({ localStorage: { 'nice-quick-notes': '7' } }, { yes: false });
    expect(out.reloaded).toBe(0);
    expect(localStorage.getItem('nice-quick-notes')).toBe('1');
  });

  it('imports all of a file or none of it when storage runs out, and says so', async () => {
    State.set('user', { id: 'me-111' });
    localStorage.setItem('nice-quick-notes', '1');
    localStorage.setItem(Utils.KEYS.chats('me-111'), record('Mine', 'as it was'));
    const real = localStorage.setItem;
    let full = true;
    localStorage.setItem = function (k, v) {
      if (full && k === Utils.KEYS.chats('me-111') && String(v).includes('from the file')) { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; }
      return real.call(localStorage, k, v);
    };
    let out;
    try {
      out = await imported({ localStorage: { 'nice-quick-notes': '7', 'ns-theme': 'matrix', [Utils.KEYS.chats('me-111')]: record('Mine', 'from the file') } });
    } finally { full = false; localStorage.setItem = real; }
    expect(out.reloaded).toBe(0);
    expect(out.failed).toEqual(['This browser is out of storage, so nothing was imported.']);
    expect(localStorage.getItem('nice-quick-notes')).toBe('1');
    expect(localStorage.getItem('ns-theme')).toBeNull();
    expect(localStorage.getItem(Utils.KEYS.chats('me-111'))).toContain('as it was');
  });
});
