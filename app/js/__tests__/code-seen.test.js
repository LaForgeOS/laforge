/**
 * Code never writes over what its model was not shown: the tools
 * (code-tools.js) on the desktop app's own file host (desktop/code-host.js)
 * and a real folder. A user who changes a file by hand between two of
 * Code's steps keeps that change, and a file read in part is not replaced
 * by that part.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';

const { Workspace } = createRequire(import.meta.url)('../../../desktop/code-host.js');

let dir, ws;
const disk = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
const put = (name, text) => fs.writeFileSync(path.join(dir, name), text);
const tool = async (id, input) => { const r = await ToolRegistry.execute(id, input); if (r && r.error) throw new Error(r.error); return r; };
const read = (p, opts) => tool('code-read', { path: p, ...opts });
const write = (p, content, opts) => tool('code-write', { path: p, content, ...opts });
const edit = (p, old_text, new_text) => tool('code-edit', { path: p, old_text, new_text });

beforeEach(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nice-seen-')));
  ws = await Workspace.open(dir);
  window.NiceDesktop = { code: {
    read: (p, o) => ws.readFile(p, o), write: (p, c, o) => ws.writeFile(p, c, o), edit: (p, a, b, o) => ws.editFile(p, a, b, o),
  } };
  CodeTools.register();
  CodeTools.forget();
});
afterEach(() => { delete window.NiceDesktop; CodeTools._test.reset(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('Code and a file changed by hand', () => {
  it('does not write over a change made since it read the file, and writes once it has read it again', async () => {
    put('app.js', 'const a = 1;\n');
    await read('app.js');
    fs.appendFileSync(path.join(dir, 'app.js'), 'const mine = 2;\n');
    await expect(write('app.js', 'const a = 1;\nconst c = 3;\n')).rejects.toThrow('app.js has changed since it was read. Read it again');
    expect(disk('app.js')).toBe('const a = 1;\nconst mine = 2;\n');
    expect((await read('app.js')).content).toContain('mine');
    await write('app.js', 'const a = 1;\nconst mine = 2;\nconst c = 3;\n');
    expect(disk('app.js')).toBe('const a = 1;\nconst mine = 2;\nconst c = 3;\n');
  });

  it('knows what it wrote itself, until someone else changes it', async () => {
    await write('new.js', 'one\n');
    await write('new.js', 'one\ntwo\n');
    put('new.js', 'one\ntwo\nmine\n');
    await expect(write('new.js', 'one\ntwo\nthree\n')).rejects.toThrow('has changed since');
    expect(disk('new.js')).toBe('one\ntwo\nmine\n');
  });

  it('writes a long file in parts, and may then replace it, since it knows all of it', async () => {
    expect(await write('long.js', 'one\ntwo', { append: true })).toMatchObject({ created: true });
    expect(await write('long.js', 'three\n', { append: 'true' })).toMatchObject({ path: 'long.js', created: false, bytes: 14 });
    expect(disk('long.js')).toBe('one\ntwo\nthree\n');
    await write('long.js', 'one\n');
    expect(disk('long.js')).toBe('one\n');
  });

  it('adds to a file it was not shown, and knows no more of it than before', async () => {
    put('log.txt', 'mine\n');
    await write('log.txt', 'added\n', { append: true });
    expect(disk('log.txt')).toBe('mine\nadded\n');
    await expect(write('log.txt', 'added\n')).rejects.toThrow('Only part of log.txt has been read');
    expect(disk('log.txt')).toBe('mine\nadded\n');
  });

  it('does not replace a file it never read, whatever way it is spelled', async () => {
    put('notes.txt', 'mine\n');
    for (const p of ['notes.txt', './notes.txt', path.join(dir, 'notes.txt')]) await expect(write(p, 'yours\n')).rejects.toThrow('notes.txt is already there and has not been read.');
    await read('./notes.txt');
    await write('notes.txt', 'ours\n');
    expect(disk('notes.txt')).toBe('ours\n');
  });

  it('still knows all of a file after its own edit, and not after an edit to one it never read', async () => {
    put('a.txt', 'one\ntwo\n'); put('b.txt', 'one\ntwo\n');
    await read('a.txt');
    await edit('a.txt', 'two', 'TWO');
    await write('a.txt', 'one\nTWO\nthree\n');
    await edit('b.txt', 'two', 'TWO');
    await expect(write('b.txt', 'TWO\n')).rejects.toThrow('Only part of b.txt has been read');
    // An edit keeps what was added by hand, but the model has not seen it.
    fs.appendFileSync(path.join(dir, 'a.txt'), 'mine\n');
    await edit('a.txt', 'three', 'THREE');
    expect(disk('a.txt')).toBe('one\nTWO\nTHREE\nmine\n');
    await expect(write('a.txt', 'one\nTWO\nTHREE\n')).rejects.toThrow('has');
    expect(disk('a.txt')).toContain('mine');
  });

  it('starts each conversation with nothing read', async () => {
    put('a.txt', 'one\n');
    await read('a.txt');
    CodeTools.forget();
    await expect(write('a.txt', 'two\n')).rejects.toThrow('has not been read');
    expect(disk('a.txt')).toBe('one\n');
  });

  it('replaces a file that is not text only when told to, as before', async () => {
    fs.writeFileSync(path.join(dir, 'old.csv'), Buffer.from([0x63, 0xe9, 0x0a])); // Latin-1
    expect((await read('old.csv')).note).toContain('Not exact UTF-8');
    await expect(write('old.csv', 'cé\n')).rejects.toThrow('Pass overwrite');
    await write('old.csv', 'cé\n', { overwrite: true });
    expect(disk('old.csv')).toBe('cé\n');
  });
});

describe('Code and a file it has read in part', () => {
  const lines = (n) => Array.from({ length: n }, (_, i) => 'line ' + (i + 1)).join('\n') + '\n';

  it('says where a long file goes on, and replaces it only once all of it was read', async () => {
    put('long.txt', lines(5000));
    const first = await read('long.txt');
    expect(first.endLine).toBe(2000);
    expect(first.note).toBe('Lines 1 to 2000 of 5000: the rest did not fit in one read. Read on with offset 2000.');
    await expect(write('long.txt', first.content)).rejects.toThrow('Only part of long.txt has been read');
    await read('long.txt', { offset: 4000 });
    await expect(write('long.txt', first.content)).rejects.toThrow('Only part');
    await read('long.txt', { offset: 2000 });
    await write('long.txt', 'short\n');
    expect(disk('long.txt')).toBe('short\n');
  });

  it('says nothing about the rest when a slice was asked for', async () => {
    put('long.txt', lines(300));
    expect((await read('long.txt', { offset: 10, limit: 20 })).note).toBeUndefined();
    await expect(write('long.txt', 'x')).rejects.toThrow('Only part');
  });

  it('never replaces one with lines too long to show, nor saves the words that stand for what was cut', async () => {
    const data = JSON.stringify({ list: Array.from({ length: 2000 }, (_, i) => i) }) + '\n';
    put('data.json', data);
    const got = await read('data.json');
    expect(got.content).toContain('[line cut at 2000 characters]');
    await expect(write('data.json', got.content)).rejects.toThrow('lines too long to be read whole');
    await expect(write('copy.json', got.content)).rejects.toThrow('stands for the rest of a long line');
    await expect(edit('data.json', '"list"', '"list ' + got.content.slice(-60))).rejects.toThrow('stands for the rest of a long line');
    expect(disk('data.json')).toBe(data);
    expect(fs.existsSync(path.join(dir, 'copy.json'))).toBe(false);
    await edit('data.json', '{"list":[0,', '{"list":[-1,');
    expect(disk('data.json')).toBe(data.replace('[0,', '[-1,'));
  });

  it('takes an empty file as read whole', async () => {
    put('empty.txt', '');
    await read('empty.txt');
    await write('empty.txt', 'x\n');
    expect(disk('empty.txt')).toBe('x\n');
  });
});
