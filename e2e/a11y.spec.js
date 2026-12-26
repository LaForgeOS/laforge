import { test, expect, setTheme, faults } from './test.js';
import { chromiumOnly } from './devices.js';

/**
 * Every page of the app and what opens over it, tested with axe as
 * site/accessibility.html says: with something on each page, in the light
 * and the dark LaForge. A new page or window gets its line here. Code, as
 * the desktop app has it, is in code-layout.spec.js.
 */
test.beforeEach(async ({ page }) => {
  chromiumOnly('the page is the same everywhere; one engine is enough to read it');
  await page.route(/supabase\.co\//, (route) => route.abort());
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

/** Each page, and what only it has. A word after a colon stands for one signIn made. */
const PAGES = [
  ['/', '.nc-cta'],
  ['/chat/:chat', '.nc-msg-assistant table'],
  ['/project/:project', '.nc-instr-edit'],
  ['/nice', '.nc-conductor-hint'],
  ['/shared/:shared', '.nc-shared-note'],
  ['/voice', '.voice-view'],
  ['/code', '.code-view #code-input'],
  ['/remote', '.remote-lead'],
  ['/connections', '.mcp-tool-pill--off'],
  ['/scheduled', '.sched-item.is-off'],
  ['/models', '.vault-model-card'],
  ['/themes', '.tcg'],
  ['/themes/library', '[data-tab-to="library"][aria-pressed="true"]'],
  ['/theme-editor', '.te-start'],
  ['/security', '#sec-signin'],
  ['/profile', '.profile-card'],
  ['/alerts', '.alerts-item'],
  ['/settings', '.settings-danger'],
  ['/billing', '.wallet-card'],
  ['/usage', '#usage-models'],
  ['/docs?s=models', '#docs-content table'],
  ['/no-such-page', '.app-empty'],
];

/** What opens over a page: the page, what is pressed in turn, and what is there then. */
const OVER = [
  ['/', ['#side-search'], '.cmd-palette-box'],
  ['/', ['#side-more-btn'], '#side-popover'],
  ['/', ['#nc-more'], '#nc-menu'],
  ['/', ['#nc-model .bp-cselect-trigger'], '#nc-model .bp-cselect-menu'],
  ['/chat/:chat', ['[data-act="chat-menu"]'], '.nc-chat-menu'],
  ['/chat/:chat', ['[data-act="chat-menu"]', '.nc-chat-menu [data-act="share"]'], '.confirm-box'],
  ['/chat/:chat', ['[data-act="chat-menu"]', '.nc-chat-menu [data-act="delete"]'], '.confirm-box'],
  ['/chat/:chat', ['[data-act="edit"]'], '.nc-msg-editing'],
  ['/chat/:chat', ['[data-act="artifact"]'], '.nc-side'],
  ['/project/:project', ['.nc-instr-edit'], '#nc-instr-text'],
  ['/connections', ['#btn-add-custom-mcp'], '#modal-add-mcp .modal-box'],
  ['/connections', ['.mcp-tools-btn'], '.tool-pick-box'],
  ['/connections', ['.mcp-disconnect-btn'], '[aria-labelledby="disconnect-title"]'],
  ['/scheduled', ['[data-act="new"]'], '#sched-form'],
  ['/security', ['#sec-password'], '#am-rs-now'],
  ['/settings', ['#btn-font'], '.font-picker'],
  ['/settings', ['#btn-show-shortcuts'], '#shortcut-help .modal-box'],
  ['/settings', ['#btn-delete-account'], '#modal-delete-account .modal-box'],
  ['/theme-editor', ['.te-start', '#te-voice'], '.te-voices'],
  ['/theme-editor', ['.te-start', 'button[data-side="code"]'], '.te-code'],
];

const open = async (page) => {
  await page.goto('./');
  await page.locator('#nc-input').waitFor({ state: 'visible', timeout: 30000 });
};

/** Signed in, with a chat, a project, connectors, scheduled chats and an alert. Gives the ids PAGES and OVER name. */
async function signIn(page) {
  await open(page);
  return page.evaluate(async () => {
    const plan = { prompt: 'What is new?', cron: '0 8 * * 1-5', tz: 'UTC', model: 'gemini-2-5-flash', connectors: [], monthly_cap_micros: 1000000 };
    ChatSchedules.list = async () => [{ ...plan, id: 's1', title: 'Morning news', enabled: true }, { ...plan, id: 's2', title: 'Paused', enabled: false }];
    ChatSchedules.runs = async () => [];
    State.set('user', { id: 'a11y-e2e', email: 'a11y@e2e.test' }); State.set('guestMode', false);
    const conn = { server_url: 'https://example.com', available_tools: ['search', 'create_issue', 'get_file'], enabled_tools: ['search', 'create_issue'], tool_definitions: [] };
    State.set('mcp_connections', [{ ...conn, id: 'c1', catalog_id: 'github', name: 'GitHub', status: 'connected' }, { ...conn, id: 'c2', catalog_id: 'notion', name: 'Notion', status: 'error' }]);
    State.set('notifications', [{ id: 'n1', title: 'Notion needs you', message: 'Connect it again.', type: 'warning', read: false, created_at: new Date().toISOString() }]);
    const project = ChatStore.createProject('Roastery launch');
    ChatStore.setProjectInstructions(project.id, 'Be brief');
    const chat = ChatStore.createChat();
    ChatStore.addMessage(chat.id, { role: 'user', text: 'Plan my week' });
    ChatStore.addMessage(chat.id, { role: 'assistant', model: 'claude-5-5-haiku', text: '## Monday\n\n1. **Call** the [roaster](https://example.com)\n2. Taste\n\n> Slowly\n\n```js\nconst beans = 2;\n```\n\n| Day | Beans |\n| --- | --- |\n| Monday | 2 |' });
    const { url } = await ChatShare.link(chat, ChatStore.messages(chat.id));
    return { chat: chat.id, project: project.id, shared: url.split('/shared/')[1] };
  });
}

/** Goes to a page, and waits for `sign`. */
async function go(page, path, sign, ids) {
  await page.evaluate((h) => { location.hash = h; }, path.replace(/:(\w+)/, (_, k) => ids[k]));
  await page.locator(sign).filter({ visible: true }).first().waitFor();
}

for (const theme of ['nice', 'nice-dark']) {
  test(`every page, in ${theme}`, async ({ page }) => {
    test.setTimeout(180000);
    const ids = await signIn(page);
    await setTheme(page, theme);
    const found = [];
    for (const [path, sign] of PAGES) {
      await go(page, path, sign, ids);
      found.push(...await faults(page, path));
    }
    expect(found).toEqual([]);
  });

  test(`what opens over a page, in ${theme}`, async ({ page }) => {
    test.setTimeout(180000);
    const found = [];
    for (const [path, presses, there] of OVER) {
      const ids = await signIn(page);
      await setTheme(page, theme);
      await go(page, path, presses[0], ids);
      for (const press of presses) await page.locator(press).filter({ visible: true }).first().click();
      await page.locator(there).first().waitFor();
      found.push(...await faults(page, `${path} ${there}`));
    }
    expect(found).toEqual([]);
  });

  test(`signed out, in ${theme}`, async ({ page }) => {
    await open(page);
    await setTheme(page, theme);
    await page.evaluate(() => Notify.send({ title: 'Could not save', message: 'Try again.', type: 'error' }));
    await page.locator('.notify-toast').waitFor();
    const found = await faults(page, 'home, with a notice');
    await page.evaluate(() => AuthModal.open());
    for (const press of ['', 'Sign up', 'Sign in', 'Forgot password?']) {
      if (press) await page.locator('.auth-modal').getByText(press, { exact: true }).filter({ visible: true }).first().click();
      await page.locator('.auth-modal').waitFor();
      found.push(...await faults(page, `the sign-in window ${press}`));
    }
    expect(found).toEqual([]);
  });
}
