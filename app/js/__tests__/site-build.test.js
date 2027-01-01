// @vitest-environment node
/**
 * The site's styles ship without their comments and spaces (scripts/
 * build-site.js): the browser draws nothing before it has read them, and
 * written out they were most of the wait for a first visit on a slow line.
 * Pinned here: nothing in them is lost or changed on the way.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'fs';
import { createRequire } from 'module';
import { join } from 'path';

const root = join(__dirname, '../../..');
const { slim, tagPictures } = createRequire(import.meta.url)('../../../scripts/build.js');
const bare = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
// Each custom property (--name: value), whatever its spacing: 0.5 is .5, and 'Inter' is "Inter".
const own = (css) => [...bare(css).matchAll(/(?<=[{;]\s*)(--[\w-]+)\s*:([^;{}]*)/g)].map(([, name, value]) => name + ':' + value.replace(/\s+/g, '').replace(/"/g, "'").replace(/(?<![\d.])0+(?=\.\d)/g, ''));
const count = (css, what) => (bare(css).match(what) || []).length;

describe.each(['app/css/app.css', 'public/css/theme.css', 'site/style.css', 'site/theme-cores.css'])('%s as it ships', (file) => {
  const text = readFileSync(join(root, file), 'utf8');
  const out = slim(text, 'css');

  it('has no comments left, and is much smaller', () => {
    expect(out).not.toContain('/*');
    expect(out.length).toBeLessThan(text.length * .8);
  });

  it("keeps every theme's own values as written, and its rules for screens and settings", () => {
    expect(new Set(own(out))).toEqual(new Set(own(text)));
    expect(count(out, /@keyframes/g)).toBe(count(text, /@keyframes/g));
    expect(new Set(out.match(/@media[^{]*/g)).size).toBe(new Set((slim(bare(text), 'css').match(/@media[^{]*/g))).size);
  });
});

// Cloudflare drops a rule that sends a whole folder to an index page, as a
// loop. One it kept would answer for the scripts and styles in there too.
it('the site has no address rule its host would drop', () => {
  const file = join(root, '_redirects');
  const rules = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(l => l.trim() && !l.startsWith('#')) : [];
  expect(rules.filter(l => /^\S*\/\*\s+\S*\/index(\.html)?(\s|$)/.test(l))).toEqual([]);
});

it('the page asks for styles the build slims, and for no others', () => {
  const page = readFileSync(join(root, 'app/index.html'), 'utf8');
  const sheets = [...page.matchAll(/<link rel="stylesheet" href="(\.[^"?]+)/g)].map(m => join('app', m[1]));
  const build = readFileSync(join(root, 'scripts/build-site.js'), 'utf8');
  expect(sheets.length).toBeGreaterThan(1);
  for (const s of sheets) expect(build).toContain(`'${s}'`);
});

// The logo and the shared-link picture changed once under their old
// addresses, and the new pages went on showing the old logo.
describe('a picture that changes gets a new address', () => {
  const tagged = (text) => tagPictures(text, (file) => 'of-' + file.split('/').pop());

  it('in a page, a style and a script, short or in full', () => {
    expect(tagged('<img src="/assets/logo.png" alt="">')).toBe('<img src="/assets/logo.png?v=of-logo.png" alt="">');
    expect(tagged('content="https://laforgeos.com/assets/share.png">')).toBe('content="https://laforgeos.com/assets/share.png?v=of-share.png">');
    expect(tagged('a{background:url(/assets/logos.svg) 0 0}')).toBe('a{background:url(/assets/logos.svg?v=of-logos.svg) 0 0}');
    expect(tagged("sheet.src = '/assets/logos.svg';")).toBe("sheet.src = '/assets/logos.svg?v=of-logos.svg';");
  });

  it('but not a font, a picture that has a tag, or one on another site', () => {
    for (const same of ['href="/assets/fonts/mona-sans.woff2"', 'src="/assets/logo.png?v=1"', 'src="https://example.com/assets/logo.png"']) expect(tagged(same)).toBe(same);
  });

  it('wherever the site names one, and each is there', () => {
    const site = readdirSync(join(root, 'site')).filter(f => /\.(html|css|js)$/.test(f)).map(f => 'site/' + f);
    const seen = new Set();
    for (const f of [...site, 'app/index.html']) {
      const out = tagPictures(readFileSync(join(root, f), 'utf8'), (file) => { seen.add(file); return 'tag'; });
      expect(out.match(/\/assets\/[\w./-]+\.(svg|png|jpg|webp)(?!\?v=)\b/g), f).toBeNull();
    }
    for (const file of seen) expect(existsSync(join(root, 'site', file)) || existsSync(join(root, file)), file).toBe(true);
    expect([...seen]).toEqual(expect.arrayContaining(['assets/LaForge-wordmark-white.svg', 'assets/LaForge-mark-white.svg', 'assets/laforge-share.png', 'assets/app-logos-2.svg']));
  });

  it('and the build does it', () => {
    expect(readFileSync(join(root, 'scripts/build-site.js'), 'utf8')).toMatch(/tagPictures\(readFileSync\(/);
  });
});
