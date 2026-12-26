// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'module';
import path from 'path';

const require = createRequire(import.meta.url);
const B = require('../scripts/computer-helper.js');

describe('building the computer-control helper', () => {
  it('names the helper for each platform', () => {
    expect(path.basename(B.outFor('darwin'))).toBe('laforge-computer');
    expect(path.basename(B.outFor('win32'))).toBe('laforge-computer.exe');
  });

  it('finds Windows\'s own C# compiler and the UI Automation assemblies beside it, 64-bit first', () => {
    const have = new Set([
      'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
      'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\WPF\\UIAutomationClient.dll',
      'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\WPF\\UIAutomationTypes.dll',
      'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\WPF\\WindowsBase.dll',
      'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
    ]);
    const found = B.findCsc({ WINDIR: 'C:\\Windows' }, (f) => have.has(f));
    expect(found.csc).toBe('C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe');
    expect(found.refs).toHaveLength(3);
    expect(B.findCsc({ WINDIR: 'C:\\Windows' }, () => false)).toBeNull();
    // The compiler without the assemblies is no use.
    expect(B.findCsc({ WINDIR: 'C:\\Windows' }, (f) => f.endsWith('csc.exe'))).toBeNull();
  });

  it('compiles one AnyCPU exe, for x64 and Arm64 alike', () => {
    const args = B.cscArgs(['C:\\w\\UIAutomationClient.dll'], 'src.cs', 'out.exe');
    expect(args).toContain('/platform:anycpu');
    expect(args).toContain('/target:exe');
    expect(args).toContain('/out:out.exe');
    expect(args).toContain('/r:C:\\w\\UIAutomationClient.dll');
    expect(args).toContain('/r:System.Web.Extensions.dll');
    expect(args.at(-1)).toBe('src.cs');
  });
});

describe('packaging without the helper', () => {
  const config = require('../electron-builder.config.js');
  const fs = require('fs');
  const env = { ...process.env };
  afterEach(() => { vi.restoreAllMocks(); process.env = { ...env }; });

  it('stops a Mac or Windows build that is missing it on its own platform or in CI, and warns otherwise', async () => {
    vi.spyOn(fs, 'existsSync').mockReturnValue(false);
    // The same hook also fetches the speech runtime: not here.
    vi.spyOn(require('../scripts/speech-runtime.js'), 'ensure').mockResolvedValue();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    process.env.CI = 'true';
    await expect(config.beforePack({ electronPlatformName: 'win32' })).rejects.toThrow(/laforge-computer\.exe is missing/);
    await expect(config.beforePack({ electronPlatformName: 'darwin' })).rejects.toThrow(/laforge-computer is missing/);
    delete process.env.CI;
    const other = process.platform === 'win32' ? 'darwin' : 'win32';
    await expect(config.beforePack({ electronPlatformName: other })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no computer control'));
    await expect(config.beforePack({ electronPlatformName: 'linux' })).resolves.toBeUndefined();
  });

  it('ships the helper in the Mac app\'s Resources', () => {
    expect(config.mac.extraResources).toContainEqual({ from: 'native/bin/laforge-computer', to: 'laforge-computer' });
  });
});

// The Mac helper itself, built from source here and asked which key gives a
// letter on a keyboard layout. It presses nothing and needs no permission.
// Only where there is a Mac with Xcode's command line tools.
const { execFileSync, spawn: spawnProc } = require('child_process');
const os = require('os');
const hasSwift = process.platform === 'darwin' && (() => { try { execFileSync('xcrun', ['--find', 'swiftc'], { stdio: 'ignore' }); return true; } catch { return false; } })();

describe.skipIf(!hasSwift)('the Mac helper and the keyboard layout', () => {
  const fs = require('fs');
  let dir, ask, child;
  const start = () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nice-helper-'));
    const file = path.join(dir, 'helper');
    execFileSync('xcrun', ['swiftc', '-O', path.join(__dirname, '..', 'native', 'computer-helper.swift'), '-o', file], { stdio: 'pipe' });
    child = spawnProc(file, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    const waiting = new Map();
    let buf = '', n = 0;
    child.stdout.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
        const j = JSON.parse(buf.slice(0, i));
        const done = waiting.get(j.id);
        if (done) { waiting.delete(j.id); done(j); }
      }
    });
    ask = (req) => new Promise((resolve) => { const id = ++n; waiting.set(id, resolve); child.stdin.write(JSON.stringify({ id, ...req }) + '\n'); });
  };
  afterEach(() => { if (child) { child.kill(); child = null; } if (dir) { fs.rmSync(dir, { recursive: true, force: true }); dir = null; } });
  const codes = async (layout, chars, holdCmd = false) => {
    const out = {};
    for (const ch of chars) out[ch] = (await ask({ cmd: 'keycode', char: ch, layout, holdCmd })).code;
    return out;
  };

  it('finds each letter where the layout has it, not where a US keyboard does', async () => {
    start();
    const US = require('../computer-host').KEY_CODES;
    // On a US keyboard the answer is the table the app has always used.
    expect(await codes('com.apple.keylayout.US', ['a', 'q', 'w', 'z', 'm', 'y', '1', ';', '-'])).toEqual({ a: US.a, q: US.q, w: US.w, z: US.z, m: US.m, y: US.y, 1: US[1], ';': US[';'], '-': US['-'] });
    // French: A and Q change places, as do Z and W; M is where ; is.
    expect(await codes('com.apple.keylayout.French', ['a', 'q', 'z', 'w', 'm'])).toEqual({ a: US.q, q: US.a, z: US.w, w: US.z, m: US[';'] });
    // German: Z and Y change places.
    expect(await codes('com.apple.keylayout.German', ['z', 'y', 'a'])).toEqual({ z: US.y, y: US.z, a: US.a });
    // Dvorak moves nearly everything; with QWERTY shortcuts, cmd puts it back.
    expect(await codes('com.apple.keylayout.Dvorak', ['q', 'z'])).toEqual({ q: US.x, z: US['/'] });
    expect(await codes('com.apple.keylayout.DVORAK-QWERTYCMD', ['q', 'z'], true)).toEqual({ q: US.q, z: US.z });
    // A digit a French keyboard only types with shift has no key of its
    // own: no answer, and the app keeps the US position.
    expect((await ask({ cmd: 'keycode', char: '1', layout: 'com.apple.keylayout.French' })).code).toBeUndefined();
    // The layout in use answers too, and an unknown one is an error.
    expect((await ask({ cmd: 'keycode', char: 'a' })).ok).toBe(true);
    expect(await ask({ cmd: 'keycode', char: 'a', layout: 'no.such.layout' })).toMatchObject({ ok: false, error: 'ENOLAYOUT' });
  }, 180000);
});
