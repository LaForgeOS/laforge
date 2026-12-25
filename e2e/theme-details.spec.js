import { test, expect, setTheme } from './test.js';
import { SIZES, form, onlyAt, chromiumOnly } from './devices.js';

/**
 * What the readiness test of 24 Dec 2026 found wrong in one theme or
 * another, as it should look in all of them:
 *   - the hint in an empty field can be read,
 *   - what the browser draws itself (the clock in a time field) is dark on a
 *     dark page and light on a light one,
 *   - an alert that something failed is not the color of "Saved",
 *   - a list you open has its arrow, and "Add credit" its color,
 *   - in 16-BIT a name is as large as the line it is in, the code in the
 *     Theme Editor lies where it is typed, and a time has room on a phone,
 *   - what moves behind the page rests while another window is in front, and
 *     a long list of chats does not slow the start.
 */
test.beforeEach(async ({ page }) => {
  await page.route(/supabase\.co\//, (route) => route.abort());
});

const start = async (page, size = 'desktop') => {
  onlyAt(size);
  if (!form()) await page.setViewportSize(SIZES[size].viewport);
  await page.goto('./');
  await page.locator('#nc-input').waitFor({ state: 'visible', timeout: 30000 });
};
const themes = (page) => page.evaluate(() => Theme.THEMES.map(t => t.id));
// How far apart an element's words (or its hint's, or a dot) are from what they lie on.
const reads = (page, sel, pseudo = null, part = 'color') => page.evaluate(([sel, pseudo, part]) => {
  const e = document.querySelector(sel), cx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const under = []; for (let n = part === 'color' ? e : e.parentElement; n; n = n.parentElement) under.unshift(getComputedStyle(n).backgroundColor);
  const lay = (colors) => { cx.fillStyle = '#fff'; cx.fillRect(0, 0, 1, 1); for (const c of colors) { cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); } return [...cx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const lum = (c) => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const [a, b] = [lay(under), lay([...under, getComputedStyle(e, pseudo)[part]])].map(lum).sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}, [sel, pseudo, part]);
const dot = (page, sel) => reads(page, sel, null, 'backgroundColor');

test('the hint in an empty field can be read in every theme', async ({ page }) => {
  await start(page);
  await page.addStyleTag({ content: '* { transition:none !important; }' }); // fields fade from one theme's color to the next
  await page.evaluate(() => {
    const box = document.createElement('div'); box.id = 'hints';
    box.innerHTML = '<input class="search-input" placeholder="Search"><div class="auth-field"><input type="email" placeholder="you@example.com"><textarea placeholder="About"></textarea></div><input class="cmd-palette-input" placeholder="Search"><input class="memory-input" type="text" placeholder="Name">';
    document.querySelector('.app-main').append(box);
  });
  for (const id of await themes(page)) {
    await page.evaluate((t) => Theme.wear(Theme.list().find(x => x.id === t)), id);
    for (const sel of ['.search-input', '[type="email"]', 'textarea', '.cmd-palette-input', '.memory-input']) {
      expect.soft(await reads(page, `#hints ${sel}`, '::placeholder'), `${sel} in ${id}`).toBeGreaterThan(4.5);
    }
  }
});

test('what the browser draws itself goes dark and light with the theme', async ({ page }) => {
  await start(page);
  const scheme = () => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
  for (const id of await themes(page)) {
    await setTheme(page, id);
    expect(await scheme(), id).toBe(['nice', 'office'].includes(id) ? 'light' : 'dark');
  }
  await setTheme(page, 'nice');
  await page.evaluate(() => document.documentElement.setAttribute('data-contrast', 'high'));
  expect(await scheme()).toBe('dark');
});

test('an alert says by its color what kind it is, in every theme', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    for (const kind of ['go', 'stop', 'busy', 'info']) document.body.insertAdjacentHTML('beforeend', `<div class="notify-toast" data-kind="${kind}"><div class="notify-toast-bar"></div><strong class="notify-toast-title">Words</strong></div>`);
  });
  for (const id of await themes(page)) {
    await page.evaluate((t) => Theme.wear(Theme.list().find(x => x.id === t)), id);
    const colors = await page.evaluate((mono) => [...document.querySelectorAll('.notify-toast[data-kind]')]
      .map(n => mono ? getComputedStyle(n.querySelector('.notify-toast-title'), '::before').backgroundColor : getComputedStyle(n.querySelector('.notify-toast-bar')).backgroundColor), id.startsWith('nice'));
    expect(new Set(colors).size, id).toBe(4);
  }
});

test('a list you open has its arrow, and Add credit its color under the pointer', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    State.set('user', { id: 'theme-e2e', email: 'theme@e2e.test' }); State.set('guestMode', false);
    document.body.insertAdjacentHTML('beforeend', '<select id="a-list" class="filter-select"><option>Weekdays</option></select>');
  });
  for (const id of await themes(page)) {
    await page.evaluate((t) => Theme.wear(Theme.list().find(x => x.id === t)), id);
    const [own, arrow] = await page.evaluate(() => { const c = getComputedStyle(document.getElementById('a-list')); return [c.appearance === 'none', c.backgroundImage]; });
    if (own) expect(arrow, id).not.toBe('none');
  }
  await page.evaluate(() => Router.navigate('#/settings'));
  const add = page.locator('#btn-buy-tokens-settings');
  await add.waitFor();
  for (const id of ['office', 'office-dark', 'cyberpunk']) {
    await page.evaluate((t) => Theme.wear(Theme.list().find(x => x.id === t)), id);
    await add.hover();
    await expect.poll(() => reads(page, '#btn-buy-tokens-settings'), id).toBeGreaterThan(4.5);
  }
});

test('the letter on a profile, a link and the dot in a button stand out in every theme', async ({ page }) => {
  await start(page);
  await page.addStyleTag({ content: '* { transition:none !important; }' });
  await page.evaluate(() => document.querySelector('.app-main').insertAdjacentHTML('beforeend', '<div id="bits"><span class="profile-avatar">AL</span><p class="auth-sub">At <a href="#x">zapier.com</a></p><label class="auth-accept"><a href="#x">Terms</a></label><button class="btn btn-sm"><span class="status-dot dot-g"></span> Connected</button><button class="btn btn-sm btn-danger"><span class="status-dot dot-r"></span> Reconnect</button></div>'));
  for (const id of await themes(page)) {
    await page.evaluate((t) => Theme.wear(Theme.list().find(x => x.id === t)), id);
    for (const sel of ['.profile-avatar', '.auth-sub a', '.auth-accept a']) expect.soft(await reads(page, `#bits ${sel}`), `${sel} in ${id}`).toBeGreaterThan(4.5);
    for (const sel of ['.dot-g', '.dot-r']) expect.soft(await dot(page, `#bits ${sel}`), `${sel} in ${id}`).toBeGreaterThan(2.5); // the word beside it says the same
  }
});

test('16-BIT draws a name as large as its line, and code where it is typed', async ({ page }) => {
  await start(page);
  await setTheme(page, '16bit');
  const sizes = await page.evaluate(() => {
    document.querySelector('.app-main').insertAdjacentHTML('beforeend', '<div class="te-wrap" id="sizes"><h1 class="nc-greeting">Good morning, <span class="nc-greeting-name">Ada</span></h1><pre class="te-ink"><div><span class="v">#fff</span></div></pre><textarea class="te-src">#fff</textarea><div class="te-app"><p>Words</p></div></div>');
    const px = (sel) => parseFloat(getComputedStyle(document.querySelector('#sizes ' + sel)).fontSize);
    return { line: px('.nc-greeting'), name: px('.nc-greeting-name'), seen: px('.te-ink .v'), typed: px('.te-src'), preview: px('.te-app p'), app: px('.te-app') };
  });
  expect(sizes.name).toBe(sizes.line);
  expect(sizes.seen).toBe(sizes.typed);
  expect(sizes.preview).toBe(sizes.app);
});

test('16-BIT gives a time a line of its own on a phone', async ({ page }) => {
  await start(page, 'phone');
  await setTheme(page, '16bit');
  const [repeats, at] = await page.evaluate(() => {
    document.querySelector('.app-main').insertAdjacentHTML('beforeend', '<div class="sched-when" id="when"><label class="sched-field"><span>Repeats</span><select class="filter-select"><option>Weekdays</option></select></label><label class="sched-field"><span>At</span><input type="time" value="08:00"></label></div>');
    return [...document.querySelectorAll('#when .sched-field')].map(e => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, width: r.width }; });
  });
  expect(at.top).toBeGreaterThanOrEqual(repeats.bottom);
  expect(at.width).toBeGreaterThan(200);
});

test('what moves behind the page rests while another window is in front', async ({ page }) => {
  chromiumOnly('asks the browser for the animations it runs, the same in each');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await start(page);
  const moving = () => page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running').map(a => a.animationName));
  await page.evaluate(() => { location.hash = '#/library'; });
  await page.locator('#app-view .btn-primary').first().waitFor();
  for (const id of ['nice-dark', 'grid', 'cyberpunk', 'jarvis']) {
    await setTheme(page, id);
    await expect.poll(async () => (await moving()).length, id).toBeGreaterThan(0);
    await page.evaluate(() => { document.hasFocus = () => false; window.dispatchEvent(new Event('blur')); });
    await expect.poll(moving, id).toEqual([]);
    await page.evaluate(() => { document.hasFocus = () => true; window.dispatchEvent(new Event('focus')); });
    await expect.poll(async () => (await moving()).length, id).toBeGreaterThan(0);
  }
  // The Grid's cycles are slid, not laid out again on every frame.
  await setTheme(page, 'grid');
  const how = await page.evaluate(() => [...new Set(document.getAnimations().filter(a => /^tron/.test(a.animationName)).flatMap(a => a.effect.getKeyframes().flatMap(k => Object.keys(k))))]);
  expect(how).toContain('transform');
  expect(how.filter(k => /^(left|right|top|bottom|backgroundPosition)/.test(k))).toEqual([]);
});

// Safari's bars take room only with a mouse, and came after the rest was placed.
test('the scroll bar of wide code or a wide table lies over nothing', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const c = ChatStore.createChat();
    ChatStore.addMessage(c.id, { role: 'user', text: 'Show me' });
    const cells = (f) => `| ${[...Array(14).keys()].map(f).join(' | ')} |`;
    ChatStore.addMessage(c.id, { role: 'assistant', model: 'gemini-2-5-flash', text: `\`\`\`js\nconst line = "${'word '.repeat(90)}";\n\`\`\`\n\n${cells(i => `Column number ${i}`)}\n${cells(() => '---')}\n${cells(i => `a_long_value_${i}`)}\n\nWords after it.` });
    window.__wide = '#/chat/' + c.id;
    Router.navigate(window.__wide);
  });
  await page.locator('.nc-code pre').waitFor();
  // Opened again: the first time, other parts still arriving can have it placed twice.
  await page.evaluate(() => Router.navigate('#/'));
  await page.locator('.nc-code pre').waitFor({ state: 'detached' });
  await page.evaluate(() => Router.navigate(window.__wide));
  await page.locator('.nc-code pre').waitFor();
  await page.waitForTimeout(400);
  await expect.poll(() => page.evaluate(() => {
    const box = (q) => document.querySelector(q).getBoundingClientRect();
    const words = document.createRange(), md = document.querySelector('.nc-md');
    const last = [...md.querySelectorAll('p')].find(p => p.textContent.includes('Words after it.'));
    words.selectNodeContents(last);
    return [box('.nc-code-acts').top >= box('.nc-code pre').bottom, words.getBoundingClientRect().top >= box('.monitor-table-wrap').bottom];
  })).toEqual([true, true]);
});

test('a chat out of sight is not laid out, and one in sight keeps its whole focus ring', async ({ page }) => {
  await start(page);
  const margin = await page.evaluate(() => {
    State.set('user', { id: 'theme-e2e', email: 'theme@e2e.test' }); State.set('guestMode', false);
    for (let i = 0; i < 60; i++) { const c = ChatStore.createChat(); ChatStore.addMessage(c.id, { role: 'user', text: `Question ${i}` }); }
    return CSS.supports('overflow-clip-margin', '4px');
  });
  const row = page.locator('.side-chat-row').first();
  await row.waitFor();
  const [skips, room] = await row.evaluate((e) => { const c = getComputedStyle(e); return [c.contentVisibility, c.overflowClipMargin]; });
  if (margin) expect([skips, room]).toEqual(['auto', '4px']);
  else expect(skips || 'visible').toBe('visible');
});
