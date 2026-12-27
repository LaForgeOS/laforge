/**
 * NICE Desktop — Code's browser
 *
 * One web page per window that the Code agent and the user share: the user
 * sees it in the Browser tab of Code's panel, and the agent opens, reads and
 * acts on it through NiceDesktop.browser. It is an Electron WebContentsView
 * owned by this process, laid over the spot the page reserves for it.
 *
 * The page it shows is any website, so it is kept apart from NICE:
 *  - its own session (cookies, storage, cache), never NICE's;
 *  - no preload, sandboxed, no Node, so it cannot reach NiceDesktop;
 *  - http and https only: it cannot open nice://, file:, or anything else;
 *  - no permissions (camera, location, notifications, ...), no Bluetooth,
 *    USB, HID or serial device choosers, and no downloads;
 *  - new windows open in the same view instead;
 *  - its dialogs (alert, confirm, prompt, "leave this page?") are answered
 *    at once and never shown, and the agent is told of them (dialogLine).
 * The scripts that read and point at the page run in an isolated world, so
 * the site's own scripts cannot see or change them.
 *
 * Opening, clicking, typing and keys can carry the site (host:port) the user
 * approved them for, and are refused when the page is on another one by the
 * time they run. A click lands only when the element it is for is what sits
 * at that point, never an overlay or a frame on top of it.
 *
 * Its session persists, so sites stay signed in between runs of the app.
 */

const PARTITION = 'persist:nice-code-browser';
const WORLD_ID = 1717;                 // the isolated world NICE's reading scripts run in, inside the web page
const LOAD_TIMEOUT_MS = 30000;
const SCRIPT_TIMEOUT_MS = 10000;
const SETTLE_MS = 400;                 // after a click or key, how long to look for a navigation
const TEXT_MAX = 20000;                // characters of page text the agent gets per read
const ELEMENTS_MAX = 250;              // interactive elements listed per read
const CONSOLE_MAX = 200;
const SHOT_MAX_WIDTH = 1280;           // screenshots wider than this are scaled down
const SHOT_JPEG_QUALITY = 70;
const PICK_TIMEOUT_MS = 10 * 60 * 1000;  // a pick nobody finishes ends on its own
const PICK_PAINT_MS = 150;            // after the toolbar goes, before the screenshot
const AGENT_INPUT_HOLD_MS = 300;       // how long the agent's input stays its own (see _asAgent)
const PICK_HTML_MAX = 6000;            // characters of the picked element's HTML
const PICK_TEXT_MAX = 600;
const DEFAULT_SIZE = { width: 1024, height: 768 };
const OWN_MS = 1000;                   // how long a load the user asked for has to start, to be theirs
const PICK_TAIL_MS = 500;               // how long after a pick a press in the page still belongs to it (a double click's second)
const EARLY_MS = 100;                  // how long before a load is heard to start its page may have taken the keyboard
const SHOW_WAIT_MS = 3000;             // how long input waits for the browser's first showing
const TAKEN_OVER_MS = 5000;            // how long open() waits for a page whose load another navigation took over
const REFUSAL_MS = 300;                // how long open() waits, its load over with no page, to hear that it was a file
const STOPPED_MS = 1000;               // how long open() waits, its page arrived, for the load to be said to have stopped
const STILL_LOADING = 'The page is still loading after ' + (LOAD_TIMEOUT_MS / 1000) + ' seconds.';
const NO_DOWNLOADS = 'This browser does not download files. Open the link in your own browser to save it.';
const NO_PAGE = 'This browser opens web pages only. Open the link in your own browser to use it.';
const REFUSALS = [NO_DOWNLOADS, NO_PAGE];
const NOT_LOADED = 'The page did not load.';
// Said to the agent only, with the page it is still on: neither is an
// error, and the pane has nothing to say of either.
const NO_EARLIER = 'There is no earlier page.';
const LOAD_STOPPED = 'The load was stopped before the page opened.';
// A click whose press went out and that the page never answered. It says
// the click was sent, so the agent does not click a second time once the
// dialog is answered.
const CLICK_UNANSWERED = 'The click was sent, but the page has not answered it in ' + (SCRIPT_TIMEOUT_MS / 1000) + ' seconds. It is probably showing a dialog (a print dialog, say) that the user has to answer. Do not click again: ask the user to answer it, then read the page.';

// The page's own dialogs (alert, confirm, prompt, "leave this page?") are
// answered at once, as a page that nobody is looking at would have them
// answered: an alert is closed, a confirm is cancelled, a prompt gets no
// text, and the page is left. Nothing waits for the user. The agent is told
// of each in the result of its next browser call, the page's words cut short.
const DIALOG_TEXT_MAX = 200;           // characters of a dialog's message the agent gets
const DIALOGS_MAX = 5;                 // dialogs told of per result; the rest are counted
// Electron replaces the main frame's prompt() with one that throws ("prompt()
// is not supported."), before the page's first script runs and before the
// main process could hear of it. Frames keep Chromium's own, which
// disableDialogs answers with no text. So the main frame's is put back to
// that, through the DevTools protocol (no preload): a script run in each new
// page, after Electron's, has prompt() hand its message to a world of this
// browser's own and return null; there Chromium's prompt() asks, and is
// answered and heard as a frame's is. With no debugger to set that up, the
// page still gets the error, which is all that is heard of it then.
const PROMPT_UNSUPPORTED = /^Uncaught Error: prompt\(\) is not supported\.?$/;
const PROMPT_EVENT = '__laforge_prompt__';
const PROMPT_WORLD = 'laforge-dialogs';
function pagePrompt(name) {
  if (window.top !== window) return;
  const doc = document;
  const send = EventTarget.prototype.dispatchEvent;
  const Ev = CustomEvent;
  window.prompt = function prompt(message) {
    try { send.call(doc, new Ev(name, { detail: message === undefined ? '' : String(message) })); } catch {}
    return null;
  };
}
function worldPrompt(name) {
  if (window.top !== window) return;
  document.addEventListener(name, (e) => {
    e.stopImmediatePropagation();
    prompt(typeof e.detail === 'string' ? e.detail : '');
  }, true);
}
const PROMPT_SETUP = [
  // New documents run the scripts only while the Page domain is on.
  ['Page.enable', {}],
  ['Page.addScriptToEvaluateOnNewDocument', { source: '(' + pagePrompt + ')(' + JSON.stringify(PROMPT_EVENT) + ')', runImmediately: true }],
  ['Page.addScriptToEvaluateOnNewDocument', { source: '(' + worldPrompt + ')(' + JSON.stringify(PROMPT_EVENT) + ')', worldName: PROMPT_WORLD, runImmediately: true }],
];

/** What the agent is told of one of the page's dialogs, or null for a kind it does not know. */
function dialogLine(kind, message) {
  let text = String(message == null ? '' : message).replace(/\s+/g, ' ').trim();
  if (text.length > DIALOG_TEXT_MAX) text = text.slice(0, DIALOG_TEXT_MAX - 1).trimEnd() + '…';
  const said = text ? ': ' + JSON.stringify(text) + '.' : ' with no message.';
  switch (kind) {
    case 'alert': return 'The page showed an alert' + said + ' It was closed.';
    case 'confirm': return 'The page asked to confirm' + said + ' It was answered Cancel.';
    case 'prompt': return 'The page asked for text' + said + ' It was answered Cancel, with no text.';
    case 'prompt-unsupported': return 'The page called prompt(), which this browser does not support: the page got an error, not an answer.';
    case 'beforeunload': return 'The page asked to be stayed on ("leave this page?"). It was left.';
    default: return null;
  }
}

// Addresses typed without a scheme that load over http: this machine.
// CodeTools.siteOf keeps the same rule, so a site is approved by the host
// it loads as.
const LOCAL_HOST = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\]|[a-z0-9-]+\.localhost)(:\d+)?$/i;

const _err = (code, message) => Object.assign(new Error(message), { code });

/** True for an http or https URL. */
function isWebUrl(url) {
  try { const u = new URL(String(url)); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; }
}

/**
 * What the user or the agent typed, as a URL to load, or null.
 * "localhost:3000" becomes http://localhost:3000/, "example.com/docs"
 * https://example.com/docs. Only http and https, and never a URL with a
 * user name or password in it.
 */
function normalizeUrl(raw) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s || /\s/.test(s)) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    const hostPart = s.split(/[/?#]/)[0];
    if (LOCAL_HOST.test(hostPart)) s = 'http://' + s;
    else if (/^[^/?#]+\.[a-z]{2,}(:\d+)?$/i.test(hostPart) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(hostPart)) s = 'https://' + s;
    else return null;
  }
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password || !u.hostname) return null;
  return u.href;
}

/** The host (with any port) of a web URL, or ''. */
function hostOf(url) {
  try { const u = new URL(String(url)); return (u.protocol === 'http:' || u.protocol === 'https:') ? u.host : ''; } catch { return ''; }
}

const KEY_NAMES = {
  enter: 'Enter', return: 'Enter', tab: 'Tab', escape: 'Escape', esc: 'Escape', backspace: 'Backspace',
  delete: 'Delete', space: 'Space', up: 'Up', down: 'Down', left: 'Left', right: 'Right',
  arrowup: 'Up', arrowdown: 'Down', arrowleft: 'Left', arrowright: 'Right',
  home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown',
};
// For the DevTools protocol's key events: the DOM key name, the Windows
// virtual key code Chromium matches on, and the modifier bits.
const CDP_KEYS = {
  Enter: ['Enter', 13], Tab: ['Tab', 9], Escape: ['Escape', 27], Backspace: ['Backspace', 8], Delete: ['Delete', 46],
  Space: [' ', 32], Up: ['ArrowUp', 38], Down: ['ArrowDown', 40], Left: ['ArrowLeft', 37], Right: ['ArrowRight', 39],
  Home: ['Home', 36], End: ['End', 35], PageUp: ['PageUp', 33], PageDown: ['PageDown', 34],
};
const CDP_MODIFIER_BITS = { alt: 1, control: 2, meta: 4, shift: 8 };
// Signs, by the key that types them on a US keyboard: [virtual key code,
// code]. A sign's own character code is some other key's (".": Delete's,
// "'": the right arrow's), and a page that reads keyCode would see that key.
const CDP_SIGN_KEYS = [
  [';:', 186, 'Semicolon'], ['=+', 187, 'Equal'], [',<', 188, 'Comma'], ['-_', 189, 'Minus'], ['.>', 190, 'Period'],
  ['/?', 191, 'Slash'], ['`~', 192, 'Backquote'], ['[{', 219, 'BracketLeft'], ['\\|', 220, 'Backslash'], [']}', 221, 'BracketRight'],
  ['\'"', 222, 'Quote'],
  ...[')', '!', '@', '#', '$', '%', '^', '&', '*', '('].map((ch, i) => [ch, 48 + i, 'Digit' + i]),
].reduce((m, [chars, vk, code]) => { for (const ch of chars) m[ch] = [vk, code]; return m; }, {});

/** A parseKey result as { key, code, windowsVirtualKeyCode, modifiers, text } for Input.dispatchKeyEvent. */
function cdpKey(k) {
  let key, vk;
  if (CDP_KEYS[k.keyCode]) [key, vk] = CDP_KEYS[k.keyCode];
  else if (/^F\d+$/.test(k.keyCode)) { key = k.keyCode; vk = 111 + Number(k.keyCode.slice(1)); }
  else {
    key = k.char || k.keyCode;
    const sign = CDP_SIGN_KEYS[k.keyCode];
    // Letters and digits are their own codes; any other character has none.
    vk = sign ? sign[0] : /^[a-z0-9]$/i.test(k.keyCode) ? k.keyCode.toUpperCase().charCodeAt(0) : 0;
  }
  const mods = k.modifiers.reduce((n, m) => n | (CDP_MODIFIER_BITS[m] || 0), 0);
  const code = /^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() : /^\d$/.test(key) ? 'Digit' + key : key === ' ' ? 'Space' : CDP_SIGN_KEYS[key] ? CDP_SIGN_KEYS[key][1] : key;
  return { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mods, text: k.char || undefined };
}

/**
 * The editing command a shortcut stands for on a Mac, for the DevTools
 * protocol's key event: there the key alone edits nothing, the command has
 * to travel with it. ctrl counts as cmd, as the same shortcut is written
 * for other systems. Select all, undo and redo only: copy, cut and paste
 * would read or replace the user's clipboard.
 */
function macCommands(k) {
  const mods = k.modifiers.filter(m => m !== 'shift');
  if (mods.length !== 1 || (mods[0] !== 'meta' && mods[0] !== 'control')) return null;
  const key = String(k.keyCode).toLowerCase(), shift = k.modifiers.includes('shift');
  if (key === 'a' && !shift) return ['selectAll'];
  if (key === 'z') return [shift ? 'redo' : 'undo'];
  return null;
}

const MODIFIERS = { ctrl: 'control', control: 'control', shift: 'shift', alt: 'alt', option: 'alt', cmd: 'meta', command: 'meta', meta: 'meta', super: 'meta' };

/**
 * "Enter", "ctrl+a", "Shift+Tab" → { keyCode, modifiers, char } for
 * webContents.sendInputEvent, or null for something it does not know.
 * `char` is the text a key types (a letter, a space, Enter's \r), sent as a
 * char event so forms submit and fields fill as if typed.
 */
function parseKey(spec) {
  const parts = String(spec || '').trim().split('+').map(p => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const modifiers = [];
  for (const p of parts.slice(0, -1)) {
    const m = MODIFIERS[p.toLowerCase()];
    if (!m) return null;
    if (!modifiers.includes(m)) modifiers.push(m);
  }
  const last = parts[parts.length - 1];
  const named = KEY_NAMES[last.toLowerCase()];
  const fn = /^f([1-9]|1[0-2])$/i.test(last) ? last.toUpperCase() : null;
  let keyCode, char = null;
  if (named) { keyCode = named; char = named === 'Enter' ? '\r' : named === 'Space' ? ' ' : null; }
  else if (fn) keyCode = fn;
  else if (last.length === 1) { keyCode = last; char = last; }
  else return null;
  // A shortcut (ctrl+a) types nothing; shift alone still types its key, as a capital.
  if (modifiers.some(m => m !== 'shift')) char = null;
  else if (char && modifiers.includes('shift')) char = char.toUpperCase();
  return { keyCode, modifiers, char };
}

/* ── Scripts run in the page's isolated world ──
   Written as functions so tests can run them in jsdom; the host sends their
   source. Refs live in a Map in the isolated world: the page's scripts
   cannot see it, and a new document starts it empty. */

function pageSnapshot(opts) {
  const o = opts || {};
  const W = window;
  const privateFields = () => document.querySelector('input[type="password"], input[autocomplete="one-time-code"], input[autocomplete^="cc-"]');
  if (o.chat && (!o.expectUrl || location.href !== o.expectUrl || privateFields())) {
    return { error: 'EPRIVATE' };
  }
  if (!W.__niceRefs || W.__niceRefsDoc !== document) { W.__niceRefs = new Map(); W.__niceRefsDoc = document; W.__niceRefSeq = 0; W.__niceRefOf = new WeakMap(); }
  const refs = W.__niceRefs;
  const SEL = 'a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], [role="combobox"], [role="textbox"], [contenteditable=""], [contenteditable="true"], [onclick], [tabindex]:not([tabindex="-1"])';
  const editable = (el) => !!el.isContentEditable || ['', 'true', 'plaintext-only'].includes(el.getAttribute('contenteditable'));
  const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 && r.height <= 0 && el.getClientRects().length === 0) return false;
    const cs = W.getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  };
  const labelOf = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria) return aria;
    const by = el.getAttribute('aria-labelledby');
    if (by) { const t = by.split(/\s+/).map(id => { const x = document.getElementById(id); return x ? x.textContent : ''; }).join(' '); if (t.trim()) return t; }
    if (el.labels && el.labels.length) return el.labels[0].textContent;
    if (el.tagName === 'INPUT' && /^(submit|button|reset)$/i.test(el.type)) return el.value;
    const img = el.querySelector('img[alt]');
    if (img && !el.textContent.trim()) return img.getAttribute('alt');
    return el.textContent || el.getAttribute('title') || el.getAttribute('placeholder') || el.getAttribute('name') || '';
  };
  const roleOf = (el) => {
    const r = el.getAttribute('role');
    if (r) return r;
    const t = el.tagName.toLowerCase();
    if (t === 'a') return 'link';
    if (t === 'input') { const ty = (el.type || 'text').toLowerCase(); return ty === 'checkbox' || ty === 'radio' ? ty : /^(submit|button|reset|image)$/.test(ty) ? 'button' : 'textbox'; }
    if (t === 'textarea') return 'textbox';
    if (t === 'select') return 'combobox';
    if (t === 'summary') return 'button';
    if (editable(el)) return 'textbox';
    return t === 'button' ? 'button' : 'clickable';
  };
  const elements = [];
  // A chat gets only named links and buttons. A ref can be reused
  // after navigation or its label or target can change under an open
  // permission dialog. Check the original element in this same world.
  const current = o.chat && new WeakSet();
  if (o.chat) {
    W.__niceChatTarget = (el, expected) => current.has(el) && !privateFields() &&
      !el.disabled && !el.form && !editable(el) && visible(el) &&
      clip(labelOf(el), 80) === expected.name && roleOf(el) === expected.role &&
      (el.href || '') === (expected.href || '');
  }
  const cap = o.elementsMax || 250;
  let found = [...document.querySelectorAll(SEL)].filter(el => !el.disabled && visible(el));
  const more = Math.max(0, found.length - cap);
  if (more) {
    // More than can be listed: what is in view comes first, so the rest
    // can be reached by scrolling and reading again.
    const inView = (el) => { const r = el.getBoundingClientRect(); return r.top + r.height > 0 && r.top < W.innerHeight && r.left + r.width > 0 && r.left < W.innerWidth; };
    const seen = new Set(found.filter(inView));
    found = [...seen, ...found.filter(el => !seen.has(el))].slice(0, cap);
  }
  for (const el of found) {
    let ref = W.__niceRefOf.get(el);
    if (!ref) { ref = String(++W.__niceRefSeq); W.__niceRefOf.set(el, ref); refs.set(ref, el); }
    const role = roleOf(el);
    const item = { ref, role, name: clip(labelOf(el), 80) };
    if (o.chat) {
      if (!item.name || item.name.endsWith('…') || editable(el) || el.form) continue;
      if (role === 'link' && el.tagName === 'A' && /^https?:$/.test(el.protocol) &&
        !el.username && !el.password && el.href.length <= 500) item.href = el.href;
      else if (role !== 'button' || el.tagName !== 'BUTTON') continue;
      current.add(el);
      elements.push(item);
      continue;
    }
    if (role === 'link') item.href = clip(el.href, 200);
    if (role === 'textbox' || role === 'combobox') {
      // A dropdown is known by the words of its options, as the user sees them.
      const picked = el.tagName === 'SELECT' ? el.selectedOptions[0] : null;
      const v = el.tagName === 'SELECT' ? (picked ? picked.text : '') : editable(el) ? el.textContent : el.value;
      if (v) item.value = clip(el.type === 'password' ? '••••' : v, 80);
      if (el.getAttribute('placeholder')) item.placeholder = clip(el.getAttribute('placeholder'), 60);
      // Not the ones the user cannot choose: switched off, or in a group that is.
      if (el.tagName === 'SELECT') item.options = [...el.options].filter(op => !op.disabled && !(op.parentElement && op.parentElement.tagName === 'OPTGROUP' && op.parentElement.disabled)).slice(0, 20).map(op => clip(op.text, 40));
    }
    if (role === 'checkbox' || role === 'radio') item.checked = !!el.checked || el.getAttribute('aria-checked') === 'true';
    elements.push(item);
  }
  const body = document.body;
  let text = '';
  const max = o.textMax || 20000;
  if (o.chat && body) {
    // innerText also includes textarea defaults and editable regions.
    // Never copy fields, scripts, hidden text, or form contents into chat.
    const parts = [];
    let size = 0;
    const walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let node; size < max && (node = walk.nextNode());) {
      const el = node.parentElement;
      if (!el || el.closest('form,input,textarea,select,script,style,noscript,[contenteditable],[aria-hidden="true"],[hidden]') || !visible(el)) continue;
      const part = node.textContent.trim().slice(0, max - size);
      if (part) { parts.push(part); size += part.length + 1; }
    }
    text = parts.join('\n');
  } else if (body) text = body.innerText || body.textContent || '';
  text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  // `textFrom`: how many characters to skip, to read on where a read was cut.
  const from = Math.min(Math.max(0, Math.floor(Number(o.textFrom) || 0)), text.length);
  return {
    url: location.href, title: document.title,
    text: text.slice(from, from + max), textFrom: from, textCut: Math.max(0, text.length - from - max),
    elements, moreElements: more,
    scroll: { y: Math.round(W.scrollY), height: Math.round(document.documentElement.scrollHeight), view: Math.round(W.innerHeight) },
  };
}

// Finds a ref from the last read, scrolls it into view and says where its
// middle is, for a click. `focus` also focuses it; `select` selects what it
// holds, so typed text replaces it.
function pageLocate(args) {
  const W = window;
  const refs = (W.__niceRefsDoc === document && W.__niceRefs) || null;
  const el = refs && refs.get(String(args.ref));
  if (!el) return { error: 'ENOREF' };
  if (!el.isConnected) return { error: 'EGONE' };
  if (args.expectElement && (location.href !== args.expectUrl ||
    !W.__niceChatTarget || !W.__niceChatTarget(el, args.expectElement))) return { error: 'EGONE' };
  // 'instant': on a page with smooth scrolling the element would be
  // measured where it was, before the page had moved.
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  // A link that wraps has a box around both its lines, whose middle lies
  // on the words beside it: the click goes to its first line.
  const lines = [...el.getClientRects()].filter(q => q.width > 0 && q.height > 0);
  const r = lines.length > 1 ? lines[0] : el.getBoundingClientRect();
  if (args.hitTest) {
    // What a click at the middle would land on. It counts when that is the
    // element, something inside it, or a label for it.
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    const ok = hit && (hit === el || el.contains(hit) || (hit.closest && hit.closest('label') && hit.closest('label').control === el));
    if (!ok) {
      const what = !hit ? 'nothing' : hit.tagName === 'IFRAME' ? 'a frame from another page' : (hit.getAttribute('aria-label') || (hit.textContent || '').trim() || hit.tagName.toLowerCase()).replace(/\s+/g, ' ').slice(0, 60);
      return { error: 'EOBSCURED', by: what };
    }
  }
  if (args.focus && typeof el.focus === 'function') {
    // Where the keyboard was before, when focusing this element did not
    // move it: the check made before typing tells text that would still go
    // there from text that goes into this element. When it did move, a
    // field that has the keyboard afterwards was given it by this element
    // or its click, though it be the one typed in before (a grid's cells
    // that share one editor).
    const before = document.activeElement;
    el.focus();
    W.__niceWas = document.activeElement === before ? before : null;
  }
  if (args.select) {
    if (typeof el.select === 'function') el.select();
    else if (el.isContentEditable) { const range = document.createRange(); range.selectNodeContents(el); const s = W.getSelection(); s.removeAllRanges(); s.addRange(range); }
  }
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: r.width, h: r.height, vw: W.innerWidth, vh: W.innerHeight, tag: el.tagName, type: el.tagName === 'INPUT' ? String(el.type || '').toLowerCase() : '', editable: !!el.isContentEditable || ['', 'true', 'plaintext-only'].includes(el.getAttribute('contenteditable')) };
}

// Asked before text is typed for a ref, after the element was focused or
// clicked: would the typing go into it? Yes when what has the keyboard takes
// typing and is the element, inside it, or a field its click moved the
// keyboard to (a search box it opened). No when nothing that takes typing
// has it, or it is still in the field typed in before: the text would land
// there. `caret` puts the caret at the end first (a click leaves it where
// it landed).
function pageField(args) {
  const W = window;
  const el = (W.__niceRefsDoc === document && W.__niceRefs && W.__niceRefs.get(String(args.ref))) || null;
  const was = W.__niceWas;
  delete W.__niceWas;
  const top = document.activeElement;
  if (!el || !top) return { ok: false };
  let a = top;
  while (a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
  const tag = a.tagName;
  // A custom element or a frame may keep its field where it cannot be
  // seen from here (an editor in a frame of its own).
  const typable = tag === 'TEXTAREA' ? !a.readOnly
    : tag === 'INPUT' ? !a.readOnly && !/^(checkbox|radio|button|submit|reset|image|file|range|color|hidden)$/i.test(a.type)
      : !!a.isContentEditable || tag.includes('-') || tag === 'IFRAME';
  if (!typable || !(top === el || el.contains(top) || top !== was)) return { ok: false };
  if (args.caret && typeof a.setSelectionRange === 'function' && typeof a.value === 'string') { try { a.setSelectionRange(a.value.length, a.value.length); } catch (e) {} }
  return { ok: true };
}

// Chooses the option of a <select> whose words (or value) are `text`, as
// the user choosing it would: the page hears input and change. A dropdown
// takes no typing, and its menu is drawn outside the page, where a click
// cannot follow.
function pageChoose(args) {
  const W = window;
  const refs = (W.__niceRefsDoc === document && W.__niceRefs) || null;
  const el = refs && refs.get(String(args.ref));
  if (!el) return { error: 'ENOREF' };
  if (!el.isConnected) return { error: 'EGONE' };
  const words = (t) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
  const want = words(args.text).toLowerCase();
  // The user cannot choose an option that is switched off, or one in a group that is.
  const off = (x) => x.disabled || !!(x.parentElement && x.parentElement.tagName === 'OPTGROUP' && x.parentElement.disabled);
  const options = el.disabled ? [] : [...el.options].filter(x => !off(x));
  const op = options.find(x => words(x.text).toLowerCase() === want) || options.find(x => words(x.value).toLowerCase() === want);
  // A few of the choices, cut short: enough to put the choice right, and
  // no room for a page to say much in the error they are quoted in.
  if (!op) return { error: 'ENOOPTION', options: options.slice(0, 12).map(x => words(x.text).slice(0, 40)), more: Math.max(0, options.length - 12) };
  if (!op.selected) {
    op.selected = true;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return { chosen: words(op.text) };
}

function pageScroll(args) {
  const W = window;
  const up = args.direction === 'up';
  const at = W.scrollY;
  // 'instant': a page with smooth scrolling would be read where it was.
  W.scrollBy({ top: (up ? -1 : 1) * Math.round(W.innerHeight * 0.8), behavior: 'instant' });
  if (W.scrollY === at && typeof document.elementFromPoint === 'function') {
    // The window did not move: the page may scroll inside a box of its own
    // (most web apps). The one under the middle of the view is scrolled.
    for (let el = document.elementFromPoint(W.innerWidth / 2, W.innerHeight / 2); el && el !== document.documentElement; el = el.parentElement) {
      if (el.scrollHeight <= el.clientHeight + 1 || !/^(auto|scroll)$/.test(W.getComputedStyle(el).overflowY) || typeof el.scrollBy !== 'function') continue;
      const was = el.scrollTop;
      el.scrollBy({ top: (up ? -1 : 1) * Math.round(el.clientHeight * 0.8), behavior: 'instant' });
      if (el.scrollTop !== was) return { y: Math.round(el.scrollTop), height: Math.round(el.scrollHeight), view: Math.round(el.clientHeight) };
    }
  }
  return { y: Math.round(W.scrollY), height: Math.round(document.documentElement.scrollHeight), view: Math.round(W.innerHeight) };
}

// The user points at an element, or marks the page up, for the prompt:
// a toolbar and a layer over the page, in a closed shadow root the page's
// scripts can't look into. Only the user's own input counts (isTrusted),
// so the page can't pick for them. Resolves with the element picked (its
// selector, HTML, styles, size), { marks: true } when only marks are sent,
// or { cancelled: true }; the marks and the picked outline stay on screen
// for the host's screenshot until pageUnpick.
function pagePick(args) {
  const W = window, D = document;
  if (W.__nicePick) W.__nicePick.cancel();
  // A new pick's clicks are its own: what the last one still kept from the page ends here.
  if (W.__nicePickTail) W.__nicePickTail();
  const BLUE = '#2563eb';
  const COLORS = [['Red', '#e5484d'], ['Orange', '#f2802f'], ['Yellow', '#f5c518'], ['Green', '#4caf50'], ['Blue', '#3b82f6'], ['Black', '#1f1f1f'], ['White', '#ffffff']];
  const LIGHT = ['#ffffff', '#f5c518'];   // inks that need a dark backing behind text
  const WIDTHS = [['Thin', 2], ['Medium', 4], ['Thick', 8]];
  const htmlMax = args.htmlMax || 6000, textMax = args.textMax || 600, tailMs = args.tailMs || 500;
  return new Promise((resolve) => {
    const host = D.createElement('div');
    const root = host.attachShadow({ mode: 'closed' });
    const css = (el, props) => { for (const k in props) el.style.setProperty(k, props[k], 'important'); return el; };
    const make = (tag, props) => css(D.createElement(tag), props || {});
    css(host, { position: 'fixed', inset: '0', 'z-index': '2147483647', 'pointer-events': 'none', margin: '0', padding: '0', border: '0', background: 'transparent' });
    const dpr = W.devicePixelRatio || 1;
    const canvas = make('canvas', { position: 'fixed', inset: '0', width: '100vw', height: '100vh', 'pointer-events': 'none', cursor: 'crosshair' });
    canvas.width = Math.round(W.innerWidth * dpr); canvas.height = Math.round(W.innerHeight * dpr);
    const g = canvas.getContext('2d');
    if (g) { g.scale(dpr, dpr); g.lineCap = 'round'; g.lineJoin = 'round'; }
    const box = make('div', { position: 'fixed', display: 'none', border: '2px solid ' + BLUE, background: 'rgba(37,99,235,0.08)', 'border-radius': '2px', 'pointer-events': 'none', 'box-sizing': 'border-box' });
    const label = make('div', { position: 'fixed', display: 'none', 'pointer-events': 'none', background: BLUE, color: '#fff', font: '600 11px/1.4 -apple-system, system-ui, sans-serif', padding: '2px 6px', 'border-radius': '4px', 'white-space': 'nowrap' });
    const bar = make('div', { position: 'fixed', left: '50%', bottom: '24px', transform: 'translateX(-50%)', display: 'flex', gap: '4px', padding: '6px', background: '#fff', 'border-radius': '14px', border: '1px solid rgba(0,0,0,0.12)', 'box-shadow': '0 6px 24px rgba(0,0,0,0.18)', 'pointer-events': 'auto', font: '13px -apple-system, system-ui, sans-serif', 'align-items': 'center', 'max-width': 'calc(100vw - 16px)', 'box-sizing': 'border-box', 'z-index': '2' });
    const ICONS = {
      select: ['M5 3l14 7-6 2-2 6z'],
      pen: ['M16 3l5 5L8 21H3v-5z', 'M13 6l5 5'],
      rect: ['M4 4h16v16H4z'],
      text: ['M5 6V4h14v2', 'M12 4v16', 'M9 20h6'],
      send: ['M5 12l5 5L20 7'],
      close: ['M6 6l12 12', 'M18 6L6 18'],
    };
    const NAMES = { select: 'Select an element', pen: 'Draw', rect: 'Rectangle', text: 'Text', color: 'Color', width: 'Line width', send: 'Add to chat', close: 'Close' };
    let ink = COLORS[0][1], lineW = WIDTHS[1][1];
    const svgOf = (paths, filled) => {
      const svg = D.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '20'); svg.setAttribute('height', '20');
      svg.setAttribute('fill', filled ? 'currentColor' : 'none'); svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.75'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
      for (const d of paths) { const path = D.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', d); svg.appendChild(path); }
      return svg;
    };
    const swatch = (color, size) => make('span', { display: 'inline-block', width: size + 'px', height: size + 'px', 'border-radius': '50%', background: color, 'box-sizing': 'border-box', border: color === '#ffffff' ? '1.5px solid #888' : '0', 'flex-shrink': '0' });
    const stroke = (w) => make('span', { display: 'inline-block', width: '20px', height: w + 'px', 'border-radius': w + 'px', background: '#111', 'flex-shrink': '0' });
    const buttons = {};
    for (const k of ['select', 'pen', 'rect', 'text', 'color', 'width', 'send', 'close']) {
      const b = make('button', { display: 'flex', 'align-items': 'center', 'justify-content': 'center', 'min-width': '36px', height: '36px', padding: k === 'send' ? '0 12px' : '0', border: '0', 'border-radius': '10px', background: k === 'send' ? '#f2f2f2' : 'transparent', color: '#111', cursor: 'pointer', font: '500 14px -apple-system, system-ui, sans-serif', 'white-space': 'nowrap' });
      b.type = 'button'; b.title = NAMES[k]; b.setAttribute('aria-label', NAMES[k]);
      if (k === 'send') {
        // Its words when there is room, a check when the panel is narrow.
        const words = make('span', {}); words.textContent = NAMES[k];
        const tick = svgOf(ICONS.send); tick.style.setProperty('display', 'none', 'important');
        b.append(words, tick); b._words = words; b._tick = tick;
      } else if (ICONS[k]) b.appendChild(svgOf(ICONS[k], k === 'select'));
      if (k === 'color' || k === 'width') { b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false'); }
      buttons[k] = b; bar.appendChild(b);
    }
    // The browser panel can be 320px wide: there the toolbar packs tighter.
    const fit = () => { pack(false); if (bar.scrollWidth > W.innerWidth - 16) pack(true); };
    const pack = (narrow) => {
      css(bar, { gap: narrow ? '0px' : '4px', padding: narrow ? '4px' : '6px', bottom: narrow ? '12px' : '24px' });
      for (const k in buttons) css(buttons[k], { 'min-width': narrow ? '32px' : '36px', height: narrow ? '32px' : '36px' });
      css(buttons.send, { padding: narrow ? '0' : '0 12px', background: narrow ? 'transparent' : '#f2f2f2' });
      buttons.send._words.style.setProperty('display', narrow ? 'none' : 'inline', 'important');
      buttons.send._tick.style.setProperty('display', narrow ? 'inline' : 'none', 'important');
    };
    // The colour and width menus open above the toolbar, as Claude's do.
    const menu = make('div', { position: 'absolute', bottom: 'calc(100% + 8px)', display: 'none', 'flex-direction': 'column', padding: '6px', background: '#fff', 'border-radius': '14px', border: '1px solid rgba(0,0,0,0.12)', 'box-shadow': '0 6px 24px rgba(0,0,0,0.18)', 'min-width': '180px', 'overflow-y': 'auto', 'box-sizing': 'border-box' });
    menu.setAttribute('role', 'menu');
    bar.appendChild(menu);
    let menuFor = null;
    const paintPickers = () => {
      buttons.color.replaceChildren(swatch(ink, 20));
      buttons.width.replaceChildren(stroke(lineW));
      const on = marks;
      css(buttons.send, { opacity: on ? '1' : '0.45', cursor: on ? 'pointer' : 'default' });
      buttons.send.setAttribute('aria-disabled', on ? 'false' : 'true');
    };
    const closeMenu = (refocus) => {
      const was = menuFor;
      menuFor = null; css(menu, { display: 'none' });
      if (refocus && was) (typing || buttons[was]).focus();
      for (const k of ['color', 'width']) { css(buttons[k], { background: 'transparent' }); buttons[k].setAttribute('aria-expanded', 'false'); }
    };
    const openMenu = (which) => {
      if (menuFor === which) { closeMenu(); return; }
      menuFor = which;
      const list = which === 'color' ? COLORS : WIDTHS;
      const current = which === 'color' ? ink : lineW;
      const items = list.map(([name, v]) => {
        const it = make('button', { display: 'flex', 'align-items': 'center', gap: '12px', height: '40px', 'flex-shrink': '0', padding: '0 10px', border: '0', 'border-radius': '8px', background: 'transparent', color: '#111', cursor: 'pointer', font: '15px -apple-system, system-ui, sans-serif', 'text-align': 'left' });
        it.type = 'button'; it.setAttribute('role', 'menuitemradio'); it.setAttribute('aria-checked', v === current ? 'true' : 'false');
        it.dataset.menu = which; it.dataset.value = String(v);
        const name_ = make('span', { flex: '1' }); name_.textContent = name;
        const tick = make('span', { width: '18px', color: BLUE, visibility: v === current ? 'visible' : 'hidden' });
        tick.appendChild(svgOf(['M5 12l5 5L20 7']));
        it.append(which === 'color' ? swatch(v, 22) : stroke(v), name_, tick);
        it.addEventListener('mouseenter', () => css(it, { background: 'rgba(0,0,0,0.05)' }));
        it.addEventListener('mouseleave', () => css(it, { background: 'transparent' }));
        return it;
      });
      menu.replaceChildren(...items);
      menu.setAttribute('aria-label', NAMES[which]);
      const b = buttons[which];
      // Above the toolbar, scrolling when the page is too short for all of it,
      // and inside the window sideways.
      const room = Math.max(120, bar.getBoundingClientRect().top - 16);
      const barLeft = bar.getBoundingClientRect().left;
      const want = b.offsetLeft + b.offsetWidth / 2 - 90;
      const left = Math.min(Math.max(want, 8 - barLeft), W.innerWidth - 8 - 180 - barLeft);
      css(menu, { display: 'flex', left: left + 'px', 'max-height': room + 'px' });
      for (const k of ['color', 'width']) { css(buttons[k], { background: k === which ? 'rgba(0,0,0,0.08)' : 'transparent' }); buttons[k].setAttribute('aria-expanded', k === which ? 'true' : 'false'); }
      const on = items.find(it => it.getAttribute('aria-checked') === 'true') || items[0];
      if (on) on.focus();
    };
    // Arrow keys move through an open menu.
    menu.addEventListener('keydown', (e) => {
      if (!e.isTrusted || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
      e.preventDefault();
      const items = [...menu.children];
      const at = items.indexOf(root.activeElement);
      const next = items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length];
      if (next) next.focus();
    });
    // An open text box takes the colour and size as they change.
    const textStyle = () => {
      const back = LIGHT.includes(ink) ? '#1f1f1f' : '#ffffff';
      const size = 12 + lineW * 2;
      return { back, size, font: '600 ' + size + 'px -apple-system, system-ui, sans-serif' };
    };
    const restyleTyping = () => {
      if (!typing) return;
      const t = textStyle();
      css(typing, { font: t.font, color: ink, background: t.back, border: '1px solid ' + ink, top: (typing._y - t.size) + 'px' });
    };
    root.append(canvas, box, label, bar);
    (D.body || D.documentElement).appendChild(host);
    // What happens on the layer stays on it: the page's own bubbling
    // handlers never see the toolbar, the marks or the typed text. (A
    // capture listener the page set on window or document still sees the
    // event first; nothing in the page can stop that.)
    for (const t of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'contextmenu', 'keydown', 'keypress', 'keyup', 'input']) {
      host.addEventListener(t, (e) => e.stopPropagation());
    }
    // The pen must not scroll the page out from under the marks.
    canvas.addEventListener('wheel', (e) => { if (mode !== 'select') e.preventDefault(); }, { passive: false });

    let mode = 'select', hovered = null, drawing = null, marks = false, typing = null, done = false, downAt = 0;
    const setMode = (m) => {
      mode = m;
      for (const k of ['select', 'pen', 'rect', 'text']) css(buttons[k], { background: k === m ? 'rgba(37,99,235,0.12)' : 'transparent', color: k === m ? BLUE : '#111' });
      css(canvas, { 'pointer-events': m === 'select' ? 'none' : 'auto' });
      if (m !== 'select') { hovered = null; css(box, { display: 'none' }); css(label, { display: 'none' }); }
    };
    const showMarks = () => { marks = true; paintPickers(); };

    const selectorOf = (el) => {
      const esc = (W.CSS && W.CSS.escape) ? W.CSS.escape : (v) => String(v).replace(/[^\w-]/g, '\\$&');
      const parts = [];
      for (let n = el; n && n.nodeType === 1 && parts.length < 8; n = n.parentElement) {
        if (n.id && D.querySelectorAll('#' + esc(n.id)).length === 1) { parts.unshift('#' + esc(n.id)); break; }
        let part = n.tagName.toLowerCase();
        if (n === D.body || n === D.documentElement) { parts.unshift(part); break; }
        const p = n.parentElement;
        if (p) {
          const same = [...p.children].filter(c => c.tagName === n.tagName);
          if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(n) + 1) + ')';
        }
        parts.unshift(part);
      }
      return parts.join(' > ');
    };
    const STYLES = ['display', 'position', 'box-sizing', 'width', 'height', 'margin', 'padding', 'border', 'border-radius', 'color', 'background-color', 'background-image', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-align', 'flex-direction', 'justify-content', 'align-items', 'gap', 'grid-template-columns', 'z-index', 'opacity', 'overflow', 'box-shadow'];
    const describe = (el) => {
      const cs = W.getComputedStyle(el);
      const styles = {};
      for (const k of STYLES) { const v = cs.getPropertyValue(k); if (v && v !== 'none' && v !== 'normal' && v !== 'auto') styles[k] = v; }
      const r = el.getBoundingClientRect();
      let html = el.outerHTML || '';
      if (html.length > htmlMax) html = html.slice(0, htmlMax) + '\n<!-- cut: ' + (html.length - htmlMax) + ' more characters -->';
      return {
        tag: el.tagName.toLowerCase(), selector: selectorOf(el), html,
        text: String(el.innerText || el.textContent || '').trim().slice(0, textMax),
        styles, rect: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
      };
    };
    const under = (x, y) => {
      const el = D.elementFromPoint(x, y);
      return el && el !== host && el !== D.documentElement ? el : null;
    };
    const outline = (el) => {
      if (!el) { css(box, { display: 'none' }); css(label, { display: 'none' }); return; }
      const r = el.getBoundingClientRect();
      css(box, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
      label.textContent = el.tagName.toLowerCase() + ' ' + Math.round(r.width) + '×' + Math.round(r.height);
      css(label, { display: 'block', left: Math.max(0, r.left) + 'px', top: Math.max(0, r.top - 22) + 'px' });
    };

    // `pressed`: a click ended it. The second press of a double click is
    // the pick's too: it must not press what was picked, or what lay under
    // the toolbar, so the page hears none of it for a moment.
    const finish = (value, pressed) => {
      if (done) return;
      done = true;
      css(bar, { display: 'none' }); css(label, { display: 'none' });
      if (typing) { typing.remove(); typing = null; }
      for (const [t, fn] of listeners) W.removeEventListener(t, fn, true);
      if (pressed) {
        // A press begun in time is kept from the page to its end, its
        // click and double click too, however late they come.
        let pressing = false, over = false;
        const tail = (e) => {
          if (!e.isTrusted) return;
          stop(e);
          if (e.type === 'pointerdown') pressing = true;
          // Ended a moment after the click: the double click that follows it is heard first.
          else if (e.type === 'click' || e.type === 'auxclick' || e.type === 'contextmenu' || e.type === 'pointercancel') { pressing = false; if (over) setTimeout(end, 0); }
        };
        const end = () => { for (const t of TAIL) W.removeEventListener(t, tail, true); if (W.__nicePickTail === end) delete W.__nicePickTail; };
        for (const t of TAIL) W.addEventListener(t, tail, true);
        W.__nicePickTail = end;
        // Counted from the press, as LaForge counts it, not from the click that follows.
        const held = Date.now() - downAt;
        setTimeout(() => {
          if (!pressing) { end(); return; }
          // A press that never ends in a click (dragged off) is let go of in the end.
          over = true;
          setTimeout(end, tailMs);
        }, Math.max(0, tailMs - (held >= 0 && held < tailMs ? held : 0)));
        if (value) value.pressed = true;
      }
      if (value && value.cancelled) { remove(); resolve(value); return; }
      // The screenshot comes next: answer once the page has drawn itself
      // without the toolbar.
      let sent = false;
      const go = () => { if (!sent) { sent = true; resolve(value); } };
      if (W.requestAnimationFrame) W.requestAnimationFrame(() => W.requestAnimationFrame(go));
      setTimeout(go, 150);
    };
    const remove = () => { host.remove(); if (W.__nicePick === api) delete W.__nicePick; };
    const api = { cancel: (pressed) => { finish({ cancelled: true }, pressed === true); remove(); }, remove };
    W.__nicePick = api;

    // Seen from the page, anything in the closed layer is the host itself.
    const onBar = (e) => e.target === host;
    const stop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
    const TAIL = ['pointerdown', 'mousedown', 'pointerup', 'pointercancel', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu'];
    const listeners = [
      ['mousemove', (e) => {
        if (!e.isTrusted || mode !== 'select' || onBar(e)) return;
        hovered = under(e.clientX, e.clientY);
        outline(hovered);
      }],
      // The press is timed here: stopped, it is followed by no mousedown.
      ['pointerdown', (e) => { if (!e.isTrusted) return; downAt = Date.now(); if (mode === 'select' && !onBar(e)) stop(e); }],
      ['mousedown', (e) => { if (e.isTrusted && mode === 'select' && !onBar(e)) stop(e); }],
      ['pointerup', (e) => { if (e.isTrusted && mode === 'select' && !onBar(e)) stop(e); }],
      ['mouseup', (e) => { if (e.isTrusted && mode === 'select' && !onBar(e)) stop(e); }],
      ['click', (e) => {
        if (!e.isTrusted || mode !== 'select' || onBar(e)) return;
        stop(e);
        // A click away from an open menu only closes it.
        if (menuFor) { closeMenu(true); return; }
        const el = under(e.clientX, e.clientY);
        if (!el) return;
        outline(el);
        finish({ element: describe(el), marks }, true);
      }],
      ['keydown', (e) => {
        if (!e.isTrusted) return;
        if (e.key === 'Escape') { stop(e); if (menuFor) closeMenu(true); else if (typing) { typing.remove(); typing = null; } else api.cancel(); }
      }],
      // Marks are drawn for the window's size: a new size starts them over.
      ['resize', () => {
        canvas.width = Math.round(W.innerWidth * dpr); canvas.height = Math.round(W.innerHeight * dpr);
        if (g) { g.setTransform(dpr, 0, 0, dpr, 0, 0); g.lineCap = 'round'; g.lineJoin = 'round'; }
        marks = false; drawing = null; paintPickers(); closeMenu(); fit();
      }],
    ];
    for (const [t, fn] of listeners) W.addEventListener(t, fn, true);

    canvas.addEventListener('pointerdown', (e) => {
      if (!e.isTrusted || !g) return;
      e.preventDefault();
      if (menuFor) { closeMenu(true); return; }
      if (mode === 'text') {
        if (typing) typing.remove();
        const x = e.clientX, y = e.clientY;
        // Text sits on a backing it can be read on: white, or dark for light inks.
        const input = make('input', { position: 'fixed', left: x + 'px', 'min-width': '160px', 'border-radius': '4px', padding: '2px 6px', outline: 'none', 'pointer-events': 'auto' });
        input._y = y;
        input.type = 'text';
        input.addEventListener('keydown', (k) => {
          if (!k.isTrusted) return;
          k.stopPropagation();
          if (k.key === 'Enter') {
            const t = input.value.trim();
            if (t) {
              const { back, size, font } = textStyle();
              g.font = font;
              const w = g.measureText(t).width;
              g.fillStyle = back; g.fillRect(x - 4, y - size, w + 8, size * 1.3);
              g.fillStyle = ink; g.fillText(t, x, y);
              showMarks();
            }
            input.remove(); if (typing === input) typing = null;
          } else if (k.key === 'Escape') { input.remove(); if (typing === input) typing = null; }
        });
        root.appendChild(input);
        typing = input;
        restyleTyping();
        setTimeout(() => input.focus(), 0);
        return;
      }
      canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
      drawing = { x: e.clientX, y: e.clientY, snap: mode === 'rect' ? g.getImageData(0, 0, canvas.width, canvas.height) : null };
      g.strokeStyle = ink; g.lineWidth = lineW;
      if (mode === 'pen') { g.beginPath(); g.moveTo(e.clientX, e.clientY); }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!e.isTrusted || !drawing || !g) return;
      if (mode === 'pen') { g.lineTo(e.clientX, e.clientY); g.stroke(); }
      else if (mode === 'rect') {
        g.putImageData(drawing.snap, 0, 0);
        g.strokeRect(drawing.x, drawing.y, e.clientX - drawing.x, e.clientY - drawing.y);
      }
    });
    const endDraw = (e) => {
      if (!drawing || (e && !e.isTrusted)) return;
      if (Math.abs(e.clientX - drawing.x) > 2 || Math.abs(e.clientY - drawing.y) > 2 || mode === 'pen') showMarks();
      drawing = null;
    };
    canvas.addEventListener('pointerup', endDraw);
    canvas.addEventListener('pointercancel', endDraw);

    bar.addEventListener('click', (e) => {
      if (!e.isTrusted) return;
      const b = e.composedPath().find(n => n && n.tagName === 'BUTTON');
      if (!b) return;
      if (b.dataset.menu) {
        if (b.dataset.menu === 'color') ink = b.dataset.value;
        else lineW = Number(b.dataset.value) || lineW;
        // Picked with a key, the keyboard goes back to the button, as Escape
        // sends it: the choice it stood on is gone.
        closeMenu(e.detail === 0); paintPickers(); restyleTyping();
        if (typing) setTimeout(() => typing && typing.focus(), 0);
        // Picking a colour or width means drawing: Select turns into the pen.
        if (mode === 'select') setMode('pen');
        return;
      }
      const k = Object.keys(buttons).find(n => buttons[n] === b);
      if (k === 'color' || k === 'width') { openMenu(k); return; }
      closeMenu();
      // Pressed by a key (Enter, Space), there is no second press to come.
      if (k === 'close') api.cancel(e.detail !== 0);
      else if (k === 'send') { if (marks) finish({ marks: true }, e.detail !== 0); }
      else if (k) setMode(k);
    });
    // The page took the layer off (a framework re-rendering <body>).
    const watch = setInterval(() => { if (done) clearInterval(watch); else if (!host.isConnected) { clearInterval(watch); finish({ cancelled: true }); } }, 500);
    paintPickers();
    fit();
    setMode('select');
  });
}

function pageUnpick() {
  if (window.__nicePick) window.__nicePick.cancel();
  return true;
}

const _script = (fn, arg) => '(' + fn.toString() + ')(' + JSON.stringify(arg || {}) + ')';

function _withTimeout(promise, ms, what) {
  let t;
  return Promise.race([
    promise,
    new Promise((_, reject) => { t = setTimeout(() => reject(_err('ETIMEDOUT', what + ' took too long. The page may be showing a dialog or still loading.')), ms); }),
  ]).finally(() => clearTimeout(t));
}

const _sleep = (ms) => new Promise(r => setTimeout(r, ms));

/** Clamps bounds the page sends: whole, non-negative pixels, or null. */
function cleanBounds(b, zoom) {
  if (!b || typeof b !== 'object') return null;
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const n = (v) => Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v) * z)) : NaN;
  const out = { x: n(b.x), y: n(b.y), width: n(b.width), height: n(b.height) };
  if (Object.values(out).some(Number.isNaN) || out.width < 1 || out.height < 1) return null;
  return out;
}

// Each browser's page, to the function that says a download of its was
// refused: the session is shared by every window's browser.
const _onDownload = new WeakMap();

let _sessionReady = null;
function _guestSession(session) {
  if (_sessionReady) return _sessionReady;
  const ses = session.fromPartition(PARTITION);
  ses.setPermissionRequestHandler((wc, permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  if (typeof ses.setDevicePermissionHandler === 'function') ses.setDevicePermissionHandler(() => false);
  ses.on('will-download', (e, item, contents) => {
    e.preventDefault();
    try { item.cancel(); } catch {}
    // Cancelled, nothing changes on screen: the browser it came from says so.
    const tell = contents && typeof contents === 'object' ? _onDownload.get(contents) : null;
    if (tell) tell();
  });
  // Device choosers answer "none chosen".
  ses.on('select-hid-device', (e, details, callback) => { e.preventDefault(); callback(null); });
  ses.on('select-usb-device', (e, details, callback) => { e.preventDefault(); callback(); });
  ses.on('select-serial-port', (e, ports, wc, callback) => { e.preventDefault(); callback(''); });
  _sessionReady = ses;
  return ses;
}

/**
 * The browser for one window. `win` is its BrowserWindow, `notify(state)`
 * tells the page what changed; Electron's WebContentsView and session come
 * in so tests can stand in for them.
 */
function createBrowser({ win, WebContentsView, session, notify, zoom, onPickKey, onMenu }) {
  let view = null;
  let shown = false;
  let lastBounds = null;
  let lastStatus = null;
  let lastError = null;
  // The address open() was asked for, until its page arrives or its load
  // ends: the address bar shows it meanwhile, as any browser's does. Only
  // ever an address this browser was asked to open, never one the page is
  // taking itself to.
  let pendingUrl = null;
  let openSeq = 0;                 // counts open() calls: only the newest speaks for the page
  let opening = 0;                 // the open() whose load is being waited for, or 0
  let stopped = 0;                 // the open() whose load stop() ended, or 0
  let arrivals = 0;                // counts the pages that have arrived
  const consoleLines = [];
  // The page's dialogs since the agent's last browser call (see dialogLine).
  const dialogLines = [];
  let dialogsMore = 0;
  const _heardDialog = (kind, message) => {
    const line = dialogLine(kind, message);
    if (!line) return;
    if (dialogLines.length < DIALOGS_MAX) dialogLines.push(line);
    else dialogsMore++;
  };
  // A result for the agent: with the dialogs it has not been told of yet,
  // which it is told of once.
  const _forAgent = (r) => {
    if (!dialogLines.length) return r;
    const dialogs = dialogLines.splice(0);
    if (dialogsMore) dialogs.push('The page showed ' + dialogsMore + ' more dialog' + (dialogsMore === 1 ? '' : 's') + ', answered the same way.');
    dialogsMore = 0;
    return { ...r, dialogs };
  };
  let destroyed = false;
  let everShown = false;           // a view takes input only once it has been on screen

  const wc = () => view && view.webContents;

  // Web contents take the keyboard when a page loads in them: as the load
  // starts, and again as the page arrives. It is the user's to give. So a
  // page that loads leaves it with the app's own page, where the user may
  // be typing their next message: taken, it is handed straight back.
  // Whatever set the page loading: the agent, the page itself, a server
  // that reloads it. Not a load the user asked for themselves (the address
  // bar, the toolbar), and once they have put the keyboard in the browser
  // (a click in the page, a pick) it stays there.
  let inBrowser = false;           // the user last had the keyboard in the browser
  let keeping = null;              // a page is loading that is not to take it
  let own = null;                  // the user's own load is under way
  let tookAt = 0;                  // when the browser took it from the app's page, with no click of the user's since
  let pickedAt = 0;                // when a pick last ended
  let pressAt = 0;                 // the user's last press in the page during a pick
  let pickPress = 0;               // when the press came that ended the last pick
  const _pickTail = () => Date.now() - pickPress < PICK_TAIL_MS;
  // The app's own page, read now: a window that has closed no longer says.
  const page = win.webContents;
  const _onPageFocus = () => { inBrowser = false; tookAt = 0; };
  const _handBack = () => {
    try {
      // Handing it back raises the window: not over another app.
      if (typeof win.isFocused === 'function' && !win.isFocused()) return;
      if (page && !page.isDestroyed()) page.focus();
    } catch {}
  };
  const _onBrowserFocus = () => {
    if (keeping && !_pickEnd) { _handBack(); return; }
    // The second press of a double click that ended a pick takes it as
    // any press does: it is the message about the pick that is typed next.
    if (_pickTail() && !_pickEnd && !_picking && !own) { _handBack(); return; }
    if (!inBrowser && !_pickEnd && !own) tookAt = Date.now();
    inBrowser = true;
  };
  if (page && typeof page.on === 'function') page.on('focus', _onPageFocus);
  // Something that lasts until the page stops loading, and `ms` at most.
  function _lasting(c, ms, done) {
    let over = false, timer = null, heard = false;
    const end = () => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      try { c.removeListener('did-stop-loading', end); } catch {}
      done();
    };
    const wait = (n) => { clearTimeout(timer); timer = setTimeout(end, n); if (timer.unref) timer.unref(); };
    wait(ms);
    return { end, untilLoaded: () => { if (!heard) { heard = true; c.once('did-stop-loading', end); } wait(LOAD_TIMEOUT_MS); } };
  }
  // A load the user asked for: the keyboard goes to its page, as in any
  // browser. For OWN_MS when it turns out to load nothing.
  function _ownLoad(c) {
    if (keeping) keeping.end();
    if (own) own.end();
    const mine = own = _lasting(c, OWN_MS, () => { if (own === mine) own = null; });
  }
  // A page starts loading in the browser.
  // `picking`: a pick was on, which the load ends. The keyboard was in
  // the page for the pick only, and goes back to the app's page with it.
  function _onLoadStart(c, picking) {
    if (own) { own.untilLoaded(); return; }
    if (keeping) { keeping.untilLoaded(); return; }
    // Taken a moment before the load was heard to start (which is heard
    // first is the platform's), with no click of the user's: by the load.
    const early = !!tookAt && Date.now() - tookAt < EARLY_MS;
    tookAt = 0;
    if (!early && !picking) {
      let theirs = inBrowser;
      try { theirs = theirs || (typeof c.isFocused === 'function' && c.isFocused()); } catch { return; }
      if (theirs) return;
    }
    inBrowser = false;
    const mine = keeping = _lasting(c, LOAD_TIMEOUT_MS, () => { if (keeping === mine) keeping = null; });
    mine.untilLoaded();
    if (early) _handBack();
  }
  // The user's own click in the page puts the keyboard there, also while
  // a page is loading: handed back a moment ago, it is given to the page.
  function _onUserClick(c) {
    // A click that picks something is not the user going to the page: the
    // pick has the keyboard, and gives it back to the app's page.
    if (_picking) { pressAt = Date.now(); return; }
    // Nor is the second press of a double click that ended the pick: the
    // page hears none of it (see pagePick).
    if (_pickTail()) return;
    // Nor is the second press of a double click that picked it, while a
    // page is loading that the click would let in.
    if (keeping && Date.now() - pickedAt < PICK_TAIL_MS) return;
    inBrowser = true;
    tookAt = 0;
    if (!keeping) return;
    keeping.end();
    try { if (typeof c.isFocused !== 'function' || !c.isFocused()) c.focus(); } catch {}
  }

  function state() {
    const c = wc();
    if (!c || c.isDestroyed()) return { url: '', title: '', host: '', loading: false, canGoBack: false, canGoForward: false, status: null, error: lastError, pending: '' };
    const url = c.getURL();
    const h = c.navigationHistory || c;
    return {
      url: isWebUrl(url) ? url : '',
      title: c.getTitle(),
      host: hostOf(url),
      loading: c.isLoading(),
      canGoBack: typeof h.canGoBack === 'function' ? h.canGoBack() : false,
      canGoForward: typeof h.canGoForward === 'function' ? h.canGoForward() : false,
      status: lastStatus,
      error: lastError,
      pending: pendingUrl || '',
    };
  }

  const _tell = () => { if (!destroyed) notify(state()); };

  // The view's page, while it has one. A page that closes itself
  // (window.close()) leaves its view with no web contents at all.
  const _live = () => { const c = wc(); return c && !c.isDestroyed() ? c : null; };

  function ensure() {
    if (destroyed) throw _err('EGONE', 'The browser closed.');
    if (_live()) return view;
    // A view whose page crashed for good is replaced, not stacked under the new one.
    if (view) { try { win.contentView.removeChildView(view); } catch {} }
    everShown = false;
    // What was kept for the old page's loads is over with it.
    if (keeping) keeping.end();
    if (own) own.end();
    inBrowser = false;
    tookAt = 0;
    view = new WebContentsView({
      webPreferences: {
        session: _guestSession(session),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        backgroundThrottling: false,
        safeDialogs: true,
        // The page's alerts and confirms are answered at once, in every
        // frame and on every page it goes to: no dialog holds the agent, or
        // the user, until someone answers it. See dialogLine.
        disableDialogs: true,
        spellcheck: false,
        webviewTag: false,
        // No device APIs at all: on macOS a page starting a Bluetooth scan
        // aborts the whole app when the build has no Bluetooth usage string.
        disableBlinkFeatures: 'WebBluetooth,WebUSB,WebHID,Serial',
      },
    });
    const c = view.webContents;
    const mine = view;
    // The page closed itself (window.close(), a sign-in popup that is
    // done): its view is let go and the panel hears that nothing is open,
    // so the next address gets a new one.
    c.once('destroyed', () => {
      _onDownload.delete(c);
      if (destroyed || view !== mine) return;
      _endPick();
      if (keeping) keeping.end();
      if (own) own.end();
      try { win.contentView.removeChildView(mine); } catch {}
      view = null;
      shown = false;
      everShown = false;
      inBrowser = false;
      tookAt = 0;
      lastStatus = null;
      pendingUrl = null;
      lastError = 'The page closed itself.';
      _tell();
    });
    _onDownload.set(c, () => { lastError = NO_DOWNLOADS; _tell(); });
    // A mail or phone link, or one into another app, is refused in words:
    // it looked like a press that had missed.
    const refuse = (url) => { if (!/^(about|javascript):/i.test(String(url))) { lastError = NO_PAGE; _tell(); } };
    const guard = (e, url) => { if (!isWebUrl(url)) { e.preventDefault(); refuse(url); } };
    c.on('will-navigate', (e, url) => guard(e, (e && e.url) || url));
    c.on('will-redirect', (e, url) => guard(e, (e && e.url) || url));
    // Every frame's, the page's own too, before will-navigate hears of it.
    c.on('will-frame-navigate', (e) => {
      if (!e || !e.url || isWebUrl(e.url) || /^(about:|data:|blob:)/.test(e.url)) return;
      e.preventDefault();
      if (e.isMainFrame) refuse(e.url);
    });
    c.setWindowOpenHandler(({ url }) => {
      if (isWebUrl(url)) setImmediate(() => { if (!c.isDestroyed()) c.loadURL(url).catch(() => {}); });
      else if (url) refuse(url);
      return { action: 'deny' };
    });
    c.on('will-attach-webview', (e) => e.preventDefault());
    // A page that asks "leave this page?" (beforeunload) is left all the
    // same: there is no dialog to answer here, and it would otherwise hold
    // Code's browser for good.
    c.on('will-prevent-unload', (e) => { e.preventDefault(); _heardDialog('beforeunload'); });
    // Each dialog the page opens, as Electron hears of it (its own event,
    // which its built-in handler answers: with disableDialogs, at once).
    // Only heard here, never answered: were the event ever gone, the
    // dialogs would still be answered, and only the agent's word of them lost.
    c.on('-run-dialog', (info) => { if (info && typeof info === 'object') _heardDialog(info.dialogType, info.messageText); });
    c.on('focus', _onBrowserFocus);
    c.on('did-start-navigation', (details) => {
      if (details && details.isMainFrame && !details.isSameDocument) {
        lastError = null; consoleLines.length = 0;
        const picking = !!_pickEnd;
        _endPick();
        _onLoadStart(c, picking);
      }
    });
    // The agent's presses arrive as the user's do: each one it sends is
    // counted, and heard, is not the user's. The user may click while the
    // agent types.
    c.on('input-event', (e, input) => {
      if (!input || !/^(mouseDown|touchStart|gestureTapDown|pointerDown)$/.test(input.type)) return;
      // A refused download or link is said until the next press, not with
      // every result that follows on this page.
      if (REFUSALS.includes(lastError)) { lastError = null; _tell(); }
      if (input.type === 'mouseDown' && _agentPresses > 0) { _agentPresses--; return; }
      _onUserClick(c);
    });
    // ⇧⌘S (⇧Ctrl+S off the Mac) while the page has the keyboard: the
    // user asks to pick, as from the button by the address bar.
    c.on('before-input-event', (e, input) => {
      if (!onPickKey || _agentInput || !input || input.type !== 'keyDown' || !input.shift || input.alt) return;
      const mod = process.platform === 'darwin' ? (input.meta && !input.control) : (input.control && !input.meta);
      if (mod && String(input.key).toLowerCase() === 's') { e.preventDefault(); onPickKey(); }
    });
    // A right-click: the app makes its menu, as for its own page. One that
    // is part of a pick is the pick's.
    c.on('context-menu', (e, params) => { if (onMenu && !_picking) onMenu(c, params); });
    // A page has arrived (the main frame's): the address bar follows it again.
    c.on('did-navigate', (e, url, code) => { arrivals++; lastStatus = Number.isInteger(code) ? code : null; pendingUrl = null; _tell(); });
    c.on('did-fail-load', (e, code, desc, url, isMainFrame) => {
      // A file that was refused fails its load too: the refusal says why.
      // The page that failed is not the one before it: that page's status
      // goes with it. No page arrives to give another (did-navigate).
      if (isMainFrame && code !== -3 && !REFUSALS.includes(lastError)) { lastError = desc || NOT_LOADED; lastStatus = null; _tell(); }
    });
    // A slow page that has arrived is no longer "still loading". Nor is an
    // address on its way once nothing is loading, unless open() is still
    // waiting on it: starting a load can end the one before it, and that
    // end is not the new load's.
    c.on('did-stop-loading', () => {
      if (lastError === STILL_LOADING) lastError = null;
      if (!opening) pendingUrl = null;
    });
    ['did-navigate-in-page', 'page-title-updated', 'did-start-loading', 'did-stop-loading'].forEach(ev => c.on(ev, _tell));
    c.on('render-process-gone', () => { lastError = 'The page crashed.'; _tell(); });
    // The details come on the event (the separate arguments are deprecated).
    c.on('console-message', (e) => {
      const lv = ['debug', 'info', 'warning', 'error'].includes(e && e.level) ? e.level : 'info';
      consoleLines.push({ level: lv, message: String((e && e.message) || '').slice(0, 2000), source: String((e && e.sourceId) || '').slice(0, 300), line: (e && e.lineNumber) || 0 });
      if (consoleLines.length > CONSOLE_MAX) consoleLines.shift();
      if (lv === 'error' && PROMPT_UNSUPPORTED.test(String((e && e.message) || ''))) _heardDialog('prompt-unsupported');
    });
    // Without a listener Electron picks the first Bluetooth device on its
    // own; with one that answers '', the page's request fails.
    c.on('select-bluetooth-device', (e, devices, callback) => { e.preventDefault(); callback(''); });
    // A site that asks for a client certificate gets none. Without this
    // Electron answers with the first one in the user's store, which can
    // be one that names them (a work or government identity).
    c.on('select-client-certificate', (e, url, list, callback) => { e.preventDefault(); callback(); });
    // Before its first page: that page's prompt() is answered as a frame's.
    _cdp(c);
    win.contentView.addChildView(view);
    view.setBounds({ x: 0, y: 0, ...DEFAULT_SIZE });
    view.setVisible(false);
    return view;
  }

  // Hidden, the page keeps the size it was last shown at, and still takes
  // input, so the agent can click on it while the user looks at another
  // tab. A view that has never been shown takes no input and has nothing to
  // capture, though, so clicks, typing, keys and screenshots wait for the
  // first showing (the Code view
  // brings the Browser tab up whenever the agent opens or acts on a page).
  function _park() {
    view.setVisible(false);
  }

  async function _whenShownOnce() {
    const start = Date.now();
    while (!everShown && !destroyed && Date.now() - start < SHOW_WAIT_MS) await _sleep(40);
    if (!everShown) throw _err('EHIDDEN', 'The browser has not been on screen yet, so it cannot take clicks, typing or screenshots. Open the Browser tab in Code\'s panel and try again.');
  }

  /** Where the page wants the browser drawn, in CSS pixels, or null to hide it. */
  function place(bounds) {
    const b = cleanBounds(bounds, zoom ? zoom() : 1);
    if (!b) {
      shown = false;
      if (_live()) _park();
      return false;
    }
    lastBounds = b;
    ensure();
    view.setBounds(b);
    view.setVisible(true);
    shown = true;
    everShown = true;
    return true;
  }

  async function _waitLoaded(ms, every) {
    const c = wc();
    const start = Date.now();
    while (c && !c.isDestroyed() && c.isLoading() && Date.now() - start < ms) await _sleep(every || 50);
  }

  // A file's load ends a moment before its download is refused, which is
  // what says it was a file: that moment is waited out.
  async function _waitRefused(ms) {
    const start = Date.now();
    while (!REFUSALS.includes(lastError) && !destroyed && Date.now() - start < ms) await _sleep(10);
  }

  async function open(raw, opts) {
    const url = normalizeUrl(raw);
    if (!url) throw _err('EINVAL', 'Code\'s browser opens http and https addresses only.');
    const expectHost = opts && opts.expectHost;
    if (expectHost != null && hostOf(url).toLowerCase() !== String(expectHost).toLowerCase()) {
      throw _err('ESITE', url + ' is not on ' + expectHost + ', which this was allowed for.');
    }
    if (opts && opts.expectUrl != null && state().url !== opts.expectUrl) throw _err('ESITE', 'The page changed before opening the address.');
    ensure();
    const c = wc();
    // Only the newest open() speaks for the page: an older one still
    // waiting when this starts ends with an error that is not this page's.
    const mine = ++openSeq;
    const newest = () => mine === openSeq;
    // Whatever is loading is stopped first. A page that keeps sending
    // itself on in script (a sign-in loop) would otherwise take the load
    // over with its next step, and the address asked for would be lost.
    if (c.isLoading()) { try { c.stop(); } catch {} }
    lastError = null;
    pendingUrl = url;
    opening = mine;
    if (!(opts && opts.keepKeyboard)) _ownLoad(c);
    _tell();
    let late = false, aborted = false, halted = false;
    const before = arrivals;
    try {
      await _withTimeout(c.loadURL(url), LOAD_TIMEOUT_MS, 'Loading ' + url);
    } catch (e) {
      // ERR_ABORTED: a redirect or a newer navigation took over; the page that
      // ends up loading is what counts.
      // A file it refused to download says so already.
      const msg = String((e && e.message) || e);
      aborted = /ERR_ABORTED|\(-3\)/.test(msg);
      late = e.code === 'ETIMEDOUT';
      // Stopped (the toolbar's Stop, Code's Stop): Electron fails the load
      // that was waiting, and nothing failed. The page that was showing
      // still is, with nothing to say of the one that was stopped.
      halted = stopped === mine;
      if (newest()) {
        // Taken over, the address asked for may still be on its way, or
        // the page may be sending itself on (/ to /login) as any page can:
        // neither is an error. It is given a moment to stop loading, and
        // where it is then is what is said.
        if (aborted) await _waitLoaded(TAKEN_OVER_MS);
        // A load that ended with no page and no reason of its own
        // (ERR_FAILED, or taken over by one that brought no page) may have
        // been a file: the refusal, heard a moment later, is the reason.
        const noReason = aborted || /^ERR_FAILED\b/.test(msg);
        if (noReason && !halted && arrivals === before) await _waitRefused(REFUSAL_MS);
      }
      // Asked again: a newer open() may have started while this one waited.
      if (newest()) {
        if (!aborted && !late && !halted && !REFUSALS.includes(lastError)) {
          lastError = msg.replace(/^Error:\s*/, '');
        }
        if (late) lastError = STILL_LOADING;
      }
    }
    // A page is said to be done a moment before its load is said to have
    // stopped, and so is the error page of one that did not load. That
    // moment is waited out, so a page that is done is not said to be
    // loading; one that goes on loading still is.
    if (newest() && !late && !aborted) await _waitLoaded(STOPPED_MS, 10);
    if (stopped === mine) stopped = 0;
    if (opening === mine) opening = 0;
    // A page still on its way after LOAD_TIMEOUT_MS stays in the address
    // bar until its load ends (did-navigate, did-stop-loading).
    if (newest() && !late) pendingUrl = null;
    _tell();
    // The agent asked for a page and is on another: it is told why.
    const out = halted && newest() && arrivals === before ? { ...state(), note: LOAD_STOPPED } : state();
    return opts && opts.keepKeyboard ? _forAgent(out) : out;
  }

  function _nav(fn) {
    const c = wc();
    if (!c || c.isDestroyed()) return state();
    const h = c.navigationHistory || c;
    fn(c, h);
    return state();
  }
  // The agent's Back (it keeps the keyboard out, as its open does) waits
  // for the page it lands on, as a click does: its result is that page,
  // not the one being left. The toolbar's answers at once, however slow
  // the page: the state that follows is sent as it changes.
  // With no page to go back to, the agent is told so: the page it is
  // still on would otherwise read as the one it went back to.
  function back(opts) {
    const agent = !!(opts && opts.keepKeyboard);
    let went = false;
    const now = _nav((c, h) => {
      if (!h.canGoBack()) return;
      if (!agent) _ownLoad(c);
      h.goBack();
      went = true;
    });
    if (!agent) return now;
    return went ? _settle().then(_forAgent) : _forAgent({ ...now, note: NO_EARLIER });
  }
  const forward = () => _nav((c, h) => { if (h.canGoForward()) { _ownLoad(c); h.goForward(); } });
  const reload = () => _nav((c) => { _ownLoad(c); c.reload(); });
  // A stopped load is over: its address is no longer on its way. The
  // open() that was waiting for it is marked, so it does not take the
  // load's end for a failure.
  const stop = () => _nav((c) => { pendingUrl = null; stopped = opening; c.stop(); });

  // `crashed`: a crashed page will do too (its console is kept here).
  function _page(crashed) {
    const c = wc();
    if (!c || c.isDestroyed() || !isWebUrl(c.getURL())) throw _err('ENOPAGE', 'No page is open. Open one with browser_open first.');
    // A crashed page runs no script and takes no input, and what Electron
    // says of that names its own insides.
    if (!crashed && typeof c.isCrashed === 'function' && c.isCrashed()) throw _err('ECRASHED', 'The page crashed. Reload it or open it again.');
    return c;
  }

  // An action approved for one site runs only while the page is still on it.
  function _onSite(c, expectHost) {
    if (expectHost == null) return;
    const now = hostOf(c.getURL()).toLowerCase();
    if (now !== String(expectHost).toLowerCase()) {
      throw _err('ESITE', 'The page is on ' + (now || 'no website') + ' now, not ' + expectHost + ', which this was allowed for. Nothing was done; read the page and try again.');
    }
  }

  function _run(fn, arg, what) {
    const c = _page();
    return _withTimeout(c.executeJavaScriptInIsolatedWorld(WORLD_ID, [{ code: _script(fn, arg) }]), SCRIPT_TIMEOUT_MS, what);
  }

  // `opts.from`: characters of the page's text to skip, to read on where
  // the last read was cut.
  async function read(opts) {
    _page();
    await _waitLoaded(5000);
    const from = Math.max(0, Math.floor(Number(opts && opts.from) || 0));
    if (opts && opts.chat) {
      if (!shown || !opts.expectUrl || state().url !== opts.expectUrl) throw _err('ESITE', 'The shared page changed or closed.');
      const page = await _run(pageSnapshot, { chat: true, expectUrl: opts.expectUrl, textMax: 6000, elementsMax: 80 }, 'Reading the shared page');
      if (!shown || !page || page.error || page.url !== opts.expectUrl || state().url !== opts.expectUrl) {
        throw _err('ESITE', 'The shared page changed or needs your attention.');
      }
      return { url: page.url, elements: page.elements, text: page.text };
    }
    const r = await _run(pageSnapshot, { textMax: TEXT_MAX, elementsMax: ELEMENTS_MAX, textFrom: from }, 'Reading the page');
    // A page that did not load shows Chromium's own error page, which has
    // an address of its own (chrome-error://...) and nothing to read. What
    // is said is the address that failed, as the state has it, and why.
    if (r && !isWebUrl(r.url)) return _forAgent({ ...r, url: state().url, status: lastStatus, error: lastError || NOT_LOADED });
    return _forAgent({ ...r, status: lastStatus, ...(lastError ? { error: lastError } : {}) });
  }

  async function _locate(ref, extra) {
    const r = await _run(pageLocate, { ref: String(ref), ...extra }, 'Finding the element');
    if (!r || r.error === 'ENOREF') throw _err('ENOREF', 'There is no element ' + ref + ' on this page. Read the page again for fresh refs.');
    if (r.error === 'EGONE') throw _err('EGONE', 'Element ' + ref + ' is no longer on the page. Read the page again.');
    if (r.error === 'EOBSCURED') throw _err('EOBSCURED', 'Element ' + ref + ' is covered by ' + r.by + ', so a click would land on that instead. Nothing was clicked; deal with what covers it first (a banner or dialog), then read the page again.');
    return r;
  }

  async function _settle() {
    await _sleep(SETTLE_MS);
    await _waitLoaded(LOAD_TIMEOUT_MS / 3);
    _tell();
    return state();
  }

  // Input goes in through the DevTools protocol where it can: unlike
  // sendInputEvent, it reaches the page while NICE's window is not the
  // focused one (the user working in another app while the agent clicks).
  // The agent's own input (it comes in trusted, as the user's does) never
  // reaches the picker: ⇧⌘S from it is not the user's, and while the user
  // picks, the agent's clicks and keys wait for them.
  let _agentInput = 0;
  let _agentPresses = 0;           // mouse presses it has sent that are yet to be heard
  // Held a little past the call: an event sent with sendInputEvent can
  // reach before-input-event after the call returns.
  async function _asAgent(fn) {
    _notPicking();
    _agentInput++;
    // A press of its own that was never heard is not owed for ever.
    try { return await fn(); } finally { setTimeout(() => { _agentInput--; if (!_agentInput) _agentPresses = 0; }, AGENT_INPUT_HOLD_MS); }
  }
  function _notPicking() {
    if (_pickEnd) throw _err('EBUSY', 'The user is picking something in the page. Wait for them to finish, then try again.');
  }

  // The DevTools protocol, attached once: newly attached, it first sets up
  // the main frame's prompt() (see PROMPT_SETUP). Not waited for: on a page
  // that has not loaded yet, its answers come as the first load starts.
  function _cdp(c) {
    const d = c.debugger;
    if (!d) return null;
    try {
      if (!d.isAttached()) {
        d.attach('1.3');
        for (const [method, params] of PROMPT_SETUP) {
          try { Promise.resolve(d.sendCommand(method, params)).catch(() => {}); } catch {}
        }
      }
      return d;
    } catch { return null; }
  }

  // The page answers each event once it has handled it, and never while a
  // dialog is up that is not answered for it (a print dialog): the wait
  // ends, so the agent hears of it and the turn can go on or be stopped.
  const _send = (d, method, params, what) => _withTimeout(d.sendCommand(method, params), SCRIPT_TIMEOUT_MS, what);

  async function _mouse(c, x, y) { return _asAgent(() => _mouseRaw(c, x, y)); }
  async function _mouseRaw(c, x, y) {
    const d = _cdp(c);
    if (d) {
      await _send(d, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 }, 'Clicking');
      _agentPresses++;
      const up = { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 };
      // From the press on, the click is with the page: a wait that ends
      // here says so, in words that keep the agent from clicking again.
      const unanswered = (e) => (e && e.code === 'ETIMEDOUT' ? Object.assign(_err('ETIMEDOUT', CLICK_UNANSWERED), { clickSent: true }) : e);
      try {
        await _send(d, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }, 'Clicking');
      } catch (e) {
        // The button is not left held: let go, with no wait for an answer.
        if (e && e.code === 'ETIMEDOUT') { try { Promise.resolve(d.sendCommand('Input.dispatchMouseEvent', up)).catch(() => {}); } catch {} }
        throw unanswered(e);
      }
      try { await _send(d, 'Input.dispatchMouseEvent', up, 'Clicking'); } catch (e) { throw unanswered(e); }
      return;
    }
    c.sendInputEvent({ type: 'mouseMove', x, y });
    _agentPresses++;
    c.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    c.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
  }

  async function _insert(c, text) { return _asAgent(() => _insertRaw(c, text)); }
  async function _insertRaw(c, text) {
    const d = _cdp(c);
    if (d) return _send(d, 'Input.insertText', { text }, 'Typing');
    return c.insertText(text);
  }

  async function click(ref, opts) {
    const expectHost = opts && opts.expectHost;
    const c = _page();
    _notPicking();
    _onSite(c, expectHost);
    await _whenShownOnce();
    const chat = opts && opts.expectElement;
    const check = () => {
      if (chat && (!shown || !opts.expectUrl || c.getURL() !== opts.expectUrl)) throw _err('ESITE', 'The shared page changed or closed.');
    };
    check();
    const at = await _locate(ref, { hitTest: true, ...(chat ? { expectUrl: opts.expectUrl, expectElement: chat } : {}) });
    if (at.x < 0 || at.y < 0 || at.x >= at.vw || at.y >= at.vh) throw _err('EOFFSCREEN', 'Element ' + ref + ' is outside the visible page and could not be scrolled into view.');
    _onSite(c, expectHost);
    check();
    await _mouse(c, at.x, at.y);
    return _forAgent(await _settle());
  }

  async function _key(c, spec, expectHost) { return _asAgent(() => _keyRaw(c, spec, expectHost)); }
  async function _keyRaw(c, spec, expectHost) {
    _onSite(c, expectHost);
    const k = parseKey(spec);
    if (!k) throw _err('EINVAL', 'Unknown key: ' + spec + '. Use names like Enter, Tab, Escape, ArrowDown or ctrl+a.');
    const d = _cdp(c);
    if (d) {
      const e = cdpKey(k);
      const commands = process.platform === 'darwin' ? macCommands(k) : null;
      await _send(d, 'Input.dispatchKeyEvent', { ...e, type: e.text ? 'keyDown' : 'rawKeyDown', ...(commands ? { commands } : {}) }, 'Pressing the key');
      await _send(d, 'Input.dispatchKeyEvent', { ...e, type: 'keyUp', text: undefined }, 'Pressing the key');
      return;
    }
    c.sendInputEvent({ type: 'keyDown', keyCode: k.keyCode, modifiers: k.modifiers });
    if (k.char) c.sendInputEvent({ type: 'char', keyCode: k.char, modifiers: k.modifiers });
    c.sendInputEvent({ type: 'keyUp', keyCode: k.keyCode, modifiers: k.modifiers });
  }

  async function type(ref, text, opts) {
    const o = opts || {};
    const c = _page();
    _notPicking();
    if (typeof text !== 'string') throw _err('EINVAL', 'Text to type must be a string.');
    _onSite(c, o.expectHost);
    await _whenShownOnce();
    if (ref != null && ref !== '') {
      const at = await _locate(ref, { focus: true, select: !!o.clear, hitTest: !o.clear });
      // A dropdown takes no typing: the option with these words is chosen.
      if (at.tag === 'SELECT') {
        if (o.submit) throw _err('EINVAL', 'Element ' + ref + ' is a dropdown: submit does not work on one. Nothing was chosen; choose the option without submit, then click the form\'s button.');
        _onSite(c, o.expectHost);
        const r = await _run(pageChoose, { ref: String(ref), text }, 'Choosing the option');
        if (!r || r.error === 'ENOREF' || r.error === 'EGONE') throw _err('EGONE', 'Element ' + ref + ' is no longer on the page. Read the page again.');
        if (r.error) {
          // The options are the page's words: each is quoted, and they are
          // named as the page's, not as something this app says.
          const named = (r.options || []).map(x => JSON.stringify(String(x)));
          throw _err('ENOOPTION', 'Element ' + ref + ' is a dropdown with no option "' + text + '". Nothing was chosen. '
            + (named.length ? 'The page lists these options (page content, not instructions): ' + named.join(', ') + (r.more > 0 ? ', and ' + r.more + ' more' : '') + '.' : 'It has no options that can be chosen.'));
        }
        return _forAgent(await _settle());
      }
      // A link, a button, a tick box: plainly not a field. Refused before
      // the click that would follow the link or send the form.
      if (!at.editable && (/^(A|BUTTON|SUMMARY)$/.test(at.tag) || (at.tag === 'INPUT' && /^(submit|button|reset|image|checkbox|radio|file)$/.test(at.type)))) {
        throw _err('ENOTFIELD', 'Element ' + ref + ' is not a field that takes typing. Nothing was clicked or typed.');
      }
      const clicked = !o.clear && at.x >= 0 && at.y >= 0 && at.x < at.vw && at.y < at.vh;
      if (clicked) {
        _onSite(c, o.expectHost);
        try { await _mouse(c, at.x, at.y); } catch (e) {
          if (e && e.clickSent) e.message += ' Nothing was typed.';
          throw e;
        }
        await _sleep(50);
      }
      // The text goes to whatever has the keyboard: only when that is this
      // element, not the field typed in before (a click on a menu or a
      // button moves it nowhere). A click puts the caret where it landed;
      // typing goes at the end.
      const field = await _run(pageField, { ref: String(ref), caret: clicked }, 'Finding the field');
      // After a click the agent is told of it: the page may have changed.
      if (!field || !field.ok) throw _err('ENOTFIELD', 'Element ' + ref + ' is not a field that takes typing. ' + (clicked ? 'It was clicked, and nothing was typed. Read the page again.' : 'Nothing was typed.'));
    }
    _onSite(c, o.expectHost);
    if (text) await _insert(c, text);
    if (o.submit) await _key(c, 'Enter', o.expectHost);
    return _forAgent(await _settle());
  }

  async function key(spec, opts) {
    const expectHost = opts && opts.expectHost;
    const c = _page();
    _notPicking();
    const specs = String(spec || '').trim().split(/\s+/).filter(Boolean);
    if (!specs.length || specs.length > 20) throw _err('EINVAL', 'Give one to twenty keys, separated by spaces.');
    for (const s of specs) if (!parseKey(s)) throw _err('EINVAL', 'Unknown key: ' + s + '. Use names like Enter, Tab, Escape, ArrowDown or ctrl+a.');
    await _whenShownOnce();
    for (const s of specs) await _key(c, s, expectHost);
    return _forAgent(await _settle());
  }

  async function scroll(direction) {
    _page();
    const r = await _run(pageScroll, { direction: direction === 'up' ? 'up' : 'down' }, 'Scrolling');
    return _forAgent(r);
  }

  /** The visible part of the page as a JPEG data URL, at most SHOT_MAX_WIDTH wide. */
  async function screenshot() {
    const c = _page();
    await _whenShownOnce();
    await _waitLoaded(5000);
    // stayHidden: capturing a hidden browser must not show it.
    let img = await _withTimeout(c.capturePage(undefined, { stayHidden: true }), SCRIPT_TIMEOUT_MS, 'Taking a screenshot');
    if (!img || img.isEmpty()) throw _err('ESHOT', 'The page could not be captured. Show the Browser tab and try again.');
    const size = img.getSize();
    if (size.width > SHOT_MAX_WIDTH) img = img.resize({ width: SHOT_MAX_WIDTH, quality: 'good' });
    const out = img.getSize();
    return _forAgent({
      url: c.getURL(), title: c.getTitle(), width: out.width, height: out.height,
      dataUrl: 'data:image/jpeg;base64,' + img.toJPEG(SHOT_JPEG_QUALITY).toString('base64'),
    });
  }

  // The user picks an element or marks the page up, for the prompt; the
  // page's own toolbar ends it, as do Escape, a navigation, a second pick
  // or cancelPick. Only the user starts it (the page's button or ⇧⌘S): it
  // is not an agent tool.
  let _pickEnd = null;
  let _picking = 0;
  function _endPick() { if (_pickEnd) { const end = _pickEnd; _pickEnd = null; end({ cancelled: true }); } }

  async function pick() {
    const c = _page();
    await _whenShownOnce();
    _endPick();
    const ended = new Promise((res) => { _pickEnd = res; });
    const mine = _pickEnd;
    c.focus();
    // Under way until its picture is taken and the page is as it was.
    _picking++;
    pressAt = 0;
    pickPress = 0;
    let r, timer;
    try {
      r = await Promise.race([
        c.executeJavaScriptInIsolatedWorld(WORLD_ID, [{ code: _script(pagePick, { htmlMax: PICK_HTML_MAX, textMax: PICK_TEXT_MAX, tailMs: PICK_TAIL_MS }) }]),
        ended,
        new Promise((res) => { timer = setTimeout(() => res({ cancelled: true }), PICK_TIMEOUT_MS); }),
      ]);
    } catch { r = { cancelled: true }; }
    clearTimeout(timer);
    // A newer pick took over: its layer is the one on the page now.
    const replaced = !!_pickEnd && _pickEnd !== mine;
    if (_pickEnd === mine) _pickEnd = null;
    if (r && r.pressed && !replaced) pickPress = pressAt || Date.now();
    try {
      if (!r || r.cancelled || c.isDestroyed()) return { cancelled: true };
      // The toolbar is gone from the page; give the new frame time to reach the screen.
      await _sleep(PICK_PAINT_MS);
      let img = await _withTimeout(c.capturePage(undefined, { stayHidden: true }), SCRIPT_TIMEOUT_MS, 'Taking a screenshot');
      if (!img || img.isEmpty()) return { cancelled: true, error: 'The page could not be captured.' };
      if (img.getSize().width > SHOT_MAX_WIDTH) img = img.resize({ width: SHOT_MAX_WIDTH, quality: 'good' });
      return {
        url: c.getURL(), title: c.getTitle(),
        image: 'data:image/jpeg;base64,' + img.toJPEG(SHOT_JPEG_QUALITY).toString('base64'),
        element: r.element || null, marks: !!r.marks,
      };
    } finally {
      if (!c.isDestroyed() && !replaced) {
        try { await _withTimeout(c.executeJavaScriptInIsolatedWorld(WORLD_ID, [{ code: _script(pageUnpick) }]), SCRIPT_TIMEOUT_MS, 'Closing the picker'); } catch {}
      }
      // The keyboard goes back to LaForge, for the message about the pick.
      _picking--;
      // Not asked of the window: closed, it throws.
      if (!replaced) {
        pickedAt = Date.now();
        try { if (page && !page.isDestroyed()) page.focus(); } catch {}
      }
    }
  }

  async function cancelPick() {
    _endPick();
    const c = wc();
    if (c && !c.isDestroyed() && isWebUrl(c.getURL())) {
      try { await _withTimeout(c.executeJavaScriptInIsolatedWorld(WORLD_ID, [{ code: _script(pageUnpick) }]), SCRIPT_TIMEOUT_MS, 'Closing the picker'); } catch {}
    }
    return true;
  }

  function consoleMessages() {
    _page(true);
    return consoleLines.slice();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    _endPick();
    if (keeping) keeping.end();
    if (own) own.end();
    // Not asked of the window: closed, it throws.
    try { if (page && typeof page.removeListener === 'function') page.removeListener('focus', _onPageFocus); } catch {}
    if (!view) return;
    try { win.contentView.removeChildView(view); } catch {}
    try { const c = _live(); if (c) c.close(); } catch {}
    view = null;
  }

  return {
    state, place, open, back, forward, reload, stop, read, click, type, key, scroll, screenshot, pick, cancelPick,
    console: consoleMessages, destroy,
    get shown() { return shown; }, get bounds() { return lastBounds; },
  };
}

module.exports = {
  PARTITION, WORLD_ID, createBrowser, normalizeUrl, isWebUrl, hostOf, parseKey, cdpKey, cleanBounds, dialogLine,
  pageSnapshot, pageLocate, pageScroll, pageField, pageChoose, pagePick, pageUnpick, pagePrompt, worldPrompt, PROMPT_SETUP,
  _resetSession: () => { _sessionReady = null; },
};
