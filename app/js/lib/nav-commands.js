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

  // Settings holds Import, and Settings is for a signed-in account. Someone
  // on their own keys can export from here, so they can restore from here.
  function _importData() {
    if (typeof DataIO === 'undefined' || typeof document === 'undefined') return;
    const pick = document.createElement('input');
    pick.type = 'file';
    pick.accept = '.json,application/json';
    pick.addEventListener('change', () => {
      const file = pick.files && pick.files[0];
      if (file) DataIO.importData(file);
    });
    pick.click();
  }

  // On to the next theme, the user's own among them. Owned here because
  // "Toggle Theme" is a bus command now, not a palette-private thunk.
  function _cycleTheme() {
    if (typeof Theme === 'undefined') return;
    const themes = Theme.list().map(t => t.id);
    const next = themes[(themes.indexOf(Theme.current()) + 1) % themes.length];
    // One the user made may be hard to read: that asks whether to keep it.
    if (typeof CustomThemes !== 'undefined') CustomThemes.use(next); else Theme.set(next);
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

  // Voice and Remote are not on every device. The palette lists each only
  // where the sidebar or the account menu offers it too.
  function _voiceHere() {
    return typeof VoiceEngine !== 'undefined' && !!VoiceEngine.supported();
  }
  function _remoteHere() {
    if (typeof RemoteView === 'undefined') return false;
    const desktop = typeof window !== 'undefined' && window.NiceDesktop && window.NiceDesktop.isDesktop;
    return !!desktop || (typeof NativeApp !== 'undefined' && NativeApp.isApp());
  }

  /* Canonical command set. `route` (nav) navigates; `run` (action) fires a
     side-effect-free UI action. Routes mirror the command palette's existing
     paths byte-for-byte so palette behavior is unchanged. `when` (optional)
     says whether this device offers the page; list() leaves it out if not. */
  const COMMANDS = [
    // ── Navigation ──
    { id: 'open-home',              name: 'Home',              kind: 'nav', route: '/',                      icon: '#icon-home',      skinKey: 'titles.home',       keywords: 'home chat new nice',                                     desc: 'Open the NICE chat.' },
    { id: 'open-code',              name: 'Code',              kind: 'nav', route: '/code',                  icon: '#icon-code',      skinKey: null,                keywords: 'code folder agent terminal files',                       desc: 'Open Code.' },
    { id: 'open-wallet',            name: 'Credit',            kind: 'nav', route: '/billing',               icon: '#icon-credit-card', skinKey: null,              keywords: 'credit billing wallet balance tokens credits plan payment purchase', desc: 'Open Credit.' },
    { id: 'open-usage',             name: 'Usage',             kind: 'nav', route: '/usage',                 icon: '#icon-bar-chart', skinKey: null,                keywords: 'usage spend spending cost tokens models',                 desc: 'Open Usage.' },
    { id: 'open-vault',             name: 'Models',            kind: 'nav', route: '/models',                icon: '#icon-brain',     skinKey: 'nav.vault',         keywords: 'models vault keys api own',                               desc: 'Open your models.' },
    { id: 'open-scheduled',         name: 'Scheduled',         kind: 'nav', route: '/scheduled',             icon: '#icon-clock',        skinKey: null,             keywords: 'scheduled schedule recurring cron daily weekly', search: 'tasks automations reminders', desc: 'Open Scheduled chats.' },
    { id: 'open-connections',       name: 'Connectors',        kind: 'nav', route: '/connections',           icon: '#icon-integrations', skinKey: null,             keywords: 'connectors connections integrations', search: 'apps mcp servers plugins', desc: 'Open Connectors.' },
    { id: 'open-security',          name: 'Security',          kind: 'nav', route: '/security',              icon: '#icon-lock',      skinKey: null,                keywords: 'security sign-in sessions sign out api keys privacy data', desc: 'Open Security.' },
    { id: 'open-profile',           name: 'Profile',           kind: 'nav', route: '/profile',               icon: '#icon-profile',   skinKey: 'nav.profile',       keywords: 'profile account user avatar',                            desc: 'Open your Profile.' },
    { id: 'open-settings',          name: 'Settings',          kind: 'nav', route: '/settings',              icon: '#icon-settings',  skinKey: 'nav.settings',      keywords: 'settings preferences config',                            desc: 'Open Settings.' },
    { id: 'open-themes',            name: 'Themes',            kind: 'nav', route: '/themes',                icon: '#icon-palette',   skinKey: null,                keywords: 'themes look appearance dark light colors',         desc: 'Open Themes.' },
    { id: 'open-theme-editor',      name: 'Theme Editor',      kind: 'nav', route: '/theme-editor',          icon: '#icon-settings',  skinKey: 'nav.theme-creator', keywords: 'theme editor creator custom make own colors builder',             desc: 'Open the Theme Editor.' },
    { id: 'open-alerts',            name: 'Alerts',            kind: 'nav', route: '/alerts',                icon: '#icon-bell',      skinKey: null,                keywords: 'alerts notifications',                                   desc: 'Open Alerts.' },
    { id: 'open-docs',              name: 'Documentation',     kind: 'nav', route: '/docs',                  icon: '#icon-help',      skinKey: null,                keywords: 'docs help guide',                                        desc: 'Open the Documentation.' },
    { id: 'open-voice',             name: 'Voice',             kind: 'nav', route: '/voice',                 icon: '#icon-voice',     skinKey: null,                keywords: 'voice talk speak',                                       desc: 'Open Voice.',  when: _voiceHere },
    { id: 'open-remote',            name: 'Remote',            kind: 'nav', route: '/remote',                icon: '#icon-devices',   skinKey: null,                keywords: 'remote phone pair',                                      desc: 'Open Remote.', when: _remoteHere },
    // ── UI actions ──
    { id: 'new-chat',          name: 'New Chat',           kind: 'action', icon: '#icon-plus',      keywords: 'new chat start',                                  desc: 'Start a new chat.',                 run: () => { if (typeof NICE !== 'undefined' && NICE.newChat) NICE.newChat(); } },
    { id: 'pick-font',         name: 'Font',               kind: 'action', icon: '#icon-palette',   keywords: 'font fonts typeface text',                        desc: 'Pick the font for every theme.',    run: () => { if (typeof Font !== 'undefined') Font.pick(); } },
    { id: 'cycle-theme',       name: 'Toggle Theme',       kind: 'action', icon: '#icon-settings',  keywords: 'theme dark light switch hud',                     desc: 'Cycle to the next theme.',          run: _cycleTheme },
    { id: 'show-shortcuts',    name: 'Keyboard Shortcuts', kind: 'action', icon: '#icon-build',     keywords: 'keyboard shortcuts help keys',                    desc: 'Show keyboard shortcuts.',          run: () => { if (typeof Keyboard !== 'undefined') Keyboard.showHelp(); } },
    { id: 'export-data',       name: 'Export Data',        kind: 'action', icon: '#icon-build',     keywords: 'export download backup data json',                desc: 'Export all your La Forge data as JSON.', run: () => { if (typeof DataIO !== 'undefined') DataIO.exportData(); } },
    { id: 'import-data',       name: 'Import Data',        kind: 'action', icon: '#icon-build',     keywords: 'import restore backup data json',                 desc: 'Restore La Forge data from an exported file.', run: _importData },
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
    return COMMANDS.filter(c => !c.when || c.when()).map(c => {
      const label = (skinOn && c.skinKey) ? Skin.text(c.skinKey, c.name) : c.name;
      return { id: c.id, label, keywords: c.keywords, search: c.search || '', icon: c.icon, kind: c.kind, route: c.route };
    });
  }

  return { init, list, COMMANDS };
})();
