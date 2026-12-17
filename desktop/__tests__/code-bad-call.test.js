// @vitest-environment node
/**
 * The Code view turns down an edit, a write or a command that cannot run
 * as written without asking the user (CodeTools.badCall). That is a copy
 * of checks the desktop app makes, so it must never be stricter than the
 * desktop app: every call it turns down is one the real workspace refuses
 * too, and where it gives the desktop app's words, they are the same.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const { Workspace } = require('../code-host.js');
const CodeTools = require('../../app/js/lib/code-tools.js');

let tmp, ws;
beforeEach(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nice-badcall-')));
  fs.writeFileSync(path.join(tmp, 'a.js'), 'x\n');
  ws = await Workspace.open(tmp);
});
afterEach(() => {
  ws.killAll({ hard: true });
  fs.rmSync(tmp, { recursive: true, force: true });
});

const refusal = async (p) => { try { await p; return null; } catch (e) { return e; } };
// The calls as CodeTools hands them to the host.
const onHost = (tool, i) => tool === 'run_command' ? ws.run(i.command, { timeoutMs: 5000 })
  : tool === 'write_file' ? ws.writeFile(i.path, i.content, {})
  : ws.editFile(i.path, i.old_text, i.new_text, {});

describe('calls Code turns down without asking', () => {
  const cases = [
    ['run_command', {}],
    ['run_command', { command: '   ' }],
    ['run_command', { command: 42 }],
    ['write_file', { content: 'x' }],
    ['write_file', { path: 'new.txt' }],
    ['write_file', { path: 'new.txt', content: 42 }],
    ['edit_file', { path: 'a.js' }],
    ['edit_file', { path: 'a.js', old_text: 'x' }],
    ['edit_file', { path: 'a.js', old_text: '', new_text: 'y' }],
    ['edit_file', { path: 'a.js', old_text: 'x', new_text: 'x' }],
    ['edit_file', { old_text: 'x', new_text: 'y' }],
  ];
  it.each(cases)('%s %j is refused by the desktop app in the same words', async (tool, input) => {
    const why = CodeTools.badCall(tool, input);
    expect(why).not.toBe('');
    const e = await refusal(onHost(tool, input));
    expect(e).not.toBeNull();
    expect(e.message).toBe(why);
  });

  // An empty path is the folder itself to the desktop app: refused there
  // too, in other words.
  it.each([['write_file', { path: '', content: 'x' }], ['edit_file', { path: '', old_text: 'x', new_text: 'y' }]])('%s %j is refused by the desktop app as well', async (tool, input) => {
    expect(CodeTools.badCall(tool, input)).toBe('Path is empty.');
    expect(await refusal(onHost(tool, input))).not.toBeNull();
    expect(fs.readdirSync(tmp)).toEqual(['a.js']);
  });

  // Only spaces or a tab is a file's name to the desktop app, and it
  // writes it. Turning that down here would be stricter than the app.
  // Windows has no file named with a tab: there the desktop app refuses it itself.
  it.each(process.platform === 'win32' ? [' '] : [' ', '\t'])('a write to the path %j is let through, as the desktop app writes it', async (name) => {
    const input = { path: name, content: 'x' };
    expect(CodeTools.badCall('write_file', input)).toBe('');
    await onHost('write_file', input);
    expect(fs.readFileSync(path.join(tmp, name), 'utf8')).toBe('x');
  });

  it('lets through what the desktop app runs', async () => {
    expect(CodeTools.badCall('write_file', { path: 'new.txt', content: '' })).toBe('');
    expect(CodeTools.badCall('edit_file', { path: 'a.js', old_text: 'x', new_text: '' })).toBe('');
    await onHost('write_file', { path: 'new.txt', content: '' });
    await onHost('edit_file', { path: 'a.js', old_text: 'x', new_text: '' });
    expect(fs.readFileSync(path.join(tmp, 'a.js'), 'utf8')).toBe('\n');
  });
});
