/* ═══════════════════════════════════════════════════════════════════
   NICE — MCP Bridge
   Bridges MCP server connections to the ToolRegistry so agents can
   use MCP tools transparently during execution.

   MCP tools are registered with 'mcp:' prefix:
     mcp:google:gmail, mcp:github:pull_requests, etc.
═══════════════════════════════════════════════════════════════════ */

const McpBridge = (() => {

  const _registeredToolIds = [];

  /**
   * Load all MCP tools for the current user's connections
   * and register them in ToolRegistry.
   * Call before agent execution to make MCP tools available.
   *
   * @param {string[]} [wanted] The tools the run was given, by id or name.
   *   Only a connection with one of them is asked to describe its tools: a
   *   chat with no connector on has nothing to ask the user's apps. Left
   *   out, the run may use any of them, so all are asked.
   * @returns {string[]} Array of registered MCP tool IDs
   */
  // Track which connections we've already kicked an async discovery for
  // in this session so we don't spam mcp-gateway with /tools/list each
  // time loadTools() runs (it runs at the top of every agent execution).
  const _discoveryFired = new Set();

  /* ── Kept tool descriptions ──
     A connection's row holds its tools' names only; their descriptions and
     inputs come from the gateway (discoverTools), which a chat with
     connectors waited on after every page load. The last answer is kept in
     this browser for a week, per account and connection, and put back on the
     rows when they load: only a connection whose tool names have changed,
     or whose kept copy is old, is asked again. Tool descriptions only, never
     credentials; an account's copies go when it signs out.
     They are kept in IndexedDB: a few busy connectors describe their tools
     in millions of characters, and localStorage has room for five, which the
     chats need. Where IndexedDB can't open, they last as long as the page. */
  const _defsDb = Utils.bigStore('nice-tools', 'defs', (db) => db.createObjectStore('defs', { keyPath: ['user', 'conn'] }));
  const DEFS_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
  const _uid = () => { const u = State.get('user'); return u && u.id ? u.id : null; };
  let _defs = new Map();       // connection id → { user, conn, at, defs }: the signed-in account's
  function _keepDefs(connId, defs) {
    const user = _uid();
    if (!user) return;
    const row = { user, conn: connId, at: Date.now(), defs };
    _defs.set(connId, row);
    _defsDb.run('readwrite', (os) => { os.put(row); });
  }
  function _forgetDefs(connId) {
    const user = _uid();
    _defs.delete(connId);
    if (user) _defsDb.run('readwrite', (os) => { os.delete([user, connId]); });
  }
  // The kept descriptions of a row's tools: null unless there is one for
  // each of its tools and no others, and it is under a week old.
  function _keptDefs(conn) {
    const names = Array.isArray(conn.available_tools) ? conn.available_tools : [];
    const kept = names.length ? _defs.get(conn.id) : null;
    if (!kept || !kept.defs || typeof kept.defs !== 'object' || !(Date.now() - kept.at < DEFS_MAX_AGE)) return null;
    const keys = Object.keys(kept.defs);
    if (keys.length !== new Set(names).size || !names.every(n => Object.prototype.hasOwnProperty.call(kept.defs, n))) return null;
    return kept.defs;
  }
  // Puts kept descriptions back on rows that lack them, and drops the kept
  // copies of connections the account no longer has.
  function _restoreDefs(rows) {
    if (!Array.isArray(rows) || !_uid()) return;
    let changed = false;
    const next = rows.map(c => {
      if (!c || !c.id || (c.tool_definitions && Object.keys(c.tool_definitions).length)) return c;
      const defs = _keptDefs(c);
      if (!defs) return c;
      changed = true;
      return { ...c, tool_definitions: defs };
    });
    const ids = new Set(rows.map(c => c && c.id));
    [..._defs.keys()].filter(id => !ids.has(id)).forEach(_forgetDefs);
    if (changed) State.set('mcp_connections', next);
  }
  // The signed-in account's copies, read; every other account's go. So do
  // the ones kept in localStorage before.
  function _readDefs(uid) {
    _defs = new Map();
    try { Utils.dropKeys(k => k.startsWith('nice-mcp-defs-')); } catch { /* storage blocked */ }
    _defsDb.run('readwrite', (os) => {
      const all = os.getAll();
      all.onsuccess = () => {
        for (const row of all.result || []) {
          if (row.user !== uid) os.delete([row.user, row.conn]);
          // One the gateway gave while these were being read is newer.
          else if (_uid() === uid && !_defs.has(row.conn)) _defs.set(row.conn, row);
        }
      };
      // The rows may have come first.
    }).then(() => { if (uid && _uid() === uid) _restoreDefs(State.get('mcp_connections')); });
  }

  /** The tools of a connection the account uses: those it ticked on the
      Connectors page (enabled_tools), or all of them when it never chose.
      A tool the server adds later is off until ticked, once it has chosen. */
  const ENABLED_MAX = 1000;
  function toolsOn(conn) {
    const all = (conn && Array.isArray(conn.available_tools)) ? conn.available_tools : [];
    if (!conn || !Array.isArray(conn.enabled_tools)) return all;
    const on = new Set(conn.enabled_tools);
    return all.filter(n => on.has(n));
  }

  /** Keeps the tools ticked for a connection (null: all of them), in the
      account and in State. */
  async function setEnabledTools(connectionId, names) {
    const value = names === null ? null : [...new Set((names || []).filter(n => typeof n === 'string' && n))].slice(0, ENABLED_MAX);
    const client = typeof SB !== 'undefined' ? SB.client : null;
    if (!client) throw new Error('Sign in to choose tools.');
    const { error } = await client.from('mcp_connections').update({ enabled_tools: value }).eq('id', connectionId);
    if (error) throw new Error(Utils.plainError(error, 'The tools could not be saved.'));
    const rows = State.get('mcp_connections');
    if (Array.isArray(rows)) State.set('mcp_connections', rows.map(c => (c.id === connectionId ? { ...c, enabled_tools: value } : c)));
    return value;
  }

  function loadTools(wanted) {
    // Clean up any previously registered MCP tools
    unloadTools();
    const inUse = Array.isArray(wanted) ? new Set(wanted) : null;

    const connections = State.get('mcp_connections') || [];
    const connectedMcps = connections.filter(c => c.status === 'connected');

    for (const conn of connectedMcps) {
      const tools = conn.available_tools || [];
      const toolDefs = conn.tool_definitions || {}; // Rich schemas from discovery
      const prefix = conn.catalog_id || conn.id;

      // Auto-discover rich schemas when the connection row was written
      // by an OAuth callback (which only knows the tool *names*) but has
      // no `tool_definitions`. Without real schemas every tool registers
      // with the {input:{...}} fallback and the LLM fills it with garbage.
      // Fire-and-forget — the next loadTools() call (next agent run) will
      // pick up the cached schemas via State.
      const hasDefs = toolDefs && Object.keys(toolDefs).length > 0;
      const used = !inUse || tools.some(n => inUse.has(n) || inUse.has(`mcp:${prefix}:${n}`));
      if (used && tools.length > 0 && !hasDefs && !_discoveryFired.has(conn.id)) {
        _discoveryFired.add(conn.id);
        if (typeof discoverTools === 'function') {
          discoverTools(conn.id).catch(err => {
            console.warn('[McpBridge] auto-discovery failed for', conn.id, err.message);
            _discoveryFired.delete(conn.id); // allow a retry on the next run
          });
        }
      }

      for (const toolName of toolsOn(conn)) {
        const toolId = `mcp:${prefix}:${toolName}`;
        const def = toolDefs[toolName] || {};

        if (typeof ToolRegistry !== 'undefined') {
          // Display name is always the bare toolName so the auto-alias
          // in ToolRegistry indexes it. Agents reference tools by the
          // bare name (e.g. config.tools=['gmail_create_draft']) and
          // LLMs invoke them by that same short form — normalizing
          // "Gmail — gmail_create_draft" produced a key that never
          // matched 'gmail_create_draft', so the ReAct loop couldn't
          // find the tool and the LLM fell back to role-playing.
          ToolRegistry.register({
            id: toolId,
            name: toolName,
            source: conn.name,
            description: def.description || `MCP tool "${toolName}" from ${conn.name}. Invoked via MCP gateway.`,
            schema: def.inputSchema || {
              type: 'object',
              properties: {
                input: { type: 'object', description: 'Tool-specific input parameters' },
              },
            },
            // Whether it asks first: by its name and by what its server says of it.
            sideEffect: ToolRegistry.isSideEffect(toolId, def.annotations),
            // A tool whose own schema has a parameter called "input" takes
            // its arguments as they come; see _createExecutor.
            execute: _createExecutor(conn.id, toolName, !!(def.inputSchema && def.inputSchema.properties && Object.prototype.hasOwnProperty.call(def.inputSchema.properties, 'input'))),
          });

          // Belt-and-suspenders: register an explicit alias so the
          // short name always resolves, even if the auto-alias is
          // already claimed by another tool that registered first.
          if (typeof ToolRegistry.registerAlias === 'function') {
            ToolRegistry.registerAlias(toolName, toolId);
          }

          _registeredToolIds.push(toolId);
        }
      }
    }

    return [..._registeredToolIds];
  }

  /**
   * Remove all MCP tools from ToolRegistry.
   * Call after agent execution to clean up.
   */
  function unloadTools() {
    if (typeof ToolRegistry !== 'undefined' && typeof ToolRegistry.deregister === 'function') {
      for (const id of _registeredToolIds) {
        ToolRegistry.deregister(id);
      }
    }
    _registeredToolIds.length = 0;
  }

  /**
   * Get list of currently registered MCP tool IDs.
   * @returns {string[]}
   */
  function getToolIds() {
    return [..._registeredToolIds];
  }

  /** What the gateway says went wrong, as an error to throw: its own words,
      then the server's. "reconnect_needed" is a sign-in that is over: the
      connection is marked, so its card says Reconnect without a page load. */
  async function _refusal(error, connectionId, fallback) {
    let body = null;
    try { body = await error.context.json(); } catch { /* no answer, or not one to read */ }
    const { error: reason, detail, code } = body || {};
    const said = typeof detail === 'string' ? detail : detail && JSON.stringify(detail);
    const connections = State.get('mcp_connections');
    if (code === 'reconnect_needed' && Array.isArray(connections)) {
      State.set('mcp_connections', connections.map(c => (c.id === connectionId ? { ...c, status: 'error' } : c)));
    }
    const base = typeof error === 'string' ? error : error.message || fallback;
    return Object.assign(new Error([reason, said].filter(Boolean).join(': ') || base), { reason });
  }

  /**
   * Discover tools from an MCP server via the gateway edge function.
   * Updates the connection's available_tools in both State and DB.
   *
   * @param {string} connectionId - ID of the mcp_connections row
   * @returns {Promise<Array>} Discovered tools
   */
  async function discoverTools(connectionId) {
    if (typeof SB === 'undefined' || !SB.functions) {
      throw new Error('Supabase functions not available');
    }

    const { data, error } = await SB.functions.invoke('mcp-gateway', {
      body: {
        action: 'discover',
        connectionId,
      },
    });

    if (error) throw await _refusal(error, connectionId, 'Discovery failed');

    if (data?.error) {
      throw new Error(data.error);
    }

    // Update connection in State with discovered tools + rich schemas
    // The rows may have gone while the gateway answered (signed out, another
    // account, disconnected): only a connection still in State is updated.
    const connections = State.get('mcp_connections');
    if (data?.tools && Array.isArray(connections) && connections.some(c => c.id === connectionId)) {
      const toolDefs = {};
      data.tools.forEach(t => {
        toolDefs[t.name] = { description: t.description || '', inputSchema: t.inputSchema || {}, ...(t.annotations ? { annotations: t.annotations } : {}) };
      });
      const updated = connections.map(c => c.id === connectionId
        ? { ...c, available_tools: data.tools.map(t => t.name), tool_definitions: toolDefs, status: 'connected' }
        : c
      );
      _keepDefs(connectionId, toolDefs);
      State.set('mcp_connections', updated);
    }

    return data?.tools || [];
  }

  /**
   * Create an executor function for an MCP tool.
   * Returns a function that invokes the tool via the gateway.
   */
  /* `ownInput`: the tool has a parameter named "input" of its own. Other
     tools may be called with their arguments wrapped in { input: … } (the
     placeholder schema of a tool that gave none says so), and are unwrapped;
     unwrapping this one would send that one parameter and drop the rest. */
  // A deployment is a full snapshot. The approval belongs to the exact
  // arguments presented, including all file contents, for one invocation.
  // No ticket is ever registered as a model argument or written to storage.
  const _deployments = new WeakMap();
  async function reviewDeployment(connectionId, input, active, signal) {
    const uid = _uid();
    if (!uid || !active() || signal.aborted || !input || !globalThis.crypto?.subtle) return false;
    const { environment, files } = input;
    if (!['preview', 'production'].includes(environment) || Object.keys(input).length !== 2 ||
        !Array.isArray(files) || !files.length || files.length > 50 ||
        !files.every(f => f && typeof f.path === 'string' && typeof f.content === 'string' &&
          Object.keys(f).length === 2 && /^[a-zA-Z0-9_./-]{1,240}$/.test(f.path))) {
      return { refuse: 'Choose preview or production and include 1–50 files with paths and text content.' };
    }
    const json = JSON.stringify(input);
    const snapshot = JSON.parse(json);
    const utf8 = new TextEncoder();
    const size = snapshot.files.reduce((total, f) => total + utf8.encode(f.content).length, 0);
    if (size > 512 * 1024) return { refuse: 'The complete site must fit in 512 KiB.' };
    const hash = await crypto.subtle.digest('SHA-256', utf8.encode(json));
    const digest = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    if (!active() || signal.aborted) return false;
    const { data, error } = await SB.functions.invoke('mcp-gateway', {
      body: { action: 'prepare-deployment', connectionId, expectedUserId: uid, digest },
    });
    if (!active() || signal.aborted) return false;
    if (error) throw await _refusal(error, connectionId, 'Could not check the Pages project.');
    if (!data?.ticket || !data.project || !data.accountId) return { refuse: 'Could not confirm the destination. Reconnect Cloudflare Pages.' };
    const production = environment === 'production';
    const ok = await Confirm.ask({
      title: production ? 'Replace the production site?' : 'Publish a Pages preview?',
      message: 'Cloudflare Pages · ' + data.project + '\nAccount ' + data.accountId + '\n' +
        (production ? 'This replaces the entire live site. Files omitted here will disappear.' :
          'This updates the laforge-preview branch. Anyone with the preview link may be able to see it.') +
        '\n\nReview all ' + files.length + (files.length === 1 ? ' file' : ' files') + ' (' + size.toLocaleString() +
        ' bytes). Remove secrets before publishing. A later Git build can replace this deployment.',
      files: snapshot.files, confirm: production ? 'Replace live site' : 'Publish preview',
      cancel: 'Deny', danger: production, unasked: true, signal,
    });
    if (!ok || signal.aborted || !active() || _uid() !== uid || JSON.stringify(input) !== json) return false;
    _deployments.set(input, { connectionId, json, uid, ticket: data.ticket, project: data.project, signal });
    return true;
  }

  // Workbench actions target one connected project. Use the same one-use
  // review grant and executor as chat, without changing the tools registered
  // in a concurrently running conversation.
  async function invokePages(connectionId, tool, input, active) {
    const allowConnection = (id, name) => id === connectionId && name === tool &&
      (name === 'cf_pages_deploy' || name === 'cf_pages_status') && active() &&
      State.get('mcp_connections')?.some(c => c.id === id && c.catalog_id === 'cf-pages' &&
        c.status === 'connected' && toolsOn(c).includes(name));
    const project = _deployments.get(input)?.project;
    const result = await _createExecutor(connectionId, tool)(input, { toolContext: { allowConnection } });
    return { project, result };
  }

  function _createExecutor(connectionId, toolName, ownInput = false) {
    return async (input, ctx) => {
      // A chat's selected account can change while the model or approval
      // dialog is open. Check the actual row used by the gateway, even
      // when another account supplies a tool with the same name.
      const allow = ctx?.toolContext?.allowConnection;
      if (allow && !allow(connectionId, toolName)) throw new Error('This chat no longer has access to that connector tool.');
      if (typeof SB === 'undefined' || !SB.functions) {
        throw new Error('Supabase functions not available');
      }

      let review;
      if (toolName === 'cf_pages_deploy') {
        const grant = _deployments.get(input);
        _deployments.delete(input);
        if (!allow || !grant || grant.signal.aborted || grant.uid !== _uid() || grant.connectionId !== connectionId ||
            JSON.stringify(input) !== grant.json) throw new Error('Review this deployment in NICE Chat first.');
        input = JSON.parse(grant.json);
        review = { expectedUserId: grant.uid, ticket: grant.ticket };
      }
      const { data, error } = await SB.functions.invoke('mcp-gateway', {
        body: {
          action: 'invoke',
          ...review,
          connectionId,
          tool: toolName,
          input: (ownInput ? input : (input?.input || input)) || {},
        },
      });

      if (error) {
        // The kept descriptions may be out of date: the next page load asks again.
        _forgetDefs(connectionId);
        throw await _refusal(error, connectionId, 'MCP tool invocation failed');
      }

      if (data?.error) {
        throw new Error(data.error + (data.detail ? ': ' + JSON.stringify(data.detail) : ''));
      }

      // A picture goes to the model as a picture: AgentExecutor moves
      // __images into the conversation, beside the words that came with it.
      if (Array.isArray(data?.images) && data.images.length) {
        return { text: String(data.result || ''), __images: data.images };
      }

      // Return the gateway's `result` even when it is legitimately falsy
      // (empty string, 0, false). `data?.result || data` fell through to
      // the whole envelope for those, so the agent's observation became
      // {result:""} / the metadata object instead of the real empty value.
      return (data && typeof data === 'object' && 'result' in data) ? data.result : data;
    };
  }

  /* State.mcp_connections belongs to one account. When the signed-in user
     changes, by any path (sign-out, idle timeout, another sign-in), the old
     rows are dropped before anything can act on them, and the new account's
     rows are loaded. Until they arrive the value is null, which readers treat
     as "not loaded yet". */
  let _accountId = null;
  let _watching = false;

  let _retry = null;
  let _retryTimer = 0;
  const FAILED = 'nice:connections-failed'; // the rows could not be read; a further try waits
  // How long to wait before each further try, the last one repeating.
  const RETRY_MS = [5000, 15000, 60000];
  function _dropRetry() {
    if (_retry) window.removeEventListener('online', _retry);
    _retry = null;
    clearTimeout(_retryTimer);
    _retryTimer = 0;
  }

  function _loadAccount(id, tries = 0) {
    if (typeof SB === 'undefined' || typeof SB.db !== 'function' || !SB.isReady || !SB.isReady()) return;
    const wanted = () => _accountId === id && !Array.isArray(State.get('mcp_connections'));
    SB.db('mcp_connections').list({ userId: id }).then(rows => {
      // The first load to land wins. The Integrations view loads the rows too,
      // and by now may hold a change made there that these rows predate.
      if (wanted() && Array.isArray(rows)) State.set('mcp_connections', rows);
    }).catch(() => {
      // A load for an account that has since changed, or whose rows arrived
      // another way, must not touch the retry the current account waits on.
      if (!wanted()) return;
      // Agents and the Mission Composer read these rows without ever
      // opening Integrations, so try again until a load succeeds: when the
      // network comes back, and on a timer, because a server that is down
      // or a stalled connection never fires "online" (Security then said
      // "Loading your connections…" for good). Only one retry ever waits.
      _dropRetry();
      _retry = () => { _dropRetry(); if (wanted()) _loadAccount(id, tries + 1); };
      window.addEventListener('online', _retry);
      _retryTimer = setTimeout(_retry, RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]);
      document.dispatchEvent(new CustomEvent(FAILED));
    });
  }
  /** The last try failed and the next one waits; tryAgain makes it now. */
  const failed = () => !!_retry;
  const tryAgain = () => { if (_retry) _retry(); };

  function _onUser(user) {
    const id = user ? user.id : null;
    if (id === _accountId) return;
    _accountId = id;
    _dropRetry();
    _readDefs(id);
    State.set('mcp_connections', null);
    if (id) _loadAccount(id);
  }

  function watchAccount() {
    if (_watching) return;
    _watching = true;
    State.on('user', _onUser);
    State.on('mcp_connections', _restoreDefs);
  }

  return { loadTools, unloadTools, getToolIds, discoverTools, reviewDeployment, invokePages, watchAccount, failed, tryAgain, FAILED, toolsOn, setEnabledTools, ENABLED_MAX };
})();
