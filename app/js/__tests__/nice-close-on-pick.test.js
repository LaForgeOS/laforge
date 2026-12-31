/**
 * nice.js _initCloseOnPick(): only the phone drawer closes on selection.
 * The function is private to nice.js, so it is run here as
 * written: its text is cut from the file and run against a sidebar.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const src = readFileSync(resolve(__dirname, '..', 'nice.js'), 'utf-8');
const m = src.match(/\n  function _initCloseOnPick\(sidebar\) \{\n[\s\S]*?\n  \}\n/);
const KEY = 'nice-sidebar-collapsed';

let sidebar;
function start(phone) {
  document.body.innerHTML = `<nav id="s" class="open">
    <a href="#/" class="app-mode-btn" data-home-link id="home">NICE</a>
    <a href="#/code" class="app-mode-btn" id="code">Code</a><button id="search">Search</button>
    <a href="#/voice" class="side-voice" id="voice"></a>
    <button class="side-group-toggle" id="fold">Projects</button>
    <button class="side-group-add" data-new="project" id="add-project">+</button>
    <button class="side-group-add" data-new="control" id="add-control">+</button>
    <a href="#/control/thread" class="side-link" id="control-link">Codex</a>
    <button class="side-group-add" data-new="chat" id="add-chat">+</button>
    <a href="#/chat/1" class="side-link" id="chat"><span id="chat-name">Milk</span></a><button class="side-ship-more" id="more"></button>
    <a href="#/code?folder=1" class="side-link side-folder"><span id="folder-name">site</span></a>
    <a href="#/code?open=folder" class="side-link side-folder-open" id="open-folder">Open folder</a>
    <a href="#/settings" class="side-popover-item" id="settings">Settings</a><a href="#/profile" class="side-menu-id" id="me">Ben</a>
  </nav><main tabindex="-1"></main>`;
  sidebar = document.getElementById('s');
  const router = { focusPage: () => document.querySelector('main').focus() };
  new Function('_isMobile', 'Router', `${m[0]} return _initCloseOnPick;`)(() => phone, router)(sidebar);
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
    for (const id of ['chat-name', 'folder-name', 'open-folder', 'voice', 'add-chat', 'add-control', 'control-link', 'settings', 'me']) {
      it(`${id} ${phone ? 'closes the drawer' : 'keeps the docked sidebar open'}`, () => {
        start(phone);
        click(id);
        expect(open()).toBe(!phone);
        expect(localStorage.getItem(KEY)).toBe(null);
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

  it('moves focus to the chosen page while the docked sidebar stays open', () => {
    start(false);
    document.getElementById('chat').focus();
    click('chat');
    expect(open()).toBe(true);
    expect(document.activeElement).toBe(document.querySelector('main'));
  });

  it('keeps a saved desktop preference when a chat closes the drawer', () => {
    localStorage.setItem(KEY, '1');
    start(true);
    click('chat');
    expect(open()).toBe(false);
    expect(localStorage.getItem(KEY)).toBe('1');
  });

  it.each(['home', 'code'])('closes for %s on a phone, and stays docked beside it elsewhere', (id) => {
    start(true); click(id); expect(open()).toBe(false);
    start(false); click(id); expect(open()).toBe(true);
  });
});
