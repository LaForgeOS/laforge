/**
 * CoreReactor's level (--jv-vol), which every centerpiece moves from. Pinned here:
 *   - setVol sets it at once, kept between 0 and 1,
 *   - follow eases toward a level instead of jumping: up quickly, down slowly,
 *   - follow settles on the level and then stops asking for frames,
 *   - setVol ends an easing under way,
 *   - while the user talks, no rule scales the whole centerpiece,
 *   - a clip is wired to the meter once and stays wired, since an element
 *     sent through an audio context is heard only through it,
 *   - a clip that must go straight to the speakers, or whose context is not
 *     running, is never wired: the core moves to a stand-in level instead.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { loadModule } from './helpers/view-harness.js';

loadModule('lib/core-reactor.js');

const HERE = dirname(fileURLToPath(import.meta.url));
const vol = () => Number(document.documentElement.style.getPropertyValue('--jv-vol'));
let frames, realRaf, realCancel;
const frame = () => { const run = frames; frames = []; run.forEach(f => f && f()); };

beforeEach(() => {
  frames = [];
  realRaf = globalThis.requestAnimationFrame; realCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (fn) => frames.push(fn);
  globalThis.cancelAnimationFrame = (id) => { frames[id - 1] = null; };
  CoreReactor.setVol(0);
});
afterEach(() => { globalThis.requestAnimationFrame = realRaf; globalThis.cancelAnimationFrame = realCancel; });

describe('CoreReactor level', () => {
  it('sets a level at once, between 0 and 1', () => {
    CoreReactor.setVol(0.4); expect(vol()).toBeCloseTo(0.4, 3);
    CoreReactor.setVol(7); expect(vol()).toBe(1);
    CoreReactor.setVol(-2); expect(vol()).toBe(0);
  });

  it('eases toward a level instead of jumping to it', () => {
    CoreReactor.follow(1);
    expect(vol()).toBe(0);
    frame();
    expect(vol()).toBeGreaterThan(0);
    expect(vol()).toBeLessThan(0.5);
    const first = vol();
    frame();
    expect(vol()).toBeGreaterThan(first);
  });

  it('rises faster than it falls', () => {
    CoreReactor.follow(1); frame();
    const rise = vol();
    CoreReactor.setVol(1);
    CoreReactor.follow(0); frame();
    expect(1 - vol()).toBeLessThan(rise);
  });

  it('settles on the level and stops asking for frames', () => {
    CoreReactor.follow(0.6);
    for (let i = 0; i < 200 && frames.length; i++) frame();
    expect(vol()).toBeCloseTo(0.6, 3);
    expect(frames.length).toBe(0);
  });

  it('follows a new level while still easing, without a second loop', () => {
    CoreReactor.follow(1); frame();
    CoreReactor.follow(0.2);
    expect(frames.length).toBe(1);
    for (let i = 0; i < 200 && frames.length; i++) frame();
    expect(vol()).toBeCloseTo(0.2, 3);
  });

  it('lets setVol end an easing under way', () => {
    CoreReactor.follow(1); frame();
    CoreReactor.setVol(0);
    frame();
    expect(vol()).toBe(0);
  });

  it('keeps the centerpiece its size while the user talks', () => {
    const css = readFileSync(resolve(HERE, '../../css/app.css'), 'utf-8');
    const rules = css.match(/[^{}]*\[data-jv-state="listening"\][^{}]*\.jv-pp-reactor[^{}]*\{[^}]*\}/g) || [];
    expect(rules.filter(r => /scale\(/.test(r))).toEqual([]);
  });
});

describe('CoreReactor following a clip', () => {
  let realAC, built, state;
  const clip = () => ({ currentTime: 0.5 });
  beforeEach(() => {
    realAC = window.AudioContext;
    built = { ctx: 0, wires: 0, resumes: 0 };
    state = 'running';
    window.AudioContext = class {
      constructor() { built.ctx++; this.destination = {}; }
      get state() { return state; }
      resume() { built.resumes++; return Promise.resolve(); }
      createMediaElementSource() { built.wires++; return { connect() {} }; }
      createAnalyser() { return { frequencyBinCount: 128, connect() {}, getByteFrequencyData(d) { d.fill(120); } }; }
    };
  });
  afterEach(() => { CoreReactor.detachAnalyser(); window.AudioContext = realAC; });

  it('wires a clip to the meter once, however many times it plays', () => {
    const a = clip();
    CoreReactor.attachAnalyser(a);
    expect(built.wires).toBe(1);
    expect(vol()).toBeGreaterThan(0);
    CoreReactor.detachAnalyser();
    expect(vol()).toBe(0);
    CoreReactor.attachAnalyser(a);
    expect(built.wires).toBe(1);
    expect(vol()).toBeGreaterThan(0);
  });

  it('never wires a clip that must go straight to the speakers', () => {
    const a = clip();
    CoreReactor.attachAnalyser(a, { direct: true });
    expect(built.wires).toBe(0);
    frame();
    expect(vol()).toBeGreaterThan(0);
    CoreReactor.detachAnalyser();
    expect(vol()).toBe(0);
    expect(frames.filter(Boolean)).toHaveLength(0);
  });

  it('does not send a clip into a context that is not running', () => {
    state = 'suspended';
    CoreReactor.attachAnalyser(clip());
    expect(built.wires).toBe(0);
    frame();
    expect(vol()).toBeGreaterThan(0);
  });

  it('starts its context when a tap unlocks it', () => {
    state = 'suspended';
    CoreReactor.unlock();
    expect(built.resumes).toBeGreaterThan(0);
  });
});

describe('CoreReactor in a page\'s own box', () => {
  let theme;
  beforeEach(() => {
    document.body.innerHTML = '<main class="app-main"><div id="box"></div></main>';
    theme = { id: 'one', reactor: { html: () => '<i class="one"></i>' } };
    globalThis.Theme = { current: () => theme.id, getTheme: () => theme };
    globalThis.DefaultCore = { html: () => '<i class="plain"></i>' };
  });
  afterEach(() => { delete globalThis.Theme; delete globalThis.DefaultCore; document.body.innerHTML = ''; });
  const all = () => document.querySelectorAll('.core-reactor');

  it('is the voice screen\'s own element, moved, not a second one', () => {
    const own = CoreReactor.mount();
    CoreReactor.showIn(document.getElementById('box'));
    expect(all()).toHaveLength(1);
    expect(document.getElementById('box').firstChild).toBe(own);
    expect(own.innerHTML).toBe('<i class="one"></i>');
  });

  it('has whatever the theme\'s reactor is now, and the plain core for a theme without one', () => {
    const box = document.getElementById('box');
    CoreReactor.showIn(box);
    theme = { id: 'two', reactor: { html: () => '<i class="two"></i>' } };
    CoreReactor.showIn(box);
    expect(box.querySelector('.core-reactor').innerHTML).toBe('<i class="two"></i>');
    theme = { id: 'mine' };
    CoreReactor.showIn(box);
    expect(box.querySelector('.core-reactor').innerHTML).toBe('<i class="plain"></i>');
  });

  it('goes with the page, and the voice screen gets a new one', () => {
    CoreReactor.showIn(document.getElementById('box'));
    document.getElementById('box').remove();
    CoreReactor.paint();
    expect(all()).toHaveLength(1);
    expect(all()[0].parentElement.className).toBe('app-main');
    expect(all()[0].innerHTML).toBe('<i class="one"></i>');
  });

  describe('borrowed by a window over the page', () => {
    let watching;
    beforeEach(() => {
      watching = new Set();
      globalThis.ResizeObserver = class { observe(n) { this.n = n; watching.add(n); } disconnect() { watching.delete(this.n); } };
      document.body.insertAdjacentHTML('beforeend', '<div id="win"></div>');
      for (const id of ['box', 'win']) Object.defineProperty(document.getElementById(id), 'clientWidth', { value: id === 'box' ? 500 : 200 });
      for (const id of ['box', 'win']) Object.defineProperty(document.getElementById(id), 'clientHeight', { value: 500 });
    });
    afterEach(() => { delete globalThis.ResizeObserver; });
    const at = () => all()[0].parentElement;
    const win = () => document.getElementById('win');

    it('goes back to the voice screen at its own size, in the state it is in', () => {
      const own = CoreReactor.mount();
      CoreReactor.paint();
      const back = CoreReactor.borrow(win());
      expect(at()).toBe(win());
      expect(own.style.getPropertyValue('--voice-core')).toBe('184px');
      CoreReactor.setState('speaking');
      back();
      expect(all()).toHaveLength(1);
      expect(all()[0]).toBe(own);
      expect(at().className).toBe('app-main');
      expect(own.getAttribute('style') || '').toBe('');
      expect(own.dataset.state).toBe('speaking');
      expect(own.innerHTML).toBe('<i class="one"></i>');
      expect(watching.size).toBe(0);
      CoreReactor.setState('idle');
    });

    it('goes back to the sign-in page\'s box, at that box\'s size', () => {
      const box = document.getElementById('box');
      CoreReactor.showIn(box);
      const back = CoreReactor.borrow(win());
      // The page redraws under the window: it waits its turn.
      CoreReactor.showIn(box);
      expect(at()).toBe(win());
      expect([...watching]).toEqual([win()]);
      back();
      back();
      expect(at()).toBe(box);
      expect(all()[0].style.getPropertyValue('--voice-core')).toBe('460px');
      expect([...watching]).toEqual([box]);
    });

    it('keeps the plain core when the theme changes to one without its own', () => {
      const back = CoreReactor.borrow(win());
      // Theme.set says so; the window is not redrawn as a page is.
      theme = { id: 'mine' };
      document.dispatchEvent(new CustomEvent('nice:theme-change'));
      expect(all()[0].innerHTML).toBe('<i class="plain"></i>');
      back();
      expect(all()[0].innerHTML).toBe('');
    });
  });
});
