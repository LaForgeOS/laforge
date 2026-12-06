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

  beforeEach(() => {
    document.body.innerHTML = '';
    delete globalThis.CodeView;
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
