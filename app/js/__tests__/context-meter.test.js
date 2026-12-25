/**
 * ContextMeter: how full a model's context window the next message would be,
 * for the ring beside the NICE chat's model menu. setup.js loads it.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';

const WINDOW = 400000;
const withWindow = (n = WINDOW) => vi.spyOn(ModelCatalog, 'getById').mockImplementation((id) => (id === 'm' || id === 'other' ? { id, context: n } : null));
afterEach(() => vi.restoreAllMocks());

const draft = (text) => ({ role: 'user', content: [{ type: 'text', text }] });

describe('ContextMeter.measure', () => {
  it('estimates the whole conversation at about four characters a token before any reply reported its input', () => {
    withWindow();
    const history = [{ role: 'user', content: 'a'.repeat(4000) }, { role: 'assistant', content: 'b'.repeat(4000) }];
    const m = ContextMeter.measure({ model: 'm', history, draft: draft('c'.repeat(400)) });
    expect(m.exact).toBe(false);
    expect(m.used).toBe(2100);
    expect(m.window).toBe(WINDOW);
    expect(m.ratio).toBeCloseTo(2100 / WINDOW);
  });

  it('counts images and files by the same rule the price uses', () => {
    withWindow();
    const m = ContextMeter.measure({ model: 'm', draft: { role: 'user', content: [{ type: 'text', text: 'x'.repeat(40) }, { type: 'image_url', image_url: { url: '' } }] } });
    expect(m.used).toBe(TokenConfig.estimateInputTokens([{ role: 'user', content: [{ type: 'text', text: 'x'.repeat(40) }, { type: 'image_url', image_url: { url: '' } }] }]));
  });

  it("starts from the provider's own count of the last reply's input, plus that reply and the draft", () => {
    withWindow();
    const reported = { inputTokens: 300000, model: 'm', after: [{ role: 'assistant', content: 'b'.repeat(4000) }] };
    const m = ContextMeter.measure({ model: 'm', history: [{ role: 'user', content: 'ignored when reported' }], reported, draft: draft('c'.repeat(400)) });
    expect(m.exact).toBe(true);
    expect(m.used).toBe(300000 + 1000 + 100);
  });

  it("estimates instead when the reported count was another model's", () => {
    withWindow();
    const history = [{ role: 'user', content: 'a'.repeat(400) }];
    const m = ContextMeter.measure({ model: 'm', history, reported: { inputTokens: 300000, model: 'other', after: [] } });
    expect(m.exact).toBe(false);
    expect(m.used).toBe(100);
  });

  it('has no meter for a model whose window is unknown (an own-key model)', () => {
    withWindow();
    expect(ContextMeter.measure({ model: 'nope' })).toBeNull();
    expect(ContextMeter.windowFor('byo:openai:gpt-6-luna')).toBe(0);
  });
});

describe('ContextMeter levels and words', () => {
  it('turns busy past 80% and stop past 95%', () => {
    expect(ContextMeter.level(0.79)).toBe('ok');
    expect(ContextMeter.level(0.8)).toBe('busy');
    expect(ContextMeter.level(0.949)).toBe('busy');
    expect(ContextMeter.level(0.95)).toBe('stop');
    expect(ContextMeter.level(1.3)).toBe('stop');
  });

  it("says how full in the model's text tokens, and marks an estimate", () => {
    expect(ContextMeter.label({ used: 375000, window: 475000, ratio: 375000 / 475000, exact: true })).toBe('Context 79% full · 375k of 475k tokens');
    expect(ContextMeter.label({ used: 1200, window: 1048576, ratio: 1200 / 1048576, exact: false })).toBe('Context under 1% full · about 1.2k of 1.05M tokens');
  });

  it('says when older messages are left out', () => {
    withWindow();
    const m = ContextMeter.measure({ model: 'm', draft: draft('c'.repeat(400)), left: true });
    expect(ContextMeter.label(m)).toBe('Context under 1% full, older messages left out \u00b7 about 100 of 400k tokens');
  });

  it('shortens counts', () => {
    expect([999, 1234, 12345, 375000, 1000000, 1048576, 10000000].map(ContextMeter.short)).toEqual(['999', '1.2k', '12k', '375k', '1M', '1.05M', '10M']);
  });

  it('draws a focusable ring whose label starts with its words, with a dot only past 80%', () => {
    const box = document.createElement('div');
    box.innerHTML = ContextMeter.html({ used: 90, window: 100, ratio: 0.9, exact: true });
    const b = box.querySelector('button.nc-ctx');
    expect(b.classList.contains('is-busy')).toBe(true);
    expect(b.querySelector('.nc-ctx-text').textContent).toBe('Context 90% full');
    expect(b.getAttribute('aria-label')).toBe('Context 90% full · 90 of 100 tokens');
    expect(box.querySelector('.nc-ctx-dot')).not.toBeNull();
    box.innerHTML = ContextMeter.html({ used: 10, window: 100, ratio: 0.1, exact: true });
    expect(box.querySelector('.nc-ctx-dot')).toBeNull();
    expect(ContextMeter.html(null)).toBe('');
  });
});

describe('the catalog windows', () => {
  it("gives every model a window but Nemotron, whose hosted one NVIDIA doesn't state", () => {
    const missing = ModelCatalog.MODEL_CATALOG.filter(m => !(m.context > 0)).map(m => m.id);
    expect(missing).toEqual(['nemotron-3-super']);
    expect(ContextMeter.windowFor('gpt-5-mini')).toBe(922000);
    expect(ContextMeter.windowFor('claude-4-7-opus')).toBe(1000000);
  });
});
