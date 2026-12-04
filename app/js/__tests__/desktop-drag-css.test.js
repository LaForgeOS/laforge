/**
 * The Mac app's window drag regions (app.css). jsdom's CSS parser drops
 * -webkit-app-region, so these read the stylesheet's text.
 *
 * With the sidebar closed, a page whose header row moves the window gets
 * no extra drag strip (`.app-drag-strip`), so every header that strip
 * skips must be a drag region itself, with its controls cut out.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../css/app.css'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');

// The selector lists of every rule that sets the given app-region value.
const regions = (value, text = css) => [...text.matchAll(/([^{}]+)\{[^{}]*-webkit-app-region:\s*([\w-]+)/g)]
  .filter(m => m[2] === value)
  .map(m => m[1].trim());

// The elements a `.desktop-mac :is(a, b, c)` drag rule names, one by one.
// The strip rule is left out: its own :not(:has(...)) names the very
// headers it skips, and must not count as making them draggable.
const dragged = (text = css) => regions('drag', text)
  .filter(sel => !sel.includes('.app-drag-strip'))
  .flatMap(sel => {
    const list = sel.match(/^\.desktop-mac\s+:is\(([^)]*)\)$/);
    return list ? list[1].split(',').map(x => x.trim()) : [sel.replace(/^\.desktop-mac\s+/, '')];
  });

describe('Mac window drag regions', () => {
  it('drags the window from every header the closed sidebar\'s strip skips', () => {
    const strip = css.match(/\.app-main:not\(:has\(([^{]+)\)\)\s*>\s*\.app-drag-strip/);
    expect(strip, 'the drag strip for pages without a header row').toBeTruthy();
    const skipped = strip[1].split(',').map(s => s.trim().replace(/:not\(\[hidden\]\)/, ''));
    const drag = dragged();
    for (const sel of skipped) expect(drag, sel).toContain(sel);
  });

  it('draws the strip on its own element, not on .app-main::before (NICE hides that box, other themes draw on it)', () => {
    expect(regions('drag').some(sel => /::?(before|after)\b/.test(sel)), 'no drag region on a pseudo-element').toBe(false);
    const html = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../index.html'), 'utf8');
    expect(html).toMatch(/<main class="app-main"[^>]*>\s*(<!--[\s\S]*?-->\s*)?<div class="app-drag-strip" aria-hidden="true"><\/div>/);
    expect(css).toMatch(/(^|\})\s*\.app-drag-strip\s*\{\s*display:\s*none/);
  });

  it("drags from both of Code's header rows, keeping their buttons clickable", () => {
    const drag = dragged();
    expect(drag).toContain('.code-chat-hdr');
    expect(drag).toContain('.code-panel-hdr');
    const noDrag = regions('no-drag').find(s => s.includes('.code-chat-hdr') && s.includes('.code-panel-hdr'));
    expect(noDrag, 'a no-drag rule for the controls in both rows').toBeTruthy();
    for (const ctl of ['button', 'input', 'select', '[tabindex]']) expect(noDrag).toContain(ctl);
  });

  it("leaves Code's panel header alone where the panel stacks mid-window", () => {
    const block = css.match(/@media\s*\(\s*min-width\s*:\s*901px\s*\)\s*,\s*\(\s*max-height\s*:\s*500px\s*\)\s+and\s+\(\s*orientation\s*:\s*landscape\s*\)\s*\{([^{}]*\{[^{}]*\})/);
    expect(block, 'the side-by-side media block').toBeTruthy();
    expect(block[1]).toMatch(/\.code-panel-hdr\s*\{\s*-webkit-app-region:\s*drag/);
    // And no unconditional rule makes it a drag region.
    const top = css.replace(/@media[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
    const topDrag = [...top.matchAll(/([^{}]+)\{[^{}]*-webkit-app-region:\s*drag/g)].map(m => m[1]).join(' ');
    expect(topDrag).not.toContain('.code-panel-hdr');
  });
});
