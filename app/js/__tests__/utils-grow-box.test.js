/**
 * Utils.growBox: a text box is as tall as its words, also after its width
 * changed or its font arrived, not only while someone types in it.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

const fonts = new EventTarget();
Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
loadModule('lib/utils.js');

describe('a text box as tall as its words', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; delete fonts.load; });

  // jsdom lays nothing out: the box says how wide it is and what its words need.
  const makeBox = () => {
    const box = document.createElement('textarea'), at = { width: 300, needs: 60 };
    Object.defineProperty(box, 'offsetWidth', { get: () => at.width });
    Object.defineProperty(box, 'scrollHeight', { get: () => at.needs });
    document.body.append(box);
    return { box, at };
  };
  const watching = () => {
    const seen = [];
    vi.stubGlobal('ResizeObserver', class { constructor(fn) { this.fn = fn; } observe(el) { seen.push({ el, fire: this.fn }); } });
    vi.stubGlobal('requestAnimationFrame', (fn) => fn());
    return seen;
  };

  it('grows up to its most', () => {
    const { box, at } = makeBox();
    Utils.growBox(box, 200);
    expect(box.style.height).toBe('60px');
    at.needs = 900;
    Utils.growBox(box, 200);
    expect(box.style.height).toBe('200px');
  });

  it('is measured again when it gets narrower, and not while it is hidden', () => {
    const seen = watching(), { box, at } = makeBox();
    Utils.growBox(box, 200);
    Utils.growBox(box, 200);
    expect(seen).toHaveLength(1);
    at.needs = 39; at.width = 0;
    seen[0].fire();
    expect(box.style.height).toBe('60px');
    at.width = 240;
    seen[0].fire();
    expect(box.style.height).toBe('39px');
  });

  it('is measured again when its font arrives', () => {
    const { box, at } = makeBox(), other = makeBox();
    Utils.growBox(box, 200);
    at.needs = 85;
    fonts.dispatchEvent(new Event('loadingdone'));
    expect(box.style.height).toBe('85px');
    expect(other.box.style.height).toBe('');
  });

  // Safari sends no event for a font: a long draft lost its last line when Inter came late.
  it('asks for its font where nobody says that one arrived, and again once the page has its fonts', async () => {
    const asked = [];
    fonts.load = vi.fn((font, text) => new Promise((come, not) => { asked.push({ text, come, not }); }));
    const { box, at } = makeBox();
    box.value = 'A draft';
    Utils.growBox(box, 200);
    Utils.growBox(box, 200);
    expect(asked.map(a => a.text)).toEqual(['aA draft']);
    // Asked before the page knew any font: there was none to wait for.
    asked[0].come([]);
    await Promise.resolve();
    expect(box.style.height).toBe('60px');
    document.body.insertAdjacentHTML('beforeend', '<link id="web-fonts" rel="stylesheet" media="print">');
    Utils.useWebFonts();
    document.getElementById('web-fonts').dispatchEvent(new Event('load'));
    expect(asked).toHaveLength(2);
    at.needs = 85;
    asked[1].come([{}]);
    await Promise.resolve();
    expect(box.style.height).toBe('85px');
  });

  it('stays as it is when its font does not come', async () => {
    fonts.load = () => Promise.reject(new Error('A network error occurred.'));
    const { box, at } = makeBox();
    Utils.growBox(box, 200);
    at.needs = 85;
    await Promise.resolve(); await Promise.resolve();
    expect(box.style.height).toBe('60px');
  });
});
