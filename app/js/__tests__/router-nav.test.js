/**
 * Router nav highlighting (sidebar + mobile tab bar). Router._updateNav is
 * the single owner of .active and aria-current on main-nav links; syncNav
 * re-runs it after a view rewrites the URL with history.replaceState.
 */

import { describe, it, expect, beforeEach, afterEach, onTestFinished, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname_local = dirname(fileURLToPath(import.meta.url));

// setup.js installs a Router mock; load the real module under its own name.
const RealRouter = (() => {
  const code = readFileSync(resolve(__dirname_local, '..', 'lib/router.js'), 'utf-8');
  return new Function(code.replace(/^const Router\s*=/m, 'return'))();
})();

beforeEach(() => {
  document.body.innerHTML = `
    <nav>
      <a class="app-mode-btn is-on" data-home-link href="#/">NICE</a>
      <a class="side-link" data-nav="space" href="#/space">Space</a>
      <a class="side-link" data-nav="ship" href="#/ship">Ship</a>
      <a class="side-link side-ship" data-ship="s1" href="#/crew?ship=s1">Bakery</a>
    </nav>`;
});

function current() {
  return [...document.querySelectorAll('[aria-current="page"]')].map(a => a.textContent);
}

describe('Router when a page fails to draw', () => {
  let host, later;
  RealRouter.on('/throws', { title: 'Throws', render: () => { throw new Error("Cannot read properties of undefined (reading 'x')"); } });
  RealRouter.on('/fails-later', { title: 'Later', render: (el) => { el.innerHTML = '<p>half drawn</p>'; return new Promise((_, rej) => { later = rej; }); } });
  RealRouter.on('/fine', { title: 'Fine', render: (el) => { el.innerHTML = '<p>fine</p>'; } });

  beforeEach(() => {
    window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
    globalThis.Utils = { ...globalThis.Utils, isNetworkError: (e) => /Failed to fetch/.test(e.message), plainError: () => "Couldn't reach La Forge. Check your connection and try again." };
    host = document.createElement('div');
    document.body.appendChild(host);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('shows the error page in plain words, with the failure\'s own text folded away', () => {
    history.replaceState(null, '', '#/throws');
    RealRouter.init(host);
    expect(host.querySelector('.err-boundary-title').textContent).toBe('Something went wrong');
    expect(host.querySelector('.err-boundary-msg').textContent).toBe('This page could not be shown. Try again, or reload La Forge.');
    const more = host.querySelector('details');
    expect(more.open).toBe(false);
    expect(more.textContent).toContain('Cannot read properties');
    expect(host.querySelector('[data-err-action="retry"]')).not.toBeNull();
  });

  it('shows it for a page whose drawing fails after it started', async () => {
    history.replaceState(null, '', '#/fails-later');
    RealRouter.init(host);
    expect(host.textContent).toBe('half drawn');
    later(new Error('TypeError: Failed to fetch'));
    await new Promise(r => setTimeout(r, 0));
    expect(host.querySelector('.err-boundary-msg').textContent).toBe("Couldn't reach La Forge. Check your connection and try again.");
  });

  it('leaves the next page alone when the failure lands after the user moved on', async () => {
    history.replaceState(null, '', '#/fails-later');
    RealRouter.init(host);
    history.replaceState(null, '', '#/fine');
    RealRouter.refresh();
    later(new Error('too late'));
    await new Promise(r => setTimeout(r, 0));
    expect(host.textContent).toBe('fine');
  });
});

describe('Router on a route with no view', () => {
  // Routes register once: the router keeps the first match for a path.
  const spaceView = { title: 'Space', render: vi.fn((el) => { el.innerHTML = '<p>space</p>'; }), destroy: vi.fn() };
  RealRouter.on('/space', spaceView);
  RealRouter.on('/ship', { title: 'Ship', render: (el) => { el.innerHTML = '<p>ship</p>'; } });
  let host, reduced;
  beforeEach(() => {
    reduced = true;
    window.matchMedia = () => ({ matches: reduced, addEventListener() {}, removeEventListener() {} });
    document.body.insertAdjacentHTML('beforeend', '<div id="app-fixed-tabs"><button>Tab</button></div><h1 id="app-page-title"></h1>');
    host = document.createElement('div');
    document.body.appendChild(host);
    spaceView.render.mockClear();
    spaceView.destroy.mockClear();
  });

  it('tears down the previous view and clears its page furniture before Page Not Found', () => {
    history.replaceState(null, '', '#/space');
    RealRouter.init(host);
    expect(host.textContent).toBe('space');
    history.replaceState(null, '', '#/no-such-place');
    RealRouter.refresh();
    expect(spaceView.destroy).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('Page Not Found');
    // It names the address and offers a way on, in plain words.
    expect(host.textContent).toContain('There is no page at /no-such-place');
    expect(host.querySelector('a[href="#/"]').textContent).toBe('New chat');
    expect(document.getElementById('app-fixed-tabs').children).toHaveLength(0);
    expect(document.title).toBe('Page Not Found — La Forge');
    expect(document.getElementById('app-page-title').textContent).toBe('Page Not Found');
    expect(current()).toEqual([]);
    // Leaving the not-found page destroys nothing twice.
    history.replaceState(null, '', '#/space');
    RealRouter.refresh();
    expect(spaceView.destroy).toHaveBeenCalledTimes(1);
  });

  it('cancels the swap still waiting from the route before', () => {
    vi.useFakeTimers();
    try {
      reduced = false; // animated swaps
      history.replaceState(null, '', '#/ship');
      RealRouter.init(host);           // first render is instant
      spaceView.destroy.mockClear();   // the last test left Space drawn
      history.replaceState(null, '', '#/space');
      RealRouter.refresh();            // swap to Space waits 120ms
      vi.advanceTimersByTime(30);
      history.replaceState(null, '', '#/no-such-place');
      RealRouter.refresh();
      vi.advanceTimersByTime(500);
      expect(host.textContent).toContain('Page Not Found');
      expect(spaceView.render).not.toHaveBeenCalled();
      // Space never drew, so it is not torn down either.
      expect(spaceView.destroy).not.toHaveBeenCalled();
      expect(host.classList.contains('view-exit')).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('reports the view it has drawn, and none while a swap is on its way', () => {
    vi.useFakeTimers();
    try {
      reduced = false;
      history.replaceState(null, '', '#/space');
      RealRouter.init(host);
      expect(RealRouter.drawn()).toBe(spaceView);
      history.replaceState(null, '', '#/ship');
      RealRouter.refresh();
      expect(RealRouter.drawn()).toBeNull();
      vi.advanceTimersByTime(500);
      expect(RealRouter.drawn().title).toBe('Ship');
    } finally { vi.useRealTimers(); }
  });

  it('tears down a view once, after its delayed swap drew it', () => {
    vi.useFakeTimers();
    try {
      reduced = false;
      history.replaceState(null, '', '#/ship');
      RealRouter.init(host);
      spaceView.destroy.mockClear();
      history.replaceState(null, '', '#/space');
      RealRouter.refresh();
      vi.advanceTimersByTime(500);     // Space draws
      expect(spaceView.render).toHaveBeenCalledTimes(1);
      history.replaceState(null, '', '#/ship');
      RealRouter.refresh();
      history.replaceState(null, '', '#/no-such-place');
      RealRouter.refresh();            // before Ship's swap draws
      vi.advanceTimersByTime(500);
      expect(spaceView.destroy).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
});

describe('Router.syncNav', () => {
  it('marks the link for the current path active, with aria-current', () => {
    history.replaceState(null, '', '#/ship');
    RealRouter.syncNav();
    expect(current()).toEqual(['Ship']);
    expect(document.querySelector('[data-nav="ship"]').classList.contains('active')).toBe(true);
    expect(document.querySelector('[data-nav="space"]').classList.contains('active')).toBe(false);
  });

  it('follows a replaceState to another route', () => {
    history.replaceState(null, '', '#/ship');
    RealRouter.syncNav();
    history.replaceState(null, '', '#/bridge?tab=missions');
    RealRouter.syncNav();
    expect(current()).toEqual([]);
  });

  it('marks the NICE mark current on Home only, without .active', () => {
    history.replaceState(null, '', '#/');
    RealRouter.syncNav();
    expect(current()).toEqual(['NICE']);
    expect(document.querySelector('[data-home-link]').classList.contains('active')).toBe(false);
    history.replaceState(null, '', '#/ship');
    RealRouter.syncNav();
    expect(document.querySelector('[data-home-link]').hasAttribute('aria-current')).toBe(false);
  });

  it('never highlights spaceship links (their href carries ?ship=)', () => {
    history.replaceState(null, '', '#/crew?ship=s1');
    RealRouter.syncNav();
    expect(document.querySelector('[data-ship="s1"]').classList.contains('active')).toBe(false);
    expect(current()).toEqual([]);
  });

  it('announces the sync so spaceship links can highlight themselves', () => {
    const seen = vi.fn();
    window.addEventListener('nice:navsync', seen);
    history.replaceState(null, '', '#/crew');
    RealRouter.syncNav();
    window.removeEventListener('nice:navsync', seen);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(seen.mock.calls[0][0].detail.path).toBe('/crew');
  });
});

// A theme change draws the page again, also when the system turns dark by
// itself: whoever was typing was left with the keyboard on nothing.
describe('Router and the keyboard', () => {
  RealRouter.on('/form', { title: 'Form', render: (el) => { el.innerHTML = '<textarea id="box">Half a sentence</textarea><button id="go">Go</button><input type="checkbox" id="on">'; } });
  let host, reduced;
  const at = () => document.activeElement.id || document.activeElement.tagName;
  beforeEach(() => {
    reduced = true;
    window.matchMedia = () => ({ matches: reduced, addEventListener() {}, removeEventListener() {} });
    host = document.createElement('main');
    host.id = 'page';
    document.body.appendChild(host);
    history.replaceState(null, '', '#/form');
    RealRouter.init(host);
  });

  it('keeps it where it was when the page is drawn again, the cursor in the box too', () => {
    const box = document.getElementById('box');
    box.focus();
    box.setSelectionRange(5, 6);
    RealRouter.refresh();
    const now = document.getElementById('box');
    expect(now).not.toBe(box);
    expect(document.activeElement).toBe(now);
    expect([now.selectionStart, now.selectionEnd]).toEqual([5, 6]);
    for (const id of ['go', 'on']) {
      document.getElementById(id).focus();
      RealRouter.refresh();
      expect(at()).toBe(id);
    }
  });

  it('does so after the fade, and takes it from nothing it has gone to since', () => {
    vi.useFakeTimers();
    const other = document.body.appendChild(document.createElement('button'));
    other.id = 'other';
    try {
      reduced = false;
      document.getElementById('go').focus();
      RealRouter.refresh();
      vi.advanceTimersByTime(500);
      expect(at()).toBe('go');
      RealRouter.refresh();
      other.focus();
      vi.advanceTimersByTime(500);
      expect(at()).toBe('other');
      // Another page is not this one drawn again.
      document.getElementById('go').focus();
      history.replaceState(null, '', '#/fine');
      window.dispatchEvent(new Event('hashchange'));
      vi.advanceTimersByTime(500);
      expect(at()).toBe('BODY');
    } finally { vi.useRealTimers(); }
  });

  it('puts it on the page as a whole when asked to', () => {
    RealRouter.focusPage();
    expect(at()).toBe('page');
    expect(host.tabIndex).toBe(-1);
  });
});

describe('Router page header', () => {
  const chatView = { title: 'Chat', ownHead: true, render: (el) => { el.innerHTML = '<p>chat</p>'; } };
  const modelsView = { title: 'Models', render: (el) => {
    el.innerHTML = '<p>models</p>';
    RealRouter.headActions().innerHTML = '<button id="buy">Buy more</button>';
  } };
  const plainView = { title: 'Settings', render: (el) => { el.innerHTML = '<p>settings</p>'; } };
  const brokenView = { title: 'Broken', render: () => {
    RealRouter.headActions().innerHTML = '<button id="stray">Stray</button>';
    throw new Error('boom');
  } };
  RealRouter.on('/head-chat', chatView);
  RealRouter.on('/head-models', modelsView);
  RealRouter.on('/head-settings', plainView);
  RealRouter.on('/head-broken', brokenView);
  let host;
  beforeEach(() => {
    window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
    document.body.insertAdjacentHTML('beforeend', `
      <span id="app-page-title" class="sr-only"></span>
      <header id="app-page-head" hidden><h1 id="app-page-head-title"></h1><div id="app-page-actions"></div></header>
      <div id="app-fixed-tabs"></div>`);
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  const head = () => document.getElementById('app-page-head');

  it('shows the page name, hides for a view with its own header and clears the actions', () => {
    history.replaceState(null, '', '#/head-models');
    RealRouter.init(host);
    expect(head().hidden).toBe(false);
    expect(document.getElementById('app-page-head-title').textContent).toBe('Models');
    expect(document.getElementById('app-page-title').textContent).toBe('Models');
    expect(document.getElementById('buy')).not.toBeNull();

    history.replaceState(null, '', '#/head-settings');
    RealRouter.refresh();
    expect(head().hidden).toBe(false);
    expect(document.getElementById('app-page-head-title').textContent).toBe('Settings');
    expect(document.getElementById('app-page-actions').children).toHaveLength(0);

    history.replaceState(null, '', '#/head-chat');
    RealRouter.refresh();
    expect(head().hidden).toBe(true);
  });

  it('names the new page for screen readers before an animated swap draws it', () => {
    vi.useFakeTimers();
    try {
      history.replaceState(null, '', '#/head-settings');
      RealRouter.init(host);
      window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
      history.replaceState(null, '', '#/head-models');
      RealRouter.refresh();
      expect(document.getElementById('app-page-title').textContent).toBe('Models');
      expect(document.getElementById('app-page-head-title').textContent).toBe('Settings');
      vi.advanceTimersByTime(200);
      expect(document.getElementById('app-page-head-title').textContent).toBe('Models');
    } finally {
      vi.useRealTimers();
    }
  });

  // Two chats in two tabs had one name between them.
  it('calls a page by its own name, follows a new one, and says it once', () => {
    const names = { 7: 'Plan my week' };
    RealRouter.on('/head-named/:id', { title: 'Chat', nameOf: ({ id }) => names[id], render: () => {} });
    globalThis.AuditLog = { log: vi.fn() };
    onTestFinished(() => { delete globalThis.AuditLog; });
    document.body.insertAdjacentHTML('beforeend', '<div id="sr-announcer"></div>');
    const said = document.getElementById('sr-announcer'), name = document.getElementById('app-page-title');
    history.replaceState(null, '', '#/head-named/7');
    RealRouter.init(host);
    expect(document.title).toBe('Plan my week — La Forge');
    expect(name.textContent).toBe('Plan my week');
    expect(said.textContent).toBe('Navigated to Plan my week');
    names[7] = 'Plan my month';
    RealRouter.retitle();
    expect(document.title).toBe('Plan my month — La Forge');
    expect(name.textContent).toBe('Plan my month');
    // Drawn again for a theme, it is the page they are on.
    said.textContent = '';
    RealRouter.refresh();
    expect(said.textContent).toBe('');
    history.replaceState(null, '', '#/head-named/8');
    RealRouter.refresh();
    expect(document.title).toBe('Chat — La Forge');
    // What a chat is called stays out of the log.
    expect(AuditLog.log.mock.calls.map(c => c[1].description)).toEqual(Array(3).fill('Navigated to Chat'));
  });

  it('clears actions a view left before it failed', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    history.replaceState(null, '', '#/head-broken');
    RealRouter.init(host);
    expect(document.getElementById('stray')).toBeNull();
    err.mockRestore();
  });
});
