// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'module';
import path from 'path';

// The Mac helper itself, built from source here and asked questions that
// press nothing, move nothing and need no permission: which app is at a
// point, where an app is, what has the keyboard. Only where there is a Mac
// with Xcode's command line tools.
const require = createRequire(import.meta.url);
const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const hasSwift = process.platform === 'darwin' && (() => { try { execFileSync('xcrun', ['--find', 'swiftc'], { stdio: 'ignore' }); return true; } catch { return false; } })();

describe.skipIf(!hasSwift)('the Mac helper', () => {
  let dir, child, send;
  const waiting = new Map();
  let n = 0;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nice-helper-'));
    const file = path.join(dir, 'helper');
    execFileSync('xcrun', ['swiftc', '-O', path.join(__dirname, '..', 'native', 'computer-helper.swift'), '-o', file], { stdio: 'pipe' });
    child = spawn(file, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
        const j = JSON.parse(buf.slice(0, i));
        const done = waiting.get(j.id);
        if (done) { waiting.delete(j.id); done(j); }
      }
    });
    // A line as the app writes it, and its answer; null when none comes.
    send = (line, id) => new Promise((resolve) => {
      const timer = setTimeout(() => { waiting.delete(id); resolve(null); }, 5000);
      waiting.set(id, (j) => { clearTimeout(timer); resolve(j); });
      child.stdin.write(line + '\n');
    });
  }, 240000);

  afterAll(() => {
    if (child) child.kill();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  const ask = (req) => { const id = ++n; return send(JSON.stringify({ id, ...req }), id); };

  it('answers a request it cannot read, so the app is not left waiting', async () => {
    // Half an emoji: JSON.stringify writes it as an escape the helper's
    // reader refuses.
    const id = ++n;
    const line = JSON.stringify({ id, cmd: 'resolve', name: 'a\ud83d' });
    expect(line).toContain('\\ud83d');
    expect(await send(line, id)).toMatchObject({ id, ok: false, error: expect.stringMatching(/could not be read/) });
    // And is still there for the next one.
    expect(await ask({ cmd: 'info' })).toMatchObject({ ok: true });
  });

  it('never answers about the field with the keyboard without naming one', async () => {
    // Without Accessibility permission (a test run has none) the helper
    // can't know the field: it must say so. With it, the answer names a
    // field or says that nothing has the keyboard.
    const r = await ask({ cmd: 'focus' });
    expect(r).not.toBeNull();
    if (r.ok) expect(typeof r.role === 'string' || r.none === true).toBe(true);
    else expect(r.error).toBeTruthy();
    const info = await ask({ cmd: 'info' });
    if (!info.trusted) expect(r.ok).toBe(false);
  });

  it('finds Finder by name, and still no app by a path or a name nothing has', async () => {
    expect(await ask({ cmd: 'resolve', name: 'Finder' })).toMatchObject({ ok: true, bundleId: 'com.apple.finder', name: 'Finder' });
    expect(await ask({ cmd: 'resolve', name: 'finder' })).toMatchObject({ ok: true, bundleId: 'com.apple.finder' });
    expect(await ask({ cmd: 'resolve', name: 'TextEdit' })).toMatchObject({ ok: true, bundleId: 'com.apple.TextEdit' });
    expect(await ask({ cmd: 'resolve', name: 'No Such App Anywhere' })).toMatchObject({ ok: false, error: 'ENOAPP' });
    expect(await ask({ cmd: 'resolve', name: '../CoreServices/Finder' })).toMatchObject({ ok: false, error: 'ENOAPP' });
    expect(await ask({ cmd: 'resolve', name: '/System/Library/CoreServices/Finder.app' })).toMatchObject({ ok: false, error: 'ENOAPP' });
  });

  it('does not take the pointer for the menu bar', async () => {
    // The pointer is a window of the window server's, as the menu bar is,
    // and it is always on top of the point it is at.
    const c = await ask({ cmd: 'cursor' });
    expect(c.ok).toBe(true);
    const at = await ask({ cmd: 'appAt', x: c.x, y: c.y });
    expect(at.ok).toBe(true);
    // Unless it is up in the menu bar just now, or the screen is locked:
    // the lock screen is the window server's too, over every point.
    const front = await ask({ cmd: 'frontmost' });
    if (c.y > 100 && front.bundleId !== 'com.apple.loginwindow') expect(at.menuBar).toBeUndefined();
  });

  it('does not name the Dock or Notification Center as the app at every point of the screen', async () => {
    // Each has a window over the whole display that lets clicks through
    // (the Dock's while the Dock shows, Notification Center's during a
    // banner). Points well apart can't all be theirs.
    const points = [[300, 200], [700, 250], [500, 450], [900, 500], [350, 550]];
    const owners = [];
    for (const [x, y] of points) owners.push((await ask({ cmd: 'appAt', x, y })).bundleId || '');
    for (const overlay of ['com.apple.dock', 'com.apple.notificationcenterui']) {
      expect(owners.every(o => o === overlay)).toBe(false);
    }
  });

  it('names no app for a point off every display', async () => {
    const off = await ask({ cmd: 'appAt', x: -99999, y: -99999 });
    expect(off).toMatchObject({ ok: true });
    expect(off.pid).toBeUndefined();
  });
});
