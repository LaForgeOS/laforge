// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';
import { EventEmitter } from 'events';

const require = createRequire(import.meta.url);
const C = require('../computer-host.js');
const { barHtml, STOP_URL } = require('../computer-bar.js');

const MBP = { id: 1, bounds: { x: 0, y: 0, width: 1512, height: 982 }, scaleFactor: 2 };

describe('screenshot sizes', () => {
  it('fits a Retina laptop screen in about 1280 pixels and under 1400 image tokens, keeping its shape', () => {
    const g = C.geometry(MBP);
    expect(g.imageWidth).toBeLessThanOrEqual(1280);
    expect(C.imageTokens(g.imageWidth, g.imageHeight)).toBeLessThanOrEqual(1400);
    expect(g.imageWidth / g.imageHeight).toBeCloseTo(1512 / 982, 2);
    // Not needlessly small.
    expect(g.imageWidth).toBeGreaterThan(1200);
  });

  it('gives a Retina screen and a plain one of the same size in points the same picture', () => {
    const plain = C.geometry({ ...MBP, scaleFactor: 1 });
    const retina = C.geometry(MBP);
    expect([plain.imageWidth, plain.imageHeight]).toEqual([retina.imageWidth, retina.imageHeight]);
  });

  it('never makes a small picture larger, and fits tall ones by their height', () => {
    expect(C.fitSize(800, 600)).toEqual({ width: 800, height: 600 });
    const tall = C.fitSize(1080, 1920);
    expect(tall.height).toBeLessThanOrEqual(1280);
    expect(C.imageTokens(tall.width, tall.height)).toBeLessThanOrEqual(1400);
    expect(tall.width / tall.height).toBeCloseTo(1080 / 1920, 2);
  });

  it('fits common screens', () => {
    for (const [w, h] of [[1920, 1080], [2560, 1440], [3840, 2160], [1440, 900], [5120, 2880], [3440, 1440]]) {
      const s = C.fitSize(w, h);
      expect(Math.max(s.width, s.height)).toBeLessThanOrEqual(1280);
      expect(C.imageTokens(s.width, s.height)).toBeLessThanOrEqual(1400);
      expect(s.width / s.height).toBeCloseTo(w / h, 1);
    }
  });
});

describe('coordinates', () => {
  const g = C.geometry(MBP);

  it('maps the screenshot\'s corners and middle to the display\'s points', () => {
    expect(C.toScreen(g, 0, 0)).toEqual({ x: 0, y: 0 });
    const mid = C.toScreen(g, g.imageWidth / 2, g.imageHeight / 2);
    expect(mid.x).toBeCloseTo(756, 0);
    expect(mid.y).toBeCloseTo(491, 0);
    const far = C.toScreen(g, g.imageWidth, g.imageHeight);
    expect(far.x).toBeLessThan(1512);
    expect(far.y).toBeLessThan(982);
    expect(far.x).toBeGreaterThan(1510);
  });

  it('adds the display\'s origin, for a display that is not at 0,0', () => {
    const side = C.geometry({ id: 2, bounds: { x: -1920, y: -200, width: 1920, height: 1080 }, scaleFactor: 1 });
    const p = C.toScreen(side, 640, 360);
    expect(p.x).toBeCloseTo(-1920 + 960, 0);
    expect(p.y).toBeCloseTo(-200 + 540, 0);
    expect(C.toImage(side, p.x, p.y)).toEqual({ x: 640, y: 360 });
  });

  it('maps back from the display to the screenshot, and says when a point is off it', () => {
    const p = C.toScreen(g, 321, 123);
    expect(C.toImage(g, p.x, p.y)).toEqual({ x: 321, y: 123 });
    expect(C.toImage(g, 5000, 10)).toBeNull();
  });

  it('refuses points outside the screenshot or that are not numbers', () => {
    expect(() => C.toScreen(g, -1, 10)).toThrow(/outside the screenshot/);
    expect(() => C.toScreen(g, g.imageWidth + 5, 10)).toThrow(/outside the screenshot/);
    expect(() => C.toScreen(g, '10', 10)).toThrow(/numbers/);
    expect(() => C.toScreen(g, NaN, 10)).toThrow(/numbers/);
  });

  it('turns a zoom region into the display\'s pixels, in either corner order', () => {
    const r = C.zoomRect(g, [g.imageWidth / 2, 0, 0, g.imageHeight / 2]);
    expect(r.x).toBe(0);
    expect(r.y).toBe(0);
    expect(r.width).toBeCloseTo(1512, -1);   // half the display's 3024 pixels
    expect(r.height).toBeCloseTo(982, -1);
    expect(() => C.zoomRect(g, [10, 10, 11, 11])).toThrow(/too small/);
    expect(() => C.zoomRect(g, [1, 2, 3])).toThrow(/region/);
  });
});

describe('keys', () => {
  const F = C.FLAGS;
  it('reads shortcuts and key names the way models write them', () => {
    expect(C.parseKeys('cmd+s')).toEqual([{ code: C.KEY_CODES.s, flags: F.cmd, label: 'cmd+s' }]);
    expect(C.parseKeys('Return')[0].code).toBe(36);
    expect(C.parseKeys('Enter')[0].code).toBe(36);
    expect(C.parseKeys('ctrl+shift+Tab')[0]).toMatchObject({ code: 48, flags: F.ctrl | F.shift });
    expect(C.parseKeys('Down Down Return').map(k => k.code)).toEqual([125, 125, 36]);
    expect(C.parseKeys('super+space')[0]).toMatchObject({ code: 49, flags: F.cmd });
    expect(C.parseKeys('Page_Down')[0].code).toBe(121);
    expect(C.parseKeys('BackSpace')[0].code).toBe(51);
    expect(C.parseKeys('Delete')[0].code).toBe(117);
    expect(C.parseKeys('alt+F4')[0]).toMatchObject({ code: 118, flags: F.alt });
    expect(C.parseKeys('ArrowUp')[0].code).toBe(126);
  });

  it('takes a capital letter as that letter with shift, and cmd++ as cmd with plus', () => {
    expect(C.parseKeys('cmd+T')[0]).toMatchObject({ code: C.KEY_CODES.t, flags: F.cmd | F.shift });
    expect(C.parseKeys('cmd++')[0]).toMatchObject({ code: C.KEY_CODES['='], flags: F.cmd | F.shift });
  });

  it('refuses unknown keys, bare modifiers and nothing, saying what to do', () => {
    expect(() => C.parseKeys('cmd+banana')).toThrow(/not a key/);
    expect(() => C.parseKeys('hyper+a')).toThrow(/not a modifier/);
    expect(() => C.parseKeys('cmd')).toThrow(/only a modifier/);
    expect(() => C.parseKeys('  ')).toThrow(/which keys/);
    expect(() => C.parseKeys('!')).toThrow(/type action/);
  });

  it('reads modifiers held during a click', () => {
    expect(C.modifierFlags('')).toBe(0);
    expect(C.modifierFlags('cmd+shift')).toBe(F.cmd | F.shift);
    expect(C.modifierFlags('option')).toBe(F.alt);
    expect(() => C.modifierFlags('a')).toThrow(/not a modifier/);
  });
});

describe('which apps, and how', () => {
  const own = { pid: 42, bundleId: 'com.laforgeos.desktop' };
  it('lets browsers be seen only, terminals and IDEs be clicked, and other apps be used', () => {
    expect(C.tierOf({ bundleId: 'com.apple.Safari' }, own)).toBe('see');
    expect(C.tierOf({ bundleId: 'com.google.Chrome.canary' }, own)).toBe('see');
    expect(C.tierOf({ bundleId: 'company.thebrowser.Browser' }, own)).toBe('see');
    expect(C.tierOf({ bundleId: 'com.apple.Terminal' }, own)).toBe('click');
    expect(C.tierOf({ bundleId: 'com.microsoft.VSCode' }, own)).toBe('click');
    expect(C.tierOf({ bundleId: 'com.jetbrains.intellij' }, own)).toBe('click');
    expect(C.tierOf({ bundleId: 'dev.warp.Warp-Stable' }, own)).toBe('click');
    expect(C.tierOf({ bundleId: 'com.apple.TextEdit' }, own)).toBe('full');
    expect(C.tierOf({ name: 'Something with no bundle' }, own)).toBe('full');
  });

  it('never uses La Forge itself, password managers or the system\'s password prompts', () => {
    expect(C.tierOf({ pid: 42, bundleId: 'x.y' }, own)).toBe('never');
    expect(C.tierOf({ bundleId: 'com.laforgeos.desktop' }, own)).toBe('never');
    expect(C.tierOf({ bundleId: 'com.1password.1password' }, own)).toBe('never');
    expect(C.tierOf({ bundleId: 'com.apple.Passwords' }, own)).toBe('never');
    expect(C.tierOf({ bundleId: 'com.apple.SecurityAgent' }, own)).toBe('never');
    expect(C.tierOf(null, own)).toBe('never');
  });

  it('lets a click-only app have plain left clicks and scrolling, not keys, other buttons, modifier clicks or drags', () => {
    const can = (action, input) => C.allows('click', C.needOf(action, input));
    expect(can('click', {})).toBe(true);
    expect(can('double_click', {})).toBe(true);
    expect(can('scroll', {})).toBe(true);
    expect(can('move', {})).toBe(true);
    expect(can('click', { button: 'right' })).toBe(false);
    expect(can('click', { modifiers: 'cmd' })).toBe(false);
    expect(can('drag', {})).toBe(false);
    expect(can('type', {})).toBe(false);
    expect(can('key', {})).toBe(false);
    expect(C.allows('see', 'click')).toBe(false);
    expect(C.allows('full', 'full')).toBe(true);
  });
});

describe('what is never typed', () => {
  it('knows a password field and fields that ask for codes or payment details', () => {
    expect(C.sensitiveField({ role: 'AXTextField', subrole: 'AXSecureTextField' })).toMatch(/password field/);
    expect(C.sensitiveField({ role: 'AXTextField', placeholder: 'Card number' })).toMatch(/payment/);
    expect(C.sensitiveField({ role: 'AXTextField', label: 'CVC' })).toBeTruthy();
    expect(C.sensitiveField({ role: 'AXTextField', description: 'Verification code' })).toBeTruthy();
    expect(C.sensitiveField({ role: 'AXTextArea', title: 'Notes' })).toBeNull();
    expect(C.sensitiveField(null)).toBeNull();
  });

  it('knows a card number by its check digit, not by any long number', () => {
    expect(C.hasCardNumber('pay with 4111 1111 1111 1111 please')).toBe(true);
    expect(C.hasCardNumber('5500-0000-0000-0004')).toBe(true);
    expect(C.hasCardNumber('4111 1111 1111 1112')).toBe(false);
    expect(C.hasCardNumber('Call 020 7946 0958')).toBe(false);
    expect(C.hasCardNumber('Hello from La Forge')).toBe(false);
  });
});

/* A host with a fake helper, screen and user. */
function setup(over = {}) {
  const apps = {
    textedit: { pid: 101, bundleId: 'com.apple.TextEdit', name: 'TextEdit', path: '/System/Applications/TextEdit.app' },
    safari: { pid: 102, bundleId: 'com.apple.Safari', name: 'Safari' },
    terminal: { pid: 103, bundleId: 'com.apple.Terminal', name: 'Terminal' },
    notes: { pid: 104, bundleId: 'com.apple.Notes', name: 'Notes' },
    laforge: { pid: 42, bundleId: 'com.laforgeos.desktop', name: 'La Forge' },
  };
  const state = { at: apps.textedit, front: apps.textedit, trusted: true, focus: { role: 'AXTextArea' }, cursor: { x: 10, y: 20 }, fail: null };
  const calls = [];
  const helper = {
    call: vi.fn(async (cmd, args) => {
      calls.push([cmd, args]);
      if (state.fail && state.fail[0] === cmd) throw new Error(state.fail[1]);
      switch (cmd) {
        case 'info': return { trusted: state.trusted };
        case 'appAt': return typeof state.at === 'function' ? state.at(args) : state.at;
        case 'frontmost': return state.front;
        case 'focus': return state.focus;
        case 'cursor': return state.cursor;
        case 'resolve': if (args.name === 'TextEdit') return apps.textedit; throw new Error('ENOAPP');
        default: return {};
      }
    }),
  };
  const img = (w, h) => ({
    isEmpty: () => false,
    getSize: () => ({ width: w, height: h }),
    resize: ({ width, height }) => img(width, height),
    crop: (r) => img(r.width, r.height),
    toJPEG: () => Buffer.from('JPEG' + w + 'x' + h),
  });
  const ask = vi.fn(async () => true);
  const indicator = { show: vi.fn(), hide: vi.fn() };
  const onStop = vi.fn();
  let enabled = true;
  const host = C.createComputerHost({
    helper,
    display: () => MBP,
    capture: vi.fn(async ({ width, height }) => img(width, height)),
    enabled: () => enabled,
    screenAccess: () => 'granted',
    ask, indicator, onStop,
    own: { pid: 42, bundleId: 'com.laforgeos.desktop' },
    // The Mac's keys and words, whatever system runs the tests.
    platform: 'darwin',
    sleep: async () => {},
    ...over,
  });
  const sent = (cmd) => calls.filter(c => c[0] === cmd).map(c => c[1]);
  return { host, helper, apps, state, ask, indicator, onStop, sent, setEnabled: (v) => { enabled = v; } };
}

describe('the computer host', () => {
  it('does nothing while computer control is off', async () => {
    const t = setup();
    t.setEnabled(false);
    await expect(t.host.act('screenshot')).rejects.toMatchObject({ code: 'EOFF' });
    expect(t.indicator.show).not.toHaveBeenCalled();
  });

  it('takes a screenshot at the fitted size, as a JPEG, and shows the bar', async () => {
    const t = setup();
    const g = C.geometry(MBP);
    const r = await t.host.act('screenshot');
    expect([r.width, r.height]).toEqual([g.imageWidth, g.imageHeight]);
    expect(r.image).toBe('data:image/jpeg;base64,' + Buffer.from('JPEG' + g.imageWidth + 'x' + g.imageHeight).toString('base64'));
    expect(t.indicator.show).toHaveBeenCalledTimes(1);
    t.host.end();
    expect(t.indicator.hide).toHaveBeenCalledTimes(1);
  });

  it('says how to grant Screen Recording when macOS has refused it', async () => {
    const t = setup({ screenAccess: () => 'denied' });
    await expect(t.host.act('screenshot')).rejects.toMatchObject({ code: 'EPERM', message: expect.stringContaining('Screen & System Audio Recording') });
  });

  it('asks the user once per app, then clicks at the display point for the screenshot point, only in that app', async () => {
    const t = setup();
    const g = C.geometry(MBP);
    const r = await t.host.act('click', { x: g.imageWidth / 2, y: g.imageHeight / 2 });
    expect(r).toEqual({ done: true, app: 'TextEdit' });
    expect(t.ask).toHaveBeenCalledTimes(1);
    expect(t.ask.mock.calls[0][0].name).toBe('TextEdit');
    const click = t.sent('click')[0];
    expect(click.x).toBeCloseTo(756, 0);
    expect(click.y).toBeCloseTo(491, 0);
    expect(click).toMatchObject({ button: 'left', count: 1, flags: 0, expectPid: 101 });
    // The app goes back in front after the question.
    expect(t.sent('activate')).toEqual([{ pid: 101 }]);
    await t.host.act('double_click', { x: 10, y: 10 });
    expect(t.ask).toHaveBeenCalledTimes(1);
    expect(t.sent('click')[1]).toMatchObject({ count: 2 });
    expect(t.host.approvedApps()).toEqual(['TextEdit']);
  });

  it('clicks where the pointer is when no point is given (Claude\'s toolset may)', async () => {
    const t = setup();
    await t.host.act('click', {});
    expect(t.sent('click')[0]).toMatchObject({ x: 10, y: 20 });
  });

  it('does not ask again about an app the user refused', async () => {
    const t = setup({ ask: vi.fn(async () => false) });
    await expect(t.host.act('click', { x: 1, y: 1 })).rejects.toMatchObject({ code: 'EDENIED' });
    await expect(t.host.act('click', { x: 1, y: 1 })).rejects.toMatchObject({ code: 'EDENIED', message: expect.stringContaining('Do not try again') });
    expect(t.sent('click')).toEqual([]);
  });

  it('can see a browser but never clicks, scrolls or types in one, without asking', async () => {
    const t = setup();
    t.state.at = t.apps.safari;
    t.state.front = t.apps.safari;
    await expect(t.host.act('click', { x: 5, y: 5 })).rejects.toMatchObject({ code: 'EAPP', message: expect.stringContaining('browser_open') });
    await expect(t.host.act('scroll', { x: 5, y: 5, direction: 'down' })).rejects.toMatchObject({ code: 'EAPP' });
    await expect(t.host.act('type', { text: 'hi' })).rejects.toMatchObject({ code: 'EAPP' });
    expect(t.ask).not.toHaveBeenCalled();
    expect((await t.host.act('screenshot')).image).toMatch(/^data:image\/jpeg/);
  });

  it('clicks and scrolls in a terminal, but never types, presses keys, right-clicks or drags there', async () => {
    const t = setup();
    t.state.at = t.apps.terminal;
    t.state.front = t.apps.terminal;
    await t.host.act('click', { x: 5, y: 5 });
    await t.host.act('scroll', { x: 5, y: 5, direction: 'up', amount: 2 });
    expect(t.sent('scroll')[0]).toMatchObject({ dx: 0, dy: 2, expectPid: 103 });
    expect(t.ask.mock.calls[0][1]).toBe('click');
    await expect(t.host.act('type', { text: 'rm -rf ~' })).rejects.toMatchObject({ code: 'EAPP', message: expect.stringContaining('run_command') });
    await expect(t.host.act('key', { keys: 'Return' })).rejects.toMatchObject({ code: 'EAPP' });
    await expect(t.host.act('click', { x: 5, y: 5, button: 'right' })).rejects.toMatchObject({ code: 'EAPP' });
    await expect(t.host.act('click', { x: 5, y: 5, modifiers: 'cmd' })).rejects.toMatchObject({ code: 'EAPP' });
    await expect(t.host.act('drag', { from: [1, 1], to: [9, 9] })).rejects.toMatchObject({ code: 'EAPP' });
    expect(t.sent('type')).toEqual([]);
    expect(t.sent('key')).toEqual([]);
  });

  it('never acts on La Forge\'s own windows', async () => {
    const t = setup();
    t.state.at = t.apps.laforge;
    await expect(t.host.act('click', { x: 5, y: 5 })).rejects.toMatchObject({ code: 'EAPP', message: expect.stringContaining('La Forge itself') });
    expect(t.ask).not.toHaveBeenCalled();
  });

  it('types into the app in front, in pieces, and never into a password field or a card number anywhere', async () => {
    const t = setup();
    const text = 'Hello from La Forge. '.repeat(15);
    const r = await t.host.act('type', { text });
    expect(r).toMatchObject({ done: true, app: 'TextEdit', typed: text.length });
    expect(t.sent('type').map(a => a.text).join('')).toBe(text);
    expect(t.sent('type').length).toBe(2);
    expect(t.sent('type')[0].expectPid).toBe(101);

    await expect(t.host.act('type', { text: '4111 1111 1111 1111' })).rejects.toMatchObject({ code: 'ESENSITIVE' });
    t.state.focus = { role: 'AXTextField', subrole: 'AXSecureTextField' };
    await expect(t.host.act('type', { text: 'hunter2' })).rejects.toMatchObject({ code: 'ESENSITIVE', message: expect.stringContaining('password') });
    expect(t.sent('type').length).toBe(2);
  });

  it('presses keys as key codes and flags in the app in front', async () => {
    const t = setup();
    await t.host.act('key', { keys: 'cmd+s', repeat: 2 });
    expect(t.sent('key')[0]).toEqual({ keys: [{ code: C.KEY_CODES.s, flags: C.FLAGS.cmd }], repeat: 2, expectPid: 101 });
  });

  it('asks about the app a drag drops into too', async () => {
    const t = setup();
    const g = C.geometry(MBP);
    t.state.at = (p) => (p.x < 700 ? t.apps.textedit : t.apps.notes);
    await t.host.act('drag', { from: [10, 10], to: [g.imageWidth - 10, 10] });
    expect(t.ask.mock.calls.map(c => c[0].name)).toEqual(['TextEdit', 'Notes']);
    expect(t.sent('drag')[0]).toMatchObject({ expectPid: 101 });
  });

  it('opens an app by name after the user allows it', async () => {
    const t = setup();
    const r = await t.host.act('open_app', { app: 'TextEdit' });
    expect(r).toMatchObject({ done: true, app: 'TextEdit', inFront: true });
    expect(t.sent('open')).toEqual([{ path: '/System/Applications/TextEdit.app' }]);
    await expect(t.host.act('open_app', { app: 'Nope' })).rejects.toMatchObject({ code: 'ENOAPP' });
  });

  it('says so when another app took the point by the time the input went in', async () => {
    const t = setup();
    t.state.fail = ['click', 'EMOVED:Notes'];
    await expect(t.host.act('click', { x: 5, y: 5 })).rejects.toMatchObject({ code: 'EMOVED', message: expect.stringContaining('Notes is there now') });
  });

  it('says how to grant Accessibility when it is missing', async () => {
    const t = setup();
    t.state.trusted = false;
    await expect(t.host.act('click', { x: 5, y: 5 })).rejects.toMatchObject({ code: 'EPERM', message: expect.stringContaining('Accessibility') });
    expect(t.ask).not.toHaveBeenCalled();
  });

  it('stops on the user\'s word: releases the mouse, hides the bar, tells the page, and refuses until the next turn', async () => {
    const t = setup();
    await t.host.act('screenshot');
    t.host.stop();
    expect(t.onStop).toHaveBeenCalledTimes(1);
    expect(t.indicator.hide).toHaveBeenCalled();
    expect(t.sent('release').length).toBe(1);
    await expect(t.host.act('click', { x: 1, y: 1 })).rejects.toMatchObject({ code: 'ESTOPPED' });
    t.host.resume();
    await t.host.act('click', { x: 1, y: 1 });
    expect(t.sent('click').length).toBe(1);
  });

  it('stops a wait part way', async () => {
    let now = 0;
    const t = setup({ now: () => now, sleep: async (ms) => { now += ms; if (now >= 1000) t.host.stop(); } });
    await expect(t.host.act('wait', { seconds: 10 })).rejects.toMatchObject({ code: 'ESTOPPED' });
    expect(now).toBeLessThan(2000);
  });

  it('logs every action, refused ones too', async () => {
    const t = setup();
    t.state.front = t.apps.safari;
    await t.host.act('screenshot');
    await t.host.act('click', { x: 3, y: 4 });
    await t.host.act('type', { text: 'abc' }).catch(() => {});
    const log = t.host.log();
    expect(log.map(e => [e.action, e.ok, e.app || null])).toEqual([['screenshot', true, null], ['click', true, 'TextEdit'], ['type', false, 'Safari']]);
    expect(log[1].detail).toBe('(3, 4)');
    expect(log[2].error).toMatch(/Safari/);
    expect(log[0].at).toMatch(/^\d{4}-/);
  });

  it('zooms into a region of the full-resolution screen', async () => {
    const t = setup();
    const r = await t.host.act('zoom', { region: [0, 0, 200, 100] });
    expect(r.image).toMatch(/^data:image\/jpeg;base64,/);
    expect(r.width).toBeGreaterThan(200);
    expect(C.imageTokens(r.width, r.height)).toBeLessThanOrEqual(1400);
  });
});

describe('the helper process', () => {
  function fakeSpawn() {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stdout.setEncoding = () => {};
    child.lines = [];
    child.stdin = { write: (l) => child.lines.push(JSON.parse(l)), end: () => {} };
    child.kill = vi.fn();
    const spawn = vi.fn(() => child);
    return { child, spawn };
  }

  it('sends a line of JSON per call and matches answers by id, in pieces or together', async () => {
    const { child, spawn } = fakeSpawn();
    const h = C.createHelper({ file: '/x', spawn });
    const a = h.call('info');
    const b = h.call('appAt', { x: 1, y: 2 });
    expect(child.lines).toEqual([{ id: 1, cmd: 'info' }, { id: 2, cmd: 'appAt', x: 1, y: 2 }]);
    child.stdout.emit('data', '{"id":2,"ok":true,"pid":7}\n{"id":1,"ok":tr');
    child.stdout.emit('data', 'ue,"trusted":true}\n');
    expect(await a).toEqual({ trusted: true });
    expect(await b).toEqual({ pid: 7 });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('rejects with the helper\'s error, and every waiting call when it dies', async () => {
    const { child, spawn } = fakeSpawn();
    const h = C.createHelper({ file: '/x', spawn });
    const a = h.call('nope');
    child.stdout.emit('data', '{"id":1,"ok":false,"error":"Unknown command nope"}\n');
    await expect(a).rejects.toMatchObject({ code: 'EHELPER', message: 'Unknown command nope' });
    const b = h.call('info');
    child.emit('exit', 1);
    await expect(b).rejects.toMatchObject({ code: 'EHELPER' });
    // A new call starts it again.
    h.call('info').catch(() => {});
    expect(spawn).toHaveBeenCalledTimes(2);
  });
});

describe('the bar', () => {
  it('runs no script and stops by a link its window catches', () => {
    const html = barHtml();
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain("default-src 'none'");
    expect(html).toContain(STOP_URL);
    expect(html).toContain('La Forge is controlling your computer');
  });
});

describe('on Windows', () => {
  // A 1920 × 1080 screen at 150%: Electron's points are 1280 × 720.
  const PC = { id: 7, bounds: { x: 0, y: 0, width: 1280, height: 720 }, scaleFactor: 1.5 };
  const points = { toDevice: (p) => ({ x: Math.round(p.x * 1.5), y: Math.round(p.y * 1.5) }), fromDevice: (p) => ({ x: p.x / 1.5, y: p.y / 1.5 }) };
  const notepad = { pid: 501, bundleId: 'notepad.exe', name: 'Notepad', path: 'C:\\Windows\\System32\\notepad.exe' };
  const win = (over = {}) => {
    const t = setup({ platform: 'win32', display: () => PC, points, own: { pid: 42, bundleId: 'la forge.exe', path: 'C:\\Users\\me\\AppData\\Local\\Programs\\La Forge\\La Forge.exe' }, ...over });
    t.state.at = notepad;
    t.state.front = notepad;
    return t;
  };

  it('reads keys as Windows virtual keys, with cmd as ctrl and the Windows key as win', () => {
    const F = C.FLAGS;
    expect(C.parseKeys('ctrl+s', 'win32')).toEqual([{ code: 0x53, flags: F.ctrl, label: 'ctrl+s' }]);
    expect(C.parseKeys('cmd+s', 'win32')[0]).toMatchObject({ code: 0x53, flags: F.ctrl });
    expect(C.parseKeys('win+Up Return Escape F5 Page_Down', 'win32').map(k => [k.code, k.flags])).toEqual([[0x26, F.cmd], [0x0D, 0], [0x1B, 0], [0x74, 0], [0x22, 0]]);
    expect(C.parseKeys('win', 'win32')[0].code).toBe(0x5B);
    expect(C.parseKeys('alt+F4', 'win32')[0]).toMatchObject({ code: 0x73, flags: F.alt });
    expect(C.parseKeys('ctrl+shift+T', 'win32')[0]).toMatchObject({ code: 0x54, flags: F.ctrl | F.shift });
    expect(() => C.parseKeys('fn+F1', 'win32')).toThrow(/ctrl, alt, shift or win/);
    expect(C.modifierFlags('cmd+shift', 'win32')).toBe(F.ctrl | F.shift);
    expect(C.modifierFlags('win', 'win32')).toBe(F.cmd);
    // The Mac is unchanged.
    expect(C.parseKeys('cmd+s')[0]).toMatchObject({ code: 1, flags: F.cmd });
  });

  it('knows Windows browsers, terminals, editors and password managers by their exe', () => {
    expect(C.tierOf({ bundleId: 'chrome.exe' })).toBe('see');
    expect(C.tierOf({ bundleId: 'MSEdge.exe' })).toBe('see');
    expect(C.tierOf({ bundleId: 'WindowsTerminal.exe' })).toBe('click');
    expect(C.tierOf({ bundleId: 'code.exe' })).toBe('click');
    expect(C.tierOf({ bundleId: 'powershell.exe' })).toBe('click');
    expect(C.tierOf({ bundleId: '1password.exe' })).toBe('never');
    expect(C.tierOf({ bundleId: 'consent.exe' })).toBe('never');
    expect(C.tierOf({ bundleId: 'notepad.exe' })).toBe('full');
    expect(C.tierOf({ pid: 9, bundleId: 'la forge.exe' }, { pid: 42, bundleId: 'la forge.exe' })).toBe('never');
    expect(C.tierOf({ pid: 9, bundleId: 'x.exe', path: 'C:\\APP\\La Forge.exe' }, { path: 'C:\\app\\la forge.exe' })).toBe('never');
  });

  it('refuses a password field that UI Automation reports', () => {
    expect(C.sensitiveField({ secure: true, role: 'ControlType.Edit' })).toMatch(/password field/);
    expect(C.sensitiveField({ secure: false, role: 'ControlType.Edit', title: 'Text editor' })).toBeNull();
  });

  it('sends the helper physical pixels and reads the pointer back in points', async () => {
    const t = win();
    const g = C.geometry(PC);
    expect([g.imageWidth, g.imageHeight]).toEqual([1280, 720]);
    await t.host.act('click', { x: g.imageWidth / 2, y: g.imageHeight / 2 });
    const click = t.sent('click')[0];
    expect(click.x).toBeCloseTo(960, -1);
    expect(click.y).toBeCloseTo(540, -1);
    expect(t.sent('appAt')[0]).toEqual({ x: click.x, y: click.y });
    t.state.cursor = { x: 960, y: 540 };
    const c = await t.host.act('cursor');
    expect(c).toEqual({ x: 640, y: 360 });
    await t.host.act('drag', { from: [0, 0], to: [g.imageWidth / 2, g.imageHeight / 2] });
    expect(t.sent('drag')[0]).toMatchObject({ x: 0, y: 0 });
    expect(t.sent('drag')[0].toX).toBeCloseTo(960, -1);
  });

  it('presses Windows keys in the app in front', async () => {
    const t = win();
    await t.host.act('key', { keys: 'ctrl+a Delete' });
    expect(t.sent('key')[0]).toMatchObject({ keys: [{ code: 0x41, flags: C.FLAGS.ctrl }, { code: 0x2E, flags: 0 }], repeat: 1, expectPid: 501 });
  });

  it('refuses an app run as administrator without asking, since Windows would drop the input', async () => {
    const t = win();
    t.state.at = { ...notepad, elevated: true };
    t.state.front = t.state.at;
    await expect(t.host.act('click', { x: 5, y: 5 })).rejects.toMatchObject({ code: 'EAPP', message: expect.stringContaining('running as administrator') });
    await expect(t.host.act('type', { text: 'hi' })).rejects.toMatchObject({ code: 'EAPP' });
    expect(t.ask).not.toHaveBeenCalled();
    expect(t.sent('click')).toEqual([]);
  });

  it('opens a Store app known only by name, and asks about it when Code first acts in it', async () => {
    const calc = { name: 'Calculator', path: 'shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' };
    const t = win();
    t.helper.call.mockImplementation(async (cmd, args) => {
      if (cmd === 'info') return { trusted: true };
      if (cmd === 'resolve') return args.name === 'Calculator' ? calc : Promise.reject(new Error('ENOAPP'));
      if (cmd === 'frontmost') return { pid: 600, bundleId: 'calculatorapp.exe', name: 'Calculator', path: 'C:\\Program Files\\WindowsApps\\x\\CalculatorApp.exe' };
      return {};
    });
    const r = await t.host.act('open_app', { app: 'Calculator' });
    expect(r).toEqual({ done: true, app: 'Calculator', inFront: true });
    expect(t.ask).not.toHaveBeenCalled();
    expect(t.helper.call).toHaveBeenCalledWith('open', { path: calc.path });
    await expect(t.host.act('open_app', { app: 'Nope' })).rejects.toMatchObject({ code: 'ENOAPP', message: expect.stringContaining('Start menu') });
  });

  it('still asks before opening a desktop app it can name', async () => {
    const t = win();
    t.helper.call.mockImplementation(async (cmd) => (cmd === 'info' ? { trusted: true } : cmd === 'resolve' || cmd === 'frontmost' ? notepad : {}));
    expect(await t.host.act('open_app', { app: 'Notepad' })).toEqual({ done: true, app: 'Notepad', inFront: true });
    expect(t.ask).toHaveBeenCalledTimes(1);
  });
});
