// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';
import { EventEmitter } from 'events';

const require = createRequire(import.meta.url);
const C = require('../computer-host.js');
const { barHtml, createBar, STOP_URL } = require('../computer-bar.js');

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
    expect(C.parseKeys('cmd+s')).toEqual([{ code: C.KEY_CODES.s, flags: F.cmd, label: 'cmd+s', char: 's' }]);
    // A key named by what it types carries the character, for the helper
    // to find on the keyboard in use; a named key does not, nor any on Windows.
    expect(C.parseKeys('cmd+Z')[0]).toMatchObject({ char: 'z', flags: F.cmd });
    expect(C.parseKeys('cmd+;')[0].char).toBe(';');
    expect(C.parseKeys('Return')[0]).not.toHaveProperty('char');
    expect(C.parseKeys('cmd+space')[0]).not.toHaveProperty('char');
    expect(C.parseKeys('ctrl+s', 'win32')[0]).not.toHaveProperty('char');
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

  it('takes a capital letter on its own as that letter with shift, and cmd++ as cmd with plus', () => {
    expect(C.parseKeys('T')[0]).toMatchObject({ code: C.KEY_CODES.t, flags: F.shift, text: 'T' });
    expect(C.parseKeys('shift+T')[0].flags).toBe(F.shift);
    expect(C.parseKeys('cmd++')[0]).toMatchObject({ code: C.KEY_CODES['='], flags: F.cmd | F.shift });
  });

  it('reads a shortcut written with a capital as the shortcut, not with shift added: "Cmd+Q" is Quit, not Log Out', () => {
    expect(C.parseKeys('Cmd+Q')[0]).toMatchObject({ code: C.KEY_CODES.q, flags: F.cmd, char: 'q' });
    expect(C.parseKeys('cmd+T')[0].flags).toBe(F.cmd);
    expect(C.parseKeys('Ctrl+C')[0].flags).toBe(F.ctrl);
    expect(C.parseKeys('Alt+F')[0].flags).toBe(F.alt);
    expect(C.parseKeys('Ctrl+S', 'win32')[0]).toMatchObject({ code: 0x53, flags: F.ctrl });
    // Shift is still there when the shortcut says it.
    expect(C.parseKeys('cmd+shift+T')[0].flags).toBe(F.cmd | F.shift);
    expect(C.parseKeys('Cmd+Shift+Z')[0].flags).toBe(F.cmd | F.shift);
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
    // Shortcuts runs shell scripts, as Script Editor and Automator do.
    expect(C.tierOf({ bundleId: 'com.apple.ScriptEditor2' }, own)).toBe('click');
    expect(C.tierOf({ bundleId: 'com.apple.Automator' }, own)).toBe('click');
    expect(C.tierOf({ bundleId: 'com.apple.shortcuts' }, own)).toBe('click');
    expect(C.tierOf({ bundleId: 'com.apple.TextEdit' }, own)).toBe('full');
    expect(C.tierOf({ name: 'Something with no bundle' }, own)).toBe('full');
  });

  it('never uses LaForge itself, password managers or the system\'s password prompts', () => {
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
    expect(C.hasCardNumber('Hello from LaForge')).toBe(false);
  });

  it('still knows a card number however it is spaced, and with other numbers beside it', () => {
    expect(C.hasCardNumber('4111111111111111')).toBe(true);
    expect(C.hasCardNumber('card 4111-1111-1111-1111, exp 12/29')).toBe(true);
    expect(C.hasCardNumber('4111 1111 1111 1111 123')).toBe(true);
    expect(C.hasCardNumber('ref 99 4111 1111 1111 1111')).toBe(true);
    expect(C.hasCardNumber('3782 822463 10005')).toBe(true);
    expect(C.hasCardNumber('41 11 11 11 11 11 11 11')).toBe(true);
    expect(C.hasCardNumber('6011000000000004 2029')).toBe(true);
  });

  it('does not take ordinary long numbers and lists of numbers for cards', () => {
    expect(C.hasCardNumber('1734307200000 1734393600000')).toBe(false);
    expect(C.hasCardNumber('tel 555 0100 555 0101 555 0102')).toBe(false);
    expect(C.hasCardNumber('3.14159 26535 89793 23846')).toBe(false);
    // A number too long for a card is not one, whatever its digits.
    expect(C.hasCardNumber('id 4111111111111111000000')).toBe(false);
    // Unbroken 18-digit ids: one in ten at the very most, where over half were refused.
    let seed = 12345, refused = 0;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
    for (let i = 0; i < 200; i++) {
      let id = String(1 + next() % 9);
      while (id.length < 18) id += next() % 10;
      if (C.hasCardNumber('Order ' + id)) refused++;
    }
    expect(refused).toBeLessThanOrEqual(20);
  });
});

/* A host with a fake helper, screen and user. */
function setup(over = {}) {
  const apps = {
    textedit: { pid: 101, bundleId: 'com.apple.TextEdit', name: 'TextEdit', path: '/System/Applications/TextEdit.app' },
    safari: { pid: 102, bundleId: 'com.apple.Safari', name: 'Safari' },
    terminal: { pid: 103, bundleId: 'com.apple.Terminal', name: 'Terminal' },
    notes: { pid: 104, bundleId: 'com.apple.Notes', name: 'Notes' },
    laforge: { pid: 42, bundleId: 'com.laforgeos.desktop', name: 'LaForge' },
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

  it('never acts on LaForge\'s own windows', async () => {
    const t = setup();
    t.state.at = t.apps.laforge;
    await expect(t.host.act('click', { x: 5, y: 5 })).rejects.toMatchObject({ code: 'EAPP', message: expect.stringContaining('LaForge itself') });
    expect(t.ask).not.toHaveBeenCalled();
  });

  it('types into the app in front, in pieces, and never into a password field or a card number anywhere', async () => {
    const t = setup();
    const text = 'Hello from LaForge. '.repeat(15);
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
    // One press a call, so the helper checks the app in front before each.
    expect(t.sent('key')).toEqual([
      { keys: [{ code: C.KEY_CODES.s, flags: C.FLAGS.cmd, char: 's' }], repeat: 1, expectPid: 101 },
      { keys: [{ code: C.KEY_CODES.s, flags: C.FLAGS.cmd, char: 's' }], repeat: 1, expectPid: 101 },
    ]);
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

describe('what the test round found', () => {
  // What the helper was sent, also when a test gives it answers of its own.
  const sentTo = (t, cmd) => t.helper.call.mock.calls.filter(c => c[0] === cmd).map(c => c[1]);

  it('sends each key press on its own, and stops the sequence when another app comes forward', async () => {
    const t = setup();
    let presses = 0;
    t.helper.call.mockImplementation(async (cmd, args) => {
      if (cmd === 'info') return { trusted: true };
      if (cmd === 'frontmost') return t.apps.textedit;
      if (cmd === 'focus') return { role: 'AXTextArea' };
      if (cmd === 'key') {
        expect(args.keys).toHaveLength(1);
        expect(args.repeat).toBe(1);
        // As the helper does: the second press finds Terminal in front.
        if (++presses === 2) throw new Error('EMOVED:Terminal');
      }
      return {};
    });
    await expect(t.host.act('key', { keys: 'cmd+Tab c u r l Return' })).rejects.toMatchObject({ code: 'EMOVED' });
    expect(presses).toBe(2);
  });

  it('stops between key presses when the user stops it', async () => {
    const t = setup();
    let presses = 0;
    t.helper.call.mockImplementation(async (cmd) => {
      if (cmd === 'info') return { trusted: true };
      if (cmd === 'frontmost') return t.apps.textedit;
      if (cmd === 'key' && ++presses === 3) t.host.stop();
      return {};
    });
    await expect(t.host.act('key', { keys: 'Down', repeat: 100 })).rejects.toMatchObject({ code: 'ESTOPPED' });
    expect(presses).toBe(3);
  });

  it('never presses character keys into a password field', async () => {
    const t = setup();
    t.state.focus = { role: 'AXTextField', subrole: 'AXSecureTextField' };
    await expect(t.host.act('key', { keys: 'h u n t e r 2' })).rejects.toMatchObject({ code: 'ESENSITIVE' });
    expect(t.sent('key')).toEqual([]);
    // Shortcuts and keys that type nothing still work there.
    await t.host.act('key', { keys: 'cmd+a Tab' });
    expect(t.sent('key')).toHaveLength(2);
  });

  it('looks at the field again after a key that may have moved to another one', async () => {
    const t = setup();
    let fields = 0;
    t.helper.call.mockImplementation(async (cmd) => {
      if (cmd === 'info') return { trusted: true };
      if (cmd === 'frontmost') return t.apps.textedit;
      if (cmd === 'focus') return ++fields === 1 ? { role: 'AXTextField', title: 'Email' } : { role: 'AXTextField', subrole: 'AXSecureTextField' };
      return {};
    });
    await expect(t.host.act('key', { keys: 'a b Tab c' })).rejects.toMatchObject({ code: 'ESENSITIVE' });
    // a, b and Tab went; c did not.
    expect(sentTo(t, 'key')).toHaveLength(3);
  });

  it('refuses keys that spell a card number', async () => {
    const t = setup();
    await expect(t.host.act('key', { keys: '4 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1' })).rejects.toMatchObject({ code: 'ESENSITIVE' });
    expect(t.sent('key')).toEqual([]);
  });

  it('types nothing when it can\'t tell which field has the keyboard', async () => {
    const t = setup();
    t.state.fail = ['focus', 'The computer-control helper did not answer.'];
    await expect(t.host.act('type', { text: 'hello' })).rejects.toMatchObject({ code: 'EFOCUS' });
    await expect(t.host.act('key', { keys: 'a' })).rejects.toMatchObject({ code: 'EFOCUS' });
    expect(t.sent('type')).toEqual([]);
    expect(t.sent('key')).toEqual([]);
  });

  it('checks the next field before typing past a Tab or a Return', async () => {
    const t = setup();
    let fields = 0;
    t.helper.call.mockImplementation(async (cmd, args) => {
      if (cmd === 'info') return { trusted: true };
      if (cmd === 'frontmost') return t.apps.textedit;
      if (cmd === 'focus') return ++fields === 1 ? { role: 'AXTextField', title: 'Email' } : { role: 'AXTextField', subrole: 'AXSecureTextField' };
      if (cmd === 'type') typed.push(args.text);
      return {};
    });
    const typed = [];
    await expect(t.host.act('type', { text: 'me@x.io\thunter2\n' })).rejects.toMatchObject({ code: 'ESENSITIVE' });
    expect(typed).toEqual(['me@x.io\t']);
  });

  it('types text with line breaks whole when no field is sensitive', async () => {
    const t = setup();
    await t.host.act('type', { text: 'one\r\ntwo\n\nthree' });
    expect(t.sent('type').map(a => a.text).join('')).toBe('one\r\ntwo\n\nthree');
  });

  it('opens apps by name or bundle id only, never by a path', async () => {
    const t = setup();
    for (const app of ['../Users/me/proj/Evil', '/tmp/Evil.app', 'Utilities/../../x', 'a\\b']) {
      await expect(t.host.act('open_app', { app })).rejects.toMatchObject({ code: 'EINVAL' });
    }
    expect(t.sent('resolve')).toEqual([]);
    expect(t.sent('open')).toEqual([]);
  });

  it('asks before opening an app that names no bundle id', async () => {
    const t = setup();
    t.ask.mockResolvedValue(false);
    t.helper.call.mockImplementation(async (cmd) => {
      if (cmd === 'info') return { trusted: true };
      if (cmd === 'resolve') return { path: '/Applications/Odd.app', name: 'Odd' };
      return {};
    });
    await expect(t.host.act('open_app', { app: 'Odd' })).rejects.toMatchObject({ code: 'EDENIED' });
    expect(t.ask).toHaveBeenCalledTimes(1);
    expect(sentTo(t, 'resolve')).toHaveLength(1);
    expect(sentTo(t, 'open')).toEqual([]);
  });

  it('keeps the menu bar of a click-only app out of reach', async () => {
    const t = setup();
    t.state.at = { ...t.apps.terminal, menuBar: true };
    await expect(t.host.act('click', { x: 300, y: 5 })).rejects.toMatchObject({ code: 'EAPP', message: expect.stringMatching(/menu bar/) });
    expect(t.sent('click')).toEqual([]);
    // In an app Code may use fully, the menu bar is fine.
    t.state.at = { ...t.apps.textedit, menuBar: true };
    await t.host.act('click', { x: 300, y: 5 });
    expect(t.sent('click')).toHaveLength(1);
  });

  it('runs one action at a time: nothing is sent while the user is being asked', async () => {
    const t = setup();
    let answer;
    t.ask.mockImplementation(() => new Promise((r) => { answer = r; }));
    const first = t.host.act('click', { x: 10, y: 10 });
    const second = t.host.act('key', { keys: 'Return' });
    await vi.waitFor(() => expect(t.ask).toHaveBeenCalledTimes(1));
    expect(t.sent('key')).toEqual([]);
    expect(t.sent('frontmost')).toEqual([]);
    answer(true);
    await first; await second;
    expect(t.sent('key')).toHaveLength(1);
  });

  it('carries on with the next action after one fails', async () => {
    const t = setup();
    await expect(t.host.act('nope')).rejects.toMatchObject({ code: 'EINVAL' });
    await expect(t.host.act('cursor')).resolves.toBeTruthy();
  });

  it('on Stop, ends the helper and what it was doing, then lets go of keys with a new one', async () => {
    const t = setup();
    t.helper.close = vi.fn();
    await t.host.act('click', { x: 10, y: 10 });
    t.host.stop();
    expect(t.helper.close).toHaveBeenCalledTimes(1);
    expect(t.sent('release')).toHaveLength(1);
    expect(t.helper.close.mock.invocationCallOrder[0]).toBeLessThan(t.helper.call.mock.invocationCallOrder.at(-1));
  });

  it('keeps the bar up while the user is asked about an app, however long that takes', async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      let answer;
      t.ask.mockImplementation(() => new Promise((r) => { answer = r; }));
      const p = t.host.act('click', { x: 10, y: 10 });
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(t.host.active).toBe(true);
      expect(t.indicator.hide).not.toHaveBeenCalled();
      answer(true);
      await vi.advanceTimersByTimeAsync(0);
      await p;
    } finally { vi.useRealTimers(); }
  });
});

describe('what the polish round found', () => {
  const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

  it('never cuts a character in half between pieces of typed text', async () => {
    const t = setup();
    // The 200th and 201st units are the two halves of one emoji.
    const text = 'a'.repeat(199) + '\u{1F600}' + ' done';
    await t.host.act('type', { text });
    const pieces = t.sent('type').map(a => a.text);
    expect(pieces.join('')).toBe(text);
    expect(pieces.length).toBe(2);
    for (const p of pieces) expect(LONE.test(p)).toBe(false);
  });

  it('never cuts a line break in two, which the Mac would press as two Returns', async () => {
    const t = setup();
    const text = 'a'.repeat(199) + '\r\nb';
    await t.host.act('type', { text });
    const pieces = t.sent('type').map(a => a.text);
    expect(pieces.join('')).toBe(text);
    for (const p of pieces) expect(p.endsWith('\r')).toBe(false);
  });

  it('never sends the helper half a character the model wrote by itself', async () => {
    const t = setup();
    await t.host.act('type', { text: 'x\ud83dy' });
    expect(t.sent('type').map(a => a.text).join('')).toBe('x\ufffdy');
  });

  it('asks about a refused app again in the user\'s next turn, once', async () => {
    const t = setup();
    t.ask.mockResolvedValue(false);
    await expect(t.host.act('click', { x: 1, y: 1 })).rejects.toMatchObject({ code: 'EDENIED' });
    // Not again in the turn the user said no in.
    await expect(t.host.act('click', { x: 1, y: 1 })).rejects.toMatchObject({ code: 'EDENIED' });
    expect(t.ask).toHaveBeenCalledTimes(1);
    // The user's next message: they may have changed their mind.
    t.host.end();
    t.host.resume();
    t.ask.mockResolvedValue(true);
    await t.host.act('click', { x: 1, y: 1 });
    expect(t.ask).toHaveBeenCalledTimes(2);
    expect(t.sent('click')).toHaveLength(1);
    // What was allowed stays allowed.
    t.host.resume();
    await t.host.act('click', { x: 1, y: 1 });
    expect(t.ask).toHaveBeenCalledTimes(2);
  });

  it('types nothing when the keyboard belongs to another app than the one in front', async () => {
    const t = setup();
    // A launcher's panel takes the keys without coming forward.
    t.state.focus = { pid: 99, app: 'Spotlight', role: 'AXTextField' };
    await expect(t.host.act('type', { text: 'hi' })).rejects.toMatchObject({ code: 'EMOVED', message: expect.stringContaining('Spotlight has the keyboard') });
    await expect(t.host.act('key', { keys: 'a' })).rejects.toMatchObject({ code: 'EMOVED' });
    expect(t.sent('type')).toEqual([]);
    expect(t.sent('key')).toEqual([]);
    // The app in front's own field is fine.
    t.state.focus = { pid: 101, role: 'AXTextField' };
    await t.host.act('type', { text: 'hi' });
    expect(t.sent('type')).toHaveLength(1);
  });

  it('types nothing when the answer about the field names no field', async () => {
    const t = setup();
    // The app said nothing of what has the keyboard.
    t.state.focus = { pid: 101 };
    await expect(t.host.act('type', { text: 'hello' })).rejects.toMatchObject({ code: 'EFOCUS' });
    await expect(t.host.act('key', { keys: 'a' })).rejects.toMatchObject({ code: 'EFOCUS' });
    t.state.focus = {};
    await expect(t.host.act('type', { text: 'hello' })).rejects.toMatchObject({ code: 'EFOCUS' });
    // A role with nothing in it names no field either.
    for (const role of ['', '  ']) {
      t.state.focus = { pid: 101, role };
      await expect(t.host.act('type', { text: 'hello' })).rejects.toMatchObject({ code: 'EFOCUS' });
      await expect(t.host.act('key', { keys: 'a' })).rejects.toMatchObject({ code: 'EFOCUS' });
    }
    expect(t.sent('type')).toEqual([]);
    expect(t.sent('key')).toEqual([]);
    // The app saying that nothing has it is an answer.
    t.state.focus = { pid: 101, none: true };
    await t.host.act('type', { text: 'hello' });
    expect(t.sent('type')).toHaveLength(1);
  });

  it('still refuses keys that spell a card number, with other keys before it or pressed twice', async () => {
    const t = setup();
    const card = '4 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1';
    await expect(t.host.act('key', { keys: '1 2 3 Tab ' + card })).rejects.toMatchObject({ code: 'ESENSITIVE' });
    await expect(t.host.act('key', { keys: card, repeat: 2 })).rejects.toMatchObject({ code: 'ESENSITIVE' });
    expect(t.sent('key')).toEqual([]);
  });
});

describe('the helper process, when it dies or is closed', () => {
  function fakeSpawn() {
    const made = [];
    const spawn = vi.fn(() => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stdout.setEncoding = () => {};
      child.lines = [];
      child.stdin = new EventEmitter();
      child.stdin.write = (l) => { child.lines.push(JSON.parse(l)); };
      child.stdin.end = () => {};
      child.kill = vi.fn();
      made.push(child);
      return child;
    });
    return { made, spawn };
  }

  it('turns a failed write to a dead helper into a rejected call', async () => {
    const { made, spawn } = fakeSpawn();
    const h = C.createHelper({ file: '/x', spawn });
    const a = h.call('info');
    // Node reports EPIPE as an 'error' event on stdin: unheard, it would
    // bring the whole app down.
    expect(made[0].stdin.listenerCount('error')).toBe(1);
    made[0].stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
    await expect(a).rejects.toMatchObject({ code: 'EHELPER' });
    made[0].stdin.write = () => { throw new Error('write after end'); };
    h.call('info').catch(() => {});
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('close() ends the calls in flight at once, and the old helper\'s exit leaves the new one alone', async () => {
    const { made, spawn } = fakeSpawn();
    const h = C.createHelper({ file: '/x', spawn });
    const a = h.call('key');
    h.close();
    await expect(a).rejects.toMatchObject({ code: 'EHELPER' });
    expect(made[0].kill).toHaveBeenCalled();
    const b = h.call('release');
    expect(spawn).toHaveBeenCalledTimes(2);
    // The first helper exits only now.
    made[0].emit('exit', null);
    made[1].stdout.emit('data', '{"id":2,"ok":true}\n');
    await expect(b).resolves.toEqual({});
    // And still the same second helper for the next call.
    h.call('info').catch(() => {});
    expect(spawn).toHaveBeenCalledTimes(2);
  });
});

describe('the bar', () => {
  it('stays on every Space without turning LaForge into a background app with no Dock icon', () => {
    const made = [];
    class Win {
      constructor(opts) { this.opts = opts; this.webContents = { on() {}, setWindowOpenHandler() {} }; made.push(this); }
      setAlwaysOnTop() {}
      setVisibleOnAllWorkspaces(...args) { this.spaces = args; }
      on() {} loadURL() {} setBounds() {} showInactive() {} hide() {} destroy() {}
    }
    const bar = createBar({
      BrowserWindow: Win,
      screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1512, height: 944 } }) },
      globalShortcut: { register: () => true, unregister() {} },
      onStop() {},
    });
    bar.show();
    expect(made).toHaveLength(1);
    // Electron changes the whole app's type on this call unless told not to.
    expect(made[0].spaces).toEqual([true, { visibleOnFullScreen: true, skipTransformProcessType: true }]);
    bar.destroy();
  });

  it('runs no script and stops by a link its window catches', () => {
    const html = barHtml();
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain("default-src 'none'");
    expect(html).toContain(STOP_URL);
    expect(html).toContain('LaForge is controlling your computer');
  });
});

describe('on Windows', () => {
  // A 1920 × 1080 screen at 150%: Electron's points are 1280 × 720.
  const PC = { id: 7, bounds: { x: 0, y: 0, width: 1280, height: 720 }, scaleFactor: 1.5 };
  const points = { toDevice: (p) => ({ x: Math.round(p.x * 1.5), y: Math.round(p.y * 1.5) }), fromDevice: (p) => ({ x: p.x / 1.5, y: p.y / 1.5 }) };
  const notepad = { pid: 501, bundleId: 'notepad.exe', name: 'Notepad', path: 'C:\\Windows\\System32\\notepad.exe' };
  const win = (over = {}) => {
    const t = setup({ platform: 'win32', display: () => PC, points, own: { pid: 42, bundleId: 'laforge.exe', path: 'C:\\Users\\me\\AppData\\Local\\Programs\\LaForge\\LaForge.exe' }, ...over });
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
    expect(C.tierOf({ pid: 9, bundleId: 'laforge.exe' }, { pid: 42, bundleId: 'laforge.exe' })).toBe('never');
    // As it was called until 3.11.2.
    expect(C.tierOf({ bundleId: 'La Forge.exe' })).toBe('never');
    expect(C.tierOf({ pid: 9, bundleId: 'x.exe', path: 'C:\\APP\\LaForge.exe' }, { path: 'C:\\app\\laforge.exe' })).toBe('never');
  });

  it('refuses a password field that UI Automation reports', () => {
    expect(C.sensitiveField({ secure: true, role: 'ControlType.Edit' })).toMatch(/password field/);
    expect(C.sensitiveField({ secure: false, role: 'ControlType.Edit', title: 'Text editor' })).toBeNull();
  });

  it('types where UI Automation read the field, whatever kind it is, and nowhere it read nothing', async () => {
    const t = win();
    // A control of a kind UI Automation has no name for is still a field
    // that was read: the helper gives it a role all the same.
    t.state.focus = { secure: false, role: 'ControlType.Custom' };
    await t.host.act('type', { text: 'hi' });
    expect(t.sent('type')).toHaveLength(1);
    t.state.focus = { secure: true, role: 'ControlType.Edit' };
    await expect(t.host.act('type', { text: 'hi' })).rejects.toMatchObject({ code: 'ESENSITIVE' });
    // Nothing read: the helper says so, where it used to answer with nothing.
    t.state.fail = ['focus', 'The app in front did not say which field has the keyboard.'];
    await expect(t.host.act('type', { text: 'hi' })).rejects.toMatchObject({ code: 'EFOCUS' });
    expect(t.sent('type')).toHaveLength(1);
    // The helper's source, since it can't be built off Windows: a role for
    // every element it read, and an error when it read none.
    const cs = require('fs').readFileSync(require('path').join(__dirname, '..', 'native', 'computer-helper.cs'), 'utf8');
    const focusInfo = cs.slice(cs.indexOf('static Dictionary<string, object> FocusInfo()'), cs.indexOf('/* ── Input'));
    expect(focusInfo).toMatch(/r\["role"\] = c\.ControlType != null \? c\.ControlType\.ProgrammaticName : "ControlType\.Custom";/);
    expect(focusInfo).toMatch(/if \(!read\) throw new Fail\(/);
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
    expect(t.sent('key')).toMatchObject([
      { keys: [{ code: 0x41, flags: C.FLAGS.ctrl }], repeat: 1, expectPid: 501 },
      { keys: [{ code: 0x2E, flags: 0 }], repeat: 1, expectPid: 501 },
    ]);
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

// Visual Studio Code calls itself "Code", the agent's own name. The question
// (main.js) already names it by its file; what the model reads back must too,
// or it is told "Code can't type in Code".
describe('an app that is itself called Code', () => {
  const vscode = { pid: 201, bundleId: 'com.microsoft.VSCode', name: 'Code', path: '/Applications/Visual Studio Code.app' };

  it('goes by its file\'s name in refusals and results', async () => {
    const t = setup();
    t.state.at = vscode; t.state.front = vscode;
    await expect(t.host.act('type', { text: 'x' })).rejects.toMatchObject({
      code: 'EAPP', message: expect.stringMatching(/^Code can't type in Visual Studio Code\. /),
    });
    expect(await t.host.act('click', { x: 10, y: 10 })).toEqual({ done: true, app: 'Visual Studio Code' });
    expect(t.host.approvedApps()).toEqual(['Visual Studio Code']);
    // The user is still asked about the app as the helper gave it.
    expect(t.ask.mock.calls[0][0]).toMatchObject({ name: 'Code', path: '/Applications/Visual Studio Code.app' });
  });

  it('does on Windows too, by its .exe (not run on Windows)', async () => {
    const win = { pid: 202, name: 'Code', path: 'C:\\Program Files\\Microsoft VS Code\\Visual Studio Code.exe' };
    const t = setup({ platform: 'win32' });
    t.state.at = win; t.state.front = win;
    expect(await t.host.act('click', { x: 10, y: 10 })).toEqual({ done: true, app: 'Visual Studio Code' });
  });

  it('keeps the name it has when the file says no more, and every other app keeps its own', async () => {
    for (const [app, name] of [
      [{ pid: 203, bundleId: 'com.microsoft.VSCode', name: 'Code', path: 'C:\\Users\\me\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe' }, 'Code'],
      [{ pid: 204, bundleId: 'com.microsoft.VSCode', name: 'Code' }, 'Code'],
      [{ pid: 205, bundleId: 'com.example.x', name: 'Xcode', path: '/Applications/Xcode-beta.app' }, 'Xcode'],
    ]) {
      const t = setup();
      t.state.at = app; t.state.front = app;
      expect(await t.host.act('click', { x: 10, y: 10 })).toEqual({ done: true, app: name });
    }
  });

  // When it takes the mouse or keyboard from the approved app, the helper
  // names it as it names itself, with no path. The host looks the app up.
  // A helper that answers as the fake does, with `then` run after each call.
  const after = (t, then) => {
    const answer = t.helper.call.getMockImplementation();
    t.helper.call.mockImplementation(async (cmd, args) => {
      try { return await answer(cmd, args); } finally { then(cmd); }
    });
  };

  it('goes by its file\'s name when it has taken the keyboard from the approved app', async () => {
    const t = setup();
    t.state.focus = { pid: 201, app: 'Code', role: 'AXTextArea' };
    // It has come forward by the time the field is looked at.
    after(t, (cmd) => { if (cmd === 'focus') t.state.front = vscode; });
    await expect(t.host.act('type', { text: 'x' })).rejects.toMatchObject({
      code: 'EMOVED', message: 'Visual Studio Code has the keyboard now, not TextEdit. Take a new screenshot before acting again.',
    });
    expect(t.sent('type')).toEqual([]);
  });

  it('is "Another app", never "Code", when the look finds another app, no path, or nothing', async () => {
    for (const front of [null, { pid: 201, bundleId: 'com.microsoft.VSCode', name: 'Code' }, 'fails']) {
      const t = setup();
      t.state.focus = { pid: 201, app: ' code ', role: 'AXTextArea' };
      // null: TextEdit is still in front (a panel took the keys without coming forward).
      after(t, (cmd) => {
        if (cmd !== 'focus') return;
        if (front === 'fails') t.state.fail = ['frontmost', 'The computer-control helper did not answer.'];
        else if (front) t.state.front = front;
      });
      await expect(t.host.act('type', { text: 'x' })).rejects.toMatchObject({
        code: 'EMOVED', message: 'Another app has the keyboard now, not TextEdit. Take a new screenshot before acting again.',
      });
    }
  });

  it('goes by its file\'s name when it is found under a click meant for another app', async () => {
    const t = setup();
    // As the helper does: VS Code's window is there by the time of the click.
    t.state.fail = ['click', 'EMOVED:Code'];
    after(t, (cmd) => { if (cmd === 'click') t.state.at = vscode; });
    await expect(t.host.act('click', { x: 10, y: 10 })).rejects.toMatchObject({
      code: 'EMOVED', message: 'Visual Studio Code is there now, not the app this was meant for. Take a new screenshot before acting again.',
    });
    // Looked up where the click was meant to land.
    const [click] = t.sent('click');
    expect(t.sent('appAt')).toEqual([{ x: click.x, y: click.y }, { x: click.x, y: click.y }]);
  });

  it('goes by its file\'s name when it has come forward between key presses', async () => {
    const t = setup();
    t.state.fail = ['key', 'EMOVED:Code'];
    after(t, (cmd) => { if (cmd === 'key') t.state.front = vscode; });
    await expect(t.host.act('key', { keys: 'cmd+Tab' })).rejects.toMatchObject({
      code: 'EMOVED', message: expect.stringMatching(/^Visual Studio Code is there now, /),
    });
  });

  it('is "Another app" under a click or a key press when the look does not find it', async () => {
    // The approved app is back under the point, and in front, by the time of the look.
    for (const [action, input, cmd] of [['click', { x: 10, y: 10 }, 'click'], ['key', { keys: 'cmd+Tab' }, 'key']]) {
      const t = setup();
      t.state.fail = [cmd, 'EMOVED:Code'];
      await expect(t.host.act(action, input)).rejects.toMatchObject({
        code: 'EMOVED', message: 'Another app is there now, not the app this was meant for. Take a new screenshot before acting again.',
      });
    }
    // And when the helper can't be asked.
    const t = setup();
    t.state.fail = ['click', 'EMOVED:Code'];
    after(t, (cmd) => { if (cmd === 'click') t.state.fail = ['appAt', 'The computer-control helper did not answer.']; });
    await expect(t.host.act('click', { x: 10, y: 10 })).rejects.toMatchObject({
      code: 'EMOVED', message: expect.stringMatching(/^Another app is there now, /),
    });
  });

  it('leaves every other app\'s name as the helper gave it, with no second look', async () => {
    const t = setup();
    t.state.fail = ['click', 'EMOVED:Xcode'];
    await expect(t.host.act('click', { x: 10, y: 10 })).rejects.toMatchObject({ code: 'EMOVED', message: expect.stringMatching(/^Xcode is there now, /) });
    expect(t.sent('appAt')).toHaveLength(1);
    const k = setup();
    k.state.focus = { pid: 99, app: 'Xcode', role: 'AXTextArea' };
    await expect(k.host.act('type', { text: 'x' })).rejects.toMatchObject({ code: 'EMOVED', message: expect.stringMatching(/^Xcode has the keyboard now, not TextEdit\. /) });
    expect(k.sent('frontmost')).toHaveLength(1);
  });
});
