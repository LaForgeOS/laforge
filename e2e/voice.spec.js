import { test, expect } from './test.js';
import { SIZES, onlyAt } from './devices.js';

/**
 * The voice screen (#/voice) in every theme, at a phone's, a tablet's and a
 * desktop's size, through a whole turn: listening, thinking, speaking, and
 * a turn that goes wrong. Speech recognition, the reply and the voice are
 * stand-ins the test holds and lets go: nothing reaches a model or a voice
 * service. Pinned:
 *   - the centerpiece sits in the middle of the stage, inside it, at the
 *     same place and size in every state,
 *   - the words beneath and the controls stay on screen, each line of
 *     them whole (16-BIT's pixel text too), and the page never scrolls
 *     or spills sideways,
 *   - a turn that goes wrong says why, and keeps saying it while it listens,
 *   - on a phone, the centerpiece goes with the page when the menu slides it,
 *   - on a phone on its side, the controls are still on screen,
 *   - a click or a tap on Voice frames nothing, a key frames the stage,
 *   - a voice that costs credit says its price before the conversation
 *     starts: once, and again only for a dearer one,
 *   - nothing on the page throws.
 */

const THEMES = ['nice', 'nice-dark', 'hal-9000', 'jarvis', 'lcars', 'grid', 'matrix', 'cyberpunk', 'rx-78-2', '16bit', 'office', 'office-dark'];
// Where, in that order, the price is a new one: the first voice from credit, and the first dearer one.
const ASKS = { 'hal-9000': '$0.08', '16bit': '$0.16' };
async function openVoice(page) {
  // The stand-in user is not a real account: nothing goes to the server for it.
  await page.route(/supabase\.co\//, (route) => route.abort());
  await page.addInitScript(() => {
    window.__srs = [];
    window.SpeechRecognition = window.webkitSpeechRecognition = class { constructor() { window.__srs.push(this); } start() { this.on = true; } stop() { this.on = false; if (this.onend) this.onend(); } abort() { this.on = false; } };
  });
  await page.goto('./#/');
  await page.waitForFunction(() => typeof Router !== 'undefined' && typeof Theme !== 'undefined' && !!document.querySelector('#app-view'), null, { timeout: 30000 });
  await page.evaluate(() => {
    State.set('user', { id: 'voice-e2e', email: 'voice@e2e.test' });
    LocalVoice.supported = () => true; LocalVoice.loaded = () => true; LocalVoice.load = async () => {}; LocalVoice.voices = () => [];
    window.__answer = null;
    NiceChatView.voiceTurn = () => new Promise(r => { window.__answer = r; });
    NiceChatView.stopVoiceTurn = () => { window.__answer = null; };
    CoreVoice.speak = (text, opts) => { window.__clip = opts; CoreReactor.setState('speaking'); CoreReactor.setVol(0.8); };
    CoreVoice.stop = () => { const c = window.__clip; window.__clip = null; CoreReactor.detachAnalyser(); if (c) c.onEnd(); };
  });
}

// Goes to `hash` (switching the theme on the way, if given), and returns
// once the router has taken the change. The router draws the page on each
// hash change, whatever the address then is: a change it has not taken yet
// on a slow machine drew the voice screen a second time, under the test.
async function go(page, hash, theme) {
  await page.evaluate(([h, t]) => new Promise((done) => {
    if (location.hash !== h) addEventListener('hashchange', () => done(), { once: true });
    else done();
    location.hash = h;
    if (t) Theme.set(t);
  }), [hash, theme]);
  await page.waitForFunction(() => !!Router.drawn());
}

// The view's entrance has ended: the router starts its rise a frame after
// drawing the view and ends it 200ms later. Measured during it, the
// centerpiece is still moving (a slower engine, WebKit, is still there
// after a fixed wait).
async function entered(page) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.waitForFunction(() => !document.querySelector('.view-exit, .view-enter') && !document.getAnimations().some((a) => a.animationName === 'viewEnter'));
}

const LONG = 'The launch site has two chats open. Draft two of the pricing page is done and waiting for your review, the FAQ still needs answers on refunds and on team seats, and the hero image was swapped for the darker one you asked for yesterday. Shall I send the FAQ to the writer now?';
const say = (page, text) => page.evaluate((t) => { const sr = window.__srs.filter(s => s.on).pop(); sr.onresult({ results: [[{ transcript: t }]] }); }, text);

// Where everything is, and whether it is where it should be.
const look = (page) => page.evaluate(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
  const re = document.getElementById('jv-pp-reactor');
  const core = box(re && getComputedStyle(re).display !== 'none' ? re : document.querySelector('.voice-orb'));
  const stage = box(document.getElementById('voice-stage'));
  const ctl = box(document.querySelector('.voice-controls'));
  const words = box(document.querySelector('.voice-words'));
  return {
    state: document.querySelector('.voice-view').dataset.state,
    status: document.getElementById('voice-status').textContent,
    core: [core.l, core.t, core.w, core.h].map(Math.round),
    stage: [stage.l, stage.t, stage.w, stage.h].map(Math.round),
    centred: Math.abs((core.l + core.r) / 2 - (stage.l + stage.r) / 2) <= 1 && Math.abs((core.t + core.b) / 2 - (stage.t + stage.b) / 2) <= 1,
    inside: core.t >= stage.t - 1 && core.b <= stage.b + 1 && core.l >= stage.l - 1 && core.r <= stage.r + 1,
    onScreen: ctl.b <= innerHeight + 1 && words.t >= stage.b - 1 && core.w >= 120,
    // Each line of words shown whole: the block holds its lines (and a theme's own text) exactly.
    fits: [...document.querySelector('.voice-words').children].reduce((h, n) => { const cs = getComputedStyle(n); return h + n.offsetHeight + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom); }, 0) <= words.h + 1,
    still: scrollY === 0 && document.documentElement.scrollWidth <= innerWidth,
  };
});

for (const [size, device] of Object.entries(SIZES)) {
  test.describe(`voice screen, ${size}`, () => {
    test.use(device);
    test('every theme keeps its centerpiece placed and its words on screen through a turn', async ({ page }) => {
      onlyAt(size);
      test.setTimeout(150000); // twelve themes, each through a whole turn
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await openVoice(page);
      for (const theme of THEMES) {
        await go(page, '#/', theme);
        await go(page, '#/voice');
        if (ASKS[theme]) {
          await expect(page.locator('#confirm-msg')).toContainText(`It costs ${ASKS[theme]} per 1,000 characters`);
          await page.getByRole('button', { name: 'Use it', exact: true }).click();
        }
        await expect(page.locator('.voice-view')).toHaveAttribute('data-state', 'listening');
        await entered(page);
        const listening = await look(page);
        await say(page, 'where does the launch site stand and what is left to do before we ship it on Friday morning');
        await expect(page.locator('.voice-view')).toHaveAttribute('data-state', 'thinking');
        const thinking = await look(page);
        await page.evaluate((t) => window.__answer({ text: t }), LONG);
        await expect(page.locator('.voice-view')).toHaveAttribute('data-state', 'speaking');
        const speaking = await look(page);
        for (const [name, l] of Object.entries({ listening, thinking, speaking })) {
          const where = `${theme} ${name} ${JSON.stringify(l)}`;
          expect(l.centred, where).toBe(true);
          expect(l.inside, where).toBe(true);
          expect(l.onScreen, where).toBe(true);
          expect(l.still, where).toBe(true);
          expect(l.fits, where).toBe(true);
          expect(l.core, where).toEqual(listening.core);
        }
        // The clip ends; the next turn's reply fails, and says why while it listens.
        await page.evaluate(() => CoreVoice.stop());
        await expect(page.locator('.voice-view')).toHaveAttribute('data-state', 'listening');
        await say(page, 'and the pricing page');
        await expect(page.locator('.voice-view')).toHaveAttribute('data-state', 'thinking');
        await page.evaluate(() => window.__answer({ error: 'busy' }));
        await expect(page.locator('.voice-view')).toHaveAttribute('data-state', 'listening');
        await expect(page.locator('#voice-status')).toHaveText(/already on its way/);
      }
      if (device.isMobile) {
        // The menu slides the page aside: the centerpiece goes with its stage, and comes back.
        await page.locator('#mobile-sidebar-toggle').click();
        await page.waitForTimeout(600);
        expect((await look(page)).centred, 'menu open').toBe(true);
        await page.evaluate(() => document.getElementById('app-sidebar').classList.remove('open'));
        await page.waitForTimeout(600);
        expect((await look(page)).centred, 'menu closed').toBe(true);
      }
      expect(errors).toEqual([]);
    });
  });
}

test('a click or a tap on Voice frames nothing, a key frames the stage', async ({ page }) => {
  await openVoice(page);
  const stage = () => page.evaluate(() => { const s = document.getElementById('voice-stage'); return { focused: document.activeElement === s, framed: s.matches(':focus-visible') }; });
  // The sidebar starts closed on a phone, and closes at every size once something in it is picked.
  const link = page.locator('#side-ships .side-voice');
  const sidebar = async () => {
    if (!await page.evaluate(() => document.getElementById('app-sidebar').classList.contains('open'))) await page.locator('#mobile-sidebar-toggle, #app-float-toggle').filter({ visible: true }).click();
    await expect(link).toBeVisible();
  };
  await sidebar();
  await link.click();
  await expect(page.locator('.voice-view')).toBeVisible();
  await expect.poll(stage).toEqual({ focused: true, framed: false });
  await go(page, '#/');
  await sidebar();
  await link.press('Enter');
  await expect(page.locator('.voice-view')).toBeVisible();
  await expect.poll(stage).toEqual({ focused: true, framed: true });
});

test.describe('voice screen, a phone on its side', () => {
  test.use(SIZES.phone);
  test('keeps its words and controls on screen, whole', async ({ page }) => {
    onlyAt('phone');
    await openVoice(page);
    await page.evaluate(() => localStorage.setItem(Utils.KEYS.voicePrice('voice-e2e'), '0.16')); // its price was said, and taken
    for (const viewport of [{ width: 923, height: 411 }, { width: 844, height: 390 }, { width: 667, height: 320 }]) {
      await page.setViewportSize(viewport);
      for (const theme of ['nice-dark', '16bit', 'jarvis']) {
        await go(page, '#/', theme);
        await go(page, '#/voice');
        await expect(page.locator('.voice-view')).toHaveAttribute('data-state', 'listening');
        await entered(page);
        await say(page, 'where does the launch site stand');
        await expect(page.locator('.voice-view')).toHaveAttribute('data-state', 'thinking');
        await page.evaluate((t) => window.__answer({ text: t }), LONG);
        await expect(page.locator('.voice-view')).toHaveAttribute('data-state', 'speaking');
        const l = await look(page);
        const where = `${theme} ${viewport.width}x${viewport.height} ${JSON.stringify(l)}`;
        expect(l.centred && l.inside && l.fits && l.still, where).toBe(true);
        expect(l.stage[3], where).toBeGreaterThanOrEqual(40);
        for (const part of ['.voice-words', '.voice-controls', '.voice-close']) await expect(page.locator(part), where).toBeInViewport({ ratio: 1 });
        await page.evaluate(() => CoreVoice.stop());
      }
    }
  });
});
