'use strict';
/**
 * Whether a newer La Forge has been released. A Mac app signed with the
 * Developer ID updates itself (auto-update.js) and asks here only for Check
 * for Updates' fallback. The Windows app, and a Mac build that isn't signed,
 * can't update themselves: the page asks here and shows a banner that links
 * to the download page.
 *
 * Releases are GitHub releases tagged desktop-v<version>
 * (.github/workflows/desktop-release.yml). The answer is kept for six hours
 * for the page's banner, which asks by itself. Check for Updates in the menu
 * is a person asking now: it passes `fresh` and never gets a kept answer, or
 * it would say "up to date" for hours after a release came out. A failed
 * check (offline, rate limited) isn't kept, so the next ask tries again. It
 * answers null, unless a newer release was seen before: that one is still
 * out, and the person still wants its Download button.
 */

const LATEST_URL = 'https://api.github.com/repos/LaForgeOS/laforge/releases/latest';
const DOWNLOAD_URL = 'https://laforgeos.com/download';
const KEEP_MS = 6 * 3600 * 1000;
const TIMEOUT_MS = 8000;

/** "desktop-v3.6.0" or "3.6.0" → [3, 6, 0]; null for anything else. */
function parseVersion(v) {
  const m = /^(?:desktop-v|v)?(\d+)\.(\d+)\.(\d+)$/.exec(String(v || '').trim());
  return m ? m.slice(1).map(Number) : null;
}

/** True when version a is later than version b. */
function isNewer(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

function createUpdateCheck({ current, fetch = globalThis.fetch, now = Date.now } = {}) {
  let kept = null; // { at, value }
  let pending = null;

  async function _ask() {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(LATEST_URL, { headers: { Accept: 'application/vnd.github+json' }, signal: ctl.signal });
      if (!res.ok) return null;
      const body = await res.json();
      if (!body || body.draft || body.prerelease || !parseVersion(body.tag_name)) return null;
      const latest = parseVersion(body.tag_name).join('.');
      return { current, latest, newer: isNewer(latest, current), url: DOWNLOAD_URL };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Resolves to { current, latest, newer, url }, or null when it couldn't
      tell. `fresh` asks GitHub now, whatever is kept; what it learns is kept
      for the callers that don't need it fresh. An ask already on its way is
      shared either way: it is as new as one started now. */
  async function check({ fresh = false } = {}) {
    if (!fresh && kept && now() - kept.at < KEEP_MS) return kept.value;
    if (!pending) {
      pending = _ask().then((value) => {
        if (value) kept = { at: now(), value };
        return value;
      }).finally(() => { pending = null; });
    }
    const value = await pending;
    // An ask that failed says nothing new. "Up to date" may have stopped
    // being true, so it is never repeated; a newer release is still out.
    if (!value && kept && kept.value.newer) return kept.value;
    return value;
  }

  return { check };
}

module.exports = { createUpdateCheck, isNewer, parseVersion, LATEST_URL, DOWNLOAD_URL, KEEP_MS };
