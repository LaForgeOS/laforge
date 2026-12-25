/**
 * nice.js _initErrorHandlers(): what a person reads when something inside
 * the app breaks. The error's own text goes to the log, not to the notice.
 * The function is private to nice.js, so it is run here as written: its
 * text is cut from the file and its listeners are called.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const src = readFileSync(resolve(__dirname, '..', 'nice.js'), 'utf-8');
const m = src.match(/\n  function _initErrorHandlers\(\) \{\n[\s\S]*?\n  \}\n/);

let log, sent, late;
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  log = vi.fn(); sent = [];
  const listen = vi.spyOn(window, 'addEventListener');
  new Function('_logErrorToDb', 'Notify', `${m[0]} _initErrorHandlers();`)(log, { send: (n) => sent.push(n) });
  late = listen.mock.calls.find(c => c[0] === 'unhandledrejection')[1];
  listen.mockRestore();
});
afterEach(() => { window.removeEventListener('unhandledrejection', late); window.onerror = null; vi.useRealTimers(); vi.restoreAllMocks(); });

const breaks = (text) => window.onerror(text, 'app.js', 1, 2, new Error(text));
const rejects = (text) => late({ reason: new Error(text) });

describe('something inside the app breaks', () => {
  it('says so in plain words, with what to do, and logs the error\'s own', () => {
    breaks("Cannot read properties of undefined (reading 'id')");
    vi.advanceTimersByTime(61000);
    rejects("Failed to execute 'setItem' on 'Storage'");
    expect(sent.map(n => [n.title, n.message])).toEqual(Array(2).fill(['Something went wrong', "If it doesn't come right, reload La Forge."]));
    expect(log.mock.calls.map(c => c[0].message)).toEqual(["Cannot read properties of undefined (reading 'id')", "Failed to execute 'setItem' on 'Storage'"]);
  });

  it('says it once a minute at most, however often it breaks, and logs each one', () => {
    for (let i = 0; i < 5; i++) { breaks('one ' + i); rejects('two ' + i); }
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(59000); breaks('soon');
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(2000); rejects('later');
    expect(sent).toHaveLength(2);
    expect(log).toHaveBeenCalledTimes(12);
  });

  it('stays quiet about a dropped connection and the browser\'s own noise', () => {
    breaks('ResizeObserver loop completed with undelivered notifications.');
    breaks('Failed to fetch'); rejects('Load failed');
    expect(sent).toEqual([]);
  });
});
