// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { menuTemplate, contextMenuTemplate, updateMessage, reportLink, LINKS } = require('../app-menu.js');

const act = () => ({ newChat: vi.fn(), code: vi.fn(), settings: vi.fn(), shortcuts: vi.fn(), docs: vi.fn(), open: vi.fn(), report: vi.fn(), checkUpdates: vi.fn(), about: vi.fn(), reload: vi.fn() });
const items = (menu) => menu.flatMap(m => (m.submenu || []).map(i => i.label || i.role).filter(Boolean));
const find = (menu, label) => menu.flatMap(m => m.submenu || []).find(i => i.label === label);

describe('app menu', () => {
  it('gives Windows its own menu, with no Electron links', () => {
    const m = menuTemplate({ platform: 'win32', act: act() });
    expect(m.map(x => x.label || x.role)).toEqual(['File', 'editMenu', 'viewMenu', 'windowMenu', 'Help']);
    expect(items(m)).toEqual(expect.arrayContaining(['New Chat', 'Settings', 'Exit', 'Check for Updates…', 'About La Forge', 'Report a Problem…']));
    expect(JSON.stringify(m)).not.toMatch(/electron/i);
  });

  it('keeps About, Check for Updates and Settings in the Mac app menu', () => {
    const m = menuTemplate({ platform: 'darwin', act: act() });
    expect(m[0].label).toBe('La Forge');
    const first = m[0].submenu.map(i => i.label || i.role);
    expect(first.slice(0, 2)).toEqual(['About La Forge', 'Check for Updates…']);
    expect(first).toContain('Settings…');
    const help = m.find(x => x.label === 'Help').submenu.map(i => i.label);
    expect(help).not.toContain('About La Forge');
  });

  it("uses the page's own shortcuts and runs the actions", () => {
    const a = act();
    const m = menuTemplate({ platform: 'darwin', act: a });
    expect(find(m, 'New Chat').accelerator).toBe('CmdOrCtrl+Shift+O');
    expect(find(m, 'Settings…').accelerator).toBe('Cmd+,');
    expect(find(m, 'Keyboard Shortcuts').accelerator).toBe('CmdOrCtrl+/');
    for (const label of ['New Chat', 'Report a Problem…', 'Terms of Service']) find(m, label).click();
    expect(a.newChat).toHaveBeenCalled();
    expect(a.report).toHaveBeenCalled();
    expect(a.open).toHaveBeenCalledWith(LINKS.terms);
  });

  it('reports a problem by email, which needs no account, with the app and the computer in its subject', () => {
    const said = (o) => { const to = new URL(reportLink({ version: '3.10.4', ...o })); return [to.protocol + to.pathname, to.searchParams.get('subject')]; };
    expect(said({ platform: 'darwin', system: '27.2' })).toEqual(['mailto:hello@laforgeos.com', 'La Forge 3.10.4 on macOS 27.2']);
    expect(said({ platform: 'win32', system: '10.0.26100' })).toEqual(['mailto:hello@laforgeos.com', 'La Forge 3.10.4 on Windows 10.0.26100']);
  });
});

describe('the View menu', () => {
  it.each(['darwin', 'win32'])('is Electron\'s own in a run from source (%s)', (platform) => {
    expect(menuTemplate({ platform, act: act() })).toContainEqual({ role: 'viewMenu' });
  });

  it.each(['darwin', 'win32'])('has no reload key, forced reload or Developer Tools in the released app (%s)', (platform) => {
    const a = act();
    const m = menuTemplate({ platform, act: a, packaged: true });
    expect(m).not.toContainEqual({ role: 'viewMenu' });
    const view = m.find(x => x.label === 'View');
    const roles = view.submenu.map(i => i.role).filter(Boolean);
    expect(roles).toEqual(['resetZoom', 'zoomIn', 'zoomOut', 'togglefullscreen']);
    for (const gone of ['reload', 'forceReload', 'toggleDevTools']) expect(roles).not.toContain(gone);
    // The reload that stays has no key to press by accident.
    const reload = find(m, 'Reload La Forge');
    expect(reload.accelerator).toBeUndefined();
    reload.click();
    expect(a.reload).toHaveBeenCalled();
    expect(m.flatMap(x => x.submenu || []).map(i => i.accelerator).filter(Boolean).some(k => /\+R$/i.test(k))).toBe(false);
  });
});

describe('Check for Updates message', () => {
  it('says when it could not tell', () => {
    expect(updateMessage(null)).toMatchObject({ message: 'Could not check for updates', download: false });
  });
  it('offers the download for a newer version', () => {
    expect(updateMessage({ current: '3.8.0', latest: '3.9.0', newer: true })).toMatchObject({ message: 'La Forge 3.9.0 is out', download: true });
  });
  it('says up to date otherwise', () => {
    expect(updateMessage({ current: '3.8.0', latest: '3.8.0', newer: false })).toMatchObject({ message: 'La Forge is up to date', download: false });
  });
});

describe('the right-click menu', () => {
  const acts = () => ({ replace: vi.fn(), learn: vi.fn(), open: vi.fn(), copy: vi.fn() });
  const said = (t) => t.map(i => i.label || i.role || i.type);
  const item = (t, name) => t.find(i => i.label === name || i.role === name);

  it('is empty on plain page with nothing selected', () => {
    expect(contextMenuTemplate({ selectionText: '', isEditable: false, editFlags: { canCopy: false } }, acts())).toEqual([]);
    expect(contextMenuTemplate({ selectionText: '   ' }, acts())).toEqual([]);
    expect(contextMenuTemplate(undefined, acts())).toEqual([]);
  });

  it('has Copy and no Paste for text selected in a reply', () => {
    expect(said(contextMenuTemplate({ selectionText: 'hi', isEditable: false, editFlags: { canCopy: true } }, acts()))).toEqual(['copy']);
  });

  it('has Cut, Copy, Paste and Select All where text can be typed, each lit only when it can be done', () => {
    const t = contextMenuTemplate({ isEditable: true, selectionText: '', editFlags: { canCut: false, canCopy: false, canPaste: true, canSelectAll: true } }, acts());
    expect(said(t)).toEqual(['cut', 'copy', 'paste', 'separator', 'selectAll']);
    expect(t.filter(i => i.role).map(i => i.enabled)).toEqual([false, false, true, true]);
  });

  it('puts the spelling suggestions first, then Add to Dictionary', () => {
    const a = acts();
    const t = contextMenuTemplate({ isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the', 'ten'], editFlags: { canPaste: true } }, a);
    expect(said(t)).toEqual(['the', 'ten', 'Add to Dictionary', 'separator', 'cut', 'copy', 'paste', 'separator', 'selectAll']);
    t[0].click();
    expect(a.replace).toHaveBeenCalledWith('the');
    item(t, 'Add to Dictionary').click();
    expect(a.learn).toHaveBeenCalledWith('teh');
  });

  it('says so when the dictionary has no suggestion, and still offers to add the word', () => {
    const t = contextMenuTemplate({ isEditable: true, misspelledWord: 'zxqv', dictionarySuggestions: [], editFlags: {} }, acts());
    expect(t[0]).toEqual({ label: 'No spelling suggestions', enabled: false });
    expect(said(t)[1]).toBe('Add to Dictionary');
  });

  it('offers a web link to copy or to open in the browser', () => {
    const a = acts();
    const t = contextMenuTemplate({ linkURL: 'https://example.com/x', selectionText: 'x' }, a);
    expect(said(t)).toEqual(['Open Link in Browser', 'Copy Link', 'separator', 'copy']);
    item(t, 'Open Link in Browser').click();
    expect(a.open).toHaveBeenCalledWith('https://example.com/x');
    item(t, 'Copy Link').click();
    expect(a.copy).toHaveBeenCalledWith('https://example.com/x');
  });

  it('offers nothing for a link that is not to the web', () => {
    for (const linkURL of ['nice://app/app/#/code', 'file:///etc/passwd', 'javascript:alert(1)', 'mailto:a@example.com', ' https://example.com']) {
      expect(contextMenuTemplate({ linkURL }, acts()), linkURL).toEqual([]);
    }
  });

  it('never ends or starts with a separator, nor has two in a row', () => {
    const cases = [
      { linkURL: 'https://example.com' },
      { isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the'], linkURL: 'http://example.com', editFlags: {} },
      { selectionText: 'x' },
    ];
    for (const c of cases) {
      const kinds = contextMenuTemplate(c, acts()).map(i => i.type === 'separator');
      expect(kinds[0]).toBe(false);
      expect(kinds.at(-1)).toBe(false);
      expect(kinds.some((sep, i) => sep && kinds[i + 1])).toBe(false);
    }
  });
});
