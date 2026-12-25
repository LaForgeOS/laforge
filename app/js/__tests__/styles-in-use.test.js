import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

// Every class and id in the two style sheets is made somewhere: 3,000 rules
// for screens that were gone once shipped with every visit. What a test makes
// up doesn't count, and neither does what the style sheets say themselves.
const ROOT = join(__dirname, '../../..');
const SKIP = new Set(['node_modules', 'dist', 'release', '__tests__', 'www', 'build', 'Pods']);

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (SKIP.has(e.name)) return [];
    const at = join(dir, e.name);
    if (e.isDirectory()) return walk(at);
    // The speech library brings no page of its own, and is large.
    return /\.(m?js|cjs|html|json|svg|swift|java|kt)$/.test(e.name) && !/transformers|package-lock|nice\.bundle/.test(at) ? [at] : [];
  });
}

const code = ['app', 'public', 'desktop', 'mobile', 'site'].flatMap(d => walk(join(ROOT, d))).map(f => readFileSync(f, 'utf8')).join('\n');
const words = new Set(code.match(/[A-Za-z_][\w-]*/g));
// Names put together from a piece: `tone-${x}`, 'tone-' + x, `${x}-tone`.
const starts = [...new Set([...code.matchAll(/([A-Za-z_][\w-]*)(?:\$\{|['"`]\s*\+)/g)].map(m => m[1]))].filter(p => p.length > 4 || p.endsWith('-'));
const ends = [...new Set([...code.matchAll(/(?:\}|\+\s*['"`])([-_][\w-]*[A-Za-z][\w-]*)/g)].map(m => m[1]))];
const made = (n) => words.has(n) || starts.some(p => n.startsWith(p)) || ends.some(s => n.endsWith(s));

/** Each rule's selector, comments and keyframes left out. */
function selectors(css) {
  const out = [];
  let head = '', frames = 0, depth = 0;
  for (const ch of css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"[^"\n]*"|'[^'\n]*'/g, '""')) {
    if (ch === '{') {
      depth++;
      if (/@(-\w+-)?keyframes/.test(head)) frames = depth;
      else if (!frames && !head.trim().startsWith('@')) out.push(head.trim());
      head = '';
    } else if (ch === '}') {
      if (frames === depth) frames = 0;
      depth--;
      head = '';
    } else if (ch === ';') head = '';
    else head += ch;
  }
  return out;
}

/** The classes and ids an element must have, one list for each part between commas. */
function needs(selector) {
  // What a rule says it is not, or may be, is no name it needs.
  let s = selector, before;
  do { before = s; s = s.replace(/:(?:not|is|where|has)\((?:[^()]|\([^()]*\))*\)/g, ''); } while (s !== before);
  return s.replace(/\[[^\]]*\]/g, '').split(',').map(part => [...part.matchAll(/[.#]([A-Za-z_][\w-]*)/g)].map(m => m[1]));
}

describe('the style sheets', () => {
  it.each(['app/css/app.css', 'public/css/theme.css'])('%s has no rule for a class or id nothing makes', (file) => {
    const rules = selectors(readFileSync(join(ROOT, file), 'utf8'));
    expect(rules.length).toBeGreaterThan(500);
    const unused = new Set(rules.flatMap(needs).flat().filter(n => !made(n)));
    expect([...unused], `${relative(ROOT, join(ROOT, file))}: take these rules out, or make what they style`).toEqual([]);
  });
});
