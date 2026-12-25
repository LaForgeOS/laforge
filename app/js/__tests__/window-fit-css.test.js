/**
 * What has to fit in the window (app.css), pinned by reading the stylesheet:
 *   - a dialog is never taller than the window: it sits under the banner
 *     strip (and, in the phone layout, under the top bar) and scrolls, by
 *     the wheel and by the keyboard,
 *   - a row of the Keyboard Shortcuts list keeps its keys together,
 *   - Voice's own header is one of the header rows: clear of the floating
 *     mark and, in the Mac app, of the window buttons, and it moves the
 *     window in place of the strip that would lie over its X,
 *   - the Mac app's phone layout (a zoomed-in window) keeps its menu button
 *     clear of the window buttons too,
 *   - the room left for the window buttons is one length, so it can follow
 *     the window's zoom,
 *   - the Mac sidebar opens wide enough for its own header row, as a
 *     sidebar and as the phone layout's drawer.
 *
 * jsdom's parser drops -webkit-app-region and keeps no layout, so the
 * drag rules and anything with var() are read from the stylesheet's text.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(resolve(HERE, '../../css/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const squash = (t) => t.replace(/\s+/g, '');
const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');

// The declarations of every rule whose whole selector list is `selector`.
const blocks = (selector, text = css) =>
  [...text.matchAll(new RegExp('(?:^|[{};])\\s*' + esc(selector) + '\\s*\\{([^{}]*)\\}', 'g'))].map(m => squash(m[1]));
// One declaration's value from the last rule for `selector` that sets it.
const value = (selector, prop, text = css) => {
  let out = '';
  for (const b of blocks(selector, text)) {
    const m = b.match(new RegExp('(?:^|;)' + esc(prop) + ':([^;]+)'));
    if (m) out = m[1];
  }
  return out;
};
// What every @media block with this query holds.
const media = (query) =>
  [...css.matchAll(new RegExp('@media\\s*' + esc(query) + '\\s*\\{((?:[^{}]*\\{[^{}]*\\})*[^{}]*)\\}', 'g'))].map(m => m[1]).join('\n');
// The selector lists of every rule that sets the given app-region value.
const regions = (v, text = css) => [...text.matchAll(/([^{}]+)\{[^{}]*-webkit-app-region:\s*([\w-]+)/g)]
  .filter(m => m[2] === v).map(m => m[1].trim());

// The rules outside every @media block.
const TOP = css.replace(/@media[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
const DESKTOP = media('(min-width:769px)');
const PHONE = media('(max-width:768px)');
const BANNER = 'var(--app-banner-height,0px)';

describe('A dialog taller than the window', () => {
  it('is laid out under the banner strip, which sits above every dialog', () => {
    expect(value('.modal-overlay', 'top')).toBe(BANNER);
    const heights = blocks('.modal-overlay').join(';').match(/height:[^;]+/g) || [];
    expect(heights.length).toBeGreaterThan(0);
    for (const h of heights) expect(h, 'each height leaves the banner out').toContain('-' + BANNER);
    expect(heights.pop()).toContain('100dvh');
  });

  it('stops at the window\'s height and scrolls', () => {
    // 100% of the overlay, which has a height of its own to take it from.
    expect(value('.modal-box', 'max-height', TOP)).toBe('100%');
    expect(value('.modal-box', 'overflow-y', TOP)).toBe('auto');
    // No later rule lets a box grow past it again.
    const taller = [...css.matchAll(/([^{}]*\.modal-box[^{}]*)\{([^{}]*)\}/g)]
      .filter(m => /(?:^|;)\s*max-height\s*:\s*none/.test(m[2])).map(m => m[1].trim());
    expect(taller).toEqual([]);
  });

  it('starts under the phone layout\'s top bar, which sits above it too', () => {
    // The bar is drawn over a dialog: a box that reached its full height
    // had its title row and Close under the bar.
    const z = (selector) => Number(value(selector, 'z-index', TOP));
    expect(z('.app-mobile-bar')).toBeGreaterThan(z('.modal-overlay'));
    expect(value('.app-mobile-bar', 'height', TOP)).toBe('calc(48px+var(--bar-gap))');
    const under = '.modal-overlay:not(.confirm-overlay, .two-step-overlay)';
    expect(value(under, 'top', PHONE)).toBe('calc(48px+var(--bar-gap)+' + BANNER + ')');
    const heights = blocks(under, PHONE).join(';').match(/height:[^;]+/g) || [];
    expect(heights.length).toBeGreaterThan(0);
    for (const h of heights) expect(h, 'each height leaves the bar and the banner out').toContain('-48px-var(--bar-gap)-' + BANNER);
    expect(heights.pop()).toContain('100dvh');
    // Only in the phone layout: elsewhere there is no bar to clear.
    expect(blocks(under, TOP)).toEqual([]);
    // The two left out are drawn over the bar, so they keep the whole window.
    for (const over of ['.confirm-overlay', '.two-step-overlay']) expect(z(over), over).toBeGreaterThan(z('.app-mobile-bar'));
  });
});

describe('Keyboard Shortcuts rows', () => {
  installViewMocks();
  globalThis.Terminology = { pick: (a) => a };
  loadModule('lib/keyboard.js');

  beforeEach(() => {
    document.body.innerHTML = '';
    delete globalThis.CodeView;
    Keyboard.init();
  });

  it('keep the keys together and push only the label to the far side', () => {
    // Spread evenly, every key cap and "+" was its own column.
    expect(value('.kb-row', 'justify-content')).not.toBe('space-between');
    expect(value('.kb-row', 'gap')).toMatch(/^\d+px$/);
    expect(value('.kb-row > span:last-child', 'margin-left')).toBe('auto');
  });

  it('sit in a box the keyboard can scroll: the focus is inside the part that scrolls', () => {
    Keyboard.showHelp();
    // Arrow and Page keys scroll what holds the focus. Close, the only stop,
    // is in the title row, so it is the box that must scroll, not its body.
    const close = document.querySelector('#shortcut-help .modal-close');
    expect(document.activeElement).toBe(close);
    expect(close.closest('.modal-box')).toBeTruthy();
    expect(close.closest('.modal-body')).toBeNull();
    expect(value('.modal-body', 'overflow-y', TOP)).toBe('');
    Keyboard.hideHelp();
  });

  it('are drawn with the label as the one span that rule picks out', () => {
    globalThis.CodeView = { shortcuts: () => [{ chord: ['⌘', '⇧', 'F'], label: 'Find in files' }] };
    Keyboard.showHelp();
    const rows = [...document.querySelectorAll('#shortcut-help .kb-row')];
    expect(rows.length).toBeGreaterThan(5);
    for (const row of rows) {
      const label = row.querySelector(':scope > span:last-child');
      expect(label, row.textContent).toBeTruthy();
      expect([...row.children].filter(k => k.tagName === 'SPAN'), row.textContent).toEqual([label]);
      expect([...row.children].filter(k => k !== label).every(k => k.tagName === 'KBD'), row.textContent).toBe(true);
    }
  });
});

describe('Voice\'s header row', () => {
  it('is the header the view draws', () => {
    const view = readFileSync(resolve(HERE, '../views/voice.js'), 'utf8');
    expect(view).toMatch(/<header class="voice-head">[\s\S]*?class="voice-close"/);
  });

  it('starts after the floating mark when the sidebar is closed', () => {
    const rows = css.match(/\.app-sidebar:not\(\.open\)\s*~\s*\.app-main\s+:is\(([^)]*)\)\s*\{\s*padding-left:\s*56px/);
    expect(rows, 'the rule that clears the floating mark').toBeTruthy();
    expect(rows[1].split(',').map(s => s.trim())).toContain('.voice-head');
  });

  it('starts after the Mac window buttons, and takes the place of the drag strip', () => {
    const rows = DESKTOP.match(/\.desktop-mac\s+\.app-sidebar:not\(\.open\)\s*~\s*\.app-main\s+:is\(([^)]*)\)\s*\{\s*padding-left:/);
    expect(rows, 'the rule that clears the window buttons').toBeTruthy();
    expect(rows[1].split(',').map(s => s.trim())).toContain('.voice-head');
    // The strip lay over the X: a page with this header gets none.
    const strip = css.match(/\.app-main:not\(:has\(([^{]+)\)\)\s*>\s*\.app-drag-strip/);
    expect(strip[1].split(',').map(s => s.trim())).toContain('.voice-head');
  });

  it('moves the window itself, with its X still a button', () => {
    const drag = regions('drag').find(s => /^\.desktop-mac\s+:is\(/.test(s) && s.includes('.side-header'));
    expect(drag).toContain('.voice-head');
    const noDrag = regions('no-drag').find(s => s.includes('.voice-head'));
    expect(noDrag, 'a no-drag rule for what is in the header').toBeTruthy();
    expect(noDrag).toMatch(/:is\(a,\s*button\b/);
  });
});

describe('The Mac window buttons', () => {
  it('have one length kept clear for them, which follows the window\'s zoom', () => {
    // 80 window points; --win-zoom is the page's zoom (1 until it is set).
    expect(value('.desktop-mac', '--win-btns')).toBe('calc(80px/var(--win-zoom,1))');
    const mac = [...css.matchAll(/([^{}]*\.desktop-mac[^{}]*)\{([^{}]*)\}/g)].map(m => squash(m[2])).join(';');
    // No rule keeps a fixed copy of it.
    expect(mac).not.toMatch(/(?:^|;)(?:padding-)?left:(?:80|124)px/);
    expect(value('.desktop-mac .side-header, .desktop-mac .app-sidebar.open .side-header', 'padding-left')).toBe('var(--win-btns)');
    expect(value('.desktop-mac .app-banners:not(:empty)', 'padding-left')).toBe('var(--win-btns)');
    expect(value('.desktop-mac .app-sidebar:not(.open) ~ .app-float-toggle', 'left', DESKTOP)).toBe('var(--win-btns)');
    // The header rows start after the mark too: 32px of it and 12px of air.
    const rows = DESKTOP.match(/\.desktop-mac\s+\.app-sidebar:not\(\.open\)\s*~\s*\.app-main\s+:is\([^)]*\)\s*\{\s*padding-left:\s*([^;}]+)/);
    expect(squash(rows[1])).toBe('calc(var(--win-btns)+44px)');
  });

  it('are kept clear of the phone layout\'s menu button, and its bar moves the window', () => {
    // A zoomed-in Mac window is narrow enough for the phone layout.
    expect(value('.desktop-mac .app-mobile-bar', 'padding-left', PHONE)).toBe('var(--win-btns)');
    expect(value('.desktop-mac .app-mobile-bar', '-webkit-app-region', PHONE)).toBe('drag');
    expect(value('.desktop-mac .app-mobile-bar :is(a, button)', '-webkit-app-region', PHONE)).toBe('no-drag');
    // Not on the desktop layout, where the bar is not shown.
    expect(blocks('.desktop-mac .app-mobile-bar', TOP)).toEqual([]);
  });
});

describe('The Mac sidebar\'s default width', () => {
  const px = (v) => { const n = parseFloat(v); expect(Number.isFinite(n), v).toBe(true); return n; };

  it('holds its header row: the window buttons, the four buttons and the NICE / Code switch', () => {
    const html = new DOMParser().parseFromString(readFileSync(resolve(HERE, '../../index.html'), 'utf8'), 'text/html');
    const header = html.querySelector('.app-sidebar .side-header');
    // What the row adds up to, from the header's own rules and markup.
    const top = (selector, prop) => value(selector, prop, TOP);
    const clear = px(top('.desktop-mac', '--win-btns').match(/calc\((\d+px)\//)[1]);
    const nav = [...header.querySelectorAll('.side-header-nav > .side-theme-btn')]
      .reduce((sum, b) => sum + px(top(b.classList.contains('side-history-btn') ? '.side-history-btn' : '.side-theme-btn', 'width')), 0);
    const modeBtns = header.querySelectorAll('.app-mode > .app-mode-btn').length;
    const mode = 2 * px(top('.app-mode', 'padding')) + modeBtns * px(top('.app-mode-btn', 'width')) + (modeBtns - 1) * px(top('.app-mode', 'gap'));
    const padRight = px(top('.side-header', 'padding').match(/^0(\d+px)0/)[1]);
    const needs = clear + nav + px(top('.side-header', 'gap')) + mode + padRight;
    expect(needs).toBe(302);

    // The default is the clearance plus the rest of the row, so it follows
    // the zoom as the clearance does; a dragged width still wins.
    const sideW = value('.desktop-mac', '--side-w');
    const rest = sideW.match(/^min\(var\(--sidebar-w,calc\(var\(--win-btns\)\+(\d+)px\)\),max\(200px,100vw-480px\)\)$/);
    expect(rest, sideW).toBeTruthy();
    expect(clear + Number(rest[1])).toBeGreaterThanOrEqual(needs);
    // And it comes after the 280px every other window keeps.
    expect(value(':root', '--side-w')).toContain('var(--sidebar-w,280px)');
    expect(css.indexOf('--win-btns)')).toBeGreaterThan(css.indexOf('var(--sidebar-w, 280px)'));
  });

  it('is the phone layout\'s drawer width too, which every other window keeps at 280px', () => {
    // A zoomed-in Mac window shows the drawer, with the same header row.
    // 280px, and the left safe area of a phone on its side (0 elsewhere).
    expect(value(':root', '--drawer-w', TOP)).toBe('calc(280px+env(safe-area-inset-left,0px))');
    const rest = value('.desktop-mac', '--drawer-w').match(/^calc\(var\(--win-btns\)\+(\d+)px\)$/);
    expect(rest, value('.desktop-mac', '--drawer-w')).toBeTruthy();
    expect(80 + Number(rest[1])).toBeGreaterThanOrEqual(302);
    expect(css.indexOf('--drawer-w:calc(var(--win-btns)')).toBeGreaterThan(css.indexOf('--drawer-w:calc(280px'));
    // The drawer, and the bar and the page it pushes aside, read that one
    // width: no rule of the phone layout keeps a 280px of its own.
    expect(value('.app-sidebar', 'width', PHONE)).toBe('var(--drawer-w)');
    expect(value('.app-sidebar.open', 'width', PHONE)).toBe('var(--drawer-w)');
    expect(value('.app-sidebar.open ~ .app-mobile-bar', 'transform', PHONE)).toBe('translateX(var(--drawer-w))');
    expect(value('.app-sidebar.open ~ .app-main', 'transform', PHONE)).toBe('translateX(var(--drawer-w))');
    const fixed = [...PHONE.matchAll(/([^{}]*\.app-(?:sidebar|mobile-bar|main)[^{}]*)\{([^{}]*)\}/g)]
      .filter(m => /280px/.test(m[2])).map(m => m[1].trim());
    expect(fixed).toEqual([]);
  });

  it('gives the drawer the whole screen on a phone', () => {
    expect(value(':root', '--drawer-w', media('(max-width:480px)'))).toBe('100vw');
    // After the 280px it takes over from.
    expect(css.indexOf('--drawer-w:100vw')).toBeGreaterThan(css.indexOf('--drawer-w:calc(280px'));
  });
});

describe('A header row', () => {
  it('draws no band or hairline of its own, and is one height on every page', () => {
    for (const row of ['.page-head', '.nc-head', '.code-chat-hdr', '.voice-head']) {
      expect(blocks(row).length, row).toBeGreaterThan(0);
      for (const prop of ['background', 'background-color', 'border-bottom']) expect(value(row, prop), `${row} ${prop}`).toBe('');
    }
    expect(value('.page-head', 'min-height', TOP)).toBe('52px');
    expect(value('.nc-head', 'min-height', TOP)).toBe('52px');
    expect(value('.code-chat', '--code-hdr-h', TOP)).toBe('52px');
  });
});

describe('What Settings says under a setting', () => {
  it('leaves no word alone on its last line', () => {
    expect(value('.settings-row-desc', 'text-wrap', TOP)).toBe('pretty');
  });

  // The words set to "pretty" there, and every paragraph, are balanced in Firefox.
  it('does so in Firefox too, which has no "pretty"', () => {
    const rule = squash(css).match(/@supportsnot\(text-wrap:pretty\)\{:where\((.*?)\)\{text-wrap:balance;\}\}/);
    expect(rule?.[1]).toBe('p:not(.nc-mdp,.docs-contentp),.settings-row-desc');
  });
});

// The page fills the whole screen (viewport-fit=cover), so a phone on its
// side puts the camera cut-out over one edge of it. Each part at an edge
// moves in by that side's safe area.
describe('A phone on its side', () => {
  const LEFT = 'env(safe-area-inset-left,0px)';
  const RIGHT = 'env(safe-area-inset-right,0px)';
  it('asks for the whole screen, so the safe areas are its to keep clear', () => {
    const html = readFileSync(resolve(HERE, '../../index.html'), 'utf8');
    expect(html).toMatch(/name="viewport"[^>]*viewport-fit=cover/);
  });

  it('widens the sidebar by the left safe area and keeps its content out of it', () => {
    const root = blocks(':root', TOP).join(';');
    expect(root).toMatch(new RegExp('--side-w:calc\\(min\\(.*\\)\\+' + esc(LEFT) + '\\)'));
    expect(root).toContain('--drawer-w:calc(280px+' + LEFT + ')');
    expect(value('.app-sidebar', 'padding-left', TOP)).toBe(LEFT);
    // The page beside an open sidebar starts where it ends.
    expect(value('.app-sidebar.open ~ .app-main', 'margin-left', TOP)).toBe('var(--side-w)');
  });

  it('moves the page, the phone bar, the banners and the floating mark in from both sides', () => {
    expect(value('.app-main', 'padding-right', TOP)).toBe(RIGHT);
    expect(value('.app-sidebar:not(.open) ~ .app-main', 'padding-left', TOP)).toBe(LEFT);
    expect(value('.app-mobile-bar', 'padding-left', TOP)).toBe('calc(12px+' + LEFT + ')');
    expect(value('.app-mobile-bar', 'padding-right', TOP)).toBe('calc(12px+' + RIGHT + ')');
    // A banner's text, not the strip, so its colour still reaches the edges.
    const banner = blocks('.app-banner', TOP).join(';');
    expect(banner).toContain('padding:6pxcalc(16px+' + RIGHT + ')6pxcalc(16px+' + LEFT + ')');
    expect(banner, 'no later side padding undoes it').not.toMatch(/padding-(left|right):/);
    expect(value('.app-banners', 'padding-left', TOP)).toBe('');
    expect(value('.app-sidebar:not(.open) ~ .app-float-toggle', 'left', TOP)).toBe('calc(12px+' + LEFT + ')');
  });

  it('is not undone by the phone layout, which zeroes the page\'s padding before these rules', () => {
    const phonePad = css.indexOf('margin-left:0; margin-top:calc(48px + var(--bar-gap) + var(--app-banner-height, 0px)); padding:0;');
    expect(phonePad).toBeGreaterThan(0);
    expect(css.indexOf('.app-main { padding-right:env(safe-area-inset-right, 0px); }')).toBeGreaterThan(phonePad);
  });
});

// A phone on its side has 300 to 400px of height, less its browser's bars.
describe('A short screen', () => {
  const SHORT = media('(max-height:500px)');
  it('shows the start page whole: smaller, with New project and Temporary side by side', () => {
    expect(value('.nc-hero', 'gap', SHORT)).toBe('12px');
    expect(value('.nc-greeting', 'font-size', SHORT)).toBe('var(--text-xl)');
    expect(value('.nc-hero.nc-hero-home', 'flex-flow', SHORT)).toBe('rowwrap');
    expect(value('.nc-hero.nc-hero-home > .nc-greeting', 'flex-basis', SHORT)).toBe('100%');
    // Its buttons drop the auto margins that centre the column (.nc-hero > :first-child
    // weighs as much), so this rule comes after them.
    expect(value('.nc-hero.nc-hero-home > *', 'margin', SHORT)).toBe('0');
    expect(css.indexOf('.nc-hero.nc-hero-home > *')).toBeGreaterThan(css.indexOf('.nc-hero > :last-child'));
    const home = readFileSync(resolve(HERE, '../views/nice-chat.js'), 'utf8');
    expect(home).toContain('<div class="nc-hero nc-hero-home">');
  });

  it('lets a long message grow the box to a third of the screen, not over the chat', () => {
    expect(value('.nc .nc-prompt textarea.nc-input,\n.nc .nc-prompt textarea.nc-input:focus', 'max-height', SHORT)).toBe('33vh');
    // It comes after the box's own 200px, which has the same weight.
    expect(css.lastIndexOf('max-height:33vh')).toBeGreaterThan(css.indexOf('max-height:200px; resize:none'));
  });
});
