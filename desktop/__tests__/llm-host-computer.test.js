// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const L = require('../llm-host.js');

const tool = (name) => ({ name, description: name + ' does it', parameters: { type: 'object', properties: {} } });
const TOOLS = ['read_file', 'computer_screenshot', 'computer_zoom', 'computer_open_app', 'computer_click', 'computer_double_click', 'computer_move',
  'computer_drag', 'computer_scroll', 'computer_type', 'computer_key', 'computer_wait', 'computer_cursor'].map(tool);
const SHOT = 'data:image/jpeg;base64,U0hPVA==';

describe('Claude\'s computer toolset on the user\'s own key', () => {
  it('turns each plain computer call into the toolset member and back, unchanged', () => {
    const calls = [
      ['computer_screenshot', {}],
      ['computer_zoom', { region: [1, 2, 30, 40] }],
      ['computer_cursor', {}],
      ['computer_wait', { seconds: 2 }],
      ['computer_type', { text: 'Hello' }],
      ['computer_key', { keys: 'cmd+s', repeat: 2 }],
      ['computer_move', { x: 5, y: 6 }],
      ['computer_click', { x: 5, y: 6, button: 'left' }],
      ['computer_click', { x: 5, y: 6, button: 'right', modifiers: 'shift' }],
      ['computer_click', { x: 5, y: 6, button: 'middle' }],
      ['computer_click', { x: 5, y: 6, button: 'left', clicks: 3 }],
      ['computer_double_click', { x: 5, y: 6 }],
      ['computer_drag', { from: [1, 2], to: [3, 4], modifiers: 'alt' }],
      ['computer_scroll', { x: 5, y: 6, direction: 'down', amount: 3 }],
    ];
    for (const [name, input] of calls) {
      const m = L.computerMember(name, input);
      expect(m, name).toBeTruthy();
      expect(L.computerPlain(m.name, m.input), name).toEqual({ name, input });
    }
    expect(L.computerMember('computer_click', { x: 1, y: 2, button: 'right' })).toEqual({ name: 'right_click', input: { coordinate: [1, 2] } });
    expect(L.computerMember('computer_drag', { from: [1, 2], to: [3, 4] })).toEqual({ name: 'left_click_drag', input: { start_coordinate: [1, 2], coordinate: [3, 4] } });
    expect(L.computerMember('read_file', {})).toBeNull();
  });

  it('reads members Claude sends with no point, and ones La Forge doesn\'t run, so the loop can answer them', () => {
    expect(L.computerPlain('left_click', {})).toEqual({ name: 'computer_click', input: { button: 'left' } });
    expect(L.computerPlain('scroll', { scroll_direction: 'up', scroll_amount: 5 })).toEqual({ name: 'computer_scroll', input: { direction: 'up', amount: 5 } });
    const odd = L.computerPlain('hold_key', { text: 'shift', duration: 1 });
    expect(odd.name).toBe('computer__hold_key');
    expect(L.computerMember(odd.name, odd.input)).toEqual({ name: 'hold_key', input: { text: 'shift', duration: 1 } });
  });

  it('sends Claude 5 models the toolset in place of the plain computer tools, keeping the others', () => {
    const out = L._anthropicBody('claude-opus-5-5', { messages: [{ role: 'user', content: 'open TextEdit' }], tools: TOOLS });
    const names = out.tools.map(t => t.name || t.type);
    expect(names).toEqual(['read_file', 'computer_open_app', L.COMPUTER_TOOLSET]);
    const set = out.tools.at(-1);
    expect(set).toEqual({ type: 'computer_toolset_20260801', configs: { left_mouse_down: { enabled: false }, left_mouse_up: { enabled: false }, hold_key: { enabled: false } } });
    expect(set.name).toBeUndefined();
    for (const m of ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2', 'claude-opus-5']) expect(L.usesComputerToolset(m, { tools: TOOLS })).toBe(true);
  });

  it('keeps plain tools for older Claude models and for requests without the computer tools', () => {
    for (const m of ['claude-opus-4-8', 'claude-sonnet-4-6', 'claude-haiku-4-5', 'claude-3-5-sonnet']) {
      const out = L._anthropicBody(m, { messages: [{ role: 'user', content: 'x' }], tools: TOOLS });
      expect(out.tools.map(t => t.name)).toEqual(TOOLS.map(t => t.name));
    }
    expect(L.usesComputerToolset('claude-opus-5-5', { tools: [tool('read_file')] })).toBe(false);
  });

  it('sends earlier computer calls as members, and each screenshot inside its own result', () => {
    const messages = [
      { role: 'user', content: 'type a line in TextEdit' },
      { role: 'assistant', content: [
        { type: 'text', text: 'Looking first.' },
        { type: 'tool_use', id: 't1', name: 'computer_screenshot', input: {} },
        { type: 'tool_use', id: 't2', name: 'computer_click', input: { x: 10, y: 20, button: 'left' } },
        { type: 'tool_use', id: 't3', name: 'read_file', input: { path: 'a' } },
      ] },
      { role: 'user', content: [
        { type: 'tool_result', tool_use_id: 't1', content: '{"width":1280,"height":831}' },
        { type: 'tool_result', tool_use_id: 't2', content: '{"done":true,"app":"TextEdit"}' },
        { type: 'tool_result', tool_use_id: 't3', content: 'file text' },
        { type: 'image_url', image_url: { url: SHOT }, _for: 't1' },
      ] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't4', name: 'computer_screenshot', input: {} }] },
      // An older screenshot left out: its note goes in its result too.
      { role: 'user', content: [
        { type: 'tool_result', tool_use_id: 't4', content: '{}' },
        { type: 'text', text: '[An earlier screenshot was left out to save space.]', _for: 't4' },
      ] },
    ];
    const out = L._anthropicBody('claude-sonnet-5-5', { messages, tools: TOOLS });
    const [, asst, results, asst2, results2] = out.messages;
    expect(asst.content[1]).toEqual({ type: 'tool_use', id: 't1', name: 'screenshot', input: {}, toolset_name: 'computer' });
    expect(asst.content[2]).toEqual({ type: 'tool_use', id: 't2', name: 'left_click', input: { coordinate: [10, 20] }, toolset_name: 'computer' });
    expect(asst.content[3]).toEqual({ type: 'tool_use', id: 't3', name: 'read_file', input: { path: 'a' } });
    expect(results.content).toEqual([
      { type: 'tool_result', tool_use_id: 't1', toolset_name: 'computer', content: [
        { type: 'text', text: '{"width":1280,"height":831}' },
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'U0hPVA==' } },
      ] },
      { type: 'tool_result', tool_use_id: 't2', toolset_name: 'computer', content: [{ type: 'text', text: '{"done":true,"app":"TextEdit"}' }] },
      { type: 'tool_result', tool_use_id: 't3', content: 'file text' },
    ]);
    expect(asst2.content[0].toolset_name).toBe('computer');
    expect(results2.content).toEqual([{ type: 'tool_result', tool_use_id: 't4', toolset_name: 'computer', content: [
      { type: 'text', text: '{}' }, { type: 'text', text: '[An earlier screenshot was left out to save space.]' },
    ] }]);
    // Nothing of La Forge's own marking goes to Anthropic.
    expect(JSON.stringify(out)).not.toContain('_for');
  });

  it('carries an error result\'s flag, and leaves images where they were for plain tools', () => {
    const messages = [
      { role: 'user', content: 'x' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'computer_type', input: { text: 'pw' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: 'Error: password field', is_error: true }] },
    ];
    const out = L._anthropicBody('claude-opus-5-5', { messages, tools: TOOLS });
    expect(out.messages[2].content[0]).toMatchObject({ toolset_name: 'computer', is_error: true });
    const old = L._anthropicBody('claude-opus-4-8', { messages: [...messages.slice(0, 2), { role: 'user', content: [
      { type: 'tool_result', tool_use_id: 'a', content: 'ok' }, { type: 'image_url', image_url: { url: SHOT }, _for: 'a' },
    ] }], tools: TOOLS });
    expect(old.messages[1].content[0]).toEqual({ type: 'tool_use', id: 'a', name: 'computer_type', input: { text: 'pw' } });
    expect(old.messages[2].content.map(p => p.type)).toEqual(['tool_result', 'image']);
  });

  it('reads Claude\'s member calls back as the plain tools', () => {
    const r = L._anthropicReply({
      content: [
        { type: 'text', text: 'Clicking.' },
        { type: 'tool_use', id: 'u1', name: 'left_click', toolset_name: 'computer', input: { coordinate: [100, 200], text: 'cmd' } },
        { type: 'tool_use', id: 'u2', name: 'type', toolset_name: 'computer', input: { text: 'Hello' } },
        { type: 'tool_use', id: 'u3', name: 'computer_open_app', input: { app: 'TextEdit' } },
      ],
      stop_reason: 'tool_use', usage: { input_tokens: 1, output_tokens: 2 }, model: 'claude-opus-5-5',
    });
    expect(r.content).toEqual([
      { type: 'text', text: 'Clicking.' },
      { type: 'tool_use', id: 'u1', name: 'computer_click', input: { x: 100, y: 200, button: 'left', modifiers: 'cmd' } },
      { type: 'tool_use', id: 'u2', name: 'computer_type', input: { text: 'Hello' } },
      { type: 'tool_use', id: 'u3', name: 'computer_open_app', input: { app: 'TextEdit' } },
    ]);
    expect(r.stop_reason).toBe('tool_use');
  });
});
