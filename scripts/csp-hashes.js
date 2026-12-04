// The CSP hashes of a page's inline <script> blocks, the way a browser
// computes them: sha256 of the text between the tags, as served.
// Used by build-site.js (on the page it ships) and the CSP tests.
const { createHash } = require('crypto');

function inlineScriptHashes(html) {
  // Any case, and a closing tag a browser accepts (</script >, </SCRIPT>).
  return [...String(html).matchAll(/<script>([\s\S]*?)<\/script\b[^>]*>/gi)]
    .map(m => "'sha256-" + createHash('sha256').update(m[1], 'utf8').digest('base64') + "'");
}

// The app's policy from _headers (the /app/* block).
function appPolicy(headers) {
  const block = String(headers).split(/\n(?=\S)/).find(b => b.startsWith('/app/*'));
  const m = block && block.match(/Content-Security-Policy:\s*(.+)/);
  return m ? m[1].trim() : '';
}

module.exports = { inlineScriptHashes, appPolicy };
