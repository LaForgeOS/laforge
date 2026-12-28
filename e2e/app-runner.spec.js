import { test, expect } from './test.js';
import { readFileSync } from 'fs';
import { join } from 'path';

const headers = readFileSync(join(__dirname, '..', '_headers'), 'utf8');
function policy(path) {
  return headers.split('\n' + path + '\n')[1].split('\n\n')[0].match(/Content-Security-Policy: (.+)/)[1];
}

const files = {
  'schema.sql': 'CREATE TABLE notes(id INTEGER PRIMARY KEY, title TEXT, category TEXT);',
  'format.js': 'import _ from "lodash"; export const format = text => _.escape(text);',
  'server.js': `export async function handle(action, fields, db) {
    if (action === 'add') await db.run("INSERT INTO notes(title,category) VALUES (?,?)", [fields.title, fields.category]);
    if (action === 'remove') await db.run("DELETE FROM notes WHERE id=?", [fields.id]);
    return { notes: await db.all("SELECT * FROM notes ORDER BY id") };
  }`,
  'view.js': `import {format} from "./format.js";
  export function render(state) {
    return '<h1>Notes</h1><span hidden>Private</span><form data-action="add"><label>Title<input name="title" required></label>'
      + '<select aria-label="Category" name="category"><option>Work</option><option>Home</option></select>'
      + '<button type="submit">Add</button></form>'
      + state.notes.map(n => '<p>' + format(n.title) + ' <button data-action="remove" data-id="' + n.id + '">Delete</button></p>').join('');
  }`,
};

test.beforeEach(async ({ page, baseURL }) => {
  const local = new URL(baseURL).origin;
  await page.route(url => url.origin !== local, route => route.abort());
  await page.routeWebSocket(/.*/, socket => socket.close());
  for (const [path, url] of [['/app/*', /\/app\/(index\.html)?(\?.*)?$/], ['/public/app-audit.html', /\/public\/app-audit\.html(\?.*)?$/], ['/public/app-frame.html', /\/public\/app-frame\.html(\?.*)?$/]]) {
    await page.route(url, async route => {
      const res = await route.fetch();
      await route.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': policy(path) } });
    });
  }
  await page.goto('./#/');
  await page.evaluate(async () => {
    if (typeof AppRunner === 'undefined') await LazyViews.load('AppWorkbench');
  });
  await page.waitForFunction(() => typeof AppRunner !== 'undefined');
});

test('submits real controls and checks database rows independently in a disposable app', async ({ page }) => {
  const result = await page.evaluate(async project => {
    const app = await AppRunner.open(project);
    const initial = app.state;
    const before = await app.query('SELECT total_changes() AS n');
    const first = await app.act('add', { title: 'One & <two>', category: 'Home' });
    const inserted = await app.query('SELECT total_changes() AS n');
    await app.act('add', { title: "Three's", category: 'Work' });
    const rows = await app.query('SELECT * FROM notes ORDER BY id');
    const blocked = [];
    for (const sql of ['DELETE FROM notes', 'SELECT * FROM notes; DELETE FROM notes']) {
      try { await app.query(sql); } catch (e) { blocked.push(e.message); }
    }
    const after = await app.act('remove', { id: '2' });
    const reload = await app.act('load', {});
    const saved = await app.query('SELECT title FROM notes');
    app.close();
    const fresh = await AppRunner.open(project);
    const other = await fresh.query('SELECT * FROM notes');
    fresh.close();
    return { initial, before, first, inserted, rows, blocked, after, reload, saved, other };
  }, files);
  expect(result.initial.value).toEqual({ notes: [] });
  expect(result.initial.actions).toEqual(['add']);
  expect(result.initial.text).not.toContain('Private');
  expect(result.before).toEqual([{ n: 0 }]);
  expect(result.inserted).toEqual([{ n: 1 }]);
  expect(result.first.text).toContain('One & <two>');
  expect(result.first.actions).toEqual(['add', 'remove']);
  expect(result.rows).toEqual([{ id: 1, title: 'One & <two>', category: 'Home' }, { id: 2, title: "Three's", category: 'Work' }]);
  expect(result.blocked).toHaveLength(2);
  expect(result.after).toEqual(result.first);
  expect(result.reload).toEqual(result.after);
  expect(result.saved).toEqual([{ title: 'One & <two>' }]);
  expect(result.other).toEqual([]);
  await expect(page.locator('.nc-app-frame')).toHaveCount(0);
});

test('checks only painted text and buttons that can receive clicks', async ({ page }) => {
  const result = await page.evaluate(async project => {
    const html = '<h1>Notes</h1><section class="gone"><span>Invisible</span><button data-action="ghost">Ghost</button></section>'
      + '<span class="clear">Secret</span><span class="tiny">Tiny</span>'
      + '<button class="blocked" data-action="blocked">Read only</button><button data-action="real">Visible</button>';
    const app = await AppRunner.open({
      ...project,
      'style.css': '.gone{opacity:0}.clear{color:transparent}.tiny{font-size:0}.blocked{pointer-events:none}',
      'view.js': 'export function render(){return ' + JSON.stringify(html) + '}',
    });
    const state = app.state;
    const errors = [];
    for (const action of ['ghost', 'blocked']) {
      try { await app.act(action, {}); }
      catch (e) { errors.push(e.message); }
    }
    app.close();
    return { state, errors };
  }, files);
  expect(result.state.actions).toEqual(['real']);
  expect(result.state.text).toContain('Notes');
  expect(result.state.text).toContain('Read only');
  expect(result.state.text).toContain('Visible');
  expect(result.state.text).not.toMatch(/Invisible|Ghost|Secret|Tiny/);
  expect(result.errors).toHaveLength(2);
  for (const message of result.errors) expect(message).toContain('No available button');
});

test('a mounted preview responds to real clicks and displays errors inside the sandbox', async ({ page }) => {
  await page.evaluate(async project => {
    const mount = document.createElement('div');
    mount.id = 'preview-test';
    mount.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:white';
    document.body.appendChild(mount);
    window.preview = await AppRunner.open(project, { mount });
    mount.firstChild.style.cssText = 'width:100%;height:100%;border:none';
  }, { ...files, 'view.js': files['view.js'].replace('<form ', '<form method="POST" '),
    'style.css': 'h1 {color:rgb(150, 51, 11)}' });
  const iframe = page.frameLocator('#preview-test iframe');
  await expect(iframe.getByRole('heading')).toHaveCSS('color', 'rgb(150, 51, 11)');
  await expect(iframe.locator('form')).not.toHaveAttribute('method');
  await iframe.getByLabel('Title').fill('New note');
  await iframe.getByRole('button', { name: 'Add' }).click();
  await expect(iframe.getByText('New note')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.preview.state.value.notes.length)).toBe(1);
  await page.evaluate(() => window.preview.act('missing', {}).catch(() => {}));
  await expect(iframe.getByRole('alert')).toContainText('No available button');
  await iframe.getByRole('button', { name: 'Delete' }).click();
  await expect(iframe.getByText('New note')).toHaveCount(0);
  await expect(iframe.getByRole('alert')).toBeHidden();
  await page.evaluate(() => window.preview.close());
});

test('keeps execution opaque and rejects active HTML before insertion', async ({ page }) => {
  const reached = [];
  page.on('request', request => { if (request.url().includes('/preview-canary')) reached.push(request.url()); });
  const result = await page.evaluate(async project => {
    localStorage.setItem('app-test-private', 'hidden');
    const app = await AppRunner.open({
      ...project,
      'server.js': `export async function handle(action, fields, db) {
        return { html: fields.html || "", APIs: [typeof localStorage, typeof Worker, typeof fetch, typeof EventSource, typeof postMessage] };
      }`,
      'view.js': `export function render(state) {
        return state.html || '<form data-action="show"><input name="html"><button>Show</button></form>';
      }`,
    });
    const blocked = [];
    for (const html of [
      '<script>self.postMessage("fake")</script>', '<img src="/preview-canary.png">', '<svg onload="alert(1)"></svg>',
      '<button onclick="alert(1)">BAD</button>', '<form method="POST" action="/preview-canary"><button>BAD</button></form>',
      '<a href="/preview-canary">BAD</a>', '<div style="display:none">BAD</div>', '<input type="file">',
    ]) {
      try { await app.act('show', { html }); } catch (e) { blocked.push(e.message); }
    }
    const sandbox = document.querySelector('iframe.nc-app-frame').getAttribute('sandbox');
    const original = app.state;
    app.close();
    let cssError;
    try {
      await AppRunner.open({ ...project, 'style.css': '@import "/preview-canary.css"; button { background-image:url(/preview-canary.png) }' });
    } catch (e) { cssError = e.message; }
    return { blocked, sandbox, original, cssError };
  }, files);
  expect(result.original.value.APIs).toEqual(Array(5).fill('undefined'));
  expect(result.original.actions).toEqual(['show']);
  expect(result.blocked).toHaveLength(8);
  for (const msg of result.blocked) expect(msg).toContain('Unsupported');
  expect(result.sandbox).toBe('allow-scripts');
  expect(result.cssError).toContain('local styles');
  expect(reached).toEqual([]);
});

test('distinguishes a failed runtime download from app code and validation failures', async ({ page }) => {
  const failures = await page.evaluate(async project => {
    const errors = [];
    for (const overrides of [
      { 'server.js': 'import "unavailable";' },
      { 'schema.sql': 'CREATE TABLE invalid (' },
      { 'server.js': 'export function handle(){return [Infinity]}' },
      { 'view.js': 'export function render(){return "x".repeat(60001)}' },
      { '../server.js': 'no' },
    ]) {
      try { (await AppRunner.open({ ...project, ...overrides })).close(); }
      catch (e) { errors.push({ message: e.message, infrastructure: !!e.infrastructure }); }
    }
    const app = await AppRunner.open(project);
    for (const [action, fields] of [['add', {}], ['add', { wrong: 'x' }], ['remove', { id: '1' }]]) {
      try { await app.act(action, fields); }
      catch (e) { errors.push({ message: e.message, infrastructure: !!e.infrastructure }); }
    }
    app.close();
    const original = AppAssets.load;
    try {
      AppAssets.load = async () => { throw new Error('Network test'); };
      await AppRunner.open(project);
    } catch (e) { errors.push({ message: e.message, infrastructure: !!e.infrastructure }); }
    finally { AppAssets.load = original; }
    return errors;
  }, files);
  expect(failures).toHaveLength(9);
  expect(failures.slice(0, 8).every(e => !e.infrastructure)).toBe(true);
  expect(failures.at(-1)).toMatchObject({ infrastructure: true });
  await expect(page.locator('.nc-app-frame')).toHaveCount(0);
});

test('aborts an active worker and stops a hung app without affecting the next session', async ({ page }) => {
  const errors = await page.evaluate(async project => {
    const controller = new AbortController();
    const app = await AppRunner.open({
      ...project,
      'server.js': 'export function handle(action){ if(action === "add") while(true){} return {notes:[]}; }',
    }, { signal: controller.signal });
    const errors = [];
    const adding = app.act('add', { title: 'One' });
    setTimeout(() => controller.abort(), 100);
    try { await adding; } catch (e) { errors.push(e.name); }
    try { await AppRunner.open(project, { signal: controller.signal }); } catch (e) { errors.push(e.name); }
    try {
      await AppRunner.open({ ...project, 'server.js': 'export async function handle(){await new Promise(() => {})}' });
    } catch (e) { errors.push(e.message); }
    const fresh = await AppRunner.open(project);
    const rows = await fresh.query('SELECT * FROM notes');
    fresh.close();
    return { errors, rows };
  }, files);
  expect(errors.errors).toEqual(['AbortError', 'AbortError', 'The app took too long to respond.']);
  expect(errors.rows).toEqual([]);
  await expect(page.locator('.nc-app-frame')).toHaveCount(0);
});

test('checks native labels, references and axe findings in the isolated rendered view', async ({ page }) => {
  const result = await page.evaluate(async project => {
    const audit = async html => {
      const app = await AppRunner.open({
        ...project, 'view.js': 'export function render() { return ' + JSON.stringify(html) + '; }',
      }, { audit: true });
      try { return app.state.accessibility; } finally { app.close(); }
    };
    const good = await audit('<label>Title <input name="title"></label><input type="hidden" name="id">' +
      '<label for="list">Category</label><select id="list"><option>All</option></select>' +
      '<span id="note">Notes</span><textarea aria-labelledby="note"></textarea><button aria-label="Save">+</button>');
    const bad = await audit('<label>Title</label><input name="title" placeholder="Title">' +
      '<label for="choice">Choice</label><select id="choice"><option>All</option></select><p id="choice">Duplicate</p>' +
      '<textarea aria-labelledby="missing"></textarea><button aria-pressed="never">Save</button>');
    const styled = await AppRunner.open({
      ...project, 'view.js': 'export function render() { return "<p>Unreadable description</p>"; }',
      'style.css': 'p { color:#fafafa; background:#fff }',
    }, { audit: true });
    try { return { good, bad, contrast: styled.state.accessibility }; }
    finally { styled.close(); }
  }, files);
  expect(result.good).toEqual([]);
  expect(result.bad.join(' ')).toContain('Unconnected label');
  expect(result.bad.join(' ')).toContain('input "title" needs a nonempty label');
  expect(result.bad.join(' ')).toContain('broken aria-labelledby');
  expect(result.bad.join(' ')).toContain('aria-valid-attr-value');
  expect(result.contrast.join(' ')).toContain('color-contrast');
});

test('a legacy pass with an orphan label fails the last pre-deployment recheck', async ({ page }) => {
  const error = await page.evaluate(async project => {
    const broken = { ...project, 'view.js': project['view.js'].replace('<label>Title<input', '<label>Title</label><input').replace('required></label>', 'required>') };
    try {
      await AppCheck.recheck(broken, [{
        action:'add', fields:{title:'Maple',category:'Home'}, text:'Maple',
        sql:'SELECT title FROM notes', rows:[{ title:'Maple' }],
      }], {}, { signal:new AbortController().signal, active:()=>true });
    } catch (error) { return error.message; }
  }, files);
  expect(error).toMatch(/Accessibility.*label.*Check & fix/);
});

test('audits focus styling, keyboard actions and screen reader structure without moving focus', async ({ page }) => {
  const result = await page.evaluate(async project => {
    const composer = document.createElement('textarea');
    document.body.append(composer);
    composer.focus();
    const audit = async (html, css) => {
      const app = await AppRunner.open({
        ...project, 'view.js': 'export function render() { return ' + JSON.stringify(html) + '; }',
        'style.css': css,
      }, { audit: true });
      try { return app.state.accessibility.join('\n'); } finally { app.close(); }
    };
    const form = '<form data-action="add"><label>Title<input name="title"></label><button>Add</button></form>';
    const lost = await audit(form, 'form:focus-within input:focus { outline:0 } button:focus-visible {outline:none}');
    const good = await audit(form + '<button hidden disabled>Hidden</button>',
      'form { direction:rtl } :focus-visible {outline:none;box-shadow:0 0 0 3px navy}');
    const dead = await audit(form.replace('<button>', '<button type="button">') +
      '<span role="button">Cancel</span>', 'button {order:-1}');
    const reader = await audit('<h1>Tickets</h1><h3>New</h3><div aria-hidden="true">' + form + '</div>', '');
    return { lost, good, dead, reader, keptFocus: document.activeElement === composer };
  }, files);
  expect(result.keptFocus).toBe(true);
  expect(result.good).toBe('');
  expect(result.lost).toContain('no visible indicator on input');
  expect(result.lost).toContain('no visible indicator on button');
  expect(result.dead).toContain('Keyboard Enter cannot submit');
  expect(result.dead).toContain('Keyboard users cannot operate span');
  expect(result.dead).toContain('Focus order');
  expect(result.reader).toContain('Screen reader access');
  expect(result.reader).toContain('heading-order');
});

test('the publish recheck blocks CSS that silently reverses the keyboard sequence', async ({ page }) => {
  const issue = await page.evaluate(async project => {
    try {
      await AppCheck.recheck({ ...project, 'style.css': 'form{flex-direction:row-reverse}' }, [{
        action:'add', fields:{title:'Maple',category:'Home'}, text:'Maple',
        sql:'SELECT title FROM notes', rows:[{ title:'Maple' }],
      }], {}, { signal:new AbortController().signal, active:()=>true });
    } catch (e) { return e.message; }
  }, files);
  expect(issue).toMatch(/Accessibility.*Focus order.*Check & fix/);
});

test('blocks a previously verified app when a mobile action disappears or controls overlap', async ({ page }) => {
  const outcomes = await page.evaluate(async project => {
    const check = async css => {
      try {
        await AppCheck.recheck({ ...project, 'style.css': css }, [{
          action:'add', fields:{title:'Maple',category:'Home'}, text:'Maple',
          sql:'SELECT title FROM notes', rows:[{ title:'Maple' }],
        }], {}, { active: () => true, signal: new AbortController().signal });
        return 'pass';
      } catch (err) { return err.message; }
    };
    return [
      await check('@media(max-width:500px){form{display:none}}'),
      await check('form {position:relative} form button, form select {position:absolute;left:0;top:0}'),
      await check('form { overflow-x:auto } form label {min-width:700px}'),
    ];
  }, files);
  expect(outcomes[0]).toMatch(/Screenshot.*mobile.*hidden.*Check & fix/);
  expect(outcomes[1]).toMatch(/Screenshot.*Overlapping controls.*Check & fix/);
  expect(outcomes[2]).toBe('pass');
  await expect(page.locator('.nc-app-frame')).toHaveCount(0);
});

test('waits for a delayed viewport change before capture and restores desktop before each action', async ({ page }) => {
  const outcome = await page.evaluate(async project => {
    // Simulate cross-process resize delivery after the port acknowledgement.
    const delayed = document.createElement('style');
    delayed.textContent = '.nc-app-frame { width:1280px !important; height:800px !important }';
    document.head.appendChild(delayed);
    const observer = new MutationObserver(() => {
      const f = document.querySelector('.nc-app-frame');
      if (!f) return;
      const { width, height } = f.style;
      setTimeout(() => {
        delayed.textContent = '.nc-app-frame { width:' + width + ' !important; height:' + height + ' !important }';
      }, 75);
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['style'] });
    let app;
    try {
      app = await AppRunner.open({ ...project, 'style.css': '@media(max-width:500px){form{display:none}}' }, { audit: true });
      const mobile = app.state.visual.issues;
      const restored = document.querySelector('.nc-app-frame').clientWidth;
      const after = await app.act('add', {title:'Green',category:'Home'});
      return { mobile, restored, text:after.text };
    } finally {
      observer.disconnect();
      app?.close();
      delayed.remove();
    }
  }, files);
  expect(outcome.restored).toBe(1280);
  expect(outcome.mobile.join(' ')).toContain('mobile 390×844');
  expect(outcome.text).toContain('Green');
});
