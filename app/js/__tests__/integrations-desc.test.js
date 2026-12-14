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

  it('keeps "read-only" when the connection can only read, and before connecting', () => {
    State.set('mcp_connections', [{ id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee2', catalog_id: 'slack', status: 'connected',
      available_tools: ['slack_read_channel', 'slack_search_public'] }]);
    IntegrationsView.render(el);
    expect(cardFor(el, 'Slack').querySelector('.mcp-catalog-desc').textContent).toMatch(/— read-only$/);
    expect(cardFor(el, 'Linear').querySelector('.mcp-catalog-desc').textContent).toMatch(/— read-only$/);
  });
});
