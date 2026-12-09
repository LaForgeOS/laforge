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
