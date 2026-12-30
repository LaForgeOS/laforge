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
const { BUNDLE, LAZY, LAZY_DIR, appScriptTags, bundle, lazyViews } = createRequire(import.meta.url)(join(ROOT, 'scripts/build.js'));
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

  it('leaves the desktop sign-in bridge to Electron', () => {
    expect(appScriptTags(HTML).map(s => s.file)).toContain('js/lib/desktop-links.js');
    expect(files).not.toContain('js/lib/desktop-links.js');
    expect(min).not.toContain('laforgeos.com/desktop-return');
  });

  it('joins web scripts in page order, less the screens that load later', () => {
    const later = new Set(Object.values(LAZY).flat());
    expect(files).toEqual(appScriptTags(HTML).map(s => s.file).filter(f => !later.has(f) && f !== 'js/lib/desktop-links.js'));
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
    for (const name of ['ModelCatalog', 'LLM_MODELS']) expect(min).toContain(`.${name}=`);
    expect(lazyViews().find(v => v.name === 'DocsView').min).toContain('.DocsContent=');
  });

  it('is smaller than what it replaces', () => {
    expect(Buffer.byteLength(min)).toBeLessThan(Buffer.byteLength(combined) * 0.7);
  });
});

// Screens reached only by their own address ship apart and load when first
// opened (LazyViews). The bundle has a size budget in ci.yml (1MB): these
// keep it well under.
describe('the screens that load later', () => {
  const later = lazyViews();
  const NICE = readFileSync(join(ROOT, 'app/js/nice.js'), 'utf8');
  const onPage = appScriptTags(HTML).map(s => s.file);

  it('are each on the page, in page order, and make their view', () => {
    for (const v of later) {
      expect(v.files.every(f => onPage.includes(f)), v.name).toBe(true);
      expect(v.files.map(f => onPage.indexOf(f)), v.name).toEqual([...v.files.map(f => onPage.indexOf(f))].sort((a, b) => a - b));
      expect(v.min, v.name).toMatch(new RegExp(`(const |,)${v.name}=`));
      expect(v.file).toBe(`${LAZY_DIR}/${v.name}.js`);
    }
  });

  it('are reached only through their routes, which load them under the same title', () => {
    const others = onPage.filter(f => !Object.values(LAZY).flat().includes(f) && f !== 'js/nice.js')
      .map(f => ({ f, text: readFileSync(join(ROOT, 'app', f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '') }));
    for (const v of later) {
      if (v.name === 'ConsentPrompt') {
        const consumers = [...others, { f: 'js/views/settings.js', text: readFileSync(join(ROOT, 'app/js/views/settings.js'), 'utf8') }]
          .filter(o => /\bConsentPrompt\b/.test(o.text));
        expect(consumers.map(o => o.f).sort()).toEqual(['js/views/nice-chat.js', 'js/views/settings.js']);
        for (const consumer of consumers) expect(consumer.text).toContain("LazyViews.load('ConsentPrompt')");
        continue;
      }
      if (v.name === 'AppWorkbench') {
        const consumers = others.filter(o => /\bApp(Assets|Data|Npm|Runner|Check|Publish|Workbench)\b/.test(o.text));
        expect(consumers.map(o => o.f).sort()).toEqual(['js/lib/chat-store.js', 'js/views/nice-chat.js']);
        for (const consumer of consumers) expect(consumer.text).toContain("LazyViews.load('AppWorkbench')");
        // Deletion can also load the database module to clear a saved snapshot.
        expect(consumers.find(o => o.f === 'js/lib/chat-store.js').text).toContain('AppData.clear(');
        continue;
      }
      if (v.name === 'CodePanels') {
        const consumers = others.filter(o => /\bCode(Panels|Results|Checks|Git)\b/.test(o.text));
        expect(consumers.map(o => o.f)).toEqual(['js/views/code.js']);
        expect(consumers[0].text).toContain("LazyViews.load('CodePanels')");
        continue;
      }
      // Not a screen: Font.choose loads it, and asks whether it is there.
      if (v.name === 'FontPicker') { expect(others.filter(o => /\bFont(Picker|List)\b/.test(o.text)).map(o => o.f)).toEqual(['js/lib/font.js']); continue; }
      // Nothing in the bundle calls into a screen that may not be there.
      expect(others.filter(o => new RegExp(`\\b${v.name}\\b`).test(o.text)).map(o => o.f), v.name).toEqual([]);
      const code = NICE.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      const uses = [...code.matchAll(new RegExp(`\\b${v.name}\\b`, 'g'))].length;
      const routes = [...code.matchAll(new RegExp(`lazy\\('${v.name}', '([^']+)', \\(\\) => typeof ${v.name} !== 'undefined' \\? ${v.name} : null\\)`, 'g'))];
      expect(routes.length, v.name).toBeGreaterThan(0);
      // Each mention in nice.js is one of those routes (three to a route).
      expect(uses, v.name).toBe(routes.length * 3);
      // The stand-in's title is the screen's own.
      const own = readFileSync(join(ROOT, 'app', v.files.at(-1)), 'utf8').match(/const title = '([^']+)'/);
      for (const r of routes) expect(r[1], v.name).toBe(own[1]);
    }
  });

  it('keep the bundle under its budget, with room to grow', () => {
    expect(Buffer.byteLength(min())).toBeLessThan(1048576 * 0.9);
  });
  const min = () => bundle(HTML).min;
});
