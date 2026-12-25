# Mac and Windows

The desktop app is one Electron app. The same code builds both, and nobody
needs a PC to make the Windows app: the release workflow
(`.github/workflows/desktop-release.yml`) builds the Mac app on a GitHub Mac
machine and the Windows app on a GitHub Windows machine, then opens each and
runs its self-check (`desktop/smoke.js`) before publishing.

| | Mac | Windows |
|---|---|---|
| Installer | DMG, Apple silicon and Intel | One-click installer (NSIS), x64 and Arm; and a Microsoft Store package (below) |
| Signed | Developer ID (Nice Spaceship, Inc.), notarized by Apple, since 3.9.0 (`desktop-release.yml`; without its secrets a build is signed ad hoc and macOS asks for Open Anyway) | No: Windows shows "Windows protected your PC" on first run |
| Updates | By itself, since the first release with `auto-update.js`: downloads in the background, installs on quit or on Restart (needs the Developer ID; an ad hoc build gets the banner) | A banner with a link to the download page; the Store's copy is updated by the Store |
| Built and self-checked on | GitHub's macos-15 | GitHub's windows-latest |

Anything that has to differ between the two goes in a small native helper or
behind a `process.platform` check. This file keeps track of every such
difference, so nothing Mac-only ships without its Windows half being known.

## What differs today

| Area | Mac | Windows | Where |
|---|---|---|---|
| Terminal shell | The user's shell, else zsh | PowerShell | `pty-host.js` `shellFor` |
| Shell for Code's commands | The user's login shell, and its PATH | `cmd.exe` (`ComSpec`), the app's PATH | `code-host.js` |
| Saved API keys | Encrypted by the system (Keychain) | Encrypted by the system (DPAPI) | `llm-host.js` `KeyStore` |
| Folder safety checks | Knows `/Volumes` and `/System/Volumes/Data` | Drive letters; a file busy in another app is retried on rename | `code-host.js` |
| Shortcuts in the built-in browser | Cmd | Ctrl | `browser-host.js` |
| Updates | `electron-updater` from `releases/latest/download/latest-mac.yml` and the zips; Check for Updates downloads or offers Restart; opened while the installer is at work, La Forge makes way and opens by itself after it | Banner and Check for Updates link to the download page | `auto-update.js`, `update-check.js`, `main.js` |
| Menu bar | La Forge menu with About, Check for Updates and Settings (Cmd+,) | Hidden until Alt; About and Check for Updates in Help, Settings in File (Ctrl+,) | `app-menu.js` |
| Closing the last window | App stays running | App quits, and asks first while Code is working | `main.js` |
| Sign-in banner | Doubles as the title bar: drags the window, clears the window buttons | Sits under the window's own title bar | `app.css` (`.desktop-mac .app-banners`) |
| Computer control | Swift helper (`native/computer-helper.swift`), built on install with Xcode's tools: mouse and keyboard (CGEvent), the app under a point or in front, the focused field (Accessibility, to refuse password fields). Signed and notarized with the app. Needs Accessibility and Screen Recording, which a signed release keeps across updates (an ad hoc local build is asked again). Stop hotkey ⌘⇧Esc | C# helper (`native/computer-helper.cs`), built on install with the `csc.exe` that comes with Windows: SendInput, UI Automation for the focused field (IsPassword), integrity levels to refuse apps run as administrator. Asks for no permissions. Points converted to physical pixels (`screen.dipToScreenPoint`). Keys as virtual-key codes, `cmd` taken as ctrl. Stop hotkey Ctrl+Shift+F12. Both screens through Electron's `desktopCapturer` | `computer-host.js`, `native/`, `scripts/computer-helper.js`, `main.js` |

## The Microsoft Store

Every release run also builds the Store's package, `LaForge-store-x64.appx`
and `LaForge-store-arm64.appx`, and keeps them with the run as the
`microsoft-store` artifact (30 days). They are not in the GitHub release: the
Store's copy is for the Store. The Store signs it, so people who install it
see no "Windows protected your PC". It is the same app, with two changes
(`main.js`, `process.windowsStore`): it leaves updates to the Store (no
banner; Check for Updates says so), and its `laforge://` links are declared
in its package instead of registered when it runs. `npm run build:store` in
`desktop/` builds it on a PC.

To put it in the Store, once:

1. Open a developer account in Partner Center (partner.microsoft.com,
   Apps and games).
2. New product > MSIX or PWA app, and reserve the name La Forge.
3. Product management > Product identity: copy Package/Identity/Name,
   Package/Identity/Publisher and Package/Properties/PublisherDisplayName
   into the repository's Actions variables `MS_STORE_IDENTITY_NAME`,
   `MS_STORE_PUBLISHER` and `MS_STORE_PUBLISHER_NAME` (Settings > Secrets and
   variables > Actions > Variables; they are not secret). Without them the
   package is built under a stand-in identity, which the Store turns away,
   and the run says so.
4. Run the release (or a dry run) and download the `microsoft-store`
   artifact from the run's page.
5. Start a submission: upload both `.appx` files under Packages, then fill
   in pricing, properties, age rating, the listing (description,
   screenshots) and the privacy policy link, and submit for certification.
   It declares `runFullTrust` (a desktop app), which Partner Center asks the
   reason for: La Forge runs Code's terminal and commands in the user's
   folders, and computer control.

Each later release: download the artifact again and start a new submission
with the new packages.

## Gaps

- **Updating itself is proven only release to release**, on a real Mac: 3.10.4
  to 3.11.0 to 3.11.1 arrived by themselves on 25 December 2026. A local
  build is signed ad hoc and shows the banner.

- **Desktop unit tests** run on Linux and Windows in CI (`ci.yml`, the
  `desktop` job), and on a Mac when a change touches what they use. Some `code-host` tests are Unix-only and skip on Windows.
- **No one has tried the Windows app on a real PC.** The release self-check
  opens it on GitHub's Windows machine, but nothing clicks through it.
- **Computer control on Windows** is checked on GitHub's Windows machine
  (`computer-windows.yml`): the helper opens Notepad, clicks and types two
  lines, and they read back; the packaged app's helper starts and the screen
  is captured. No one has turned it on in Settings on a real PC and given Code
  a task, and the runner's screen is at 100% scale only. A real PC or a Windows
  virtual machine (Parallels runs Windows 11 for Arm on Apple silicon) will.
  It can't control an app running as administrator unless La Forge is too:
  Windows rules, not ours to change. Settings and Code say so.
