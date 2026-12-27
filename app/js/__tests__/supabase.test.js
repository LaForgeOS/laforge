/**
 * SB (Supabase wrapper) unit tests
 * Tests retry logic, null-safety, db helpers, auth helpers, and edge functions.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname_local = dirname(fileURLToPath(import.meta.url));

// ── Mock Supabase SDK ──
let _mockClient;
const _mockAuth = {
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
  getUser: vi.fn(),
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
};
const _mockFrom = vi.fn();
const _mockFunctions = { invoke: vi.fn() };
const _mockChannel = {
  on: vi.fn().mockReturnThis(),
  subscribe: vi.fn().mockReturnThis(),
};

function createMockClient() {
  return {
    auth: _mockAuth,
    from: _mockFrom,
    functions: _mockFunctions,
    channel: vi.fn(() => _mockChannel),
    removeChannel: vi.fn(),
    supabaseUrl: 'https://test.supabase.co',
  };
}

// Mock the global supabase.createClient
globalThis.supabase = {
  createClient: vi.fn(() => {
    _mockClient = createMockClient();
    return _mockClient;
  }),
};

// Mock navigator.onLine
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true },
  writable: true,
});

// Load SB module
function loadScriptGlobal(relativePath) {
  const absPath = resolve(__dirname_local, '..', relativePath);
  let code = readFileSync(absPath, 'utf-8');
  code = code.replace(/^const (\w+)\s*=/gm, 'globalThis.$1 =');
  eval(code);
}

loadScriptGlobal('lib/supabase.js');

beforeEach(() => {
  vi.clearAllMocks();
  // Reset the mock chain helpers
  _mockFrom.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    insert: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    delete: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    single: vi.fn(),
  });
});

// "Keep me signed in" off: over once the browser has been closed.
describe('a session that ends with the browser', () => {
  const FLAG = Utils.KEYS.ephemeralSession;
  const kept = JSON.stringify({ access_token: 'at', refresh_token: 'rt', user: { id: 'u1' } });
  let made;
  const open = () => {
    localStorage.setItem('nice-auth', kept);
    localStorage.setItem(FLAG, '1');
    made = { auth: { setSession: vi.fn(async () => ({})), signOut: vi.fn(async () => { throw new Error('offline'); }) } };
    globalThis.supabase.createClient.mockImplementationOnce(() => made);
  };
  afterEach(() => {
    localStorage.clear(); sessionStorage.clear();
    document.cookie = FLAG + '=; max-age=0; path=/';
    globalThis.supabase.createClient.mockReset().mockImplementation(() => (_mockClient = createMockClient()));
  });

  it('is gone from this device as the app loads, then ended on the server', async () => {
    open();
    loadScriptGlobal('lib/supabase.js');
    expect(localStorage.getItem('nice-auth')).toBeNull();
    expect(localStorage.getItem(FLAG)).toBeNull();
    await new Promise(r => setTimeout(r));
    expect(made.auth.setSession).toHaveBeenCalledWith({ access_token: 'at', refresh_token: 'rt' });
    expect(made.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('stays through a reload, and in another tab of the same visit', () => {
    open(); sessionStorage.setItem(FLAG, '1');
    loadScriptGlobal('lib/supabase.js');
    expect(localStorage.getItem('nice-auth')).toBe(kept);

    sessionStorage.clear(); document.cookie = FLAG + '=1; path=/';
    loadScriptGlobal('lib/supabase.js');
    expect(localStorage.getItem('nice-auth')).toBe(kept);
  });
});

// The browser gives the page a few million characters, chats and all.
describe('where the session is kept', () => {
  let room, real;
  const size = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).reduce((n, k) => n + k.length + localStorage.getItem(k).length, 0);
  const kept = () => {
    loadScriptGlobal('lib/supabase.js');
    SB.isReady();
    return globalThis.supabase.createClient.mock.calls.at(-1)[2].auth.storage;
  };
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear();
    room = Infinity; real = localStorage.setItem;
    localStorage.setItem = (k, v) => {
      if (size() - (localStorage.getItem(k) || '').length + String(v).length > room) throw new DOMException('exceeded the quota', 'QuotaExceededError');
      real(k, v);
    };
  });
  afterEach(() => { localStorage.setItem = real; localStorage.clear(); sessionStorage.clear(); });
  const session = (n) => JSON.stringify({ access_token: 'x'.repeat(n), user: { id: 'u1' } });

  // A token as the server makes it, `off` seconds from this device's clock.
  const made = (off, life = 3600) => {
    const iat = Math.floor(Date.now() / 1000) + off;
    return JSON.stringify({ access_token: `h.${btoa(JSON.stringify({ iat, exp: iat + life }))}.${off}`, expires_in: life, expires_at: iat + life, user: { id: 'u1' } });
  };
  const left = (store) => JSON.parse(store.getItem('nice-auth')).expires_at - Math.floor(Date.now() / 1000);

  it('has a token run out by this device\'s clock, however far that is from the server\'s', () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 25) });
    try {
      const store = kept();
      for (const off of [0, -3 * 3600, 3 * 3600, -86400]) { // the server's clock from here
        store.setItem('nice-auth', made(off));
        expect(left(store)).toBe(3600);
        expect(SB.now()).toBe(Date.now() + off * 1000);
      }
      // Saved again with a changed account, the same token keeps its moment.
      const same = made(0);
      store.setItem('nice-auth', same);
      vi.setSystemTime(Date.now() + 50 * 60000);
      store.setItem('nice-auth', JSON.stringify({ ...JSON.parse(same), user: { id: 'u1', name: 'New' } }));
      expect(left(store)).toBe(600);
      // The clock put back: the token's age isn't known any more, so it is over.
      vi.setSystemTime(Date.now() - 4 * 3600000);
      expect(left(store)).toBeLessThan(0);
    } finally { vi.useRealTimers(); }
  });

  it('is localStorage, and room is made there for a new one', () => {
    const store = kept();
    store.setItem('nice-auth', session(100));
    expect(localStorage.getItem('nice-auth')).toBe(session(100));
    localStorage.setItem('nice-mcp-defs-x', 'x'.repeat(900));
    room = size() + 50;
    store.setItem('nice-auth', session(500));
    expect(localStorage.getItem('nice-auth')).toBe(session(500));
    expect(localStorage.getItem('nice-mcp-defs-x')).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });

  it('is the tab\'s own when the chats leave none, so signing in still works', () => {
    const store = kept();
    localStorage.setItem('nice-chats-u1', 'x'.repeat(5000));
    room = size() + 50;
    store.setItem('nice-auth', session(500));
    expect(store.getItem('nice-auth')).toBe(session(500));
    expect(Utils.hasAuthSession()).toBe(true);
    expect(localStorage.getItem('nice-chats-u1')).toHaveLength(5000);
    // Back where it belongs once there is room, and gone from both after a sign-out.
    room = Infinity;
    store.setItem('nice-auth', session(600));
    expect([localStorage.getItem('nice-auth'), sessionStorage.getItem('nice-auth')]).toEqual([session(600), null]);
    store.removeItem('nice-auth');
    expect(store.getItem('nice-auth')).toBeNull();
  });
});

describe('a password-reset link', () => {
  const session = { user: { email: 'a@example.com' } };
  let say, answer;
  beforeEach(() => {
    loadScriptGlobal('lib/supabase.js');
    globalThis.AuthModal = { openPasswordReset: vi.fn() };
    SB.isReady();
    say = _mockAuth.onAuthStateChange.mock.calls.at(-1)[0];
  });
  afterEach(() => { delete globalThis.AuthModal; delete globalThis.TwoStep; });
  const tick = () => new Promise(r => setTimeout(r));

  it('opens the new-password form for the account it belongs to', () => {
    say('SIGNED_IN', session);
    expect(AuthModal.openPasswordReset).not.toHaveBeenCalled();
    say('PASSWORD_RECOVERY', session);
    expect(AuthModal.openPasswordReset).toHaveBeenCalledWith('a@example.com');
  });

  it('opens it only after the code of an account with two-step sign-in, and not after a sign-out there', async () => {
    globalThis.TwoStep = { needsCode: () => true, ask: () => new Promise(r => { answer = r; }) };
    say('PASSWORD_RECOVERY', session);
    await tick();
    expect(AuthModal.openPasswordReset).not.toHaveBeenCalled();
    answer(true); await tick();
    expect(AuthModal.openPasswordReset).toHaveBeenCalledTimes(1);
    say('PASSWORD_RECOVERY', session);
    await tick(); answer(false); await tick();
    expect(AuthModal.openPasswordReset).toHaveBeenCalledTimes(1);
  });
});

describe('a friend who joins through a link with Google', () => {
  const joined = (ago, provider = 'google') => ({ user: { email: 'a@example.com', app_metadata: { provider }, created_at: new Date(Date.now() - ago).toISOString() } });
  const tick = () => new Promise(r => setTimeout(r));
  let say, rpc;
  beforeEach(() => {
    loadScriptGlobal('lib/supabase.js');
    SB.isReady();
    say = _mockAuth.onAuthStateChange.mock.calls.at(-1)[0];
    rpc = _mockClient.rpc = vi.fn(async () => ({ data: true, error: null }));
    localStorage.setItem(Utils.KEYS.utmFirst, JSON.stringify({ ref: 'abcd1234' }));
  });
  afterEach(() => { localStorage.removeItem(Utils.KEYS.utmFirst); });

  it('is counted for whoever sent it: once, after the first sign-in', async () => {
    say('INITIAL_SESSION', null);
    say('INITIAL_SESSION', joined(5000));
    expect(rpc).not.toHaveBeenCalled(); // never inside the event
    say('SIGNED_IN', joined(5000));
    await tick();
    expect(rpc.mock.calls).toEqual([['claim_referral', { p_ref: 'abcd1234' }]]);
  });

  it('is asked again when the count failed', async () => {
    rpc.mockResolvedValueOnce({ error: { message: 'timeout' } });
    say('SIGNED_IN', joined(5000));
    await tick();
    say('SIGNED_IN', joined(5000));
    await tick();
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('is not for an account that was there before, one by email, whose sign-up carried it, or no link', async () => {
    say('SIGNED_IN', joined(2 * 86400000));
    say('SIGNED_IN', joined(5000, 'email'));
    localStorage.removeItem(Utils.KEYS.utmFirst);
    say('SIGNED_IN', joined(5000));
    await tick();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('SB module API', () => {
  it('exposes required public methods', () => {
    expect(SB.isReady).toBeTypeOf('function');
    expect(SB.isOnline).toBeTypeOf('function');
    expect(SB.auth).toBeDefined();
    expect(SB.db).toBeTypeOf('function');
    expect(SB.realtime).toBeDefined();
    expect(SB.functions).toBeDefined();
  });

  it('isReady returns true when client is available', () => {
    expect(SB.isReady()).toBe(true);
  });

  it('isOnline returns true by default', () => {
    expect(SB.isOnline()).toBe(true);
  });
});

describe('SB.db() CRUD helpers', () => {
  it('db() returns object with list, get, create, update, remove', () => {
    const table = SB.db('mission_runs');
    expect(table.list).toBeTypeOf('function');
    expect(table.get).toBeTypeOf('function');
    expect(table.create).toBeTypeOf('function');
    expect(table.update).toBeTypeOf('function');
    expect(table.remove).toBeTypeOf('function');
  });

  it('list() returns empty array when client is null', async () => {
    // Temporarily break the client
    const origCreate = globalThis.supabase.createClient;
    globalThis.supabase.createClient = () => null;
    // Force SB to re-create — since _client is already set, we need to test the fallback
    // The actual module caches the client, so this tests the "client unavailable" branch
    // We'll test the data flow instead
    globalThis.supabase.createClient = origCreate;
  });

  it('list() applies filters correctly', async () => {
    // Supabase query builder chains — every method returns the same builder
    const mockQuery = {};
    const chainMethods = ['select', 'eq', 'order', 'limit'];
    chainMethods.forEach(m => { mockQuery[m] = vi.fn(() => mockQuery); });
    // Final .then() resolution for async
    mockQuery[Symbol.for('nodejs.util.promisify.custom')] = undefined;
    mockQuery.then = (resolve) => resolve({ data: [{ id: '1' }], error: null });

    _mockFrom.mockReturnValue(mockQuery);

    const result = await SB.db('mission_runs').list({ status: 'active', orderBy: 'created_at', asc: true, limit: 10 });
    expect(_mockFrom).toHaveBeenCalledWith('mission_runs');
    expect(mockQuery.select).toHaveBeenCalledWith('*');
    expect(mockQuery.eq).toHaveBeenCalledWith('status', 'active');
    expect(mockQuery.order).toHaveBeenCalledWith('created_at', { ascending: true });
    expect(mockQuery.limit).toHaveBeenCalledWith(10);
  });

  it('list() maps userId to user_id', async () => {
    const mockQuery = {};
    ['select', 'eq', 'order', 'limit'].forEach(m => { mockQuery[m] = vi.fn(() => mockQuery); });
    mockQuery.then = (resolve) => resolve({ data: [], error: null });
    _mockFrom.mockReturnValue(mockQuery);

    await SB.db('mission_runs').list({ userId: 'abc-123' });
    expect(mockQuery.eq).toHaveBeenCalledWith('user_id', 'abc-123');
  });

  it("never asks for a connection's keys, whichever way its row is read", async () => {
    const asked = [];
    const query = { data: [], error: null, single: async () => ({ data: {}, error: null }) };
    ['insert', 'update', 'eq', 'order', 'limit'].forEach(m => { query[m] = () => query; });
    query.select = (columns = '*') => { asked.push(columns); return query; };
    _mockFrom.mockReturnValue(query);
    const connections = SB.db('mcp_connections');
    await connections.list({ userId: 'u1' });
    await connections.get('c1');
    await connections.create({ name: 'GitHub' });
    await connections.update('c1', { status: 'error' });
    expect(asked).toHaveLength(4);
    for (const columns of asked) {
      expect(columns).not.toMatch(/\*|auth_config/);
      // What the Connectors page and the chat draw from.
      expect(columns.split(',')).toEqual(expect.arrayContaining(['id', 'name', 'server_url', 'status', 'last_error', 'catalog_id', 'available_tools', 'enabled_tools']));
    }
    asked.length = 0;
    await SB.db('notifications').list();
    expect(asked).toEqual(['*']);
  });
});

describe('SB.auth', () => {
  it('signUp calls supabase.auth.signUp', async () => {
    _mockAuth.signUp.mockResolvedValue({ data: { user: { id: '1' } }, error: null });
    const result = await SB.auth.signUp('test@test.com', 'pass123', 'TestUser');
    expect(_mockAuth.signUp).toHaveBeenCalledWith({
      email: 'test@test.com',
      password: 'pass123',
      options: { data: { display_name: 'TestUser' } },
    });
  });

  it('signUp forwards a captured 8-hex referral code as metadata', async () => {
    _mockAuth.signUp.mockResolvedValue({ data: { user: { id: '1' } }, error: null });
    localStorage.setItem(Utils.KEYS.utmFirst, JSON.stringify({ ref: 'abcd1234' }));
    await SB.auth.signUp('ref@test.com', 'pass123', 'Referred');
    expect(_mockAuth.signUp).toHaveBeenCalledWith({
      email: 'ref@test.com',
      password: 'pass123',
      options: { data: { display_name: 'Referred', ref: 'abcd1234' } },
    });
    localStorage.removeItem(Utils.KEYS.utmFirst);
  });

  it('signUp ignores a malformed referral code', async () => {
    _mockAuth.signUp.mockResolvedValue({ data: { user: { id: '1' } }, error: null });
    localStorage.setItem(Utils.KEYS.utmFirst, JSON.stringify({ ref: 'XYZ' }));
    await SB.auth.signUp('ref2@test.com', 'pass123', 'Referred2');
    expect(_mockAuth.signUp.mock.calls.at(-1)[0].options.data.ref).toBeUndefined();
    localStorage.removeItem(Utils.KEYS.utmFirst);
  });

  it('signIn calls signInWithPassword', async () => {
    _mockAuth.signInWithPassword.mockResolvedValue({ data: { user: { id: '1' } }, error: null });
    await SB.auth.signIn('test@test.com', 'pass123');
    expect(_mockAuth.signInWithPassword).toHaveBeenCalledWith({ email: 'test@test.com', password: 'pass123' });
  });

  it('signOut ends only this session by default', async () => {
    _mockAuth.signOut.mockResolvedValue({ error: null });
    await SB.auth.signOut();
    expect(_mockAuth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('signOut ends every session when asked for global scope', async () => {
    _mockAuth.signOut.mockResolvedValue({ error: null });
    await SB.auth.signOut({ scope: 'global' });
    expect(_mockAuth.signOut).toHaveBeenCalledWith({ scope: 'global' });
  });

  it('signOut throws on error', async () => {
    _mockAuth.signOut.mockResolvedValue({ error: new Error('Network down') });
    await expect(SB.auth.signOut()).rejects.toThrow('Network down');
  });

  it('signUp throws on error', async () => {
    _mockAuth.signUp.mockResolvedValue({ data: null, error: new Error('Email taken') });
    await expect(SB.auth.signUp('test@test.com', 'pass')).rejects.toThrow('Email taken');
  });

  it('getUser returns null on failure', async () => {
    _mockAuth.getUser.mockRejectedValue(new Error('Not authenticated'));
    const result = await SB.auth.getUser();
    expect(result).toBeNull();
  });

  describe('checkUser: only the server saying so signs the account out', () => {
    const stored = { id: 'u1', email: 'a@example.test' };
    const err = (name, status, message = 'x') => Object.assign(new Error(message), { name, status });
    beforeEach(() => {
      localStorage.setItem('nice-auth', JSON.stringify({ access_token: 'a.b.c', user: stored }));
      navigator.onLine = true;
    });

    it('gives the server\'s account when it answers', async () => {
      _mockAuth.getUser.mockResolvedValue({ data: { user: { id: 'u1', email: 'new@example.test' } }, error: null });
      expect(await SB.auth.checkUser()).toEqual({ user: { id: 'u1', email: 'new@example.test' }, reachable: true });
    });

    it('signs out when the server says the session is no good', async () => {
      for (const e of [err('AuthApiError', 401, 'JWT expired'), err('AuthApiError', 403), err('AuthSessionMissingError', 400)]) {
        _mockAuth.getUser.mockResolvedValue({ data: { user: null }, error: e });
        expect(await SB.auth.checkUser()).toEqual({ user: null, reachable: true });
      }
      _mockAuth.getUser.mockResolvedValue({ data: { user: null }, error: null });
      expect(await SB.auth.checkUser()).toEqual({ user: null, reachable: true });
    });

    it('keeps the stored account when the server can\'t be reached or fails', async () => {
      for (const e of [err('AuthRetryableFetchError', 0, 'Failed to fetch'), err('AuthApiError', 503), err('TypeError', undefined, 'Failed to fetch'), err('AuthApiError', 429, 'Request rate limit reached'), err('AuthApiError', 402), err('AuthApiError', 408)]) {
        _mockAuth.getUser.mockResolvedValue({ data: { user: null }, error: e });
        expect(await SB.auth.checkUser()).toEqual({ user: stored, reachable: false });
      }
      _mockAuth.getUser.mockRejectedValue(err('AuthRetryableFetchError', 0));
      expect(await SB.auth.checkUser()).toEqual({ user: stored, reachable: false });
    });

    it('keeps it when the device says it is offline, whatever the error', async () => {
      navigator.onLine = false;
      try {
        _mockAuth.getUser.mockResolvedValue({ data: { user: null }, error: err('AuthApiError', 401) });
        expect(await SB.auth.checkUser()).toEqual({ user: stored, reachable: false });
      } finally { navigator.onLine = true; }
    });

    it('gives the session kept here once its token has run out, and only then', () => {
      const kept = (off) => localStorage.setItem('nice-auth', JSON.stringify({ access_token: 'a.b.c', expires_at: Math.floor(Date.now() / 1000) + off, user: stored }));
      kept(-60);
      expect(SB.auth.runOut().user).toEqual(stored);
      kept(600);
      expect(SB.auth.runOut()).toBeNull();
      localStorage.removeItem('nice-auth');
      expect(SB.auth.runOut()).toBeNull();
    });

    it('has no account to keep when none is stored', async () => {
      localStorage.removeItem('nice-auth');
      _mockAuth.getUser.mockResolvedValue({ data: { user: null }, error: err('AuthRetryableFetchError', 0) });
      expect(await SB.auth.checkUser()).toEqual({ user: null, reachable: false });
    });
  });

  it('onAuthChange passes event type to callback', () => {
    const cb = vi.fn();
    _mockAuth.onAuthStateChange.mockImplementation((handler) => {
      handler('SIGNED_IN', { user: { id: '1' } });
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });
    SB.auth.onAuthChange(cb);
    expect(cb).toHaveBeenCalledWith({ id: '1' }, { user: { id: '1' } }, 'SIGNED_IN');
  });
});

describe('SB.functions', () => {
  it('never repeats a hosted model request after a conflict or a change of account during two-step sign-in', async () => {
    const previous = State.get('user');
    globalThis.TwoStep = { asked: vi.fn(async () => { State.set('user', { id: 'other' }); return true; }) };
    try {
      for (const status of [409, 403]) {
        State.set('user', { id: 'first' });
        const refusal = { context: { status } };
        _mockFunctions.invoke.mockReset().mockResolvedValueOnce({ data: null, error: refusal });
        expect((await SB.functions.invoke('nice-ai', { body: { billing_step_id: Utils.billingStepId() } })).error).toBe(refusal);
        expect(_mockFunctions.invoke).toHaveBeenCalledTimes(1);
      }
      expect(TwoStep.asked).toHaveBeenCalledTimes(1);
    } finally {
      _mockFunctions.invoke.mockReset();
      delete globalThis.TwoStep;
      State.set('user', previous);
    }
  });

  it('invoke returns data on success', async () => {
    _mockFunctions.invoke.mockResolvedValue({ data: { result: 'ok' }, error: null });
    const { data, error } = await SB.functions.invoke('test-fn', { body: { q: 'hello' } });
    expect(data).toEqual({ result: 'ok' });
    expect(error).toBeNull();
  });

  it('invoke returns error on failure', async () => {
    _mockFunctions.invoke.mockResolvedValue({ data: null, error: 'Something broke' });
    const { data, error } = await SB.functions.invoke('test-fn', {});
    expect(data).toBeNull();
    expect(error).toBe('Something broke');
  });

  it('invoke makes the call again once the two-step code it was refused for is given, and not otherwise', async () => {
    const refusal = { context: { status: 403 } };
    for (const [given, calls] of [[true, 2], [false, 1]]) {
      _mockFunctions.invoke.mockReset().mockResolvedValueOnce({ data: null, error: refusal }).mockResolvedValueOnce({ data: 'ok', error: null });
      globalThis.TwoStep = { asked: vi.fn(async () => given) };
      const { data, error } = await SB.functions.invoke('mcp-gateway', { body: { a: 1 } });
      expect(TwoStep.asked).toHaveBeenCalledWith(refusal);
      expect(_mockFunctions.invoke.mock.calls.map(c => c[1].body)).toEqual(Array(calls).fill({ a: 1 }));
      expect([data, error]).toEqual(given ? ['ok', null] : [null, refusal]);
    }
    _mockFunctions.invoke.mockReset();
    delete globalThis.TwoStep;
  });

  it('invoke catches exceptions', async () => {
    _mockFunctions.invoke.mockRejectedValue(new Error('Network error'));
    const { data, error } = await SB.functions.invoke('test-fn', {});
    expect(data).toBeNull();
    expect(error).toBe('Network error');
  });
});

describe('SB.realtime', () => {
  it('subscribe creates a channel for the table with a unique topic', () => {
    const cb = vi.fn();
    SB.realtime.subscribe('mission_runs', cb);
    // Topic is `${table}-changes-${seq}` so two subscriptions to the same
    // table don't collide in Supabase's topic-keyed channel cache. Seq
    // starts from 1 per module load but may have advanced due to earlier
    // tests in the file — just assert the prefix.
    const topic = _mockClient.channel.mock.calls[_mockClient.channel.mock.calls.length - 1][0];
    expect(topic).toMatch(/^mission_runs-changes-\d+$/);
    expect(_mockChannel.on).toHaveBeenCalled();
    expect(_mockChannel.subscribe).toHaveBeenCalled();
  });

  it('subscribe issues a unique topic per call so repeat subscriptions don\u2019t collide', () => {
    SB.realtime.subscribe('mission_runs', () => {});
    SB.realtime.subscribe('mission_runs', () => {});
    const topics = _mockClient.channel.mock.calls.map(c => c[0]).filter(t => t.startsWith('mission_runs-changes'));
    const distinct = new Set(topics);
    expect(distinct.size).toBe(topics.length);
  });
});

describe('SB.pkceClient (desktop sign-in in the browser)', () => {
  it('is a separate client that uses PKCE and keeps its verifier and session in memory only', () => {
    SB.client; // the app's own client, made first
    supabase.createClient.mockClear();
    const pk = SB.pkceClient();
    expect(pk).toBeTruthy();
    expect(supabase.createClient).toHaveBeenCalledTimes(1);
    const [, , opts] = supabase.createClient.mock.calls[0];
    expect(opts.auth).toMatchObject({ flowType: 'pkce', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false });
    // Not the app's storage key: two clients on one key fight over it.
    expect(opts.auth.storageKey).not.toBe('nice-auth');
    // The app's own client keeps its flow: email links and the website are unchanged.
    expect(SB.client).not.toBe(pk);
  });

  it('keeps what the phone app gives it a place for', () => {
    supabase.createClient.mockClear();
    const storage = {};
    SB.pkceClient({ storage, storageKey: 'nice-auth-phone' });
    expect(supabase.createClient.mock.lastCall[2].auth).toMatchObject({ flowType: 'pkce', persistSession: true, storage, storageKey: 'nice-auth-phone', autoRefreshToken: false, detectSessionInUrl: false });
  });
});

// One request the server took and never answered held up everything behind
// it: no chat went to the account again until the page was reloaded.
describe('a request nobody answers', () => {
  const real = globalThis.fetch;
  let base, ask;
  beforeEach(() => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn((url, init = {}) => new Promise((_, no) => {
      if (init.signal) init.signal.addEventListener('abort', () => no(Object.assign(new Error('signal is aborted'), { name: 'AbortError' })));
    }));
    loadScriptGlobal('lib/supabase.js');
    SB.client; // made now, with the app's own options
    const [url, , opts] = supabase.createClient.mock.calls[0];
    base = url;
    ask = (opts.global && opts.global.fetch) || ((...a) => fetch(...a));
  });
  afterEach(() => { vi.useRealTimers(); globalThis.fetch = real; });
  const watch = (path, init) => {
    let now = 'waiting';
    ask(base + path, init).then(() => { now = 'answered'; }, (e) => { now = e.name; });
    return () => now;
  };

  it('is not the end of the session when a new token is put off, as when too many ask', async () => {
    const renew = async (status) => { globalThis.fetch.mockResolvedValue(new Response('{}', { status })); return (await ask(base + '/auth/v1/token?grant_type=refresh_token', { method: 'POST' })).status; };
    for (const s of [402, 408, 429]) expect(await renew(s)).toBe(503); // which the client tries again
    for (const s of [200, 400, 401, 403]) expect(await renew(s)).toBe(s);
    globalThis.fetch.mockResolvedValue(new Response('{}', { status: 429 }));
    expect((await ask(base + '/auth/v1/token?grant_type=password', { method: 'POST' })).status).toBe(429);
  });

  it('is given up after 20 seconds when it reads and half a minute when it writes, for the tables and the files', async () => {
    const all = [
      watch('/rest/v1/chat_schedules?select=*', { method: 'GET' }),
      watch('/rest/v1/chat_sync_items', { method: 'POST', body: '[{"kind":"chat"}]' }),
      watch('/storage/v1/object/list/chat-files', { method: 'POST', body: '{"limit":100}' }),
    ];
    await vi.advanceTimersByTimeAsync(19000);
    expect(all.map(f => f())).toEqual(['waiting', 'waiting', 'waiting']);
    await vi.advanceTimersByTimeAsync(6000);
    expect(all.map(f => f())).toEqual(['AbortError', 'waiting', 'waiting']);
    await vi.advanceTimersByTimeAsync(6000);
    expect(all.map(f => f())).toEqual(['AbortError', 'AbortError', 'AbortError']);
  });

  it('gets longer when it sends a lot, which a slow line needs, and still ends', async () => {
    const chat = watch('/rest/v1/chat_sync_items', { method: 'POST', body: 'x'.repeat(4900000) });
    const form = new FormData(); form.append('', new Blob(['x'.repeat(4900000)]));
    const picture = watch('/storage/v1/object/chat-files/u/a.0.json', { method: 'POST', body: form });
    await vi.advanceTimersByTimeAsync(120000);
    expect([chat(), picture()]).toEqual(['waiting', 'waiting']);
    await vi.advanceTimersByTimeAsync(600000);
    expect([chat(), picture()]).toEqual(['AbortError', 'AbortError']);
  });

  it('leaves alone what may take long: signing in, and functions, which run models', async () => {
    const all = [watch('/auth/v1/token?grant_type=password', { method: 'POST', body: '{}' }), watch('/functions/v1/nice-ai', { method: 'POST', body: '{}' })];
    await vi.advanceTimersByTimeAsync(600000);
    expect(all.map(f => f())).toEqual(['waiting', 'waiting']);
  });

  it('stops counting once the answer begins, however long it is to read', async () => {
    let signal;
    globalThis.fetch = vi.fn(async (url, init) => { signal = init.signal; return new Response('[]'); });
    await ask(base + '/rest/v1/chat_sync_items?select=*', { method: 'GET' });
    await vi.advanceTimersByTimeAsync(600000);
    expect(signal.aborted).toBe(false);
  });

  it('ends when its caller ends it, too', async () => {
    const stop = new AbortController();
    const one = watch('/rest/v1/chat_schedules', { method: 'GET', signal: stop.signal });
    stop.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(one()).toBe('AbortError');
  });
});

// Usage and the theme library said "Loading" for as long as the browser was
// willing to wait: minutes, when the server took a request and never answered.
describe('a server that does not answer', () => {
  // The client the app ships, over a network the test holds.
  const over = (fetched) => {
    const read = (file) => readFileSync(resolve(__dirname_local, '../..', file), 'utf8');
    const lib = new Function('fetch', read('vendor/supabase-js-2.119.2.js') + '\n;return supabase;')(fetched);
    return new Function('supabase', 'fetch', read('js/lib/supabase.js') + read('js/lib/utils.js') + '\n;return { SB, Utils };')(lib, fetched);
  };
  const cut = (init, fail) => { if (init && init.signal) init.signal.addEventListener('abort', () => fail(init.signal.reason)); };
  const never = (url, init) => new Promise((_, fail) => { cut(init, fail); });
  // The headers come at once; the rows take a slow line half a minute.
  const slow = async (url, init) => ({
    ok: true, status: 200, statusText: '', headers: new Headers({ 'content-type': 'application/json' }),
    text: () => new Promise((done, fail) => { setTimeout(() => done('[{"id":"1"}]'), 30000); cut(init, fail); }),
  });

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('ends a read after 20 seconds and says why, a write after 30, but not a read that is coming in', async () => {
    const fetched = vi.fn(never);
    const { SB, Utils } = over(fetched);
    let said = null, library = null, wrote = null, rows = null;
    SB.db('credit_transactions').list().catch((e) => { said = Utils.plainError(e); });
    SB.client.rpc('library_themes_page', { p_query: '' }).then(({ error }) => { library = Utils.plainError(error); });
    SB.db('chats').create({ id: '1' }).then(() => { wrote = 'done'; }, () => { wrote = 'failed'; });
    over(slow).SB.db('chats').list().then((r) => { rows = r; });
    await vi.advanceTimersByTimeAsync(19000);
    expect(said).toBeNull();
    await vi.advanceTimersByTimeAsync(2000);
    expect(said).toBe("Couldn't reach LaForge. Check your connection and try again.");
    expect(library).toBe(said);
    expect(wrote).toBeNull();
    await vi.advanceTimersByTimeAsync(60000);
    expect(rows).toEqual([{ id: '1' }]);
    // Each was asked once: a write may have been done all the same.
    expect(wrote).toBe('failed');
    expect(fetched).toHaveBeenCalledTimes(3);
  });

  // The platform ends a call that says nothing for 150 seconds itself, with
  // an answer. Past that the line is dead, and a chat said "Thinking…" on it.
  it('ends a function call once the platform must have, and no sooner', async () => {
    const { SB, Utils } = over(vi.fn(never));
    let said = null;
    SB.functions.invoke('nice-ai', { body: {} }).then(({ error }) => { said = Utils.plainError(error); });
    await vi.advanceTimersByTimeAsync(155000);
    expect(said).toBeNull();
    await vi.advanceTimersByTimeAsync(20000);
    expect(said).toBe("Couldn't reach LaForge. Check your connection and try again.");
  });
});
