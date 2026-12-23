#!/usr/bin/env node
/**
 * Writes app/js/lib/font-list.js: the names of the Google Fonts the font
 * picker offers, most used first. Run by hand when the list should catch up
 * with Google's (new families come out every month):
 *
 *   node scripts/font-list.js
 *
 * Google serves this list to anyone at the address below, but not to a
 * page of another site, so the app carries a copy.
 */
const { writeFileSync } = require('fs');
const { resolve } = require('path');

const SOURCE = 'https://fonts.google.com/metadata/fonts';
const KIND = { 'Sans Serif': 'sans', Serif: 'serif', Display: 'display', Handwriting: 'script', Monospace: 'mono' };
// Noto has a family for nearly every script ever written. The ones in
// everyday use are offered; Linear B is not.
const NOTO_RANK = 400;

function pick(list) {
  return list
    .filter(f => KIND[f.category]
      && f.subsets.includes('latin')                 // can spell the app's own words
      && !f.classifications.includes('Symbols')      // barcodes, redactions, charts
      && !/\bEmoji\b|\bCharted\b|\bGuides\b/.test(f.family)
      && f.fonts['400']                              // has a regular weight
      && (!f.isNoto || f.popularity <= NOTO_RANK)
      && /^[A-Za-z0-9 ]+$/.test(f.family))
    .sort((a, b) => a.popularity - b.popularity)
    .map(f => ({ name: f.family, kind: f.classifications.includes('Monospace') ? 'mono' : KIND[f.category] }));
}

// One string of names for each kind, each name with its place in the whole
// list: small, and quick to read.
function write(fonts) {
  const kinds = Object.values(KIND);
  const rows = fonts.map(f => kinds.indexOf(f.kind) + f.name);
  const lines = [];
  for (let i = 0; i < rows.length; i += 12) lines.push('    ' + JSON.stringify(rows.slice(i, i + 12).join('|')));
  return `/* ═══════════════════════════════════════════════════════════════════
   La Forge — the Google Fonts on offer (FontPicker)
   Written by scripts/font-list.js: run it again for a newer list, don't
   edit this by hand. Most used first; the digit before a name is its kind.
═══════════════════════════════════════════════════════════════════ */

const FontList = (() => {
  const KINDS = ${JSON.stringify(kinds)};
  const NAMES = [
${lines.join(',\n')},
  ];
  let _all = null;
  /** Every family: [{ name, kind }], most used first. */
  function all() {
    if (!_all) _all = NAMES.join('|').split('|').map(s => ({ name: s.slice(1), kind: KINDS[+s[0]] }));
    return _all;
  }
  return { all, KINDS };
})();
`;
}

module.exports = { pick, write };

if (require.main === module) {
  fetch(SOURCE).then(async (res) => {
    if (!res.ok) throw new Error(`${SOURCE} answered ${res.status}`);
    const text = await res.text();
    const fonts = pick(JSON.parse(text.slice(text.indexOf('{'))).familyMetadataList);
    if (fonts.length < 1000) throw new Error(`Only ${fonts.length} fonts: the list has changed shape`);
    writeFileSync(resolve(__dirname, '../app/js/lib/font-list.js'), write(fonts));
    console.log(`✓ ${fonts.length} fonts`);
  }).catch((err) => { console.error(err.message); process.exit(1); });
}
