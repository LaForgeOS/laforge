/**
 * The phone shell (≤768px) in app.css, read through jsdom's CSS parser.
 * The main area fills the screen, less the banners, and keeps the 48px top
 * bar's strip clear with its padding: moved down by a margin, it showed what
 * lies behind the page there, and its foot hung off the bottom where its own
 * scroll can't reach.
 * At ≤380px the content tightens its sides and top but keeps its foot.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../css/app.css'), 'utf8');
const sheet = (() => {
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
  it('starts the page at the top of the screen and keeps the top bar\'s strip clear', () => {
    const [main] = rulesIn('.app-main', '(max-width:768px)');
    expect(squash(main.style.getPropertyValue('padding'))).toBe('calc(48px+var(--bar-gap))00');
    // Its place and height are the ones it has at every size: no phone rule moves or stretches it.
    const [base] = sheet.filter(r => r.selectorText === '.app-main' && r.style.getPropertyValue('height'));
    expect(squash(base.style.getPropertyValue('margin-top'))).toBe('var(--app-banner-height,0px)');
    expect(squash(base.style.getPropertyValue('height'))).toBe('calc(100dvh-var(--app-banner-height,0px))');
    const moved = inMedia('(max-width:768px)').filter(r => /^\.app-main(?![ -])[^ ]*$|^\.app-main:has\(.*\)$/.test(r.selectorText || '') && ['height', 'margin-top', 'margin'].some(p => r.style.getPropertyValue(p)));
    expect(moved.map(r => r.selectorText)).toEqual([]);
    // A phone on its side has less room, not less than the bar needs.
    for (const r of inMedia('(orientation:landscape)').filter(r => r.selectorText === '.app-main' && r.style.getPropertyValue('padding-top'))) expect(r.parentRule.media.mediaText).toMatch(/min-width: ?769px/);
  });

  it("puts the mark in the header row of a page that has one, not in a row above it", () => {
    // The sign-in card has no row, but starts at the top of the screen too.
    const rows = ':is(.page-head:not([hidden]), .nc-head, .code-chat-hdr, .voice-head, .auth-wrap)';
    const [main] = rulesIn(`.app-main:has(${rows})`, '(max-width:768px)');
    expect(main, 'the rule for a page with a header row').toBeTruthy();
    // The bar shrinks to the mark and lets the row show through it.
    const [bar] = rulesIn(`body:has(.app-main ${rows}) .app-mobile-bar`, '(max-width:768px)');
    expect(bar, 'the bar over a header row').toBeTruthy();
    expect(bar.style.getPropertyValue('right')).toBe('auto');
    // The same air stands over the bar and over the row, so they stay level.
    expect(squash(bar.style.getPropertyValue('height'))).toBe('calc(52px+var(--bar-gap))');
    expect(squash(main.style.getPropertyValue('padding-top'))).toBe('var(--bar-gap)');
    // The row's words start after the 44px mark.
    const [heads] = rulesIn('.app-main :is(.nc-head, .code-chat-hdr, .voice-head)', '(max-width:768px)');
    expect(parseInt(heads.style.getPropertyValue('padding-left'), 10)).toBeGreaterThanOrEqual(58);
  });

  it('paints no band behind the mark, on any page and in any theme', () => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const painted = [...plain.matchAll(/([^{}]*\.app-mobile-bar)\s*\{([^{}]*)\}/g)].filter(([, , rule]) => /background|backdrop|border|shadow/.test(rule));
    expect(painted.map(([, sel]) => sel.trim())).toEqual([]);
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
