'use strict';

// One short-lived Codex app-server per operation. The page never sees a
// raw RPC method, workspace path, key, tool result or reasoning item.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');

class CodexError extends Error {}
const error = (code, message) => Object.assign(new CodexError(message), { code });
const failed = () => error('ECODEX', 'Codex could not finish. Check your CLI version and sign-in, then reopen the thread before retrying.');
const stopped = () => error('ESTOPPED', 'Stopped. A message already sent may remain in Codex.');
const missing = () => error('ENOCLI', 'Install the Codex CLI and make it available on your PATH, then restart LaForge.');
const unsafe = () => error('EPERMISSION', 'Codex could not run this turn in read-only mode with external tools disabled.');
const idPattern = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const titleFor = t => String(t.name || t.preview || 'Untitled thread').replace(/[\s\u0000-\u001f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, 100);
const excerpt = text => text.length > 64000 ? text.slice(0, 64000) + '\n[…continued in Codex]' : text;
const RESTRICT = ['shell_tool', 'unified_exec', 'plugins', 'apps', 'browser_use', 'computer_use',
  'hooks', 'multi_agent', 'goals', 'code_mode', 'view_image', 'image_generation', 'skill_mcp_dependency_install'];

// Resolve an installed executable, never a command string or an executable
// supplied by the renderer. Windows npm installs a .cmd shim; use its binary.
function launch(disabled) {
  const win = process.platform === 'win32';
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(p => path.isAbsolute(p));
  if (!win) dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', path.join(os.homedir(), '.local/bin'));
  const apps = dirs.map(dir => path.join(dir, win ? 'codex.exe' : 'codex'));
  if (win) {
    const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
    for (const dir of dirs) {
      const npm = path.join(dir, 'node_modules/@openai/codex');
      for (const base of [npm, path.join(npm, 'node_modules/@openai/codex-win32-' + process.arch)]) {
        apps.push(path.join(base, 'vendor', arch + '-pc-windows-msvc', 'bin/codex.exe'));
      }
    }
  }
  const file = apps.find(f => { try { return fs.statSync(f).isFile(); } catch { return false; } });
  if (!file) throw missing();
  const env = { PATH: dirs.join(path.delimiter) };
  for (const key of ['HOME', 'USER', 'TMPDIR', 'TEMP', 'TMP', 'CODEX_HOME', 'LANG', 'SystemRoot', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'USERNAME']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const switches = ['sandbox_mode="read-only"', 'approval_policy="on-request"', 'approvals_reviewer="user"',
    'analytics.enabled=false', 'check_for_update_on_startup=false', 'web_search="disabled"', 'notify=[]',
    ...RESTRICT.map(name => 'features.' + name + '=false'),
    ...disabled.map(name => 'mcp_servers.' + name + '.enabled=false')];
  return spawn(file, ['app-server', '--stdio', ...switches.flatMap(value => ['-c', value])], {
    env, cwd: os.homedir(), shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
}

function rpc(child, onAbort, timeout) {
  let pending, serial = 0, buffer = '', closed = false;
  const write = packet => child.stdin.write(JSON.stringify(packet) + '\n');
  function finish(problem, result) {
    if (!pending) return;
    clearTimeout(pending.timer);
    const { resolve, reject } = pending;
    pending = null;
    if (problem) reject(problem);
    else resolve(result);
  }
  function close(problem = stopped()) {
    if (closed) return;
    closed = true;
    // Interrupt only the exact turn we started, never another Codex client.
    const active = pending?.turn;
    try {
      if (active) write({ id: ++serial, method: 'turn/interrupt', params: active });
      child.stdin.end();
    } catch { /* already closed */ }
    finish(problem);
    const kill = () => { try { child.kill(); } catch { /* already gone */ } };
    if (active) setTimeout(kill, 750).unref();
    else kill();
  }
  onAbort(close);
  child.on('error', () => close(missing()));
  child.on('exit', () => close(failed()));
  child.stdin.on('error', () => close(failed()));
  child.stdout.on('error', () => close(failed()));
  function receive(packet) {
    if (closed) return;
    // This bridge never services a request for a tool, credential or approval.
    if (packet.method && packet.id != null) return close(unsafe());
    if (!pending) return;
    if (packet.id === pending.id) {
      if (packet.error || !packet.result) return finish(failed());
      if (pending.method !== 'turn/start') return finish(null, packet.result);
      const turnId = packet.result.turn?.id;
      if (!turnId) return close(failed());
      pending.turn = { threadId: pending.threadId, turnId };
      return;
    }
    const p = packet.params;
    if (!pending.turn || p?.threadId !== pending.threadId) return;
    if (packet.method === 'item/started' && p.turnId === pending.turn.turnId &&
        ['commandExecution', 'fileChange', 'mcpToolCall', 'dynamicToolCall', 'collabAgentToolCall'].includes(p.item?.type)) return close(unsafe());
    if (packet.method === 'item/completed' && p.turnId === pending.turn.turnId &&
        p.item?.type === 'agentMessage' && p.item.phase !== 'commentary') pending.answer = p.item.text;
    if (packet.method === 'turn/completed' && p.turn?.id === pending.turn.turnId) {
      if (p.turn.status !== 'completed' || typeof pending.answer !== 'string' || !pending.answer.trim()) return finish(failed());
      finish(null, { text: excerpt(pending.answer) });
    }
  }
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    if (closed) return;
    buffer += chunk;
    if (buffer.length > 16 * 1024 * 1024) return close(failed());
    let end;
    while ((end = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      try { if (line.trim()) receive(JSON.parse(line)); } catch { return close(failed()); }
    }
  });
  function call(method, params) {
    if (closed || pending) throw failed();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => close(error('ETIMEDOUT', 'Codex timed out. Check the thread before retrying.')),
        method === 'turn/start' ? timeout.turn : timeout.rpc);
      pending = { method, threadId: params.threadId, id: ++serial, timer, resolve, reject };
      try { write({ method, params, id: serial }); } catch { close(failed()); }
    });
  }
  return { call, close, initialized: () => write({ method: 'initialized' }) };
}

function messages(turns) {
  const result = [];
  for (const turn of turns.slice().reverse()) {
    for (const item of turn.items || []) {
      if (item.type === 'agentMessage' && item.phase !== 'commentary' && typeof item.text === 'string') {
        result.push({ role: 'assistant', text: excerpt(item.text) });
      } else if (item.type === 'userMessage' && Array.isArray(item.content)) {
        const text = item.content.filter(c => c.type === 'text' && typeof c.text === 'string').map(c => c.text).join('\n');
        if (text) result.push({ role: 'user', text: excerpt(text) });
      }
    }
  }
  return result.slice(-20);
}

function createCodexHost({ confirm, revoked = () => {}, start = launch, timeout = { rpc: 20000, turn: 180000 } }) {
  const listed = new Map(), linked = new Set();
  let active, next = null, owner;
  function stop(id) {
    if (!active || active.id !== id) return false;
    active.abort.abort();
    return true;
  }
  function close(id) {
    if (id !== undefined) {
      stop(id);
      listed.delete(id);
      linked.delete(id);
      if (linked.size || active && active.id !== id) return;
    }
    if (active) stop(active.id);
    listed.clear();
    linked.clear();
    owner = undefined;
    next = null;
  }
  async function run(id, action) {
    if (active) throw error('EBUSY', 'Wait for Codex to finish or stop the current request.');
    const job = { id, abort: new AbortController() };
    active = job;
    const signal = job.abort.signal;
    let connection;
    async function ask(message, detail, button) {
      const cancelled = new Promise(resolve => signal.addEventListener('abort', () => resolve(false), { once: true }));
      const allowed = await Promise.race([confirm({ message, detail, button, signal }), cancelled]);
      if (signal.aborted) throw stopped();
      if (!allowed) throw error('ECANCELLED', 'Codex access cancelled.');
    }
    async function connect(disabled = []) {
      if (signal.aborted) throw stopped();
      connection?.close();
      connection = rpc(start(disabled), end => signal.addEventListener('abort', () => end(), { once: true }), timeout);
      const { call } = connection;
      await call('initialize', { clientInfo: { name: 'laforge', title: 'LaForge', version: '1.0' } });
      connection.initialized();
      const { account } = await call('account/read', { refreshToken: false });
      if (signal.aborted) throw stopped();
      const identity = ['chatgpt', 'apiKey'].includes(account?.type) ? account.type + ':' + (account.email || '') : null;
      if (owner && owner !== identity) {
        close();
        revoked();
        throw error('EACCOUNT', 'Codex account changed. Reconnect to select a thread.');
      }
      if (!identity) throw error('ESIGNIN', 'Sign in to your local Codex CLI first.');
      owner = identity;
      return call;
    }
    try {
      const result = await action(ask, connect);
      if (signal.aborted) throw stopped();
      return result;
    } catch (e) {
      if (signal.aborted && e?.code !== 'EACCOUNT') throw stopped();
      if (e instanceof CodexError) throw e;
      throw failed();
    } finally {
      connection?.close();
      active = null;
    }
  }
  function selected(id) {
    if (!listed.has(id)) throw error('ESELECT', 'Choose a thread from the Codex list first.');
    return listed.get(id);
  }
  return {
    async list(cursor = null) {
      if (cursor !== null && (!next || cursor !== next)) throw error('ESELECT', 'Refresh the Codex thread list.');
      return run(null, async (ask, connect) => {
        if (!owner) await ask('List local Codex threads?', 'LaForge will start your installed Codex CLI and show thread titles or short previews until you disconnect or close the window.', 'List threads');
        const call = await connect();
        const { data, nextCursor } = await call('thread/list', { cursor, limit: 25, sortKey: 'updated_at', archived: false, modelProviders: ['openai'] });
        const threads = data.filter(t => typeof t.id === 'string' && idPattern.test(t.id) && !t.ephemeral).map(t => ({ id: t.id, title: titleFor(t) }));
        for (const t of threads) listed.set(t.id, t.title);
        next = typeof nextCursor === 'string' ? nextCursor : null;
        return { threads, nextCursor: next };
      });
    },
    async read(id) {
      const title = selected(id);
      return run(id, async (ask, connect) => {
        if (!linked.has(id)) await ask('Read this Codex thread?', title + '\n' + id + '\n\nShow recent user messages and final replies in LaForge until disconnected.', 'Read thread');
        const call = await connect();
        const { data } = await call('thread/turns/list', { threadId: id, limit: 10, sortDirection: 'desc', itemsView: 'full' });
        const result = messages(data);
        linked.add(id);
        return result;
      });
    },
    async send(id, text) {
      const title = selected(id);
      if (!linked.has(id)) throw error('ESELECT', 'Read this Codex thread before sending.');
      if (typeof text !== 'string' || !text.trim() || text.length > 8000 || text.includes('\0')) throw error('EINVAL', 'Send 1–8,000 characters of text.');
      return run(id, async (ask, connect) => {
        await ask('Send to this Codex thread?', title + '\n' + id + '\n\nThis adds a turn and may use your Codex quota or incur API charges. Use a thread that is idle in other windows.\n\n' + text, 'Send');
        let call = await connect();
        const { thread } = await call('thread/read', { threadId: id, includeTurns: false });
        if (thread.id !== id || !thread.cwd || thread.modelProvider !== 'openai') throw unsafe();
        if (thread.status?.type === 'active') throw error('EBUSY', 'Wait for the active Codex turn to finish.');
        // Codex merges tables rather than replacing them. Disable each
        // configured MCP server by name before resuming any thread.
        const settings = async () => (await call('config/read', { cwd: thread.cwd })).config;
        const servers = cfg => Object.keys(cfg.mcp_servers || {}).filter(k => cfg.mcp_servers[k].enabled !== false);
        let cfg = await settings();
        const names = servers(cfg);
        if (names.length) {
          if (names.length > 100 || names.some(n => !/^[a-zA-Z0-9_-]{1,100}$/.test(n))) throw unsafe();
          call = await connect(names);
          cfg = await settings();
        }
        if (servers(cfg).length || RESTRICT.some(k => cfg.features?.[k] !== false) || cfg.web_search !== 'disabled') throw unsafe();
        const policy = { threadId: id, approvalPolicy: 'on-request', approvalsReviewer: 'user' };
        const resumed = await call('thread/resume', { ...policy, sandbox: 'read-only', excludeTurns: true });
        if (resumed.thread?.id !== id || resumed.cwd !== thread.cwd || resumed.modelProvider !== 'openai' ||
            resumed.thread.status?.type !== 'idle' || resumed.approvalPolicy !== policy.approvalPolicy ||
            resumed.approvalsReviewer !== 'user' || resumed.sandbox?.type !== 'readOnly' || resumed.sandbox.networkAccess !== false) throw unsafe();
        return call('turn/start', { ...policy, sandboxPolicy: { type: 'readOnly', networkAccess: false },
          input: [{ type: 'text', text, text_elements: [] }] });
      });
    },
    stop, close,
  };
}

module.exports = { createCodexHost };
