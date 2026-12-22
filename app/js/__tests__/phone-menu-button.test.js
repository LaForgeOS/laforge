/**
 * The phone's menu: closed, the top bar shows the La Forge mark alone
 * (a plain menu icon on the sign-in page),
 * which opens the sidebar; open, the sidebar's own close button sits in the
 * mark's place, drawn as an X on a phone (the sidebar icon on desktop and
 * tablet, where the sidebar docks beside the page).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const html = readFileSync(resolve(__dirname, '..', '..', 'index.html'), 'utf-8');
const css = readFileSync(resolve(__dirname, '..', '..', 'css', 'app.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
const button = (id) => html.match(new RegExp(`<button[^>]*id="${id}"[\\s\\S]*?</button>`))[0];
const icons = (b) => [...b.matchAll(/<use href="(#[^"]+)"/g)].map(m => m[1]);

describe('the phone menu button', () => {
  it('is the La Forge mark alone, or a menu icon on the sign-in page, whose card has the mark', () => {
    const open = button('mobile-sidebar-toggle');
    expect(icons(open)).toEqual(['#icon-laforge', '#icon-collapse']);
    expect(open).toContain('aria-label="Open menu"');
    expect(css).toMatch(/\n\.mobile-bar-menu \{ display:none;/);
    const signIn = '.app-mobile-bar:has(~ .app-main .auth-wrap)';
    expect(css).toMatch(new RegExp(`${signIn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\.mobile-bar-nice-logo \\{ display:none; \\}`));
    expect(css).toMatch(new RegExp(`${signIn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\.mobile-bar-menu \\{ display:block; \\}`));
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
