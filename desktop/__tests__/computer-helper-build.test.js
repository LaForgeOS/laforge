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
    expect(config.mac.extraResources).toEqual([{ from: 'native/bin/laforge-computer', to: 'laforge-computer' }]);
  });
});
