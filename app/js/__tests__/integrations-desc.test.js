import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();

beforeAll(() => {
  loadModule('views/integrations.js');
});

function cardFor(el, name) {
  return [...el.querySelectorAll('.mcp-catalog-card')]
    .find(c => c.querySelector('.mcp-catalog-name')?.textContent.trim().startsWith(name));
}

describe('IntegrationsView connector descriptions', () => {
  let el;
  beforeEach(() => {
    State._reset();
    el = document.createElement('div');
    document.body.innerHTML = '';
    document.body.append(el);
  });

  it('drops "read-only" from a connected card whose tools can make changes', () => {
    State.set('mcp_connections', [{ id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee1', catalog_id: 'slack', status: 'connected',
      available_tools: ['slack_read_channel', 'slack_send_message'] }]);
    IntegrationsView.render(el);
    const card = cardFor(el, 'Slack');
    expect(card.querySelector('.mcp-scope-badge').textContent).toBe('R+W');
    expect(card.querySelector('.mcp-catalog-desc').textContent).toBe('Messages, channels, threads, canvases, users');
  });

  it('goes by the same rule as a chat, what the server says of a tool included', () => {
    const badge = (tools, defs) => {
      State.set('mcp_connections', [{ id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee3', catalog_id: 'hubspot', status: 'connected', available_tools: tools, tool_definitions: defs }]);
      IntegrationsView.render(el);
      return cardFor(el, 'HubSpot').querySelector('.mcp-scope-badge').textContent;
    };
    expect(badge(['get_crm_objects', 'manage_crm_objects'])).toBe('R+W');
    expect(badge(['get_crm_objects', 'campaign_overview'])).toBe('R+W');
    expect(badge(['get_crm_objects', 'campaign_overview'], { campaign_overview: { annotations: { readOnlyHint: true } } })).toBe('R');
  });

  it('finds mail under "email", and says so when a search finds nothing', () => {
    IntegrationsView.render(el);
    const search = (text) => {
      const box = el.querySelector('#intg-mcp-search');
      box.value = text;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      return [...el.querySelectorAll('.mcp-catalog-name, .intg-list-name')].map(n => n.textContent.trim());
    };
    expect(search('email')).toEqual(['Google Workspace', 'Microsoft 365']);
    // Each word on its own: they stand apart on a card.
    expect(search('Google Drive')).toEqual(['Google Workspace']);
    expect(search('outlook  calendar')).toEqual(['Microsoft 365']);
    expect(search('google zzz')).toEqual([]);
    expect(search('zzz')).toEqual([]);
    expect(el.querySelector('#intg-mcp-grid').textContent).toBe('No connectors match.');
    el.querySelector('#mcp-view-list').click();
    expect(el.querySelector('#intg-mcp-grid').textContent).toBe('No connectors match.');
    expect(search('').length).toBeGreaterThan(20);
  });

  it('keeps "read-only" when the connection can only read, and before connecting', () => {
    State.set('mcp_connections', [{ id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee2', catalog_id: 'slack', status: 'connected',
      available_tools: ['slack_read_channel', 'slack_search_public'] }]);
    IntegrationsView.render(el);
    expect(cardFor(el, 'Slack').querySelector('.mcp-catalog-desc').textContent).toMatch(/— read-only$/);
    expect(cardFor(el, 'Linear').querySelector('.mcp-catalog-desc').textContent).toMatch(/— read-only$/);
  });
});
