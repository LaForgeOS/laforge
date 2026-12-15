/* ═══════════════════════════════════════════════════════════════════
   NICE — Connectors View
   The account menu's Connectors: the apps and MCP servers La Forge
   connects to (IntegrationsView). Models has its own page (#/models,
   VaultView) since 2026-12-02; before that the two were tabs here, so an
   old ?tab=models link moves on to Models. The route keeps its old name,
   /connections, so OAuth returns and saved links still land.
═══════════════════════════════════════════════════════════════════ */

const ConnectionsView = (() => {
  const title = 'Connectors';

  function render(el) {
    const tab = new URLSearchParams((window.location.hash || '').split('?')[1] || '').get('tab');
    if (tab === 'models' || tab === 'vault') { location.replace('#/models'); return; }
    if (typeof IntegrationsView !== 'undefined') IntegrationsView.render(el);
    else el.innerHTML = '<p class="text-muted">Connectors could not load.</p>';
  }

  // The router calls this on the way out; the page under this one closes
  // what it opened over the app.
  function destroy() {
    if (typeof IntegrationsView !== 'undefined' && IntegrationsView.destroy) IntegrationsView.destroy();
  }

  return { title, render, destroy };
})();
