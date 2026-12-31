/* electron-builder's config for the LaForge desktop app.

   The app's own files go in its asar archive, and so does the web app it
   serves through nice://app/ (app/, public/ and assets/, app-protocol.js
   SERVED_DIRS), under web/, which main.js reads when packaged, without
   tests, bundles or source-only files (as scripts/build-site.js leaves them
   out of the website). Electron checks the archive against the app itself
   (electronFuses): as loose files, any program on the computer could change
   a page and have LaForge run it, with its permissions and saved keys.

   Without a certificate the Mac app is signed ad hoc ("-"): no Apple
   account, but a whole, valid seal, which Apple silicon needs to run a
   downloaded app at all. Developer ID signing and notarizing are off unless
   their environment is set:
     MAC_SIGN_IDENTITY   the Developer ID Application certificate's name in
                         the keychain, e.g. "Developer ID Application: Name (TEAMID)"
     CSC_LINK, CSC_KEY_PASSWORD
                         or the certificate itself, as a base64 .p12 and its
                         password (how the release workflow hands it over);
                         electron-builder finds the Developer ID in it
     APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID
                         notarize with an Apple ID (or APPLE_API_KEY,
                         APPLE_API_KEY_ID, APPLE_API_ISSUER for an API key)
   A signed build is notarized too, and fails if those are missing or half
   set, rather than quietly shipping unnotarized.  */
const signing = !!(process.env.MAC_SIGN_IDENTITY || process.env.CSC_LINK);

// A built app is locked against being driven from outside (electronFuses
// below, and main.js for Chromium's own debugging switches). Automated
// tests drive the app exactly that way, so LAFORGE_TEST_BUILD=1 builds one
// left open for them. Never a signed one: that is the app people install.
const testBuild = process.env.LAFORGE_TEST_BUILD === '1';
if (testBuild && signing) throw new Error('LAFORGE_TEST_BUILD makes an app that can be driven from outside; it is not signed or released. Unset it, or the signing settings.');
const speechRuntime = require('./scripts/speech-runtime');

// Computer control's helper (native/computer-helper.swift on a Mac,
// native/computer-helper.cs on Windows), built by scripts/computer-helper.js
// when desktop/ is installed. A build without it would ship with computer
// control quietly missing, so it stops. A Windows app packaged on a Mac
// can't have it (the compiler is Windows's own) and only warns, unless in CI.
const fs = require('fs');
const path = require('path');
const { outFor } = require('./scripts/computer-helper');
function checkComputerHelper(context) {
  const target = context.electronPlatformName;
  if (target !== 'darwin' && target !== 'win32') return;
  const file = outFor(target);
  if (fs.existsSync(file)) {
    if (target === 'darwin' && !fs.existsSync(path.join(__dirname, 'native/bin/laforge-sign-in'))) {
      throw new Error('laforge-sign-in is missing. Run node scripts/computer-helper.js in desktop/ on a Mac.');
    }
    return;
  }
  const fix = target === 'darwin'
    ? 'run `node scripts/computer-helper.js` in desktop/ on a Mac with Xcode\'s command line tools'
    : 'run `node scripts/computer-helper.js` in desktop/ on Windows';
  const msg = path.relative(__dirname, file) + ' is missing: ' + fix + '.';
  if (target === process.platform || process.env.CI) throw new Error(msg);
  console.warn('warning: ' + msg + ' This build has no computer control.');
}

// Dotfiles stay out (a local .env), as on the website.
const WEB_SKIP = ['**/__tests__/**', '**/*.test.js', 'js/nice.bundle.js', 'js/nice.bundle.min.js', 'icons/generate-icons.html', '**/.*', '**/.*/**'];
const web = (dir) => ({ from: path.join('..', dir), to: 'web/' + dir, filter: ['**/*', ...WEB_SKIP.map(p => '!' + p)] });

module.exports = {
  appId: 'com.laforgeos.desktop',
  productName: 'LaForge',
  directories: { output: 'dist' },
  files: [
    'package.json',
    'main.js',
    'preload.js',
    'app-protocol.js',
    'app-link.js',
    'mac-sign-in.js',
    'code-host.js',
    'codex-host.js',
    'llm-host.js',
    'browser-host.js',
    'recent-folders.js',
    'pty-host.js',
    'search-worker.js',
    'update-check.js',
    'auto-update.js',
    'computer-host.js',
    'computer-bar.js',
    'app-menu.js',
    'smoke.js',
    'icons/**/*',
    web('app'), web('public'), web('assets'),
  ],
  // node-pty (Code's terminal) is the one native module. It ships built
  // for macOS and Windows and builds itself on Linux, against Node's stable
  // ABI, so there is nothing to rebuild for Electron. Its binary and the
  // helper it starts shells with must be real files, outside the archive.
  // laforge:// links, how the user's browser hands a sign-in back
  // (app-link.js): CFBundleURLTypes in the Mac app, the scheme in the Linux
  // .desktop file. On Windows the app registers it for the user when it runs.
  protocols: [{ name: 'LaForge', schemes: ['laforge'] }],
  npmRebuild: false,
  asarUnpack: ['node_modules/node-pty/**'],
  // Transformers.js, which voice and dictation hear with, is not in git
  // (scripts/speech-runtime.js says why): fetched and checked before packing,
  // and the build stops if it can't be. Mac and Windows builds also need
  // computer control's helper.
  beforePack: async (context) => { checkComputerHelper(context); await speechRuntime.ensure(); },
  // Where a signed Mac app looks for updates (auto-update.js), written into
  // it as app-update.yml: the latest release's files, by the same unchanging
  // names as the download page's links.
  publish: { provider: 'generic', url: 'https://github.com/LaForgeOS/laforge/releases/latest/download' },
  // Only an app signed with the Developer ID can update itself: macOS
  // refuses an update whose signature doesn't match the running app's, and
  // an ad hoc one matches nothing. main.js reads this from package.json.
  extraMetadata: { autoUpdate: signing, testBuild },
  // Electron's own switches, set in the app's binary before it is signed.
  // As Electron ships, any program on the computer can start the app as
  // plain Node (ELECTRON_RUN_AS_NODE=1), or with Node's inspector open, and
  // run its own code as LaForge: with the Accessibility, Screen Recording
  // and microphone permissions people gave LaForge, and the Keychain item
  // that encrypts their saved keys. The app needs none of the three itself
  // (its search worker is a thread, the terminal has its own helper). On
  // Windows node-pty would fork to list what runs in a terminal it closes;
  // refused that, it leaves it to Windows, which ends them with the terminal.
  // smoke.js checks the built app really refuses.
  // The last two keep the app's code the code it was built with: Electron
  // starts it from the archive only, never from a folder put beside it, and
  // on a Mac and Windows it checks what it reads there against the
  // archive's fingerprint, kept in the app's signed part.
  // scripts/sealed-check.js changes a built app and checks that it won't
  // start.
  electronFuses: testBuild ? undefined : {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    onlyLoadAppFromAsar: true,
    enableEmbeddedAsarIntegrityValidation: true,
  },
  mac: {
    // People see LaForge; the file is still La Forge.app, with the program
    // La Forge in it. On an update macOS's installer renames an app that
    // isn't called what its program is, and then doesn't open it again. So
    // the two keep one name, and Finder, the Dock and System Settings take
    // the shown one from en.lproj/InfoPlist.strings, which macOS uses as long
    // as the file is called what CFBundleDisplayName says. The file can be
    // renamed when everyone has to download the app afresh anyway, as after
    // a change of the Apple account it is signed with.
    executableName: 'La Forge',
    category: 'public.app-category.productivity',
    icon: '../assets/laforge/laforge-icon-1024.png',
    // One disk image per chip. The names carry no version, so the site's
    // links (releases/latest/download/<name>) always get the newest one.
    // The zips are what a signed app updates itself from (auto-update.js),
    // listed with their checksums in latest-mac.yml.
    target: [{ target: 'dmg', arch: ['arm64', 'x64'] }, { target: 'zip', arch: ['arm64', 'x64'] }],
    // Contents/Resources/laforge-computer: signed with the app like every
    // Mach-O in it (ad hoc, or the Developer ID with the hardened runtime
    // and entitlementsInherit, which it doesn't need but runs under), so
    // notarization takes it. Its Accessibility comes from LaForge's grant.
    extraResources: [
      { from: 'native/bin/laforge-computer', to: 'laforge-computer' },
      { from: 'native/bin/laforge-sign-in', to: 'laforge-sign-in' },
      { from: 'build/InfoPlist.strings', to: 'en.lproj/InfoPlist.strings' },
    ],
    artifactName: 'LaForge-mac-${arch}.${ext}',
    // "-": sign ad hoc, with no certificate. With a Developer ID (by name,
    // or found in CSC_LINK when undefined) it signs, hardens and notarizes.
    identity: signing ? (process.env.MAC_SIGN_IDENTITY || undefined) : '-',
    hardenedRuntime: signing,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    notarize: signing,
    extendInfo: {
      CFBundleDisplayName: 'La Forge',
      LSHasLocalizedDisplayName: true,
      NSMicrophoneUsageDescription: 'LaForge uses the microphone only while you dictate into the prompt or talk in Voice, until you end it. What you say is turned into words on this Mac.',
    },
  },
  // Windows: one installer per chip, unsigned for now, so Windows SmartScreen
  // asks people to confirm the first run (laforgeos.com/download says how).
  // Like the Mac files, the names carry no version.
  win: {
    icon: '../assets/laforge/laforge-icon-1024.png',
    target: [{ target: 'nsis', arch: ['x64', 'arm64'] }],
    artifactName: 'LaForge-win-${arch}.${ext}',
    // Computer control's helper, as resources/laforge-computer.exe (one
    // file for x64 and Arm64). Left out, with a warning, when it wasn't built.
    extraResources: fs.existsSync(outFor('win32')) ? [{ from: 'native/bin/laforge-computer.exe', to: 'laforge-computer.exe' }] : [],
  },
  // The Microsoft Store's package (`npm run build:store`, which asks for
  // the appx target in place of the installer). The Store signs it, so it
  // needs no certificate here, and installs its updates (main.js leaves the
  // download banner out of it). Its identity is the one Partner Center gives
  // the reserved name (Product identity), set in the environment:
  //   MS_STORE_IDENTITY_NAME   Package/Identity/Name, e.g. 12345NiceSpaceship.LaForge
  //   MS_STORE_PUBLISHER       Package/Identity/Publisher, e.g. CN=1A2B3C4D-...
  //   MS_STORE_PUBLISHER_NAME  Package/Properties/PublisherDisplayName
  // Without them it is built under a stand-in identity the Store turns away:
  // enough to see that it builds. Its laforge:// links are declared in its
  // manifest from `protocols` above; its tiles are in build/appx.
  appx: {
    identityName: process.env.MS_STORE_IDENTITY_NAME || 'LaForge.StandIn',
    publisher: process.env.MS_STORE_PUBLISHER || 'CN=LaForge stand-in',
    publisherDisplayName: process.env.MS_STORE_PUBLISHER_NAME || 'LaForge',
    applicationId: 'LaForge',
    displayName: 'LaForge',
    backgroundColor: '#0a0a0a',
    // Voice and dictation; runFullTrust (a desktop app) is always added.
    capabilities: ['internetClient', 'microphone'],
    artifactName: 'LaForge-store-${arch}.${ext}',
  },
  // Installs for the user alone, with no admin prompt, and adds Start menu
  // and desktop shortcuts named LaForge.
  nsis: {
    oneClick: true,
    perMachine: false,
    shortcutName: 'LaForge',
    uninstallDisplayName: 'LaForge',
    // Chats, keys and settings stay for a reinstall; the download page says
    // where they are.
    deleteAppDataOnUninstall: false,
    include: 'installer.nsh',
  },
};
