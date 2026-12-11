// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { createUpdateCheck, isNewer, parseVersion, LATEST_URL, DOWNLOAD_URL, KEEP_MS } = require('../update-check.js');

const reply = (body, ok = true) => vi.fn(async () => ({ ok, json: async () => body }));

describe('versions', () => {
  it('reads release tags and plain versions', () => {
    expect(parseVersion('desktop-v3.6.0')).toEqual([3, 6, 0]);
    expect(parseVersion('3.10.2')).toEqual([3, 10, 2]);
    expect(parseVersion('desktop-v3.6')).toBeNull();
    expect(parseVersion('3.6.0-beta.1')).toBeNull();
    expect(parseVersion(undefined)).toBeNull();
  });

  it('compares each part as a number', () => {
    expect(isNewer('3.10.0', '3.9.9')).toBe(true);
    expect(isNewer('4.0.0', '3.99.99')).toBe(true);
    expect(isNewer('3.5.0', '3.5.0')).toBe(false);
    expect(isNewer('3.4.9', '3.5.0')).toBe(false);
    expect(isNewer('nonsense', '3.5.0')).toBe(false);
  });
});

describe('the release check', () => {
  it('says when the latest release is newer, with the download page', async () => {
    const fetch = reply({ tag_name: 'desktop-v3.6.0' });
    const r = await createUpdateCheck({ current: '3.5.0', fetch }).check();
    expect(r).toEqual({ current: '3.5.0', latest: '3.6.0', newer: true, url: DOWNLOAD_URL });
    expect(fetch.mock.calls[0][0]).toBe(LATEST_URL);
  });

  it('says not newer for the version that is running', async () => {
    const r = await createUpdateCheck({ current: '3.5.0', fetch: reply({ tag_name: 'desktop-v3.5.0' }) }).check();
    expect(r.newer).toBe(false);
  });

  it('answers null when it cannot tell, and asks again next time', async () => {
    const fetch = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ok: false, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ tag_name: 'something-else' }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ tag_name: 'desktop-v3.7.0', prerelease: true }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ tag_name: 'desktop-v3.6.0' }) });
    const u = createUpdateCheck({ current: '3.5.0', fetch });
    for (let i = 0; i < 4; i++) expect(await u.check()).toBeNull();
    expect((await u.check()).latest).toBe('3.6.0');
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('keeps an answer for six hours, and shares one ask between callers', async () => {
    let t = 0;
    const fetch = reply({ tag_name: 'desktop-v3.6.0' });
    const u = createUpdateCheck({ current: '3.5.0', fetch, now: () => t });
    await Promise.all([u.check(), u.check()]);
    t = KEEP_MS - 1; await u.check();
    expect(fetch).toHaveBeenCalledTimes(1);
    t = KEEP_MS + 1; await u.check();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
