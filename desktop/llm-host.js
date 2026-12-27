/**
 * NICE Desktop — your own API keys
 *
 * Keeps the API keys the user adds for model providers and makes model
 * calls with them from the main process, so a key never reaches the page:
 * the page sees only which providers have one. Keys are encrypted with
 * Electron's safeStorage (the macOS Keychain, Windows DPAPI, or the Linux
 * secret store) and written to a file only the user can read. Without a
 * real store nothing is saved: on Linux with no keyring, safeStorage
 * reports itself available but uses a password built into Chromium
 * ('basic_text'), which is refused here.
 *
 * Requests and replies use nice-ai's shape, so AgentExecutor treats a call
 * on the user's key like one through NICE:
 *   in:  { model: 'byo:<provider>:<model>', messages: [{ role, content }],
 *          tools?: [{ name, description, parameters }], temperature?, max_tokens? }
 *        content is a string or parts: text, tool_use, tool_result, image_url
 *   out: { content: [text | tool_use parts], stop_reason, usage, model }
 *
 * effort: 'low' | 'medium' | 'high' | 'max' asks Anthropic, OpenAI and Google
 * models to think that hard, with the value each provider takes for it
 * (nice-ai's _shared/effort.ts). Max runs only on a streamed reply, as on
 * nice-ai; a reply that isn't streamed runs it as High.
 *
 * chatStream(body, { onText, signal }) answers the same request with the
 * reply's text handed over as it is written (Anthropic, OpenAI and Google;
 * a reply with tools or a web search comes whole). A stream that breaks,
 * or ends without its provider's finish, is an error (ECUTOFF), never a
 * finished reply; a stop (signal) is ESTOPPED. A request Claude declines
 * (stop_reason "refusal") is an error too (EREFUSED), whole or streamed.
 *
 * Custom endpoints: any server that speaks OpenAI's chat API, on this
 * computer (Ollama, LM Studio, llama.cpp), on the user's network, or in the
 * cloud (OpenRouter, Together, a company's own gateway). addEndpoint saves
 * its name and address in endpoints.json beside the keys file, and its key,
 * when it has one, in the key store under the endpoint's id. Its models are
 * 'byo:<endpoint id>:<model>' and are called like OpenAI's, streamed. Plain
 * http is taken only for this computer and the user's own network (private
 * addresses, plain machine names, .local names), so a key never crosses
 * the internet unencrypted.
 *
 * web_search: true (with no tools) has the model search the web with its
 * provider's own tool, as nice-ai does for NICE's models, on the user's
 * key and bill; the reply then also carries citations: [{ url, title }],
 * Gemini's search_suggestions, and web_search: { note } when it couldn't.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ANTHROPIC_VERSION = '2023-06-01';
const TIMEOUT_MS = 5 * 60 * 1000;
// A streamed reply at Max can think for a long time before it writes.
const STREAM_TIMEOUT_MS = 15 * 60 * 1000;
const LEVELS = ['low', 'medium', 'high', 'max'];

/* A level as the provider names it, or null to send none: Anthropic takes
   the app's names; OpenAI calls Max "xhigh"; Gemini's levels are capitals
   and it has none above High. Other providers get none. */
function _effortValue(provider, level) {
  if (!LEVELS.includes(level)) return null;
  if (provider === 'anthropic') return level;
  if (provider === 'openai') return level === 'max' ? 'xhigh' : level;
  if (provider === 'google') return level === 'max' ? null : level.toUpperCase();
  return null;
}
// Max needs a streamed reply (it can think past a whole reply's time limit).
const _level = (body, streamed) => (body.effort === 'max' && !streamed ? 'high' : body.effort);
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const MAX_MODELS = 300;
// A server the user added may be a router that lists several hundred models
// under their makers' names; cut at 300 by name, the makers late in the
// alphabet never showed. Still a brake on a list that never ends.
const MAX_CUSTOM_MODELS = 1000;

// OpenAI-compatible providers differ in base URL and in which listed
// models can chat.
const PROVIDERS = {
  // sees(model): whether the model takes images. A model that doesn't gets
  // a line of text in place of each image (a screenshot, an attachment).
  anthropic: { label: 'Anthropic', kind: 'anthropic', base: 'https://api.anthropic.com/v1', sees: (id) => !/^claude-(2|instant)/.test(id) },
  openai: {
    label: 'OpenAI', kind: 'openai', base: 'https://api.openai.com/v1',
    // Pro, Codex and deep-research models answer only on the Responses API.
    chatModel: (id) => /^(gpt-|o\d|chatgpt-)/.test(id) && !/(audio|realtime|transcribe|tts|image|search|instruct|embedding|codex|deep-research|-pro\b)/.test(id),
    newParams: true,
    sees: (id) => !/^(gpt-3\.5|o1-mini|o3-mini)/.test(id),
  },
  google: { label: 'Google Gemini', kind: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta', sees: () => true },
  xai: { label: 'xAI', kind: 'openai', base: 'https://api.x.ai/v1', chatModel: (id) => !/(image|imagine|embed)/.test(id), sees: (id) => /(vision|grok-4)/.test(id) },
  groq: { label: 'Groq', kind: 'openai', base: 'https://api.groq.com/openai/v1', chatModel: (id) => !/(whisper|tts|guard|playai)/.test(id), sees: (id) => /(llama-4|vision)/.test(id) },
  // The older reasoner's thinking has rules of its own for tool calls across
  // steps, which this does not handle. The others get theirs back (_kept).
  deepseek: { label: 'DeepSeek', kind: 'openai', base: 'https://api.deepseek.com', keepsReasoning: true, chatModel: (id) => !/reasoner/.test(id), sees: () => false },
  // The addresses nice-ai and model-watch call. Kimi takes only its
  // default temperature, so none is sent.
  moonshot: {
    label: 'Moonshot (Kimi)', kind: 'openai', base: 'https://api.moonshot.ai/v1', noTemperature: true, keepsReasoning: true,
    chatModel: (id) => !/thinking/.test(id), sees: (id) => /vision/.test(id),
  },
  // NVIDIA's catalog lists embedding, reranking, safety, speech, code
  // completion and image models beside the chat ones, and keeps retired
  // models listed; only chat models are offered. Its model list needs no
  // key, so a key is checked with a one-token reply instead (checkByChat).
  nvidia: {
    label: 'NVIDIA', kind: 'openai', base: 'https://integrate.api.nvidia.com/v1', checkByChat: true,
    chatModel: (id) => !/(embed|rerank|retriev|guard|safety|reward|clip|parakeet|whisper|canary|tts|asr|riva|ocr|deplot|kosmos|fuyu|neva|paligemma|grounding|bge|e5-|nv-ingest|flux|stable-diffusion|sdxl|audio|starcoder|gliner|detector|calibration)/i.test(id),
    sees: (id) => /(vision|-vl\b|-vl-)/i.test(id),
  },
};

class LlmHostError extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code;
    if (status) this.status = status;
  }
}

// Each entry knows its own id (effort and the tool rules depend on it).
for (const [id, p] of Object.entries(PROVIDERS)) p.id = id;

const fail = (code, message, status) => { throw new LlmHostError(code, message, status); };

function _provider(id, endpoints) {
  if (typeof id === 'string' && Object.prototype.hasOwnProperty.call(PROVIDERS, id)) return PROVIDERS[id];
  const ep = endpoints && endpoints.get(id);
  if (ep) return ep;
  fail('EINVAL', 'Unknown provider: ' + String(id));
}

/* ── Custom endpoints ──────────────────────────────────────────────── */

const MAX_ENDPOINTS = 20;
const ENDPOINT_ID = /^c[a-z0-9]{8}$/;

/* Whether a host is this computer or a private network address, where
   plain http is acceptable: localhost, loopback, RFC 1918, link-local,
   unique local IPv6, .local / .lan / .home.arpa names, and a plain machine
   name with no dot (gpu-box), which a home or office network gives out
   and the public internet doesn't. */
function _isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.home.arpa')) return true;
  if (/^[a-z0-9_-]+$/.test(h)) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  return h === '::1' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h);
}

/* The address as it is called: http(s), no user name or password, no query
   or fragment, no trailing slash. An address with no path gets /v1, where
   Ollama, LM Studio, llama.cpp and vLLM serve OpenAI's API. */
function normalizeBase(input) {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw || raw.length > 500) fail('EINVAL', 'Enter the server\'s address, like http://localhost:11434/v1.');
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : 'http://' + raw); }
  catch { fail('EINVAL', 'That is not an address LaForge can call.'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') fail('EINVAL', 'The address must start with http:// or https://.');
  if (u.username || u.password) fail('EINVAL', 'Put the key in the key field, not in the address.');
  if (u.protocol === 'http:' && !_isPrivateHost(u.hostname)) {
    fail('EINVAL', 'Use https:// for a server outside this computer and your own network, so nothing is sent unencrypted. Over http, use localhost, a private IP address, a machine name like gpu-box, or a .local name.');
  }
  let pathname = u.pathname.replace(/\/+$/, '');
  if (!pathname) pathname = '/v1';
  // Pasted the whole chat address: keep the base.
  pathname = pathname.replace(/\/(chat\/completions|models)$/, '');
  return u.origin + pathname;
}

const _cleanLabel = (s) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60) : '');

/* What a custom endpoint is called with: OpenAI's chat API. Whether a model
   takes images isn't known, so images go to it and the server decides. */
function _endpointProvider(e) {
  return { id: e.id, label: e.label, kind: 'openai', base: e.base, custom: true, sees: () => true };
}

class EndpointStore {
  constructor(file) { this.file = file; }

  // forWrite: the list is about to be saved back. A file that is there
  // but can't be read just now must not be taken for an empty one, or the
  // save would write over every server in it.
  _load({ forWrite = false } = {}) {
    let text;
    try { text = fs.readFileSync(this.file, 'utf8'); } catch (e) {
      if (forWrite && e && e.code !== 'ENOENT') fail('ENOSTORE', 'Your saved servers could not be read just now, so nothing was changed. Try again.');
      return [];
    }
    let data;
    try { data = JSON.parse(text); } catch { /* An unreadable file is not a new file. */ }
    const entries = (Array.isArray(data) ? data : []).filter(e => e && typeof e.id === 'string' && ENDPOINT_ID.test(e.id) && typeof e.base === 'string' && typeof e.label === 'string');
    // Still list usable servers, but don't drop other entries on the next save.
    if (forWrite && (!Array.isArray(data) || entries.length !== data.length)) {
      fail('ENOSTORE', 'Your saved servers are in an unreadable format. Restore endpoints.json from a backup before changing servers.');
    }
    return entries;
  }

  _save(list) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(list), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  list(opts) { return this._load(opts); }

  /** id → provider, for lookups. */
  map() { return new Map(this._load().map(e => [e.id, _endpointProvider(e)])); }

  add(entry) {
    const list = this._load({ forWrite: true });
    if (list.length >= MAX_ENDPOINTS) fail('EINVAL', 'You have ' + MAX_ENDPOINTS + ' servers already. Remove one first.');
    list.push(entry);
    this._save(list);
  }

  remove(id) {
    const list = this._load({ forWrite: true });
    const next = list.filter(e => e.id !== id);
    if (next.length === list.length) return false;
    this._save(next);
    return true;
  }
}

/* 'c' and 8 hex digits: fits ENDPOINT_ID and a model id's provider part.
   Made from the address, so a server removed and added again comes back
   under the id its chats and the models switched on for it still hold.
   A random one only if another server already has that id. */
function _newEndpointId(taken, base) {
  const free = (id) => !taken.has(id) && !Object.prototype.hasOwnProperty.call(PROVIDERS, id);
  const fromAddress = 'c' + crypto.createHash('sha256').update(String(base)).digest('hex').slice(0, 8);
  if (free(fromAddress)) return fromAddress;
  for (;;) {
    const id = 'c' + crypto.randomBytes(4).toString('hex');
    if (free(id)) return id;
  }
}

/* ── Key store ─────────────────────────────────────────────────────── */

/* safeStorage's asynchronous calls (the synchronous ones go in Electron 46);
   they read keys the synchronous ones saved. */
async function secureStoreAvailable(safe, platform = process.platform) {
  if (!safe || !(await safe.isAsyncEncryptionAvailable())) return false;
  if (platform === 'linux' && typeof safe.getSelectedStorageBackend === 'function') {
    const backend = safe.getSelectedStorageBackend();
    if (backend === 'basic_text' || backend === 'unknown') return false;
  }
  return true;
}

// On Linux the asynchronous store falls back, when no keyring answers, to a
// key built into Chromium, and marks what it writes 'v10' (a keyring's is
// 'v11', the Secret portal's later). Windows marks DPAPI's 'v10' too, so this
// is Linux only.
const BUILT_IN_KEY_TAG = 'v10';

class KeyStore {
  constructor(file, safeStorage, platform = process.platform) {
    this.file = file;
    this.safe = safeStorage;
    this.platform = platform;
  }

  _available() { return secureStoreAvailable(this.safe, this.platform); }

  /** The key encrypted, as saved; refuses what only Chromium's built-in key protects. */
  async _encrypt(key) {
    const buf = Buffer.from(await this.safe.encryptStringAsync(key));
    if (this.platform === 'linux' && buf.subarray(0, 3).toString('latin1') === BUILT_IN_KEY_TAG) {
      fail('ENOSTORE', 'This computer has no secure key store available, so LaForge will not save the key.');
    }
    return buf.toString('base64');
  }

  // forWrite: as for the servers above, so one failed read can't lose
  // every saved key.
  _load({ forWrite = false } = {}) {
    let text;
    try { text = fs.readFileSync(this.file, 'utf8'); } catch (e) {
      if (forWrite && e && e.code !== 'ENOENT') fail('ENOSTORE', 'Your saved keys could not be read just now, so nothing was changed. Try again.');
      return {};
    }
    let data;
    try { data = JSON.parse(text); } catch { /* Preserve the original file on a write. */ }
    const valid = data && typeof data === 'object' && !Array.isArray(data);
    if (forWrite && (!valid || Object.values(data).some(value => typeof value !== 'string' || !value))) {
      fail('ENOSTORE', 'Your saved keys are in an unreadable format. Restore provider-keys.json from a backup before changing keys.');
    }
    return valid ? data : {};
  }

  _save(data) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  has(provider) { return Object.prototype.hasOwnProperty.call(this._load(), provider); }

  async get(provider) {
    const enc = this._load()[provider];
    if (!enc) return null;
    if (!(await this._available())) fail('ENOSTORE', 'This computer\'s key store is not available, so saved keys cannot be read.');
    let out;
    try { out = await this.safe.decryptStringAsync(Buffer.from(enc, 'base64')); }
    catch { fail('ENOSTORE', 'The saved key could not be read. Add it again.'); }
    const key = out && typeof out.result === 'string' ? out.result : null;
    if (!key) fail('ENOSTORE', 'The saved key could not be read. Add it again.');
    // The store's own key was rotated: save this one again under the new
    // one, unless the key was removed or replaced while it was being read.
    if (out.shouldReEncrypt) {
      try {
        const fresh = await this._encrypt(key);
        const data = this._load({ forWrite: true });
        if (data[provider] === enc) { data[provider] = fresh; this._save(data); }
      } catch {}
    }
    return key;
  }

  async set(provider, key) {
    if (!(await this._available())) fail('ENOSTORE', 'This computer has no secure key store available, so LaForge will not save the key.');
    const enc = await this._encrypt(key);
    const data = this._load({ forWrite: true });
    data[provider] = enc;
    this._save(data);
  }

  clear(provider) {
    const data = this._load({ forWrite: true });
    if (!(provider in data)) return false;
    delete data[provider];
    this._save(data);
    return true;
  }
}

/* ── HTTP ──────────────────────────────────────────────────────────── */

// Provider error messages sometimes quote part of the key; the page never
// gets one back.
function _redact(text, key) {
  let s = String(text || '');
  if (key) s = s.split(key).join('[key]');
  return s.replace(/\b(sk-[A-Za-z0-9_*-]{4,}|sk_[A-Za-z0-9_*-]{4,}|xai-[A-Za-z0-9_*-]{4,}|gsk_[A-Za-z0-9_*-]{4,}|AIza[A-Za-z0-9_*-]{4,}|nvapi-[A-Za-z0-9_*-]{4,})/g, '[key]');
}

const ERROR_MAX_CHARS = 500;
function _errorFor(status, body, key, label) {
  let msg = '';
  try {
    const j = JSON.parse(body);
    const e = j && (j.error || j);
    msg = typeof e === 'string' ? e : (e && (e.message || e.msg)) || '';
  } catch {
    // Not JSON. A short line of plain text is worth showing; a web page is
    // not: at a custom address it may be some other machine's page (a
    // router's sign-in, an intranet site), and none of it is for the model
    // picker to quote.
    const plain = String(body || '').trim();
    msg = /^</.test(plain) || /<(html|body|head|title|script)\b/i.test(plain) ? '' : plain.slice(0, 300);
  }
  // Long enough to act on; one cut short says so, and not mid-word.
  msg = _redact(msg, key);
  if (msg.length > ERROR_MAX_CHARS) msg = msg.slice(0, ERROR_MAX_CHARS).replace(/\s+\S*$/, '') + '…';
  // Google answers a bad key with 400.
  if (status === 401 || status === 403 || (status === 400 && /api.?key/i.test(msg))) return new LlmHostError('EKEY', label + ' refused the key' + (msg ? ': ' + msg : '.'), status);
  if (status === 429) return new LlmHostError('ERATELIMIT', label + ' is rate limiting this key' + (msg ? ': ' + msg : '.'), status);
  if (status === 404) return new LlmHostError('ENOMODEL', label + ' does not have that model' + (msg ? ': ' + msg : '.'), status);
  return new LlmHostError('EPROVIDER', label + ' answered ' + status + (msg ? ': ' + msg : '.'), status);
}

// The most of one whole reply that is read: far more than any real one,
// and a brake on a server that never stops sending.
const REPLY_MAX_CHARS = 64 * 1024 * 1024;

/* A reply's text, up to REPLY_MAX_CHARS (ECUTOFF past it). Read piece by
   piece where the reply allows, so an endless one is dropped early instead
   of filling memory first. */
async function _replyText(res, label) {
  const tooLong = () => fail('ECUTOFF', label + ' sent a reply too long to read.');
  const reader = res.body && typeof res.body.getReader === 'function' ? res.body.getReader() : null;
  if (!reader) {
    const text = await res.text();
    if (text.length > REPLY_MAX_CHARS) tooLong();
    return text;
  }
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.length > REPLY_MAX_CHARS) {
      try { await reader.cancel(); } catch { /* already closed */ }
      tooLong();
    }
  }
  return text + decoder.decode();
}

/* A provider's API answers where it is asked. A redirect means the address
   is not the API's (a sign-in page, another host), and following it would
   carry the request, and for some providers the key, somewhere the user did
   not name. So redirects are not followed: they are an error that says
   where the server pointed. */
function _refuseRedirect(res, label) {
  if (!res || res.status < 300 || res.status >= 400 || res.status === 304) return;
  let to = '';
  // Where it pointed, without any query: often just https for http.
  try { const u = new URL(res.headers.get('location')); to = u.origin + u.pathname; } catch { /* no usable address */ }
  fail('EPROVIDER', label + ' answered with a redirect' + (to ? ' to ' + to : '') + ' instead of a reply. Use the address the API itself is at.', res.status);
}

/* A request that got no answer, as an error in words: it ran out of time,
   or could not be made, with the system's reason (ECONNREFUSED, ENOTFOUND)
   when fetch gives one. A refused connection is most often a server on
   this computer that is not running, so that one asks. One wording for a
   model list, a whole reply and a streamed one. */
function _failNoAnswer(e, label, key) {
  const timeout = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
  const why = (e && e.cause && e.cause.code) || (e && e.message);
  fail(timeout ? 'ETIMEDOUT' : 'ENETWORK', timeout ? label + ' did not answer in time.' : 'Could not reach ' + label + ': ' + _redact(why, key) + (why === 'ECONNREFUSED' ? '. Is it running?' : ''));
}

/* `signal` stops the request (ESTOPPED), while it is being sent and while
   its reply is being read. */
async function _request(fetchFn, url, { method = 'GET', headers = {}, body, key, label, timeoutMs = TIMEOUT_MS, signal }) {
  if (signal && signal.aborted) fail('ESTOPPED', 'Stopped.');
  let res, text;
  try {
    res = await fetchFn(url, {
      method,
      headers: body ? { 'content-type': 'application/json', ...headers } : headers,
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'manual',
      signal: signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]) : AbortSignal.timeout(timeoutMs),
    });
    _refuseRedirect(res, label);
    // The reply can stall or break part way too.
    text = await _replyText(res, label);
  } catch (e) {
    if (e instanceof LlmHostError) throw e;
    if (signal && signal.aborted) fail('ESTOPPED', 'Stopped.');
    _failNoAnswer(e, label, key);
  }
  if (!res.ok) throw _errorFor(res.status, text, key, label);
  let reply;
  try { reply = JSON.parse(text); }
  catch { fail('EPROVIDER', label + ' sent a reply that is not JSON.'); }
  if (!reply) fail('EPROVIDER', label + ' sent an empty reply.');
  return reply;
}

function _authHeaders(p, key) {
  if (!key) return {};
  if (p.kind === 'anthropic') return { 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION };
  if (p.kind === 'gemini') return { 'x-goog-api-key': key };
  return { authorization: 'Bearer ' + key };
}

/* For a provider whose model list answers without a key (NVIDIA): a
   one-token reply from one of its chat models, the likeliest first, each
   with a short time limit. A 401 (or a 400 that names the key) refuses the
   key at once. Anything else from one model, whether gone, not a chat
   model, closed to this account (403), busy (429), failing (5xx) or slow,
   can't tell the key either way, so the next is tried. A key every model
   answered 403 is refused; when no model could tell, the key is not saved. */
const CHECK_TRIES = 5;
const CHECK_TIMEOUT_MS = 20000;
async function _checkKey(fetchFn, p, key, models) {
  if (!p.checkByChat) return;
  const ids = (models || []).map(m => m.id);
  const likely = (id) => /(instruct|chat|-it$|-it-)/i.test(id);
  const order = [...ids.filter(likely), ...ids.filter(id => !likely(id))].slice(0, CHECK_TRIES);
  let forbidden = 0;
  let last = null;
  for (const model of order) {
    try {
      await _request(fetchFn, p.base + '/chat/completions', {
        method: 'POST', headers: _authHeaders(p, key), key, label: p.label, timeoutMs: CHECK_TIMEOUT_MS,
        body: { model, messages: [{ role: 'user', content: 'Hi' }], max_tokens: 1 },
      });
      return;
    } catch (e) {
      last = e;
      if (e && e.code === 'EKEY' && e.status !== 403) throw e;
      if (e && e.status === 403) forbidden++;
    }
  }
  if (order.length && forbidden === order.length) throw last;
  fail('EPROVIDER', p.label + ' could not check the key: none of its models answered. Try again later.');
}

/* ── Models ────────────────────────────────────────────────────────── */

/* A model list is short and quick to send. One that never answers (an
   address on a network this computer isn't on, a machine asleep) shouldn't
   hold the form for minutes: half a minute when a key or server is first
   checked, a maker's as much as a server's. Less when a saved one's list
   is read again (when the app opens, Refresh on Models › Keys): it
   answered once, and the page shows "Checking…" on its row until this is
   up. */
const LIST_TIMEOUT_MS = 30000;
const LIST_AGAIN_TIMEOUT_MS = 15000;
async function listModels(fetchFn, p, key, timeoutMs = LIST_TIMEOUT_MS) {
  return (await _listModels(fetchFn, p, key, timeoutMs)).models;
}
// The list as kept, and how many the provider listed (more than are kept
// when it was cut), so the page can say the rest are left out.
async function _listModels(fetchFn, p, key, timeoutMs = LIST_TIMEOUT_MS) {
  const auth = { headers: _authHeaders(p, key), key, label: p.label, timeoutMs };
  let models;
  if (p.kind === 'anthropic') {
    const r = await _request(fetchFn, p.base + '/models?limit=1000', auth);
    models = (r.data || []).map(m => ({ id: m.id, label: m.display_name || m.id }));
  } else if (p.kind === 'gemini') {
    const r = await _request(fetchFn, p.base + '/models?pageSize=1000', auth);
    models = (r.models || [])
      .filter(m => (m.supportedGenerationMethods || []).includes('generateContent') && /^models\/gemini/.test(m.name || '')
        && !/(tts|image|embedding|live|native-audio)/.test(m.name))
      .map(m => ({ id: m.name.slice('models/'.length), label: m.displayName || m.name.slice('models/'.length) }));
  } else {
    const r = await _request(fetchFn, p.base + '/models', auth).catch((e) => {
      // No model was asked for: something else answers at this address.
      if (e.code === 'ENOMODEL') fail('EPROVIDER', p.label + ' has no list of models at this address. Check the address: it usually ends in /v1.', e.status);
      throw e;
    });
    models = (Array.isArray(r.data) ? r.data : Array.isArray(r.models) ? r.models : [])
      .map(m => ({ id: m && (m.id || m.name), label: m && (m.id || m.name) }))
      .filter(m => typeof m.id === 'string' && (!p.chatModel || p.chatModel(m.id)));
  }
  const all = models
    .filter(m => typeof m.id === 'string' && m.id && m.id.length <= 200)
    .sort((a, b) => a.label.localeCompare(b.label));
  return { models: all.slice(0, p.custom ? MAX_CUSTOM_MODELS : MAX_MODELS), total: all.length };
}

/* ── Requests ──────────────────────────────────────────────────────── */

const _parts = (content) => typeof content === 'string'
  ? (content ? [{ type: 'text', text: content }] : [])
  : (Array.isArray(content) ? content.filter(Boolean) : []);

const _resultText = (c) => typeof c === 'string' ? c : JSON.stringify(c == null ? '' : c);

function _dataUrl(url) {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(String(url || ''));
  return m ? { mime: m[1], data: m[2] } : null;
}

// What a provider cannot take (a PDF, audio, video, an image it was given
// by URL) becomes a line of text, so the model knows something was left out.
const _leftOut = (part) => ({ type: 'text', text: '[An attachment (' + (part.type || 'file') + ') was left out: this model was called with your own key, which sends text and images only.]' });

function _splitSystem(messages) {
  const system = [];
  const rest = [];
  for (const m of messages || []) {
    if (m && m.role === 'system') system.push(typeof m.content === 'string' ? m.content : _parts(m.content).map(p => p.text || '').join('\n'));
    else if (m && (m.role === 'user' || m.role === 'assistant')) rest.push(m);
  }
  return { system: system.filter(Boolean).join('\n\n'), messages: rest };
}


/* ── Claude's computer toolset ─────────────────────────────────────────
   Code's computer tools (computer_click, computer_type, …, see
   computer-host.js) go to Claude 5 models as Anthropic's own computer use
   toolset, which those models are trained on: one tools entry, and calls
   named by its members (left_click, type, …) with toolset_name
   "computer". This translates both ways, so the rest of the app only ever
   sees the plain tools, and a conversation can move to another model.
   Points are the same pixels of the screenshot either way. The members
   LaForge has no use for (holding a button or a key down) are turned off. */
const COMPUTER_TOOLSET = 'computer_toolset_20260801';
const COMPUTER_OFF = ['left_mouse_down', 'left_mouse_up', 'hold_key'];
const _toolsetModel = (model) => /^claude-(opus|sonnet|haiku|fable|mythos)-([5-9]|\d\d)(-|$)/.test(String(model || ''));
const _pt = (x, y) => [x, y];
const _mods = (m) => (m ? { text: String(m) } : {});

/** A plain computer tool call as the toolset member Claude calls it: { name, input }, or null for any other tool. */
function computerMember(name, input) {
  const i = input || {};
  switch (name) {
    case 'computer_screenshot': return { name: 'screenshot', input: {} };
    case 'computer_zoom': return { name: 'zoom', input: { region: i.region } };
    case 'computer_cursor': return { name: 'cursor_position', input: {} };
    case 'computer_wait': return { name: 'wait', input: { duration: i.seconds } };
    case 'computer_type': return { name: 'type', input: { text: i.text } };
    case 'computer_key': return { name: 'key', input: { text: i.keys, ...(i.repeat != null ? { repeat: i.repeat } : {}) } };
    case 'computer_move': return { name: 'mouse_move', input: { coordinate: _pt(i.x, i.y) } };
    case 'computer_double_click': return { name: 'double_click', input: { ...(i.x != null ? { coordinate: _pt(i.x, i.y) } : {}), ..._mods(i.modifiers) } };
    case 'computer_click': {
      const n = Math.round(Number(i.clicks) || 1);
      const member = i.button === 'right' ? 'right_click' : i.button === 'middle' ? 'middle_click' : n === 3 ? 'triple_click' : n === 2 ? 'double_click' : 'left_click';
      return { name: member, input: { ...(i.x != null ? { coordinate: _pt(i.x, i.y) } : {}), ..._mods(i.modifiers) } };
    }
    case 'computer_drag': return { name: 'left_click_drag', input: { start_coordinate: i.from, coordinate: i.to, ..._mods(i.modifiers) } };
    case 'computer_scroll': return { name: 'scroll', input: { ...(i.x != null ? { coordinate: _pt(i.x, i.y) } : {}), scroll_direction: i.direction, scroll_amount: i.amount != null ? i.amount : 3, ..._mods(i.modifiers) } };
  }
  if (typeof name === 'string' && name.startsWith('computer__')) return { name: name.slice('computer__'.length), input: i };
  return null;
}

/** A toolset member's call as the plain computer tool: { name, input }. */
function computerPlain(member, input) {
  const i = input || {};
  const c = Array.isArray(i.coordinate) ? i.coordinate : null;
  const at = c ? { x: c[0], y: c[1] } : {};
  const mods = i.text ? { modifiers: String(i.text) } : {};
  switch (member) {
    case 'screenshot': return { name: 'computer_screenshot', input: {} };
    case 'zoom': return { name: 'computer_zoom', input: { region: i.region } };
    case 'cursor_position': return { name: 'computer_cursor', input: {} };
    case 'wait': return { name: 'computer_wait', input: { seconds: i.duration } };
    case 'type': return { name: 'computer_type', input: { text: i.text } };
    case 'key': return { name: 'computer_key', input: { keys: i.text, ...(i.repeat != null ? { repeat: i.repeat } : {}) } };
    case 'mouse_move': return { name: 'computer_move', input: at };
    case 'left_click': return { name: 'computer_click', input: { ...at, button: 'left', ...mods } };
    case 'right_click': return { name: 'computer_click', input: { ...at, button: 'right', ...mods } };
    case 'middle_click': return { name: 'computer_click', input: { ...at, button: 'middle', ...mods } };
    case 'triple_click': return { name: 'computer_click', input: { ...at, button: 'left', clicks: 3, ...mods } };
    case 'double_click': return { name: 'computer_double_click', input: { ...at, ...mods } };
    case 'left_click_drag': return { name: 'computer_drag', input: { from: i.start_coordinate, to: i.coordinate, ...mods } };
    case 'scroll': return { name: 'computer_scroll', input: { ...at, direction: i.scroll_direction, amount: i.scroll_amount, ...mods } };
  }
  // One LaForge doesn't run: the agent loop answers it as unavailable.
  return { name: 'computer__' + member, input: i };
}

const _isComputerTool = (name) => typeof name === 'string' && /^computer_/.test(name) && name !== 'computer_open_app' && !!computerMember(name, {});

/** Whether this request goes to Claude with the computer toolset: a Claude 5 model given Code's computer tools. */
function usesComputerToolset(model, body) {
  return _toolsetModel(model) && Array.isArray(body && body.tools) && body.tools.some(t => t && t.name === 'computer_screenshot');
}

// Thinking spends from the same budget as the answer, so a small cap cuts
// long answers and tool calls short. Claude 3 stops at 4096 output tokens,
// 3.5 at 8192, Opus 4 and 4.1 at 32K; 3.7, Sonnet 4, Haiku 4.5 and Opus 4.5
// at 64K, and later models (4.6 on, Claude 5) at 128K.
function _anthropicMaxOut(model, effort) {
  const m = String(model || '');
  if (/^claude-3-(haiku|opus|sonnet)/.test(m)) return 4096;
  if (/^claude-3-5-/.test(m)) return 8192;
  if (/^claude-opus-4-(0|1|2025)/.test(m) || m === 'claude-opus-4') return 32000;
  return effort === 'high' || effort === 'max' ? 64000 : 32000;
}

function _anthropicBody(model, body, { streamed = false } = {}) {
  const { system, messages } = _splitSystem(body.messages);
  const effort = _effortValue('anthropic', _level(body, streamed));
  const toolset = usesComputerToolset(model, body);
  // The computer calls in the history, by id, so their results can say so.
  const computerCalls = new Set();
  const _image = (p) => {
    const d = _dataUrl(p.image_url && p.image_url.url);
    return d ? { type: 'image', source: { type: 'base64', media_type: d.mime, data: d.data } } : _leftOut(p);
  };
  const out = {
    model,
    max_tokens: body.max_tokens || _anthropicMaxOut(model, effort),
    messages: messages.map(m => {
      const parts = _parts(m.content);
      // With the toolset, a computer call's screenshot goes inside its own
      // result (the agent loop puts images after every result, marked with
      // the call they came from).
      const inResult = (p) => toolset && p._for && computerCalls.has(p._for) && parts.some(r => r.type === 'tool_result' && r.tool_use_id === p._for);
      return {
        role: m.role,
        content: parts.map(p => {
          if (p.type === 'text') return p.text && !inResult(p) ? { type: 'text', text: p.text } : null;
          if (p.type === 'tool_use') {
            const member = toolset ? computerMember(p.name, p.input) : null;
            if (member) { computerCalls.add(p.id); return { type: 'tool_use', id: p.id, name: member.name, input: member.input, toolset_name: 'computer' }; }
            return { type: 'tool_use', id: p.id, name: p.name, input: p.input || {} };
          }
          if (p.type === 'tool_result') {
            if (computerCalls.has(p.tool_use_id)) {
              const extra = parts.filter(x => x._for === p.tool_use_id && (x.type === 'image_url' || (x.type === 'text' && x.text)))
                .map(x => (x.type === 'text' ? { type: 'text', text: x.text } : _image(x)));
              return { type: 'tool_result', tool_use_id: p.tool_use_id, toolset_name: 'computer', content: [{ type: 'text', text: _resultText(p.content) || 'OK' }, ...extra], ...(p.is_error ? { is_error: true } : {}) };
            }
            return { type: 'tool_result', tool_use_id: p.tool_use_id, content: _resultText(p.content), ...(p.is_error ? { is_error: true } : {}) };
          }
          if (p.type === 'image_url') return inResult(p) ? null : _image(p);
          return _leftOut(p);
        }).filter(Boolean),
      };
    }).filter(m => m.content.length),
  };
  if (system) out.system = system;
  if (effort) out.output_config = { effort };
  if (streamed) out.stream = true;
  // Opus 4.7 and later (4.8 too) and the Claude 5.x models refuse a
  // temperature with a 400; the older ones still take one.
  if (typeof body.temperature === 'number' && !/^claude-(opus-4-[7-9](-|$)|[a-z]+-([5-9]|\d\d)(-|$))/.test(String(model || ''))) out.temperature = body.temperature;
  if (Array.isArray(body.tools) && body.tools.length) {
    out.tools = body.tools.filter(t => !(toolset && _isComputerTool(t.name)))
      .map(t => ({ name: t.name, description: t.description || '', input_schema: t.parameters || { type: 'object', properties: {} } }));
    if (toolset) out.tools.push({ type: COMPUTER_TOOLSET, configs: Object.fromEntries(COMPUTER_OFF.map(k => [k, { enabled: false }])) });
  }
  return out;
}

/* Claude declined the request: HTTP 200 with stop_reason "refusal" and, on
   the models that give one, a category. It is an error that says so
   (EREFUSED), never a finished reply with nothing in it. `partial`: text
   had already been written when it stopped. */
function _refused(label, r, partial) {
  const cat = r && r.stop_details && typeof r.stop_details.category === 'string' ? r.stop_details.category.replace(/[^a-z0-9_ -]/gi, '').slice(0, 40) : '';
  fail('EREFUSED', label + (partial ? ' stopped the reply part-way and declined the rest' : ' declined this request') + (cat ? ' (' + cat + ').' : '.'));
}

function _anthropicReply(r, label = 'Anthropic') {
  if (r.stop_reason === 'refusal') _refused(label, r, false);
  const content = (r.content || []).map(p => {
    if (p.type === 'text') return { type: 'text', text: p.text || '' };
    if (p.type === 'tool_use' && p.toolset_name === 'computer') return { type: 'tool_use', id: p.id, ...computerPlain(p.name, p.input) };
    if (p.type === 'tool_use') return { type: 'tool_use', id: p.id, name: p.name, input: p.input || {} };
    return null;
  }).filter(Boolean);
  const stop = r.stop_reason === 'tool_use' ? 'tool_use' : r.stop_reason === 'max_tokens' ? 'max_tokens' : 'end_turn';
  const u = r.usage || {};
  return { content, stop_reason: stop, usage: { input_tokens: u.input_tokens || 0, output_tokens: u.output_tokens || 0 }, model: r.model };
}

const _reasoning = (p, model) => !!p.newParams && /^(o\d|gpt-[5-9])/.test(model);
// Reasoning spends from the same budget as the answer. Older GPT-4 and 3.5
// models stop at 4096. A server of the user's own knows its model's limit,
// and a strict one refuses a cap above it, so it gets none unless the caller
// asks for one.
const _maxOut = (p, model, body) => body.max_tokens || (p.custom ? undefined : _reasoning(p, model) ? 32000 : /^gpt-(3\.5|4)(-turbo|-\d|$)/.test(model) ? 4096 : 8192);

// OpenAI's chat endpoint refuses function tools alongside reasoning on these
// (nice-ai's OPENAI_TOOLS_WITHOUT_REASONING): their tool calls go without it.
const OPENAI_TOOLS_WITHOUT_REASONING = /^gpt-6(-luna|\.1-terra)(-|$)/;
// Its other newer models think with their tools, and Astra and Sol can't do
// without: their steps go to the Responses API, where OpenAI takes both.
const _toolsOnResponses = (p, model, body) => p.id === 'openai' && Array.isArray(body.tools) && body.tools.length > 0
  && /^gpt-(5\.[4-9]|[6-9]|\d\d)/.test(model) && !OPENAI_TOOLS_WITHOUT_REASONING.test(model);

/* The reasoning behind a tool call, which some models need back with the
   call's result: DeepSeek refuses the next step without it, Kimi and OpenAI
   ask for it. It rides on the turn's first call as its `signature`, as
   Gemini's does, marked with the key and the model it belongs to: no other
   model gets it, nor this one on the user's credit. */
const _mark = (p, model) => 'byo:' + p.id + ':' + model + '|';
const _keep = (p, model, reasoning) => (typeof reasoning === 'string' && reasoning ? { signature: _mark(p, model) + reasoning } : {});
function _kept(p, model, parts) {
  const call = parts.find(x => x.type === 'tool_use') || {};
  const mark = _mark(p, model);
  return typeof call.signature === 'string' && call.signature.startsWith(mark) ? call.signature.slice(mark.length) : '';
}

/** A tool call whose arguments came as text, as the app's own tool_use part. */
function _toolCall(id, name, raw) {
  // A reply cut off part-way leaves text that is not JSON; running the tool
  // with nothing in its place would do the wrong thing quietly, so the call
  // is marked and its caller answers the model with an error instead
  // (bad_input holds what did arrive). A call with no arguments at all is
  // whole: a tool that takes none.
  let input, bad = null;
  try {
    input = JSON.parse(raw == null || raw === '' ? '{}' : raw);
    if (!input || typeof input !== 'object' || Array.isArray(input)) { input = {}; bad = String(raw); }
  } catch { input = {}; bad = String(raw); }
  return { type: 'tool_use', id, name, input, ...(bad !== null ? { bad_input: bad.slice(0, 200) } : {}) };
}

function _openaiBody(p, model, body, { streamed = false } = {}) {
  const { system, messages } = _splitSystem(body.messages);
  const out = [];
  if (system) out.push({ role: 'system', content: system });
  for (const m of messages) {
    const parts = _parts(m.content);
    if (m.role === 'assistant') {
      const text = parts.filter(x => x.type === 'text').map(x => x.text).join('\n');
      const calls = parts.filter(x => x.type === 'tool_use').map(x => ({
        id: x.id, type: 'function', function: { name: x.name, arguments: JSON.stringify(x.input || {}) },
      }));
      if (!text && !calls.length) continue;
      const reasoning = p.keepsReasoning ? _kept(p, model, parts) : '';
      out.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}), ...(reasoning ? { reasoning_content: reasoning } : {}) });
      continue;
    }
    // A user turn: tool results go first as their own messages, then the rest.
    for (const x of parts.filter(x => x.type === 'tool_result')) {
      out.push({ role: 'tool', tool_call_id: x.tool_use_id, content: _resultText(x.content) });
    }
    const rest = parts.filter(x => x.type !== 'tool_result').map(x => {
      if (x.type === 'text') return x.text ? { type: 'text', text: x.text } : null;
      if (x.type === 'image_url' && x.image_url && x.image_url.url) return { type: 'image_url', image_url: { url: x.image_url.url } };
      return _leftOut(x);
    }).filter(Boolean);
    if (!rest.length) continue;
    out.push({ role: 'user', content: rest.every(x => x.type === 'text') ? rest.map(x => x.text).join('\n') : rest });
  }
  const req = { model, messages: out };
  // OpenAI's reasoning models take max_completion_tokens and only the
  // default temperature.
  const reasoning = _reasoning(p, model);
  const cap = _maxOut(p, model, body);
  if (cap) req[p.newParams ? 'max_completion_tokens' : 'max_tokens'] = cap;
  if (typeof body.temperature === 'number' && !reasoning && !p.noTemperature) req.temperature = body.temperature;
  const effort = p.id === 'openai' ? _effortValue('openai', _level(body, streamed)) : null;
  if (effort) req.reasoning_effort = effort;
  if (Array.isArray(body.tools) && body.tools.length) {
    req.tools = body.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description || '', parameters: t.parameters || { type: 'object', properties: {} } } }));
    if (p.id === 'openai' && OPENAI_TOOLS_WITHOUT_REASONING.test(model)) req.reasoning_effort = 'none';
  }
  if (streamed) { req.stream = true; req.stream_options = { include_usage: true }; }
  return req;
}

function _openaiReply(r, p, model) {
  const choice = (r.choices || [])[0] || {};
  const msg = choice.message || {};
  const content = [];
  if (typeof msg.content === 'string' && msg.content) content.push({ type: 'text', text: msg.content });
  (msg.tool_calls || []).forEach((c, i) => {
    if (!c || !c.function) return;
    content.push({ ..._toolCall(c.id || 'call_' + i, c.function.name, c.function.arguments), ...(i === 0 && p && p.keepsReasoning ? _keep(p, model, msg.reasoning_content) : {}) });
  });
  const hasCalls = content.some(x => x.type === 'tool_use');
  const stop = hasCalls ? 'tool_use' : choice.finish_reason === 'length' ? 'max_tokens' : 'end_turn';
  const u = r.usage || {};
  return { content, stop_reason: stop, usage: { input_tokens: u.prompt_tokens || 0, output_tokens: u.completion_tokens || 0 }, model: r.model };
}

/* ── OpenAI's Responses API, for a step with tools ── */

function _responsesBody(p, model, body) {
  const { system, messages } = _splitSystem(body.messages);
  const input = [];
  for (const m of messages) {
    const parts = _parts(m.content);
    if (m.role === 'assistant') {
      try { input.push(...JSON.parse(_kept(p, model, parts) || '[]')); } catch { /* cut short when the session was saved */ }
      const text = parts.filter(x => x.type === 'text').map(x => x.text).join('\n');
      if (text) input.push({ role: 'assistant', content: text });
      for (const x of parts) if (x.type === 'tool_use') input.push({ type: 'function_call', call_id: x.id, name: x.name, arguments: JSON.stringify(x.input || {}) });
      continue;
    }
    for (const x of parts) if (x.type === 'tool_result') input.push({ type: 'function_call_output', call_id: x.tool_use_id, output: _resultText(x.content) });
    const rest = _responsesParts(parts.filter(x => x.type !== 'tool_result'));
    if (rest.length) input.push({ role: 'user', content: rest });
  }
  const effort = _effortValue('openai', _level(body));
  return {
    // Not kept at OpenAI: each step sends the conversation, as on the chat endpoint.
    model, input, store: false, max_output_tokens: _maxOut(p, model, body),
    ...(system ? { instructions: system } : {}),
    ...(effort ? { reasoning: { effort } } : {}),
    // Not strict: a connector's own schema rarely meets strict mode's rules.
    tools: body.tools.map(t => ({ type: 'function', name: t.name, description: t.description || '', parameters: t.parameters || { type: 'object', properties: {} }, strict: false })),
  };
}

const _responsesParts = (parts) => parts.map(x => {
  if (x.type === 'text') return x.text ? { type: 'input_text', text: x.text } : null;
  if (x.type === 'tool_result') return { type: 'input_text', text: _resultText(x.content) };
  if (x.type === 'image_url' && x.image_url && x.image_url.url) return { type: 'input_image', image_url: x.image_url.url };
  return { type: 'input_text', text: _leftOut(x).text };
}).filter(Boolean);

function _responsesReply(r, p, model) {
  if (r.status === 'failed') fail('EPROVIDER', p.label + ' could not answer' + (r.error && r.error.message ? ': ' + String(r.error.message).slice(0, ERROR_MAX_CHARS) : '.'));
  const items = (Array.isArray(r.output) ? r.output : []).filter(Boolean);
  const thought = items.filter(x => x.type === 'reasoning' && x.encrypted_content);
  const content = [];
  let kept = thought.length ? _keep(p, model, JSON.stringify(thought)) : {};
  for (const item of items) {
    if (item.type === 'message') {
      for (const c of Array.isArray(item.content) ? item.content : []) {
        const text = c && (c.type === 'output_text' ? c.text : c.type === 'refusal' ? c.refusal : '');
        if (text) content.push({ type: 'text', text });
      }
    } else if (item.type === 'function_call') {
      content.push({ ..._toolCall(item.call_id, item.name, item.arguments), ...kept });
      kept = {};
    }
  }
  const stop = content.some(x => x.type === 'tool_use') ? 'tool_use' : r.status === 'incomplete' ? 'max_tokens' : 'end_turn';
  const u = r.usage || {};
  return { content, stop_reason: stop, usage: { input_tokens: u.input_tokens || 0, output_tokens: u.output_tokens || 0 }, model: r.model || model };
}

function _geminiBody(body, model, { streamed = false } = {}) {
  const { system, messages } = _splitSystem(body.messages);
  // Gemini answers a function call by its name, not an id.
  const names = new Map();
  const contents = messages.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: _parts(m.content).map(p => {
      if (p.type === 'text') return p.text ? { text: p.text } : null;
      if (p.type === 'tool_use') {
        names.set(p.id, p.name);
        // A call a model made on the user's credit may carry that model's own
        // ("<model>|…"), which Google would refuse the request for.
        const own = p.signature && !String(p.signature).includes('|');
        return { functionCall: { name: p.name, args: p.input || {} }, ...(own ? { thoughtSignature: p.signature } : {}) };
      }
      if (p.type === 'tool_result') {
        return { functionResponse: { name: p.name || names.get(p.tool_use_id) || 'tool', response: { content: _resultText(p.content) } } };
      }
      if (p.type === 'image_url') {
        const d = _dataUrl(p.image_url && p.image_url.url);
        return d ? { inlineData: { mimeType: d.mime, data: d.data } } : { text: _leftOut(p).text };
      }
      return { text: _leftOut(p).text };
    }).filter(Boolean),
  })).filter(c => c.parts.length);
  const out = { contents, generationConfig: {} };
  if (system) out.systemInstruction = { parts: [{ text: system }] };
  // Gemini 3 is meant to run at its default temperature.
  if (typeof body.temperature === 'number' && !/^gemini-([3-9]|\d\d)/.test(String(model || ''))) out.generationConfig.temperature = body.temperature;
  // Thinking models (2.5 and later) spend from the same budget as the answer.
  out.generationConfig.maxOutputTokens = body.max_tokens || (/^gemini-(2\.5|[3-9])/.test(String(model || '')) ? 32768 : 8192);
  const effort = _effortValue('google', _level(body, streamed));
  if (effort) out.generationConfig.thinkingConfig = { thinkingLevel: effort };
  if (Array.isArray(body.tools) && body.tools.length) {
    out.tools = [{ functionDeclarations: body.tools.map(t => ({ name: t.name, description: t.description || '', ...(t.parameters ? { parameters: t.parameters } : {}) })) }];
  }
  return out;
}

function _geminiReply(r, model) {
  if (!(r.candidates || []).length && r.promptFeedback && r.promptFeedback.blockReason) {
    fail('EPROVIDER', 'Google Gemini declined the request (' + r.promptFeedback.blockReason + ').');
  }
  const cand = (r.candidates || [])[0] || {};
  const content = [];
  ((cand.content && cand.content.parts) || []).forEach((p, i) => {
    if (p.thought) return;
    if (typeof p.text === 'string' && p.text) content.push({ type: 'text', text: p.text });
    else if (p.functionCall) {
      content.push({
        type: 'tool_use', id: 'call_' + i + '_' + Date.now().toString(36), name: p.functionCall.name, input: p.functionCall.args || {},
        ...(p.thoughtSignature ? { signature: p.thoughtSignature } : {}),
      });
    }
  });
  if (!content.length && cand.finishReason && cand.finishReason !== 'STOP' && cand.finishReason !== 'MAX_TOKENS') {
    fail('EPROVIDER', 'Google Gemini stopped without an answer (' + cand.finishReason + ').');
  }
  const hasCalls = content.some(x => x.type === 'tool_use');
  const stop = hasCalls ? 'tool_use' : cand.finishReason === 'MAX_TOKENS' ? 'max_tokens' : 'end_turn';
  const u = r.usageMetadata || {};
  return { content, stop_reason: stop, usage: { input_tokens: u.promptTokenCount || 0, output_tokens: u.candidatesTokenCount || 0 }, model: r.modelVersion || model };
}

/* ── Web search ──────────────────────────────────────────────────────── */

// How a provider's model searches the web, or null: Claude's web search
// tool, Gemini's Google Search, OpenAI's and xAI's Responses API, Groq's
// browser search (GPT-OSS only) and DeepSeek's. Kimi's server never ran a
// search for a recent event in NICE's tests, and NVIDIA has none.
function searchKind(provider, model) {
  if (provider === 'anthropic') return 'anthropic';
  if (provider === 'google') return 'gemini';
  if (provider === 'openai' || provider === 'xai') return 'responses';
  if (provider === 'groq') return /gpt-oss/.test(model) ? 'groq' : null;
  if (provider === 'deepseek') return 'deepseek';
  return null;
}

const SEARCH_USES = 3;     // Claude searches per reply
const CITATIONS_MAX = 12;

function _cite(list, url, title) {
  if (typeof url !== 'string' || list.length >= CITATIONS_MAX) return;
  let u;
  try { u = new URL(url); } catch { return; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:' || list.some(c => c.url === u.href)) return;
  list.push({ url: u.href, title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 200) : u.hostname });
}

// A model doesn't know today's date, and without it may decide a recent
// event hasn't happened and never search.
function _withDate(body) {
  const line = 'Today is ' + new Date().toISOString().slice(0, 10) + ' (UTC).';
  return { ...body, messages: [{ role: 'system', content: line }, ...body.messages] };
}

async function _searchClaude(fetchFn, p, auth, model, body) {
  const req = _anthropicBody(model, body);
  const blocks = [];
  let used = 0, inTok = 0, outTok = 0, r;
  for (let turn = 0; turn < 3; turn++) {
    // A paused turn carries on only while the reply has searches left.
    if (turn && used >= SEARCH_USES) break;
    req.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: SEARCH_USES - used }];
    const msgs = blocks.length ? [...req.messages, { role: 'assistant', content: blocks }] : req.messages;
    r = await _request(fetchFn, p.base + '/messages', { ...auth, body: { ...req, messages: msgs } });
    // Declined: said as it is, under its own code. chat() asks again
    // without search after an EPROVIDER, and a plain request would be
    // declined the same way and billed a second time.
    if (r.stop_reason === 'refusal') _refused(p.label, r, false);
    blocks.push(...(r.content || []));
    used += (r.usage && r.usage.server_tool_use && r.usage.server_tool_use.web_search_requests) || 0;
    inTok += (r.usage && r.usage.input_tokens) || 0;
    outTok += (r.usage && r.usage.output_tokens) || 0;
    if (r.stop_reason !== 'pause_turn') break;
  }
  // The answer is the text after the last search, not "I'll look that up".
  let last = -1;
  blocks.forEach((b, i) => { if (b && b.type !== 'text') last = i; });
  let answer = blocks.slice(last + 1).filter(b => b && b.type === 'text');
  if (!answer.length) answer = blocks.filter(b => b && b.type === 'text');
  const citations = [];
  answer.forEach(b => (b.citations || []).forEach(c => _cite(citations, c && c.url, c && c.title)));
  if (!citations.length) blocks.forEach(b => { if (b && b.type === 'web_search_tool_result' && Array.isArray(b.content)) b.content.forEach(x => _cite(citations, x && x.url, x && x.title)); });
  const text = answer.map(b => b.text || '').join('').trim();
  if (!text) fail('EPROVIDER', p.label + ' sent no answer.');
  return { content: [{ type: 'text', text }], stop_reason: r.stop_reason === 'max_tokens' || r.stop_reason === 'pause_turn' ? 'max_tokens' : 'end_turn', usage: { input_tokens: inTok, output_tokens: outTok }, model: r.model, citations };
}

async function _searchGemini(fetchFn, p, auth, model, body) {
  const req = { ..._geminiBody(body, model), tools: [{ google_search: {} }] };
  const r = await _request(fetchFn, p.base + '/models/' + encodeURIComponent(model) + ':generateContent', { ...auth, body: req });
  const out = _geminiReply(r, model);
  if (!out.content.some(x => x.type === 'text' && x.text.trim())) fail('EPROVIDER', p.label + ' sent no answer.');
  const g = ((r.candidates || [])[0] || {}).groundingMetadata || {};
  const citations = [];
  (g.groundingChunks || []).forEach(ch => _cite(citations, ch && ch.web && ch.web.uri, ch && ch.web && ch.web.title));
  const sug = g.searchEntryPoint && g.searchEntryPoint.renderedContent;
  return { ...out, citations, ...(typeof sug === 'string' && sug && sug.length <= 20000 ? { search_suggestions: sug } : {}) };
}

async function _searchResponses(fetchFn, p, auth, model, body) {
  const { system, messages } = _splitSystem(body.messages);
  const input = [];
  if (system) input.push({ role: 'system', content: system });
  for (const m of messages) {
    const parts = _parts(m.content);
    if (m.role === 'assistant') {
      const t = parts.filter(x => x.type === 'text').map(x => x.text).join('\n').trim();
      if (t) input.push({ role: 'assistant', content: t });
      continue;
    }
    const c = _responsesParts(parts);
    if (c.length) input.push({ role: 'user', content: c });
  }
  const r = await _request(fetchFn, p.base + '/responses', { ...auth, body: { model, input, tools: [{ type: 'web_search' }], max_output_tokens: _maxOut(p, model, body) } });
  let text = '';
  const citations = [];
  for (const item of Array.isArray(r.output) ? r.output : []) {
    if (!item || item.type !== 'message' || !Array.isArray(item.content)) continue;
    for (const c of item.content) {
      if (!c || c.type !== 'output_text' || typeof c.text !== 'string') continue;
      text += (text ? '\n\n' : '') + c.text;
      (c.annotations || []).forEach(a => { if (a && a.type === 'url_citation') _cite(citations, a.url, a.title); });
    }
  }
  if (!citations.length && Array.isArray(r.citations)) r.citations.forEach(c => _cite(citations, typeof c === 'string' ? c : c && c.url, c && c.title));
  if (!text.trim()) fail('EPROVIDER', p.label + ' sent no answer.');
  const u = r.usage || {};
  return { content: [{ type: 'text', text: text.trim() }], stop_reason: r.status === 'incomplete' ? 'max_tokens' : 'end_turn', usage: { input_tokens: u.input_tokens || 0, output_tokens: u.output_tokens || 0 }, model: r.model || model, citations };
}

async function _searchCompat(fetchFn, p, auth, model, body, kind) {
  const req = _openaiBody(p, model, body);
  req.tools = [{ type: kind === 'groq' ? 'browser_search' : 'deepseek_web_search' }];
  // Groq's advice for browser search: low effort keeps it to a few searches.
  if (kind === 'groq') req.reasoning_effort = 'low';
  const r = await _request(fetchFn, p.base + '/chat/completions', { ...auth, body: req });
  const msg = (((r.choices || [])[0]) || {}).message || {};
  const citations = [];
  (msg.annotations || []).forEach(a => _cite(citations, a && ((a.url_citation && a.url_citation.url) || a.url), a && ((a.url_citation && a.url_citation.title) || a.title)));
  (msg.executed_tools || []).forEach(t => ((t && t.search_results && t.search_results.results) || []).forEach(x => _cite(citations, x && x.url, x && x.title)));
  let text = typeof msg.content === 'string' ? msg.content : '';
  // GPT-OSS marks its sources inline (【4†L1-L5】); the sources show apart.
  if (kind === 'groq') text = text.replace(/【[^】]*】/g, '');
  if (!text.trim()) fail('EPROVIDER', p.label + ' sent no answer.');
  const out = _openaiReply({ ...r, choices: [{ ...(r.choices || [])[0], message: { content: text } }] });
  return { ...out, citations };
}

/** 'byo:<provider>:<model>' → { provider, model }. The model id may hold ':'. */
function parseModel(id, endpoints) {
  const m = /^byo:([a-z][a-z0-9]*):(.+)$/.exec(String(id || ''));
  if (!m) fail('EINVAL', 'Not a model on your own key: ' + String(id));
  // An id of the right shape whose server is not here: a chat still set
  // to a server that was removed since. Said in words the user can act
  // on, without the id.
  if (!(Object.prototype.hasOwnProperty.call(PROVIDERS, m[1]) || (endpoints && endpoints.has(m[1])))) {
    fail('EINVAL', 'The server or key this model runs on is not saved on this computer. Pick another model, or add it on the Models page, under Keys.');
  }
  return { provider: m[1], model: m[2] };
}

/** The request with each image part replaced by a line saying the model can't see it. */
function _withoutImages(body, model) {
  const note = { type: 'text', text: '[An image was left out: ' + model + ' cannot see images.]' };
  return {
    ...body,
    messages: body.messages.map(m => (m && Array.isArray(m.content) && m.content.some(p => p && p.type === 'image_url'))
      ? { ...m, content: m.content.map(p => (p && p.type === 'image_url' ? note : p)) }
      : m),
  };
}

/** The checked request, its provider and model, and how to call it. */
async function _prepare(store, body, endpoints) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.messages)) fail('EINVAL', 'A chat request needs messages.');
  if (Buffer.byteLength(JSON.stringify(body)) > MAX_BODY_BYTES) fail('ETOOBIG', 'This conversation is too large to send.');
  const eps = endpoints ? endpoints.map() : new Map();
  const { provider, model } = parseModel(body.model, eps);
  const p = _provider(provider, eps);
  // A custom endpoint may need no key (a server on this computer).
  const key = await store.get(provider);
  if (!key && !p.custom) fail('ENOKEY', 'There is no ' + p.label + ' key. Add one on the Models page, under Keys.');
  if (p.sees && !p.sees(model)) body = _withoutImages(body, model);
  const auth = { method: 'POST', headers: _authHeaders(p, key), key, label: p.label };
  return { body, provider, model, p, key, auth };
}

async function chat(fetchFn, store, request, endpoints, { signal } = {}) {
  const prepared = await _prepare(store, request, endpoints);
  const { provider, model, p } = prepared;
  if (signal && signal.aborted) fail('ESTOPPED', 'Stopped.');
  // Every request this reply makes carries the stop with it.
  const auth = signal ? { ...prepared.auth, signal } : prepared.auth;
  let body = prepared.body;
  if (body.web_search === true) {
    // A reply with tools of its own doesn't search (as on nice-ai).
    if (Array.isArray(body.tools) && body.tools.length) return _plainChat(fetchFn, p, auth, model, body);
    body = _withDate(body);
    const kind = searchKind(provider, model);
    if (!kind) return { ...(await _plainChat(fetchFn, p, auth, model, body)), web_search: { note: 'unsupported' } };
    try {
      if (kind === 'anthropic') return await _searchClaude(fetchFn, p, auth, model, body);
      if (kind === 'gemini') return await _searchGemini(fetchFn, p, auth, model, body);
      if (kind === 'responses') return await _searchResponses(fetchFn, p, auth, model, body);
      return await _searchCompat(fetchFn, p, auth, model, body, kind);
    } catch (e) {
      // A provider that refuses the request with its search tool on (a 400
      // or 422), or a search reply with no answer (no status), still answers
      // without search. Anything else (a refused key, a rate limit, a
      // timeout, an outage, a request too large) would fail the same way
      // again, so it goes back as it is.
      if (!(e instanceof LlmHostError) || e.code !== 'EPROVIDER' || (e.status && e.status !== 400 && e.status !== 422)) throw e;
      return { ...(await _plainChat(fetchFn, p, auth, model, body)), web_search: { note: 'failed' } };
    }
  }
  const reply = await _plainChat(fetchFn, p, auth, model, body);
  const said = p.custom && reply.content[0];
  if (said && said.type === 'text') {
    said.text = said.text.replace(THINKING, '');
    if (!said.text) reply.content.shift();
  }
  return reply;
}

/* Some models write their thinking into the reply, as <think>…</think>
   before the answer. The makers' own servers keep it apart; one of the
   user's own may pass it on, or only its end, when the first tag was put
   in what the model was asked (vLLM). One never closed is left: the answer
   may be in it. */
const THINKING = /^(?:\s*<think>[\s\S]*?<\/think>|(?:(?!<think>)[\s\S])*?\n<\/think>(?=\n))\s*/;
const _mayThink = (start) => { const t = start.trimStart(); return t.startsWith('<think>') ? !t.includes('</think>') : '<think>'.startsWith(t); };

async function _plainChat(fetchFn, p, auth, model, body) {
  if (p.kind === 'anthropic') {
    return _anthropicReply(await _request(fetchFn, p.base + '/messages', { ...auth, body: _anthropicBody(model, body) }), p.label);
  }
  if (p.kind === 'gemini') {
    const url = p.base + '/models/' + encodeURIComponent(model) + ':generateContent';
    return _geminiReply(await _request(fetchFn, url, { ...auth, body: _geminiBody(body, model) }), model);
  }
  if (_toolsOnResponses(p, model, body)) {
    return _responsesReply(await _request(fetchFn, p.base + '/responses', { ...auth, body: _responsesBody(p, model, body) }), p, model);
  }
  const req = _openaiBody(p, model, body);
  const ask = () => _request(fetchFn, p.base + '/chat/completions', { ...auth, body: req });
  let reply;
  try { reply = await ask(); } catch (e) {
    // DeepSeek refuses a conversation with turns it has no reasoning for, as
    // another model's, while it thinks. So it does without.
    if (p.id !== 'deepseek' || e.status !== 400 || !/reasoning_content/.test(e.message)) throw e;
    req.thinking = { type: 'disabled' };
    reply = await ask();
  }
  return _openaiReply(reply, p, model);
}

/* ── Streaming ─────────────────────────────────────────────────────── */

// The providers whose replies come streamed; the rest answer whole.
const STREAMS = new Set(['anthropic', 'openai', 'google']);
const EVENT_MAX_CHARS = 8 * 1024 * 1024;   // one event of a stream: far more than any real one

/* Server-Sent Events from a response, one parsed `data:` JSON at a time
   (with its `event:` name), until the body ends. `[DONE]` comes as null. */
async function* _events(res, signal) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';     // line ends made \n, ready to split into events
  let held = '';    // a \r at a chunk's end: it may be half of a \r\n
  const onAbort = () => { reader.cancel().catch(() => {}); };
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  const field = (line, name) => { let v = line.slice(name.length + 1); if (v[0] === ' ') v = v.slice(1); return v; };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      let text = held + (done ? dec.decode() : dec.decode(value, { stream: true }));
      held = '';
      if (!done && text.endsWith('\r')) { held = '\r'; text = text.slice(0, -1); }
      buf += text.replace(/\r\n?/g, '\n');
      // An event that never ends would fill the app's memory.
      if (buf.length > EVENT_MAX_CHARS && buf.indexOf('\n\n') === -1) fail('ECUTOFF', 'The reply was cut off: part of it was too long to read.');
      // At the end, a last event with no blank line after it still counts.
      if (done && buf.trim()) buf += '\n\n';
      let cut;
      while ((cut = buf.indexOf('\n\n')) !== -1) {
        const raw = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        let event = 'message';
        const data = [];
        for (const line of raw.split('\n')) {
          if (line.startsWith('event:')) event = field(line, 'event').trim();
          else if (line.startsWith('data:')) data.push(field(line, 'data'));
        }
        if (!data.length) continue;
        const payload = data.join('\n');
        if (payload.trim() === '[DONE]') { yield { event, data: null }; continue; }
        let parsed;
        // An event that can't be read means part of the reply is missing.
        try { parsed = JSON.parse(payload); } catch { fail('ECUTOFF', 'The reply was cut off: part of it could not be read.'); }
        yield { event, data: parsed };
      }
      if (done) break;
    }
  } finally {
    if (signal) signal.removeEventListener('abort', onAbort);
    // Thrown part way (an error event, a refusal): close the response now.
    reader.cancel().catch(() => {});
  }
}

/* A request whose reply is read as a stream: the response once it is
   accepted, or the provider's refusal as an error. `signal` stops it. */
async function _openStream(fetchFn, url, { headers = {}, body, key, label, signal }) {
  const signals = [AbortSignal.timeout(STREAM_TIMEOUT_MS), ...(signal ? [signal] : [])];
  let res;
  try {
    res = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream', ...headers },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.any(signals),
    });
  } catch (e) {
    if (signal && signal.aborted) fail('ESTOPPED', 'Stopped.');
    _failNoAnswer(e, label, key);
  }
  _refuseRedirect(res, label);
  if (!res.ok) throw _errorFor(res.status, await _replyText(res, label), key, label);
  if (!res.body) fail('EPROVIDER', label + ' sent no reply.');
  return res;
}

/* One provider's stream, read into a reply in nice-ai's shape. onText gets
   each new piece of the answer (not thinking). A stream that ends without
   the provider's finish, or carries an error, throws ECUTOFF. */
async function _readStream(kind, res, { onText, signal, label, key, model, custom }) {
  let text = '', stop = null, inTok = 0, outTok = 0, finished = false, version = null;
  // On a server of the user's own, the start waits until it is no thinking.
  let start = custom ? '' : null;
  const add = (t) => {
    if (typeof t !== 'string' || !t) return;
    if (start !== null) {
      start += t;
      t = _mayThink(start) ? '' : start.replace(THINKING, '');
      if (!t) return;
      start = null;
    }
    text += t;
    if (onText) onText(t);
  };
  const cut = (why) => fail('ECUTOFF', 'The reply was cut off' + (why ? ': ' + _redact(why, key) : '.'));
  try {
    for await (const { event, data } of _events(res, signal)) {
      if (kind === 'anthropic') {
        if (!data) continue;
        if (event === 'error' || data.type === 'error') cut((data.error && data.error.message) || 'the provider sent an error');
        if (data.type === 'message_start' && data.message) { inTok = (data.message.usage && data.message.usage.input_tokens) || 0; version = data.message.model || null; }
        else if (data.type === 'content_block_delta' && data.delta && data.delta.type === 'text_delta') add(data.delta.text);
        else if (data.type === 'message_delta') {
          if (data.delta && data.delta.stop_reason) stop = data.delta.stop_reason;
          // Declined, before any text or part way: not a finished reply.
          if (stop === 'refusal') _refused(label, data.delta, !!text);
          if (data.usage && data.usage.output_tokens) outTok = data.usage.output_tokens;
        } else if (data.type === 'message_stop') finished = true;
      } else if (kind === 'openai') {
        if (data === null) { finished = finished || !!stop; continue; }
        if (data.error) cut(data.error.message || 'the provider sent an error');
        const ch = (data.choices || [])[0];
        if (ch) {
          if (ch.delta && typeof ch.delta.content === 'string') add(ch.delta.content);
          if (ch.finish_reason === 'content_filter') fail('EPROVIDER', label + ' stopped the reply (content filter).');
          if (ch.finish_reason) { stop = ch.finish_reason; finished = true; }
        }
        if (data.usage) { inTok = data.usage.prompt_tokens || inTok; outTok = data.usage.completion_tokens || outTok; }
        if (data.model) version = data.model;
      } else {
        if (!data) continue;
        if (data.error) cut(data.error.message || 'the provider sent an error');
        if (!(data.candidates || []).length && data.promptFeedback && data.promptFeedback.blockReason) {
          fail('EPROVIDER', label + ' declined the request (' + data.promptFeedback.blockReason + ').');
        }
        const cand = (data.candidates || [])[0] || {};
        for (const part of (cand.content && cand.content.parts) || []) if (!part.thought) add(part.text);
        if (data.usageMetadata) { inTok = data.usageMetadata.promptTokenCount || inTok; outTok = data.usageMetadata.candidatesTokenCount || outTok; }
        if (data.modelVersion) version = data.modelVersion;
        if (cand.finishReason) {
          stop = cand.finishReason;
          finished = true;
          // Safety, recitation and the like end the reply part way: not a finished one.
          if (stop !== 'STOP' && stop !== 'MAX_TOKENS') fail('EPROVIDER', label + ' stopped the reply (' + stop + ').');
        }
      }
    }
  } catch (e) {
    if (signal && signal.aborted) fail('ESTOPPED', 'Stopped.');
    if (e instanceof LlmHostError) throw e;
    cut(e && e.message);
  }
  if (signal && signal.aborted) fail('ESTOPPED', 'Stopped.');
  if (!finished) cut();
  // It ended while it still waited.
  if (start) { const rest = start.replace(THINKING, ''); start = null; add(rest); }
  // Thinking that only its end gave away was shown as it came; it is not kept.
  if (custom) text = text.replace(THINKING, '');
  const max = stop === 'max_tokens' || stop === 'length' || stop === 'MAX_TOKENS';
  return { content: text ? [{ type: 'text', text }] : [], stop_reason: max ? 'max_tokens' : 'end_turn', usage: { input_tokens: inTok, output_tokens: outTok }, model: version || model };
}

async function chatStream(fetchFn, store, request, { onText, signal } = {}, endpoints) {
  const { body, provider, model, p, key, auth } = await _prepare(store, request, endpoints);
  // Tools and web searches come whole, as on nice-ai; so do the providers
  // this doesn't stream yet. Custom endpoints stream as OpenAI does.
  if (body.web_search === true || (Array.isArray(body.tools) && body.tools.length) || !(STREAMS.has(provider) || p.custom)) return chat(fetchFn, store, request, endpoints, { signal });
  if (signal && signal.aborted) fail('ESTOPPED', 'Stopped.');
  const opts = { headers: auth.headers, key, label: p.label, signal };
  let res;
  if (p.kind === 'anthropic') res = await _openStream(fetchFn, p.base + '/messages', { ...opts, body: _anthropicBody(model, body, { streamed: true }) });
  else if (p.kind === 'gemini') res = await _openStream(fetchFn, p.base + '/models/' + encodeURIComponent(model) + ':streamGenerateContent?alt=sse', { ...opts, body: _geminiBody(body, model, { streamed: true }) });
  else res = await _openStream(fetchFn, p.base + '/chat/completions', { ...opts, body: _openaiBody(p, model, body, { streamed: true }) });
  return _readStream(p.kind, res, { onText, signal, label: p.label, key, model, custom: p.custom });
}

/* ── The host the IPC handlers call ────────────────────────────────── */

function createLlmHost({ file, endpointsFile, safeStorage, fetch: fetchFn = globalThis.fetch }) {
  const store = new KeyStore(file, safeStorage);
  const endpoints = new EndpointStore(endpointsFile || path.join(path.dirname(file), 'endpoints.json'));
  const _isBuiltIn = (id) => typeof id === 'string' && Object.prototype.hasOwnProperty.call(PROVIDERS, id);
  return {
    /** [{ id, label, hasKey }] for the built-in providers, then the custom
        endpoints as { id, label, hasKey: true, custom: true, base, keyed }
        (hasKey: its models can be listed). Never a key. */
    providers: () => [
      ...Object.entries(PROVIDERS).map(([id, p]) => ({ id, label: p.label, hasKey: store.has(id) })),
      ...endpoints.list().map(e => ({ id: e.id, label: e.label, hasKey: true, custom: true, base: e.base, keyed: store.has(e.id) })),
    ],
    /** Checks the key by listing the provider's models, then saves it. Resolves to the models. */
    async setKey(providerId, key) {
      if (!_isBuiltIn(providerId)) fail('EINVAL', 'Unknown provider: ' + String(providerId));
      const p = PROVIDERS[providerId];
      const k = typeof key === 'string' ? key.trim() : '';
      if (k.length < 8 || k.length > 1024 || /\s/.test(k)) fail('EINVAL', 'That does not look like an API key.');
      if (!(await secureStoreAvailable(safeStorage))) fail('ENOSTORE', 'This computer has no secure key store available, so LaForge will not save the key.');
      const models = await listModels(fetchFn, p, k);
      await _checkKey(fetchFn, p, k, models);
      await store.set(providerId, k);
      return models;
    },
    /** A built-in provider's key removed, or a custom endpoint removed with its key. */
    clearKey(providerId) {
      if (_isBuiltIn(providerId)) return store.clear(providerId);
      // Check the whole list before removing the corresponding key.
      if (!endpoints.list({ forWrite: true }).some(e => e.id === providerId)) fail('EINVAL', 'Unknown provider: ' + String(providerId));
      store.clear(providerId);
      return endpoints.remove(providerId);
    },
    /** Adds a server that speaks OpenAI's chat API, once its model list
        answers. Resolves to { id, label, base, models, total }: total is
        how many the server listed, more than models when the list was cut. */
    async addEndpoint({ label, base, key } = {}) {
      const url = normalizeBase(base);
      const name = _cleanLabel(label) || new URL(url).host;
      const k = typeof key === 'string' ? key.trim() : '';
      if (k && (k.length > 1024 || /\s/.test(k))) fail('EINVAL', 'That does not look like an API key.');
      if (k && !(await secureStoreAvailable(safeStorage))) fail('ENOSTORE', 'This computer has no secure key store available, so LaForge will not save the key.');
      const list = endpoints.list({ forWrite: true });
      if (list.some(e => e.base === url)) fail('EINVAL', 'That server is already added.');
      const id = _newEndpointId(new Set(list.map(e => e.id)), url);
      const p = _endpointProvider({ id, label: name, base: url });
      const { models, total } = await _listModels(fetchFn, p, k || null);
      if (!models.length) fail('EPROVIDER', name + ' answered, but lists no models. Load or download a model there, then try again.');
      // The server first (it may be one too many), then its key: neither
      // is left behind without the other.
      // An id made from the address can be one this address had before. A
      // key still kept under it (the list of servers was lost, its keys
      // were not) is not this server's unless it was typed again now.
      if (!k && store.has(id)) store.clear(id);
      endpoints.add({ id, label: name, base: url });
      if (k) {
        try { await store.set(id, k); } catch (e) { try { endpoints.remove(id); } catch {} throw e; }
      }
      return { id, label: name, base: url, models, total };
    },
    /** The provider's models; with opts.withTotal, { models, total } (total: how many it listed). */
    async models(providerId, opts) {
      const eps = endpoints.map();
      const p = _provider(providerId, eps);
      const key = await store.get(providerId);
      if (!key && !p.custom) fail('ENOKEY', 'There is no ' + p.label + ' key.');
      const r = await _listModels(fetchFn, p, key, LIST_AGAIN_TIMEOUT_MS);
      return opts && opts.withTotal === true ? r : r.models;
    },
    chat: (body) => chat(fetchFn, store, body, endpoints),
    /** The same, the reply's text handed to onText as it comes; signal stops it (ESTOPPED). */
    chatStream: (body, opts) => chatStream(fetchFn, store, body, opts, endpoints),
  };
}

module.exports = { REPLY_MAX_CHARS, createLlmHost, normalizeBase, searchKind, STREAMS, KeyStore, secureStoreAvailable, LlmHostError, PROVIDERS, parseModel, _redact, _anthropicBody, _openaiBody, _geminiBody, _anthropicReply, _openaiReply, _geminiReply, computerMember, computerPlain, usesComputerToolset, COMPUTER_TOOLSET };
