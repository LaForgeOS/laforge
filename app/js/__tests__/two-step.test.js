import { describe, it, expect, beforeEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/two-step.js');

const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const jwt = (payload) => 'x.' + b64(payload) + '.y';
const VERIFIED = { id: 'f1', factor_type: 'totp', status: 'verified', created_at: '2026-12-01T00:00:00Z' };
const flush = () => new Promise((r) => setTimeout(r));

function stubMfa(overrides = {}) {
  const mfa = {
    listFactors: vi.fn(async () => ({ data: { all: [], totp: [] }, error: null })),
    enroll: vi.fn(async () => ({ data: { id: 'new', totp: { qr_code: 'data:image/svg+xml;utf-8,<svg/>', secret: 'ABC123' } }, error: null })),
    unenroll: vi.fn(async () => ({ data: {}, error: null })),
    challengeAndVerify: vi.fn(async () => ({ data: {}, error: null })),
    ...overrides,
  };
  globalThis.SB.client = { auth: { mfa } };
  return mfa;
}

const type = (v) => { const i = document.querySelector('.two-step-code'); i.value = v; };
const submit = async () => { document.querySelector('.two-step-form').dispatchEvent(new Event('submit', { cancelable: true })); await flush(); };

beforeEach(() => { document.body.innerHTML = ''; });

describe('TwoStep.needsCode', () => {
  it('is true for an aal1 session on an account with a verified authenticator', () => {
    expect(TwoStep.needsCode({ access_token: jwt({ aal: 'aal1' }), user: { factors: [VERIFIED] } })).toBe(true);
  });
  it('is false once the session is aal2', () => {
    expect(TwoStep.needsCode({ access_token: jwt({ aal: 'aal2' }), user: { factors: [VERIFIED] } })).toBe(false);
  });
  it('is false with no verified authenticator, or no session', () => {
    expect(TwoStep.needsCode({ access_token: jwt({ aal: 'aal1' }), user: { factors: [{ ...VERIFIED, status: 'unverified' }] } })).toBe(false);
    expect(TwoStep.needsCode({ access_token: jwt({ aal: 'aal1' }), user: {} })).toBe(false);
    expect(TwoStep.needsCode(null)).toBe(false);
  });
  it('asks for the code when the token cannot be read', () => {
    expect(TwoStep.needsCode({ access_token: 'garbage', user: { factors: [VERIFIED] } })).toBe(true);
  });
});

describe('TwoStep.start', () => {
  it('removes an unfinished setup before adding a new one', async () => {
    const mfa = stubMfa({ listFactors: vi.fn(async () => ({ data: { all: [{ id: 'old', factor_type: 'totp', status: 'unverified' }, VERIFIED], totp: [VERIFIED] }, error: null })) });
    const s = await TwoStep.start();
    expect(mfa.unenroll).toHaveBeenCalledTimes(1);
    expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: 'old' });
    expect(mfa.enroll).toHaveBeenCalledWith(expect.objectContaining({ factorType: 'totp', issuer: 'La Forge' }));
    expect(s).toEqual({ id: 'new', qr: expect.stringContaining('data:image'), secret: 'ABC123' });
  });
});

describe('TwoStep.openSetup', () => {
  it('turns on after one good code and tells the page', async () => {
    const mfa = stubMfa();
    const heard = vi.fn();
    document.addEventListener(TwoStep.EVENT, heard);
    await TwoStep.openSetup();
    expect(document.querySelector('.two-step-secret').textContent).toBe('ABC123');
    type('123 456');
    await submit();
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'new', code: '123456' });
    expect(document.getElementById('two-step-setup')).toBeNull();
    expect(heard).toHaveBeenCalled();
    document.removeEventListener(TwoStep.EVENT, heard);
  });

  it('rejects a code that is not 6 digits without calling Supabase', async () => {
    const mfa = stubMfa();
    await TwoStep.openSetup();
    type('12');
    await submit();
    expect(mfa.challengeAndVerify).not.toHaveBeenCalled();
    expect(document.querySelector('.two-step-error').textContent).toContain('6-digit');
  });

  it('cancelling removes the unfinished setup', async () => {
    const mfa = stubMfa();
    await TwoStep.openSetup();
    document.querySelector('[data-cancel]').click();
    expect(document.getElementById('two-step-setup')).toBeNull();
    expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: 'new' });
  });

  it('escapes the setup key', async () => {
    stubMfa({ enroll: vi.fn(async () => ({ data: { id: 'n', totp: { qr_code: 'data:x', secret: '<img src=x onerror=alert(1)>' } }, error: null })) });
    await TwoStep.openSetup();
    expect(document.querySelector('.two-step-secret img')).toBeNull();
  });
});

describe('TwoStep.ask', () => {
  const session = { access_token: jwt({ aal: 'aal1' }), user: { factors: [VERIFIED] } };

  it('resolves true once a code is accepted', async () => {
    const mfa = stubMfa();
    const p = TwoStep.ask(session);
    type('654321');
    await submit();
    await expect(p).resolves.toBe(true);
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'f1', code: '654321' });
  });

  it('keeps the dialog open and says why when a code is wrong', async () => {
    stubMfa({ challengeAndVerify: vi.fn(async () => ({ data: null, error: new Error('Invalid TOTP code entered') })) });
    const p = TwoStep.ask(session);
    type('000000');
    await submit();
    expect(document.getElementById('two-step-ask')).toBeTruthy();
    expect(document.querySelector('.two-step-error').textContent).toBe('Invalid TOTP code entered');
    document.querySelector('[data-signout]').click();
    await expect(p).resolves.toBe(false);
  });

  it('gives a second caller the same answer instead of signing out', async () => {
    stubMfa();
    const a = TwoStep.ask(session);
    const b = TwoStep.ask(session);
    expect(b).toBe(a);
    expect(document.querySelectorAll('#two-step-ask')).toHaveLength(1);
    type('111111');
    await submit();
    await expect(b).resolves.toBe(true);
  });

  it('resolves false with no authenticator to ask for', async () => {
    await expect(TwoStep.ask({ user: { factors: [] } })).resolves.toBe(false);
  });
});
