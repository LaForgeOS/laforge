// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';

const require = createRequire(import.meta.url);
const Module = require('module');

// The options of the browser's open() and back() (which load is the
// agent's, which site it was allowed on) must reach the host whole: the
// page's bridge and the main process each pass them on.
describe('the browser\'s options on their way to the host', () => {
  it('leave the page\'s bridge as they were given', async () => {
    const exposed = {};
    const invoke = vi.fn(async () => ({ ok: true, value: 'state' }));
    const electron = { contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api; } }, ipcRenderer: { invoke, on: vi.fn(), removeListener: vi.fn(), send: vi.fn() } };
    const load = Module._load;
    Module._load = function (request, ...rest) { return request === 'electron' ? electron : load.call(this, request, ...rest); };
    try { require('../preload.js'); } finally { Module._load = load; }
    const br = exposed.NiceDesktop.browser;
    await expect(br.open('localhost:3000', { expectHost: 'localhost:3000', keepKeyboard: true })).resolves.toBe('state');
    expect(invoke).toHaveBeenLastCalledWith('browser:open', 'localhost:3000', { expectHost: 'localhost:3000', keepKeyboard: true });
    await br.back({ keepKeyboard: true });
    expect(invoke).toHaveBeenLastCalledWith('browser:back', { keepKeyboard: true });
    // The toolbar's own: nothing said, so the load is the user's.
    await br.back();
    expect(invoke).toHaveBeenLastCalledWith('browser:back', undefined);
    // Where to read on from, when a long page was cut.
    await br.read({ from: 20000 });
    expect(invoke).toHaveBeenLastCalledWith('browser:read', { from: 20000 });
  });

  // Code's Stop for a computer action in flight, and where a long folder's
  // listing goes on from.
  it('carry Code\'s stop of a computer action, and a listing\'s offset', async () => {
    const exposed = {};
    const invoke = vi.fn(async () => ({ ok: true, value: true }));
    const electron = { contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api; } }, ipcRenderer: { invoke, on: vi.fn(), removeListener: vi.fn(), send: vi.fn() } };
    const load = Module._load;
    delete require.cache[require.resolve('../preload.js')];
    Module._load = function (request, ...rest) { return request === 'electron' ? electron : load.call(this, request, ...rest); };
    try { require('../preload.js'); } finally { Module._load = load; }
    await expect(exposed.NiceDesktop.computer.stop()).resolves.toBe(true);
    expect(invoke).toHaveBeenLastCalledWith('computer:stop');
    await exposed.NiceDesktop.code.list('src', { offset: 1000 });
    expect(invoke).toHaveBeenLastCalledWith('code:list', 'src', { offset: 1000 });
    // The first part, asked for as before.
    await exposed.NiceDesktop.code.list('src');
    expect(invoke).toHaveBeenLastCalledWith('code:list', 'src', undefined);
  });

  it('lets the page hear that an update was refused, and stop listening', () => {
    const exposed = {};
    const on = vi.fn(), removeListener = vi.fn();
    const electron = { contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api; } }, ipcRenderer: { invoke: vi.fn(), on, removeListener, send: vi.fn() } };
    const load = Module._load;
    delete require.cache[require.resolve('../preload.js')];
    Module._load = function (request, ...rest) { return request === 'electron' ? electron : load.call(this, request, ...rest); };
    try { require('../preload.js'); } finally { Module._load = load; }
    const fn = vi.fn();
    const off = exposed.NiceDesktop.onUpdateRefused(fn);
    const [channel, listener] = on.mock.calls.find(c => c[0] === 'desktop:update-refused');
    listener({}, { current: '3.9.1', latest: '3.9.2', newer: true, url: 'https://laforgeos.com/download' });
    expect(fn).toHaveBeenCalledWith({ current: '3.9.1', latest: '3.9.2', newer: true, url: 'https://laforgeos.com/download' });
    off();
    expect(removeListener).toHaveBeenCalledWith(channel, listener);
  });

  it('are handed on by the main process', () => {
    const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    expect(main).toContain("handle('browser:open', (event, url, opts) => _browser(event).open(url, opts || {}));");
    expect(main).toContain("handle('browser:back', (event, opts) => _browser(event).back(opts || {}));");
  });
});

// A function on the bridge that nothing answers fails without a word (a
// send) or with "No handler registered" (an invoke). Every channel the
// bridge uses must be one main.js has, and every one it listens on must be
// one main.js sends.
describe('the bridge and the main process', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const all = (text, re) => [...new Set([...text.matchAll(re)].map(m => m[1]))].sort();
  const preload = read('preload.js');
  const main = read('main.js');

  it('agree on every channel the page can call', () => {
    const asked = all(preload, /\b(?:call|ipcRenderer\.invoke|ipcRenderer\.send)\(\s*'([^']+)'/g);
    const answered = all(main, /\b(?:handle|ipcMain\.handle|ipcMain\.on)\(\s*'([^']+)'/g);
    expect(asked.length).toBeGreaterThan(40);
    expect(asked.filter(c => !answered.includes(c))).toEqual([]);
    // And none is answered that the page has no way to ask for.
    expect(answered.filter(c => !asked.includes(c))).toEqual([]);
  });

  it('agree on every channel the page listens to', () => {
    const heard = all(preload, /ipcRenderer\.on\(\s*'([^']+)'/g);
    const sent = all(main, /\bsend\(\s*'([^']+)'/g);
    expect(heard.length).toBeGreaterThan(5);
    expect(heard.filter(c => !sent.includes(c))).toEqual([]);
  });
  it("hands the page its zoom factor from the frame, and 1 when the frame cannot say", () => {
    const load = Module._load;
    const boot = (webFrame) => {
      const exposed = {};
      const electron = { contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api; } }, ipcRenderer: { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn(), send: vi.fn() }, webFrame };
      delete require.cache[require.resolve('../preload.js')];
      Module._load = function (request, ...rest) { return request === 'electron' ? electron : load.call(this, request, ...rest); };
      try { require('../preload.js'); } finally { Module._load = load; }
      return exposed.NiceDesktop;
    };
    expect(boot({ getZoomFactor: () => 1.2 }).zoom()).toBe(1.2);
    expect(boot({ getZoomFactor: () => 0 }).zoom()).toBe(1);
    expect(boot({ getZoomFactor: () => { throw new Error('gone'); } }).zoom()).toBe(1);
    expect(boot(undefined).zoom()).toBe(1);
  });
});

// A model list's count of what the server listed (Models says "1,000 of
// 1,234 models") is asked for by the page and passed on by both sides.
describe('a model list with its count, on its way to the host', () => {
  it('is asked for by the bridge and passed on by the main process', async () => {
    const exposed = {};
    const invoke = vi.fn(async () => ({ ok: true, value: { models: [], total: 0 } }));
    const electron = { contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api; } }, ipcRenderer: { invoke, on: vi.fn(), removeListener: vi.fn(), send: vi.fn() } };
    const load = Module._load;
    Module._load = function (request, ...rest) { return request === 'electron' ? electron : load.call(this, request, ...rest); };
    delete require.cache[require.resolve('../preload.js')];
    try { require('../preload.js'); } finally { Module._load = load; }
    await exposed.NiceDesktop.llm.models('cabc12345', { withTotal: true });
    expect(invoke).toHaveBeenLastCalledWith('llm:models', 'cabc12345', { withTotal: true });
    const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    expect(main).toContain("handle('llm:models', (event, provider, opts) => llm().models(provider, { withTotal: !!(opts && opts.withTotal === true) }));");
  });
});
