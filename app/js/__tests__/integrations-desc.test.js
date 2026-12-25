import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { resolve } from 'path';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const require = createRequire(import.meta.url);
installViewMocks();

beforeAll(() => {
  globalThis.DocsContent = require('../lib/docs-content.js');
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
    State.set('mcp_connections', [{ id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee1', catalog_id: 'linear', status: 'connected',
      available_tools: ['list_issues', 'save_issue'] }]);
    IntegrationsView.render(el);
    const card = cardFor(el, 'Linear');
    expect(card.querySelector('.mcp-scope-badge').textContent).toBe('R+W');
    expect(card.querySelector('.mcp-catalog-desc').textContent).toBe('Issues, projects, comments, teams, cycles, docs');
  });

  it('leaves no word of a card alone on its last line', () => {
    const css = readFileSync(resolve(__dirname, '../../css/app.css'), 'utf8');
    expect(css).toMatch(/\.mcp-catalog-desc \{[^}]*text-wrap:balance/);
  });

  // The list keeps growing, La Forge's and theirs.
  it('says of no service how many apps it reaches', () => {
    IntegrationsView.render(el);
    for (const text of [el.textContent, DocsContent.BODIES.integrations]) expect(text).not.toMatch(/\d[\d,]*\+? (?:[\w-]+ )?apps\b/i);
  });

  // What La Forge still has to arrange with a service is not the reader's to know.
  it('says of a service that is coming what it will reach, and nothing of approvals', () => {
    IntegrationsView.render(el);
    const soon = IntegrationsView.MCP_CATALOG.filter(m => m.comingSoon);
    expect(soon.length).toBeGreaterThan(0);
    for (const m of soon) expect(cardFor(el, m.name).textContent, m.name).toContain('Coming soon');
    for (const text of [...soon.map(m => m.desc), DocsContent.BODIES.integrations]) expect(text).not.toMatch(/approval|review|enrollment|pending/i);
  });

  it('says before connecting what the sign-in lets a chat do', () => {
    IntegrationsView.render(el);
    const desc = (name) => cardFor(el, name).querySelector('.mcp-catalog-desc').textContent;
    const docs = document.createElement('div');
    docs.innerHTML = DocsContent.BODIES.integrations;
    const inDocs = (name) => [...docs.querySelectorAll('li')].find(li => li.querySelector('strong')?.textContent === name).textContent;
    // Google is asked to read mail and calendars, and for the files La Forge makes in Drive.
    expect(desc('Google Workspace')).toBe('Reads Gmail and Calendar. In Drive, only files La Forge made.');
    expect(cardFor(el, 'Google Workspace').querySelector('.mcp-catalog-tools').textContent).not.toMatch(/send|draft|calendar_create|calendar_update/);
    expect(inDocs('Google Workspace')).not.toMatch(/send|draft|update|delete/);
    // Slack and GitHub are asked for writing too.
    for (const name of ['Slack', 'GitHub']) {
      expect(desc(name), name).toMatch(/— read & write$/);
      expect(inDocs(name), name).toMatch(/\(read & write\)$/);
    }
    // These sign-ins ask for no such limit.
    for (const name of ['Notion', 'Stripe', 'Klaviyo']) expect(desc(name) + inDocs(name), name).not.toContain('read-only');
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
    State.set('mcp_connections', [{ id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee2', catalog_id: 'linear', status: 'connected',
      available_tools: ['list_issues', 'get_issue'] }]);
    IntegrationsView.render(el);
    expect(cardFor(el, 'Linear').querySelector('.mcp-catalog-desc').textContent).toMatch(/— read-only$/);
    expect(cardFor(el, 'Sentry').querySelector('.mcp-catalog-desc').textContent).toMatch(/— read-only$/);
  });

  it('drops "read & write" from a connected card whose tools only read, as its badge says', () => {
    State.set('mcp_connections', [{ id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee3', catalog_id: 'github', status: 'connected',
      available_tools: ['search_code', 'list_issues'] }]);
    IntegrationsView.render(el);
    const card = cardFor(el, 'GitHub');
    expect(card.querySelector('.mcp-scope-badge').textContent).toBe('R');
    expect(card.querySelector('.mcp-catalog-desc').textContent).toBe('Repos, issues, pull requests, code, releases, Actions');
  });
});
