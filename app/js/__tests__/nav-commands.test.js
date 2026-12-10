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
      const pages = ['/', '/billing', '/models', '/connections', '/security', '/profile', '/settings', '/themes', '/theme-editor', '/scheduled'];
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

    it('export-data invokes DataIO.exportData', async () => {
      const spy = vi.spyOn(globalThis.DataIO, 'exportData').mockImplementation(() => {});
      await ToolRegistry.execute('export-data');
      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
    });
  });

  describe('list() — display projection', () => {
    it('returns a descriptor per command with id/label/keywords/icon/kind', () => {
      const list = NavCommands.list();
      expect(list.length).toBe(NavCommands.COMMANDS.length);
      list.forEach(c => {
        expect(c).toHaveProperty('id');
        expect(c).toHaveProperty('label');
        expect(c).toHaveProperty('keywords');
        expect(c).toHaveProperty('icon');
        expect(['nav', 'action']).toContain(c.kind);
      });
    });

    it('keeps the canonical names', () => {
      const byId = Object.fromEntries(NavCommands.list().map(c => [c.id, c.label]));
      expect(byId['open-home']).toBe('Home');
      expect(byId['open-vault']).toBe('Models');
      expect(byId['open-connections']).toBe('Connectors');
    });
  });
});
