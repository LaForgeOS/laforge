# Mac and Windows

The desktop app is one Electron app. The same code builds both, and nobody
needs a PC to make the Windows app: the release workflow
(`.github/workflows/desktop-release.yml`) builds the Mac app on a GitHub Mac
machine and the Windows app on a GitHub Windows machine, then opens each and
runs its self-check (`desktop/smoke.js`) before publishing.

| | Mac | Windows |
|---|---|---|
| Installer | DMG, Apple silicon and Intel | One-click installer (NSIS), x64 and Arm |
| Signed | No (on purpose) | No: Windows shows "Windows protected your PC" on first run |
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
| Window and menu | App menu, stays open with no windows | Quits when the last window closes | `main.js` |
| Computer control | Swift helper: screen capture, mouse and keyboard (being built) | Not started: needs its own helper (SendInput and Windows screen capture) | |

## Gaps

- **Desktop unit tests run only on Linux** (`ci.yml`, ubuntu-24.04). Many
  `code-host` tests skip on Windows, and Windows paths are tested only with a
  faked `process.platform`. A Windows job in CI would catch breakage before a
  release does. It costs GitHub Actions minutes at Windows rates.
- **No one has tried the Windows app on a real PC.** The release self-check
  opens it on GitHub's Windows machine, but nothing clicks through it. Computer
  control on Windows will need a real PC or a Windows virtual machine
  (Parallels runs Windows 11 for Arm on Apple silicon) to see it work.
- **Computer control on Windows** can't control an app running as
  administrator unless La Forge is too. Windows rules, not ours to change.
