/* ═══════════════════════════════════════════════════════════════════
   NICE — Navigation & UI Commands (command bus, Phase 2)

   SSOT for every human-surface navigation + UI-action verb. Each verb is
   registered ONCE as a ToolRegistry command here, so the command palette
   (Cmd+K) and UI buttons all dispatch the same command instead of each
   re-implementing "navigate to X" / "open Y".

   - init(): self-registers each verb on the bus. surfaces:['human'] — the
     LLM must not drive the user's navigation by default (doc Open
     Decisions). sideEffect:false — navigation never mutates remote state,
     so it must never hit the approval gate even if an id carries a
     mutation substring the registry would otherwise infer as a write.
   - list(): projects the verbs into display descriptors for a front-end,
     resolving theme-aware labels (Skin text) on every call — never frozen
     at module load.

   tool-registry.js loads AFTER this module, so registration runs at
   runtime from init() (called once at bootstrap), not at IIFE eval. The
   command `name`/`keywords` are canonical English; the themed display
   label comes from list(), so the bus stays theme-agnostic.
═══════════════════════════════════════════════════════════════════ */

const NavCommands = (() => {

  // Cycle to the next built-in theme. Owned here because "Toggle Theme" is a
  // bus command now, not a palette-private thunk.
  function _cycleTheme() {
    if (typeof Theme === 'undefined') return;
    const themes = Theme.BUILTIN;
    const idx = themes.indexOf(Theme.current());
    Theme.set(themes[(idx + 1) % themes.length]);
  }

  function _navigate(hash) {
    if (typeof Router !== 'undefined') Router.navigate(hash);
  }

  // The dispatch behavior for a nav command: navigate to its route hash.
  function _navExecute(route) {
    return async () => {
      _navigate(route.charAt(0) === '#' ? route : '#' + route);
      return { ok: true, navigated: route };
    };
  }

  /* Canonical command set. `route` (nav) navigates; `run` (action) fires a
     side-effect-free UI action. Routes mirror the command palette's existing
     paths byte-for-byte so palette behavior is unchanged. */
  const COMMANDS = [
    // ── Navigation ──
    { id: 'open-home',              name: 'Home',              kind: 'nav', route: '/',                      icon: '#icon-home',      skinKey: 'titles.home',       keywords: 'home chat new nice',                                     desc: 'Open the NICE chat.' },
    { id: 'open-wallet',            name: 'Billing',           kind: 'nav', route: '/billing',               icon: '#icon-credit-card', skinKey: null,              keywords: 'billing wallet usage balance tokens credits plan payment purchase', desc: 'Open Billing.' },
    { id: 'open-vault',             name: 'Models',            kind: 'nav', route: '/models',                icon: '#icon-brain',     skinKey: 'nav.vault',         keywords: 'models vault keys api own',                               desc: 'Open your models.' },
    { id: 'open-scheduled',         name: 'Scheduled',         kind: 'nav', route: '/scheduled',             icon: '#icon-clock',        skinKey: null,             keywords: 'scheduled schedule recurring cron daily weekly', search: 'tasks automations reminders', desc: 'Open Scheduled chats.' },
    { id: 'open-connections',       name: 'Connectors',        kind: 'nav', route: '/connections',           icon: '#icon-integrations', skinKey: null,             keywords: 'connectors connections integrations', search: 'apps mcp servers plugins', desc: 'Open Connectors.' },
    { id: 'open-security',          name: 'Security',          kind: 'nav', route: '/security',              icon: '#icon-lock',      skinKey: null,                keywords: 'security sign-in sessions sign out api keys privacy data', desc: 'Open Security.' },
    { id: 'open-profile',           name: 'Profile',           kind: 'nav', route: '/profile',               icon: '#icon-profile',   skinKey: 'nav.profile',       keywords: 'profile account user avatar',                            desc: 'Open your Profile.' },
    { id: 'open-settings',          name: 'Settings',          kind: 'nav', route: '/settings',              icon: '#icon-settings',  skinKey: 'nav.settings',      keywords: 'settings preferences config',                            desc: 'Open Settings.' },
    { id: 'open-themes',            name: 'Themes',            kind: 'nav', route: '/themes',                icon: '#icon-palette',   skinKey: null,                keywords: 'themes look appearance dark light colors font',         desc: 'Open Themes.' },
    { id: 'open-theme-editor',      name: 'Theme Editor',      kind: 'nav', route: '/theme-editor',          icon: '#icon-settings',  skinKey: 'nav.theme-creator', keywords: 'theme editor creator custom colors builder',             desc: 'Open the Theme Editor.' },
    // ── UI actions ──
    { id: 'cycle-theme',       name: 'Toggle Theme',       kind: 'action', icon: '#icon-settings',  keywords: 'theme dark light switch hud',                     desc: 'Cycle to the next theme.',          run: _cycleTheme },
    { id: 'show-shortcuts',    name: 'Keyboard Shortcuts', kind: 'action', icon: '#icon-build',     keywords: 'keyboard shortcuts help keys',                    desc: 'Show keyboard shortcuts.',          run: () => { if (typeof Keyboard !== 'undefined') Keyboard.showHelp(); } },
    { id: 'export-data',       name: 'Export Data',        kind: 'action', icon: '#icon-build',     keywords: 'export download backup data json',                desc: 'Export all your La Forge data as JSON.', run: () => { if (typeof DataIO !== 'undefined') DataIO.exportData(); } },
  ];

  let _registered = false;
  function init() {
    if (_registered || typeof ToolRegistry === 'undefined') return;
    _registered = true;
    COMMANDS.forEach(c => {
      ToolRegistry.register({
        id:          c.id,
        name:        c.name,
        description: c.desc || '',
        schema:      c.schema || { type: 'object', properties: {} },
        surfaces:    ['human'],
        sideEffect:  false,
        execute:     c.kind === 'nav' ? _navExecute(c.route) : async (input) => { c.run(input); return { ok: true }; },
      });
    });
  }

  /* Project commands into display descriptors for a front-end. Resolves
     Skin text per call so theme-aware labels are never frozen. Returns
     { id, label, keywords, search, icon, kind, route } — execute via
     ToolRegistry.execute(id). `search` holds extra words only the palette
     matches. */
  function list() {
    const skinOn = typeof Skin !== 'undefined' && Skin.isActive();
    return COMMANDS.map(c => {
      const label = (skinOn && c.skinKey) ? Skin.text(c.skinKey, c.name) : c.name;
      return { id: c.id, label, keywords: c.keywords, search: c.search || '', icon: c.icon, kind: c.kind, route: c.route };
    });
  }

  return { init, list, COMMANDS };
})();
