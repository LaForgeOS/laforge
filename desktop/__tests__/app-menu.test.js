// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { menuTemplate, updateMessage, LINKS } = require('../app-menu.js');

const act = () => ({ newChat: vi.fn(), code: vi.fn(), settings: vi.fn(), shortcuts: vi.fn(), docs: vi.fn(), open: vi.fn(), checkUpdates: vi.fn(), about: vi.fn(), reload: vi.fn() });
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
    find(m, 'New Chat').click(); find(m, 'Report a Problem…').click();
    expect(a.newChat).toHaveBeenCalled();
    expect(a.open).toHaveBeenCalledWith(LINKS.issues);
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
