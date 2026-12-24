/**
 * ReactorMaker: a model draws a reactor from a description. What it writes
 * is read as anything typed on the Code side is, sent back to be put right
 * twice at most, and given to nobody while something is wrong with it.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
['lib/font.js', 'lib/theme-code.js', 'lib/custom-themes.js', 'nice.js', 'lib/token-config.js', 'lib/reactor-maker.js'].forEach(loadModule);

const GOOD = '<svg viewBox="0 0 400 400"><circle class="speaking-voice" cx="200" cy="200" r="90" fill="#3377ff"/></svg>';
const BAD = '<svg viewBox="0 0 400 400">\n<filter id="f"/>\n<circle r="9"/></svg>';
const colors = { bg: '#0a0a0a', accent: '#fafafa', text: '#fafafa', panel: '#141414', link: '#6cb2ff' };
let replies, sent, made;
const ask = (more) => ReactorMaker.make({ words: 'a blue jellyfish', colors, model: 'claude-5-5-haiku', ...more });
const says = (text, micros = 1000) => ({ text, done: true, calls: [{ model: 'm', cost: { micros } }] });

beforeEach(() => {
  sent = [];
  globalThis.AgentExecutor = { converse: vi.fn((bp, opts) => { made = { bp, opts }; return { send: async (m) => { sent.push(m); const r = replies.shift(); return typeof r === 'function' ? r() : r; } }; }) };
});

describe('ReactorMaker', () => {
  it('gives the drawing alone, whatever is written round it', async () => {
    replies = [says('Here it is:\n```svg\n' + GOOD + '\n```\nEnjoy!')];
    expect(await ask()).toEqual({ drawing: GOOD + '\n', micros: 1000, downgraded: false, calls: 1 });
    expect(sent[0]).toContain('a blue jellyfish');
    expect(made.bp.config.llm_engine).toBe('claude-5-5-haiku');
    expect(made.opts.tools).toEqual([]);
  });

  it('sends what is wrong back with its lines, and adds up what it cost', async () => {
    replies = [says(BAD), says(GOOD, 500)];
    const steps = [];
    expect(await ask({ onStep: (s) => steps.push(s) })).toMatchObject({ drawing: GOOD + '\n', micros: 1500, calls: 2 });
    expect(sent[1]).toContain("Line 2: <filter> can't be used.");
    expect(sent[1]).toContain('<filter id="f"/>');
    expect(steps.at(-1).fixing).toBe(true);
  });

  it('gives up after three, and gives no drawing', async () => {
    replies = [says(BAD), says(BAD), says(BAD), says(GOOD)];
    const got = await ask();
    expect(got.drawing).toBeUndefined();
    expect(got.failed).toContain('<filter>');
    expect([sent.length, got.micros]).toEqual([3, 3000]);
  });

  it.each([
    ['no drawing', 'I cannot do that.', 'no <svg>'],
    ['one cut off', '<svg><circle r="5"/><g>', 'cut off'],
    ['one too long', `<svg><!--${'x'.repeat(24000)}--><circle r="5"/></svg>`, 'characters long'],
    ['a gradient that is not there', '<svg><circle r="5" fill="url(#sea)"/></svg>', 'the id sea'],
    ['a script', '<svg><script>alert(1)</script><circle r="5"/></svg>', '<script>'],
    ['bars moved as a group', '<svg><g class="voice-bar"><rect width="5" height="9"/></g></svg>', 'on each <rect> itself'],
    ['a body that is there in one state alone', '<svg><g class="idle breathe"><circle r="5"/><circle r="6"/><circle r="7"/><circle r="8"/></g><circle class="listening" r="2"/></svg>', '1 of 4 shapes are there while listening'],
    ['a body that breathes in one state alone', '<svg><g class="turn"><circle r="1"/><circle r="2"/><circle r="3"/></g><g class="idle breathe"><circle r="90"/></g></svg>', 'Write breathe alone, or idle-breathe.'],
    ['an address', '<svg><circle r="5" fill="url(https://x.test/a)"/></svg>', "can't be used for fill"],
  ])('keeps nothing that has %s', (_, text, why) => {
    expect(ReactorMaker.check(ReactorMaker.take(text)).map(e => e.text).join()).toContain(why);
  });

  it('takes one with a part that changes with the state', () => {
    expect(ReactorMaker.check('<svg><circle r="9"/><circle r="8"/><path class="idle thinking speaking" d="M0 0h9"/><g class="listening"><circle r="2"/></g></svg>\n')).toEqual([]);
  });

  it('changes the drawing it is given', async () => {
    replies = [says(GOOD)];
    await ask({ words: 'more gold', from: '<svg><circle r="7"/></svg>' });
    expect(sent[0]).toContain('<circle r="7"/>');
    expect(sent[0]).toContain('Change it as asked, and keep the rest as it is: more gold');
  });

  it('says when it was stopped, failed, or drawn by a free model', async () => {
    let stop = false;
    replies = [() => { stop = true; return { stopped: true, text: '', calls: [{ cost: { micros: 70 } }] }; }];
    expect(await ask({ shouldStop: () => stop })).toMatchObject({ stopped: true, micros: 70 });
    replies = [{ error: true, text: 'Error: Not enough credit.' }];
    expect(await ask()).toMatchObject({ error: 'Not enough credit.' });
    replies = [() => { throw new Error('Failed to fetch'); }];
    expect(await ask()).toMatchObject({ error: 'Failed to fetch' });
    replies = [{ text: GOOD, done: true, calls: [{ downgraded: true }] }];
    expect(await ask()).toMatchObject({ downgraded: true, micros: 0 });
  });

  it('tells the model every movement, pace, state and shape there is, and has an example that passes', () => {
    const { MOVES, PACES, WHENS, SHAPES, START } = ThemeCode, said = ReactorMaker._system();
    [...Object.keys(MOVES), ...Object.keys(PACES), ...Object.keys(WHENS)].forEach(k => expect(said).toMatch(new RegExp(`(^|[ -])${k}\\b`, 'm')));
    Object.keys(SHAPES).forEach(k => expect(said).toContain('<' + k));
    expect(ReactorMaker.check(START.drawing)).toEqual([]);
  });

  it('has a price before it is made, and none on a free model', () => {
    expect(ReactorMaker.estimate('gemini-2-5-flash')).toBe(0);
    const n = ReactorMaker.estimate('claude-5-5-haiku');
    expect(n).toBeGreaterThan(0);
    expect(ReactorMaker.estimate('claude-5-5-haiku', 'x'.repeat(9000))).toBeGreaterThan(n);
  });
});
