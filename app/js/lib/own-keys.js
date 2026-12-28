/* ═══════════════════════════════════════════════════════════════════
   NICE — OwnKeys (SSOT)
   Models on the user's own API keys, in the desktop app. The keys stay in
   the desktop app's main process (desktop/llm-host.js, reached through
   window.NiceDesktop.llm); the page learns only which providers have a key
   and what their models are.

   Ids are 'byo:<provider>:<model>'. Code offers every own-key model in its
   model menu. Space and the prompt panel's model menu offer the ones the
   user switches on under "From your keys and servers" on the Models page, kept in
   Utils.KEYS.ownModels on this computer only, like the keys. A server's
   models start switched on when it is added (addEndpoint); a key's start off.

   Keys are added and removed on the Models page: in a model's card or
   under Models › Keys (saveKey, removeKey; openKeys goes there).
   Changes (a key saved or removed, the models loaded, a model switched on
   or off) fire OwnKeys.EVENT on document.
═══════════════════════════════════════════════════════════════════ */

const OwnKeys = (() => {
  const PREFIX = 'byo:';
  const EVENT = 'nice:own-keys';
  const _esc = (s) => Utils.esc(s);
  const _attr = (s) => Utils.escAttr(s);

  let _groups = new Map();      // provider id → { label, models: [{ id, label }], error, total? (listed, when more than kept), capped? (cut, total not known) }
  // The most models the desktop app keeps of a server's list
  // (desktop/llm-host.js MAX_CUSTOM_MODELS).
  const SERVER_MAX_MODELS = 1000;
  let _checked = false;         // a load has finished (or failed): the lists can be believed
  let _load = null;             // the load in flight, or the last one finished
  let _busy = null;             // while a load is in flight: { again }, the lists a retry asks for (null: every list)
  let _pending = new Set();     // the providers whose lists the load in flight has asked for and not had back
  let _failedAt = new Map();    // provider id → when its list last failed to load
  let _providers = [];          // [{ id, label, hasKey, custom?, base?, keyed? }] as last read

  const _llm = () => (typeof window !== 'undefined' && window.NiceDesktop && window.NiceDesktop.llm) || null;
  const available = () => !!_llm();
  const isOwnKey = (id) => typeof id === 'string' && id.startsWith(PREFIX);
  const idFor = (provider, model) => PREFIX + provider + ':' + model;

  /** { provider, model } for an own-key id, or null. */
  function parse(id) {
    if (!isOwnKey(id)) return null;
    const rest = id.slice(PREFIX.length);
    const at = rest.indexOf(':');
    if (at <= 0 || at === rest.length - 1) return null;
    return { provider: rest.slice(0, at), model: rest.slice(at + 1) };
  }

  /* Whether an own-key model searches the web with its provider's own tool
     (desktop/llm-host.js searchKind, which decides; this mirrors it for the
     page): Claude, Gemini, OpenAI, xAI, DeepSeek, and GPT-OSS on Groq. */
  function canSearch(id) {
    const m = parse(id);
    if (!m) return false;
    if (m.provider === 'groq') return /gpt-oss/.test(m.model);
    return ['anthropic', 'google', 'openai', 'xai', 'deepseek'].includes(m.provider);
  }

  function _emit(kind) {
    if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent(EVENT, { detail: { kind } }));
  }

  /** The provider groups as last loaded: Map of provider id → { label, models, error }. */
  const groups = () => _groups;

  /* The models of every provider the user has a key for. A provider whose
     list does not load keeps its group with no models and the error (its
     key may have been revoked; Models › Keys shows it). A failed read of the
     providers is not cached: the next call tries again.

     Nor is a list that failed kept for good: a server started after the
     app, or a key read before the network was up, would stay broken until
     the app was restarted. The next call after RETRY_MS asks for the failed
     lists again (the ones that loaded are kept), and one try serves every
     caller meanwhile: views call load() from the event it fires, so an
     unpaced retry would never stop. Each list keeps its own time: a try
     for one key's list (ready()) does not put off another's. load(true)
     reads every list again now (a key saved or removed, Refresh on
     Models › Keys).

     Each list goes in as it arrives, with an event: the providers as soon
     as the desktop app names them, then every list at its own pace. One
     server that does not answer (a box on a network this computer has
     left) holds back only its own models, not every other key's and
     server's until it gives up. A list read again keeps what it had until
     the new one is in, so the menus do not lose a model in use meanwhile.
     checked() turns true only once every list has answered or failed. */
  const RETRY_MS = 10000;
  const load = (force) => _read(force, null);

  /** Whether a provider's list is being read now and has not come back. */
  const reading = (provider) => !!_busy && _pending.has(provider);

  // `only`: on a paced retry, the one failed provider to ask again (ready()).
  function _read(force, only) {
    const llm = _llm();
    if (!llm) return Promise.resolve(_groups);
    let again = null;   // a retry: the failed lists to ask for again
    if (_load && !force) {
      if (_busy) {
        // The try in flight serves this caller too, unless it is a retry
        // that leaves this caller's provider out: that one's turn is next.
        if (!only || !_busy.again || _busy.again.has(only)) return _load;
        return _load.then(() => _read(false, only));
      }
      const now = Date.now();
      again = new Set([..._groups].filter(([id, g]) => g.error && (!only || id === only) && now - (_failedAt.get(id) || 0) >= RETRY_MS).map(([id]) => id));
      if (!again.size) return _load;
    }
    let listed;   // settles once the providers are known: provider id → its list being read
    const lists = new Promise((r) => { listed = r; });
    const run = (async () => {
      let providers = [];
      try { providers = await llm.providers(); }
      catch {
        listed(null);
        if (_load === run) { _load = null; _busy = null; }
        // Checked, and found nothing: a model set to a key says so.
        _checked = true;
        _emit('models');
        return _groups;
      }
      // A newer read took over: the lists are its to write.
      if (_load !== run) { listed(new Map()); return _groups; }
      const keyed = providers.filter(p => p.hasKey);
      // A retry asks only for the lists that failed.
      const ask = keyed.filter(p => !(again && !again.has(p.id) && _groups.has(p.id)));
      // What each provider had stays until its new list is in; a key or
      // server that is gone leaves at once.
      const next = new Map(keyed.filter(p => _groups.has(p.id)).map(p => [p.id, { ..._groups.get(p.id), label: p.label }]));
      // In the provider order the desktop app lists them.
      const put = () => { _groups = new Map(keyed.filter(p => next.has(p.id)).map(p => [p.id, next.get(p.id)])); };
      _providers = providers.map(p => (p.custom
        ? { id: p.id, label: p.label, hasKey: true, custom: true, base: String(p.base || ''), keyed: !!p.keyed }
        : { id: p.id, label: p.label, hasKey: !!p.hasKey }));
      put();
      _pending = new Set(ask.map(p => p.id));
      let left = ask.length;
      const reads = new Map(ask.map(p => [p.id, (async () => {
        let g;
        // total: how many the server listed, when it is more than are kept.
        // An older desktop app gives the list alone: a server's that is as
        // long as the most it keeps was likely cut, by how much not known.
        try {
          const r = await llm.models(p.id, { withTotal: true });
          const models = Array.isArray(r) ? r : ((r && r.models) || []);
          const total = r && !Array.isArray(r) && Number(r.total) > models.length ? Number(r.total) : null;
          const capped = Array.isArray(r) && p.custom && models.length >= SERVER_MAX_MODELS;
          g = { label: p.label, models, error: null, ...(total ? { total } : {}), ...(capped ? { capped: true } : {}) };
        }
        catch (e) { g = { label: p.label, models: [], error: (e && e.message) || 'Could not list models.' }; }
        if (_load !== run) return;
        next.set(p.id, g);
        put();
        _pending.delete(p.id);
        // The last one's event is the end's, below.
        if (--left) _emit('models');
      })()]));
      listed(reads);
      // With nothing to read, the end's event below says it all.
      if (left) _emit('models');
      await Promise.all(reads.values());
      if (_load !== run) return _groups;
      // Counted from when this run ends; a failed list it did not ask for keeps its time.
      const now = Date.now();
      _failedAt = new Map([..._groups].filter(([, g]) => g.error).map(([id]) => [id, again && !again.has(id) && _failedAt.has(id) ? _failedAt.get(id) : now]));
      _busy = null;
      _checked = true;
      _emit('models');
      return _groups;
    })();
    run.lists = lists;
    _load = run;
    _busy = { again };
    return run;
  }

  /* Back when one provider's own list is in (or at once when it has none
     to read: no key, or a key or server just removed), from this read or
     from whichever takes over from it. The other lists go on arriving
     behind it. */
  async function _listOf(run, provider) {
    for (;;) {
      const reads = await run.lists;
      if (reads) await reads.get(provider); else await run;
      // A newer read took over before this one wrote: its list is the one to wait for.
      if (_load === run || !_load) return _groups;
      run = _load;
    }
  }

  /* Reads every list again, and is back as soon as this provider's is in:
     saving a key or pressing Refresh does not wait on some other server
     that is slow to answer. */
  const _reload = (provider) => (_llm() ? _listOf(_read(true, null), provider) : Promise.resolve(_groups));

  /** Every own-key model: [{ id, label, provider, providerLabel }]. */
  function models() {
    return [..._groups].flatMap(([p, g]) => g.models.map(m => ({ id: idFor(p, m.id), label: m.label || m.id, provider: p, providerLabel: g.label })));
  }

  function _find(id) {
    const p = parse(id);
    const g = p && _groups.get(p.provider);
    const m = g && g.models.find(x => x.id === p.model);
    return { p, g, m };
  }

  /** "GPT-5" for byo:openai:gpt-5, from the loaded list, else the model id. */
  function label(id) {
    const { p, m } = _find(id);
    return (m && (m.label || m.id)) || (p ? p.model : String(id));
  }

  /** Whether a provider id is a server the user added (Ollama, LM Studio, any OpenAI-compatible address). */
  const isCustom = (provider) => _providers.some(x => x.id === provider && x.custom);

  /* Whether an added server is on this computer or the user's own network
     (the addresses desktop/llm-host.js takes over plain http). */
  function _location(provider, providers = _providers) {
    const x = providers.find(p => p.id === provider && p.custom);
    if (!x) return null;
    let h;
    try {
      const url = new URL(x.base);
      if (!/^https?:$/.test(url.protocol)) return null;
      h = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    } catch { return null; }
    if (h === 'localhost' || h.endsWith('.localhost') || h === '::1') return 'device';
    if (/\.(local|lan|home\.arpa)$/.test(h) || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h)) return 'network';
    // A plain machine name with no dot (gpu-box).
    if (/^[a-z0-9_-]+$/.test(h)) return 'network';
    const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
    if (!v4) return null;
    const a = Number(v4[1]), b = Number(v4[2]);
    if (a === 127) return 'device';
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) ? 'network' : null;
  }

  const isLocal = provider => !!_location(provider);
  const localLocation = id => _location(parse(id)?.provider);

  /** 'Your server' for a model on a server the user added, else 'Your own key'. */
  function payNote(id) {
    const p = parse(id);
    return p && isCustom(p.provider) ? 'Your server' : 'Your own key';
  }

  /** "OpenAI (your key)", or "Ollama (your server)". */
  function providerLabel(id) {
    const { p, g } = _find(id);
    if (!p) return '';
    return (g ? g.label : p.provider) + (isCustom(p.provider) ? ' (your server)' : ' (your key)');
  }

  /* ── Switched on for Space, chat and agents ── */

  function _readOn() {
    try {
      const saved = JSON.parse(localStorage.getItem(Utils.KEYS.ownModels) || '[]');
      return Array.isArray(saved) ? saved.filter(isOwnKey) : [];
    } catch { return []; }
  }

  const isOn = (id) => _readOn().includes(id);

  function setOn(id, on) {
    if (!isOwnKey(id)) return;
    const now = _readOn().filter(x => x !== id);
    if (on) now.push(id);
    try { localStorage.setItem(Utils.KEYS.ownModels, JSON.stringify(now)); } catch { /* storage blocked */ }
    _emit('switched');
  }

  /* A server's models come on for the chat when it is added, so the user
     can pick one there at once. Only then: a list read again (Refresh, the
     app opening) switches nothing, and a model switched off stays off. A
     server that lists a great many (a cloud router) brings the first
     ON_AT_ADD, A to Z as the desktop app sorts them; the rest wait on the
     Models page. One write and one event for them all. */
  const ON_AT_ADD = 20;
  function _switchOnAdded(provider, list) {
    const ids = (Array.isArray(list) ? list : []).slice(0, ON_AT_ADD)
      .map(m => m && typeof m.id === 'string' && m.id ? idFor(provider, m.id) : null).filter(Boolean);
    if (!ids.length) return 0;
    const was = _readOn();
    const now = [...was, ...ids.filter(id => !was.includes(id))];
    try { localStorage.setItem(Utils.KEYS.ownModels, JSON.stringify(now)); } catch { return 0; }
    _emit('switched');
    return ids.length;
  }

  /** The switched-on models that can run now: their provider has a key and lists them. In switch-on order. */
  function switchedOn() {
    if (!available()) return [];
    const listed = new Set(models().map(m => m.id));
    return _readOn().filter(id => listed.has(id));
  }

  /* ── Paid with the user's own key ──
     A LaForge model can run on its maker's API with the user's key
     instead of tokens: the same model (ModelCatalog.ownTwin), billed by the
     maker. The choice is per model, on this computer only (Utils.KEYS
     .payWith: { [catalog id]: 'key' }; no entry is tokens). */

  function _readPay() {
    try {
      const saved = JSON.parse(localStorage.getItem(Utils.KEYS.payWith) || '{}');
      return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
    } catch { return {}; }
  }

  /** 'key' or 'tokens': what the user chose for a catalog model. */
  const payWith = (id) => (_readPay()[id] === 'key' ? 'key' : 'tokens');

  function setPayWith(id, how) {
    const now = _readPay();
    if (how === 'key') now[id] = 'key'; else delete now[id];
    try { localStorage.setItem(Utils.KEYS.payWith, JSON.stringify(now)); } catch { /* storage blocked */ }
    _emit('pay');
  }

  /** The own-key id of a catalog model's twin, when the user's key for its maker lists it; else null. */
  function twin(id) {
    if (!available() || typeof ModelCatalog === 'undefined' || !ModelCatalog.ownTwin) return null;
    const t = ModelCatalog.ownTwin(id);
    const g = t && _groups.get(t.provider);
    return g && g.models.some(m => m.id === t.model) ? idFor(t.provider, t.model) : null;
  }

  /** The maker's name for a catalog model's twin ("Anthropic"), whether or not there is a key. */
  function twinMaker(id) {
    const t = typeof ModelCatalog !== 'undefined' && ModelCatalog.ownTwin ? ModelCatalog.ownTwin(id) : null;
    return t ? ((ModelCatalog.OWN_KEY_PROVIDERS && ModelCatalog.OWN_KEY_PROVIDERS[t.provider]) || t.provider) : '';
  }

  /* The model a request goes to: the twin on the user's key when they pay
     with it and the key lists it, else the id as given. Synchronous, on
     the key lists as loaded (ready() waits for them). */
  function resolve(id) {
    if (isOwnKey(id) || payWith(id) !== 'key') return id;
    return twin(id) || id;
  }

  /* Set to the key, in the desktop app, but the key can't take it now (it
     was removed, its list didn't load, or no longer lists the model). Such
     a model never falls back to tokens the user chose not to spend: the
     request fails and says why (unavailable), and the card shows it. */
  const blocked = (id) => available() && !isOwnKey(id) && payWith(id) === 'key' && !twin(id);

  /** Whether the key lists have been read at least once, so blocked() means it. */
  const checked = () => _checked;

  /** Why a model set to the key can't run on it, in words. */
  function unavailable(id) {
    const maker = twinMaker(id) || 'provider';
    const g = typeof ModelCatalog !== 'undefined' && ModelCatalog.ownTwin && ModelCatalog.ownTwin(id) ? _groups.get(ModelCatalog.ownTwin(id).provider) : null;
    const why = !g ? `there is no ${maker} key on this computer` : g.error ? `your ${maker} key's models didn't load (${g.error})` : `your ${maker} key doesn't list this model`;
    return `This model is set to pay with your own ${maker} key, but ${why}. Check Models › Keys, or switch it to LaForge credit on its card.`;
  }

  /* Waits for the key lists, so resolve() sees them, when a choice could
     depend on them. A list that failed is asked for again here too (paced,
     as in load), but only this model's own: a request does not start a
     try on some other server that is slow to say it is down, nor wait on
     one. If a try for another key's list is in flight, this one's follows
     it. */
  function ready(id) {
    if (!available() || payWith(id) !== 'key') return Promise.resolve(_groups);
    const t = typeof ModelCatalog !== 'undefined' && ModelCatalog.ownTwin ? ModelCatalog.ownTwin(id) : null;
    const g = t && _groups.get(t.provider);
    const failed = !!(g && g.error);
    // Nothing read yet, or the desktop app did not answer last time: every
    // list is read now, and this model waits for its own as below.
    if (!_load) _read(false, null);
    if (t && _busy) {
      // A read that asks for this model's maker (every list, or a retry
      // with it among others): this model waits for that list alone,
      // however long some other server takes to answer. A retry of it
      // alone is itself the wait, and one try serves every request.
      if (!_busy.again || _busy.again.has(t.provider)) return _busy.again && _busy.again.size === 1 ? _load : _listOf(_load, t.provider);
      // A retry of other lists has nothing to say about this one.
      if (!failed) return Promise.resolve(_groups);
    }
    return failed ? _read(false, t.provider) : _load;
  }

  /* The desktop app streams replies and takes effort levels for these
     makers' models (desktop/llm-host.js STREAMS); an older desktop app
     (no chatStream) does neither. */
  const EFFORT_PROVIDERS = ['anthropic', 'openai', 'google'];
  const canStream = () => { const llm = _llm(); return !!(llm && typeof llm.chatStream === 'function'); };
  /* The twin a LaForge model set to the key runs on, known from the catalog
     before the key's model lists load (so the Effort menu is there on first
     paint); once they have loaded, only if the key lists it. */
  function _keyTwin(id) {
    if (isOwnKey(id) || payWith(id) !== 'key' || typeof ModelCatalog === 'undefined' || !ModelCatalog.ownTwin) return null;
    const t = ModelCatalog.ownTwin(id);
    if (!t || (_checked && !twin(id))) return null;
    return t;
  }
  /** Whether a model on a key takes effort levels: a LaForge model's twin, on one of those makers, in a desktop app that streams. */
  function effortOnKey(id) {
    if (!canStream()) return false;
    const t = _keyTwin(id);
    return !!t && EFFORT_PROVIDERS.includes(t.provider);
  }

  /* Upstream models that take OpenAI's top level, "xhigh" (the app's Max;
     desktop/llm-host.js sends it on a streamed reply). Their model pages
     list it (checked 2026-12-04); GPT-6.2 Sol and Astra's pages list no
     levels, so they stop at High until it's confirmed. LaForge's token
     prices have no OpenAI Max (TokenConfig), so this is for the key only. */
  const MAX_ON_KEY = new Set(['openai:gpt-6-luna', 'openai:gpt-6.1-terra']);
  /** Whether a model on the key offers Max beyond its token levels. */
  function maxOnKey(id) {
    if (!effortOnKey(id)) return false;
    const t = _keyTwin(id);
    return MAX_ON_KEY.has(t.provider + ':' + t.model);
  }

  function _stopped(body, text = '') {
    return { content: text ? [{ type: 'text', text }] : [], stop_reason: 'end_turn', usage: { input_tokens: 0, output_tokens: 0 }, model: body.model, stopped: true };
  }

  // Share slots across local servers and models in this window. A queued
  // request has no host stream id and Stop must never send it to the server.
  async function _schedule(llm, body, shouldStop, send) {
    if (typeof ComputeControls === 'undefined' || !ComputeControls.localQueue) return send();
    const provider = parse(body.model)?.provider;
    let location = _location(provider);
    // A saved chat can run before the model lists arrive. Read only local
    // endpoint metadata for a custom id, without asking any server for models.
    if (/^c[a-z0-9]{8}$/.test(provider) && !isCustom(provider) && llm.providers) {
      location = _location(provider, await llm.providers());
    }
    if (!location) return send();
    const active = typeof shouldStop === 'function' ? () => !shouldStop() : null;
    try {
      return await ComputeControls.localQueue.submit({ active }, send);
    } catch (e) {
      if (e?.name === 'AbortError' && active && !active()) return _stopped(body);
      throw e;
    }
  }

  let _streamSeq = 0;
  /* A streamed reply from the desktop app: onDelta gets the whole text so
     far as pieces arrive. shouldStop is checked on a timer (a long think
     can be quiet) and stops the request in the desktop app; the text that
     arrived comes back as the reply, as nice-ai's streamed path keeps it.
     A stream that breaks rejects (ECUTOFF), never a finished reply. */
  async function chatStream(body, { onDelta, shouldStop } = {}) {
    const llm = _llm();
    if (!llm || typeof llm.chatStream !== 'function') return chat(body, { shouldStop });
    return _schedule(llm, body, shouldStop, () => _stream(llm, body, onDelta, shouldStop));
  }

  async function _stream(llm, body, onDelta, shouldStop) {
    const id = 'k' + Date.now().toString(36) + '-' + (++_streamSeq);
    let text = '', stopping = false;
    const timer = typeof shouldStop === 'function' ? setInterval(() => {
      if (!stopping && shouldStop()) { stopping = true; Promise.resolve(llm.stop(id)).catch(() => {}); }
    }, 200) : null;
    try {
      return await llm.chatStream(id, body, (piece) => {
        if (stopping) return;
        text += piece;
        if (onDelta) onDelta(text);
      });
    } catch (e) {
      if (stopping && e && e.code === 'ESTOPPED') {
        return _stopped(body, text);
      }
      throw e;
    } finally {
      if (timer) clearInterval(timer);
    }
  }

  /** A nice-ai-shaped request ({ model: 'byo:…', messages, … }) answered by the desktop app. Rejects with { code, message }. */
  function chat(body, { shouldStop } = {}) {
    const llm = _llm();
    if (!llm) return Promise.reject({ code: 'ENODESKTOP', message: 'Models on your own key run in the LaForge desktop app.' });
    return _schedule(llm, body, shouldStop, () => llm.chat(body));
  }

  /* ── Keys: added and removed on the Models page ──
     A key is pasted into a model's card ("Pay with" → My <maker> key) or
     into Models › Keys. The page holds it only in the field while it is
     typed: saveKey hands it to the desktop app, which checks it with the
     provider and keeps it encrypted, and the caller clears the field. It
     is never stored, logged or put in an event here. */

  const KEYS_ROUTE = '#/models?show=keys';

  /** The providers the desktop app supports, as last read: [{ id, label, hasKey }]. */
  const providerList = () => _providers.slice();

  /** Checks and saves a key for a provider (one key serves all its models). Rejects with { code, message }. */
  async function saveKey(provider, key) {
    const llm = _llm();
    if (!llm) throw { code: 'ENODESKTOP', message: 'Keys are kept in the LaForge desktop app.' };
    const k = typeof key === 'string' ? key.trim() : '';
    if (!k) throw { code: 'EINVAL', message: 'Paste a key first.' };
    await llm.setKey(provider, k);
    _emit('keys');
    await _reload(provider);
  }

  /* Adds a server that speaks OpenAI's chat API: one on this computer
     (Ollama, LM Studio, llama.cpp), on the user's network, or in the cloud.
     The desktop app checks it by listing its models and keeps the key, if
     there is one, as it keeps the others. Its models are switched on for
     the chat (_switchOnAdded); the answer's `on` says how many. Rejects
     with { code, message }. */
  async function addEndpoint({ label, base, key } = {}) {
    const llm = _llm();
    if (!llm || typeof llm.addEndpoint !== 'function') throw { code: 'ENODESKTOP', message: 'Update the LaForge desktop app to add your own servers.' };
    if (!String(base || '').trim()) throw { code: 'EINVAL', message: 'Enter the server\'s address first.' };
    const out = await llm.addEndpoint({ label: String(label || '').trim(), base: String(base).trim(), key: typeof key === 'string' ? key.trim() : '' });
    const on = out && out.id ? _switchOnAdded(out.id, out.models) : 0;
    _emit('keys');
    await _reload(out && out.id);
    return out ? { ...out, on } : out;
  }

  /** Whether this desktop app can add servers. */
  const canAddEndpoints = () => { const llm = _llm(); return !!(llm && typeof llm.addEndpoint === 'function'); };

  async function removeKey(provider) {
    const llm = _llm();
    if (!llm) return;
    try { await llm.clearKey(provider); }
    finally { _emit('keys'); await _reload(provider); }
  }

  /** Opens Models › Keys, where keys are added and removed. */
  function openKeys() {
    if (typeof location !== 'undefined') location.hash = KEYS_ROUTE;
  }

  function _reset() {
    _groups = new Map();
    _providers = [];
    _checked = false;
    _load = null;
    _busy = null;
    _pending = new Set();
    _failedAt = new Map();
  }

  // A model paid with a key shows that key's price and menus from the
  // start: the lists load once the app has, rather than on first use. So
  // do the user's own models switched on for the chat: until the lists are
  // read the chat's menu has none of them, and a new chat would go to the
  // default model instead of the one picked last.
  if (typeof document !== 'undefined' && available() && (Object.keys(_readPay()).length || _readOn().length)) {
    const start = () => load();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else setTimeout(start, 0);
  }

  return {
    EVENT, PREFIX, available, isOwnKey, idFor, parse, canSearch, load, reload: _reload, reading, groups, models, label, providerLabel,
    isOn, setOn, switchedOn, chat, openKeys, saveKey, removeKey, providerList, KEYS_ROUTE,
    isCustom, isLocal, localLocation, addEndpoint, canAddEndpoints, payNote, ON_AT_ADD, SERVER_MAX_MODELS,
    payWith, setPayWith, twin, twinMaker, resolve, ready, blocked, unavailable, checked,
    canStream, effortOnKey, maxOnKey, chatStream,
    _test: { reset: _reset },
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OwnKeys;
