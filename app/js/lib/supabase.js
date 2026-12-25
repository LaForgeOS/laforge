/* ═══════════════════════════════════════════════════════════════════
   NICE — Supabase Client Wrapper
   Auth, database CRUD, realtime subscriptions.
   Includes retry logic, offline detection, and null-safe client access.
═══════════════════════════════════════════════════════════════════ */

/**
 * @typedef {Object} SBModule
 * @property {function(): object|null} client — Get or lazily create the Supabase client instance
 * @property {function(): boolean} isReady — Returns true if Supabase client is available
 * @property {function(): boolean} isOnline — Returns true if browser reports online status
 * @property {Object} auth — Auth helpers: signUp, signIn, signOut, getUser, getSession, onAuthChange
 * @property {function(string): {list, get, create, update, remove}} db — Returns CRUD helpers for a table
 * @property {Object} realtime — Realtime helpers: subscribe(table, callback), unsubscribe(channel)
 * @property {Object} functions — Edge Function helpers: invoke(name, body), invokeStream(name, body)
 */

const SB = (() => {
  const URL  = 'https://zacllshbgmnwsmliteqx.supabase.co';
  const KEY  = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InphY2xsc2hiZ21ud3NtbGl0ZXF4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQyOTAwOTcsImV4cCI6MjA4OTg2NjA5N30.JzkhFbUMUVByEz1m6j2R4D8bXWMhPO2F0YxIqxYGq28';

  let _client = null;
  let _online = navigator.onLine ?? true;

  // Track online/offline state
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => { _online = true; });
    window.addEventListener('offline', () => { _online = false; });
  }

  // An auth error that says nothing of the session: the server wasn't
  // reached, or failed. Its answers in the 400s (bad or missing session,
  // a user gone) are what count as signed out.
  function _unreachable(err) {
    if (!_online || (typeof navigator !== 'undefined' && navigator.onLine === false)) return true;
    if (!err) return false;
    if (err.name === 'AuthRetryableFetchError') return true;
    const status = Number(err.status);
    if (status >= 500) return true;
    if (status >= 400 && status < 500) return false;
    return typeof Utils !== 'undefined' && Utils.isNetworkError ? Utils.isNetworkError(err) : false;
  }

  // The account of the session kept on this device ('nice-auth'), read
  // as stored: the client's own read refreshes a run-out token first,
  // and gives nothing when it can't.
  function _storedUser() {
    try {
      const v = JSON.parse(localStorage.getItem('nice-auth') || 'null');
      const s = v && (v.currentSession || v);
      return s && s.user && s.user.id ? s.user : null;
    } catch { return null; }
  }

  /* How the client asks for tables and files. A request that was taken and
     never answered would be waited for for minutes, as long as the browser
     itself waits, and all that waits for it with it: a page that says
     "Loading", a round of sync, a switch. A read is given up after 20
     seconds, the rest after half a minute, or later when it sends a lot.
     Only until the answer begins, so a long one still arrives on a slow
     line. Signing in, and functions, which run models, take the time they
     need. */
  const READS = /\/rest\/v1\/rpc\/(?:is_admin|library_themes_(?:page|mine|waiting))$/; // functions that only look something up
  function _fetch(input, init = {}) {
    const url = String(input);
    if (init.signal || !/\/(?:rest|storage)\/v1\//.test(url)) return fetch(input, init);
    const body = init.body;
    const size = typeof body === 'string' ? body.length
      : body && body.values ? [...body.values()].reduce((n, v) => n + (v.size || 0), 0) : 0;
    const read = url.includes('/rest/v1/') && (init.method === 'GET' || READS.test(url));
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), read ? 20000 : 30000 + size / 30); // 30 KB a second
    return fetch(input, { ...init, signal: stop.signal }).catch((err) => {
      // Said as a lost connection (Utils.plainError), under the name the
      // client does not ask again for: three more goes would be over a minute.
      throw stop.signal.aborted ? Object.assign(new Error('Failed to fetch'), { name: 'AbortError' }) : err;
    }).finally(() => clearTimeout(timer));
  }

  function client() {
    if (!_client && typeof supabase !== 'undefined') {
      _client = supabase.createClient(URL, KEY, {
        auth: {
          persistSession: true,
          storageKey: 'nice-auth',
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
        global: { fetch: _fetch },
      });
      // A password-reset link lands the user back in the app with a recovery
      // token in the URL; Supabase parses it and emits PASSWORD_RECOVERY. Surface
      // the update-password form so they can set a new password.
      _client.auth.onAuthStateChange((event) => {
        if (event === 'PASSWORD_RECOVERY' && typeof AuthModal !== 'undefined' && AuthModal.openPasswordReset) {
          AuthModal.openPasswordReset();
        }
      });
    }
    return _client;
  }

  /** A client for one account sign-in in the desktop app's browser
      (DesktopLinks.signIn): PKCE, so the browser hands back a code that is
      worth nothing without the verifier this client keeps, in memory. Its
      own storage key and no saved session, so it never touches the app's
      client; the session it gets is handed to that client. The app's own
      client keeps its flow, so the website and email links are unchanged. */
  function pkceClient() {
    if (typeof supabase === 'undefined') return null;
    return supabase.createClient(URL, KEY, {
      auth: {
        flowType: 'pkce',
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: 'nice-auth-desktop-sign-in',
      },
    });
  }

  /** Run a database call. It once tried three times, but the client
      already tries a failed read four times itself (1 s, 2 s, 4 s apart):
      stacked, a page waited 22 seconds to say a load had failed, and a
      write whose answer was lost could be sent twice. One go, by default. */
  async function _retry(fn, retries = 0, delay = 500) {
    for (let i = 0; i <= retries; i++) {
      try {
        return await fn();
      } catch (err) {
        if (i === retries) throw err;
        // Don't retry if offline
        if (!_online) throw err;
        await new Promise(r => setTimeout(r, delay * Math.pow(2, i)));
      }
    }
  }

  /** Check if client is available */
  function isReady() {
    return !!client();
  }

  /** Check if browser is online */
  function isOnline() {
    return _online;
  }

  /** First-touch referral code (8-hex id prefix) persisted by nice.js
   *  _captureUTM. Read at signup so every signup surface attaches it as
   *  metadata for the handle_new_user_referral trigger. */
  function _capturedRef() {
    try {
      if (typeof Utils === 'undefined' || typeof localStorage === 'undefined') return null;
      const first = JSON.parse(localStorage.getItem(Utils.KEYS.utmFirst) || '{}');
      const ref = first && first.ref;
      return (typeof ref === 'string' && /^[0-9a-f]{8}$/.test(ref)) ? ref : null;
    } catch { return null; }
  }

  /* ── Auth ── */
  const auth = {
    async signUp(email, password, displayName) {
      const c = client();
      if (!c) throw new Error('Supabase not available');
      const meta = { display_name: displayName || email.split('@')[0] };
      // Attach the captured referral code so the handle_new_user_referral
      // trigger can resolve it. Reading it here covers every signup surface.
      const ref = _capturedRef();
      if (ref) meta.ref = ref;
      const { data, error } = await c.auth.signUp({
        email,
        password,
        options: { data: meta }
      });
      if (error) throw error;
      return data;
    },

    async signIn(email, password) {
      const c = client();
      if (!c) throw new Error('Supabase not available');
      const { data, error } = await c.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return data;
    },

    /**
     * Ends this browser's session only, so the account's other devices and
     * nicespaceship.com stay signed in. Pass { scope: 'global' } to end every
     * session on the account (supabase-js signs out globally by default).
     */
    async signOut({ scope = 'local' } = {}) {
      const c = client();
      if (!c) throw new Error('Supabase not available');
      const { error } = await c.auth.signOut({ scope });
      if (error) throw error;
    },

    async getUser() {
      const c = client();
      if (!c) return null;
      try {
        const { data: { user } } = await c.auth.getUser();
        return user;
      } catch {
        return null;
      }
    },

    /**
     * The signed-in account, asked of the server: { user, reachable }.
     * Only the server saying the session is no good (an answer in the 400s,
     * a session gone) signs the account out. When the server can't be
     * asked (offline, or it fails) the account stored on this device
     * stands, with reachable false, even when its token has run out: the
     * client refreshes it once the server answers again.
     */
    async checkUser() {
      const c = client();
      if (!c) return { user: null, reachable: true };
      let error = null;
      try {
        const res = await c.auth.getUser();
        const user = res && res.data && res.data.user;
        if (user) return { user, reachable: true };
        error = res && res.error;
        if (!error) return { user: null, reachable: true };
      } catch (e) { error = e; }
      if (!_unreachable(error)) return { user: null, reachable: true };
      return { user: _storedUser(), reachable: false };
    },

    async getSession() {
      const c = client();
      if (!c) return null;
      try {
        const { data: { session } } = await c.auth.getSession();
        return session;
      } catch {
        return null;
      }
    },

    onAuthChange(callback) {
      const c = client();
      if (!c) return { data: { subscription: { unsubscribe: () => {} } } };
      return c.auth.onAuthStateChange((event, session) => {
        callback(session?.user || null, session, event);
      });
    }
  };

  /* ── Database helpers (with retry + null-safety) ── */
  // The columns the page asks for, of a table that holds more than it may see:
  // a connection's keys stay on the server.
  const COLUMNS = {
    mcp_connections: 'id,user_id,spaceship_id,name,server_url,transport,auth_type,available_tools,enabled_tools,status,last_error,last_error_at,catalog_id,created_at,updated_at',
  };

  function db(table) {
    const columns = COLUMNS[table] || '*';
    return {
      async list(filters = {}) {
        const c = client();
        if (!c) return [];
        return _retry(async () => {
          let q = c.from(table).select(columns);
          // Reserved filter keys
          const reserved = new Set(['orderBy', 'asc', 'limit']);
          // Map userId → user_id for convenience, then apply all other filters as eq()
          const mapped = { ...filters };
          if (mapped.userId) { mapped.user_id = mapped.userId; delete mapped.userId; }
          for (const [key, val] of Object.entries(mapped)) {
            if (reserved.has(key) || val === undefined || val === null) continue;
            q = q.eq(key, val);
          }
          if (filters.orderBy) q = q.order(filters.orderBy, { ascending: filters.asc ?? false });
          if (filters.limit) q = q.limit(filters.limit);
          const { data, error } = await q;
          if (error) throw error;
          return data || [];
        });
      },

      async get(id) {
        const c = client();
        if (!c) return null;
        return _retry(async () => {
          const { data, error } = await c.from(table).select(columns).eq('id', id).single();
          if (error) throw error;
          return data;
        });
      },

      async create(row) {
        const c = client();
        if (!c) return null;
        return _retry(async () => {
          const { data, error } = await c.from(table).insert(row).select(columns).single();
          if (error) throw error;
          return data;
        });
      },

      async update(id, changes) {
        const c = client();
        if (!c) return null;
        return _retry(async () => {
          const { data, error } = await c.from(table).update(changes).eq('id', id).select(columns).single();
          if (error) throw error;
          return data;
        });
      },

      async remove(id) {
        const c = client();
        if (!c) return;
        return _retry(async () => {
          const { error } = await c.from(table).delete().eq('id', id);
          if (error) throw error;
        });
      }
    };
  }

  /* ── Realtime ──
     Supabase realtime v2 caches channels by topic string. Two views both
     calling `.channel('tasks-changes')` get the SAME channel object — the
     second `.on('postgres_changes', ...)` then throws:
       "cannot add `postgres_changes` callbacks for realtime:tasks-changes
        after `subscribe()`"
     which surfaces to the user as "Mission Not Found" because the surrounding
     try-block catches it and shows the empty state.

     Fix: give every subscribe() a unique topic via a monotonically
     incrementing counter. `removeChannel` fully evicts the topic from the
     cache, so there is no leak even across many view re-mounts. The
     `postgres_changes` filter still targets the real `table`, so callbacks
     fire correctly regardless of topic name. */
  let _rtSeq = 0;
  const realtime = {
    subscribe(table, callback) {
      const c = client();
      if (!c) return null;
      const topic = `${table}-changes-${++_rtSeq}`;
      return c
        .channel(topic)
        .on('postgres_changes', { event: '*', schema: 'public', table }, payload => {
          callback(payload);
        })
        .subscribe();
    },

    unsubscribe(channel) {
      const c = client();
      if (c && channel) c.removeChannel(channel);
    }
  };

  /* ── Edge Functions ── */
  const functions = {
    async invoke(name, opts) {
      const c = client();
      if (!c) return { data: null, error: 'Supabase client not available' };
      try {
        const { data, error } = await c.functions.invoke(name, opts);
        if (error) return { data: null, error };
        return { data, error: null };
      } catch (err) {
        return { data: null, error: err.message || 'Edge function call failed' };
      }
    },

    /** Stream an Edge Function response. Returns a ReadableStream of SSE text chunks. */
    async invokeStream(name, body) {
      const c = client();
      if (!c) throw new Error('Supabase client not available');
      const session = (await c.auth.getSession())?.data?.session;
      const headers = {
        'Content-Type': 'application/json',
        'apikey': KEY,
      };
      if (session?.access_token) headers['Authorization'] = 'Bearer ' + session.access_token;
      const res = await fetch(URL + '/functions/v1/' + name, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error('Edge function error: ' + res.status);
      return res.body;
    }
  };

  return { get client() { return client(); }, auth, db, realtime, functions, isReady, isOnline, pkceClient, _url: URL, _key: KEY };
})();
