/**
 * What laforgeos.com's pages say in common: the menu, which each page
 * carries as its own copy, the prices in it, what a copy you run yourself
 * can do, and what a shared link shows.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, '../../..');
const SITE = resolve(ROOT, 'site');
const read = (name) => readFileSync(resolve(SITE, name), 'utf-8');
const doc = (html) => new DOMParser().parseFromString(html, 'text/html');
const words = (el) => el.textContent.replace(/\s+/g, ' ').trim();
const PAGES = ['index', 'download', 'open-source', 'accessibility', 'privacy', 'terms'];

/** The app's own lists of models, for what the site says about them. */
const load = (file, name) => (0, eval)('(() => { ' + readFileSync(resolve(ROOT, 'app/js/lib', file), 'utf-8') + `\nreturn ${name}; })()`);

describe('the LaForge artwork', () => {
  it.each(PAGES)('uses the wordmark for home and the compact mark in the footer on %s', page => {
    const html = doc(read(page + '.html'));
    const brand = html.querySelector('a.brand[href="/"][aria-label="LaForge home"] img');
    expect(brand.getAttribute('src')).toBe('/assets/LaForge-wordmark-white.svg');
    expect(brand.alt).toBe('LaForge');
    const cube = html.querySelector('.foot-base img');
    expect(cube.getAttribute('src')).toBe('/assets/LaForge-mark-white.svg');
    expect(cube.alt).toBe('');
  });

  it('keeps the Office preview and the flight aligned with the framed cube', () => {
    const paths = (svg) => [...svg.querySelectorAll('path')].map(p => p.getAttribute('d'));
    const original = paths(doc(read('assets/LaForge-mark-white.svg')));
    expect(paths(doc(read('index.html')).querySelector('#icon-laforge'))).toEqual(original);
    const contours = original.flatMap(d => d.match(/M[^Z]+/g)).map(part =>
      part.slice(1).split('L').map(pair => pair.split(' ').map(Number)));
    const flight = read('flight.js');
    const mark = JSON.parse(flight.match(/const MARK = ([^;]+);/)[1]);
    expect(mark).toEqual(contours);
    const contains = (0, eval)('(() => { ' + flight.slice(flight.indexOf('const MARK ='), flight.indexOf('const orbit =')) + 'return inMark; })()');
    expect(contains(82, 0)).toBe(true);  // Frame
    expect(contains(72, 0)).toBe(false); // Inner gap
    expect(contains(60, 0)).toBe(true);  // Glyph
    expect(contains(0, 40)).toBe(false);
  });
});

describe('the menu', () => {
  it('is the same on every page', () => {
    const [first, ...rest] = PAGES.map(p => doc(read(p + '.html')).querySelector('#menu'));
    for (const menu of rest) expect(menu.outerHTML.replace(/ aria-current="page"/g, '')).toBe(first.outerHTML.replace(/ aria-current="page"/g, ''));
  });

  it('leaves no word alone on a last line, at any width', () => {
    expect(read('style.css')).toMatch(/^\.panel \{[^}]*text-wrap: balance/m);
    for (const p of PAGES) expect(read(p + '.html')).toContain('A free AI&nbsp;workspace.');
  });

  it('promises free calls on the models that are free, and names the companies of the paid ones apart', () => {
    const { MODELS } = load('token-config.js', 'TokenConfig');
    const { MODEL_CATALOG: catalog, PROVIDER_COLORS } = load('model-catalog.js', 'ModelCatalog');
    const hosted = [...doc(read('index.html')).querySelectorAll('#panel-models .panel-col')].find(c => /Hosted by us/.test(c.textContent));
    const items = [...hosted.querySelectorAll('li')].map(words);
    const free = items.filter(t => /free/i.test(t));
    const paid = items.filter(t => !/free/i.test(t)).join(' ');
    expect(free).toHaveLength(1);
    for (const m of catalog.filter(x => MODELS[x.id])) {
      const company = m.provider.replace(/ AI$/, '');
      if (MODELS[m.id].tier === 'free') expect(free[0], m.name).toContain(/Flash-Lite|Gemma/.exec(m.name)[0]);
      else { expect(paid, m.name).toContain(company); expect(free[0], m.name).not.toContain(company); }
    }
    // And none whose last model was taken out.
    const here = new Set(catalog.filter(x => MODELS[x.id]).map(m => m.provider));
    for (const gone of Object.keys(PROVIDER_COLORS).filter(c => !here.has(c))) expect(paid).not.toContain(gone);
  });
});

describe('what the pages promise', () => {
  it('a copy of your own is the desktop app, with your own models: the web app needs the live service', () => {
    for (const p of PAGES) expect(words(doc(read(p + '.html')).querySelector('#panel-open .panel-lead'))).toContain('Run your own copy of the desktop app with your own models');
    expect(words(doc(read('index.html')).querySelector('#open'))).toContain('Run your own copy of the desktop app with your own models');
    expect(words(doc(read('open-source.html')).querySelector('#main'))).toContain('Run your own copy of the desktop app, change it and keep it.');
  });

  it('says that you pay for what you use, not for tokens alone: a web search has its own fee', () => {
    for (const p of PAGES) expect(words(doc(read(p + '.html')).body)).not.toMatch(/only for the tokens/i);
  });

  it('names every company a message can go to on the privacy page', () => {
    const { MODELS } = load('token-config.js', 'TokenConfig');
    const { MODEL_CATALOG: catalog, PROVIDER_COLORS } = load('model-catalog.js', 'ModelCatalog');
    const main = words(doc(read('privacy.html')).querySelector('#main'));
    const goes = /goes through our server to that model's provider: ([^.]*)\./.exec(main)[1];
    const hosted = catalog.filter(m => MODELS[m.id]);
    for (const m of hosted) expect(goes, m.name).toContain(m.provider);
    for (const gone of Object.keys(PROVIDER_COLORS).filter(c => !hosted.some(m => m.provider === c))) expect(goes).not.toContain(gone);
  });

  it('says on the privacy page which themes\' voices the device makes', () => {
    const app = readFileSync(resolve(ROOT, 'app/js/nice.js'), 'utf-8');
    const made = [...app.matchAll(/voice:\{ provider:'phonon'[^}]*?label:'(\w+)'/g)].map(m => m[1]);
    expect([...new Set(made)]).toEqual(['NICE', 'Delamain']); // Delamain speaks in Cyberpunk
    const main = words(doc(read('privacy.html')).querySelector('#main'));
    expect(main).toContain("in NICE's own voice or Cyberpunk's, your device makes the audio");
    expect(main).toContain("Your device makes NICE's own voice and Cyberpunk's:");
  });

  it('counts the free limit in the terms as the server does, and names Code\'s modes as the app does', () => {
    const main = words(doc(read('terms.html')).querySelector('#main'));
    expect(main).toContain('free for up to 100 model calls a day');
    expect(main).toContain('a small fee for each web search');
    const code = readFileSync(resolve(ROOT, 'app/js/views/code.js'), 'utf-8');
    for (const mode of ['Accept edits', 'Full access']) { expect(code).toContain(`'${mode}'`); expect(main).toContain(mode); }
  });

  it('says which systems the desktop app runs on', () => {
    const main = words(doc(read('download.html')).querySelector('#main'));
    expect(main).toMatch(/Works on macOS \d+ \w+ and later\./);
    expect(main).toMatch(/Works on Windows 10 and later\./);
  });
});

/** A page with its menu at work, in a phone's narrow window unless asked. */
const onPage = (wide) => {
  document.documentElement.innerHTML = '<head></head><body></body>';
  document.body.innerHTML = doc(read('download.html')).body.innerHTML;
  window.matchMedia = vi.fn(() => ({ matches: wide === true, addEventListener: vi.fn(), addListener: vi.fn() }));
  (0, eval)(read('site.js'));
};

describe('the open menu on a phone', () => {
  beforeEach(onPage);
  const page = () => ['.skip', '#main', '.foot'].map(q => document.querySelector(q));

  it('takes the page behind it out of reach, and gives it back when it closes', () => {
    const toggle = document.querySelector('.menu-toggle');
    toggle.click();
    expect(page().map(e => e.inert)).toEqual([true, true, true]);
    // Opened with a key: in the menu at once, as the button comes after it
    // and the next Tab would leave the page.
    expect(document.activeElement).toBe(document.querySelector('.menu-trigger'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(page().map(e => e.inert)).toEqual([false, false, false]);
    expect(document.activeElement).toBe(toggle);
    // Opened with a finger, nothing gets a ring around it.
    toggle.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(document.activeElement).toBe(toggle);
  });

  it('gives it back before a link in the menu goes to a place on the page', () => {
    document.querySelector('.menu-toggle').click();
    let seen;
    document.addEventListener('click', (e) => { seen = page().map(x => x.inert); e.preventDefault(); }, { once: true });
    document.querySelector('.panel a[href="/download"]').click();
    expect(seen).toEqual([false, false, false]);
  });

  it('keeps the name you press where it is', () => {
    const item = document.querySelectorAll('.menu-item')[1];
    let list;
    // Moved while every list is shut, the menu is short, and the browser
    // cuts its place in it.
    Object.defineProperty(item.querySelector('.panel'), 'scrollTop', { set: () => { list = item.classList.contains('open'); } });
    item.querySelector('.menu-trigger').click();
    expect(list).toBe(true);
  });

  it('scrolls along when a list closes above the name you press', () => {
    const [first, second] = document.querySelectorAll('.menu-item');
    const sheet = document.querySelector('.menu'), name = second.querySelector('.menu-trigger');
    first.querySelector('.menu-trigger').click();
    // The open list is 532px high, and the name would leave at the top.
    name.getBoundingClientRect = () => ({ top: (first.classList.contains('open') ? 665 : 133) - sheet.scrollTop });
    sheet.scrollTop = 160;
    name.click();
    expect(second.classList.contains('open')).toBe(true);
    expect(name.getBoundingClientRect().top).toBe(505);
  });
});

describe('an open menu, once the Tab key moves on past it', () => {
  const past = (wide) => {
    onPage(wide);
    const [first, second] = document.querySelectorAll('.menu-item');
    first.querySelector('.menu-trigger').click();
    [...first.querySelectorAll('.panel a')].pop().focus();
    expect(first.classList.contains('open')).toBe(true);
    second.querySelector('.menu-trigger').focus();
    return first;
  };

  it('closes on a wide screen, where it would lie over what comes next', () => {
    const item = past(true);
    expect(item.classList.contains('open')).toBe(false);
    expect(item.querySelector('.menu-trigger').getAttribute('aria-expanded')).toBe('false');
  });

  it('takes the Tab key no more while it fades, and does again once it is open', () => {
    const item = past(true), links = item.querySelector('.panel-in');
    expect(links.inert).toBe(true);
    // The second press of a double click still lands on it, and not on the page behind.
    expect(item.querySelector('.panel').inert).toBeFalsy();
    item.querySelector('.menu-trigger').click();
    expect(links.inert).toBe(false);
  });

  it('stays open on a phone, where the lists stand one below the other', () => {
    expect(past().classList.contains('open')).toBe(true);
  });
});

describe('an open menu, when a tablet is turned upright', () => {
  it('closes, or its list would lie unseen over the page and take its presses', () => {
    onPage(true);
    const item = document.querySelector('.menu-item');
    item.querySelector('.menu-trigger').click();
    expect(item.classList.contains('open')).toBe(true);
    window.matchMedia.mock.results.forEach(({ value: query }) => {
      query.matches = false;
      query.addEventListener.mock.calls.forEach(([, turned]) => turned());
    });
    expect(item.classList.contains('open')).toBe(false);
  });
});

describe('an open menu in a low window', () => {
  const open = (sizes) => {
    const item = document.querySelectorAll('.menu-item')[1], panel = item.querySelector('.panel'), name = item.querySelector('.menu-trigger');
    Object.defineProperties(panel, { scrollHeight: { value: sizes[0] }, clientHeight: { value: sizes[1] } });
    name.click();
    return { panel, name };
  };
  beforeEach(onPage);

  it('starts at its top every time', () => {
    const { panel, name } = open([432, 356]);
    panel.scrollTop = 76;
    name.click();
    name.click();
    expect(panel.scrollTop).toBe(0);
  });

  it('is no stop of its own for the Tab key, which Firefox makes of what scrolls', () => {
    expect(open([432, 356]).panel.getAttribute('tabindex')).toBe('-1');
    onPage();
    expect(open([365, 365]).panel.hasAttribute('tabindex')).toBe(false);
  });
});

describe('a link that someone shares', () => {
  const size = (file) => { const b = readFileSync(file); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  const PAGE = { '/': 'index.html', '/download': 'download.html', '/open-source': 'open-source.html', '/app/': '../app/index.html' };

  it.each(Object.keys(PAGE))('%s has a title, a line and a wide picture of the size it says', (path) => {
    const head = doc(read(PAGE[path])).head;
    const get = (k) => (head.querySelector(`meta[property="${k}"], meta[name="${k}"]`) || { content: '' }).content;
    expect(get('og:title')).not.toBe('');
    expect(get('og:description')).not.toBe('');
    expect(get('og:url')).toBe('https://laforgeos.com' + path);
    expect(get('twitter:card')).toBe('summary_large_image');
    const picture = get('og:image');
    expect(picture).toMatch(/^https:\/\/laforgeos\.com\/assets\/[\w-]+\.png$/);
    expect(size(resolve(SITE, picture.replace('https://laforgeos.com/', '')))).toEqual([1200, 630]);
    expect([get('og:image:width'), get('og:image:height')]).toEqual(['1200', '630']);
    expect(get('og:image:alt')).not.toBe('');
  });
});
