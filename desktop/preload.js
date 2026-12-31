/**
 * NICE Desktop — Preload Script
 * Exposes safe APIs to the renderer process via contextBridge.
 */

const { contextBridge, ipcRenderer, webFrame } = require('electron');

async function call(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (r && r.ok) return r.value;
  // A plain object, not an Error: the context bridge copies only an Error's
  // message, and callers need the code (EOUTSIDE, ENOMATCH, ...).
  const e = (r && r.error) || {};
  throw { code: e.code || 'EUNKNOWN', message: e.message || 'Desktop host error', ...(Number.isInteger(e.status) ? { status: e.status } : {}) };
}

contextBridge.exposeInMainWorld('NiceDesktop', {
  // Platform info
  platform: process.platform,
  isDesktop: true,

  /** The page's zoom factor (1 at Actual Size), as View > Zoom In and Zoom Out set it. */
  zoom: () => {
    try {
      const z = webFrame.getZoomFactor();
      return Number.isFinite(z) && z > 0 ? z : 1;
    } catch { return 1; }
  },

  // App version (passed in by main.js: a sandboxed preload cannot require files)
  version: (process.argv.find(a => a.startsWith('--nice-version=')) || '').split('=')[1] || '',

  /** Resolves to { current, latest, newer, url } for the newest release, or null when it couldn't tell.
   *  On a Mac that updates itself it also carries auto: true, and ready: true once the update has downloaded. */
  latestRelease: () => call('desktop:latest-release'),
  /** Quits, installs the downloaded update and opens LaForge again; false when none is ready. */
  installUpdate: () => call('desktop:install-update'),
  /** fn({ current, latest }) when an update has downloaded. Returns an unsubscribe. */
  onUpdateReady: (fn) => {
    const listener = (_e, r) => fn(r);
    ipcRenderer.on('desktop:update-ready', listener);
    return () => ipcRenderer.removeListener('desktop:update-ready', listener);
  },
  /** fn({ current, latest, newer, url }) when macOS would not install that update after all:
   *  Restart does nothing now, and the download page is the way. Returns an unsubscribe. */
  onUpdateRefused: (fn) => {
    const listener = (_e, r) => fn(r);
    ipcRenderer.on('desktop:update-refused', listener);
    return () => ipcRenderer.removeListener('desktop:update-refused', listener);
  },

  // laforge:// links: the user's browser handing a sign-in back (app-link.js).
  appLinks: {
    ...(process.platform === 'darwin' ? { googleSignIn: url => call('desktop:google-sign-in', url) } : {}),
    /** The links that came in since last asked, each once: [{ kind: 'connected', service } | { kind: 'auth', code } | { kind: 'auth', error }]. */
    take: () => call('desktop:take-app-links'),
    /** fn() when a link comes in; take() then has it. Returns an unsubscribe. */
    onLink: (fn) => {
      const listener = () => fn();
      ipcRenderer.on('desktop:app-link', listener);
      return () => ipcRenderer.removeListener('desktop:app-link', listener);
    },
  },
  /** Opens a connector's sign-in in the user's default browser, from a
   *  one-time start link the server makes for this user's token. Resolves
   *  true once the browser has it; rejects with { code, message } otherwise. */
  connectorStart: (service, token) => call('desktop:connector-start', service, token),
  /** Finishes a sign-in the server holds (laforge://connected?…&claim=…) for this user's token.
   *  Resolves true once connected; rejects with { code: 'EOTHERACCOUNT' | 'EEXPIRED' | 'ECLAIM' | 'EINVAL' }. */
  connectorClaim: (service, claim, token) => call('desktop:connector-claim', service, claim, token),

  // Control can only send text to a thread the user already chose to read.
  codex: {
    list: (cursor = null) => call('codex:list', cursor),
    read: id => call('codex:read', id),
    send: (id, text) => call('codex:send', id, text),
    stop: id => call('codex:stop', id),
    close: id => call('codex:close', id),
    onClose: fn => {
      const listener = () => fn();
      ipcRenderer.on('codex:closed', listener);
      return () => ipcRenderer.removeListener('codex:closed', listener);
    },
  },

  // Code: one folder the user picked, its files and a shell. Every call
  // resolves to its value or rejects with { code, message }.
  code: {
    openFolder: () => call('code:open-folder'),
    recent: () => call('code:recent'),
    openRecent: (id) => call('code:open-recent', id),
    forgetRecent: (id) => call('code:forget-recent', id),
    revealRecent: (id) => call('code:reveal-recent', id),
    workspace: () => call('code:workspace'),
    /** Resolves to { content, version, lineEndings: 'crlf'|'lf'|'mixed', … }; a CRLF file's content comes back with LF. */
    read: (path, opts) => call('code:read', path, opts),
    /** opts.overwrite replaces an existing file that is not exact UTF-8 text, which is otherwise refused (EENCODING). Over a CRLF file, LF is written as CRLF unless opts.lineEndings is 'keep'. opts.seen: the versions the caller knows; a text file in any other is not written over, and { unseen: true } comes back. opts.append adds the text at the end instead. */
    write: (path, content, opts) => call('code:write', path, content, opts),
    edit: (path, oldText, newText, opts) => call('code:edit', path, oldText, newText, opts),
    /** Resolves to { path, entries: [{ name, type }], truncated }. opts.offset: how many entries to skip, to list on where a long folder was cut (truncated says more remain). */
    list: (path, opts) => call('code:list', path, opts),
    search: (pattern, opts) => call('code:search', pattern, opts),
    /** opts.tag, a string or a number (anything else is EINVAL), comes back on every event of this run. */
    run: (command, opts) => call('code:run', command, opts),
    kill: (id) => call('code:kill', id),
    /** Call off a run by its tag before it has an id; it then never starts. */
    cancel: (tag) => call('code:cancel', tag),
    /** Whether a turn of the agent's is under way: the app asks before it quits in the middle of one. */
    working: (on) => call('code:working', on),
    /** Has what the page stored written to disk within two seconds, not when the browser gets to it. */
    flush: () => call('code:flush'),
    /** Live output of running commands: fn({ id, tag, stream: 'start'|'stdout'|'stderr', data, truncated? }), `tag` as passed to run() as a string of at most 200 characters (or null). Returns an unsubscribe. */
    onRunData: (fn) => {
      const listener = (_e, d) => fn(d);
      ipcRenderer.on('code:run-data', listener);
      return () => ipcRenderer.removeListener('code:run-data', listener);
    },
  },

  // Code's terminal: the user's shell on a pseudo-terminal, started in the
  // open folder. Calls reject with { code, message }; ENOPTY means this
  // computer has no terminal support and the page runs single commands.
  terminal: {
    /** Resolves to { id, shell }. */
    open: (opts) => call('term:open', opts),
    write: (id, data) => call('term:write', id, data),
    resize: (id, cols, rows) => call('term:resize', id, cols, rows),
    kill: (id) => call('term:kill', id),
    /** fn({ id, data }) for every terminal's output. Returns an unsubscribe. */
    onData: (fn) => {
      const listener = (_e, d) => fn(d);
      ipcRenderer.on('term:data', listener);
      return () => ipcRenderer.removeListener('term:data', listener);
    },
    /** fn({ id, exitCode }) when a shell ends on its own. Returns an unsubscribe. */
    onExit: (fn) => {
      const listener = (_e, d) => fn(d);
      ipcRenderer.on('term:exit', listener);
      return () => ipcRenderer.removeListener('term:exit', listener);
    },
  },

  // Models on the user's own API keys. The keys stay in the main process:
  // the page learns only which providers have one.
  llm: {
    /** [{ id, label, hasKey }], then custom endpoints with custom: true, base, keyed. */
    providers: () => call('llm:providers'),
    /** Adds a server that speaks OpenAI's chat API ({ label, base, key? }) once its model list answers. Resolves to { id, label, base, models }. */
    addEndpoint: (endpoint) => call('llm:add-endpoint', endpoint),
    /** Checks the key with the provider, then saves it. Resolves to [{ id, label }], the provider's models. */
    setKey: (provider, key) => call('llm:set-key', provider, key),
    /** Removes a provider's key, or a custom endpoint with its key. */
    clearKey: (provider) => call('llm:clear-key', provider),
    /** The provider's models; with { withTotal: true }, { models, total }: total is how many it listed (more when the list was cut). */
    models: (provider, opts) => call('llm:models', provider, opts),
    /** A nice-ai-shaped request with model 'byo:<provider>:<model>'; resolves to a nice-ai-shaped reply. */
    chat: (body) => call('llm:chat', body),
    /** The same, streamed: onText(piece) gets the reply's text as it is
     *  written. `id` (1-64 of A-Z a-z 0-9 _ -) names the stream for stop(). */
    chatStream: (id, body, onText) => {
      const listener = (_e, d) => { if (d && d.id === id && typeof onText === 'function') onText(String(d.text || '')); };
      ipcRenderer.on('llm:delta', listener);
      return call('llm:chat-stream', id, body).finally(() => ipcRenderer.removeListener('llm:delta', listener));
    },
    /** Stops this page's stream `id`, in the provider request too. */
    stop: (id) => call('llm:stop', id),
  },

  // Code's browser: one web page per window, shared by the user and the
  // agent, drawn by the desktop app over the spot place() names. The page in
  // it can't reach NICE. Calls resolve to the browser's state,
  // { url, title, host, loading, canGoBack, canGoForward, status, error },
  // unless they say otherwise.
  browser: {
    /** The state, or null before the browser is first used. */
    state: () => call('browser:state'),
    /** Bounds in CSS pixels of NICE's page ({ x, y, width, height }), or null to hide it. */
    place: (bounds) => call('browser:place', bounds),
    /** opts.expectHost: refuse unless the address is on this host:port.
     *  opts.keepKeyboard, here and in back(): not the user's own load, so its page does not take the keyboard (the agent's loads). */
    open: (url, opts) => call('browser:open', url, opts),
    back: (opts) => call('browser:back', opts),
    forward: () => call('browser:forward'),
    reload: () => call('browser:reload'),
    stop: () => call('browser:stop'),
    /** { url, title, text, textFrom, textCut, elements: [{ ref, role, name, href?, value?, placeholder?, checked? }], moreElements, scroll, status }
     *  opts.from: how many characters of the text to skip, to read on where a long page was cut (textCut says how many are left). */
    read: (opts) => call('browser:read', opts),
    /** opts.expectHost here, in type() and in key(): refuse unless the page is on this host:port when the input goes in. */
    click: (ref, opts) => call('browser:click', ref, opts),
    /** Types into the element with this ref (or wherever focus is, for null). opts: { clear, submit, expectHost }. */
    type: (ref, text, opts) => call('browser:type', ref, text, opts),
    /** Space-separated keys: "Enter", "Tab Tab", "ctrl+a". */
    key: (keys, opts) => call('browser:key', keys, opts),
    /** 'up' or 'down'; resolves to { y, height, view }. */
    scroll: (direction) => call('browser:scroll', direction),
    /** The visible page: { url, title, width, height, dataUrl } (a JPEG data URL). */
    screenshot: () => call('browser:screenshot'),
    /** [{ level, message, source, line }], the page's console since it loaded. */
    console: () => call('browser:console'),
    /** The user picks an element or marks the page up, in the page:
     *  { url, title, image, element, marks }, or { cancelled: true }. */
    pick: () => call('browser:pick'),
    cancelPick: () => call('browser:cancel-pick'),
    /** fn() when the user presses ⇧⌘S in the page. Returns an unsubscribe. */
    onPickKey: (fn) => {
      const listener = () => fn();
      ipcRenderer.on('browser:pick-key', listener);
      return () => ipcRenderer.removeListener('browser:pick-key', listener);
    },
    /** fn(state) on every change. Returns an unsubscribe. */
    onState: (fn) => {
      const listener = (_e, s) => fn(s);
      ipcRenderer.on('browser:state', listener);
      return () => ipcRenderer.removeListener('browser:state', listener);
    },
  },

  // Computer control (computer-host.js): Code's agent sees the screen and
  // works the mouse and keyboard in apps the user allows. Mac only for now,
  // and off until the user turns it on.
  computer: {
    /** { supported, enabled, accessibility, screen: 'granted'|'denied'|'not-determined'|…, hotkey } */
    status: () => call('computer:status'),
    /** Turning it on asks the user in a dialog of the app's own, then macOS asks for its permissions. Resolves to the status. */
    setEnabled: (on) => call('computer:set-enabled', !!on),
    /** Opens System Settings at 'accessibility' or 'screen'. */
    openPrivacy: (which) => call('computer:open-privacy', which),
    /** One action: screenshot, zoom, cursor, wait, open_app, move, click, double_click, scroll, drag, type, key. */
    act: (action, input) => call('computer:act', action, input),
    /** The agent's turn is over: the "controlling your computer" bar goes. */
    end: () => call('computer:end'),
    /** Code's own Stop: ends this page's action in flight, as the bar's Stop does. Nothing happens when none runs. */
    stop: () => call('computer:stop'),
    /** A new turn: actions run again after a stop. */
    resume: () => call('computer:resume'),
    /** This session's actions: [{ at, action, app?, detail?, ok, error? }]. */
    log: () => call('computer:log'),
    /** fn() when the user stops it (the bar's Stop, ⌘⇧Esc, or stop() above). Returns an unsubscribe. */
    onStopped: (fn) => {
      const listener = () => fn();
      ipcRenderer.on('computer:stopped', listener);
      return () => ipcRenderer.removeListener('computer:stopped', listener);
    },
  },
});
