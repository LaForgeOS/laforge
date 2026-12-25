'use strict';
/**
 * The app's menu bar, for Mac and Windows alike. Without it, Windows fell
 * back to Electron's own menu, whose Help items open electronjs.org.
 *
 * The template is built here from plain actions, so it can be tested
 * without Electron; main.js passes the actions and builds the menu.
 * The shortcuts are the page's own (lib/keyboard.js): a menu item takes
 * the key first, so it does what the page would have done.
 */

const LINKS = {
  privacy: 'https://laforgeos.com/privacy',
  terms: 'https://laforgeos.com/terms',
};

/* A problem is reported by email: anyone can send one, and GitHub's form
   asks for an account there. The subject says which La Forge, and on what. */
function reportLink({ platform, version, system }) {
  const on = { darwin: 'macOS', win32: 'Windows' }[platform] || platform;
  return 'mailto:hello@laforgeos.com?subject=' + encodeURIComponent(`La Forge ${version} on ${on} ${system}`);
}

/**
 * @param {object} o
 * @param {string} o.platform  process.platform
 * @param {object} o.act       { newChat, code, settings, shortcuts, docs, open(url), report, checkUpdates, about, reload }
 * @param {boolean} [o.packaged]  the released app, not a run from source
 */
function menuTemplate({ platform, act, packaged = false }) {
  const mac = platform === 'darwin';
  // Electron's own View menu reloads the whole app on Cmd/Ctrl+R, a key
  // people press to reload a web page: here it would end every terminal,
  // running command and reply. It also offers Developer Tools. A run from
  // source keeps all of that; the released app keeps a reload with no key,
  // for a page that has stopped answering, and the zoom and full-screen
  // items.
  const view = !packaged ? { role: 'viewMenu' } : {
    label: 'View',
    submenu: [
      { label: 'Reload La Forge', click: act.reload },
      { type: 'separator' },
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  };
  const help = {
    label: 'Help',
    role: 'help',
    submenu: [
      { label: 'La Forge Documentation', click: act.docs },
      { label: 'Keyboard Shortcuts', accelerator: 'CmdOrCtrl+/', click: act.shortcuts },
      { type: 'separator' },
      { label: 'Report a Problem…', click: act.report },
      { label: 'Privacy Policy', click: () => act.open(LINKS.privacy) },
      { label: 'Terms of Service', click: () => act.open(LINKS.terms) },
      // On the Mac these two sit in the app menu, where Mac apps keep them.
      ...(mac ? [] : [
        { type: 'separator' },
        { label: 'Check for Updates…', click: act.checkUpdates },
        { label: 'About La Forge', click: act.about },
      ]),
    ],
  };
  const file = {
    label: 'File',
    submenu: [
      { label: 'New Chat', accelerator: 'CmdOrCtrl+Shift+O', click: act.newChat },
      { label: 'Code', click: act.code },
      ...(mac ? [] : [{ type: 'separator' }, { label: 'Settings', accelerator: 'Ctrl+,', click: act.settings }]),
      { type: 'separator' },
      mac ? { role: 'close' } : { role: 'quit', label: 'Exit' },
    ],
  };
  if (!mac) return [file, { role: 'editMenu' }, view, { role: 'windowMenu' }, help];
  return [
    { label: 'La Forge', submenu: [
      { label: 'About La Forge', click: act.about },
      { label: 'Check for Updates…', click: act.checkUpdates },
      { type: 'separator' },
      { label: 'Settings…', accelerator: 'Cmd+,', click: act.settings },
      { type: 'separator' },
      { role: 'services' },
      { type: 'separator' },
      { role: 'hide', label: 'Hide La Forge' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit', label: 'Quit La Forge' },
    ] },
    file,
    { role: 'editMenu' },
    view,
    { role: 'windowMenu' },
    help,
  ];
}

/* The menu a right-click opens in the window. A web browser brings its own;
   Electron has none unless the app builds one, so without this there was no
   Copy or Paste by mouse, and no way to correct a word the prompt box
   underlines as misspelled. Built from Chromium's own account of what was
   clicked (the 'context-menu' event's params); empty when there is nothing
   to offer, and then no menu opens.
   act: { replace(word), learn(word), open(url), copy(text) }. */
function contextMenuTemplate(params, act) {
  const p = params || {};
  const flags = p.editFlags || {};
  const groups = [];
  if (p.isEditable && p.misspelledWord) {
    const fixes = (Array.isArray(p.dictionarySuggestions) ? p.dictionarySuggestions : []).slice(0, 5);
    groups.push([
      ...(fixes.length ? fixes.map(s => ({ label: s, click: () => act.replace(s) })) : [{ label: 'No spelling suggestions', enabled: false }]),
      { label: 'Add to Dictionary', click: () => act.learn(p.misspelledWord) },
    ]);
  }
  // Only a link to the web: the app's own links are followed by a click,
  // and nothing else is handed to the browser or the clipboard from here.
  const link = typeof p.linkURL === 'string' && /^https?:\/\//i.test(p.linkURL) ? p.linkURL : '';
  if (link) {
    groups.push([
      { label: 'Open Link in Browser', click: () => act.open(link) },
      { label: 'Copy Link', click: () => act.copy(link) },
    ]);
  }
  if (p.isEditable) {
    groups.push([
      { role: 'cut', enabled: !!flags.canCut },
      { role: 'copy', enabled: !!flags.canCopy },
      { role: 'paste', enabled: !!flags.canPaste },
      { type: 'separator' },
      { role: 'selectAll', enabled: !!flags.canSelectAll },
    ]);
  } else if (String(p.selectionText || '').trim()) {
    groups.push([{ role: 'copy' }]);
  }
  return groups.flatMap((g, i) => (i ? [{ type: 'separator' }, ...g] : g));
}

/* What Check for Updates says, from update-check's answer
   ({ current, latest, newer, url } or null). */
function updateMessage(answer) {
  if (!answer) return { message: 'Could not check for updates', detail: 'Check your connection and try again.', download: false };
  if (answer.newer) return { message: `La Forge ${answer.latest} is out`, detail: `You have ${answer.current}. Download the new version and install it over this one; your chats and settings stay.`, download: true };
  return { message: 'La Forge is up to date', detail: `You have the latest version, ${answer.current}.`, download: false };
}

/* What Check for Updates says on a Mac that updates itself, from
   auto-update.js's state ({ status, version }) after a check. Null when it
   couldn't tell (an error): then updateMessage's answer, with its link to
   the download page, is said instead. `refused` is an update macOS would
   not install: it is out, and the download page is the way to it.
   `newest` is a release newer than the one that is ready, when GitHub
   knows of one: it can't be fetched until La Forge has restarted. */
function autoUpdateMessage(state, current, { newest = null } = {}) {
  const v = state && state.version;
  switch (state && state.status) {
    case 'ready':
      return { message: `La Forge ${v} is ready`, detail: 'Restart La Forge to finish updating. Your chats and settings stay.' + (newest ? ` La Forge ${newest} has come out since; it downloads by itself after the restart.` : ''), restart: true };
    case 'downloading':
      // A download that failed before is being tried again. Say so, with
      // the other way to get it, in place of "Downloading" every time.
      if (v && state.failures > 0) return { message: `Trying again to download La Forge ${v}`, detail: 'The last try did not finish. Once one does, it installs when you next quit La Forge. Or download it yourself and install it over this one; your chats and settings stay.', restart: false, download: true };
      // falls through
    case 'checking':
      return { message: v ? `Downloading La Forge ${v}` : 'Checking for updates', detail: 'It installs when you next quit La Forge, or choose Check for Updates again to restart once it’s ready.', restart: false };
    case 'refused':
      return { message: `La Forge ${v} is out`, detail: `La Forge could not install it by itself. You have ${current}. Download the new version and install it over this one; your chats and settings stay. Keeping La Forge in the Applications folder lets it update itself.`, restart: false, download: true };
    case 'idle':
      return { message: 'La Forge is up to date', detail: `You have the latest version, ${current}.`, restart: false };
    default:
      return null;
  }
}

module.exports = { menuTemplate, contextMenuTemplate, updateMessage, autoUpdateMessage, reportLink, LINKS };
