/**
 * Connectors for someone who hears the page: each button says which app it
 * is for, and each card has a heading to move by.
 */
import { describe, it, expect, beforeAll, beforeEach, onTestFinished } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
beforeAll(() => loadModule('views/integrations.js'));

const row = (n, over) => ({ id: `aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee${n}`, status: 'connected', available_tools: ['get_page'], ...over });
let el;
beforeEach(() => {
  State._reset();
  el = document.createElement('div');
  document.body.innerHTML = '';
  document.body.append(el);
  State.set('mcp_connections', [
    row(1, { catalog_id: 'notion', name: 'Notion' }),
    row(2, { catalog_id: 'slack', name: 'Slack', status: 'error' }),
    row(3, { catalog_id: 'custom-1', name: 'My "Tools"', server_url: 'https://mcp.example.com/x', available_tools: [] }),
    row(4, { catalog_id: 'custom-2', name: 'Old server', server_url: 'https://old.example.com/x', status: 'error' }),
  ]);
  IntegrationsView.render(el);
});
const grid = () => el.querySelector('#intg-mcp-grid');

it('Connectors says which of a connector\'s tools are off', () => {
  globalThis.McpBridge = { toolsOn: () => ['search'] };
  onTestFinished(() => { delete globalThis.McpBridge; });
  State.set('mcp_connections', [row(1, { catalog_id: 'notion', name: 'Notion', available_tools: ['get_page', 'search'] })]);
  IntegrationsView.render(el);
  expect([...el.querySelectorAll('#intg-mcp-grid .mcp-tool-pill--off, #intg-mcp-grid .mcp-tool-pill--read')].map(p => p.textContent)).toEqual(['search', 'get_page (off)']);
});

it('Connectors says whether its grid or its list is on', () => {
  const on = () => ['grid', 'list'].map(v => el.querySelector('#mcp-view-' + v).getAttribute('aria-pressed'));
  expect(on()).toEqual(['true', 'false']);
  el.querySelector('#mcp-view-list').click();
  expect(on()).toEqual(['false', 'true']);
  el.querySelector('#mcp-view-grid').click();
  expect(on()).toEqual(['true', 'false']);
});

describe.each(['grid', 'list'])('Connectors, read out in the %s view', (view) => {
  beforeEach(() => el.querySelector('#mcp-view-' + view).click());

  it('says which app each button is for', () => {
    const buttons = [...grid().querySelectorAll('button')];
    const names = buttons.map(b => b.getAttribute('aria-label') || b.textContent.trim());
    for (const name of ['Connect Linear', 'Notion: connected. Disconnect', 'Reconnect Slack', 'Disconnect Slack', 'Find tools for My "Tools"', 'My "Tools": connected. Disconnect', 'Disconnect Old server', 'Asana: coming soon']) expect(names).toContain(name);
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
    // What is seen on a button is in its name, or it can't be called by voice.
    const own = buttons.filter(b => !b.matches('.mcp-tools-btn'));
    expect(own.filter(b => !b.getAttribute('aria-label').toLowerCase().includes(b.textContent.trim().toLowerCase())).map(b => b.outerHTML)).toEqual([]);
  });

  it('has a heading for each app', () => {
    const cards = [...grid().children];
    expect(cards.length).toBeGreaterThan(10);
    expect(cards.filter(c => c.querySelectorAll('[role="heading"][aria-level="2"]').length !== 1).map(c => c.textContent.trim().slice(0, 40))).toEqual([]);
  });
});
