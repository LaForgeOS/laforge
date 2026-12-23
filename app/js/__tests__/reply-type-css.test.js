import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const css = readFileSync(resolve(__dirname, '../../css/app.css'), 'utf8');
const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const token = (line, name) => (line.match(new RegExp(name + ':(#[0-9a-f]{6})')) || [])[1];

describe("a reply's type", () => {
  const light = css.match(/^ {2}--prose:#.*$/m)[0];
  const dark = css.match(/^\[data-theme="nice-dark"\] \{ --prose:.*$/m)[0];

  it.each([['light', light, '#eeeeee'], ['dark', dark, '#0a0a0a']])('reads clearly in NICE %s: text, links, added and removed', (_, line, page) => {
    for (const name of ['--prose', '--link', '--diff-add', '--diff-del']) {
      expect(token(line, name), name).toBeTruthy();
      expect(contrast(token(line, name), page), name).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('is not thickened by macOS, and its bold stops at 600', () => {
    expect(css).toMatch(/^body \{ -webkit-font-smoothing:antialiased;/m);
    expect(css).toMatch(/\.nc-md\) :is\(strong, \.monitor-h\) \{[^}]*font-weight:var\(--fw-medium\)/);
    expect(css).toMatch(/--fw-medium: +600;/);
  });
});
