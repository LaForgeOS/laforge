/**
 * The phone's menu: closed, the top bar shows the LaForge mark alone on
 * every page, which opens the sidebar; open, the sidebar's own close button
 * sits in the mark's place, drawn as an X on a phone (the sidebar icon on
 * desktop and tablet, where the sidebar docks beside the page).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const html = readFileSync(resolve(__dirname, '..', '..', 'index.html'), 'utf-8');
const css = readFileSync(resolve(__dirname, '..', '..', 'css', 'app.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
const button = (id) => html.match(new RegExp(`<button[^>]*id="${id}"[\\s\\S]*?</button>`))[0];
const icons = (b) => [...b.matchAll(/<use href="(#[^"]+)"/g)].map(m => m[1]);

describe('the phone menu button', () => {
  it('is the LaForge mark alone, on every page', () => {
    const open = button('mobile-sidebar-toggle');
    expect(icons(open)).toEqual(['#icon-laforge']);
    expect(open).toContain('aria-label="Open menu"');
    expect(css).not.toMatch(/\.mobile-bar-nice-logo \{ display:none/);
    expect(css).toMatch(/\n\.mobile-bar-nice-logo \{\s*height:36px; width:36px;/);
  });

  it('uses the framed cube outlines with theme-aware ink', () => {
    const art = readFileSync(resolve(__dirname, '../../../assets/laforge/LaForge-mark-white.svg'), 'utf-8');
    const symbol = html.match(/<symbol id="icon-laforge"[^>]*>[\s\S]*?<\/symbol>/)[0];
    expect(symbol).toContain('fill="currentColor"');
    const paths = svg => svg.match(/<path [^>]+>/g);
    expect(paths(symbol)).toEqual(paths(art));
  });

  it('is a 44px tap target with no pill behind the mark', () => {
    const rule = css.match(/\n\.mobile-bar-btn-nice \{([^}]*)\}/)[1];
    expect(rule).toMatch(/width:44px/);
    expect(rule).toMatch(/height:44px/);
    expect(rule).not.toMatch(/background:/);
  });

  it('gives way to the sidebar\'s close button, an X on a phone', () => {
    const close = button('app-sidebar-toggle');
    expect(icons(close)).toEqual(['#icon-collapse', '#icon-x']);
    expect(close).toContain('aria-label="Close sidebar"');
    // Desktop and tablet: the sidebar icon. The X only under 768px.
    expect(css).toMatch(/\n#app-sidebar-toggle \.side-close-x \{ display:none; \}/);
    const phone = css.slice(css.indexOf('#app-sidebar-toggle .side-close-x { display:none; }'));
    const block = phone.slice(phone.indexOf('@media (max-width:768px) {'), phone.indexOf('.app-mobile-bar { display:flex; }'));
    expect(block).toContain('#app-sidebar-toggle .side-close-panel { display:none; }');
    expect(block).toContain('#app-sidebar-toggle .side-close-x { display:block; }');
    // The mark hides while the drawer is open.
    expect(css).toContain('.app-sidebar.open ~ .app-mobile-bar #mobile-sidebar-toggle { visibility:hidden; }');
  });
});

// Escape, and Android's Back, which asks with the same key: what closes says
// so, or Back would close it and leave the page as well.
describe('Escape in the sidebar and the account menu', () => {
  const src = readFileSync(resolve(__dirname, '..', 'nice.js'), 'utf-8');
  const run = (from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));

  it('is taken by the open sidebar', () => {
    const part = run("if (e.key !== 'Escape' || !_isMobile() || !sidebar.classList.contains('open')", "if (!inside) mobileToggle.focus();");
    expect(part).toContain("sidebar.classList.remove('open');");
    expect(part).toContain('e.preventDefault();');
  });

  it('is taken by the open account menu', () => {
    expect(src).toContain("if (e.key === 'Escape' && popover.classList.contains('open')) { e.preventDefault(); setMenu(false); moreBtn.focus(); }");
  });
});
