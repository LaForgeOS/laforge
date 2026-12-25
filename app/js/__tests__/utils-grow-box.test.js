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
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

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
});
