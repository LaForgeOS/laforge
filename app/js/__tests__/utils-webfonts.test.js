/**
 * Utils.useWebFonts. Pinned here: the page lists the themes' web fonts as a
 * print stylesheet, so its first paint never waits for Google Fonts, and the
 * app switches the sheet to every screen once it has arrived.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { installViewMocks } from './helpers/view-harness.js';

installViewMocks();

const here = dirname(fileURLToPath(import.meta.url));

const addLink = (sheet) => {
  const link = document.createElement('link');
  link.id = 'web-fonts';
  link.rel = 'stylesheet';
  link.media = 'print';
  if (sheet) Object.defineProperty(link, 'sheet', { value: {}, configurable: true });
  document.head.appendChild(link);
  return link;
};

afterEach(() => { document.getElementById('web-fonts')?.remove(); });

describe('Utils.useWebFonts', () => {
  it('waits for the sheet to arrive before using it', () => {
    const link = addLink(false);
    Utils.useWebFonts();
    expect(link.media).toBe('print');
    link.dispatchEvent(new Event('load'));
    expect(link.media).toBe('all');
  });

  it('uses a sheet that arrived before the app started at once', () => {
    const link = addLink(true);
    Utils.useWebFonts();
    expect(link.media).toBe('all');
  });

  it('leaves a sheet that never arrives print-only', () => {
    const link = addLink(false);
    Utils.useWebFonts();
    link.dispatchEvent(new Event('error'));
    expect(link.media).toBe('print');
  });

  it('does nothing on a page without the fonts', () => {
    expect(() => Utils.useWebFonts()).not.toThrow();
  });
});

describe('the app page', () => {
  it('lists Google Fonts so it does not hold up the first paint', () => {
    const html = readFileSync(resolve(here, '../../index.html'), 'utf-8');
    const links = html.match(/<link[^>]*fonts\.googleapis\.com\/css2[^>]*>/g) || [];
    expect(links).toHaveLength(1);
    expect(links[0]).toContain('id="web-fonts"');
    expect(links[0]).toContain('media="print"');
  });
});
