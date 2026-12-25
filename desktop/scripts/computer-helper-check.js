'use strict';
/**
 * Computer control, for real, on a Windows desktop (computer-windows.yml runs
 * it on GitHub's Windows runner): the built helper, driven through
 * computer-host.js as the app drives it, opens Notepad, maximizes it, clicks
 * in it and types two lines. UI Automation then reads Notepad's text back.
 * It also checks that nothing is typed into a password field, that a stop
 * stops it and that the helper answers what the host asks about apps and
 * fields.
 *
 * Without Electron there is no screenshot: the screen is described from the
 * helper's own measure, at 100% scale as on the runner.
 *
 *   node scripts/computer-helper-check.js   (after node scripts/computer-helper.js)
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { createComputerHost, createHelper, geometry } = require('../computer-host');
const { outFor, findCsc } = require('./computer-helper');

const LINE_1 = 'Hello from La Forge';
const LINE_2 = 'Typed with SendInput, 2 + 2 = 4 (ok)';

/** An app of its own, with a password field in the middle of the screen. */
function openSignIn(dir) {
  const source = path.join(dir, 'sign-in-check.cs'), exe = path.join(dir, 'sign-in-check.exe');
  fs.writeFileSync(source, `
    using System.Drawing; using System.Windows.Forms;
    static class SignIn {
      [System.STAThread] static void Main() {
        var form = new Form { Text = "Members", ClientSize = new Size(600, 300), StartPosition = FormStartPosition.CenterScreen, TopMost = true };
        var field = new TextBox { UseSystemPasswordChar = true, Font = new Font("Segoe UI", 60), Width = 500 };
        field.Location = new Point(50, (300 - field.Height) / 2);
        form.Controls.Add(field);
        Application.Run(form);
      }
    }`);
  execFileSync(findCsc().csc, ['/nologo', '/target:winexe', '/out:' + exe, '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', source], { stdio: 'inherit' });
  return spawn(exe, { stdio: 'ignore' });
}

function readNotepad(pid) {
  // Notepad's text, asked of the window that has its keyboard focus
  // (WM_GETTEXT: the classic Edit control and the newer RichEdit both answer).
  const ps = `
    Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class R {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int l, t, r, b; }
  [StructLayout(LayoutKind.Sequential)] public struct GUI { public int cb, flags; public IntPtr active, focus, capture, menuOwner, moveSize, caret; public RECT rc; }
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GUI info);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr w, uint msg, IntPtr wp, StringBuilder lp);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr w, uint msg, IntPtr wp, IntPtr lp);
  public static string Text(IntPtr main) {
    uint pid; uint thread = GetWindowThreadProcessId(main, out pid);
    var g = new GUI(); g.cb = Marshal.SizeOf(typeof(GUI));
    if (!GetGUIThreadInfo(thread, ref g) || g.focus == IntPtr.Zero) return null;
    int n = (int)SendMessage(g.focus, 0x000E, IntPtr.Zero, IntPtr.Zero);
    var sb = new StringBuilder(n + 2);
    SendMessage(g.focus, 0x000D, new IntPtr(n + 1), sb);
    return sb.ToString();
  }
}
"@
    $t = [R]::Text((Get-Process -Id ${Number(pid)}).MainWindowHandle)
    if ($t -eq $null) { [Console]::Out.Write('NO FOCUS'); exit 3 }
    [Console]::Out.Write($t)`;
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    throw new Error('Could not read Notepad: ' + ((e.stdout || '') + ' ' + (e.stderr || '')).trim());
  }
}

async function main() {
  if (process.platform !== 'win32') { console.log('Windows only.'); return; }
  const found = {};
  const helper = createHelper({ file: outFor('win32'), spawn });
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  let notepad = null, signIn = null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-check-'));
  try {
    const info = await helper.call('info');
    found.info = info;
    const display = { id: 1, bounds: { x: 0, y: 0, width: info.width, height: info.height }, scaleFactor: 1 };
    const asked = [];
    const host = createComputerHost({
      helper,
      platform: 'win32',
      display: () => display,
      capture: async () => null,
      enabled: () => true,
      screenAccess: () => 'granted',
      ask: async (app, tier) => { asked.push(app.name + ':' + tier); return true; },
      own: { pid: process.pid, bundleId: 'node.exe', path: process.execPath },
    });
    const geo = geometry(display);

    found.open = await host.act('open_app', { app: 'Notepad' });
    if (!found.open.inFront) { await sleep(2000); }
    notepad = await helper.call('frontmost');
    found.front = notepad;
    if (!notepad.bundleId || !/notepad/i.test(notepad.bundleId)) throw new Error('Notepad is not in front: ' + JSON.stringify(notepad));

    // Full screen, so the middle of the screen is its text.
    found.maximize = await host.act('key', { keys: 'win+Up' });
    await sleep(800);
    found.click = await host.act('click', { x: Math.round(geo.imageWidth / 2), y: Math.round(geo.imageHeight / 2) });
    found.at = await helper.call('appAt', { x: Math.round(display.bounds.width / 2), y: Math.round(display.bounds.height / 2) });
    found.focus = await helper.call('focus');
    if (found.focus.secure !== false) throw new Error('Notepad\'s text should not read as a password field: ' + JSON.stringify(found.focus));

    found.type1 = await host.act('type', { text: LINE_1 });
    found.enter = await host.act('key', { keys: 'Return' });
    found.type2 = await host.act('type', { text: LINE_2 });
    await sleep(500);
    found.text = readNotepad(notepad.pid);
    const lines = found.text.replace(/\r\n?/g, '\n').split('\n').map(l => l.trimEnd()).filter(Boolean);
    if (lines[0] !== LINE_1 || lines[1] !== LINE_2) throw new Error('Notepad has ' + JSON.stringify(found.text));

    // Asked once, about Notepad, at its full tier.
    found.asked = asked;
    if (asked.length !== 1 || !/:full$/.test(asked[0])) throw new Error('Asked ' + JSON.stringify(asked));

    // A password field takes nothing, though the app itself may be used. Its
    // name says nothing of a password, so only Windows can have told.
    signIn = openSignIn(dir);
    await sleep(3000);
    found.click2 = await host.act('click', { x: Math.round(geo.imageWidth / 2), y: Math.round(geo.imageHeight / 2) });
    found.secret = await helper.call('focus');
    if (found.secret.secure !== true) throw new Error('A password field should read as one: ' + JSON.stringify(found.secret));
    for (const [action, input] of [['type', { text: 'x' }], ['key', { keys: 'x' }]]) {
      try { await host.act(action, input); throw new Error(action + ' went into a password field'); }
      catch (e) { if (e.code !== 'ESENSITIVE') throw e; }
    }
    if (asked.length !== 2 || !/sign-in-check:full$/i.test(asked[1])) throw new Error('Asked ' + JSON.stringify(asked));

    // A stop holds until the next message, and lets go of every key.
    host.stop();
    try { await host.act('type', { text: 'x' }); throw new Error('typed after a stop'); }
    catch (e) { if (e.code !== 'ESTOPPED') throw e; }
    found.stopped = true;
    found.log = host.log().length;
    found.ok = true;
  } catch (e) {
    found.ok = false;
    found.error = (e && e.message) || String(e);
  } finally {
    if (notepad && notepad.pid) { try { process.kill(notepad.pid); } catch {} }
    if (signIn) signIn.kill();
    helper.close();
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch {}
  }
  console.log(JSON.stringify(found, null, 2));
  process.exit(found.ok ? 0 : 1);
}

main();
