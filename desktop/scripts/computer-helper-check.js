'use strict';
/**
 * Computer control, for real, on a Windows desktop (computer-windows.yml runs
 * it on GitHub's Windows runner): the built helper, driven through
 * computer-host.js as the app drives it, opens Notepad, maximizes it, clicks
 * in it and types two lines. UI Automation then reads Notepad's text back.
 * It also checks that a stop stops it and that the helper answers what the
 * host asks about apps and fields.
 *
 * Without Electron there is no screenshot: the screen is described from the
 * helper's own measure, at 100% scale as on the runner.
 *
 *   node scripts/computer-helper-check.js   (after node scripts/computer-helper.js)
 */

const { spawn, execFileSync } = require('child_process');
const { createComputerHost, createHelper, geometry } = require('../computer-host');
const { outFor } = require('./computer-helper');

const LINE_1 = 'Hello from La Forge';
const LINE_2 = 'Typed with SendInput, 2 + 2 = 4 (ok)';

function readNotepad(pid) {
  // Notepad's text through UI Automation: the field with the keyboard
  // first, then any document or edit control in its window, whichever
  // offers its text (the classic Edit control or the newer document).
  const ps = `
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $A = [System.Windows.Automation.AutomationElement]
    function Text($e) {
      if ($e -eq $null) { return $null }
      $o = $null
      if ($e.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$o)) { return $o.DocumentRange.GetText(-1) }
      if ($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$o)) { return $o.Current.Value }
      return $null
    }
    $t = Text $A::FocusedElement
    if ($t -eq $null) {
      $root = $A::FromHandle((Get-Process -Id ${Number(pid)}).MainWindowHandle)
      foreach ($ct in @([System.Windows.Automation.ControlType]::Document, [System.Windows.Automation.ControlType]::Edit)) {
        $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, $ct)))
        foreach ($e in $all) { $t = Text $e; if ($t -ne $null) { break } }
        if ($t -ne $null) { break }
      }
    }
    if ($t -eq $null) {
      $f = $A::FocusedElement
      [Console]::Out.Write('NO TEXT; focused: ' + $f.Current.ControlType.ProgrammaticName + ' ' + $f.Current.ClassName + ' patterns: ' + (($f.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }) -join ','))
      exit 3
    }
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
  let notepad = null;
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
    helper.close();
  }
  console.log(JSON.stringify(found, null, 2));
  process.exit(found.ok ? 0 : 1);
}

main();
