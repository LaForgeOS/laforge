'use strict';

const { execFile } = require('node:child_process');
const { API_HOSTS } = require('./app-protocol');

// Use the SDK's PKCE challenge, but give the system browser only the exact
// Google request this app supports. No caller-supplied extra OAuth parameters.
function googleURL(raw) {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  const q = url.searchParams;
  if (url.protocol !== 'https:' || !API_HOSTS.includes(url.host) || url.username || url.password ||
      url.pathname !== '/auth/v1/authorize' || url.hash || q.size !== 4 ||
      q.get('provider') !== 'google' || q.get('redirect_to') !== 'com.laforgeos.app://auth' ||
      q.get('code_challenge_method') !== 's256' || !/^[A-Za-z0-9_-]{43}$/.test(q.get('code_challenge'))) return null;
  return url.href;
}

function createMacSignIn(binary, run = execFile) {
  let active;
  function cancel() { active?.kill(); }
  async function start(raw) {
    const url = googleURL(raw);
    if (!url) throw new Error('Could not start Google sign-in.');
    if (active) throw new Error('Finish the open Google sign-in window first.');
    return new Promise((resolve, reject) => {
      const child = active = run(binary, [], { timeout: 300000, maxBuffer: 4096, encoding: 'utf8' }, (err, code) => {
        active = null;
        if (err?.code === 'ENOENT') {
          reject(new Error('Google sign-in is missing from this build. Reinstall LaForge or sign in with email.'));
        } else if (err || (code && !/^[A-Za-z0-9._~-]{1,512}$/.test(code))) {
          reject(new Error('Google sign-in did not finish. Try again or sign in with email.'));
        } else {
          resolve(code || null);
        }
      });
      // A helper that could not launch also closes its input pipe.
      child.stdin?.on('error', () => child.kill());
      child.stdin?.end(url);
    });
  }
  return { start, cancel };
}

module.exports = { googleURL, createMacSignIn };
