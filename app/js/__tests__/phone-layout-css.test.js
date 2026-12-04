/**
 * The phone shell (≤768px) in app.css, read through jsdom's CSS parser.
 * The main area sits below the 48px top bar, so it must be 48px shorter
 * than the screen, or its foot hangs off the bottom where its own scroll
 * can't reach (as it did once the bottom tab bar no longer covered it).
 * At ≤380px the content tightens its sides and top but keeps its foot.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const sheet = (() => {
  const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../css/app.css'), 'utf8');
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);
  const rules = [...style.sheet.cssRules];
  style.remove();
  return rules;
})();
const squash = (t) => t.replace(/\s+/g, '');
const inMedia = (media) => sheet
  .filter(r => r.media && squash(r.media.mediaText).includes(squash(media)))
  .flatMap(r => [...r.cssRules]);
const rulesIn = (selector, media) => inMedia(media).filter(r => r.selectorText === selector);

describe('Phone shell CSS', () => {
  it('sizes the main area to the screen less the top bar it sits under', () => {
    const main = rulesIn('.app-main', '(max-width:768px)');
    const sized = main.find(r => r.style.getPropertyValue('height'));
    expect(sized, 'a height on .app-main at ≤768px').toBeTruthy();
    expect(squash(sized.style.getPropertyValue('height'))).toContain('-48px');
    expect(squash(sized.style.getPropertyValue('margin-top'))).toContain('48px');
    // No more specific phone rule puts a full height back on a page.
    const others = inMedia('(max-width:768px)').filter(r => /^\.app-main\S/.test(r.selectorText || '') && r.style.getPropertyValue('height'));
    expect(others.map(r => r.selectorText)).toEqual([]);
  });

  it("keeps the content's foot at ≤380px (no padding shorthand there)", () => {
    const view = rulesIn('.app-view-content', '(max-width:380px)');
    expect(view.length).toBeGreaterThan(0);
    for (const r of view) {
      expect(r.style.getPropertyValue('padding-bottom')).toBe('');
      expect(r.cssText).not.toMatch(/padding:\s/);
    }
  });
});

describe('Page side margin on small phones', () => {
  it("gives a page's title row the same side margin as its content", () => {
    const [view] = rulesIn('.app-view-content', '(max-width:380px)');
    const [head] = rulesIn('.page-head', '(max-width:380px)');
    for (const side of ['padding-left', 'padding-right']) {
      expect(head.style.getPropertyValue(side), side).toBe(view.style.getPropertyValue(side));
    }
    // Not hugging the screen's edge.
    expect(parseInt(view.style.getPropertyValue('padding-left'), 10)).toBeGreaterThanOrEqual(12);
  });

  it("lines the project picker up with the hero under it (the content's margin plus the hero's 12px)", () => {
    const [view] = rulesIn('.app-view-content', '(max-width:380px)');
    const [picker] = rulesIn('#app-fixed-tabs:has(.sch-ship-picker)', '(max-width:380px)');
    expect(picker, 'the picker rule at ≤380px').toBeTruthy();
    const inset = parseInt(view.style.getPropertyValue('padding-left'), 10) + 12;
    expect(parseInt(picker.style.getPropertyValue('padding-left'), 10)).toBe(inset);
    expect(parseInt(picker.style.getPropertyValue('padding-right'), 10)).toBe(inset);
  });
});
