/**
 * What the Credit page and Help say of the themes' voices: which are free,
 * and what the others cost, as the themes and the prices have it.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
loadModule('lib/font.js');
loadModule('lib/token-config.js');
loadModule('nice.js');

const names = (rate) => [...new Set(Theme.THEMES.filter(t => (t.voice.provider === 'phonon' ? 'free' : TokenConfig.voiceRate(t.voice.model)) === rate).map(t => t.name))].join(' and ');

describe('the price of a voice', () => {
  it('is known for every theme, and said as it is on the Credit page and in Help', () => {
    for (const t of Theme.THEMES) if (t.voice.provider !== 'phonon') expect(TokenConfig.voiceRate(t.voice.model), t.id).toMatch(/^\$0\.\d\d per 1,000 characters$/);
    const said = `The voices of ${names('free')} are free; the other themes' cost ${TokenConfig.voiceRate('eleven_flash_v2_5')}, or $0.16 in ${names('$0.16 per 1,000 characters')}.`;
    for (const file of ['views/wallet.js', 'lib/docs-content.js']) {
      const text = readFileSync(resolve(__dirname, '..', file), 'utf-8').replace(/<\/?span[^>]*>/g, '');
      expect(text.split(said).length, file).toBe(2);
    }
  });
});
