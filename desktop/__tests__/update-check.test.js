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

  it('asks again when told to, whatever it has kept, and keeps what it learns', async () => {
    let t = 0;
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ tag_name: 'desktop-v3.5.0' }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ tag_name: 'desktop-v3.6.0' }) });
    const u = createUpdateCheck({ current: '3.5.0', fetch, now: () => t });
    expect((await u.check()).newer).toBe(false);
    // A release comes out a minute later. The kept answer doesn't know.
    t = 60 * 1000;
    expect((await u.check()).newer).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await u.check({ fresh: true })).toEqual({ current: '3.5.0', latest: '3.6.0', newer: true, url: DOWNLOAD_URL });
    expect(fetch).toHaveBeenCalledTimes(2);
    // The banner's next ask gets the new answer without asking GitHub again.
    expect((await u.check()).latest).toBe('3.6.0');
    expect(fetch).toHaveBeenCalledTimes(2);
    // And it is kept from when it was learnt, not from the first ask.
    t = KEEP_MS + 1; expect((await u.check()).latest).toBe('3.6.0');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('says it cannot tell when a fresh ask fails, and never repeats an old "up to date"', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ tag_name: 'desktop-v3.5.0' }) })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ok: false, json: async () => ({}) });
    const u = createUpdateCheck({ current: '3.5.0', fetch, now: () => 0 });
    expect((await u.check()).newer).toBe(false);
    expect(await u.check({ fresh: true })).toBeNull();
    expect(await u.check({ fresh: true })).toBeNull();
    // The kept answer is as it was, for the banner.
    expect(await u.check()).toMatchObject({ latest: '3.5.0', newer: false });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('still says a newer release is out when a later ask fails: it has not gone away', async () => {
    let t = 0;
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ tag_name: 'desktop-v3.6.0' }) })
      .mockRejectedValueOnce(new Error('offline'))
      // GitHub's limit on asks from one address answers 403.
      .mockResolvedValueOnce({ ok: false, json: async () => ({}) })
      .mockRejectedValueOnce(new Error('offline'));
    const u = createUpdateCheck({ current: '3.5.0', fetch, now: () => t });
    const out = { current: '3.5.0', latest: '3.6.0', newer: true, url: DOWNLOAD_URL };
    expect(await u.check()).toEqual(out);
    // Check for Updates, offline and then refused: the Download button stays.
    expect(await u.check({ fresh: true })).toEqual(out);
    expect(await u.check({ fresh: true })).toEqual(out);
    expect(fetch).toHaveBeenCalledTimes(3);
    // And for the banner, once the kept answer is too old to go by alone.
    t = KEEP_MS + 1;
    expect(await u.check()).toEqual(out);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('shares an ask that is already on its way with a fresh one', async () => {
    let answer;
    const fetch = vi.fn(() => new Promise((r) => { answer = r; }));
    const u = createUpdateCheck({ current: '3.5.0', fetch, now: () => 0 });
    const a = u.check(), b = u.check({ fresh: true }), c = u.check({ fresh: true });
    answer({ ok: true, json: async () => ({ tag_name: 'desktop-v3.6.0' }) });
    expect((await Promise.all([a, b, c])).map(r => r.latest)).toEqual(['3.6.0', '3.6.0', '3.6.0']);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
