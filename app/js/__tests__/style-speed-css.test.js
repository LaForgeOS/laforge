// @vitest-environment node
/**
 * A rule that asks what is inside one part of the page (:has) and ends in
 * something that matches anything ("*", ":not(.x)", "svg") has the browser
 * check every element again whenever anything on the page changes. Six of
 * them made each letter typed cost 200 ms with a few weeks of chats. Put a
 * class or an attribute on what the rule is about instead.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// Splits at the characters given, outside brackets.
function split(text, at) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of text) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (!depth && at.includes(ch)) { out.push(cur); cur = ''; } else cur += ch;
  }
  return [...out, cur].map(s => s.trim()).filter(Boolean);
}

function costly(css) {
  const out = [];
  for (const [, before] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]+)\{/g)) {
    if (before.trim().startsWith('@')) continue;
    for (const rule of split(before, ',')) {
      const last = split(rule, ' >+~\n').pop();
      if (!rule.includes(':has(') || last.includes(':has(')) continue;
      const named = last.replace(/:[a-z-]+\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|::?[a-z-]+/g, '');
      if (!/[.#[]/.test(named)) out.push(rule);
    }
  }
  return out;
}

describe('style rules that look inside the page', () => {
  it('end in a class, an id or an attribute', () => {
    expect(costly('.a:has(.b) .c > :not(.d), .a:has(.b) *, .a:has(.b) > svg, .a:has(.b) .c, .a:has(.b), .a .c * {}')).toEqual(['.a:has(.b) .c > :not(.d)', '.a:has(.b) *', '.a:has(.b) > svg']);
    for (const file of ['app/css/app.css', 'public/css/theme.css']) {
      expect(costly(readFileSync(join(__dirname, '../../..', file), 'utf8')), file).toEqual([]);
    }
  });
});

/**
 * The outline round NICE in the sidebar drifts for as long as La Forge is
 * open. Drawn anew on every frame it kept a quarter of a processor core at
 * work with nobody at the computer.
 */
describe('The drifting outline', () => {
  const css = readFileSync(join(__dirname, '../../css/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('moves in ten small steps a second, not on every frame', () => {
    const uses = [...css.matchAll(/animation:\s*side-ring-drift ([\d.]+)s ([^;]+);/g)];
    expect(uses.length).toBeGreaterThan(0);
    for (const [, secs, how] of uses) expect(+(how.match(/steps\((\d+)\)/) || [])[1] / secs, how).toBeLessThanOrEqual(10);
  });
  it('stands still in a closed sidebar', () => {
    const rule = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, sel, body]) => sel.includes('.app-sidebar:not(.open)') && sel.includes('.side-conductor') && sel.includes('::before') && /animation:\s*none/.test(body));
    expect(rule).toBeTruthy();
  });
});
