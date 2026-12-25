import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname, join } from 'path';
import { fileURLToPath } from 'url';

// The two frames that run what a model wrote carry their policy in a tag of
// their own, so it holds wherever they are served: the phone app sends no
// headers, and Pages answers /public/code-frame.html from
// /public/code-frame, which a rule for the first doesn't cover. That is how
// the code frame came to run with its network open.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const headers = readFileSync(join(ROOT, '_headers'), 'utf8').split('\n');

function headerPolicy(path) {
  const at = headers.findIndex((l) => l.trim() === path);
  if (at < 0) return null;
  for (let i = at + 1; i < headers.length && /^\s/.test(headers[i]); i++) {
    const m = headers[i].trim().match(/^Content-Security-Policy:\s*(.+)$/);
    if (m) return m[1];
  }
  return null;
}

describe.each(['code-frame', 'artifact-frame'])('public/%s.html', (name) => {
  const html = readFileSync(join(ROOT, 'public', name + '.html'), 'utf8');
  const tag = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);

  it('states its policy before anything in it can run or load', () => {
    expect(tag).toBeTruthy();
    const before = html.slice(0, tag.index);
    expect(before).not.toMatch(/<(script|style|link|base|img|iframe)\b/i);
  });

  it('is sent the same policy at both addresses Pages answers on', () => {
    expect(headerPolicy(`/public/${name}`)).toBe(tag[1]);
    expect(headerPolicy(`/public/${name}.html`)).toBe(tag[1]);
  });

  it('refuses everything it does not name', () => {
    expect(tag[1]).toContain("default-src 'none'");
    expect(tag[1]).toContain("base-uri 'none'");
    expect(tag[1]).toContain("form-action 'none'");
  });
});

describe('public/code-frame.html', () => {
  const html = readFileSync(join(ROOT, 'public', 'code-frame.html'), 'utf8');

  it('has no network: in the policy, and in the worker the code runs in', () => {
    expect(html).toContain("connect-src 'none'");
    const taken = html.match(/'(\[.*?\])\.forEach\(function \(n\) \{'/);
    expect(JSON.parse(taken[1])).toEqual(expect.arrayContaining(['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'importScripts', 'Worker']));
  });
});
