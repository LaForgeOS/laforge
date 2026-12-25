import { test, expect } from './test.js';
import { onlyAt } from './devices.js';

/**
 * A chat in Arabic or Hebrew reads from the right: what is asked, the
 * reply's paragraphs, its lists with their marks and a quote's line, and
 * the message as it is typed. Code in it, and a chat in English, read
 * from the left as before. Only a browser can lay this out.
 */

const REPLY = 'مرحبا بالعالم! هذه قائمة قصيرة.\n\n- عنصر أول\n- عنصر ثان\n\n> اقتباس قصير.\n\n```js\nconst x = 1;\n```\n\n| الاسم | العدد |\n|---|---|\n| تفاح | ثلاثة |';

test('a chat in Arabic is laid out from the right, and one in English from the left', async ({ page }) => {
  onlyAt('desktop');
  await page.route(/supabase\.co\//, (route) => route.abort());
  await page.goto('./#/');
  await page.waitForFunction(() => typeof NiceChatView !== 'undefined' && !!document.querySelector('#app-view'), null, { timeout: 30000 });
  await page.evaluate((reply) => {
    State.set('user', { id: 'rtl-e2e', email: 'rtl@e2e.test' }); State.set('guestMode', false);
    const c = ChatStore.createChat();
    ChatStore.addMessage(c.id, { role: 'user', text: 'اكتب لي قائمة قصيرة.' });
    ChatStore.addMessage(c.id, { role: 'assistant', text: reply, model: 'gemini-2-5-flash' });
    ChatStore.addMessage(c.id, { role: 'user', text: 'In English now.' });
    ChatStore.addMessage(c.id, { role: 'assistant', text: 'A list:\n\n- First\n- Second\n\n> Quoted.\n\nمرحبا بالعالم!', model: 'gemini-2-5-flash' });
    Router.navigate('#/chat/' + c.id);
  }, REPLY);
  await page.waitForSelector('.nc-msg-assistant .nc-md li');
  const look = () => page.evaluate(() => {
    // The side a block's text starts at, by the gap its first line leaves on each.
    const side = (n) => {
      const r = document.createRange();
      r.selectNodeContents(n);
      const b = n.getBoundingClientRect(), t = r.getClientRects()[0];
      return b.right - t.right < t.left - b.left ? 'right' : 'left';
    };
    const css = (n) => getComputedStyle(n);
    return [...document.querySelectorAll('.nc-msg')].map((m) => {
      if (m.matches('.nc-msg-user')) return css(m.querySelector('.nc-bubble')).direction;
      const ul = m.querySelector('ul'), quote = m.querySelector('.monitor-quote'), pre = m.querySelector('pre'), cell = m.querySelector('td');
      return {
        first: side(m.querySelector('.nc-md > p')), last: side([...m.querySelectorAll('.nc-md > p')].filter(p => p.textContent.trim()).at(-1)),
        list: css(ul).direction, room: parseFloat(css(ul).paddingRight) > parseFloat(css(ul).paddingLeft) ? 'right' : 'left',
        line: parseFloat(css(quote).borderRightWidth) > 0 ? 'right' : 'left',
        ...(pre ? { code: css(pre).direction } : {}), ...(cell ? { cell: side(cell) } : {}),
      };
    });
  });
  expect(await look()).toEqual([
    'rtl', { first: 'right', last: 'right', list: 'rtl', room: 'right', line: 'right', code: 'ltr', cell: 'right' },
    'ltr', { first: 'left', last: 'right', list: 'ltr', room: 'left', line: 'left' },
  ]);
  // As it is typed, and as it is changed.
  await page.fill('#nc-input', 'شكرا جزيلا');
  await expect(page.locator('#nc-input')).toHaveCSS('direction', 'rtl');
  await page.fill('#nc-input', 'Thank you');
  await expect(page.locator('#nc-input')).toHaveCSS('direction', 'ltr');
  // Worked out for the box as one: line by line, a very long message lags.
  await expect(page.locator('#nc-input')).toHaveCSS('unicode-bidi', 'isolate');
});
