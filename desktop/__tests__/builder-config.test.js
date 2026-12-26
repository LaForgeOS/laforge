// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const PATH = '../electron-builder.config.js';
const ENV = ['MAC_SIGN_IDENTITY', 'CSC_LINK', 'LAFORGE_TEST_BUILD', 'MS_STORE_IDENTITY_NAME', 'MS_STORE_PUBLISHER', 'MS_STORE_PUBLISHER_NAME'];
const load = (env = {}) => {
  for (const k of ENV) delete process.env[k];
  Object.assign(process.env, env);
  delete require.cache[require.resolve(PATH)];
  return require(PATH);
};
afterEach(() => { for (const k of ENV) delete process.env[k]; delete require.cache[require.resolve(PATH)]; });

describe('the desktop build config', () => {
  it('signs ad hoc, with no hardened runtime or notarizing, when no identity is set', () => {
    const { mac } = load();
    expect(mac.identity).toBe('-');
    expect(mac.hardenedRuntime).toBe(false);
    expect(mac.notarize).toBe(false);
  });

  it('signs, hardens and notarizes with an identity, with the microphone entitlement', () => {
    const { mac } = load({ MAC_SIGN_IDENTITY: 'Developer ID Application: Test (ABC123)' });
    expect(mac.identity).toBe('Developer ID Application: Test (ABC123)');
    expect(mac.hardenedRuntime).toBe(true);
    expect(mac.notarize).toBe(true);
    const plist = require('fs').readFileSync(require('path').join(__dirname, '..', mac.entitlements), 'utf8');
    expect(plist).toContain('com.apple.security.device.audio-input');
  });

  it('signs with the certificate CI hands over, letting electron-builder find its Developer ID', () => {
    const { mac } = load({ CSC_LINK: 'MIIK...base64' });
    expect(mac.identity).toBeUndefined();
    expect(mac.hardenedRuntime).toBe(true);
    expect(mac.notarize).toBe(true);
  });

  it('builds the Microsoft Store package under the identity Partner Center gave, with its tiles, the microphone and laforge:// links', () => {
    const fs = require('fs'), path = require('path');
    const standIn = load();
    expect(standIn.appx.identityName).toBe('LaForge.StandIn');
    const { appx, protocols } = load({ MS_STORE_IDENTITY_NAME: '12345NiceSpaceship.LaForge', MS_STORE_PUBLISHER: 'CN=1A2B3C4D-0000-0000-0000-000000000000', MS_STORE_PUBLISHER_NAME: 'NICE SPACESHIP' });
    expect(appx).toMatchObject({ identityName: '12345NiceSpaceship.LaForge', publisher: 'CN=1A2B3C4D-0000-0000-0000-000000000000', publisherDisplayName: 'NICE SPACESHIP', displayName: 'LaForge' });
    expect(appx.capabilities).toContain('microphone');
    expect(protocols[0].schemes).toEqual(['laforge']);
    // Without these, electron-builder puts its own stock pictures on the tiles.
    for (const f of ['StoreLogo.png', 'Square44x44Logo.png', 'Square150x150Logo.png', 'Wide310x150Logo.png']) {
      expect(fs.existsSync(path.join(__dirname, '..', 'build', 'appx', f))).toBe(true);
    }
    expect(require('../package.json').scripts['build:store']).toContain('--win appx');
  });

  it('builds an app no other program can run as plain Node or attach a debugger to', () => {
    for (const env of [{}, { CSC_LINK: 'MIIK...base64' }]) {
      const c = load(env);
      expect(c.electronFuses).toMatchObject({ runAsNode: false, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false });
      expect(c.extraMetadata.testBuild).toBe(false);
    }
  });

  it('leaves a test build open for automated tests, and never signs one', () => {
    const c = load({ LAFORGE_TEST_BUILD: '1' });
    expect(c.electronFuses).toBeUndefined();
    expect(c.extraMetadata.testBuild).toBe(true);
    expect(() => load({ LAFORGE_TEST_BUILD: '1', CSC_LINK: 'MIIK...base64' })).toThrow(/not signed or released/);
    expect(() => load({ LAFORGE_TEST_BUILD: '1', MAC_SIGN_IDENTITY: 'Developer ID Application: Test (ABC123)' })).toThrow(/not signed or released/);
  });

  // As loose files, any program on the computer could change a page, and
  // LaForge ran it with its permissions and saved keys.
  it('keeps all of its code in the archive, which Electron checks before it runs any', () => {
    for (const env of [{}, { CSC_LINK: 'MIIK...base64' }]) {
      const c = load(env);
      expect(c.electronFuses).toMatchObject({ onlyLoadAppFromAsar: true, enableEmbeddedAsarIntegrityValidation: true });
      expect(c.extraResources).toBeUndefined();
      expect(c.asarUnpack).toEqual(['node_modules/node-pty/**']);
    }
    // What stays outside is signed as the app is, and macOS loads no other.
    const plist = require('fs').readFileSync(require('path').join(__dirname, '..', load().mac.entitlements), 'utf8');
    expect(plist).not.toContain('<key>com.apple.security.cs.disable-library-validation</key>');
    expect(require('fs').readFileSync(require('path').join(__dirname, '..', 'main.js'), 'utf8')).toContain("const ROOT = path.join(__dirname, app.isPackaged ? 'web' : '..');");
  });

  it('ships every folder nice://app/ serves, without tests, bundles or dotfiles', () => {
    const { SERVED_DIRS } = require('../app-protocol.js');
    const web = load().files.filter(f => typeof f === 'object');
    expect(web.map(r => r.to)).toEqual(SERVED_DIRS.map(d => 'web/' + d));
    for (const r of web) {
      expect(r.filter).toEqual(expect.arrayContaining(['!**/__tests__/**', '!js/nice.bundle.js', '!**/.*']));
    }
  });

  it('packs every desktop file main.js loads, and electron only as a dev dependency', () => {
    const c = load();
    const pkg = require('../package.json');
    // The built app carries electron-updater (auto-update.js) and the
    // terminal's node-pty. node-pty is optional: where it can't build (Linux
    // without a compiler) the install still works and the terminal runs
    // single commands.
    expect(pkg.dependencies).toEqual({ 'electron-updater': expect.stringMatching(/^\d+\.\d+\.\d+$/) });
    expect(Object.keys(pkg.optionalDependencies)).toEqual(['node-pty']);
    expect(pkg.optionalDependencies['node-pty']).toMatch(/^\d+\.\d+\.\d+$/);
    expect(c.asarUnpack).toContain('node_modules/node-pty/**');
    expect(c.npmRebuild).toBe(false);
    expect(pkg.devDependencies.electron).toBeTruthy();
    const src = require('fs').readFileSync(require('path').join(__dirname, '../main.js'), 'utf8');
    for (const [, f] of src.matchAll(/require\('\.\/([\w-]+)'\)/g)) expect(c.files).toContain(f + '.js');
    expect(c.files).toContain('search-worker.js');
  });

  it('publishes zips and latest-mac.yml for a signed app to update itself from', () => {
    const c = load();
    expect(c.mac.target).toEqual([{ target: 'dmg', arch: ['arm64', 'x64'] }, { target: 'zip', arch: ['arm64', 'x64'] }]);
    // The names carry no version, so the latest release's address finds them.
    expect(c.mac.artifactName).toBe('LaForge-mac-${arch}.${ext}');
    expect(c.publish).toEqual({ provider: 'generic', url: 'https://github.com/LaForgeOS/laforge/releases/latest/download' });
  });

  it('turns updating on only in a Developer ID build', () => {
    expect(load().extraMetadata.autoUpdate).toBe(false);
    expect(load({ CSC_LINK: 'MIIK...base64' }).extraMetadata.autoUpdate).toBe(true);
    expect(load({ MAC_SIGN_IDENTITY: 'Developer ID Application: Test (ABC123)' }).extraMetadata.autoUpdate).toBe(true);
  });
});

describe('the download page', () => {
  const fs = require('fs'), path = require('path');
  const plist = path.join(__dirname, '..', 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'Info.plist');

  // Electron decides it, and raises it now and then: an older Mac refuses
  // the app after the whole download.
  it.skipIf(!fs.existsSync(plist))('names the oldest macOS that this Electron opens on', () => {
    const [, oldest] = /<key>LSMinimumSystemVersion<\/key>\s*<string>(\d+)/.exec(fs.readFileSync(plist, 'utf8'));
    const page = fs.readFileSync(path.join(__dirname, '..', '..', 'site', 'download.html'), 'utf8');
    expect(page).toContain(`Works on macOS ${oldest} `);
  });
});

describe('removing the app', () => {
  it('leaves the chats, and the download page says in which folder', () => {
    expect(load().nsis.deleteAppDataOnUninstall).toBe(false);
    const page = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'site', 'download.html'), 'utf8');
    const { name } = require('../package.json');
    expect(page).toContain(`<code>~/Library/Application Support/${name}</code>`);
    expect(page).toContain(`<code>%APPDATA%\\${name}</code>`);
  });
});

describe('laforge:// in the built app', () => {
  // macOS's installer for updates renames an app whose file isn't called what
  // its program is, and then doesn't open it again; and macOS shows the name
  // in InfoPlist.strings only while the file is called CFBundleDisplayName.
  it('keeps the Mac app\'s file name, and has macOS show LaForge', () => {
    const { productName, mac } = load();
    expect(productName).toBe('LaForge');
    expect(mac.executableName).toBe('La Forge');
    expect(mac.extendInfo).toMatchObject({ CFBundleDisplayName: mac.executableName, LSHasLocalizedDisplayName: true });
    expect(mac.extendInfo).not.toHaveProperty('CFBundleExecutable');
    const { from } = mac.extraResources.find(r => r.to === 'en.lproj/InfoPlist.strings');
    const strings = require('fs').readFileSync(require('path').join(__dirname, '..', from), 'utf8');
    expect(strings).toContain('"CFBundleDisplayName" = "LaForge";');
  });

  it('declares the laforge scheme, so macOS and Linux send its links to LaForge', () => {
    const c = load();
    const schemes = [].concat(c.protocols || []).flatMap(p => p.schemes || []);
    expect(schemes).toContain('laforge');
  });

  // main.js registers the links itself on Windows, so the uninstaller has to
  // be told; an update runs the old version's uninstaller too.
  it('leaves no link to a program that is gone on Windows, and keeps it through an update', () => {
    const script = require('fs').readFileSync(require('path').join(__dirname, '..', 'build', load().nsis.include || 'installer.nsh'), 'utf8');
    const steps = script.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith(';'));
    expect(steps).toEqual(['!macro customUnInstall', '${ifNot} ${isUpdated}', 'DeleteRegKey HKCU "Software\\Classes\\laforge"', '${endIf}', '!macroend']);
  });
});
