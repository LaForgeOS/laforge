/**
 * NICE Desktop — computer control (Mac)
 *
 * Lets Code's agent see the screen and work the mouse and keyboard in the
 * user's other apps. It is off until the user turns it on in Settings, and
 * then:
 *  - each app is approved by the user, in a dialog of this process, before
 *    the agent can act in it; approvals last until NICE's page goes;
 *  - browsers can be seen but not used (Code has a browser of its own for
 *    the web), and terminals, IDEs and script editors can be clicked and
 *    scrolled but not typed into (commands go through run_command, where
 *    the user approves them);
 *  - La Forge itself, password managers and the system's password prompts
 *    are never used;
 *  - nothing is typed into a password field or a card field, and no text
 *    that looks like a card number is typed anywhere;
 *  - a bar says "La Forge is controlling your computer" while it does, with
 *    a Stop button, and ⌘⇧Esc stops it from anywhere;
 *  - every action, refused ones too, goes in the session's log.
 *
 * The agent sees the screen scaled down (fitSize: about 1280 pixels wide,
 * under 1400 image tokens, to keep each screenshot cheap) and gives points
 * in that picture; toScreen maps them back to the display. The display is
 * the main one.
 *
 * The mouse and keyboard are worked by a small helper
 * (native/computer-helper.swift) that this module starts and talks to over
 * stdin/stdout. Each action names the app it was approved for, and the
 * helper refuses it if another app would get it by then.
 */

const LIMITS = { maxEdge: 1280, maxTokens: 1400 };
const ZOOM_LIMITS = { maxEdge: 1280, maxTokens: 1400 };
const JPEG_QUALITY = 75;
const TYPE_MAX = 5000;          // characters per type action
const TYPE_PIECE = 200;         // typed a piece at a time, so Stop lands between pieces
const WAIT_MAX_S = 60;
const SCROLL_MAX = 25;
const LOG_MAX = 500;
const IDLE_MS = 2 * 60 * 1000;  // the bar goes after this long with no action, if the page never says it is done
const SETTLE_MS = 250;          // after an action, before its answer (the screen catches up)
const OPEN_WAIT_MS = 4000;

const _err = (code, message) => Object.assign(new Error(message), { code });

/* ── Sizes and coordinates ─────────────────────────────────────────── */

/** Image tokens a model counts for a picture this size. */
const imageTokens = (w, h) => Math.ceil(w / 28) * Math.ceil(h / 28);

/**
 * The largest size with the same shape that fits `limits` ({ maxEdge,
 * maxTokens }), never larger than the original: { width, height }.
 */
function fitSize(width, height, limits = LIMITS) {
  const w0 = Math.max(1, Math.round(width));
  const h0 = Math.max(1, Math.round(height));
  const fits = (w, h) => w <= limits.maxEdge && h <= limits.maxEdge && imageTokens(w, h) <= limits.maxTokens;
  if (fits(w0, h0)) return { width: w0, height: h0 };
  const tall = h0 > w0;
  const long0 = tall ? h0 : w0;
  const aspect = (tall ? w0 : h0) / long0;   // short side per long side
  let lo = 1, hi = long0;                     // lo fits, hi doesn't
  const at = (l) => { const s = Math.max(1, Math.round(l * aspect)); return tall ? [s, l] : [l, s]; };
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (fits(...at(mid))) lo = mid; else hi = mid;
  }
  const [width2, height2] = at(lo);
  return { width: width2, height: height2 };
}

/**
 * How a display is shown to the agent: its bounds in points (as Electron
 * and CGEvent use them) and the size of the screenshot it gets.
 */
function geometry(display, limits = LIMITS) {
  const b = display.bounds;
  const sf = display.scaleFactor || 1;
  // Fitted from the display's pixels, so a Retina screen and a plain one
  // of the same size in points give the same picture.
  const size = fitSize(b.width * sf, b.height * sf, limits);
  return { id: display.id, x: b.x, y: b.y, width: b.width, height: b.height, scaleFactor: sf, imageWidth: size.width, imageHeight: size.height };
}

const _isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** A point in the screenshot, as the display's point: { x, y }. Refuses one outside the picture. */
function toScreen(geo, x, y) {
  if (!_isNum(x) || !_isNum(y)) throw _err('EINVAL', 'A point needs numbers x and y, in pixels of the screenshot.');
  if (x < 0 || y < 0 || x > geo.imageWidth || y > geo.imageHeight) {
    throw _err('EINVAL', `(${x}, ${y}) is outside the screenshot, which is ${geo.imageWidth} × ${geo.imageHeight}.`);
  }
  // Inside the last pixel: the far edge is the display's next point over.
  const sx = Math.min(x, geo.imageWidth - 0.5) * geo.width / geo.imageWidth;
  const sy = Math.min(y, geo.imageHeight - 0.5) * geo.height / geo.imageHeight;
  return { x: geo.x + sx, y: geo.y + sy };
}

/** A display point as a point in the screenshot (rounded), or null when it is off this display. */
function toImage(geo, sx, sy) {
  const x = (sx - geo.x) * geo.imageWidth / geo.width;
  const y = (sy - geo.y) * geo.imageHeight / geo.height;
  if (x < 0 || y < 0 || x > geo.imageWidth || y > geo.imageHeight) return null;
  return { x: Math.round(x), y: Math.round(y) };
}

/** A region of the screenshot [x0, y0, x1, y1] as the display's pixels to crop: { x, y, width, height }. */
function zoomRect(geo, region) {
  if (!Array.isArray(region) || region.length !== 4 || !region.every(_isNum)) {
    throw _err('EINVAL', 'region is [x0, y0, x1, y1] in pixels of the screenshot.');
  }
  let [x0, y0, x1, y1] = region;
  if (x1 < x0) [x0, x1] = [x1, x0];
  if (y1 < y0) [y0, y1] = [y1, y0];
  x0 = Math.max(0, x0); y0 = Math.max(0, y0);
  x1 = Math.min(geo.imageWidth, x1); y1 = Math.min(geo.imageHeight, y1);
  if (x1 - x0 < 4 || y1 - y0 < 4) throw _err('EINVAL', 'That region is too small or outside the screenshot.');
  const px = geo.width * geo.scaleFactor / geo.imageWidth;
  const py = geo.height * geo.scaleFactor / geo.imageHeight;
  return { x: Math.floor(x0 * px), y: Math.floor(y0 * py), width: Math.max(1, Math.round((x1 - x0) * px)), height: Math.max(1, Math.round((y1 - y0) * py)) };
}

/* ── Keys ──────────────────────────────────────────────────────────── */

// macOS virtual key codes (Carbon's kVK_ names), by the names models use:
// xdotool's (Return, BackSpace, Page_Down) and the web's (Enter, ArrowUp).
const KEY_CODES = {
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15, y: 16, t: 17,
  1: 18, 2: 19, 3: 20, 4: 21, 6: 22, 5: 23, '=': 24, 9: 25, 7: 26, '-': 27, 8: 28, 0: 29, ']': 30, o: 31, u: 32,
  '[': 33, i: 34, p: 35, l: 37, j: 38, "'": 39, k: 40, ';': 41, '\\': 42, ',': 43, '/': 44, n: 45, m: 46, '.': 47, '`': 50,
  return: 36, enter: 36, kp_enter: 76, tab: 48, space: 49, backspace: 51, escape: 53, esc: 53,
  delete: 117, forwarddelete: 117, del: 117,
  home: 115, end: 119, pageup: 116, page_up: 116, prior: 116, pagedown: 121, page_down: 121, next: 121,
  left: 123, right: 124, down: 125, up: 126, arrowleft: 123, arrowright: 124, arrowdown: 125, arrowup: 126,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111,
  f13: 105, f14: 107, f15: 113, f16: 106, f17: 64, f18: 79, f19: 80, f20: 90, help: 114, insert: 114,
};
// Windows virtual-key codes, by the same names.
const VK = {
  backspace: 0x08, tab: 0x09, return: 0x0D, enter: 0x0D, kp_enter: 0x0D, escape: 0x1B, esc: 0x1B, space: 0x20,
  pageup: 0x21, page_up: 0x21, prior: 0x21, pagedown: 0x22, page_down: 0x22, next: 0x22, end: 0x23, home: 0x24,
  left: 0x25, up: 0x26, right: 0x27, down: 0x28, arrowleft: 0x25, arrowup: 0x26, arrowright: 0x27, arrowdown: 0x28,
  insert: 0x2D, delete: 0x2E, forwarddelete: 0x2E, del: 0x2E, print: 0x2C, printscreen: 0x2C, print_screen: 0x2C,
  menu: 0x5D, apps: 0x5D, contextmenu: 0x5D, win: 0x5B, windows: 0x5B,
  ';': 0xBA, '=': 0xBB, ',': 0xBC, '-': 0xBD, '.': 0xBE, '/': 0xBF, '`': 0xC0, '[': 0xDB, '\\': 0xDC, ']': 0xDD, "'": 0xDE,
};
for (let i = 0; i < 26; i++) VK[String.fromCharCode(97 + i)] = 0x41 + i;
for (let i = 0; i < 10; i++) VK[String(i)] = 0x30 + i;
for (let i = 1; i <= 24; i++) VK['f' + i] = 0x6F + i;

// CGEventFlags. The Windows helper maps the same bits to Ctrl, Alt, Shift
// and the Windows key.
const FLAGS = { shift: 0x20000, ctrl: 0x40000, alt: 0x80000, cmd: 0x100000, fn: 0x800000 };
const MODIFIERS = {
  cmd: 'cmd', command: 'cmd', super: 'cmd', meta: 'cmd', win: 'cmd', windows: 'cmd', mod: 'cmd',
  ctrl: 'ctrl', control: 'ctrl', alt: 'alt', option: 'alt', opt: 'alt', shift: 'shift', fn: 'fn',
};
// On Windows, cmd is what a Mac shortcut means there: ctrl ("cmd+s" saves,
// rather than opening search with the Windows key). The Windows key goes
// by win, windows, super or meta. There is no fn.
const MODIFIERS_WIN = { ...MODIFIERS, cmd: 'ctrl', command: 'ctrl', mod: 'ctrl', fn: null };
const _mods = (platform) => (platform === 'win32' ? MODIFIERS_WIN : MODIFIERS);
const _modWords = (platform) => (platform === 'win32' ? 'ctrl, alt, shift or win' : 'cmd, ctrl, alt, shift or fn');

/** Modifier names ("cmd+shift", "ctrl") as CGEventFlags. Refuses anything else. */
function modifierFlags(text, platform = 'darwin') {
  const s = String(text == null ? '' : text).trim();
  if (!s) return 0;
  let flags = 0;
  for (const part of s.toLowerCase().split('+').map(p => p.trim()).filter(Boolean)) {
    const m = _mods(platform)[part];
    if (!m) throw _err('EINVAL', `"${part}" is not a modifier key: use ${_modWords(platform)}.`);
    flags |= FLAGS[m];
  }
  return flags;
}

/**
 * Keys as the model writes them ("cmd+s", "Return", "ctrl+shift+Tab Down
 * Down"), space-separated presses each with its modifiers, as
 * [{ code, flags, label, char? }]. Refuses a key it doesn't know: text goes
 * through type.
 */
function parseKeys(text, platform = 'darwin') {
  const codes = platform === 'win32' ? VK : KEY_CODES;
  const mods = _mods(platform);
  const presses = String(text == null ? '' : text).trim().split(/\s+/).filter(Boolean);
  if (!presses.length) throw _err('EINVAL', 'Say which keys to press, like "cmd+s" or "Return".');
  if (presses.length > 50) throw _err('EINVAL', 'At most 50 key presses at once.');
  return presses.map((press) => {
    // "+" itself is a key when it ends the press ("cmd++").
    const parts = press === '+' ? ['+'] : press.replace(/\+\+$/, '+plus').split('+');
    const keyName = parts.pop();
    let flags = 0;
    for (const p of parts) {
      const m = mods[p.toLowerCase()];
      if (!m) throw _err('EINVAL', `"${p}" in "${press}" is not a modifier key: use ${_modWords(platform)}.`);
      flags |= FLAGS[m];
    }
    let name = keyName === 'plus' ? '=' : keyName;
    if (keyName === 'plus' || keyName === '+') { name = '='; flags |= FLAGS.shift; }
    const lower = name.length === 1 ? name.toLowerCase() : name.toLowerCase().replace(/[\s-]/g, '_');
    // A capital letter on its own is that letter with shift. In a shortcut
    // it is only how the shortcut was written: "Cmd+Q" is quit, and with
    // shift added it would be Log Out. A shortcut that wants shift says so.
    if (name.length === 1 && /[A-Z]/.test(name) && !(flags & (FLAGS.cmd | FLAGS.ctrl | FLAGS.alt))) flags |= FLAGS.shift;
    let code = codes[lower];
    if (code == null) code = codes[lower.replace(/_/g, '')];
    if (code == null && MODIFIERS[lower]) throw _err('EINVAL', `"${press}" is only a modifier: say which key goes with it, like "${lower}+c".`);
    if (code == null) throw _err('EINVAL', `"${keyName}" is not a key this knows. Use names like Return, Tab, Escape, BackSpace, Delete, Up, Page_Down, F5, or a letter or digit; type text with the type action.`);
    // A press that types a character: a letter, digit or sign, or the space
    // bar, with no cmd or ctrl. Those are text as much as type's is.
    const types = (name.length === 1 || lower === 'space') && !(flags & (FLAGS.cmd | FLAGS.ctrl));
    // `char`, on a Mac: the key is named by what it types, so the helper
    // finds it on the keyboard layout in use (code is its US position, the
    // fallback). Windows' codes already name the character.
    const char = platform !== 'win32' && name.length === 1 ? { char: lower } : {};
    return { code, flags, label: press, ...char, ...(types ? { text: lower === 'space' ? ' ' : name } : {}) };
  });
}

/* ── Which apps, and how ───────────────────────────────────────────── */

// Mac bundle ids, matched exactly or as a prefix ending in "."; and on
// Windows the exe's name, which the helper gives as the bundle id.
const BROWSERS = ['com.apple.Safari', 'com.apple.SafariTechnologyPreview', 'com.google.Chrome', 'com.google.Chrome.', 'org.chromium.Chromium',
  'org.mozilla.firefox', 'org.mozilla.firefoxdeveloperedition', 'org.mozilla.nightly', 'com.microsoft.edgemac', 'com.microsoft.edgemac.',
  'company.thebrowser.', 'com.brave.Browser', 'com.brave.Browser.', 'com.operasoftware.', 'com.vivaldi.Vivaldi', 'app.zen-browser.zen',
  'com.kagi.kagimacOS', 'ai.perplexity.comet', 'com.openai.atlas', 'org.torproject.torbrowser', 'com.duckduckgo.macos.browser',
  'net.waterfox.waterfox', 'io.sigmaos.sigmaos.macos', 'com.naver.Whale', 'ru.yandex.desktop.yandex-browser',
  'chrome.exe', 'msedge.exe', 'firefox.exe', 'brave.exe', 'opera.exe', 'opera_gx.exe', 'vivaldi.exe', 'arc.exe', 'iexplore.exe',
  'chromium.exe', 'waterfox.exe', 'librewolf.exe', 'floorp.exe', 'zen.exe', 'comet.exe', 'whale.exe', 'duckduckgo.exe',
  'thorium.exe', 'palemoon.exe', 'browser.exe', 'sidekick.exe', 'wavebox.exe', 'maxthon.exe'];
const CODE_APPS = ['com.apple.Terminal', 'com.googlecode.iterm2', 'dev.warp.', 'com.mitchellh.ghostty', 'net.kovidgoyal.kitty', 'org.alacritty',
  'io.alacritty', 'co.zeit.hyper', 'com.github.wez.wezterm', 'com.microsoft.VSCode', 'com.microsoft.VSCodeInsiders', 'com.vscodium',
  'com.todesktop.230313mzl4w4u92', 'com.exafunction.windsurf', 'com.apple.dt.Xcode', 'com.jetbrains.', 'com.google.android.studio',
  'com.sublimetext.', 'dev.zed.', 'com.panic.Nova', 'com.openai.codex', 'com.apple.ScriptEditor2', 'com.apple.Automator', 'com.apple.shortcuts', 'com.trae.app',
  'com.kiro.', 'dev.kiro.', 'com.tabby', 'org.tabby', 'com.termius-dmg.mac', 'com.panic.Prompt3',
  'windowsterminal.exe', 'openconsole.exe', 'conhost.exe', 'cmd.exe', 'powershell.exe', 'pwsh.exe', 'powershell_ise.exe',
  'wsl.exe', 'wslhost.exe', 'bash.exe', 'mintty.exe', 'alacritty.exe', 'wezterm-gui.exe', 'hyper.exe', 'tabby.exe', 'warp.exe',
  'putty.exe', 'mobaxterm.exe', 'termius.exe', 'code.exe', 'code - insiders.exe', 'vscodium.exe', 'codium.exe', 'cursor.exe',
  'windsurf.exe', 'devenv.exe', 'idea64.exe', 'idea.exe', 'pycharm64.exe', 'webstorm64.exe', 'phpstorm64.exe', 'goland64.exe',
  'rider64.exe', 'clion64.exe', 'rubymine64.exe', 'datagrip64.exe', 'rustrover64.exe', 'fleet.exe', 'studio64.exe',
  'sublime_text.exe', 'zed.exe', 'notepad++.exe', 'codex.exe', 'kiro.exe', 'trae.exe', 'qtcreator.exe', 'eclipse.exe'];
// Never used: password managers and the system's own password and
// Touch ID prompts. La Forge itself is added by the host.
const NEVER = ['com.1password.', 'com.agilebits.', 'com.bitwarden.desktop', 'com.apple.Passwords', 'com.apple.keychainaccess',
  'com.lastpass.LastPass', 'org.keepassxc.keepassxc', 'in.sinew.Enpass-Desktop', 'com.dashlane.', 'com.nordpass.',
  'com.apple.SecurityAgent', 'com.apple.loginwindow', 'com.apple.LocalAuthentication.UIAgent', 'com.apple.coreautha',
  'com.apple.CoreAuthentication', 'com.laforgeos.desktop', 'com.github.Electron',
  '1password.exe', 'bitwarden.exe', 'keepass.exe', 'keepassxc.exe', 'lastpass.exe', 'dashlane.exe', 'nordpass.exe', 'enpass.exe',
  'roboform.exe', 'keeperpasswordmanager.exe', 'proton pass.exe', 'consent.exe', 'logonui.exe', 'credentialuibroker.exe',
  'lockapp.exe', 'credwiz.exe', 'la forge.exe'];

// Ignoring case: Windows's exe names have none that counts.
const _matches = (list, id) => {
  if (!id) return false;
  const lower = String(id).toLowerCase();
  return list.some(p => { const q = p.toLowerCase(); return q.endsWith('.') ? lower.startsWith(q) : lower === q; });
};

/**
 * What the agent may do in an app: 'never', 'see' (browsers: seen in
 * screenshots, never clicked or typed into), 'click' (terminals and IDEs:
 * plain left clicks and scrolling only) or 'full'.
 */
function tierOf(app, own = {}) {
  const id = app && app.bundleId;
  if (!app || (own.pid && app.pid === own.pid) || (own.bundleId && id && id.toLowerCase() === own.bundleId.toLowerCase())
    || (own.path && app.path && app.path.toLowerCase() === own.path.toLowerCase())) return 'never';
  if (_matches(NEVER, id)) return 'never';
  if (_matches(BROWSERS, id)) return 'see';
  if (_matches(CODE_APPS, id)) return 'click';
  return 'full';
}

/**
 * What an action needs of the app it lands in: 'click' for a plain left
 * click, scrolling or moving the pointer, 'full' for typing, keys, other
 * buttons, clicks with modifier keys and drags.
 */
function needOf(action, input = {}) {
  if (action === 'move' || action === 'scroll') return input.modifiers ? 'full' : 'click';
  if (action === 'click' || action === 'double_click') return (input.button && input.button !== 'left') || input.modifiers ? 'full' : 'click';
  return 'full';
}

const allows = (tier, need) => tier === 'full' || (tier === 'click' && need === 'click');

const TIER_WORDS = {
  see: 'Code can see it in screenshots but not click or type in it. For websites, Code has a browser of its own: use browser_open.',
  click: 'Code can click and scroll in it, but not type or press keys there. Run commands with run_command instead, where the user approves each one.',
};

/* ── What must never be typed ──────────────────────────────────────── */

const SENSITIVE_LABEL = /pass(word|code|phrase)|\bpin\b|one[- ]time|\b2fa\b|verification code|card ?(number|no\b)|credit ?card|debit ?card|\bcvv|\bcvc|security code|expir(y|ation)|\biban\b|routing|account (number|no\b)|sort code|\bssn\b|social security|tax id/i;

/** Why the field with the keyboard must not be typed into, or null. `focus` is the helper's focus info. */
function sensitiveField(focus) {
  if (!focus || typeof focus !== 'object') return null;
  // A Mac secure text field; on Windows, UI Automation's IsPassword.
  if (focus.secure === true || focus.subrole === 'AXSecureTextField' || focus.role === 'AXSecureTextField') return 'The field that has the keyboard is a password field.';
  const words = ['title', 'description', 'placeholder', 'label', 'identifier', 'help'].map(k => focus[k]).filter(v => typeof v === 'string').join(' ');
  if (words && SENSITIVE_LABEL.test(words)) return 'The field that has the keyboard asks for a password, a code or payment details.';
  return null;
}

/**
 * Whether text holds a card number: 13 to 19 digits, spaces or dashes
 * between, that pass the Luhn check. A card number is looked for where one
 * can start and end: at the ends of a run of digits and at its spaces and
 * dashes, so "4111 1111 1111 1111 123" is found by its first four groups.
 * Not at every digit of a long number: one in ten of those stretches passes
 * the check by chance, and an 18-digit order number has dozens of them.
 * `anywhere` looks at every digit all the same: for key presses, which come
 * with no spaces to go by.
 */
function hasCardNumber(text, anywhere = false) {
  const runs = String(text || '').match(/\d[\d -]{11,}\d/g) || [];
  for (const run of runs) {
    const groups = anywhere ? run.replace(/[ -]/g, '').split('') : run.split(/[ -]+/);
    for (let i = 0; i < groups.length; i++) {
      if (!/^[3-6]/.test(groups[i])) continue;
      let digits = '';
      for (let j = i; j < groups.length && digits.length + groups[j].length <= 19; j++) {
        digits += groups[j];
        if (digits.length >= 13 && _luhn(digits)) return true;
      }
    }
  }
  return false;
}

// Half of a two-part character (an emoji, say) with its other half missing.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * Where the piece of `text` that starts at `from` ends: TYPE_PIECE on, or
 * one more so the cut never falls inside a two-part character or between
 * \r and \n (the Mac helper would press Return for each half).
 */
function _pieceEnd(text, from) {
  const end = from + TYPE_PIECE;
  if (end >= text.length) return text.length;
  const last = text.charCodeAt(end - 1), next = text.charCodeAt(end);
  const pair = last >= 0xD800 && last <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF;
  return pair || (last === 13 && next === 10) ? end + 1 : end;
}

function _luhn(d) {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = d.charCodeAt(d.length - 1 - i) - 48;
    if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return sum % 10 === 0;
}

/* ── The host ──────────────────────────────────────────────────────── */

/**
 * One per NICE page. deps:
 *   helper     { call(cmd, args) → Promise<object> } (createHelper)
 *   display()  the main display: { id, bounds, scaleFactor }
 *   capture({ display, width, height }) → Promise<NativeImage-like>: the
 *              whole display at that size ({ isEmpty, getSize, resize, crop, toJPEG })
 *   enabled()  whether the user has turned computer control on
 *   screenAccess() 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown'
 *   ask(app, tier) → Promise<boolean>: the user's answer to "let Code use this app?"
 *   indicator  { show(), hide() }: the bar, its Stop button and hotkey
 *   onStop()   tells the page the user stopped it
 *   own        { pid, bundleId, path }: La Forge itself
 *   platform   'darwin' or 'win32' (process.platform): key codes and words
 *   points     { toDevice(p), fromDevice(p) }: display points to the
 *              helper's and back (Windows: Electron's DIPs to physical
 *              pixels); the same by default
 *   sleep(ms), now()
 */
function createComputerHost(deps) {
  const same = (p) => ({ x: p.x, y: p.y });
  const d = Object.assign({ sleep: (ms) => new Promise(r => setTimeout(r, ms)), now: () => Date.now(), own: {}, platform: process.platform }, deps);
  const pts = Object.assign({ toDevice: same, fromDevice: same }, d.points);
  const win = d.platform === 'win32';
  const approved = new Map();   // app key → name
  const refused = new Set();    // apps the user said no to
  const log = [];
  let stopped = false;
  let active = false;
  let idleTimer = null;
  let destroyed = false;
  // One action at a time: a second one waits for the first, so nothing is
  // sent while the user is still being asked about an app.
  let queue = Promise.resolve();

  const keyOf = (app) => app.bundleId || app.path || app.name || String(app.pid);
  // Visual Studio Code calls itself "Code", the agent's own name, and "Code
  // can't type in Code" tells the model nothing: an app of that name goes by
  // its file's name (Visual Studio Code.app) when that says more, as it does
  // where the user is asked (main.js).
  const nameOf = (app) => {
    const name = (app && (app.name || app.bundleId)) || 'an app';
    if (!app || String(name).trim().toLowerCase() !== 'code' || typeof app.path !== 'string') return name;
    const file = app.path.split(/[\\/]/).filter(Boolean).pop() || '';
    const base = file.replace(/\.(app|exe)$/i, '').trim();
    return base && base.toLowerCase() !== 'code' ? base : name;
  };

  function _log(entry) {
    log.push({ at: new Date(d.now()).toISOString(), ...entry });
    if (log.length > LOG_MAX) log.splice(0, log.length - LOG_MAX);
  }

  function _active() {
    if (!active) { active = true; d.indicator && d.indicator.show(); }
    clearTimeout(idleTimer);
    idleTimer = setTimeout(end, IDLE_MS);
    if (idleTimer && idleTimer.unref) idleTimer.unref();
  }

  /** The agent is done for now (its turn ended): the bar goes. */
  function end() {
    clearTimeout(idleTimer);
    idleTimer = null;
    if (active) { active = false; d.indicator && d.indicator.hide(); }
  }

  /** The user stopped it (the bar's button or the hotkey). Actions fail until resume(). */
  function stop() {
    if (stopped && !active) return;
    stopped = true;
    end();
    _log({ action: 'stop', ok: true, detail: 'Stopped by the user' });
    // Whatever the helper is in the middle of ends with it; a fresh one then
    // lets go of any button or key that was left held down.
    if (typeof d.helper.close === 'function') { try { d.helper.close(); } catch {} }
    d.helper.call('release').catch(() => {});
    if (d.onStop) d.onStop();
  }

  /**
   * A new turn from the user: actions may run again. An app they said no to
   * may be asked about once more: the no may have been a Return meant for
   * another window, or they have changed their mind, and there is nowhere
   * else to take it back. Within a turn it is still not asked twice.
   */
  function resume() { stopped = false; refused.clear(); }

  function _check() {
    if (destroyed) throw _err('EGONE', 'Computer control has closed.');
    if (!d.enabled()) throw _err('EOFF', 'Computer control is off. The user can turn it on in La Forge\'s Settings, under Code.');
    if (stopped) throw _err('ESTOPPED', 'The user stopped computer control. Do not take any more actions on the computer in this turn.');
  }

  async function _trusted() {
    const info = await d.helper.call('info');
    if (!info.trusted) throw _err('EPERM', 'La Forge does not have Accessibility permission, which it needs to use the mouse and keyboard. Ask the user to turn on La Forge in System Settings > Privacy & Security > Accessibility (La Forge\'s Settings, under Code, opens it), then try again.');
  }

  const _geo = () => geometry(d.display());

  // The app gets the action, if the user allows it: refuses otherwise.
  async function _permit(app, need, what) {
    const tier = tierOf(app, d.own);
    const name = nameOf(app);
    if (tier === 'never') {
      const own = d.own && (app.pid === d.own.pid || (d.own.bundleId && app.bundleId === d.own.bundleId));
      throw _err('EAPP', own
        ? 'That is La Forge itself, which Code does not control. Move or hide its window, or ask the user.'
        : name + ' is never controlled by Code: it holds passwords or asks for them. Ask the user to do this step.');
    }
    if (!allows(tier, need)) throw _err('EAPP', `Code can't ${what} in ${name}. ${TIER_WORDS[tier]}`);
    // Windows keeps a normal app's input away from one run as administrator.
    if (app.elevated) throw _err('EAPP', `${name} is running as administrator, and Windows doesn't let La Forge control it. Ask the user to do this step, or to reopen ${name} normally.`);
    const key = keyOf(app);
    if (approved.has(key)) return;
    if (refused.has(key)) throw _err('EDENIED', `The user did not allow Code to control ${name}. Do not try again; ask the user or take another approach.`);
    // The bar and its Stop stay while the question is open, however long.
    clearTimeout(idleTimer);
    let yes;
    try { yes = await d.ask(app, tier); } finally { if (active) _active(); }
    _check();
    if (!yes) {
      refused.add(key);
      throw _err('EDENIED', `The user did not allow Code to control ${name}.`);
    }
    approved.set(key, name);
    // The question brought La Forge forward: the app goes back in front.
    if (app.pid) {
      await d.helper.call('activate', { pid: app.pid }).catch(() => {});
      await d.sleep(300);
    }
  }

  // The app that took the mouse or keyboard from the approved one comes
  // from the helper by name alone, and Visual Studio Code's is "Code", the
  // agent's own. An app of that name is looked up, to go by its file's name
  // as everywhere else; when the look doesn't find it (`is` says whether it
  // did), it is "Another app": "Code has the keyboard now" would be read as
  // the agent itself.
  const _isCode = (name) => typeof name === 'string' && name.trim().toLowerCase() === 'code';
  async function _taker(name, look, is) {
    if (!_isCode(name)) return name;
    let found = null;
    try { found = await look(); } catch { /* not found */ }
    const full = found && typeof found === 'object' && is(found) ? nameOf(found) : '';
    return full && !_isCode(full) ? full : 'Another app';
  }

  // `args` is what the helper was sent: a point for the mouse, none for keys.
  async function _moved(e, args) {
    const m = /^EMOVED:(.*)$/.exec((e && e.message) || '');
    if (!m) return e;
    const atPoint = !!args && _isNum(args.x) && _isNum(args.y);
    const name = await _taker(m[1],
      () => atPoint ? d.helper.call('appAt', { x: args.x, y: args.y }) : d.helper.call('frontmost'),
      (found) => _isCode(found.name));
    return _err('EMOVED', `${name} is there now, not the app this was meant for. Take a new screenshot before acting again.`);
  }

  async function _helper(cmd, args) {
    try { return await d.helper.call(cmd, args); } catch (e) { throw await _moved(e, args); }
  }

  async function _screenshot() {
    const access = d.screenAccess ? d.screenAccess() : 'unknown';
    if (access === 'denied' || access === 'restricted') {
      throw _err('EPERM', 'La Forge does not have Screen Recording permission, which it needs to see the screen. Ask the user to turn on La Forge in System Settings > Privacy & Security > Screen & System Audio Recording, then quit and reopen La Forge.');
    }
    const geo = _geo();
    const img = await d.capture({ display: d.display(), width: geo.imageWidth, height: geo.imageHeight });
    if (!img || img.isEmpty()) throw _err('EPERM', win ? 'The screen could not be captured. It may be locked, or showing a User Account Control prompt.' : 'The screen could not be captured. La Forge may need Screen Recording permission: System Settings > Privacy & Security > Screen & System Audio Recording.');
    let shot = img;
    const s = shot.getSize();
    if (s.width !== geo.imageWidth || s.height !== geo.imageHeight) shot = shot.resize({ width: geo.imageWidth, height: geo.imageHeight, quality: 'good' });
    return { geo, dataUrl: 'data:image/jpeg;base64,' + shot.toJPEG(JPEG_QUALITY).toString('base64') };
  }

  async function _zoom(region) {
    const geo = _geo();
    const rect = zoomRect(geo, region);
    const full = await d.capture({ display: d.display(), width: Math.round(geo.width * geo.scaleFactor), height: Math.round(geo.height * geo.scaleFactor) });
    if (!full || full.isEmpty()) throw _err('EPERM', win ? 'The screen could not be captured.' : 'The screen could not be captured. La Forge may need Screen Recording permission.');
    const fs = full.getSize();
    // The capture may come back a little off the size asked for.
    const kx = fs.width / Math.round(geo.width * geo.scaleFactor), ky = fs.height / Math.round(geo.height * geo.scaleFactor);
    const crop = full.crop({ x: Math.round(rect.x * kx), y: Math.round(rect.y * ky), width: Math.max(1, Math.round(rect.width * kx)), height: Math.max(1, Math.round(rect.height * ky)) });
    const cs = crop.getSize();
    const size = fitSize(cs.width, cs.height, ZOOM_LIMITS);
    const out = size.width === cs.width && size.height === cs.height ? crop : crop.resize({ width: size.width, height: size.height, quality: 'best' });
    return { width: size.width, height: size.height, dataUrl: 'data:image/jpeg;base64,' + out.toJPEG(85).toString('base64') };
  }

  // In the helper's terms: physical pixels on Windows.
  const _point = (geo, input) => pts.toDevice(toScreen(geo, input.x, input.y));

  async function _appAt(p) {
    const app = await d.helper.call('appAt', { x: p.x, y: p.y });
    if (!app || !app.pid) throw _err('EAPP', 'No app is at that point.');
    return app;
  }

  async function _front() {
    const app = await d.helper.call('frontmost');
    if (!app || !app.pid) throw _err('EAPP', 'No app is in front to take the keyboard. Click in the app first.');
    return app;
  }

  const BUTTONS = ['left', 'right', 'middle'];
  const DIRS = { up: [0, 1], down: [0, -1], left: [1, 0], right: [-1, 0] };

  /**
   * Runs one action: { action, ...input } as computer tools send them.
   * Resolves to what the agent is told: { done, app?, image? ... }.
   */
  async function act(action, input) {
    input = input && typeof input === 'object' ? input : {};
    _check();
    const run = queue.then(() => _act(action, input));
    queue = run.catch(() => {});
    return run;
  }

  async function _act(action, input) {
    _check();
    _active();
    const entry = { action };
    try {
      const out = await _run(action, input, entry);
      _log({ ...entry, ok: true });
      return out;
    } catch (e) {
      _log({ ...entry, ok: false, error: (e && e.message) || String(e) });
      throw e;
    }
  }

  // Refuses when the field with the keyboard asks for a password, a code
  // or payment details, and when the helper can't say which field it is:
  // not knowing is no reason to type. An answer that names no field (no
  // role, or an empty one) is not knowing either, unless the app said that
  // nothing has the keyboard (`none`). And when the keyboard is with
  // another app than the one in front (a launcher's panel takes keys
  // without coming forward), the text would go to an app the user was
  // never asked about.
  async function _notSensitive(app) {
    const unknown = () => _err('EFOCUS', 'Could not tell which field has the keyboard, so nothing was typed. Try again; if it keeps happening, ask the user to type this.');
    let focus;
    try { focus = await d.helper.call('focus'); } catch { throw unknown(); }
    if (!focus || typeof focus !== 'object') throw unknown();
    if (_isNum(focus.pid) && app && focus.pid !== app.pid) {
      const taker = typeof focus.app === 'string' && focus.app
        ? await _taker(focus.app, () => d.helper.call('frontmost'), (found) => found.pid === focus.pid)
        : 'Another app';
      throw _err('EMOVED', `${taker} has the keyboard now, not ${nameOf(app)}. Take a new screenshot before acting again.`);
    }
    if (!(typeof focus.role === 'string' && focus.role.trim()) && focus.none !== true) throw unknown();
    const why = sensitiveField(focus);
    if (why) throw _err('ESENSITIVE', why + ' Code never types passwords, codes or payment details: ask the user to enter them.');
  }

  async function _run(action, input, entry) {
    const geo = _geo();
    switch (action) {
      case 'screenshot': {
        const shot = await _screenshot();
        entry.detail = shot.geo.imageWidth + '×' + shot.geo.imageHeight;
        return { width: shot.geo.imageWidth, height: shot.geo.imageHeight, image: shot.dataUrl };
      }
      case 'zoom': {
        const z = await _zoom(input.region);
        entry.detail = JSON.stringify(input.region);
        return { width: z.width, height: z.height, image: z.dataUrl };
      }
      case 'cursor': {
        const c = pts.fromDevice(await d.helper.call('cursor'));
        const p = toImage(geo, c.x, c.y);
        return p ? { x: p.x, y: p.y } : { note: 'The pointer is on another display.' };
      }
      case 'wait': {
        const s = Math.min(WAIT_MAX_S, Math.max(0, Number(input.seconds) || 1));
        entry.detail = s + ' s';
        const until = d.now() + s * 1000;
        while (d.now() < until) { _check(); await d.sleep(Math.min(250, until - d.now())); }
        return { done: true, waited: s };
      }
      case 'open_app': {
        const name = String(input.app || '').trim();
        if (!name) throw _err('EINVAL', win ? 'Say which app to open, by its name in the Start menu (like "Notepad").' : 'Say which app to open, by its name (like "TextEdit") or bundle id.');
        // A name or a bundle id, never a path: only apps that are installed.
        if (/[\\/]|\.\./.test(name)) throw _err('EINVAL', 'Say the app by its name (like "TextEdit")' + (win ? '' : ' or bundle id') + ', not by a path.');
        await _trusted();
        let app;
        try { app = await d.helper.call('resolve', { name }); } catch { throw _err('ENOAPP', `No app named "${name}" was found in ${win ? 'the Start menu' : 'Applications'}.`); }
        entry.app = nameOf(app);
        // A Windows Store app is known by name until it runs: the user is
        // asked about it when Code first acts in it. On a Mac the user is
        // always asked first, whatever the app says about itself.
        if (app.bundleId || !win) await _permit(app, 'click', 'work');
        await d.helper.call('open', { path: app.path });
        const isIt = (f) => !!f && ((app.bundleId && f.bundleId === app.bundleId) || (!!f.path && f.path === app.path)
          || (!app.bundleId && !!f.name && !!app.name && f.name.toLowerCase() === app.name.toLowerCase()));
        // Until it is in front, or a few seconds.
        const until = d.now() + OPEN_WAIT_MS;
        let front = null;
        while (d.now() < until) {
          front = await d.helper.call('frontmost').catch(() => null);
          if (isIt(front)) break;
          await d.sleep(200);
        }
        return { done: true, app: nameOf(app), inFront: isIt(front) };
      }
      case 'move': case 'click': case 'double_click': case 'scroll': {
        await _trusted();
        // Claude's toolset may click or scroll where the pointer is.
        const here = input.x == null && input.y == null && action !== 'move';
        const p = here ? await d.helper.call('cursor') : _point(geo, input);
        const button = action === 'double_click' ? 'left' : (input.button || 'left');
        if (!BUTTONS.includes(button)) throw _err('EINVAL', 'button is left, right or middle.');
        const flags = modifierFlags(input.modifiers, d.platform);
        const app = await _appAt(p);
        entry.app = nameOf(app);
        entry.detail = here ? 'where the pointer is' : `(${input.x}, ${input.y})`;
        // The menu bar's commands (Edit > Paste, Shell > Run…) do what keys
        // do: an app that is only clicked in doesn't get them.
        const menu = app.menuBar === true && action !== 'move';
        const what = menu ? 'use the menu bar' : action === 'scroll' ? 'scroll' : action === 'move' ? 'move the pointer' : (button !== 'left' ? button + '-click' : input.modifiers ? 'click with ' + input.modifiers : 'click');
        await _permit(app, menu ? 'full' : needOf(action, { ...input, button }), what);
        _check();
        if (action === 'move') await _helper('move', { x: p.x, y: p.y, flags, expectPid: app.pid });
        else if (action === 'scroll') {
          const dir = DIRS[input.direction];
          if (!dir) throw _err('EINVAL', 'direction is up, down, left or right.');
          const n = Math.min(SCROLL_MAX, Math.max(1, Math.round(Number(input.amount) || 3)));
          entry.detail += ' ' + input.direction + ' ' + n;
          await _helper('scroll', { x: p.x, y: p.y, dx: dir[0] * n, dy: dir[1] * n, flags, expectPid: app.pid });
        } else {
          const count = action === 'double_click' ? 2 : Math.min(3, Math.max(1, Math.round(Number(input.clicks) || 1)));
          await _helper('click', { x: p.x, y: p.y, button, count, flags, expectPid: app.pid });
        }
        await d.sleep(SETTLE_MS);
        return { done: true, app: nameOf(app) };
      }
      case 'drag': {
        await _trusted();
        const from = Array.isArray(input.from) ? input.from : [];
        const to = Array.isArray(input.to) ? input.to : [];
        const a = pts.toDevice(toScreen(geo, from[0], from[1]));
        const b = pts.toDevice(toScreen(geo, to[0], to[1]));
        const flags = modifierFlags(input.modifiers, d.platform);
        const app = await _appAt(a);
        const target = await _appAt(b);
        entry.app = nameOf(app);
        entry.detail = `(${from[0]}, ${from[1]}) → (${to[0]}, ${to[1]})`;
        await _permit(app, 'full', 'drag');
        // What is dropped lands in the app under the end point.
        if (keyOf(target) !== keyOf(app)) await _permit(target, 'full', 'drop things');
        _check();
        await _helper('drag', { x: a.x, y: a.y, toX: b.x, toY: b.y, flags, expectPid: app.pid });
        await d.sleep(SETTLE_MS);
        return { done: true, app: nameOf(app) };
      }
      case 'type': {
        await _trusted();
        // Half of a character on its own (a lone surrogate) is no text, and
        // the Mac helper can't read a request that holds one.
        const text = String(input.text == null ? '' : input.text).replace(LONE_SURROGATE, '\ufffd');
        if (!text) throw _err('EINVAL', 'There is no text to type.');
        if (text.length > TYPE_MAX) throw _err('EINVAL', `At most ${TYPE_MAX} characters at a time.`);
        const app = await _front();
        entry.app = nameOf(app);
        entry.detail = text.length > 200 ? text.slice(0, 200) + '…' : text;
        await _permit(app, 'full', 'type');
        if (hasCardNumber(text)) throw _err('ESENSITIVE', 'That text holds what looks like a card number. Code never types payment details: ask the user to enter them.');
        // Tab and Return move the keyboard to another field: each stretch
        // up to one is typed only after a look at the field it goes in.
        for (const part of text.match(/[^\t\r\n]*(?:\r\n|[\t\r\n])?/g).filter(Boolean)) {
          await _notSensitive(app);
          for (let i = 0, end; i < part.length; i = end) {
            _check();
            end = _pieceEnd(part, i);
            await _helper('type', { text: part.slice(i, end), expectPid: app.pid });
          }
        }
        await d.sleep(SETTLE_MS);
        return { done: true, app: nameOf(app), typed: text.length };
      }
      case 'key': {
        await _trusted();
        const keys = parseKeys(input.keys, d.platform);
        const repeat = Math.min(100, Math.max(1, Math.round(Number(input.repeat) || 1)));
        const app = await _front();
        entry.app = nameOf(app);
        entry.detail = String(input.keys) + (repeat > 1 ? ' ×' + repeat : '');
        await _permit(app, 'full', 'press keys');
        const typed = keys.map(k => k.text || '').join('');
        if (hasCardNumber(typed.repeat(repeat), true)) throw _err('ESENSITIVE', 'Those keys spell what looks like a card number. Code never types payment details: ask the user to enter them.');
        // One press a call: the helper checks before each that the approved
        // app still has the keyboard (a shortcut may have changed the app in
        // front), and Stop lands between presses. Keys that type a character
        // are text: the field they go in is looked at first, and again
        // after any key that may have moved to another field.
        let looked = false;
        for (let r = 0; r < repeat; r++) {
          for (const k of keys) {
            _check();
            if (k.text && !looked) { await _notSensitive(app); looked = true; }
            await _helper('key', { keys: [{ code: k.code, flags: k.flags, ...(k.char ? { char: k.char } : {}) }], repeat: 1, expectPid: app.pid });
            if (!k.text) looked = false;
          }
        }
        await d.sleep(SETTLE_MS);
        return { done: true, app: nameOf(app) };
      }
      default:
        throw _err('EINVAL', 'Unknown computer action: ' + action);
    }
  }

  function destroy() {
    destroyed = true;
    end();
  }

  return {
    act, end, stop, resume, destroy,
    /** The session's actions so far: [{ at, action, app?, detail?, ok, error? }]. */
    log: () => log.slice(),
    /** Apps the user allowed in this session, by name. */
    approvedApps: () => [...approved.values()],
    get stopped() { return stopped; },
    get active() { return active; },
  };
}

/* ── The helper process ────────────────────────────────────────────── */

/**
 * Starts the helper on first use and keeps it; calls resolve to its answer
 * or reject with its error. spawn is child_process.spawn.
 */
function createHelper({ file, spawn, timeoutMs = 15000 }) {
  let current = null;   // { proc, gone(why) }: the helper running now
  let seq = 0;
  const waiting = new Map();

  function _start() {
    if (current) return current;
    const proc = spawn(file, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    const me = { proc, gone: null };
    let buf = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        const w = waiting.get(msg.id);
        if (!w || w.owner !== me) continue;
        waiting.delete(msg.id);
        clearTimeout(w.timer);
        if (msg.ok) { delete msg.ok; delete msg.id; w.resolve(msg); }
        else w.reject(_err('EHELPER', String(msg.error || 'The helper failed.')));
      }
    });
    // Only this helper's own calls end with it: one closed on Stop may
    // exit after its replacement has started.
    me.gone = (why) => {
      for (const [id, w] of waiting) {
        if (w.owner !== me) continue;
        waiting.delete(id);
        clearTimeout(w.timer);
        w.reject(_err('EHELPER', why));
      }
      if (current === me) current = null;
    };
    proc.on('error', (e) => me.gone('The computer-control helper could not start: ' + e.message));
    proc.on('exit', () => me.gone('The computer-control helper stopped.'));
    // A write to a helper that has died fails here, not as an exception
    // nobody catches.
    if (proc.stdin && proc.stdin.on) proc.stdin.on('error', () => me.gone('The computer-control helper stopped.'));
    current = me;
    return me;
  }

  function call(cmd, args) {
    return new Promise((resolve, reject) => {
      let me;
      try { me = _start(); } catch (e) { reject(_err('EHELPER', 'The computer-control helper could not start: ' + e.message)); return; }
      const id = ++seq;
      const timer = setTimeout(() => { waiting.delete(id); reject(_err('EHELPER', 'The computer-control helper did not answer.')); }, timeoutMs);
      waiting.set(id, { resolve, reject, timer, owner: me });
      try { me.proc.stdin.write(JSON.stringify({ id, cmd, ...(args || {}) }) + '\n'); } catch { me.gone('The computer-control helper stopped.'); }
    });
  }

  /** Ends the helper and whatever it was doing; the next call starts a new one. */
  function close() {
    const me = current;
    if (!me) return;
    current = null;
    me.gone('The computer-control helper was stopped.');
    try { me.proc.stdin.end(); me.proc.kill(); } catch {}
  }

  return { call, close };
}

module.exports = {
  createComputerHost, createHelper,
  fitSize, geometry, toScreen, toImage, zoomRect, imageTokens,
  parseKeys, modifierFlags, tierOf, needOf, allows, sensitiveField, hasCardNumber,
  LIMITS, KEY_CODES, VK, FLAGS,
};
