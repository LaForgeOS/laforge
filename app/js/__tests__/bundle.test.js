// @vitest-environment node
/**
 * The one script laforgeos.com/app loads (scripts/build.js, shipped by
 * scripts/build-site.js). Each module is a top-level `const Name = ...` in
 * a script of its own, a global the other modules reach by name; joined
 * and minified they must all still be there under the same names, or the
 * app that ships is not the app the other tests load.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const { BUNDLE, appScriptTags, bundle } = createRequire(import.meta.url)(join(ROOT, 'scripts/build.js'));
const HTML = readFileSync(join(ROOT, 'app/index.html'), 'utf8');

describe('the app\'s own script tags', () => {
  const own = appScriptTags(HTML);

  it('are every ./js/ script on the page, in page order, and not the vendored ones', () => {
    const onPage = [...HTML.matchAll(/<script[^>]*\ssrc="\.\/([^"?]+)/g)].map(m => m[1]);
    expect(own.map(s => s.file)).toEqual(onPage.filter(f => f.startsWith('js/')));
    expect(own.length).toBeGreaterThan(50);
    expect(onPage.some(f => f.startsWith('vendor/'))).toBe(true);
    expect(own.at(-1).file).toBe('js/nice.js');
  });

  it('are each a whole tag, so the build can swap them for the bundle', () => {
    for (const { tag } of own) expect(tag).toMatch(/^<script defer src="\.\/js\/[^"]+"><\/script>$/);
    expect(own.map(s => s.file)).not.toContain(BUNDLE);
  });
});

describe('the bundle', () => {
  const { files, combined, min } = bundle(HTML);
  const sources = files.map(f => ({ f, text: readFileSync(join(ROOT, 'app', f), 'utf8') }));
  // What a script declares at its top level (column 0).
  const declared = sources.flatMap(({ f, text }) =>
    [...text.matchAll(/^(const|let|var|function|async function|class)\s+([A-Za-z_$][\w$]*)/gm)].map(m => ({ f, kind: m[1], name: m[2] })));

  it('joins the page\'s scripts in page order', () => {
    expect(files).toEqual(appScriptTags(HTML).map(s => s.file));
    let at = -1;
    for (const f of files) {
      const next = combined.indexOf(`/* === app/${f} === */`);
      expect(next).toBeGreaterThan(at);
      at = next;
    }
  });

  // One script has one top-level scope: a name declared twice is a syntax
  // error for the whole app, and `function`/`var` hoist across what were
  // separate scripts.
  it('is made of scripts that declare only `const`, and no name twice', () => {
    expect(declared.filter(d => d.kind !== 'const')).toEqual([]);
    const names = declared.map(d => d.name);
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
    expect(names.length).toBeGreaterThanOrEqual(files.length - 2);
  });

  // 'use strict' at the top of the first script would make every script
  // after it strict as well.
  it('has no script that opens with a directive', () => {
    // The script's text after the comments it opens with.
    const firstCode = (text) => {
      let rest = text.trimStart();
      for (;;) {
        const end = rest.startsWith('/*') ? rest.indexOf('*/') + 2 : rest.startsWith('//') ? rest.indexOf('\n') + 1 : 0;
        if (end < 2) return rest;
        rest = rest.slice(end).trimStart();
      }
    };
    expect(sources.filter(s => /^['"]use strict['"]/.test(firstCode(s.text))).map(s => s.f)).toEqual([]);
  });

  // The next script's first token must not continue the last statement of
  // the one before it.
  it('is made of scripts that end their last statement', () => {
    expect(sources.filter(s => !/[;}]\s*$/.test(s.text)).map(s => s.f)).toEqual([]);
  });

  it('keeps every module under its own name once minified', () => {
    // esbuild folds neighbouring declarations into one: const A=...,B=...
    const lost = declared.filter(d => !min.includes(`const ${d.name}=`) && !min.includes(`,${d.name}=`));
    expect(lost).toEqual([]);
    // The two modules written as (function (root, factory) {...}) set their
    // names on the window instead.
    for (const name of ['DocsContent', 'ModelCatalog', 'LLM_MODELS']) expect(min).toContain(`.${name}=`);
  });

  it('is smaller than what it replaces', () => {
    expect(Buffer.byteLength(min)).toBeLessThan(Buffer.byteLength(combined) * 0.7);
  });
});
