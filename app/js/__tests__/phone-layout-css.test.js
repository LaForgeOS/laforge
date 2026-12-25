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
    // No more specific phone rule puts a full height back on a page, but
    // the one for a page with a header row of its own (below).
    const others = inMedia('(max-width:768px)').filter(r => /^\.app-main\S/.test(r.selectorText || '') && r.style.getPropertyValue('height') && !r.selectorText.startsWith('.app-main:has('));
    expect(others.map(r => r.selectorText)).toEqual([]);
  });

  it("puts the mark in the header row of a page that has one, not in a row above it", () => {
    // The sign-in card has no row, but starts at the top of the screen too.
    const rows = ':is(.page-head:not([hidden]), .nc-head, .code-chat-hdr, .voice-head, .auth-wrap)';
    // That page starts under the banners alone, and is as tall as what is left.
    const [main] = rulesIn(`.app-main:has(${rows})`, '(max-width:768px)');
    expect(main, 'the rule for a page with a header row').toBeTruthy();
    expect(squash(main.style.getPropertyValue('margin-top'))).toBe('var(--app-banner-height,0px)');
    expect(squash(main.style.getPropertyValue('height'))).not.toContain('48px');
    // The bar shrinks to the mark and lets the row show through it.
    const [bar] = rulesIn(`body:has(.app-main ${rows}) .app-mobile-bar`, '(max-width:768px)');
    expect(bar, 'the bar over a header row').toBeTruthy();
    expect(bar.style.getPropertyValue('right')).toBe('auto');
    // The same air stands over the bar and over the row, so they stay level.
    expect(squash(bar.style.getPropertyValue('height'))).toBe('calc(52px+var(--bar-gap))');
    expect(squash(main.style.getPropertyValue('padding-top'))).toBe('var(--bar-gap)');
    expect(bar.style.getPropertyValue('background')).toMatch(/transparent/);
    // The row's words start after the 44px mark.
    const [heads] = rulesIn('.app-main :is(.nc-head, .code-chat-hdr, .voice-head)', '(max-width:768px)');
    expect(parseInt(heads.style.getPropertyValue('padding-left'), 10)).toBeGreaterThanOrEqual(58);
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

describe('At the largest text a phone offers', () => {
  const plain = (selector) => sheet.filter(r => r.selectorText === selector);
  it('keeps the connector cards inside the page', () => {
    const wide = plain('.mcp-catalog-grid').map(r => r.style.getPropertyValue('grid-template-columns')).filter(Boolean);
    expect(wide.join()).toContain('min(100%, 280px)');
    const phone = rulesIn('.mcp-catalog-grid', '(max-width:768px)').map(r => squash(r.style.getPropertyValue('grid-template-columns'))).filter(Boolean);
    expect(phone).toEqual(['minmax(0,1fr)']);
  });
  it('hides the link for keyboards by its own height', () => {
    const [skip] = plain('.skip-to-content');
    expect(skip.style.getPropertyValue('transform')).toBe('translateY(-100%)');
    expect(skip.style.getPropertyValue('top')).toMatch(/^0(px)?$/);
  });
  it('keeps what is hidden in a chat inside its scroll', () => {
    expect(plain('.nc-thread').some(r => r.style.getPropertyValue('position') === 'relative')).toBe(true);
  });
});
