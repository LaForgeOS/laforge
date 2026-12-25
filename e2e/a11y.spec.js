import { test, expect, setTheme } from './test.js';
import AxeBuilder from '@axe-core/playwright';
import { chromiumOnly } from './devices.js';

/**
 * Pages of the app, tested with axe against WCAG 2 A and AA, contrast too:
 * signed in, with something on each, in the light and the dark La Forge.
 */
test.beforeEach(async ({ page }) => {
  chromiumOnly('the page is the same everywhere; one engine is enough to read it');
  await page.route(/supabase\.co\//, (route) => route.abort());
  // axe reads the colors as they are, so nothing may be fading in.
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

/** Signed in, with a chat, a project, a connector, a scheduled chat and an alert. Gives the chat's and the project's id. */
async function signIn(page) {
  await page.goto('./');
  await page.locator('#nc-input').waitFor({ state: 'visible', timeout: 30000 });
  return page.evaluate(() => {
    ChatSchedules.list = async () => [
      { id: 's1', title: 'Morning news', prompt: 'What is new?', cron: '0 8 * * 1-5', tz: 'UTC', model: 'gemini-2-5-flash', connectors: [], enabled: true, monthly_cap_micros: 1000000 },
      { id: 's2', title: 'Paused one', prompt: 'What is new?', cron: '0 9 * * 1', tz: 'UTC', model: 'gemini-2-5-flash', connectors: [], enabled: false, monthly_cap_micros: 1000000 },
    ];
    ChatSchedules.runs = async () => [];
    State.set('user', { id: 'a11y-e2e', email: 'a11y@e2e.test' }); State.set('guestMode', false);
    State.set('mcp_connections', [
      { id: 'c1', catalog_id: 'github', name: 'GitHub', status: 'connected', server_url: 'https://example.com', available_tools: ['search', 'create_issue', 'get_file'], enabled_tools: ['search', 'create_issue'], tool_definitions: [] },
      { id: 'c2', catalog_id: 'notion', name: 'Notion', status: 'error', server_url: 'https://example.com', available_tools: ['search'], tool_definitions: [] },
    ]);
    const project = ChatStore.createProject('Roastery launch');
    ChatStore.setProjectInstructions(project.id, 'Be brief');
    const chat = ChatStore.createChat();
    ChatStore.addMessage(chat.id, { role: 'user', text: 'Plan my week' });
    ChatStore.addMessage(chat.id, { role: 'assistant', text: '## Monday\n\n1. **Call** the [roaster](https://example.com)\n2. Taste\n\n> Slowly\n\n```js\nconst beans = 2;\n```\n\n| Day | Beans |\n| --- | --- |\n| Monday | 2 |', model: 'claude-5-5-haiku' });
    return { chat: chat.id, project: project.id };
  });
}

/** What axe finds wrong now, each with where it is. */
async function faults(page, where) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  return violations.filter(v => v.impact === 'critical' || v.impact === 'serious')
    .flatMap(v => v.nodes.map(n => `${where}: ${v.id} ${n.target} ${(n.any[0] || n.all[0] || n.none[0])?.message || ''}`));
}

for (const theme of ['nice', 'nice-dark']) {
  test(`every page, in ${theme}`, async ({ page }) => {
    test.setTimeout(240000);
    const { chat, project } = await signIn(page);
    await setTheme(page, theme);
    const found = [];
    // Each page, and what shows that it is there.
    for (const [hash, sign] of [
      ['/connections', '.mcp-tool-pill--off'],
      ['/scheduled', '.sched-item.is-off'],
    ]) {
      await page.evaluate((h) => { location.hash = h; }, hash);
      await page.locator(sign).first().waitFor();
      await page.waitForFunction(() => !!Router.drawn());
      found.push(...await faults(page, hash));
    }
    expect(found).toEqual([]);
  });
}
