/**
 * nice.js _initCloseOnPick(): picking something in the sidebar closes it at
 * every size. The function is private to nice.js, so it is run here as
 * written: its text is cut from the file and run against a sidebar.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const src = readFileSync(resolve(__dirname, '..', 'nice.js'), 'utf-8');
const m = src.match(/\n  function _initCloseOnPick\(sidebar\) \{\n[\s\S]*?\n  \}\n/);
const KEY = 'nice-sidebar-collapsed';

let sidebar;
function start(phone, store = localStorage) {
  document.body.innerHTML = `<nav id="s" class="open">
    <a href="#/" class="app-mode-btn" data-home-link id="home">NICE</a>
    <a href="#/code" class="app-mode-btn" id="code">Code</a><button id="search">Search</button>
    <a href="#/voice" class="side-voice" id="voice"></a>
    <button class="side-group-toggle" id="fold">Projects</button>
    <button class="side-group-add" data-new="project" id="add-project">+</button>
    <button class="side-group-add" data-new="chat" id="add-chat">+</button>
    <a href="#/chat/1" class="side-link" id="chat"><span id="chat-name">Milk</span></a><button class="side-ship-more" id="more"></button>
    <a href="#/settings" class="side-popover-item" id="settings">Settings</a><a href="#/profile" class="side-menu-id" id="me">Ben</a>
  </nav>`;
  sidebar = document.getElementById('s');
  new Function('_isMobile', 'Utils', 'localStorage', `${m[0]} return _initCloseOnPick;`)(() => phone, { KEYS: { sidebarCollapsed: KEY } }, store)(sidebar);
}
const click = (id, init = {}) => document.getElementById(id).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
const open = () => sidebar.classList.contains('open');

describe('picking something in the sidebar', () => {
  beforeEach(() => localStorage.removeItem(KEY));

  it('is started once, with the sidebar', () => {
    expect(m).toBeTruthy();
    expect(src.match(/_initCloseOnPick\(/g)).toHaveLength(2);
  });

  for (const phone of [false, true]) {
    for (const id of ['chat-name', 'voice', 'add-chat', 'settings', 'me']) {
      it(`closes it: ${id}, ${phone ? 'phone' : 'docked'}`, () => {
        start(phone);
        click(id);
        expect(open()).toBe(false);
        // Docked, a reload keeps it closed; a phone's drawer always starts closed.
        expect(localStorage.getItem(KEY)).toBe(phone ? null : '1');
      });
    }
    it(`leaves it open for what only works the list, ${phone ? 'phone' : 'docked'}`, () => {
      start(phone);
      ['search', 'fold', 'add-project', 'more'].forEach(id => click(id));
      expect(open()).toBe(true);
      expect(localStorage.getItem(KEY)).toBe(null);
    });
    it(`leaves it open when the click opens a new tab, ${phone ? 'phone' : 'docked'}`, () => {
      start(phone);
      click('chat', { metaKey: true });
      click('chat', { ctrlKey: true });
      click('chat', { shiftKey: true });
      expect(open()).toBe(true);
    });
  }

  it('closes it all the same on a device with no room left', () => {
    let wrong = 0;
    const count = (e) => { wrong++; e.preventDefault(); };
    window.addEventListener('error', count);
    start(false, { setItem() { throw new Error('QuotaExceededError'); } });
    click('chat');
    window.removeEventListener('error', count);
    expect([open(), wrong]).toEqual([false, 0]);
  });

  it.each(['home', 'code'])('closes for %s on a phone, and stays docked beside it elsewhere', (id) => {
    start(true); click(id); expect(open()).toBe(false);
    start(false); click(id); expect(open()).toBe(true);
  });
});
