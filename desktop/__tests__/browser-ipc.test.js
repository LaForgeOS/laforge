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
