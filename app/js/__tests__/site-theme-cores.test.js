import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

// The marketing site shows the app's own voice-screen centerpieces from two
// copied files. They must stay copies: change the app's, then copy again.
const ROOT = resolve(__dirname, '../../..');
const read = (p) => readFileSync(resolve(ROOT, p), 'utf8');
const body = (text) => text.slice(text.indexOf('\n') + 1);

describe('the site\'s theme cores', () => {
  it('draws them with the app\'s own markup', () => {
    expect(body(read('site/theme-cores.js'))).toBe(read('app/js/lib/theme-cores.js'));
  });
  it('styles them with the app\'s own Theme cores styles', () => {
    const lines = read('app/css/app.css').split('\n');
    const from = lines.findIndex((l) => l.startsWith('/* ── Theme cores ──'));
    const to = lines.findIndex((l) => l.startsWith('/* ── Selects reached by keyboard'));
    expect(from).toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);
    expect(body(read('site/theme-cores.css')).trimEnd()).toBe(lines.slice(from, to).join('\n').trimEnd());
  });
});
