import { describe, it, expect, afterEach } from 'vitest';

// Load StripeConfig as a global
const { readFileSync } = await import('fs');
const { resolve, dirname } = await import('path');
const { fileURLToPath } = await import('url');
const __dir = dirname(fileURLToPath(import.meta.url));
let code = readFileSync(resolve(__dir, '../lib/stripe-config.js'), 'utf-8');
code = code.replace(/^const (\w+)\s*=/gm, 'globalThis.$1 =');
eval(code);

describe('StripeConfig.activeMode', () => {
  // setup.js's global beforeEach resets State + clears localStorage; only
  // window.NICE_CONFIG needs explicit cleanup (it is not reset there).
  afterEach(() => { delete window.NICE_CONFIG; });

  it('is live unless something asks for test', () => {
    expect(StripeConfig.activeMode()).toBe('live');
    window.NICE_CONFIG = { stripeMode: 'other' };
    expect(StripeConfig.activeMode()).toBe('live');
  });

  it('is test in a test build', () => {
    window.NICE_CONFIG = { stripeMode: 'test' };
    expect(StripeConfig.activeMode()).toBe('test');
  });

  it("follows an admin's own switch, and nobody else's", () => {
    localStorage.setItem('nice-stripe-mode', 'test');
    State.set('user', { is_admin: false });
    expect(StripeConfig.activeMode()).toBe('live');
    State.set('user', { is_admin: true });
    expect(StripeConfig.activeMode()).toBe('test');
  });
});
