import { test, expect, setTheme } from './test.js';
import { chromiumOnly, onlyAt } from './devices.js';

/**
 * The app by keyboard alone. Pinned:
 *   - the skip link moves focus into the page and leaves the address alone
 *     (it once went to "#app-view", which the router showed as Page Not Found),
 *   - the shortcut list and the command palette are dialogs: focus moves
 *     in, Tab stays inside, Escape closes them and focus goes back,
 *   - on a phone the closed menu cannot be tabbed into, the page under the
 *     open menu cannot either, and Escape closes the menu,
 *   - a new project is named in the sidebar, which opens for the naming
 *     where it is closed, on a phone as on a computer,
 *   - a page picked in the sidebar, which closes, has the keyboard next. It
 *     went to the button that opens the sidebar again, the last one there
 *     is, and Tab left the page,
 *   - code or a table wider than its place is a stop, and slides,
 *   - a control shows that the keyboard is on it.
 */

const ready = (page) => page.waitForFunction(() => typeof NICE !== 'undefined' && !!document.querySelector('#app-view > *'), null, { timeout: 30000 });
const active = (page) => page.evaluate(() => { const a = document.activeElement; return a ? (a.id ? '#' + a.id : a.className || a.tagName) : null; });

test.describe('keyboard, desktop', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test.beforeEach(async ({ page }) => {
    onlyAt('desktop');
    await page.route(/supabase\.co\//, route => route.abort());
    await page.goto('./#/models');
    await ready(page);
  });

  test('the skip link moves focus into the page and keeps the address', async ({ page }) => {
    await page.locator('.skip-to-content').focus();
    await page.keyboard.press('Enter');
    expect(await active(page)).toBe('#app-view');
    expect(await page.evaluate(() => location.hash)).toBe('#/models');
    await expect(page.locator('#app-view')).not.toContainText('Page not found');
  });

  test('the shortcut list takes focus, closes on Escape and gives focus back', async ({ page }) => {
    await page.locator('#side-more-btn').focus();
    await page.evaluate(() => Keyboard.showHelp());
    const dialog = page.locator('#shortcut-help [role="dialog"]');
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => document.querySelector('#shortcut-help').contains(document.activeElement))).toBe(true);
    for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.querySelector('#shortcut-help').contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(await active(page)).toBe('#side-more-btn');
  });

  test('the command palette keeps Tab inside and gives focus back', async ({ page }) => {
    await page.locator('#side-more-btn').focus();
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('dialog', { name: 'Search and commands' })).toBeVisible();
    expect(await active(page)).toBe('#cmd-input');
    for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement.closest('[role="dialog"]'))).toBe(true);
    await page.keyboard.press('Escape');
    expect(await active(page)).toBe('#side-more-btn');
  });
});

// In a narrow window the preview stays above the controls: a control the
// keyboard goes to is scrolled out from under it.
test('what the keyboard is on in the Theme Editor is not behind the preview', async ({ page, browserName }) => {
  onlyAt('desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(/supabase\.co\//, route => route.abort());
  await page.goto('./#/theme-editor/nice-dark');
  await ready(page);
  await expect(page.locator('.te-preview')).toBeVisible();
  // Voice has one more row of buttons, so its preview is the tallest.
  await page.locator('.te-preview [data-tab="voice"]').click();
  await page.locator('.te-sides button').first().focus();
  const hidden = [];
  let seen = 0;
  for (let i = 0; i < 120; i++) {
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
    const is = await page.evaluate(() => {
      const a = document.activeElement;
      if (!a.closest('.te-controls')) return null;
      const r = a.getBoundingClientRect();
      return { name: a.getAttribute('aria-label') || a.id || a.textContent.trim(), under: r.top < document.querySelector('.te-preview').getBoundingClientRect().bottom };
    });
    if (!is) break;
    seen++;
    if (is.under) hidden.push(is.name);
  }
  expect(seen).toBeGreaterThan(30);
  expect(hidden).toEqual([]);
});

test.describe('keyboard, in and out of the sidebar', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  const inside = (page, where) => page.evaluate((w) => !!document.activeElement.closest(w), where);

  test('Tab goes on from the page that was picked in it', async ({ page }) => {
    onlyAt('desktop');
    await page.route(/supabase\.co\//, route => route.abort());
    await page.goto('./#/models');
    await ready(page);
    const side = page.locator('#app-sidebar');
    await page.evaluate(() => { const c = ChatStore.createChat(); ChatStore.renameChat(c.id, 'Seeds'); ChatStore.addMessage(c.id, { role: 'user', text: 'Which seeds?' }); });
    await page.locator('#side-ships .side-chat', { hasText: 'Seeds' }).focus();
    await page.keyboard.press('Enter');
    await expect(side).not.toHaveClass(/open/);
    await expect(page.locator('.nc-msg-user')).toBeVisible();
    await page.keyboard.press('Tab');
    expect(await inside(page, '#app-view')).toBe(true);
    // Closed with its own button, that is still the one that opens it again.
    await page.locator('#app-float-toggle').click();
    await page.locator('#app-sidebar-toggle').focus();
    await page.keyboard.press('Enter');
    await expect(side).not.toHaveClass(/open/);
    expect(await active(page)).toBe('#app-float-toggle');
  });

  test('Tab leaves the account menu and shuts it', async ({ page, browserName }) => {
    onlyAt('desktop');
    await page.route(/supabase\.co\//, route => route.abort());
    await page.goto('./#/models');
    await ready(page);
    const menu = page.getByRole('menu', { name: 'Account' });
    // On to what is after its button (the sidebar's edge), or back to what is
    // before. Safari stops at every control only with Option held.
    for (const [key, there] of [['Tab', '.side-resizer'], ['Shift+Tab', '#app-sidebar']]) {
      await page.locator('#side-more-btn').focus();
      await page.keyboard.press('Enter');
      await expect(menu).toBeVisible();
      await page.keyboard.press((browserName === 'webkit' ? 'Alt+' : '') + key);
      await expect(menu).toBeHidden({ timeout: 2000 });
      expect(await inside(page, there)).toBe(true);
      expect(await active(page)).not.toBe('#side-more-btn');
    }
  });

  test('archiving or deleting something listed there goes on to what is next', async ({ page }) => {
    onlyAt('desktop');
    await page.route(/supabase\.co\//, route => route.abort());
    await page.goto('./#/models');
    await ready(page);
    await page.evaluate(() => {
      ChatStore.createProject('Garden');
      ['One', 'Two', 'Three', 'Four'].forEach(name => ChatStore.renameChat(ChatStore.createChat().id, name));
    });
    const chats = () => page.locator('#side-group-chats-list .side-chat').allTextContents().then(all => all.map(t => t.trim()));
    const on = () => page.evaluate(() => { const a = document.activeElement; return a === document.body ? 'nothing' : a.getAttribute('aria-label') || a.textContent.trim(); });
    // Opens the row's menu and presses the item by its name.
    const pick = async (name, item) => {
      await page.getByRole('button', { name: `${name} options` }).focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('End');
      for (let i = 0; i < 4 && await on() !== item; i++) await page.keyboard.press('ArrowUp');
      expect(await on()).toBe(item);
      await page.keyboard.press('Enter');
    };
    const [a, b, c, d] = await chats();
    // Said no to, the row it was asked about.
    await pick(b, 'Delete');
    await page.keyboard.press('Escape');
    expect(await on()).toBe(`${b} options`);
    await pick(b, 'Delete');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).focus();
    await page.keyboard.press('Enter');
    await expect.poll(chats).toEqual([a, c, d]);
    expect(await on()).toBe(`${c} options`);
    // The last one: the one before it.
    await pick(d, 'Archive');
    await expect.poll(chats).toEqual([a, c]);
    expect(await on()).toBe(`${c} options`);
    // None left: the heading.
    await pick('Garden', 'Archive');
    await expect(page.locator('#side-group-projects-list .side-project')).toHaveCount(0);
    expect(await on()).toBe('Projects');
  });

  // With less motion asked for, the sidebar's own button could not take the
  // keyboard in the frame the sidebar opened in.
  test('opening it goes to its button, with less motion too', async ({ page }) => {
    onlyAt('desktop');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => { localStorage.setItem('nice-sidebar-collapsed', '1'); });
    await page.route(/supabase\.co\//, route => route.abort());
    await page.goto('./#/models');
    await ready(page);
    await page.locator('#app-float-toggle').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#app-sidebar')).toHaveClass(/open/);
    await expect.poll(() => active(page)).toBe('#app-sidebar-toggle');
  });
});

// Chrome stops at a box that slides by itself. Safari passed it by, and what
// was cut off could only be reached with a pointer.
test('code and tables too wide for their place slide with the arrow keys', async ({ page, browserName }) => {
  onlyAt('desktop');
  await page.route(/supabase\.co\//, route => route.abort());
  await page.goto('./#/');
  await ready(page);
  await page.evaluate(() => {
    const row = (word) => '| ' + Array.from({ length: 14 }, (_, i) => `${word} ${i}`).join(' | ') + ' |\n';
    const c = ChatStore.createChat();
    ChatStore.addMessage(c.id, { role: 'user', text: 'Go on' });
    ChatStore.addMessage(c.id, { role: 'assistant', text: 'One that fits:\n\n```js\nconst a = 1;\n```\n\nOne that does not:\n\n```js\nconst b = "' + 'x'.repeat(500) + '";\n```\n\n' + row('Column number') + '|' + '---|'.repeat(14) + '\n' + row('some words here') });
    Router.navigate('#/chat/' + c.id);
  });
  await page.locator('.nc-msg-assistant table').waitFor();
  await page.locator('#nc-input').focus();
  // Back from the message box, as far as the head of the chat.
  const stops = [];
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab');
    const on = await page.evaluate(() => { const a = document.activeElement; return a.closest('.nc-md') && !a.closest('button') ? `${a.tagName} ${a.getAttribute('aria-label')}` : a.closest('.nc-head') ? 'head' : ''; });
    if (on === 'head') break;
    if (!on) continue;
    stops.push(on);
    // Held as a finger holds it: Safari slides for as long as the key is down.
    await page.keyboard.press('ArrowRight', { delay: 100 });
    await expect.poll(() => page.evaluate(() => document.activeElement.scrollLeft), on).toBeGreaterThan(0);
  }
  expect(stops).toEqual(['DIV Table', 'PRE Code']);
});

test('a new project is named in a closed sidebar, its group folded away', async ({ page }) => {
  onlyAt('desktop');
  await page.route(/supabase\.co\//, route => route.abort());
  await page.addInitScript(() => { localStorage.setItem('nice-sidebar-collapsed', '1'); });
  await page.goto('./#/');
  await ready(page);
  const side = page.locator('#app-sidebar');
  await page.locator('#app-float-toggle').click();
  await page.locator('.side-group-toggle[data-group="projects"]').click();
  await page.locator('#app-sidebar-toggle').click();
  await expect(side).not.toHaveClass(/open/);
  await page.locator('.nc-cta[data-act="new-project"]').click();
  await expect(page.locator('.side-rename')).toBeFocused();
  await page.waitForTimeout(400);
  await expect(page.locator('.side-rename')).toBeInViewport();
  await page.keyboard.type('Garden');
  // The Enter that takes a Japanese word, as Safari tells of it.
  await page.locator('.side-rename').dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  await expect(page.locator('.side-rename')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(side).not.toHaveClass(/open/);
  await expect(page.locator('.nc-greeting')).toHaveText('Garden');
  expect(await page.evaluate(() => [ChatStore.projects().map(p => p.name), ChatStore.chats(null).length])).toEqual([['Garden'], 0]);
  // The list goes on following what happens.
  await page.evaluate(() => { const c = ChatStore.createChat(); ChatStore.renameChat(c.id, 'Seeds'); });
  await expect(page.locator('#side-ships .side-chat span')).toHaveText(['Seeds']);
});

test.describe('keyboard, phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test.beforeEach(async ({ page }) => {
    onlyAt('phone');
    await page.route(/supabase\.co\//, route => route.abort());
    await page.goto('./#/');
    await ready(page);
  });

  test('the closed menu is out of reach, and the open one holds the page still', async ({ page }) => {
    // Tab through the whole page: nothing in the closed menu takes focus.
    const inMenu = await page.evaluate(() => [...document.querySelectorAll('#app-sidebar a, #app-sidebar button')].some(n => n.checkVisibility({ visibilityProperty: true })));
    expect(inMenu).toBe(false);
    await page.locator('#mobile-sidebar-toggle').click();
    await expect(page.locator('#app-sidebar')).toHaveClass(/open/);
    await expect.poll(() => page.evaluate(() => document.querySelector('.app-main').inert)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator('#app-sidebar')).not.toHaveClass(/open/);
    expect(await page.evaluate(() => document.querySelector('.app-main').inert)).toBe(false);
  });

  test('a new project is named in the menu, which opens for it and closes after', async ({ page }) => {
    // Tapped, as a person does: the same tap once closed the menu again.
    await page.locator('.nc-cta[data-act="new-project"]').tap();
    await expect(page.locator('.side-rename')).toBeVisible();
    await expect(page.locator('.side-rename')).toBeFocused();
    await page.keyboard.type('Launch site');
    await page.keyboard.press('Enter');
    await expect(page.locator('#app-sidebar')).not.toHaveClass(/open/);
    expect(await page.evaluate(() => ChatStore.projects().some(p => p.name === 'Launch site'))).toBe(true);
  });

  test('the menu stays open when a chat in it is deleted, and when the answer is no', async ({ page }) => {
    await page.evaluate(() => { for (const text of ['One', 'Two']) ChatStore.addMessage(ChatStore.createChat().id, { role: 'user', text }); });
    await page.locator('#mobile-sidebar-toggle').click();
    for (const answer of ['no', 'yes']) {
      await page.locator('.side-ship-more[data-chat]').first().tap();
      await page.locator('#side-ship-menu [data-act="delete"]').tap();
      await page.locator(`.confirm-box [data-answer="${answer}"]`).tap();
      await expect(page.locator('.confirm-box')).toHaveCount(0);
      await expect(page.locator('#app-sidebar')).toHaveClass(/open/);
    }
    await expect(page.locator('.side-ship-more[data-chat]')).toHaveCount(1);
  });
});

// Every theme draws a border on text fields and lights it on focus. The
// search pop-up's field fills a framed row, so there it was a box in a box.
test('the search pop-up\'s field has no box of its own, in any theme', async ({ page }) => {
  await page.route(/supabase\.co\//, (route) => route.abort());
  await page.goto('/app/');
  await page.waitForFunction(() => typeof CommandPalette !== 'undefined' && !!Router.drawn());
  await page.evaluate(() => CommandPalette.open());
  const field = page.locator('#cmd-input');
  await expect(field).toBeFocused();
  const boxed = await page.evaluate(() => {
    const el = document.querySelector('#cmd-input'), out = [];
    for (const t of ['nice', 'nice-dark', 'hal-9000', 'grid', 'matrix', 'lcars', 'jarvis', 'cyberpunk', 'rx-78-2', '16bit', 'office', 'office-dark']) {
      document.documentElement.setAttribute('data-theme', t);
      const s = getComputedStyle(el);
      if (s.borderTopStyle !== 'none' || s.outlineStyle !== 'none' || s.boxShadow !== 'none') out.push(t);
    }
    return out;
  });
  expect(boxed).toEqual([]);

  // The Connectors page's search has a frame too, and one ring at most.
  await page.keyboard.press('Escape');
  await page.evaluate(() => Router.navigate('#/integrations'));
  const connectors = page.locator('#intg-mcp-search');
  await connectors.focus();
  for (const t of ['nice-dark', 'cyberpunk', 'rx-78-2', '16bit', 'office', 'office-dark']) {
    await page.evaluate((x) => document.documentElement.setAttribute('data-theme', x), t);
    expect(await connectors.evaluate((el) => { const s = getComputedStyle(el); return s.borderTopStyle + ' ' + s.outlineStyle; }), t).toBe('none none');
  }
});

test('the theme cards keep their own look and one ring, in every theme', async ({ page }) => {
  onlyAt('desktop');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.route(/supabase\.co\//, route => route.abort());
  await page.goto('./#/themes');
  await ready(page);
  await page.locator('.tcg').first().waitFor();
  const themes = await page.evaluate(() => Theme.list().map(t => t.id));
  for (const id of themes) {
    await setTheme(page, id);
    // A card pointed at leans; only the one in use has the ring.
    const other = page.locator(`.tcg:not(.active) .tcg-name`).nth(1);
    await other.hover();
    await expect(page.locator('.tcg.is-held')).toHaveCount(1);
    const got = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.tcg')];
      const face = (c) => getComputedStyle(c.querySelector('.tcg-face'));
      return {
        ringed: cards.filter(c => face(c).outlineStyle !== 'none').map(c => c.dataset.themeCard),
        square: cards.filter(c => parseFloat(face(c).borderTopLeftRadius) < 4).map(c => c.dataset.themeCard),
        // The words fit: a name uncut, two lines at most under the art.
        cut: cards.filter(c => {
          const n = c.querySelector('.tcg-name'), d = c.querySelector('.tcg-desc'), f = c.querySelector('.tcg-face');
          return n.scrollWidth > n.clientWidth || f.scrollHeight > f.clientHeight + 1
            || Math.round(d.scrollHeight / parseFloat(getComputedStyle(d).lineHeight)) > 2;
        }).map(c => c.dataset.themeCard),
        cores: cards.filter(c => !c.querySelector('.tcg-core > *') || !c.querySelector('.tcg-core').getBoundingClientRect().width).length,
      };
    });
    expect({ id, ...got }).toEqual({ id, ringed: [id], square: [], cut: [], cores: 0 });
  }
});

test('Card view shows one whole theme card, turned by its arrows and the arrow keys', async ({ page }) => {
  onlyAt('desktop');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route(/supabase\.co\//, route => route.abort());
  await page.goto('./#/themes');
  await ready(page);
  await page.locator('[data-view="card"]').click();
  // The card in the middle, if all of it is in the page's window.
  const middle = () => page.evaluate(() => {
    const deck = document.querySelector('.tcg-deck').getBoundingClientRect(), view = document.querySelector('#app-view').getBoundingClientRect();
    const mid = deck.left + deck.width / 2;
    const card = [...document.querySelectorAll('.tcg:not([hidden])')].find(c => { const r = c.getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - mid) < 2 && r.top >= view.top && r.bottom <= view.bottom; });
    return card ? card.dataset.themeCard : null;
  });
  const order = await page.locator('.tcg').evaluateAll(all => all.map(c => c.dataset.themeCard));
  const start = order.indexOf(await page.locator('.tcg.active').getAttribute('data-theme-card'));
  await expect.poll(middle).toBe(order[start]);
  await page.getByRole('button', { name: 'Next theme' }).click();
  await page.getByRole('button', { name: 'Next theme' }).click();
  await expect.poll(middle).toBe(order[start + 2]);
  await page.locator(`[data-theme-card="${order[start + 2]}"] .themes-use`).focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(middle).toBe(order[start + 1]);
  await expect(page.locator(`[data-theme-card="${order[start + 1]}"] .themes-use`)).toBeFocused();
  await page.locator('#themes-search').fill('#010');
  await expect.poll(middle).toBe('cyberpunk');
  // The only one left: nothing to turn to.
  await expect(page.locator('.tcg-turn:visible')).toHaveCount(0);
});

test("the context ring's words open in the prompt's own row, on one line, in every theme", async ({ page }) => {
  onlyAt('desktop');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');
  const ring = page.locator('#nc-ctx');
  await ring.waitFor({ state: 'visible', timeout: 30000 });
  const themes = await page.evaluate(() => Theme.list().map(t => t.id));
  for (const id of themes) {
    await setTheme(page, id);
    const at = () => page.evaluate(() => {
      const box = (q) => document.querySelector(q).getBoundingClientRect();
      const words = document.querySelector('.nc-ctx-text > span');
      return { row: box('.nc-toolbar').height, model: Math.round(box('.nc-model').left), modelW: Math.round(box('.nc-model').width),
        inRow: box('.nc-ctx-text').top >= box('.nc-toolbar').top && box('.nc-ctx-text').bottom <= box('.nc-toolbar').bottom,
        shown: words.clientWidth > 0 && words.scrollWidth <= words.clientWidth + 1 };
    });
    // Again if the theme's font lands between the two looks: that changes the
    // model's width once, where words that push it aside do so every time.
    await expect(async () => {
      await page.mouse.move(5, 5);
      await expect.poll(async () => (await at()).shown, { message: `${id} at rest` }).toBe(false);
      const rest = await at();
      await ring.locator('svg').hover();
      await expect.poll(async () => (await at()).shown, { message: `${id} hovered` }).toBe(true);
      expect({ id, ...(await at()) }).toEqual({ id, ...rest, inRow: true, shown: true });
    }).toPass({ timeout: 15000 });
  }
});

test('on a phone the theme cards are stacked, one to a row, the width of the page', async ({ page }) => {
  onlyAt('desktop');
  await page.route(/supabase\.co\//, route => route.abort());
  await page.goto('./#/themes');
  await ready(page);
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await page.locator('.tcg').first().waitFor();
    await expect.poll(() => page.evaluate(() => {
      const cards = [...document.querySelectorAll('.tcg')].map(c => c.getBoundingClientRect());
      const page_ = document.querySelector('.themes-wrap').getBoundingClientRect();
      return {
        rows: new Set(cards.map(c => Math.round(c.top))).size, cards: cards.length,
        fill: cards.every(c => Math.abs(c.left - page_.left) <= 1 && Math.abs(c.right - page_.right) <= 1),
        scrollsSideways: document.documentElement.scrollWidth > innerWidth,
      };
    })).toEqual({ rows: 12, cards: 12, fill: true, scrollsSideways: false });
  }
});

/** How many pixels in and around a control change by 3 to 1 or more, the least that shows, when the keyboard comes to it. */
async function ring(page, selector, wait) {
  const el = page.locator(selector).first();
  await el.waitFor({ state: 'attached' });
  const clip = await el.evaluate((e) => {
    const box = e.closest('label, .nc-who') || e;
    box.scrollIntoView({ block: 'center' });
    const r = box.getBoundingClientRect(), x = Math.max(0, r.x - 8), y = Math.max(0, r.y - 8);
    return { x, y, width: r.right + 8 - x, height: r.bottom + 8 - y };
  });
  const shot = async () => (await page.screenshot({ clip, scale: 'css' })).toString('base64');
  await page.keyboard.press('Shift');
  await el.focus();
  await page.waitForTimeout(wait);
  const on = await shot();
  await page.evaluate(() => document.activeElement.blur());
  await page.waitForTimeout(wait);
  const off = await shot();
  return page.evaluate(async (shots) => {
    const [a, b] = await Promise.all(shots.map(async (png) => {
      const img = new Image(), c = document.createElement('canvas'), x = c.getContext('2d');
      img.src = 'data:image/png;base64,' + png;
      await img.decode();
      [c.width, c.height] = [img.width, img.height];
      x.drawImage(img, 0, 0);
      return x.getImageData(0, 0, c.width, c.height).data;
    }));
    const light = (d, i) => [0.2126, 0.7152, 0.0722].reduce((n, w, k) => { const v = d[i + k] / 255; return n + w * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); }, 0.05);
    let n = 0;
    for (let i = 0; i < a.length; i += 4) { const x = light(a, i), y = light(b, i); if (Math.max(x, y) / Math.min(x, y) >= 3) n++; }
    return n;
  }, [off, on]);
}

/** Whether a control shows that the keyboard is on it. Safari on a busy machine draws the ring later, so it looks again, each time for longer. */
async function showsRing(page, selector) {
  for (let wait = 100; wait <= 1600; wait *= 2) if (await ring(page, selector, wait) >= 40) return true;
  return false;
}

test('every kind of control shows that the keyboard is on it', async ({ page }) => {
  onlyAt('desktop');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route(/supabase\.co\//, route => route.abort());
  await page.goto('./#/');
  await ready(page);
  const chat = await page.evaluate(() => {
    State.set('user', { id: 'keys-e2e', email: 'keys@e2e.test' }); State.set('guestMode', false);
    const [chat] = ['Plan my week', 'Opening day'].map(title => ChatStore.createChat({ title }));
    const reply = ChatStore.addMessage(chat.id, { role: 'assistant', text: 'Hello', model: 'claude-5-5-haiku' });
    ChatStore.updateMessage(chat.id, reply.id, { steps: [{ kind: 'search', title: 'Searched the web' }] });
    return chat.id;
  });
  // The ring itself, not the name that comes up beside some buttons.
  await page.addStyleTag({ content: '.side-tip { display:none !important; }' });
  const hidden = [];
  for (const [theme, hash, ...controls] of [
    ['nice-dark', '#/settings', '#set-high-contrast'],
    ['nice-dark', '#/models', '.vault-kind [aria-pressed="true"]', '.vault-toggle input:not(:disabled)'],
    ['nice-dark', '#/', '#nc-model .bp-cselect-trigger', '#side-search', '.nc-cta'],
    ['rx-78-2', '#/settings', '#btn-export-data', '#side-search', '#side-more-btn', '#set-high-contrast'],
    ['office', '#/settings', '#side-search', '#side-more-btn'],
    ['lcars', '#/settings', '#side-search', '#side-more-btn'],
    ['lcars', `#/chat/${chat}`, '.side-chat.active', '.app-mode-btn.is-on'],
    ['rx-78-2', `#/chat/${chat}`, '.nc-who-more', '.side-resizer'],
  ]) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    await setTheme(page, theme);
    for (const c of controls) if (!await showsRing(page, c)) hidden.push(`${theme} ${c}`);
  }
  expect(hidden).toEqual([]);
  // LCARS writes a row's name in black: it is read only on the row's own color.
  await setTheme(page, 'lcars');
  const row = page.locator('.side-chat:not(.active)').first();
  const fill = () => row.evaluate(e => getComputedStyle(e).backgroundColor);
  const was = await fill();
  await page.keyboard.press('Shift');
  await row.focus();
  await page.waitForTimeout(300);
  expect(await fill()).toBe(was);
});

test('a Windows contrast theme shows it on what is on, too', async ({ page }) => {
  chromiumOnly('only Windows has contrast themes');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ forcedColors: 'active', colorScheme: 'light', reducedMotion: 'reduce' });
  await page.route(/supabase\.co\//, route => route.abort());
  await page.goto('./#/');
  await ready(page);
  await page.evaluate(() => { State.set('user', { id: 'keys-e2e', email: 'keys@e2e.test' }); State.set('guestMode', false); });
  await page.addStyleTag({ content: '.side-tip { display:none !important; }' });
  const hidden = [];
  for (const [theme, hash, ...controls] of [
    ['nice-dark', '#/settings', '#set-high-contrast', '.app-mode-btn.is-on'],
    ['nice-dark', '#/models', '.bp-rarity-btn.active', '.vault-toggle input:not(:disabled)'],
    ['office', '#/settings', '.app-mode-btn.is-on', '.side-resizer'],
    ['rx-78-2', '#/settings', '#set-high-contrast'],
  ]) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    await setTheme(page, theme);
    for (const c of controls) if (!await showsRing(page, c)) hidden.push(`${theme} ${c}`);
  }
  expect(hidden).toEqual([]);
});
