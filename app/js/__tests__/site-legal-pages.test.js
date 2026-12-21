/**
 * laforgeos.com's legal pages: privacy, terms and accessibility. Each one
 * exists, says which address it is, and every page of the site links to all
 * three from its footer. The sitemap lists them. nicespaceship.ai forwards
 * /accessibility here, so that page must not go missing again.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const SITE = resolve(here, '../../../site');
const read = (name) => readFileSync(resolve(SITE, name), 'utf-8');
const LEGAL = ['privacy', 'terms', 'accessibility'];

describe('the site\'s legal pages', () => {
  it.each(LEGAL)('%s has its own page, with its own address and a main landmark', (name) => {
    const html = read(name + '.html');
    expect(html).toContain(`<link rel="canonical" href="https://laforgeos.com/${name}">`);
    expect(html).toContain('<main id="main"');
    expect(html).toContain('<a class="skip" href="#main">');
    expect(html.match(/<h1>/g)).toHaveLength(1);
  });

  it('links all three from every page with a footer', () => {
    const pages = readdirSync(SITE).filter(n => n.endsWith('.html') && read(n).includes('<footer class="foot">'));
    expect(pages.length).toBeGreaterThanOrEqual(5);
    for (const page of pages) {
      const foot = read(page).split('<footer class="foot">')[1];
      for (const name of LEGAL) expect(foot, `${page} links /${name}`).toContain(`href="/${name}"`);
    }
  });

  it.each(LEGAL)('%s gets the site pages\' content security policy', (name) => {
    const headers = readFileSync(resolve(SITE, '../_headers'), 'utf-8');
    const block = headers.split(/\n(?=\S)/).find(b => b.startsWith(`/${name}\n`));
    expect(block, `_headers has a /${name} block`).toBeTruthy();
    expect(block).toContain("Content-Security-Policy: default-src 'none';");
    expect(block).toContain("frame-ancestors 'none'");
  });

  it('lists all three in the sitemap', () => {
    const map = read('sitemap.xml');
    for (const name of LEGAL) expect(map).toContain(`<loc>https://laforgeos.com/${name}</loc>`);
  });

  it('gives a way to report a barrier', () => {
    const html = read('accessibility.html');
    expect(html).toContain('href="mailto:hello@laforgeos.com"');
    expect(html).toContain('href="https://github.com/LaForgeOS/laforge/issues"');
  });
});
