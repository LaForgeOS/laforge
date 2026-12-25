/**
 * The themes library: what other people shared, shown and added on Themes,
 * and sharing from the Theme Editor. The database is stubbed by its
 * functions; the rules it keeps are its own.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
loadModule('lib/token-config.js');
loadModule('lib/model-catalog.js');
loadModule('lib/llm-config.js');
loadModule('lib/mode-menu.js');
loadModule('lib/core-reactor.js');
loadModule('lib/reactor-maker.js');
loadModule('lib/font.js');
loadModule('lib/theme-code.js');
loadModule('lib/custom-themes.js');
loadModule('nice.js');
loadModule('lib/theme-library.js');
loadModule('views/themes.js');
loadModule('views/theme-editor.js');

const theme = (name, more = {}) => ({ name, base: 'nice-dark', colors: { accent: '#f2a65a' }, fonts: {}, ...more });
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await Promise.resolve(); await new Promise(r => setTimeout(r, 0)); };
let el, db, calls, go;
const $ = (s) => document.querySelector(s);

beforeEach(() => {
  document.body.innerHTML = '<div id="head"></div><h1 id="app-page-head-title"></h1><div id="view"></div>';
  el = $('#view');
  ['myThemes', 'themeDrafts', 'themeBy', 'font'].forEach(k => localStorage.removeItem(Utils.KEYS[k]));
  calls = [];
  db = { library_themes_page: () => [{ no: 102, made_by: 'Ada', theme: theme('Harbor') }], library_themes_mine: () => [], is_admin: () => false };
  globalThis.SB = { client: { rpc: async (fn, args) => {
    calls.push([fn, args]);
    try { return { data: db[fn](args || {}), error: null }; } catch (error) { return { data: null, error }; }
  } } };
  State.set('user', null);
  Router.headActions = () => $('#head');
  go = vi.spyOn(Router, 'navigate').mockImplementation(() => {});
  globalThis.Notify = { toast: vi.fn() };
  globalThis.Confirm = { ask: vi.fn(async () => true) };
  Theme.set('nice-dark');
});
afterEach(() => { ThemesView.destroy(); ThemeEditorView.destroy(); go.mockRestore(); });
const open = async (tab = 'library') => { ThemesView.render(el, { tab }); await tick(); };
const fail = (code, message) => () => { throw { code, message }; };

// A press as a pointer makes it, `after` milliseconds from the last.
let now = 1000;
const press = (node, detail, after = detail > 1 ? 120 : 1000) => {
  const e = new MouseEvent('click', { bubbles: true, cancelable: true, detail });
  Object.defineProperty(e, 'timeStamp', { value: now += after });
  node.dispatchEvent(e);
};

describe('the library', () => {
  it('shows what was shared, with its number and maker, to anyone', async () => {
    await open();
    const card = $('.tcg');
    expect([card.querySelector('.tcg-name').textContent, card.querySelector('.tcg-no').textContent, card.querySelector('.tcg-facts').textContent]).toEqual(['Harbor', '#102', expect.stringContaining('ByAda')]);
    expect(calls.map(c => c[0])).toEqual(['library_themes_page']);
    expect($('.themes-tabs').textContent.replace(/\s+/g, ' ').trim()).toBe('ThemesLibrary');
  });

  it('adds a copy, kept with its number until it is changed', async () => {
    await open();
    $('[data-add]').click();
    const t = CustomThemes.list()[0];
    expect(t).toMatchObject({ name: 'Harbor', no: 102, by: 'Ada', custom: true });
    expect($('.tcg .themes-use').textContent).toBe('Use');
    expect(ThemeLibrary.add({ kept: CustomThemes.get(t.id), no: 102, by: 'Ada' })).toBe('');
    expect(CustomThemes.list()).toHaveLength(1);
    // A file can't claim a number.
    const file = CustomThemes.toFile(CustomThemes.get(t.id));
    expect(file).not.toContain('102');
    expect(CustomThemes.fromFile(file.replace('"theme": {', '"theme": { "lib": { "no": 1, "by": "La Forge" },')).lib).toBeUndefined();
    ThemeEditorView.render(el, { id: t.id });
    await tick();
    expect($('#te-share').textContent).toBe('#102 in the library, by Ada');
    expect($('#te-save').disabled).toBe(true);
    const name = $('.te-name');
    name.value = 'Mine now';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => requestAnimationFrame(() => r()));
    expect($('#te-share').textContent).toBe('Share to the library');
    $('#te-save').click();
    expect(CustomThemes.get(t.id).lib).toBeUndefined();
  });

  it('takes a double click on Add, or on its card, as one', async () => {
    await open();
    press($('.tcg-name'), 1); press($('.tl-look'), 2);
    expect($('.tl-look')).not.toBeNull();
    press($('.tl-look [data-add]'), 1); press($('.tl-look .themes-use'), 2);
    expect([CustomThemes.list().length, Theme.current(), go.mock.calls.length, !!$('.tl-look')]).toEqual([1, 'nice-dark', 0, true]);
    press($('.tl-look'), 1);
    expect($('.tl-look')).toBeNull();
    CustomThemes.remove(CustomThemes.list()[0].id);
    await open();
    press($('.tcg [data-add]'), 1); press($('.tcg .themes-use'), 2);
    expect([Theme.current(), go.mock.calls.length]).toEqual(['nice-dark', 0]);
    // An iPhone counts every press as the first.
    CustomThemes.remove(CustomThemes.list()[0].id);
    await open();
    press($('.tcg [data-add]'), 1); press($('.tcg .themes-use'), 1, 120);
    expect([Theme.current(), go.mock.calls.length]).toEqual(['nice-dark', 0]);
    press($('.tcg .themes-use'), 1);
    expect([Theme.current(), go.mock.calls.at(-1)[0]]).toEqual([CustomThemes.list()[0].id, '#/voice?start=tap']);
  });

  it('draws nothing a stranger slipped in', async () => {
    db.library_themes_page = () => [
      { no: 103, made_by: '<img src=x onerror=alert(1)>', theme: theme('<script>alert(1)</script>', { id: 'nice', lib: { no: 1 }, desc: '"><img src=x>', reactor: 'own', drawing: '<svg><script>alert(1)</script><circle r="5" onload="alert(1)"/></svg>', css: '.menu { background: url(//x.test) }', card: { picture: 'https://x.test/a.png' }, colors: { accent: 'url(//x.test)' } }) },
      { no: 104, made_by: 'Bo', theme: 'not a theme' }, { no: 105, made_by: 'Bo', theme: { name: 'x', base: 'nowhere' } }, null,
    ];
    await open();
    expect(el.querySelectorAll('.tcg')).toHaveLength(1);
    $('[data-look]').click();
    ['voice', 'card', 'chat'].forEach(tab => {
      $(`.tl-look [data-tab="${tab}"]`).click();
      expect(document.querySelectorAll('.tl-look :is(script, img), #view :is(script, img), [onload], [onerror]')).toHaveLength(0);
      expect($('.tl-look').innerHTML + el.innerHTML).not.toMatch(/x\.test/);
    });
    expect($('.tcg-name').textContent).toBe('<script>alert(1)</script>');
    expect($('.tcg-no').textContent).toBe('#103');
  });

  it('gets more from below the last one, and searches where they are kept', async () => {
    db.library_themes_page = ({ p_before }) => Array.from({ length: p_before ? 1 : 12 }, (_, i) => ({ no: (p_before || 130) - 1 - i, made_by: 'Ada', theme: theme('T' + i) }));
    await open();
    $('[data-shelf="more"]').click();
    await tick();
    expect(calls.at(-1)[1]).toEqual({ p_query: '', p_before: 118 });
    expect(el.querySelectorAll('.tcg')).toHaveLength(13);
    expect($('[data-shelf]')).toBeNull();
    vi.useFakeTimers();
    const box = $('#themes-search');
    ['pap', 'paper'].forEach(v => { box.value = v; box.dispatchEvent(new Event('input', { bubbles: true })); });
    db.library_themes_page = () => [];
    vi.advanceTimersByTime(400);
    vi.useRealTimers();
    await tick();
    expect(calls.filter(c => c[1] && c[1].p_query)).toEqual([['library_themes_page', { p_query: 'paper', p_before: null }]]);
    expect($('.themes-none').textContent).toBe('No theme matches “paper”.');
  });

  it('says plainly when it cannot be opened, and tries again', async () => {
    const works = db.library_themes_page;
    db.library_themes_page = fail('PGRST202', 'Could not find the function public.library_themes_page in the schema cache');
    await open();
    expect($('.themes-none').textContent).toBe('The library could not be opened. Try again.');
    db.library_themes_page = works;
    $('[data-shelf="again"]').click();
    await tick();
    expect(el.querySelectorAll('.tcg')).toHaveLength(1);
  });
});

describe('sharing one', () => {
  const start = async () => {
    CustomThemes.save({ id: 'my-skiff', ...theme('Skiff') });
    ThemeEditorView.render(el, { id: 'my-skiff' });
    await tick();
  };
  const send = async (by) => { $('#te-by').value = by; $('.te-send form').dispatchEvent(new Event('submit', { cancelable: true })); await tick(12); };

  it('asks for an account first', async () => {
    globalThis.AuthModal = { open: vi.fn() };
    await start();
    $('#te-send').click();
    expect(AuthModal.open).toHaveBeenCalledWith('Sign in to share themes');
    expect($('.te-send')).toBeNull();
    delete globalThis.AuthModal;
  });

  it('sends it under a name, never the email, and follows how it goes', async () => {
    State.set('user', { id: 'u1', email: 'someone@x.test', user_metadata: { display_name: 'someone' } });
    await start();
    $('#te-send').click();
    expect($('#te-by').value).toBe('');
    expect([$('.te-send a').textContent, $('.te-send a').href, $('.te-send a').target]).toEqual(['Terms', 'https://laforgeos.com/terms', '_blank']);
    await send('me@x.test');
    expect($('.te-send-says').textContent).toBe('Use a name, not an email address.');
    let row = null;
    db.library_theme_share = (a) => { row = { local_id: a.p_local_id, state: 'waiting', note: '', no: null, made_by: a.p_made_by, theme: a.p_theme, live: null }; return 'waiting'; };
    db.library_themes_mine = () => [row];
    await send('  Ben  ');
    const [, sent] = calls.find(c => c[0] === 'library_theme_share');
    expect(sent).toEqual({ p_local_id: 'my-skiff', p_theme: theme('Skiff'), p_made_by: 'Ben' });
    expect($('.te-send')).toBeNull();
    expect($('#te-share').textContent).toBe('Shared, and waiting to be acceptedTake it back');
    // Declined, with a note; then accepted, when it takes its number.
    Object.assign(row, { state: 'declined', note: 'Too <b>dim</b>' });
    await ThemeLibrary.shares(true);
    await start();
    expect($('#te-share p').textContent).toBe('Not accepted: Too <b>dim</b>');
    Object.assign(row, { state: 'accepted', note: '', no: 107, live: { fonts: {}, colors: { accent: '#f2a65a' }, base: 'nice-dark', name: 'Skiff' } });
    await ThemeLibrary.shares(true);
    expect(CustomThemes.list()[0].no).toBe(107);
    await start();
    expect($('#te-share').textContent).toBe('#107 in the libraryTake it out of the library');
    db.library_theme_unshare = () => null;
    db.library_themes_mine = () => [];
    $('#te-unsend').focus();
    $('#te-unsend').click();
    await tick(12);
    expect(CustomThemes.list()[0].no).toBeUndefined();
    expect($('#te-share').textContent).toBe('Share to the library');
    // That button is gone: the keyboard is on the one in its place.
    expect(document.activeElement).toBe($('#te-send'));
  });

  it('leaves the library when its maker deletes it, or stays in both', async () => {
    State.set('user', { id: 'u3', email: 'c@x.test' });
    db.library_themes_mine = () => [{ local_id: 'my-skiff', state: 'accepted', note: '', no: 109, made_by: 'Bo', theme: theme('Skiff'), live: theme('Skiff') }];
    await start();
    $('#te-delete').click();
    db.library_theme_unshare = fail('X', 'down');
    await tick(12);
    expect(Confirm.ask.mock.calls[0][0].message).toContain('It leaves the library too');
    expect(CustomThemes.list()).toHaveLength(1);
    expect(Notify.toast).toHaveBeenCalledWith('Not deleted', 'It could not be taken out. Try again.');
    db.library_theme_unshare = () => null;
    $('#te-delete').click();
    await tick(12);
    expect(calls.filter(c => c[0] === 'library_theme_unshare').at(-1)[1]).toEqual({ p_local_id: 'my-skiff' });
    expect(CustomThemes.list()).toHaveLength(0);
  });

  it('takes one out by a double press, not the next, which moves into its place', async () => {
    State.set('user', { id: 'u8', email: 'e@x.test' });
    let rows = ['my-one', 'my-two', 'my-three'].map(id => ({ local_id: id, state: 'declined', note: '', no: null, made_by: 'Ed', theme: theme(id), live: null }));
    db.library_themes_mine = () => rows;
    db.library_theme_unshare = ({ p_local_id }) => { rows = rows.filter(r => r.local_id !== p_local_id); return null; };
    await open();
    for (const [detail, left] of [[1, 2], [2, 2], [1, 1]]) {
      press($('[data-away]'), detail);
      await tick(12);
      expect(rows).toHaveLength(left);
    }
  });

  it('can be taken out from the library when its theme is not on this device', async () => {
    State.set('user', { id: 'u7', email: 'd@x.test' });
    CustomThemes.save({ id: 'my-skiff', ...theme('Skiff') });
    const row = (id, name, more) => ({ local_id: id, state: 'accepted', note: '', no: null, made_by: 'Di', theme: theme(name), live: null, ...more });
    let rows = [row('my-skiff', 'Skiff', { no: 110, live: theme('Skiff') }), row('my-gone', 'Gone <b>', { no: 111, live: theme('Gone') }), row('my-other', 'Other', { state: 'waiting' }), row('my-dim', 'Dim', { state: 'declined', note: 'Too dark' })];
    db.library_themes_mine = () => rows;
    db.library_theme_unshare = ({ p_local_id }) => { rows = rows.filter(r => r.local_id !== p_local_id); return null; };
    await open();
    const says = () => [...el.querySelectorAll('.themes-away li')].map(li => [...li.children].map(c => c.textContent).join(' | '));
    expect(says()).toEqual(['Gone <b> #111 | Take it out', 'Other Waiting | Take it back', 'Dim Not accepted: Too dark | Forget it']);
    // One with a number asks first, as in the Theme Editor.
    Confirm.ask.mockResolvedValueOnce(false);
    $('[data-away="my-gone"]').click();
    await tick(12);
    expect(says()).toHaveLength(3);
    $('[data-away="my-gone"]').click();
    await tick(12);
    expect(Confirm.ask.mock.calls[1][0].title).toBe('Take #111 out of the library?');
    expect(says()).toEqual(['Other Waiting | Take it back', 'Dim Not accepted: Too dark | Forget it']);
    expect(document.activeElement.dataset.away).toBe('my-other');
    // Chrome lets go of a button that is disabled: a failure gives it back.
    const down = fail('X', 'down');
    db.library_theme_unshare = (x) => { const i = document.body.appendChild(document.createElement('input')); i.focus(); i.remove(); return down(x); };
    $('[data-away="my-other"]').focus();
    $('[data-away="my-other"]').click();
    await tick(12);
    expect(Notify.toast).toHaveBeenCalledWith('Nothing changed', 'It could not be taken out. Try again.');
    expect(document.activeElement.dataset.away).toBe('my-other');
    // Only the library's page has them, and nothing where there are none.
    await open('yours');
    expect($('.themes-away')).toBeNull();
    rows = [];
    await ThemeLibrary.shares(true);
    await open();
    expect($('.themes-away').textContent.trim()).toBe('');
  });

  it('says that it stays there when it is deleted signed out', async () => {
    const asked = async () => { Confirm.ask.mockClear(); await start(); $('#te-delete').click(); await tick(12); return Confirm.ask.mock.calls[0][0].message; };
    // Nothing was ever shared from this device.
    expect(await asked()).toBe("This can't be undone.");
    localStorage.setItem(Utils.KEYS.themeBy, 'Bo');
    expect(await asked()).toBe("If you shared it, it stays in the library until you sign in and take it out. This can't be undone.");
  });

  it("shows the database's own reason, and keeps one hard to read at home", async () => {
    State.set('user', { id: 'u2', email: 'b@x.test' });
    await start();
    db.library_theme_share = fail('23514', 'Five of your themes are waiting. Share more once they are looked at');
    $('#te-send').click();
    await send('Bo');
    expect($('.te-send-says').textContent).toBe('Five of your themes are waiting. Share more once they are looked at.');
    $('.te-send .font-close').click();
    CustomThemes.save({ id: 'my-dim', ...theme('Dim', { colors: { bg: '#777777', text: '#888888' } }) });
    ThemeEditorView.render(el, { id: 'my-dim' });
    await tick();
    $('#te-send').click();
    expect($('.te-send')).toBeNull();
    expect(Notify.toast).toHaveBeenCalledWith('Not shared yet', expect.stringContaining('hard to read'));
  });
});

describe('accepting them', () => {
  const at = '2026-12-23T10:00:00.123456+00:00';
  beforeEach(() => {
    State.set('user', { id: 'admin', email: 'a@x.test' });
    db.is_admin = () => true;
    db.library_themes_waiting = () => [{ id: 'w1', no: null, made_by: 'Ines', theme: theme('Dusk', { words: 'greeting: Good evening', css: '.menu { color: #fff }' }), sent_at: at }];
  });

  it('keeps the keyboard on the tab that was pressed', async () => {
    await open('library');
    const tab = (k) => el.querySelector(`[data-tab-to="${k}"]`);
    go.mockImplementationOnce((to) => { expect(to).toBe('#/themes'); ThemesView.destroy(); el.innerHTML = ''; ThemesView.render(el, {}); });
    tab('yours').focus();
    tab('yours').click();
    expect(document.activeElement).toBe(tab('yours'));
    expect(tab('yours').getAttribute('aria-pressed')).toBe('true');
    // The library is drawn twice: on its way, and here.
    go.mockImplementationOnce(() => { ThemesView.destroy(); el.innerHTML = ''; ThemesView.render(el, { tab: 'library' }); });
    tab('library').focus();
    tab('library').click();
    await tick(12);
    expect(document.activeElement).toBe(tab('library'));
    // Opened another way, it takes the keyboard from nothing.
    document.activeElement.blur();
    await open('library');
    expect(document.activeElement).toBe(document.body);
  });

  it('is offered only to an admin', async () => {
    State.set('user', { id: 'someone', email: 's@x.test' });
    db.is_admin = () => false;
    await open('library');
    expect(el.querySelector('[data-tab-to="waiting"]')).toBeNull();
    expect(calls.some(c => c[0] === 'library_themes_waiting')).toBe(false);
    State.set('user', { id: 'admin2', email: 'a@x.test' });
    db.is_admin = () => true;
    await open('library');
    expect(el.querySelector('[data-tab-to="waiting"]').textContent).toBe('Waiting 1');
  });

  it('shows the code too, and decides on the version that was seen', async () => {
    db.library_theme_decide = () => 108;
    await open('waiting');
    $('[data-look]').click();
    $('.tl-look [data-tab="code"]').click();
    expect($('.tl-code').textContent).toContain('Good evening');
    expect($('.tl-code').textContent).toContain('.menu { color: #fff }');
    db.library_themes_waiting = () => [];
    $('[data-do="accept"]').click();
    await tick(12);
    expect(calls.find(c => c[0] === 'library_theme_decide')[1]).toEqual({ p_id: 'w1', p_sent_at: at, p_accept: true, p_note: '' });
    expect(Notify.toast).toHaveBeenCalledWith('Dusk is #108', 'It is in the library now.');
    expect($('.themes-none').textContent).toBe('No themes are waiting.');
  });

  it('is not done by the second press of a double on its card', async () => {
    db.library_theme_decide = () => 108;
    await open('waiting');
    press($('.tcg-name'), 1); press($('[data-do="accept"]'), 2);
    expect([calls.some(c => c[0] === 'library_theme_decide'), !!$('.tl-look')]).toEqual([false, true]);
    press($('[data-do="accept"]'), 1);
    await tick(12);
    expect(calls.filter(c => c[0] === 'library_theme_decide').length).toBe(1);
  });

  it('lists one that is no theme it can show, to be declined', async () => {
    const dusk = db.library_themes_waiting()[0], more = [
      { id: 'w2', no: 112, made_by: 'Bo', theme: { name: 'Odd <b>', base: 'nowhere' }, sent_at: at + '2' },
      { id: 'w3', no: null, made_by: 'Bo', theme: { base: 'nowhere' }, sent_at: at + '3' },
    ];
    let rows = [dusk, ...more];
    db.library_themes_waiting = () => rows;
    await open('waiting');
    const said = () => [...el.querySelectorAll('.themes-away li')].map(li => li.textContent.replace(/\s+/g, ' ').trim());
    expect(said()).toEqual(['Odd <b> by BoDecline', 'No name by BoDecline']);
    expect([el.querySelectorAll('.tcg').length, el.querySelector('[data-tab-to="waiting"]').textContent]).toEqual([1, 'Waiting 3']);
    db.library_theme_decide = ({ p_id }) => { rows = rows.filter(r => r.id !== p_id); return null; };
    $('.themes-away button').click();
    await tick(12);
    expect(calls.filter(c => c[0] === 'library_theme_decide').at(-1)[1]).toEqual({ p_id: 'w2', p_sent_at: at + '2', p_accept: false, p_note: 'It could not be read' });
    expect(Confirm.ask).not.toHaveBeenCalled();
    expect([said(), document.activeElement.textContent, el.querySelector('[data-tab-to="waiting"]').textContent]).toEqual([['No name by BoDecline'], 'Decline', 'Waiting 2']);
    // With only such ones waiting, the page does not say that none are.
    rows = [more[1]];
    await open('waiting');
    expect([said().length, $('.themes-none').hidden]).toEqual([1, true]);
  });

  it('declines with a note, and keeps the window when that fails', async () => {
    await open('waiting');
    $('[data-look]').click();
    $('.tl-note').value = 'Too dim';
    db.library_theme_decide = fail('40001', 'That theme was changed since you opened it. Look at it again');
    $('[data-do="decline"]').click();
    await tick(12);
    expect(calls.at(-1)[1]).toMatchObject({ p_accept: false, p_note: 'Too dim' });
    expect(Notify.toast).toHaveBeenCalledWith('Nothing changed', 'That theme was changed since you opened it. Look at it again.');
    expect($('.tl-look [data-do="accept"]').disabled).toBe(false);
  });
});
