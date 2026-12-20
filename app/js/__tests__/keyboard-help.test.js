import { describe, it, expect, beforeEach } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
globalThis.Terminology = { pick: (a) => a };
// The real module, in place of setup.js's stand-in.
loadModule('lib/keyboard.js');

describe('Keyboard Shortcuts overlay', () => {
  const titles = () => [...document.querySelectorAll('#shortcut-help .kb-section-title')].map(t => t.textContent);
  const rows = (title) => {
    const out = [];
    let el = [...document.querySelectorAll('#shortcut-help .kb-section-title')].find(t => t.textContent === title);
    for (el = el && el.nextElementSibling; el && el.classList.contains('kb-row'); el = el.nextElementSibling) {
      out.push([...el.querySelectorAll('kbd')].map(k => k.textContent).join(' ') + ' | ' + el.querySelector('span').textContent);
    }
    return out;
  };

  // The keyboard the list is drawn for; jsdom on its own names none.
  let platform = 'MacIntel';
  Object.defineProperty(navigator, 'platform', { configurable: true, get: () => platform });

  beforeEach(() => {
    document.body.innerHTML = '';
    delete globalThis.CodeView;
    platform = 'MacIntel';
    Keyboard.init();
  });

  it('leaves out a section that has no keys', () => {
    Keyboard.showHelp();
    expect(document.getElementById('shortcut-help').classList.contains('open')).toBe(true);
    // No "Actions" with nothing under it, and no "Code" where Code has no keys.
    expect(titles()).toEqual(['Navigation', 'Global']);
    globalThis.CodeView = { shortcuts: () => [] };
    Keyboard.showHelp();
    expect(titles()).toEqual(['Navigation', 'Global']);
    expect(rows('Navigation')[0]).toBe('G H | Go Home');
    expect(rows('Global')).toContain('⌘ ⇧ O | New Chat');
  });

  it('names the keys of the keyboard in use: the Mac\'s signs there, Ctrl and Shift elsewhere', () => {
    Keyboard.showHelp();
    expect(rows('Global')).toEqual(['Cmd K | Command Palette', '⌘ , | Settings', '⌘ / | Show Shortcuts', '⌘ ⇧ O | New Chat', '? | Show Shortcuts']);
    Keyboard.hideHelp();

    // A Windows keyboard has no ⌘ or ⇧ on it; the shortcuts there are Ctrl's.
    for (const p of ['Win32', 'Linux x86_64']) {
      platform = p;
      Keyboard.showHelp();
      expect(rows('Global'), p).toEqual(['Ctrl K | Command Palette', 'Ctrl , | Settings', 'Ctrl / | Show Shortcuts', 'Ctrl Shift O | New Chat', '? | Show Shortcuts']);
      expect(document.getElementById('shortcut-help').textContent, p).not.toMatch(/⌘|⇧|Cmd/);
      // Held together, so joined with a plus like the Mac's.
      const row = [...document.querySelectorAll('#shortcut-help .kb-row')].find(r => r.textContent.includes('New Chat'));
      expect(row.textContent).toBe('Ctrl+Shift+ONew Chat');
      Keyboard.hideHelp();
    }
    // The other sections do not change with the keyboard.
    expect(rows('Navigation')[0]).toBe('G H | Go Home');

    // An iPad's keyboard has the Mac's keys.
    platform = 'iPad';
    Keyboard.showHelp();
    expect(rows('Global')).toContain('⌘ ⇧ O | New Chat');
  });

  it('lists Code\'s keys as Code gives them, read again each time it opens', () => {
    globalThis.CodeView = { shortcuts: () => [
      { chord: ['⇧', '⌘', 'f'], label: 'Open or close Files' },
      { chord: ['Ctrl', 'Shift', 'T'], label: 'Open or close Terminal' },
      { chord: ['Esc'], label: 'Stop <Code> & go' },
    ] };
    Keyboard.showHelp();
    expect(titles()).toEqual(['Navigation', 'Code', 'Global']);
    // A letter as its key cap, a key's name as written, and the label as text.
    expect(rows('Code')).toEqual(['⇧ ⌘ F | Open or close Files', 'Ctrl Shift T | Open or close Terminal', 'Esc | Stop <Code> & go']);
    // Keys held together are joined with a plus.
    const first = [...document.querySelectorAll('#shortcut-help .kb-row')].find(r => r.textContent.includes('Open or close Terminal'));
    expect(first.textContent).toBe('Ctrl+Shift+TOpen or close Terminal');
    globalThis.CodeView = { shortcuts: () => [{ chord: ['Esc'], label: 'Stop Code' }, { chord: ['Shift', 'Esc'], label: 'Leave' }] };
    Keyboard.showHelp();
    expect(rows('Code')).toEqual(['Esc | Stop Code', 'Shift Esc | Leave']);
    expect(document.querySelector('#shortcut-help .kb-row:last-of-type') && [...document.querySelectorAll('#shortcut-help .kb-row')].find(r => r.textContent.includes('Leave')).textContent).toBe('Shift+EscLeave');
  });
});
