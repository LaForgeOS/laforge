import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// CommandPalette is loaded globally by setup.js

describe('CommandPalette', () => {
  it('should be defined with expected methods', () => {
    expect(globalThis.CommandPalette).toBeDefined();
    expect(typeof globalThis.CommandPalette.init).toBe('function');
    expect(typeof globalThis.CommandPalette.open).toBe('function');
    expect(typeof globalThis.CommandPalette.close).toBe('function');
  });

  describe('_fuzzyScore (via search behavior)', () => {
    // We can't directly access _fuzzyScore, but we can test it by
    // checking search results via init/open/search sequence
    // Instead, let's test the exported fuzzy scoring through behavior

    it('should have ROUTES and ACTIONS internally', () => {
      // The module should expose init, open, close at minimum
      expect(typeof CommandPalette.init).toBe('function');
    });
  });
});

describe('CommandPalette fuzzyScore', () => {
  const fuzzyScore = (q, t) => CommandPalette._fuzzyScore(q, t);

  it('should return 1 for empty query', () => {
    expect(fuzzyScore('', 'Home')).toBe(1);
  });

  it('should score exact substring match high', () => {
    const score = fuzzyScore('home', 'Home dashboard mission control');
    expect(score).toBe(19); // whole word: 15 + query.length(4)
    expect(fuzzyScore('dash', 'Home dashboard mission control')).toBe(14); // inside a word: 10 + 4
  });

  it('should score fuzzy match based on character count', () => {
    const score = fuzzyScore('hmc', 'Home dashboard mission control');
    expect(score).toBe(3); // Matched 3 chars fuzzy
  });

  it('should return 0 for no match', () => {
    const score = fuzzyScore('xyz', 'Home');
    expect(score).toBe(0);
  });

  it('should be case insensitive on text side', () => {
    // fuzzyScore lowercases text but expects pre-lowercased query (done in _search)
    const score = fuzzyScore('home', 'Home Dashboard');
    expect(score).toBeGreaterThan(0);
  });

  it('should prefer longer substring matches', () => {
    const short = fuzzyScore('age', 'Agents list manage');
    const long = fuzzyScore('agents', 'Agents list manage');
    expect(long).toBeGreaterThan(short);
  });

  it('should handle partial fuzzy matches', () => {
    const score = fuzzyScore('agnt', 'agent');
    expect(score).toBe(4); // All 4 chars matched fuzzy
  });

  it('should return 0 for impossible fuzzy match', () => {
    const score = fuzzyScore('zzz', 'agent');
    expect(score).toBe(0);
  });
});

describe('CommandPalette NICE chats and projects', () => {
  // ChatStore is not part of the shared setup; a stand-in with the same API.
  const data = {
    projects: [{ id: 'p1', name: 'Launch <b>plan</b>' }],
    chats: [
      { id: 'c1', project_id: 'p1', title: 'Pricing ideas' },
      { id: 'c2', project_id: null, title: 'Morning notes' },
    ],
    messages: { c1: [{ text: 'What should Pro cost?' }], c2: [{ text: 'Remember the quarterly budget review' }] },
  };
  beforeEach(() => {
    State._reset();
    globalThis.ChatStore = {
      projects: () => data.projects,
      chats: () => data.chats,
      messages: (id) => data.messages[id] || [],
    };
  });

  it('finds a chat by its title and opens it', () => {
    const hit = CommandPalette._search('pricing').find(r => r.label === 'Pricing ideas');
    expect(hit).toMatchObject({ path: '/chat/c1', type: 'chat' });
  });

  it('finds a project by its name and opens its page', () => {
    const hit = CommandPalette._search('launch').find(r => r.path === '/project/p1');
    expect(hit).toMatchObject({ meta: 'Project' });
  });

  it('finds a chat by words inside it, below any title match', () => {
    const results = CommandPalette._search('budget');
    const hit = results.find(r => r.path === '/chat/c2');
    expect(hit).toBeDefined();
    expect(hit.score).toBeLessThan(10);
  });

  it('lists the most recent chats first when the box is empty', () => {
    const results = CommandPalette._search('');
    expect(results.slice(0, 2).map(r => r.path)).toEqual(['/chat/c1', '/chat/c2']);
  });

  it('opens what is picked on Enter, but not on the Enter that takes a Japanese word', () => {
    CommandPalette.init();
    CommandPalette.open();
    const went = vi.spyOn(Router, 'navigate').mockImplementation(() => {});
    const press = (init) => document.getElementById('cmd-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }));
    try {
      press({ isComposing: true });
      press({ keyCode: 229 });
      expect(went).not.toHaveBeenCalled();
      press({});
      expect(went).toHaveBeenCalled();
    } finally { went.mockRestore(); }
  });

  it('escapes a project name shown beside its chat', () => {
    CommandPalette.init();
    CommandPalette._search('pricing');
    const row = [...document.querySelectorAll('.cmd-result')].find(el => el.textContent.includes('Pricing ideas'));
    expect(row.querySelector('.cmd-result-type').innerHTML).toBe('Launch &lt;b&gt;plan&lt;/b&gt;');
  });
});

describe('CommandPalette chat ranking', () => {
  beforeEach(() => {
    State._reset();
    globalThis.ChatStore = { projects: () => [], chats: () => [{ id: 'c9', project_id: null, title: 'Roadmap for the team' }], messages: () => [] };
  });
  it('puts a chat whose title matches above a command that matches as well', () => {
    // "team" is a whole word in the chat title and in Team Designer's keywords.
    expect(CommandPalette._search('team')[0].path).toBe('/chat/c9');
  });
});

describe('CommandPalette chat search edges', () => {
  beforeEach(() => {
    State._reset();
    globalThis.ChatStore = {
      projects: () => [],
      chats: () => [{ id: 'c1', project_id: null, title: 'Build a user guide' }, { id: 'c2', project_id: null, title: 'Open settings' }],
      messages: (id) => id === 'c1' ? [{ text: 'an ox ran' }] : [],
    };
  });
  it('needs the typed text in a title, not scattered letters', () => {
    expect(CommandPalette._search('bdg').some(r => r.type === 'chat')).toBe(false);
  });
  it('skips message text for queries under three letters', () => {
    expect(CommandPalette._search('ox').some(r => r.path === '/chat/c1')).toBe(false);
    expect(CommandPalette._search('ran').some(r => r.path === '/chat/c1')).toBe(true);
  });
  it('keeps a command named exactly what was typed above a chat that mentions it', () => {
    const results = CommandPalette._search('settings');
    expect(results[0].label).toBe('Settings');
    expect(results.some(r => r.path === '/chat/c2')).toBe(true);
  });
});

describe('CommandPalette command ranking', () => {
  // Voice and Remote are offered only on some devices; offer both here.
  let had;
  beforeEach(() => {
    State._reset();
    had = { cs: globalThis.ChatStore, ve: globalThis.VoiceEngine, rv: globalThis.RemoteView, nd: window.NiceDesktop };
    globalThis.ChatStore = { projects: () => [], chats: () => [], messages: () => [] };
    globalThis.VoiceEngine = { supported: () => true };
    globalThis.RemoteView = {};
    window.NiceDesktop = { isDesktop: true };
  });
  afterEach(() => {
    const put = (o, k, v) => { if (v === undefined) delete o[k]; else o[k] = v; };
    put(globalThis, 'ChatStore', had.cs);
    put(globalThis, 'VoiceEngine', had.ve);
    put(globalThis, 'RemoteView', had.rv);
    put(window, 'NiceDesktop', had.nd);
  });

  const labels = (q) => CommandPalette._search(q).map(r => r.label);

  it('lists only the page named by a plain word', () => {
    expect(labels('code')).toEqual(['Code']);
    expect(labels('alerts')).toEqual(['Alerts']);
    expect(labels('docs')).toEqual(['Documentation']);
    expect(labels('voice')).toEqual(['Voice']);
    expect(labels('remote')).toEqual(['Remote']);
    expect(labels('credit')).toEqual(['Credit']);
    expect(labels('usage')).toEqual(['Usage']);
    expect(labels('settings')).toEqual(['Settings']);
    expect(labels('new chat')).toEqual(['New Chat']);
  });

  it('does not match letters scattered through the keywords', () => {
    // c, o, d, e are all in Credit's keywords, in that order.
    expect(labels('code')).not.toContain('Credit');
    expect(labels('alerts')).not.toContain('Credit');
  });

  it('still finds a page by a keyword, whole or by its start', () => {
    expect(labels('wallet')).toEqual(['Credit']);
    expect(labels('billing')).toEqual(['Credit']); // its name until 2026-12-22
    expect(labels('notif')).toEqual(['Alerts']);
    expect(labels('mcp')).toEqual(['Connectors']);
    expect(labels('sign out')).toEqual(['Security']);
  });

  it('does not match a keyword from its middle, and puts such a name last', () => {
    // "allet" is inside "wallet", a keyword of Credit's.
    expect(labels('allet')).toEqual([]);
    // "edit" is inside "Credit" and starts "Editor".
    expect(labels('edit')).toEqual(['Theme Editor', 'Credit']);
    expect(labels('board')).toContain('Keyboard Shortcuts');
  });

  it('puts a name match above a keyword match', () => {
    // "chat" is in New Chat's name and in Home's keywords.
    expect(labels('chat').slice(0, 2)).toEqual(['New Chat', 'Home']);
    // "theme" is a whole word in two names and starts a third.
    expect(labels('theme')).toEqual(['Theme Editor', 'Toggle Theme', 'Themes']);
  });

  it('still matches scattered letters in a name', () => {
    expect(labels('stg')).toContain('Settings');
    expect(labels('thed')).toContain('Theme Editor');
  });
});

// On a phone it covers the screen and there is no Esc key: without this
// button the only way out was to open something.
describe('Its Close button', () => {
  it('shuts it', () => {
    if (!document.querySelector('.cmd-palette')) CommandPalette.init();
    const el = [...document.querySelectorAll('.cmd-palette')].pop();
    CommandPalette.open();
    const shut = [...el.querySelectorAll('.cmd-palette-box button')].find(b => /close/i.test(b.getAttribute('aria-label') || ''));
    expect(shut).toBeTruthy();
    shut.click();
    expect(el.classList.contains('open')).toBe(false);
  });
});

describe('Escape in it', () => {
  it('shuts it, but not when it only drops a half-made Japanese word', () => {
    if (!document.querySelector('.cmd-palette')) CommandPalette.init();
    const el = [...document.querySelectorAll('.cmd-palette')].pop();
    CommandPalette.open();
    const press = (init) => el.querySelector('input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init }));
    press({ isComposing: true });
    press({ keyCode: 229 });
    expect(el.classList.contains('open')).toBe(true);
    press({});
    expect(el.classList.contains('open')).toBe(false);
  });
});

describe('Another page under an open search', () => {
  it('shuts it', () => {
    if (!document.querySelector('.cmd-palette')) CommandPalette.init();
    const el = [...document.querySelectorAll('.cmd-palette')].pop();
    CommandPalette.open();
    expect(el.classList.contains('open')).toBe(true);
    const here = location.hash;
    location.hash = '#/usage';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    history.replaceState(null, '', here || '#');
    expect(el.classList.contains('open')).toBe(false);
  });
});

// The arrows moved a color and nothing else: a screen reader heard nothing,
// and from the ninth result on the chosen one was below the edge.
describe('CommandPalette by keyboard', () => {
  const box = () => document.getElementById('cmd-input');
  const press = (k) => box().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const chosen = () => {
    const rows = [...document.querySelectorAll('#cmd-results [role="option"]')];
    const row = document.getElementById(box().getAttribute('aria-activedescendant') || 'none');
    expect(rows.filter(r => r.getAttribute('aria-selected') === 'true')).toEqual(row ? [row] : []);
    return rows.indexOf(row);
  };
  let seen, real;
  beforeEach(() => {
    State._reset();
    globalThis.ChatStore = { projects: () => [], chats: () => [], messages: () => [] };
    CommandPalette.init();
    real = Element.prototype.scrollIntoView;
    seen = [];
    Element.prototype.scrollIntoView = function (o) { seen.push([this.id, o]); };
    CommandPalette._search('');
  });
  afterEach(() => { Element.prototype.scrollIntoView = real; });

  it('says which result Enter runs, and keeps it in sight', () => {
    const n = document.querySelectorAll('#cmd-results .cmd-result').length;
    expect(n).toBeGreaterThan(9);
    expect(box().getAttribute('role')).toBe('combobox');
    expect(document.getElementById(box().getAttribute('aria-controls')).getAttribute('role')).toBe('listbox');
    expect(box().getAttribute('aria-expanded')).toBe('true');
    expect(chosen()).toBe(0);
    for (let i = 1; i < 10; i++) { press('ArrowDown'); expect(chosen()).toBe(i); }
    const row = document.querySelector('.cmd-result.selected');
    expect(seen.at(-1)).toEqual([row.id, { block: 'nearest' }]);
    for (let i = 0; i < 10; i++) press('ArrowUp');
    expect(chosen()).toBe(n - 1);
  });

  it('says when nothing was found, and goes on working after', () => {
    const says = document.querySelector('#cmd-palette [role="status"]');
    expect(says.textContent).toBe('');
    CommandPalette._search('zzzzqqq');
    expect(says.isConnected).toBe(true);
    expect(says.textContent).toBe('No results found');
    expect(box().getAttribute('aria-expanded')).toBe('false');
    expect(chosen()).toBe(-1);
    press('ArrowDown');
    press('ArrowUp');
    press('Enter');
    CommandPalette._search('');
    expect(says.textContent).toBe('');
    expect(chosen()).toBe(0);
  });
});
