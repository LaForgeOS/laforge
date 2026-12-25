import { test, expect, setTheme } from './test.js';
import { SIZES, form, onlyAt, chromiumOnly } from './devices.js';

/**
 * What the readiness test of 24 Dec 2026 found wrong on a phone and a
 * tablet, as it should look:
 *   - the question about syncing chats moves the page down, over nothing,
 *   - a notice is solid: nothing under it shows through, in any theme,
 *   - the preview of a page covers the screen, its name in sight and its
 *     buttons big enough for a thumb,
 *   - a quote in a reply has its bar,
 *   - a reply's Copy is in its details, and under it in a wide window,
 *   - the chat's menu shows no keyboard letters,
 *   - Documentation has room for its text beside an open menu,
 *   - on a phone on its side, a list over the message box stays on the
 *     screen and scrolls,
 *   - search, which covers a phone, has an X,
 *   - a window opened in a page lies over the open menu,
 *   - at every phone width, nothing leaves the screen or lies on something
 *     else: a long project name, the tools that are on, a connector's row,
 *   - a small button takes a thumb,
 *   - a scheduled chat's words have room beside its buttons, or stand above
 *     them, with the switch by the title on a phone,
 *   - scrolling back up a page shows no turning arrow over it,
 *   - on the home screen, the page starts under the clock.
 */
test.beforeEach(async ({ page }) => {
  await page.route(/supabase\.co\//, (route) => route.abort());
});

const start = async (page, size) => {
  onlyAt(size);
  if (!form()) await page.setViewportSize(SIZES[size].viewport);
  await page.goto('./');
  await page.locator('#nc-input').waitFor({ state: 'visible', timeout: 30000 });
};
const chat = (page, text) => page.evaluate((t) => {
  State.set('user', { id: 'phone-e2e', email: 'phone@e2e.test' }); State.set('guestMode', false);
  const c = ChatStore.createChat();
  ChatStore.addMessage(c.id, { role: 'user', text: 'Go on' });
  ChatStore.addMessage(c.id, { role: 'assistant', text: t });
  Router.navigate('#/chat/' + c.id);
}, text);
const box = (page, sel) => page.locator(sel).first().boundingBox();

for (const size of ['phone', 'tablet']) {
  test(`asks about syncing chats above the page, not over it, ${size}`, async ({ page }) => {
    await start(page, size);
    await page.evaluate(async () => {
      const read = { select: () => ({ limit: async () => ({ data: [{ item_id: 'chat:1' }], error: null }) }) };
      Object.defineProperty(SB, 'client', { value: { from: () => read }, configurable: true });
      Object.defineProperty(SB, 'isReady', { value: () => true, configurable: true });
      State.set('user', { id: 'phone-e2e', email: 'phone@e2e.test' });
      await ChatSync.offerOnce();
    });
    const ask = page.locator('.chat-sync-ask');
    await expect(ask).toBeVisible();
    const at = await box(page, '.chat-sync-ask');
    const wide = await page.evaluate(() => innerWidth);
    expect(at.x).toBe(0);
    expect(at.width).toBe(wide);
    const top = await page.evaluate(() => Math.min(...['.app-main', '.app-mobile-bar'].map(s => document.querySelector(s)).filter(e => e && e.offsetParent !== null || e && getComputedStyle(e).position === 'fixed' && getComputedStyle(e).display !== 'none').map(e => e.getBoundingClientRect().top)));
    expect(top).toBeGreaterThanOrEqual(at.y + at.height - 1);
    await ask.getByRole('button', { name: 'Not now' }).click();
    await expect(ask).toHaveCount(0);
  });
}

test('a notice is solid in every theme', async ({ page }) => {
  await start(page, 'phone');
  for (const id of await page.evaluate(() => Theme.list().map(t => t.id))) {
    await setTheme(page, id);
    const alpha = await page.evaluate(() => {
      const n = document.createElement('div'); n.className = 'notify-toast'; document.body.append(n);
      const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      c.fillStyle = getComputedStyle(n).backgroundColor; c.fillRect(0, 0, 1, 1); n.remove();
      return c.getImageData(0, 0, 1, 1).data[3];
    });
    expect(alpha, id).toBe(255);
  }
});

test('the preview of a page shows its name and buttons a thumb can press', async ({ page }) => {
  await start(page, 'phone');
  await chat(page, 'Here it is:\n\n```html\n<!DOCTYPE html><html><body><p>Hello</p></body></html>\n```');
  await page.locator('[data-act="artifact"]').click();
  const name = page.locator('.nc-side-tab');
  await expect(name).toHaveText('Page');
  // What is drawn on top at the name is the name.
  const hit = await name.evaluate((n) => { const r = n.getBoundingClientRect(); return n.contains(document.elementFromPoint(r.left + 14, r.top + r.height / 2)); });
  expect(hit).toBe(true);
  for (const b of await page.locator('.nc-side-tabs button').all()) {
    const r = await b.boundingBox();
    expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(44);
    expect(r.x + r.width).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
  }
  await page.locator('[data-act="artifact-close"]').click();
  await expect(page.locator('#mobile-sidebar-toggle')).toBeVisible();
});

test('a quote in a reply has its bar, and the menu no keyboard letters', async ({ page }) => {
  await start(page, 'phone');
  await chat(page, 'She said:\n\n> Keep it short\n\nSo do.');
  const quote = page.locator('.nc-thread .monitor-quote');
  await expect(quote).toHaveText('Keep it short');
  const look = await quote.evaluate((q) => { const s = getComputedStyle(q); return [parseFloat(s.borderLeftWidth), parseFloat(s.paddingLeft)]; });
  expect(look[0]).toBeGreaterThan(0);
  expect(look[1]).toBeGreaterThan(0);
  if (form()) {
    await page.locator('[data-act="chat-menu"]').click();
    await expect(page.locator('.nc-chat-menu .nc-menu-item').first()).toBeVisible();
    for (const k of await page.locator('.nc-chat-menu .nc-menu-key').all()) await expect(k).toBeHidden();
  }
});

for (const size of ['phone', 'desktop']) {
  test(`a reply can be copied, ${size}`, async ({ page }) => {
    await start(page, size);
    await chat(page, 'Hello');
    const copy = page.locator('.nc-msg-assistant [data-act="copy-reply"]');
    if (size === 'desktop') {
      await page.hover('.nc-msg-assistant');
      await expect(copy).toBeVisible();
      await expect(page.locator('.nc-reply-acts')).toHaveCSS('opacity', '1');
      return;
    }
    await page.locator('[data-act="details"]').click();
    await expect(page.locator('dialog.nc-details [data-do="copy"]')).toBeVisible();
    await expect(copy).toBeHidden();
  });
}

test('Documentation has room for its text beside the menu', async ({ page }) => {
  await start(page, 'tablet');
  await page.evaluate(() => Router.navigate('#/docs'));
  await page.waitForFunction(() => !!Router.drawn() && !!document.querySelector('.docs-content p'));
  const text = await box(page, '.docs-content p');
  expect(text.width).toBeGreaterThan(400);
});

test('Documentation stays put on a phone: only a wide table slides, in its own box', async ({ page }) => {
  await start(page, 'phone');
  await page.evaluate(() => Router.navigate('#/docs'));
  await page.waitForFunction(() => !!Router.drawn() && !!document.querySelector('.docs-content p'));
  const ids = await page.locator('.docs-nav-btn').evaluateAll(all => all.map(b => b.dataset.section));
  for (const id of [...ids, 'models']) {
    await page.locator(`.docs-nav-btn[data-section="${id}"]`).click();
    await expect(page.locator('.docs-nav-btn.active')).toHaveAttribute('data-section', id);
    const off = await page.evaluate(() => {
      const view = document.getElementById('app-view'), search = document.getElementById('docs-search').getBoundingClientRect();
      const wide = [...document.querySelectorAll('.docs-content table')].filter(t => {
        const box = t.parentElement;
        return t.getBoundingClientRect().right > innerWidth && !(box.scrollWidth > box.clientWidth && getComputedStyle(box).overflowX === 'auto');
      });
      return { page: view.scrollWidth - view.clientWidth, search: search.left >= 0 && search.right <= innerWidth, cut: wide.length };
    });
    expect({ id, ...off }).toEqual({ id, page: 0, search: true, cut: 0 });
  }
});

test('a list over the message box stays on the screen of a phone on its side', async ({ page }) => {
  await start(page, 'phone');
  await chat(page, 'Hello');
  await expect(page.locator('.nc-thread')).toContainText('Hello');
  for (const [width, height] of [[844, 390], [667, 331]]) {
    await page.setViewportSize({ width, height });
    for (const [button, list, entry] of [['#nc-model .bp-cselect-trigger', '#nc-model .bp-cselect-menu', '.bp-cselect-option'], ['#nc-more', '#nc-menu', '.nc-mitem:not([hidden])']]) {
      await page.locator('#nc-input').focus();
      await page.locator(button).click();
      await expect(page.locator(list)).toBeVisible();
      const at = await box(page, list);
      const bar = await page.evaluate(() => { const b = document.querySelector('.app-mobile-bar'); return b.getClientRects().length ? b.getBoundingClientRect().bottom : 0; });
      expect(at.y, list).toBeGreaterThanOrEqual(Math.floor(bar));
      expect(at.y + at.height, list).toBeLessThanOrEqual(height);
      // Its first and last entries can both be reached.
      for (const which of ['first', 'last']) {
        const e = page.locator(`${list} ${entry}`)[which]();
        await e.evaluate(n => n.scrollIntoView({ block: 'nearest' }));
        expect(await e.evaluate(n => { const r = n.getBoundingClientRect(); return n.contains(document.elementFromPoint(r.left + 20, r.top + r.height / 2)); }), `${list} ${which}`).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(page.locator(list)).toBeHidden();
    }
  }
});

test('search, which covers a phone, has an X a thumb can press', async ({ page }) => {
  await start(page, 'phone');
  await page.evaluate(() => CommandPalette.open());
  const x = page.getByRole('dialog', { name: 'Search and commands' }).getByRole('button', { name: /close/i });
  await expect(x).toBeVisible();
  const at = await x.boundingBox();
  // Rounded: it may still be growing to its full size by a hair.
  expect(Math.round(Math.min(at.width, at.height))).toBeGreaterThanOrEqual(44);
  // The page under it does not show through.
  expect(await page.locator('.cmd-palette-box').evaluate(b => getComputedStyle(b).backgroundColor)).toMatch(/^rgb\(/);
  await x.click();
  await expect(page.locator('.cmd-palette')).toBeHidden();
});

test('a window opened in a page lies over the open menu', async ({ page }) => {
  await start(page, 'tablet');
  await page.evaluate(() => {
    State.set('user', { id: 'phone-e2e', email: 'phone@e2e.test' }); State.set('guestMode', false); State.set('mcp_connections', []);
  });
  for (const [route, button, win] of [['/connections', '#btn-add-custom-mcp', '#modal-add-mcp'], ['/settings', '#btn-delete-account', '#modal-delete-account']]) {
    await page.evaluate((r) => Router.navigate('#' + r), route);
    await page.locator(button).waitFor();
    if (!await page.evaluate(() => document.querySelector('.app-sidebar').classList.contains('open'))) await page.locator('#app-float-toggle').click();
    await expect(page.locator('.app-sidebar.open')).toBeVisible();
    await page.locator(button).evaluate(b => b.click());
    await expect(page.locator(win + ' .modal-box')).toBeVisible();
    // The menu, once it has slid open, reaches under the window's left part: what is on top there is the window.
    await expect.poll(() => page.locator(win + ' .modal-box').evaluate(b => document.querySelector('.app-sidebar').getBoundingClientRect().right > b.getBoundingClientRect().left)).toBe(true);
    expect(await page.locator(win + ' .modal-box').evaluate(b => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + 12, r.top + 24)); }), win).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator(win)).toBeHidden();
  }
});

for (const width of [320, 390, 430]) {
  test(`nothing leaves a screen ${width}px wide, or lies on something else`, async ({ page }) => {
    await start(page, 'phone');
    await page.setViewportSize({ width, height: 760 });
    // A project's name with no spaces in it.
    await page.evaluate(() => {
      State.set('user', { id: 'phone-e2e', email: 'phone@e2e.test' }); State.set('guestMode', false);
      Router.navigate('#/project/' + ChatStore.createProject('Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbau').id);
    });
    await expect(page.locator('.nc-greeting')).toContainText('Donaudampf');
    const name = await box(page, '.nc-greeting');
    expect(name.x).toBeGreaterThanOrEqual(0);
    expect(name.x + name.width).toBeLessThanOrEqual(width);
    // In a project's chat the width goes to the chat's own name.
    await page.evaluate(() => {
      const c = ChatStore.createChat({ projectId: ChatStore.createProject('Roastery launch').id });
      ChatStore.addMessage(c.id, { role: 'user', text: 'Hi' });
      Router.navigate('#/chat/' + c.id);
    });
    await expect(page.locator('.nc-title')).toBeVisible();
    await expect(page.locator('.nc-head-project')).toBeHidden();
    // Two tools on: every button in the message box has its own place.
    for (const tool of ['#nc-browse', '#nc-research']) {
      await page.locator('#nc-more').click();
      await page.locator(tool).click();
    }
    await page.locator('#nc-input').focus();
    await expect(page.locator('.nc-chip')).toHaveCount(2);
    const over = await page.evaluate(() => {
      const all = [...document.querySelectorAll('.nc-prompt .nc-toolbar button')].filter(b => b.getClientRects().length && !b.closest('.nc-menu, .bp-cselect-menu')).map(b => [b.getAttribute('aria-label') || b.innerText, b.getBoundingClientRect()]);
      return all.flatMap(([a, r], i) => all.slice(i + 1).filter(([, q]) => r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 1 && q.top < r.bottom - 1).map(([b]) => a + ' / ' + b))
        .concat(all.filter(([, r]) => r.left < 0 || r.right > innerWidth).map(([a]) => a + ' off the screen'));
    });
    expect(over).toEqual([]);
    // A connected service, as a list.
    await page.evaluate(() => {
      State.set('mcp_connections', [{ id: 'c1', catalog_id: 'google-workspace', name: 'Google Workspace', status: 'connected', server_url: 'https://example.com', available_tools: ['search_files', 'read_file'], tool_definitions: [] }]);
      Router.navigate('#/connections');
    });
    await page.locator('#mcp-view-list').click();
    await expect(page.locator('.intg-list-row').first()).toBeVisible();
    expect(await page.evaluate(() => [...document.querySelectorAll('.intg-list-row')].flatMap(r => { const box = r.getBoundingClientRect(); return [...r.children].filter(c => c.getBoundingClientRect().right > box.right).map(c => r.innerText + ': ' + c.className); }))).toEqual([]);
  });
}

test('a small button takes a thumb', async ({ page }) => {
  test.skip(!form() || form() === 'desktop', 'needs a touch screen');
  await start(page, form());
  await page.evaluate(() => { State.set('user', { id: 'phone-e2e', email: 'phone@e2e.test' }); State.set('guestMode', false); Router.navigate('#/settings'); });
  const reach = (sel) => page.locator(sel).first().evaluate((n) => {
    n.scrollIntoView({ block: 'center' });
    const r = n.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const on = (dy) => { const e = document.elementFromPoint(x, y + dy); return !!e && n.contains(e); };
    return on(-20) && on(20);
  });
  await page.locator('.settings-switch').first().waitFor();
  expect(await reach('.settings-switch')).toBe(true);
  await page.evaluate(() => { const p = ChatStore.createProject('Trip'); ChatStore.setProjectInstructions(p.id, 'Be brief'); Router.navigate('#/project/' + p.id); });
  await page.locator('.nc-instr-edit').first().waitFor();
  expect(await reach('.nc-instr-edit')).toBe(true);
});

test('a scheduled chat has room for its words, beside its buttons or above them', async ({ page }) => {
  await start(page, form() || 'tablet');
  await page.evaluate(() => {
    const plan = { prompt: 'What is new?', cron: '0 8 * * 1-5', tz: 'America/New_York', model: 'claude-5-5-haiku', connectors: [], monthly_cap_micros: 1000000 };
    const daily = { ...plan, id: 's1', title: 'Morning brief', enabled: true };
    const run = { id: 'r1', schedule_id: 's1', status: 'done', prompt: plan.prompt, reply: 'Nothing.', cost_micros: 1800, queued_at: '2026-12-24T13:00:00Z', finished_at: '2026-12-24T13:00:20Z' };
    ChatSchedules.list = async () => [daily];
    ChatSchedules.runs = async () => [run];
    State.set('user', { id: 'phone-e2e', email: 'phone@e2e.test' }); State.set('guestMode', false);
    ChatStore.addScheduledRun(daily, run);
    location.hash = '#/scheduled';
  });
  const item = page.locator('.sched-item');
  await item.getByRole('button', { name: 'Open chat' }).waitFor();
  for (const width of form() ? [null] : [834, 1024, 1440]) {
    if (width) await page.setViewportSize({ width, height: 900 });
    const r = await item.evaluate((el) => ({ words: el.querySelector('.sched-main').getBoundingClientRect().width, all: el.clientWidth }));
    expect(r.words, `${width || form()}: ${JSON.stringify(r)}`).toBeGreaterThanOrEqual(Math.min(260, r.all) - 1);
  }
  // On a phone its switch stands by the title, on no line of its own.
  if (form() && form() !== 'phone') return;
  if (!form()) await page.setViewportSize({ width: 390, height: 844 });
  const at = await item.evaluate((el) => {
    const box = (s) => { const r = el.querySelector(s).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
    const words = document.createRange(); words.selectNodeContents(el.querySelector('.sched-main'));
    return { name: box('.settings-row-name'), knob: box('.settings-switch'), words: Math.max(...[...words.getClientRects()].map(r => r.right)), edge: el.getBoundingClientRect().right };
  });
  expect(at.knob.top).toBeLessThan(at.name.bottom);
  expect(at.knob.left).toBeGreaterThan(at.words);
  expect(at.knob.right).toBeLessThanOrEqual(at.edge + 0.5);
});

test('the last row of a list in Settings has no line under it', async ({ page }) => {
  await start(page, form() || 'desktop');
  await page.evaluate(() => { State.set('user', { id: 'phone-e2e', email: 'phone@e2e.test' }); State.set('guestMode', false); Router.navigate('#/settings'); });
  await page.locator('#settings-chats .settings-switch').waitFor();
  // Under "Sync chats" comes a row that shows only once sync is turned off.
  const lines = () => page.evaluate(() => [...document.querySelectorAll('#settings-chats .settings-row')].filter(r => r.offsetHeight).map(r => getComputedStyle(r).borderBottomWidth));
  await expect(page.locator('#settings-chat-copy')).toBeHidden();
  expect(await lines()).toEqual(['0px']);
  await page.evaluate(() => { document.getElementById('settings-chat-copy').hidden = false; });
  expect(await lines()).toEqual(['1px', '0px']);
});

// Any pull down of a finger, which is how a long page is scrolled back up,
// showed a turning arrow over it and said "Page refreshed". Nothing was.
test.describe('with a finger', () => {
  test.use({ hasTouch: true });
  test('scrolling back up a page puts nothing over it and says nothing', async ({ page }) => {
    chromiumOnly('sends the touches itself');
    await start(page, 'phone');
    await page.evaluate(() => Router.navigate('#/docs'));
    await page.waitForFunction(() => !!Router.drawn() && !!document.querySelector('.docs-content p'));
    const seen = await page.evaluate(async () => {
      const view = document.getElementById('app-view'), top = document.querySelector('.app-main').getBoundingClientRect().top;
      view.scrollTop = 300;
      const said = [];
      new MutationObserver(() => said.push(document.getElementById('sr-announcer').textContent)).observe(document.getElementById('sr-announcer'), { childList: true });
      const x = innerWidth / 2, target = document.elementFromPoint(x, 400);
      const there = () => [10, 25, 40].map(dy => document.elementFromPoint(x, top + dy));
      const before = there();
      const send = (type, y) => {
        const touch = new Touch({ identifier: 1, target, clientX: x, clientY: y });
        target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [touch], changedTouches: [touch] }));
      };
      send('touchstart', 300);
      for (let y = 310; y <= 460; y += 10) { send('touchmove', y); await new Promise(requestAnimationFrame); }
      await new Promise(r => setTimeout(r, 300));
      const over = there().filter((e, i) => e !== before[i]).map(e => e.className);
      send('touchend', 460);
      await new Promise(r => setTimeout(r, 300));
      return { from: view.scrollTop, over, said: said.filter(Boolean) };
    });
    expect(seen).toEqual({ from: 300, over: [], said: [] });
  });
});

test('on the home screen the page starts under the clock, not behind it', async ({ page }) => {
  await start(page, 'phone');
  await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute('content', 'black');
});

// Opened from an iPhone's home screen, the page has the whole screen, clock
// and cut-out included. Chromium can be told how much of it they take.
test('on the home screen, nothing to press is under the clock or the cut-out', async ({ page }) => {
  chromiumOnly('only Chromium can be told that a screen has a cut-out');
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  await start(page, 'phone');
  const cdp = await page.context().newCDPSession(page);
  const cutOut = async (viewport, insets) => { await page.setViewportSize(viewport); await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets }); };
  const under = (insets) => page.locator('button:visible, a:visible, input:visible, textarea:visible').evaluateAll((all, i) => all.filter((e) => {
    const r = e.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth || !e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) return false;
    return r.top < i.top || r.left < i.left || r.right > innerWidth - i.right;
  }).map(e => (e.getAttribute('aria-label') || e.textContent).trim()), insets);

  const upright = { top: 59, right: 0, bottom: 34, left: 0 };
  await cutOut({ width: 393, height: 852 }, upright);
  await chat(page, 'Here it is:\n\n```html\n<!DOCTYPE html><html><body><p>Hello</p></body></html>\n```');
  await expect(page.locator('[data-act="artifact"]')).toBeVisible();
  await expect.poll(() => under(upright), 'a chat').toEqual([]);
  await page.locator('[data-act="artifact"]').click();
  await expect(page.locator('.nc-side')).toBeVisible();
  await expect.poll(() => under(upright), 'a preview').toEqual([]);
  await page.locator('[data-act="artifact-close"]').click();
  await page.evaluate(() => Router.navigate('#/voice'));
  await expect(page.locator('.voice-view')).toBeVisible();
  await expect.poll(() => under(upright), 'Voice').toEqual([]);
  // The clock is white there, whatever the theme: it is on black.
  await setTheme(page, 'nice');
  expect(await page.locator('#app-banners').evaluate(b => getComputedStyle(b).backgroundColor)).toBe('rgb(0, 0, 0)');

  const side = { top: 0, right: 47, bottom: 21, left: 47 };
  await cutOut({ width: 693, height: 320 }, side);
  await page.evaluate(() => CommandPalette.open());
  await expect(page.locator('#cmd-palette')).toHaveClass(/open/);
  await expect.poll(() => under(side), 'search, held sideways').toEqual([]);
});

test('the site sends its styles without their comments', async ({ page }) => {
  test.skip(process.env.E2E_ROOT !== 'dist', 'checks the built site');
  await start(page, form() || 'phone');
  const sheets = await page.evaluate(async () => Promise.all([...document.querySelectorAll('link[rel=stylesheet][href*="/css/"]')].map(async l => [l.href.split('?')[0].split('/').pop(), (await (await fetch(l.href)).text()).includes('/*')])));
  expect(sheets).toEqual([['theme.css', false], ['app.css', false]]);
});

test('the front page reads its wall of code from a script that ships as written', async ({ page }) => {
  test.skip(process.env.E2E_ROOT !== 'dist', 'checks the built site');
  const said = [];
  page.on('console', m => { if (/error|warn/.test(m.type())) said.push(m.text()); });
  page.on('pageerror', e => said.push(e.message));
  await page.goto('/');
  // flight.js shows its own source: names, notes and line breaks and all.
  const lines = await page.evaluate(() => flight.toString().split('\n').map(line => line.trim()));
  expect(lines[1]).toBe('// You are reading the program that draws');
  expect(lines.filter(line => line.startsWith('//') && line.length > 40).length).toBeGreaterThan(28);
  // It draws where the browser can, and gives nothing up on the way.
  if (await page.evaluate(() => document.documentElement.classList.contains('flight'))) await expect(page.locator('canvas.sky.on')).toHaveCount(1);
  expect(said.filter(text => !/^Failed to load resource|GL Driver Message|Automatic fallback/.test(text))).toEqual([]);
});

// Drawn by the processor, it held the page up for three of its first five seconds.
test('a computer that would draw the front page slowly gets it without the flight', async ({ page }) => {
  test.skip(process.env.E2E_ROOT !== 'dist', 'checks the built site');
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, how) { return /webgl/.test(kind) && how?.failIfMajorPerformanceCaveat ? null : real.call(this, kind, how); };
  });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await expect(page.locator('html')).not.toHaveClass(/flight/);
  await expect(page.locator('canvas.sky')).toHaveCount(0);
  // The rows have their own pictures then (home.js).
  await expect(page.locator('#open .pic').first()).toBeVisible();
  expect(errors).toEqual([]);
});
