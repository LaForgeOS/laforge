import { describe, it, expect, beforeAll, vi } from 'vitest';

// NavCommands + ToolRegistry are loaded globally by setup.js.
// NavCommands.init() registers the nav/UI verbs on the bus; it is NOT called
// at module load (it runs from nice.js bootstrap), so this suite calls it.

describe('NavCommands', () => {
  beforeAll(() => {
    NavCommands.init();
  });

  it('exposes init, list, COMMANDS', () => {
    expect(typeof NavCommands.init).toBe('function');
    expect(typeof NavCommands.list).toBe('function');
    expect(Array.isArray(NavCommands.COMMANDS)).toBe(true);
    expect(NavCommands.COMMANDS.length).toBeGreaterThan(0);
  });

  describe('init() — registration on the bus', () => {
    it('registers every command id on ToolRegistry', () => {
      const ids = ToolRegistry.list().map(t => t.id);
      ['open-home', 'open-wallet', 'open-vault', 'open-connections', 'open-security',
       'open-profile', 'open-settings', 'open-theme-editor',
       'cycle-theme', 'show-shortcuts', 'export-data',
      ].forEach(id => expect(ids).toContain(id));
    });

    it('points every nav command at a page the app has', () => {
      const pages = ['/', '/billing', '/usage', '/models', '/connections', '/security', '/profile', '/settings', '/themes', '/theme-editor', '/scheduled',
        '/code', '/alerts', '/docs', '/voice', '/remote'];
      NavCommands.COMMANDS.filter(c => c.kind === 'nav').forEach(c => expect(pages).toContain(c.route));
    });

    it('registers nav/UI verbs as human-surface only (LLM cannot navigate by default)', () => {
      NavCommands.COMMANDS.forEach(c => {
        const tool = ToolRegistry.get(c.id);
        expect(tool).toBeTruthy();
        expect(tool.surfaces).toEqual(['human']);
      });
    });

    it('marks every nav/UI verb sideEffect:false', () => {
      NavCommands.COMMANDS.forEach(c => {
        expect(ToolRegistry.get(c.id).sideEffect).toBe(false);
      });
    });

    it('is idempotent — re-running init() does not throw or duplicate', () => {
      const before = ToolRegistry.list().length;
      NavCommands.init();
      NavCommands.init();
      expect(ToolRegistry.list().length).toBe(before);
    });
  });

  describe('execute via the bus', () => {
    it('a nav command navigates to its route hash', async () => {
      const spy = vi.spyOn(globalThis.Router, 'navigate').mockImplementation(() => {});
      const res = await ToolRegistry.execute('open-connections');
      expect(spy).toHaveBeenCalledWith('#/connections');
      expect(res).toMatchObject({ ok: true });
      spy.mockRestore();
    });

    it('does NOT trigger the approval gate even in review mode (navigation is not a side effect)', async () => {
      const spy = vi.spyOn(globalThis.Router, 'navigate').mockImplementation(() => {});
      const onApprovalNeeded = vi.fn(async () => true);
      await ToolRegistry.execute('open-settings', {}, { approvalMode: 'review', onApprovalNeeded });
      expect(onApprovalNeeded).not.toHaveBeenCalled();
      expect(spy).toHaveBeenCalledWith('#/settings');
      spy.mockRestore();
    });

    it('import-data asks for a file and hands it to DataIO.importData', async () => {
      const spy = vi.spyOn(globalThis.DataIO, 'importData').mockImplementation(() => {});
      let pick = null;
      const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function () { pick = this; });
      await ToolRegistry.execute('import-data');
      expect(pick && pick.type).toBe('file');
      expect(spy).not.toHaveBeenCalled();
      const file = new File(['{}'], 'backup.json', { type: 'application/json' });
      Object.defineProperty(pick, 'files', { value: [file] });
      pick.dispatchEvent(new Event('change'));
      expect(spy).toHaveBeenCalledWith(file);
      click.mockRestore();
      spy.mockRestore();
    });

    it('export-data invokes DataIO.exportData', async () => {
      const spy = vi.spyOn(globalThis.DataIO, 'exportData').mockImplementation(() => {});
      await ToolRegistry.execute('export-data');
      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
    });
  });

  describe('the palette finds them (Cmd+K)', () => {
    it("opens Code for 'code', not Credit", () => {
      expect(CommandPalette._search('code')[0].label).toBe('Code');
    });
    it("finds Alerts, Documentation and a new chat by name", () => {
      expect(CommandPalette._search('alerts')[0].label).toBe('Alerts');
      expect(CommandPalette._search('docs')[0].label).toBe('Documentation');
      expect(CommandPalette._search('new chat')[0].label).toBe('New Chat');
    });
    it('New Chat starts one', async () => {
      const had = globalThis.NICE;
      const newChat = vi.fn();
      globalThis.NICE = Object.assign({}, had, { newChat });
      try {
        const res = await ToolRegistry.execute('new-chat');
        expect(newChat).toHaveBeenCalledTimes(1);
        expect(res).toMatchObject({ ok: true });
      } finally {
        if (had === undefined) delete globalThis.NICE; else globalThis.NICE = had;
      }
    });
    it('Code opens the Code page', async () => {
      const spy = vi.spyOn(globalThis.Router, 'navigate').mockImplementation(() => {});
      await ToolRegistry.execute('open-code');
      expect(spy).toHaveBeenCalledWith('#/code');
      spy.mockRestore();
    });
  });

  describe('list() — display projection', () => {
    it('returns a descriptor per command with id/label/keywords/icon/kind', () => {
      const list = NavCommands.list();
      // Voice and Remote are listed only where the app offers them.
      const offered = NavCommands.COMMANDS.filter(c => !c.when || c.when());
      expect(list.length).toBe(offered.length);
      list.forEach(c => {
        expect(c).toHaveProperty('id');
        expect(c).toHaveProperty('label');
        expect(c).toHaveProperty('keywords');
        expect(c).toHaveProperty('icon');
        expect(['nav', 'action']).toContain(c.kind);
      });
    });

    it('has a command for every page the sidebar and account menu open', () => {
      const routes = NavCommands.COMMANDS.filter(c => c.kind === 'nav').map(c => c.route);
      ['/code', '/alerts', '/docs', '/voice', '/remote'].forEach(r => expect(routes).toContain(r));
      const byId = Object.fromEntries(NavCommands.COMMANDS.map(c => [c.id, c.name]));
      expect(byId['open-code']).toBe('Code');
      expect(byId['open-alerts']).toBe('Alerts');
      expect(byId['open-docs']).toBe('Documentation');
      expect(byId['new-chat']).toBe('New Chat');
    });

    it('lists Voice and Remote only where the app offers them', () => {
      const ids = () => NavCommands.list().map(c => c.id);
      const had = { ve: globalThis.VoiceEngine, rv: globalThis.RemoteView, nd: window.NiceDesktop };
      try {
        globalThis.VoiceEngine = { supported: () => false };
        globalThis.RemoteView = { title: 'Remote' };
        delete window.NiceDesktop;
        expect(ids()).not.toContain('open-voice');
        expect(ids()).not.toContain('open-remote');
        globalThis.VoiceEngine = { supported: () => true };
        window.NiceDesktop = { isDesktop: true };
        expect(ids()).toContain('open-voice');
        expect(ids()).toContain('open-remote');
      } finally {
        if (had.ve === undefined) delete globalThis.VoiceEngine; else globalThis.VoiceEngine = had.ve;
        if (had.rv === undefined) delete globalThis.RemoteView; else globalThis.RemoteView = had.rv;
        if (had.nd === undefined) delete window.NiceDesktop; else window.NiceDesktop = had.nd;
      }
    });

    it('keeps the canonical names', () => {
      const byId = Object.fromEntries(NavCommands.list().map(c => [c.id, c.label]));
      expect(byId['open-home']).toBe('Home');
      expect(byId['open-vault']).toBe('Models');
      expect(byId['open-connections']).toBe('Connectors');
    });
  });
});
