/* ═══════════════════════════════════════════════════════════════════
   NICE — ChatShare
   A chat as a link: the conversation itself, compressed, in the link's
   #fragment (#/shared/<data>), so sharing needs no server and nothing is
   stored anywhere. The browser never sends a fragment to a server, so only
   people with the link can read it. It shows the chat as it was when the
   link was made; files go by name only.
   Format: 'z' + base64url(deflate-raw(JSON)), or 'j' + base64url(JSON)
   where the browser has no CompressionStream.
   JSON: { v: 1, t: title, m: [{ r: 'u' | 'a', x: text, md?: model id, f?: [names] }] }
═══════════════════════════════════════════════════════════════════ */
const ChatShare = (() => {
  const VERSION = 1;
  // Past this a link is too long to paste anywhere.
  const MAX_LINK = 1_500_000;
  // Some apps cut links past this; the share says so.
  const LONG_LINK = 8000;
  const TEXT_MAX = 200_000;
  const MESSAGES_MAX = 400;

  const _b64url = (bytes) => {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const _unb64url = (s) => {
    const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
    const out = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
    return out;
  };

  async function _pipe(bytes, stream) {
    const s = new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }).pipeThrough(stream);
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  const _canZip = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function'
    && typeof ReadableStream === 'function' && typeof Response === 'function';

  /** What a chat's link holds: its finished messages, text and files' names. */
  function pack(chat, messages) {
    const m = [];
    for (const x of messages || []) {
      if (x.status === 'pending' || (x.role !== 'user' && x.role !== 'assistant')) continue;
      const text = String(x.text || '').trim();
      const files = (x.files || []).map(f => String(f.name || '').slice(0, 200)).filter(Boolean);
      if (!text && !files.length) continue;
      m.push({
        r: x.role === 'user' ? 'u' : 'a',
        x: x.status === 'stopped' ? (text ? text + '\n\n_Stopped._' : '_Stopped._') : x.status === 'error' ? '_This reply failed._' : text,
        ...(x.role === 'assistant' && x.model ? { md: String(x.model) } : {}),
        ...(files.length ? { f: files } : {}),
      });
    }
    return { v: VERSION, t: String((chat && chat.title) || '').slice(0, 200), m };
  }

  /** The link's data for a chat. */
  async function encode(chat, messages) {
    const json = new TextEncoder().encode(JSON.stringify(pack(chat, messages)));
    if (_canZip()) {
      try { return 'z' + _b64url(await _pipe(json, new CompressionStream('deflate-raw'))); } catch { /* the plain form below */ }
    }
    return 'j' + _b64url(json);
  }

  /** The shared chat a link's data holds, checked, or null. */
  async function decode(data) {
    try {
      const s = String(data || '');
      if (!/^[zj][A-Za-z0-9_-]+$/.test(s) || s.length > MAX_LINK) return null;
      let bytes = _unb64url(s.slice(1));
      if (s[0] === 'z') { if (!_canZip()) return null; bytes = await _pipe(bytes, new DecompressionStream('deflate-raw')); }
      const o = JSON.parse(new TextDecoder().decode(bytes));
      if (!o || o.v !== VERSION || !Array.isArray(o.m)) return null;
      const messages = o.m.slice(0, MESSAGES_MAX).filter(x => x && (x.r === 'u' || x.r === 'a') && typeof x.x === 'string').map(x => ({
        role: x.r === 'u' ? 'user' : 'assistant',
        text: x.x.slice(0, TEXT_MAX),
        model: x.r === 'a' && typeof x.md === 'string' ? x.md.slice(0, 80) : null,
        files: Array.isArray(x.f) ? x.f.filter(n => typeof n === 'string').slice(0, 8).map(n => n.slice(0, 200)) : [],
      }));
      return { title: typeof o.t === 'string' ? o.t.slice(0, 200) : '', messages };
    } catch { return null; }
  }

  /** The whole link for a chat: { url, long } or { error: 'empty' | 'too-long' }. */
  async function link(chat, messages) {
    const data = await encode(chat, messages);
    if (pack(chat, messages).m.length === 0) return { error: 'empty' };
    // The desktop app's own page (nice://app) opens nowhere else, so a link
    // made there goes to the site.
    const desk = typeof window !== 'undefined' && window.NiceDesktop && window.NiceDesktop.isDesktop;
    const base = (typeof location !== 'undefined' && !desk ? location.origin + location.pathname : 'https://laforgeos.com/app/');
    const url = base + '#/shared/' + data;
    if (url.length > MAX_LINK) return { error: 'too-long' };
    return { url, long: url.length > LONG_LINK };
  }

  return { pack, encode, decode, link, MAX_LINK, LONG_LINK };
})();

if (typeof window !== 'undefined') window.ChatShare = ChatShare;
