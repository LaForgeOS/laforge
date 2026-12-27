/* ═══════════════════════════════════════════════════════════════════
   NICE — Integrations View
   Combined API keys + MCP server connections management.
   The Connectors page (ConnectionsView, #/connections).
═══════════════════════════════════════════════════════════════════ */

const IntegrationsView = (() => {
  const title = 'Connectors';
  const _esc = Utils.esc;

  /* ── MCP Server Catalog ───────────────────────────────────────── */
  /* Umbrella catalog entries map to per-service mcp_connections rows
     (e.g. the 'google' card matches google-gmail / google-calendar /
     google-drive rows written by the google-oauth callback). */
  const MCP_CATALOG = [
    { id:'google',    name:'Google Workspace', desc:'Reads Gmail and Calendar. In Drive, only files LaForge made.', find:'email files', icon:'brand-google', tools:['gmail_search_messages','gmail_read_message','gmail_list_labels','calendar_list_events','calendar_get_event','calendar_list_calendars','drive_search_files','drive_get_file','drive_read_file','drive_upload_file','drive_create_folder'], transport:'streamable-http', auth:'oauth', cat:'workspace' },
    { id:'microsoft', name:'Microsoft 365',    desc:'Outlook, Calendar, Contacts, OneDrive — read & write', find:'email files', icon:'brand-microsoft', tools:['outlook_search_messages','outlook_send_message','outlook_create_draft','calendar_ms_list_events','calendar_ms_create_event','contacts_ms_search','onedrive_search_files','onedrive_read_file','onedrive_upload_file'], transport:'streamable-http', auth:'oauth', cat:'workspace' },
    { id:'hubspot',   name:'HubSpot',           desc:'CRM objects, properties, campaigns — read & write',          icon:'brand-hubspot',   tools:['search_crm_objects','get_crm_objects','manage_crm_objects','search_properties','get_properties','search_owners','get_organization_details','get_user_details','get_campaign_contacts_by_type','get_campaign_analytics','get_campaign_asset_metrics'], transport:'streamable-http', auth:'oauth', cat:'crm' },
    { id:'github',    name:'GitHub',            desc:'Repos, issues, pull requests, code, releases, Actions — read & write', icon:'brand-github', tools:['search_code','search_issues','search_pull_requests','search_repositories','search_users','get_commit','get_file_contents','get_label','get_latest_release','get_me','get_release_by_tag','get_tag','get_team_members','get_teams','issue_read','pull_request_read','list_branches','list_commits','list_issue_types','list_issues','list_pull_requests','list_releases','list_tags'], transport:'streamable-http', auth:'oauth', cat:'dev' },
    { id:'slack',     name:'Slack',             desc:'Messages, channels, threads, canvases, users — read & write',         icon:'brand-slack',  tools:['slack_search_public','slack_search_public_and_private','slack_search_channels','slack_search_users','slack_read_channel','slack_read_thread','slack_read_canvas','slack_read_user_profile'], transport:'streamable-http', auth:'oauth', cat:'comms' },
    { id:'linear',    name:'Linear',            desc:'Issues, projects, comments, teams, cycles, docs — read-only',      icon:'brand-linear', tools:['list_issues','get_issue','list_projects','get_project','list_teams','get_team','list_users','get_user','list_comments','list_cycles','list_milestones','get_milestone','list_documents','get_document','list_issue_labels','list_project_labels','list_issue_statuses','get_issue_status','get_attachment','extract_images','search_documentation'], transport:'streamable-http', auth:'oauth', cat:'pm' },
    { id:'notion',    name:'Notion',            desc:'Pages, databases, comments, teams, users',             icon:'brand-notion', tools:['notion-search','notion-fetch','notion-get-comments','notion-get-teams','notion-get-users'], transport:'streamable-http', auth:'oauth', cat:'docs' },
    { id:'stripe',    name:'Stripe',            desc:'Customers, payments, subscriptions, invoices, products', icon:'brand-stripe', tools:['list_customers','list_payment_intents','list_subscriptions','list_invoices','list_products','list_prices','list_coupons','list_disputes','retrieve_balance','get_stripe_account_info','fetch_stripe_resources','search_stripe_resources','search_stripe_documentation','stripe_api_details','stripe_api_search','stripe_integration_recommender'], transport:'streamable-http', auth:'oauth', cat:'payments' },
    { id:'atlassian', name:'Atlassian',         desc:'Jira issues, Confluence pages, Compass components — read-only',     icon:'brand-atlassian', tools:['searchJiraIssuesUsingJql','getJiraIssue','getVisibleJiraProjects','getTransitionsForJiraIssue','getIssueLinkTypes','getJiraIssueRemoteIssueLinks','getJiraIssueTypeMetaWithFields','getJiraProjectIssueTypesMetadata','lookupJiraAccountId','searchConfluenceUsingCql','getConfluencePage','getConfluenceSpaces','getPagesInConfluenceSpace','getConfluencePageDescendants','getConfluencePageFooterComments','getConfluencePageInlineComments','getConfluenceCommentChildren','searchAtlassian','fetchAtlassian','getTeamworkGraphContext','getTeamworkGraphObject','getCompassComponent','getCompassComponents','getCompassComponentActivityEvents','getCompassComponentLabels','getCompassComponentTypes','getCompassCustomFieldDefinitions','getCompassComponentsOwnedByMyTeams','atlassianUserInfo','getAccessibleAtlassianResources'], transport:'streamable-http', auth:'oauth', cat:'pm' },
    { id:'supabase', name:'Supabase', desc:'Read project details, table names, Edge Functions and migration history.', icon:'brand-supabase', tools:['supabase_project','supabase_tables','supabase_functions','supabase_migrations'], transport:'streamable-http', auth:'oauth', project:true, cat:'dev' },
    { id:'cloudflare',name:'Cloudflare',        desc:'Workers, KV, R2, D1, Hyperdrive — read, and run any SQL on D1', icon:'brand-cloudflare', tools:['accounts_list','set_active_account','search_cloudflare_documentation','workers_list','workers_get_worker','workers_get_worker_code','kv_namespaces_list','kv_namespace_get','r2_buckets_list','r2_bucket_get','d1_databases_list','d1_database_get','d1_database_query','hyperdrive_configs_list','hyperdrive_config_get','migrate_pages_to_workers_guide'], transport:'streamable-http', auth:'oauth', cat:'dev' },
    { id:'cf-pages', name:'Cloudflare Pages', desc:'Deploy a static site to an existing Pages project and check its status.', find:'hosting preview production publish', icon:'brand-cloudflare', tools:['cf_pages_project','cf_pages_status','cf_pages_deploy'], transport:'streamable-http', auth:'oauth', project:true, cat:'dev' },
    { id:'cf-browser', name:'Cloudflare Browser',       desc:'Read web pages — HTML, Markdown, screenshots — billed to your Cloudflare account', icon:'brand-cloudflare', tools:['accounts_list','set_active_account','get_url_html_content','get_url_markdown','get_url_screenshot'], transport:'streamable-http', auth:'oauth', cat:'dev' },
    { id:'cf-observability', name:'Cloudflare Observability', desc:'Workers logs, metrics, field discovery — read-only debugging for production Workers', icon:'brand-cloudflare', tools:['accounts_list','set_active_account','query_worker_observability','observability_keys','observability_values'], transport:'streamable-http', auth:'oauth', cat:'dev' },
    { id:'cf-builds',  name:'Cloudflare Builds',        desc:'Workers Builds CI/CD — list builds, fetch details, pull logs — read-only',          icon:'brand-cloudflare', tools:['accounts_list','set_active_account','workers_builds_set_active_worker','workers_builds_list_builds','workers_builds_get_build','workers_builds_get_build_logs'], transport:'streamable-http', auth:'oauth', cat:'dev' },
    { id:'sentry',    name:'Sentry',            desc:'Issues, events, projects, releases, Seer analysis — read-only',     icon:'brand-sentry', tools:['find_organizations','find_projects','find_teams','find_releases','find_dsns','get_issue_details','get_event_details','get_trace_details','get_doc_url','search_issues','search_events','analyze_issue_with_seer','get_seer_run_state','whoami'], transport:'streamable-http', auth:'oauth', cat:'dev' },
    { id:'calendly',  name:'Calendly',          desc:'Scheduling: event types, availability, booked meetings', icon:'brand-calendly', tools:['availability-list_user_availability_schedules','availability-get_user_availability_schedule','availability-list_user_busy_times','event_types-create_event_type','event_types-update_event_type','event_types-list_event_types','event_types-get_event_type','event_types-list_event_type_available_times','event_types-list_event_type_availability_schedule','event_types-update_event_type_availability_schedule','locations-list_user_meeting_locations','meetings-list_events','meetings-get_event','meetings-cancel_event','meetings-create_invitee','meetings-list_event_invitees','meetings-get_event_invitee','meetings-create_invitee_no_show','meetings-get_invitee_no_show','meetings-delete_invitee_no_show','notetaker-list_recaps','notetaker-get_recap','notetaker-get_recap_transcript','organizations-get_organization','organizations-list_organization_memberships','organizations-get_organization_membership','organizations-list_organization_invitations','organizations-create_organization_invitation','organizations-revoke_organization_invitation','routing_forms-list_routing_forms','routing_forms-get_routing_form','routing_forms-list_routing_form_submissions','routing_forms-get_routing_form_submission','scheduling_links-create_single_use_scheduling_link','shares-create_share','users-get_current_user','users-get_user','list_calendly_skills','load_calendly_skill'], transport:'streamable-http', auth:'oauth', cat:'workspace' },
    { id:'zapier',    name:'Zapier',            desc:'Runs actions in the apps you use with Zapier. The ones you turn on there show up as tools.', icon:'brand-zapier', tools:['discover_zapier_actions','enable_zapier_action','list_enabled_zapier_actions','execute_zapier_read_action'], transport:'streamable-http', auth:'oauth', cat:'automation' },
    { id:'airtable',  name:'Airtable',          desc:'Workspaces, bases, tables, records, comments — read-only',           icon:'brand-airtable', tools:['list_workspaces','list_bases','get_base_schema','list_tables','list_records','search_records','get_record','list_record_comments'], transport:'streamable-http', auth:'oauth', cat:'docs' },
    { id:'monday',    name:'monday.com',        desc:'Boards, items, sub-items, updates, documents',           icon:'brand-monday', tools:['monday-list-boards','monday-get-board-groups','monday-list-items-in-groups','monday-list-subitems-in-items','monday-get-board-by-id','monday-get-item-by-id','monday-get-update','monday-list-documents','monday-get-document-content'], transport:'streamable-http', auth:'oauth', cat:'pm', comingSoon:true },
    { id:'klaviyo',   name:'Klaviyo',           desc:'Profiles, lists, segments, campaigns, flows, events, metrics', icon:'brand-klaviyo', tools:['get_profiles','get_profile','get_lists','get_list','get_segments','get_segment','get_campaigns','get_campaign','get_events','get_metrics','get_metric','get_flows','get_flow'], transport:'streamable-http', auth:'oauth', cat:'marketing' },
    { id:'miro',      name:'Miro',              desc:'Boards, items, connectors, tags, search — read-only',                icon:'brand-miro', tools:['list_boards','get_specific_board','list_items_on_board','get_specific_item','list_connectors_on_board','get_specific_connector','list_tags_on_board','get_tag','search_board_content'], transport:'streamable-http', auth:'oauth', cat:'design' },
    { id:'replicate', name:'Replicate',         desc:'Bring your own Replicate account — search and run thousands of open-source models (Flux, Stable Diffusion, Kling, Luma, Bark) billed to your Replicate account, not LaForge', icon:'brand-replicate', tools:['search','search_docs','list_collections','get_collections','list_hardware','get_account','list_models','get_models','list_models_examples','get_models_readme','list_models_versions','get_models_versions','create_models','update_models','create_models_predictions','create_predictions','list_predictions','get_predictions','cancel_predictions','create_deployments','update_deployments','list_deployments','get_deployments','create_deployments_predictions','create_trainings','list_trainings','get_trainings','cancel_trainings'], transport:'streamable-http', auth:'oauth', cat:'media' },
    { id:'vercel',    name:'Vercel',            desc:'Deployments, projects, build & runtime logs',  icon:'brand-vercel', tools:['list_teams','list_projects','get_project','list_deployments','get_deployment','get_deployment_build_logs','get_runtime_logs','search_documentation'], transport:'streamable-http', auth:'oauth', cat:'dev', comingSoon:true },
    { id:'asana',     name:'Asana',             desc:'Projects, tasks, sections, comments',           icon:'brand-asana', tools:['list_workspaces','list_projects','get_project','list_tasks','get_task','search_tasks'], transport:'streamable-http', auth:'oauth', cat:'pm', comingSoon:true },
    { id:'figma',     name:'Figma',             desc:'Files, frames, components, design tokens', icon:'brand-figma', tools:['list_files','get_file','get_node','get_components','search_files'], transport:'streamable-http', auth:'oauth', cat:'design', comingSoon:true },
    { id:'docusign',  name:'DocuSign',          desc:'Envelopes, templates, accounts, folders', icon:'brand-docusign', tools:['list_envelopes','get_envelope','list_templates','get_template','list_accounts','list_folders','get_user_info'], transport:'streamable-http', auth:'oauth', cat:'docs', comingSoon:true },
  ];

  /* Exact match on catalog_id, then umbrella-prefix fallback so
     per-service rows resolve to the umbrella card. One of them that needs
     signing in again stands for them all: they share the sign-in. */
  function _matchConnection(catalogId, mcps) {
    const exact = mcps.find(c => c.catalog_id === catalogId);
    if (exact) return exact;
    const rows = mcps.filter(c => c.catalog_id && c.catalog_id.startsWith(catalogId + '-'));
    return rows.find(c => c.status === 'error') || rows[0];
  }

  // A persisted connection carries its Supabase row UUID as its id. Rows
  // created in-session before the next DB hydration keep a synthetic 'mc-…'
  // id, so a UUID is the signal that there is a server-side row to delete.
  function _isPersistedId(id) {
    return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
  }

  // connIds with a delete in flight, so a double-click can't re-confirm.
  const _disconnecting = new Set();
  // catalog ids / custom-url keys with a create in flight, so a double-click
  // can't open a second insert while the first is unconfirmed.
  const _connecting = new Set();

  // Google shows a box for each of its services, and connects only those
  // ticked. The rest come back as "gmail,drive".
  const NOTHING_TICKED = 'No box was ticked on Google\'s page. Connect again and tick the ones LaForge may read.';
  const _unticked = (list) => String(list || '').split(',').map(k => ({ gmail: 'Gmail', calendar: 'Calendar', drive: 'Drive' })[k]).filter(Boolean);

  function _permissionError(service) {
    if (service === 'supabase') return 'Reconnect and select exactly one Supabase project with read-only access. If project selection is unavailable, use Manual setup.';
    if (service === 'cf-pages') return 'Reconnect and allow account read access and Cloudflare Pages Edit for the intended account, or use Manual setup.';
    return 'Check the permissions you granted and reconnect.';
  }

  // Back from a provider whose sign-in could not be saved
  // (?google_oauth_error=…). Any link can say so: only its name is used.
  function _sayNotSaved() {
    const [path, query] = window.location.hash.split('?');
    const params = new URLSearchParams(query || '');
    const key = [...params.keys()].find(k => k.endsWith('_error'));
    const service = key && MCP_CATALOG.find(m => key.startsWith(m.id.replace(/-/g, '_') + '_'));
    if (!service) return;
    history.replaceState(null, '', path);
    const why = {
      permission: ['Not connected', _permissionError(service.id)],
      declined: ['Not connected', `Signing in to ${service.name} didn't finish. Connect it again when you're ready.`],
      nothing_ticked: ['Not connected', NOTHING_TICKED],
    }[params.get(key)] || ['Connection failed', `Could not finish connecting ${service.name}, please try again.`];
    if (typeof Notify !== 'undefined') Notify.send({ title: why[0], message: why[1], type: 'error' });
  }

  /* ── OAuth Return Handler ─────────────────────────────────────── */
  /* Lookup of `?<provider>_connected=true` params we may receive when
     the OAuth callback redirects back here. Adding a new provider is
     a single new row, not another duplicated if-block. */
  const OAUTH_RETURN_TOASTS = {
    google_connected:    { title: 'Google connected',       message: 'Your Google account is now linked.' },
    microsoft_connected: { title: 'Microsoft 365 connected', message: 'Your Microsoft account is now linked.' },
    hubspot_connected:   { title: 'HubSpot connected',      message: 'Your HubSpot account is now linked.' },
    github_connected:    { title: 'GitHub connected',       message: 'Your GitHub account is now linked.' },
    slack_connected:     { title: 'Slack connected',        message: 'Your Slack workspace is now linked.' },
    linear_connected:    { title: 'Linear connected',       message: 'Your Linear workspace is now linked.' },
    notion_connected:    { title: 'Notion connected',       message: 'Your Notion workspace is now linked.' },
    stripe_connected:    { title: 'Stripe connected',       message: 'Your Stripe account is now linked.' },
    atlassian_connected: { title: 'Atlassian connected',    message: 'Your Atlassian site is now linked.' },
    cloudflare_connected:{ title: 'Cloudflare connected',   message: 'Your Cloudflare account is now linked.' },
    cf_browser_connected:{ title: 'Cloudflare Browser connected', message: 'Browser Rendering is now linked.' },
    cf_observability_connected:{ title: 'Cloudflare Observability connected', message: 'Workers Observability is now linked.' },
    cf_builds_connected:{ title: 'Cloudflare Builds connected', message: 'Workers Builds is now linked.' },
    sentry_connected:    { title: 'Sentry connected',       message: 'Your Sentry organization is now linked.' },
    calendly_connected:  { title: 'Calendly connected',     message: 'Your Calendly account is now linked.' },
    zapier_connected:    { title: 'Zapier connected',       message: 'Your Zapier MCP server is now linked. Pick the actions it may use at mcp.zapier.com.' },
    airtable_connected:  { title: 'Airtable connected',     message: 'Your Airtable workspace is now linked.' },
    monday_connected:    { title: 'monday.com connected',   message: 'Your monday.com workspace is now linked.' },
    klaviyo_connected:   { title: 'Klaviyo connected',      message: 'Your Klaviyo account is now linked.' },
    miro_connected:      { title: 'Miro connected',         message: 'Your Miro account is now linked.' },
    replicate_connected: { title: 'Replicate connected',    message: 'Your Replicate account is now linked.' },
  };

  let _oauthHandled = false;
  let _returned = null; // the connector a provider sent the user back from, and what was left out there, until the rows are read
  let _bar = null; // where the toolbar is drawn: the page's header row, or the view
  function _handleOAuthReturn(el) {
    if (_oauthHandled) return;
    const hashParts = window.location.hash.split('?');
    const params = new URLSearchParams(hashParts[1] || window.location.search || '');

    const key = Object.keys(OAUTH_RETURN_TOASTS).find(k => params.get(k) === 'true');
    if (!key) return;

    _oauthHandled = true;
    // Any link can carry it, so it is said once the account's rows have it so.
    _returned = [key.replace('_connected', '').replace(/_/g, '-'), _unticked(params.get('google_missing'))];
    // Clean URL first so a re-render won't see the param a second time.
    const cleanHash = hashParts[0] || '#/connections';
    history.replaceState(null, '', cleanHash);
    // The callback just inserted the row server-side: fetch again, and the
    // State subscription redraws the cards when it lands. With nothing
    // loaded yet, render() is about to fetch anyway.
    if (!_pending()) _loadMcps();
  }

  function _sayConnected(service, without) {
    const conn = _matchConnection(service, _conns());
    const toast = OAUTH_RETURN_TOASTS[service.replace(/-/g, '_') + '_connected'];
    if (!toast || !conn || conn.status !== 'connected' || typeof Notify === 'undefined') return;
    if (service === 'zapier') {
      if (conn.auth_type !== 'oauth') return;
      // Zapier has a different set of actions per account. The first
      // discovery populates the connected card and NICE Chat's tool list.
      if (!conn.available_tools?.length && typeof McpBridge !== 'undefined') {
        McpBridge.discoverTools(conn.id).catch(() => {
          if (_conns().some(c => c.id === conn.id)) Notify.send({
            title: 'Could not load Zapier actions',
            message: 'Check the actions enabled in Zapier and reconnect to try again.', type: 'error',
          });
        });
      }
    }
    const [boxes, them] = without[1] ? ['their boxes were', 'them'] : ['its box was', 'it'];
    const message = !without.length ? toast.message
      : `Connected without ${without.join(' and ')}: ${boxes} not ticked. To add ${them}, disconnect Google Workspace and connect it again.`;
    Notify.send({ title: toast.title, message, type: 'system' });
  }

  /* ── Render ───────────────────────────────────────────────────── */
  function render(el) {
    // A project return must never be mistaken for a saved connection.
    const returnedProject = _readProjectReturn();
    if (!returnedProject) {
      _handleOAuthReturn(el);
      _sayNotSaved();
    }

    // A fresh mount starts from the default toolbar, so the search and view
    // state match what the markup below shows.
    _mcpView = 'grid'; _mcpQ = '';
    _closeDisconnect();
    _closeToolPicker();
    _closeProject();
    if (_pending()) _loadMcps();

    // The search, counts and grid/list switch go in the page's header row,
    // level with the sidebar's; drawn on their own (a test), they stay here.
    const slot = typeof Router !== 'undefined' && Router.headActions ? Router.headActions() : null;
    _bar = slot || el;
    const toolbar = `
          <div class="intg-toolbar">
            <div class="search-box intg-search">
              <svg class="icon icon-sm search-icon" fill="none" stroke="currentColor" stroke-width="1.5"><use href="#icon-search"/></svg>
              <input type="text" class="search-input" id="intg-mcp-search" placeholder="Search connectors" aria-label="Search connectors">
            </div>
            <p class="integrations-stats">${_statsHTML()}</p>
            <div class="intg-view-toggle">
              <button class="bp-rarity-btn active" data-view="grid" id="mcp-view-grid" title="Grid view" aria-pressed="true">
                <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>
              </button>
              <button class="bp-rarity-btn" data-view="list" id="mcp-view-list" title="List view" aria-pressed="false">
                <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
              </button>
            </div>
          </div>`;
    if (slot) slot.innerHTML = toolbar;

    el.innerHTML = `
      <div class="integrations-wrap">
        <p class="intg-load-error" role="alert"${_loadFailed && _pending() ? '' : ' hidden'}>Your connections did not load. <button type="button" class="btn btn-xs intg-retry-btn">Try again</button></p>

        <!-- ═══ MCP Servers Section ═══ -->
        <div class="integrations-section">
          ${_bar === el ? toolbar : ''}
          <div class="mcp-catalog-grid" id="intg-mcp-grid">
            ${_cardsHTML()}
          </div>
          <div style="margin-top:12px">
            <button class="btn btn-sm" id="btn-add-custom-mcp"${_pending() ? ' disabled' : ''}>
              <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5"><use href="#icon-plus"/></svg>
              Add custom MCP server
            </button>
          </div>
        </div>

        <!-- AI Models moved to separate tab -->

      </div>

      <!-- Custom MCP Modal -->
      <div class="modal-overlay" id="modal-add-mcp">
        <div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="mcp-title">
          <div class="modal-hdr">
            <h3 class="modal-title" id="mcp-title">Add a custom MCP server</h3>
            <button class="modal-close" id="close-mcp-modal" aria-label="Close">
              <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5"><use href="#icon-x"/></svg>
            </button>
          </div>
          <div class="modal-body">
            <form id="mcp-custom-form" class="auth-form">
              <div class="auth-field">
                <label for="mcp-name">Server name</label>
                <input type="text" id="mcp-name" required placeholder="e.g. My Custom MCP" />
              </div>
              <div class="auth-field">
                <label for="mcp-url">Server URL</label>
                <input type="url" id="mcp-url" required placeholder="https://mcp.example.com" aria-describedby="mcp-error" />
              </div>
              <div class="auth-field">
                <label for="mcp-transport">Transport</label>
                <select id="mcp-transport" class="filter-select builder-select">
                  <option value="streamable-http">Streamable HTTP</option>
                  <option value="sse">SSE (Server-Sent Events)</option>
                </select>
              </div>
              <p class="auth-sub">The server has to work without a sign-in, or carry its access in the URL. LaForge can't keep a separate key or token for it yet.</p>
              <div class="auth-error" id="mcp-error" role="alert"></div>
              <button type="submit" class="auth-submit">Connect server</button>
            </form>
          </div>
        </div>
      </div>

      <!-- Zapier Connect Modal -->
      <div class="modal-overlay" id="modal-zapier">
        <div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="zapier-title">
          <div class="modal-hdr">
            <h3 class="modal-title" id="zapier-title">Connect Zapier</h3>
            <button class="modal-close" id="close-zapier-modal" aria-label="Close">
              <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5"><use href="#icon-x"/></svg>
            </button>
          </div>
          <div class="modal-body">
            <form id="zapier-form" class="auth-form">
              <p class="auth-sub">Zapier gives each account its own MCP server URL. Visit <a href="https://mcp.zapier.com" target="_blank" rel="noopener">mcp.zapier.com</a>, create or open your MCP server, then copy its Server URL (it contains a private access token) and paste it below.</p>
              <div class="auth-field">
                <label for="zapier-url">MCP Server URL</label>
                <input type="password" id="zapier-url" autocomplete="off" autocapitalize="none" spellcheck="false" required placeholder="https://mcp.zapier.com/api/v1/connect?token=..." aria-describedby="zapier-error" />
              </div>
              <div class="auth-error" id="zapier-error" role="alert"></div>
              <button type="submit" class="auth-submit">Connect Zapier</button>
            </form>
          </div>
        </div>
      </div>
    `;

    _bindEvents(el);
    _watch(el);
    if (returnedProject) _resumeProject(returnedProject);

    // AI Models moved to separate tab in SecurityView
  }

  /* ── Connection state ─────────────────────────────────────────── */
  function _conns() {
    const rows = State.get('mcp_connections');
    return Array.isArray(rows) ? rows : [];
  }

  // Every change this view makes to the list. It retires any fetch still in
  // flight, so an older answer can't undo the change when it lands.
  function _setConns(rows) {
    _loadSeq++;
    State.set('mcp_connections', rows);
  }

  // Signed in, and the user's rows have not arrived yet. Cards hold their
  // buttons until they do: a card drawn from a guess can offer Connect for
  // something already connected, or the reverse.
  // Shown in a form that was already open when the view went pending.
  const _NOT_LOADED = 'Your connections are still loading. Try again in a moment.';

  function _pending() {
    return !!State.get('user') && !Array.isArray(State.get('mcp_connections'));
  }

  function _statsHTML() {
    const mcps = _conns();
    const wait = _pending();
    const num = (n) => (wait ? '…' : n);
    // As the cards show them: Google's three rows are one connection.
    const cards = MCP_CATALOG.map(m => _cardConn(m, mcps)).filter(Boolean), own = _customConns(mcps);
    const count = (list, status) => list.filter(m => m.status === status).length;
    const tools = mcps.reduce((sum, c) => sum + (c.available_tools || []).length, 0);
    if (!wait && !mcps.length) return '';
    const stat = (n, label) => `<span class="intg-stat"><span class="intg-stat-num">${n}</span> ${label}</span>`;
    const bad = (n, label, tip) => (n ? `<span class="intg-stat" title="${tip}"><span class="status-dot dot-r"></span><span class="intg-stat-num">${n}</span> ${label}</span>` : '');
    return [
      stat(num(count([...cards, ...own], 'connected')), 'connected'),
      stat(num(tools), tools === 1 ? 'tool' : 'tools'),
      bad(count(cards, 'error'), 'to reconnect', 'The provider rejected these connections\' sign-in. Click Reconnect on the card to sign in again.'),
      bad(count(own, 'error'), 'not reached', 'These servers of your own didn\'t answer. Click Find tools on the card to try again.'),
    ].filter(Boolean).join('<span class="intg-stat-sep" aria-hidden="true">·</span>');
  }

  // Redraw what depends on the connections (stats, cards) and nothing else,
  // so the search text and the grid or list choice stay put.
  function _paint(el) {
    const stats = _bar?.querySelector('.integrations-stats');
    if (stats) stats.innerHTML = _statsHTML();
    const note = el.querySelector('.intg-load-error');
    if (note) note.hidden = !(_loadFailed && _pending());
    const add = el.querySelector('#btn-add-custom-mcp');
    if (add) add.disabled = _pending();
    _applyFilters(el);
  }

  // One subscription for the mounted view: whatever changes the connections
  // (the boot fetch, connect, disconnect, tool discovery) or the signed-in
  // user redraws the cards.
  let _mounted = null;
  function _onChange() {
    if (_showing()) _paint(_mounted);
  }
  function _showing() {
    return !!_mounted && document.contains(_mounted) && !!_mounted.querySelector('.integrations-wrap');
  }
  // A different account (or none) while the view is open: fetch its rows
  // here too, so the cards never wait on a fetch made elsewhere. The same
  // user set again (a token refresh) changes nothing and redraws nothing.
  let _userId = null;
  function _onUser(user) {
    const id = user ? user.id : null;
    if (id === _userId) return;
    _userId = id;
    _closeProject();
    if (_showing()) Utils.shutWindow(_mounted.querySelector('#modal-zapier'));
    if (!_showing()) return;
    if (_pending()) _loadMcps();
    _paint(_mounted);
    if (_waitingProject && id) _resumeProject(_waitingProject);
  }
  function _watch(el) {
    _mounted = null; // State.on replays the current value; skip that paint
    State.off('mcp_connections', _onChange); State.on('mcp_connections', _onChange);
    State.off('user', _onUser); State.on('user', _onUser);
    const user = State.get('user');
    _userId = user ? user.id : null;
    _mounted = el;
  }

  /* ── Card Renderers ──────────────────────────────────────────── */
  /* What a card shows: its row, or the rows of Google's services as one. They
     share a sign-in, so when one of them needs it again the card does. */
  function _cardConn(mcp, mcps) {
    const conn = _matchConnection(mcp.id, mcps);
    const rows = conn ? _cardConns(conn.id, mcp.id) : [];
    if (rows.length < 2) return conn;
    const all = (list) => [...new Set(rows.flatMap(c => list(c) || []))];
    return {
      ...(rows.find(c => c.status === 'error') || conn),
      name: mcp.name,
      available_tools: all(c => c.available_tools),
      enabled_tools: all(_toolsOn),
      tool_definitions: Object.assign({}, ...rows.map(c => c.tool_definitions)),
    };
  }

  function _reconnectHint(mcp, conn) {
    if (mcp.project) return 'Sign in again and choose the same project.';
    if (mcp.id === 'zapier') return 'Sign in to Zapier again.';
    const tip = 'The OAuth token for this connection was rejected by the provider. Click to re-authorize.';
    return conn.last_error ? `${tip}\n\nGateway: ${conn.last_error}` : tip;
  }

  // Each button's name says its app: "Connect" alone is on every card.
  function _renderActionButton(mcp, conn, size) {
    const sizeCls = size === 'xs' ? 'btn-xs' : 'btn-sm';
    if (mcp.comingSoon) {
      return `<button class="btn ${sizeCls}" aria-label="${mcp.name}: coming soon" disabled>Coming soon</button>`;
    }
    if (_pending()) {
      return `<button class="btn ${sizeCls}" disabled>${_loadFailed ? 'Unavailable' : 'Loading…'}</button>`;
    }
    // Not disabled: that would drop the focus. Another press does nothing.
    if (_starting.has(mcp.id)) {
      return `<button class="btn ${sizeCls} mcp-connect-btn" data-catalog-id="${mcp.id}" aria-label="Connecting ${mcp.name}" aria-disabled="true">Connecting…</button>`;
    }
    // The primary action always opens the provider. Keep manual setup
    // available separately without asking everyone for an access token.
    const byUrl = mcp.id === 'zapier' && conn?.auth_type !== 'oauth';
    const manual = (mcp.project || byUrl)
      ? `<button class="btn ${sizeCls} mcp-manual-btn" data-catalog-id="${mcp.id}" aria-label="Manual setup for ${mcp.name}">Manual setup</button>`
      : '';
    if (conn && conn.status === 'error') {
      const tip = _reconnectHint(mcp, conn);
      return `<button class="btn ${sizeCls} btn-danger mcp-reconnect-btn" data-catalog-id="${mcp.id}" data-conn-id="${conn.id}" aria-label="Reconnect ${mcp.name}" title="${Utils.escAttr(tip)}"><span class="status-dot dot-r"></span> Reconnect</button><button class="btn ${sizeCls} mcp-disconnect-btn" data-catalog-id="${mcp.id}" data-conn-id="${conn.id}" aria-label="Disconnect ${mcp.name}">Disconnect</button>${manual}`;
    }
    if (conn) {
      const renew = byUrl
        ? `<button class="btn ${sizeCls} mcp-reconnect-btn" data-catalog-id="zapier" aria-label="Use login for Zapier" title="Replace the private URL with a Zapier sign-in">Use login</button>`
        : mcp.project || (mcp.id === 'zapier' && !conn.available_tools?.length)
          ? `<button class="btn ${sizeCls} mcp-reconnect-btn" data-catalog-id="${mcp.id}" data-conn-id="${conn.id}" aria-label="Reconnect ${mcp.name}">Reconnect</button>${manual}`
          : '';
      return `<button class="btn ${sizeCls} mcp-disconnect-btn" data-catalog-id="${mcp.id}" data-conn-id="${conn.id}" aria-label="${mcp.name}: connected. Disconnect"><span class="status-dot dot-g"></span> Connected</button>${_renderToolsButton(conn, sizeCls, mcp.id)}${renew}`;
    }
    return `<button class="btn ${sizeCls} btn-primary mcp-connect-btn" data-catalog-id="${mcp.id}" aria-label="Connect ${mcp.name}">Connect</button>${manual}`;
  }

  function _renderMcpCards(catalog, mcps, viewMode) {
    return catalog.map(mcp => {
      const conn = _cardConn(mcp, mcps);
      const connected = !!conn;
      const errored = connected && conn.status === 'error';
      // OAuth tokens that the provider rejected — see _renderActionButton
      // for the Reconnect CTA. We add a card-level modifier so the visual
      // signal isn't button-only.
      const stateMod = errored ? 'mcp-catalog-card--error'
                       : connected ? 'mcp-catalog-card--connected' : '';
      const listMod  = errored ? 'intg-list-row--error'
                       : connected ? 'intg-list-row--connected' : '';
      const errorBadgeTip = errored && _reconnectHint(mcp, conn);
      if (viewMode === 'list') {
        return `<div class="intg-list-row ${listMod}" data-cat="${mcp.cat}">
          <div class="intg-list-icon"><svg class="intg-list-icon-svg"><use href="#icon-${mcp.icon}"/></svg></div>
          <span class="intg-list-name" role="heading" aria-level="2">${mcp.name}${errored ? ` <span class="mcp-error-badge" title="${Utils.escAttr(errorBadgeTip)}">Reconnect</span>` : ''}</span>
          <span class="intg-list-desc">${_descFor(mcp, conn)}</span>
          ${_renderActionButton(mcp, conn, 'xs')}
        </div>`;
      }
      // When the MCP is connected we have real tool IDs from the
      // server — render those with read/write badges. Otherwise fall
      // back to the catalog preview list.
      const realTools = connected ? (conn.available_tools || []) : [];
      const toolPills = connected && realTools.length
        ? _renderToolPills(realTools, conn)
        : mcp.tools.map(t => `<span class="mcp-tool-pill">${t}</span>`).join('');

      const scopeBadge = connected ? _renderScopeBadge(realTools, conn) : '';
      const errorBadge = errored
        ? ` <span class="mcp-error-badge" title="${Utils.escAttr(errorBadgeTip)}">Reconnect</span>`
        : '';

      return `<div class="mcp-catalog-card ${stateMod}" data-cat="${mcp.cat}">
        <div class="mcp-catalog-top">
          <div class="mcp-catalog-icon"><svg class="mcp-catalog-icon-svg"><use href="#icon-${mcp.icon}"/></svg></div>
          <div class="mcp-catalog-info">
            <span class="mcp-catalog-name" role="heading" aria-level="2">${mcp.name}${errorBadge || scopeBadge}</span>
            <span class="mcp-catalog-desc">${_descFor(mcp, conn)}</span>
          </div>
        </div>
        <div class="mcp-catalog-tools">${toolPills}</div>
        <div class="mcp-catalog-footer">
          <span class="mcp-catalog-transport"></span>
          <span class="mcp-catalog-acts">${_renderActionButton(mcp, conn, 'sm')}</span>
        </div>
      </div>`;
    }).join('');
  }

  /* ── Custom servers ──────────────────────────────────────────────
     A row no catalogue entry stands for: a server added with Add Custom
     MCP, or one whose entry has left the catalogue. Each gets a card of
     its own. Without one it was saved and shown nowhere, with no way to
     disconnect it. */
  function _customConns(mcps) {
    return mcps.filter(c => !MCP_CATALOG.some(m => c.catalog_id === m.id || (c.catalog_id && c.catalog_id.startsWith(m.id + '-'))));
  }

  // The host only: the rest of a server's URL can carry its access token.
  function _hostOf(url) {
    try { return new URL(url).host; } catch (_) { return ''; }
  }

  const _customName = (conn) => String(conn.name || 'Custom server');

  // connIds whose server is being asked for its tools.
  const _discovering = new Set();

  function _renderCustomActions(conn, sizeCls) {
    const id = Utils.escAttr(conn.id);
    const name = Utils.escAttr(_customName(conn));
    const tools = (conn.available_tools || []).length;
    // Chats offer a connection only once it has tools, and nothing else
    // asks a server that listed none. The gateway reaches a server by its
    // saved row, so a signed-out row has no one to ask. Not disabled while
    // it asks: the cards are redrawn, and a disabled button drops the focus.
    const asking = _discovering.has(conn.id);
    const find = tools || !_isPersistedId(conn.id) ? '' : `<button type="button" class="btn ${sizeCls} mcp-discover-btn" data-conn-id="${id}" aria-label="${asking ? `Asking ${name} for its tools` : `Find tools for ${name}`}"${asking ? ' aria-disabled="true"' : ''}>${asking ? 'Asking…' : 'Find tools'}</button>`;
    const state = conn.status === 'error' ? '<span class="status-dot dot-r"></span> Disconnect' : '<span class="status-dot dot-g"></span> Connected';
    return `${find}<button class="btn ${sizeCls} mcp-disconnect-btn" data-catalog-id="" data-conn-id="${id}" aria-label="${conn.status === 'error' ? `Disconnect ${name}` : `${name}: connected. Disconnect`}">${state}</button>${_renderToolsButton(conn, sizeCls)}`;
  }

  function _renderCustomCards(rows, viewMode) {
    return rows.map(conn => {
      const tools = conn.available_tools || [];
      const none = conn.status === 'error' ? 'Could not be reached' : 'No tools yet';
      const name = _esc(_customName(conn));
      const desc = _esc(['Custom server', _hostOf(conn.server_url)].filter(Boolean).join(' · '));
      const icon = (cls) => `<svg class="${cls}" fill="none" stroke="currentColor" stroke-width="1.5"><use href="#icon-globe"/></svg>`;
      if (viewMode === 'list') {
        return `<div class="intg-list-row intg-list-row--connected" data-custom="${Utils.escAttr(conn.id)}">
          <div class="intg-list-icon">${icon('intg-list-icon-svg')}</div>
          <span class="intg-list-name" role="heading" aria-level="2">${name}</span>
          <span class="intg-list-desc">${desc}${tools.length ? '' : ` · ${none}`}</span>
          ${_renderCustomActions(conn, 'btn-xs')}
        </div>`;
      }
      return `<div class="mcp-catalog-card mcp-catalog-card--connected" data-custom="${Utils.escAttr(conn.id)}">
        <div class="mcp-catalog-top">
          <div class="mcp-catalog-icon">${icon('mcp-catalog-icon-svg')}</div>
          <div class="mcp-catalog-info">
            <span class="mcp-catalog-name" role="heading" aria-level="2">${name}${_renderScopeBadge(tools, conn)}</span>
            <span class="mcp-catalog-desc">${desc}</span>
          </div>
        </div>
        <div class="mcp-catalog-tools">${tools.length ? _renderToolPills(tools, conn) : `<span class="mcp-tool-pill mcp-tool-pill--more">${none}</span>`}</div>
        <div class="mcp-catalog-footer">
          <span class="mcp-catalog-transport"></span>
          <span class="mcp-catalog-acts">${_renderCustomActions(conn, 'btn-sm')}</span>
        </div>
      </div>`;
    }).join('');
  }

  /* Ask a saved server for its tools (through the gateway) and say how it
     went: this answer is the first word on whether it works. */
  async function _discoverCustom(connId, name) {
    if (_discovering.has(connId)) return;
    const say = (title, message, type) => { if (typeof Notify !== 'undefined') Notify.send({ title, message, type }); };
    // Pressed from the card: each redraw replaces the button, so the focus
    // is handed to the one the card shows now.
    const held = !!document.activeElement?.classList?.contains('mcp-discover-btn');
    const redraw = () => {
      _onChange();
      if (!held || !_showing() || (document.activeElement && document.activeElement !== document.body)) return;
      const card = [..._mounted.querySelectorAll('[data-custom]')].find(c => c.dataset.custom === connId);
      (card?.querySelector('.mcp-discover-btn') || card?.querySelector('.mcp-disconnect-btn'))?.focus();
    };
    let tools = null;
    let why = '';
    _discovering.add(connId);
    redraw();
    try {
      if (!_isPersistedId(connId) || typeof McpBridge === 'undefined') throw new Error('unavailable');
      tools = await McpBridge.discoverTools(connId);
    } catch (err) {
      tools = null;
      why = (err && err.reason && Utils.plainError({ message: err.reason }, '')) || '';
    } finally {
      _discovering.delete(connId);
      // An answer puts "connected" back.
      if (!tools) _setConns(_conns().map(c => (c.id === connId ? { ...c, status: 'error' } : c)));
      redraw();
    }
    // Disconnected, or another account, while the server answered.
    if (!_conns().some(c => c.id === connId)) return;
    if (!tools) say(`Could not reach ${name}`, `It is saved, but its tools could not be read${why ? ` (${why.replace(/\.$/, '')})` : ''}. Check the URL and that the server needs no sign-in, then press Find tools on its card.`, 'error');
    else if (!tools.length) say(`${name} has no tools`, 'The server answered and listed no tools, so chats have nothing to use. Press Find tools on its card to ask again.', 'error');
    else say('Custom MCP server connected', `${name} is now connected to your account.`, 'system');
  }

  /* ── Tool classification helpers ──────────────────────────────── */

  /** 'read', or 'write' for a tool a chat asks about first: the same rule. */
  function _classifyTool(name, conn) {
    const def = ((conn && conn.tool_definitions) || {})[name];
    // The gateway defines these fixed, project-specific tools. Even
    // before discovery, distinguish the deploy action from metadata reads.
    const project = MCP_CATALOG.find(m => m.project && m.id === conn?.catalog_id);
    const hints = def?.annotations || (project?.tools.includes(name) ? { readOnlyHint: name !== 'cf_pages_deploy' } : undefined);
    return AgentExecutor.classifyTool('mcp::' + name, hints);
  }

  /** Render the tool pill list with read/write coloring; a tool not ticked is crossed out. */
  // A card names this many tools at most; Tools lists them all.
  const CARD_TOOLS = 8;
  const _toolsOn = (conn) => (typeof McpBridge !== 'undefined' && McpBridge.toolsOn ? McpBridge.toolsOn(conn) : conn.available_tools);
  function _renderToolPills(tools, conn) {
    const on = new Set(conn ? _toolsOn(conn) : tools);
    // Those on first, so a card shows what chats can use.
    const ordered = [...tools.filter(t => on.has(t)), ...tools.filter(t => !on.has(t))];
    const more = ordered.length - CARD_TOOLS;
    const shown = more > 0 ? ordered.slice(0, CARD_TOOLS) : ordered;
    return shown.map(t => {
      const kind = _classifyTool(t, conn);
      const off = !on.has(t);
      const tip = (kind === 'write' ? 'Can make changes: a chat asks you first' : 'Only reads') + (off ? '. Off: chats don\'t offer it' : '');
      return `<span class="mcp-tool-pill mcp-tool-pill--${kind}${off ? ' mcp-tool-pill--off' : ''}" title="${Utils.escAttr(tip)}">${Utils.esc(t)}${off ? '<span class="sr-only"> (off)</span>' : ''}</span>`;
    }).join('') + (more > 0 ? `<span class="mcp-tool-pill mcp-tool-pill--more" title="Tools lists them all">and ${more} more</span>` : '');
  }

  /* ── Choosing a connection's tools ──────────────────────────────
     Chats and scheduled chats offer only the tools ticked here
     (mcp_connections.enabled_tools; all of them until the account
     chooses). Fewer tools cost less: each one's description goes to the
     model with every step of a reply, and a model takes 128 at most. */
  function _renderToolsButton(conn, sizeCls, catalogId = '') {
    const all = (conn.available_tools || []).length;
    if (!all || typeof McpBridge === 'undefined' || !McpBridge.toolsOn) return '';
    const on = McpBridge.toolsOn(conn).length;
    const label = on === all ? `Tools · ${all}` : `Tools · ${on} of ${all}`;
    return `<button type="button" class="btn ${sizeCls} mcp-tools-btn" data-catalog-id="${Utils.escAttr(catalogId)}" data-conn-id="${Utils.escAttr(conn.id)}" aria-label="${Utils.escAttr(`Choose ${conn.name || 'its'} tools: ${on} of ${all} on`)}">${label}</button>`;
  }

  let _picker = null; // { overlay, name, on: a Set of tools for each row's id, q }
  function _openToolPicker(connId, catalogId) {
    const conns = _cardConns(connId, catalogId);
    if (!conns.length || _picker) return;
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay tool-pick-overlay';
    const name = conns.length > 1 ? _cardName(connId, catalogId) : conns[0].name;
    const picker = _picker = { overlay, name, on: new Map(conns.map(c => [c.id, new Set(McpBridge.toolsOn(c))])), q: '', error: '' };
    // Descriptions help choose: a connection that never described its tools is asked now.
    const ask = conns.filter(c => !c.tool_definitions || !Object.keys(c.tool_definitions).length);
    _picker.loading = ask.length;
    document.body.appendChild(overlay);
    _paintPicker(true);
    Utils.openWindow(overlay, { first: '.tool-pick-search', onShut: () => {
      _picker = null;
      overlay.remove();
      // Saving drew the cards again, and with them the button that had the focus.
      if (document.activeElement === document.body && _mounted) [..._mounted.querySelectorAll('.mcp-tools-btn')].find(b => b.dataset.connId === connId)?.focus();
    } });
    overlay.addEventListener('click', (e) => {
      const act = e.target.closest('[data-pick]');
      if (!act) return;
      const what = act.dataset.pick;
      if (what === 'cancel') _closeToolPicker();
      else if (what === 'save') _saveToolPicker();
      else if (what === 'all' || what === 'none') {
        for (const { conn, name } of _pickerShown()) _picker.on.get(conn.id)[what === 'all' ? 'add' : 'delete'](name);
        _paintPicker();
      }
    });
    overlay.addEventListener('change', (e) => {
      const box = e.target.closest('input[data-tool]');
      if (!box) return;
      _picker.on.get(box.dataset.conn)[box.checked ? 'add' : 'delete'](box.dataset.tool);
      _paintPickerCount();
    });
    overlay.addEventListener('input', (e) => {
      if (!e.target.matches('.tool-pick-search')) return;
      _picker.q = e.target.value.toLowerCase().trim();
      _paintPicker();
    });
    for (const c of ask) {
      McpBridge.discoverTools(c.id).catch(() => null).then(() => {
        if (_picker !== picker) return;
        _picker.loading--;
        // All of them are on until the account chooses, those found only now too.
        const now = _conns().find(r => r.id === c.id);
        if (now && !Array.isArray(now.enabled_tools)) (now.available_tools || []).filter(n => !(c.available_tools || []).includes(n)).forEach(n => _picker.on.get(c.id).add(n));
        _paintPicker();
      });
    }
  }

  const _pickerConns = () => (_picker ? _conns().filter(c => _picker.on.has(c.id)) : []);
  const _toolWords = (name) => String(name || '').replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().trim();
  const _toolDesc = (conn, name) => ((conn.tool_definitions || {})[name] || {}).description || '';
  function _pickerShown() {
    const q = _picker.q;
    return _pickerConns().flatMap(conn => (conn.available_tools || [])
      .filter(n => _finds(q, n, _toolWords(n), _toolDesc(conn, n)))
      .map(name => ({ conn, name })));
  }

  const _pickerOn = (conn) => (conn.available_tools || []).filter(n => _picker.on.get(conn.id).has(n));
  function _pickerCountText() {
    const conns = _pickerConns();
    const all = conns.reduce((sum, c) => sum + (c.available_tools || []).length, 0);
    const n = conns.reduce((sum, c) => sum + _pickerOn(c).length, 0);
    if (!n) return `None on: chats won't offer ${_picker.name || 'it'}.`;
    return `${n} of ${all} on${n > 128 ? '. A model takes 128 at most, so a chat can\'t use them all' : ''}.`;
  }
  function _paintPickerCount() {
    const p = _picker && _picker.overlay.querySelector('.tool-pick-count');
    if (p) p.textContent = _pickerCountText();
  }

  function _paintPicker(first) {
    const conns = _pickerConns();
    if (!conns.length) { _closeToolPicker(); return; }
    const shown = _pickerShown();
    const rows = shown.map(({ conn, name: n }, i) => {
      const d = _toolDesc(conn, n);
      const write = _classifyTool(n, conn) === 'write';
      const service = conns.length > 1 && conn !== shown[i - 1]?.conn ? `<h4 class="tool-pick-of">${Utils.esc(conn.name)}</h4>` : '';
      return `${service}<label class="tool-pick-row"><input type="checkbox" data-conn="${Utils.escAttr(conn.id)}" data-tool="${Utils.escAttr(n)}" ${_picker.on.get(conn.id).has(n) ? 'checked' : ''} />
        <span class="tool-pick-text"><span class="tool-pick-name">${Utils.esc(_toolWords(n))}${write ? ' <span class="tool-pick-tag">Asks first</span>' : ''}</span>${d ? `<span class="tool-pick-desc">${Utils.esc(d.length > 160 ? d.slice(0, 157) + '…' : d)}</span>` : ''}</span></label>`;
    }).join('');
    const list = rows || `<p class="tool-pick-empty">${_picker.q ? 'No tools match.' : 'No tools.'}</p>`;
    if (!first) {
      _picker.overlay.querySelector('.tool-pick-list').innerHTML = list + (_picker.loading ? '<p class="tool-pick-empty">Loading descriptions…</p>' : '');
      _paintPickerCount();
      const err = _picker.overlay.querySelector('.tool-pick-err');
      err.textContent = _picker.error; err.hidden = !_picker.error;
      return;
    }
    _picker.overlay.innerHTML = `
      <div class="modal-box tool-pick-box" role="dialog" aria-modal="true" aria-labelledby="tool-pick-title">
        <div class="modal-body">
          <h3 class="modal-title" id="tool-pick-title">${Utils.esc(_picker.name || 'Connector')} tools</h3>
          <p class="tool-pick-sub">Chats and scheduled chats offer only the tools you tick. Fewer cost less on paid models: each tool's description goes to the model with every step of a reply. Tools that change something still ask you first; scheduled chats never use them.</p>
          <div class="tool-pick-bar">
            <input type="search" class="memory-input tool-pick-search" placeholder="Search tools" aria-label="Search tools" />
            <button type="button" class="btn btn-sm" data-pick="all">All</button>
            <button type="button" class="btn btn-sm" data-pick="none">None</button>
          </div>
          <div class="tool-pick-list" role="group" aria-label="Tools">${list}${_picker.loading ? '<p class="tool-pick-empty">Loading descriptions…</p>' : ''}</div>
          <p class="tool-pick-count" aria-live="polite">${Utils.esc(_pickerCountText())}</p>
          <p class="tool-pick-err" role="alert" hidden></p>
          <div class="confirm-acts">
            <button type="button" class="btn btn-sm" data-pick="cancel">Cancel</button>
            <button type="button" class="btn btn-sm btn-primary" data-pick="save">Save</button>
          </div>
        </div>
      </div>`;
  }

  async function _saveToolPicker() {
    const conns = _pickerConns();
    if (!conns.length || _picker.saving) return;
    _picker.saving = true;
    try {
      await Promise.all(conns.map(c => {
        const on = _pickerOn(c);
        return McpBridge.setEnabledTools(c.id, on.length === (c.available_tools || []).length ? null : on);
      }));
      _closeToolPicker();
    } catch (e) {
      if (!_picker) return;
      _picker.saving = false;
      _picker.error = Utils.plainError(e, 'The tools could not be saved.');
      _paintPicker();
    }
  }

  function _closeToolPicker() {
    if (_picker) Utils.shutWindow(_picker.overlay);
  }

  /** The card's description. The catalog's own ends with what the sign-in
      asks for; a connection's badge goes by its tools. Where the two differ
      ("read-only" beside R+W, "read & write" beside R), drop the words so the
      card doesn't contradict itself. */
  function _descFor(mcp, conn) {
    if (mcp.project && conn) {
      const project = _projectName(mcp, conn);
      if (project) return `<strong class="intg-project-name">${_esc(project)}</strong> · ${mcp.desc}`;
    }
    const tools = conn ? (conn.available_tools || []) : [];
    if (!tools.length) return mcp.desc;
    const writes = tools.some(t => _classifyTool(t, conn) === 'write');
    return mcp.desc.replace(writes ? /\s*—\s*read-only.*$/ : /\s*—\s*read & write$/, '');
  }

  /** Derive a "Read only" / "Read + Write" badge from the tool set. */
  function _renderScopeBadge(tools, conn) {
    if (!Array.isArray(tools) || !tools.length) return '';
    const hasWrite = tools.some(t => _classifyTool(t, conn) === 'write');
    if (hasWrite) {
      return ' <span class="mcp-scope-badge mcp-scope-badge--write" title="This connection can make changes on your behalf">R+W</span>';
    }
    return ' <span class="mcp-scope-badge mcp-scope-badge--read" title="This connection can only read data">R</span>';
  }

  /* ── Filter & View Logic ─────────────────────────────────────── */
  let _mcpView = 'grid', _mcpQ = '';
  // Word by word: "google drive" is Google Workspace, whose card says Drive.
  const _finds = (q, ...text) => q.split(/\s+/).every(w => text.join(' ').toLowerCase().includes(w));

  // The catalogue's cards, then one for each custom server.
  function _cardsHTML() {
    let filtered = MCP_CATALOG;
    let custom = _customConns(_conns());
    if (_mcpQ) {
      filtered = filtered.filter(m => _finds(_mcpQ, m.name, m.desc, m.find));
      custom = custom.filter(c => _finds(_mcpQ, _customName(c), 'custom server', _hostOf(c.server_url)));
    }
    return _renderMcpCards(filtered, _conns(), _mcpView) + _renderCustomCards(custom, _mcpView) || '<p class="text-muted">No connectors match.</p>';
  }

  function _applyFilters(el) {
    const grid = el.querySelector('#intg-mcp-grid');
    if (grid) {
      grid.className = _mcpView === 'list' ? 'intg-list-container' : 'mcp-catalog-grid';
      grid.innerHTML = _cardsHTML();
    }
  }

  /* ── Data Loading ─────────────────────────────────────────────── */
  /* Fetch the user's rows into State; the subscription in _watch redraws.
     A failed fetch leaves State untouched and shows "Try again". Only the
     latest call may answer, and only for the account that asked. */
  let _loadSeq = 0;
  let _loadFailed = false;
  function _loadMcps() {
    const user = State.get('user');
    if (!user) return;
    const seq = ++_loadSeq;
    _loadFailed = false;
    const current = () => {
      const now = State.get('user');
      return seq === _loadSeq && !!now && now.id === user.id;
    };
    return SB.db('mcp_connections').list({ userId: user.id }).then(rows => {
      if (!Array.isArray(rows)) throw new Error('No rows');
      if (!current()) return;
      State.set('mcp_connections', rows);
      const back = _returned;
      _returned = null;
      if (back) _sayConnected(...back);
    }).catch(() => {
      if (!current()) return;
      _loadFailed = true;
      _onChange();
    });
  }

  /* ── Events ───────────────────────────────────────────────────── */
  function _bindEvents(el) {
    // Delegate connect/disconnect/reconnect clicks. Bind ONCE: render(el)
    // re-runs _bindEvents on the same el each time the tab is opened and el
    // persists across them (only its innerHTML is replaced), so re-adding the
    // delegate each time would stack listeners and fire the handler N times on a single click.
    // The handler reads ids off the clicked node and calls module fns, so a
    // once-bound delegate stays correct across re-renders.
    if (!el.dataset.intgDelegated) {
      el.dataset.intgDelegated = '1';
      el.addEventListener('click', (e) => {
        const mcpConn = e.target.closest('.mcp-connect-btn');
        if (mcpConn) return _connectMcp(mcpConn.dataset.catalogId, el);
        const mcpReconn = e.target.closest('.mcp-reconnect-btn');
        const manual = e.target.closest('.mcp-manual-btn');
        if (manual) return _connectMcp(manual.dataset.catalogId, el, { manual: true });
        if (mcpReconn) return _connectMcp(mcpReconn.dataset.catalogId, el, { reconnect: true });
        const mcpTools = e.target.closest('.mcp-tools-btn');
        if (mcpTools) return _openToolPicker(mcpTools.dataset.connId, mcpTools.dataset.catalogId);
        const mcpFind = e.target.closest('.mcp-discover-btn');
        if (mcpFind) return _discoverCustom(mcpFind.dataset.connId, _cardName(mcpFind.dataset.connId, ''));
        const mcpDisc = e.target.closest('.mcp-disconnect-btn');
        if (mcpDisc) return _askDisconnect(mcpDisc.dataset.connId, mcpDisc.dataset.catalogId, el);
        if (e.target.closest('.intg-retry-btn')) { _loadMcps(); _paint(el); }
      });
    }

    // MCP search
    document.getElementById('intg-mcp-search')?.addEventListener('input', (e) => {
      _mcpQ = e.target.value.toLowerCase().trim();
      _applyFilters(el);
    });

    // View toggle (grid/list)
    document.getElementById('mcp-view-grid')?.addEventListener('click', () => { _mcpView = 'grid'; _toggleViewBtns('mcp'); _applyFilters(el); });
    document.getElementById('mcp-view-list')?.addEventListener('click', () => { _mcpView = 'list'; _toggleViewBtns('mcp'); _applyFilters(el); });
    // Custom MCP modal and Zapier's optional manual setup
    document.getElementById('btn-add-custom-mcp')?.addEventListener('click', () => _openForm('modal-add-mcp', '#mcp-name'));
    document.getElementById('mcp-custom-form')?.addEventListener('submit', (e) => _addCustomMcp(e, el));
    document.getElementById('zapier-form')?.addEventListener('submit', (e) => _connectZapier(e, el));

  }

  function _toggleViewBtns(section) {
    for (const view of ['grid', 'list']) {
      const b = _bar?.querySelector(`#${section}-view-${view}`);
      b?.classList.toggle('active', _mcpView === view);
      b?.setAttribute('aria-pressed', String(_mcpView === view));
    }
  }

  /* ── MCP Actions ──────────────────────────────────────────────── */

  /** OAuth functions are served from the API host on the app's own site:
   *  api.laforgeos.com (the workers/api Worker) for LaForge, api.nicespaceship.ai
   *  otherwise. The sign-in cookie /start sets is SameSite=Lax, so it only
   *  comes back on the provider's redirect when that host is same-site with
   *  the page. */
  const NICE_API_BASE = /(^|\.)laforgeos\.com$/.test(window.location.hostname)
    ? 'https://api.laforgeos.com'
    : 'https://api.nicespaceship.ai';
  function _oauthUrl(catalog) {
    const origin = window.NiceDesktop ? 'https://api.laforgeos.com' : NICE_API_BASE;
    return `${origin}/functions/v1/${catalog.id}-oauth`;
  }

  async function _connectMcp(catalogId, el, opts) {
    if (_pending()) return;
    const catalog = MCP_CATALOG.find(m => m.id === catalogId);
    if (!catalog) return;
    if (catalog.comingSoon) {
      if (typeof Notify !== 'undefined') Notify.send({ title: 'Coming soon', message: `${catalog.name} integration is not available yet.`, type: 'system' });
      return;
    }
    const conns = State.get('mcp_connections') || [];
    const existing = _matchConnection(catalogId, conns);
    if (_starting.has(catalogId)) return;
    if (opts?.manual) {
      if (catalog.project) return _openProject(el, catalog, existing);
      if (catalog.id === 'zapier' && existing?.auth_type !== 'oauth') return _openZapierConnect();
      return;
    }
    if (existing && !opts?.reconnect && existing.status !== 'error') return;
    if (catalog.auth === 'oauth') {
      const attempt = ++_projectAttempt;
      const route = window.location.hash;
      const manual = catalog.project ? () => {
        // Never ask for a token after the user left, switched accounts,
        // started another connection or opened a different dialog.
        if (attempt !== _projectAttempt || route !== window.location.hash || el !== _mounted ||
            !_showing() || _pending() || document.querySelector('.modal-overlay.open')) return;
        const current = _matchConnection(catalogId, _conns());
        if (current?.id !== existing?.id) return;
        _openProject(el, catalog, current, { loginUnavailable: true });
      } : null;
      return _initiateOAuthGeneric(catalog.name, _oauthUrl(catalog), manual);
    }

    // Standard connections (API key / bearer / none)
    const serverUrl = `https://mcp.${catalogId}.com`;
    const user = State.get('user');

    const announce = (conn) => {
      _setConns([..._conns(), conn]);
      if (typeof Notify !== 'undefined') Notify.send({ title: 'MCP server connected', message: `${catalog.name} is now connected to your account.`, type: 'system' });
    };

    // No account to persist against: keep a local-only row. There is no DB
    // row, so no orphan is possible.
    if (!user) {
      announce({
        id: 'mc-' + Date.now(), name: catalog.name, server_url: serverUrl,
        transport: catalog.transport, auth_type: catalog.auth, available_tools: catalog.tools,
        status: 'connected', catalog_id: catalogId, created_at: new Date().toISOString(),
      });
      return;
    }

    // Persisted connection: await the insert and seed State from the returned
    // row so its id is the real Supabase UUID, not a synthetic 'mc-…'. State
    // and DB stay reconciled, so a later disconnect can target the row instead
    // of orphaning it server-side. catalog_id is the SSOT key matching DB rows
    // to catalog cards and to MissionComposer's per-template gates (e.g. Inbox
    // Captain needs google-gmail), so persist it on every create.
    if (_connecting.has(catalogId)) return;
    _connecting.add(catalogId);
    let row;
    try {
      row = await SB.db('mcp_connections').create({
        user_id: user.id, spaceship_id: 'account', name: catalog.name,
        server_url: serverUrl, transport: catalog.transport,
        auth_type: catalog.auth, available_tools: catalog.tools, status: 'connected',
        catalog_id: catalogId,
      });
    } catch (_) {
      // fall through to the failure toast below
    } finally {
      _connecting.delete(catalogId);
    }
    if (!row) {
      if (typeof Notify !== 'undefined') Notify.send({ title: 'Connection failed', message: `Could not connect ${catalog.name}, please try again.`, type: 'error' });
      return;
    }
    announce(row);
  }

  // Connectors whose sign-in is being started: a double-click on Connect
  // would otherwise start it twice. Their card says Connecting….
  const _starting = new Set();
  function _markStarting(service, on) {
    if (on) _starting.add(service); else _starting.delete(service);
    // Drawn again, the button that was pressed is a new one.
    const held = document.activeElement?.dataset?.catalogId === service;
    _onChange();
    if (held && _showing()) _mounted.querySelector(`button[data-catalog-id="${service}"]`)?.focus();
  }

  function _startError(service, name, status) {
    if (navigator.onLine === false) return 'You’re offline. Reconnect to the internet and try again.';
    if (status === 429) return 'Too many attempts. Wait a moment and try again.';
    if (service === 'zapier' || service === 'cf-pages' || service === 'supabase') {
      const row = _matchConnection(service, _conns());
      const manual = service !== 'zapier' || row?.auth_type !== 'oauth';
      if (status === 401) return 'Sign in to LaForge again, then reconnect.';
      if (status === 503) return `${name} sign-in is temporarily unavailable. Try again in a moment.`;
      if (status === 'not_configured' || status === 404) return `${name} sign-in is unavailable on this server. ${manual ? 'You can still use Manual setup.' : 'Try again later.'}`;
      return `Could not start ${name} sign-in. ${manual ? 'Try again or choose Manual setup.' : 'Try again later.'}`;
    }
    return `Could not start connecting ${name}, please try again.`;
  }

  function _matchesSession(session, userId) {
    return !!session?.access_token && !!userId && State.get('user')?.id === userId &&
      (!session.user || session.user.id === userId);
  }

  /** Start an OAuth connection. POST /start binds the flow to this signed-in
   *  user and this browser, then returns the provider's consent URL. */
  async function _initiateOAuthGeneric(name, baseUrl, onUnavailable) {
    const user = State.get('user');
    if (!user) {
      if (typeof Notify !== 'undefined') Notify.send({ title: 'Sign in required', message: `Please sign in to connect ${name}.`, type: 'error' });
      return;
    }
    // The phone app: the sign-in would end in the phone's browser, which has
    // no way to hand it back yet.
    if (typeof NativeApp !== 'undefined' && NativeApp.isApp()) {
      if (typeof Notify !== 'undefined') Notify.send({ title: `Connect ${name} on the web`, message: 'This app can\'t yet. Connect it on laforgeos.com or in the desktop app, and it works here too.', type: 'system' });
      return;
    }
    // The desktop app: sign-in happens in the user's own browser, from a
    // one-time start link the desktop asks the server for, and the browser
    // hands back through a laforge:// link (desktopConnected below).
    const desk = typeof window !== 'undefined' && window.NiceDesktop && typeof window.NiceDesktop.connectorStart === 'function' ? window.NiceDesktop : null;
    const service = (String(baseUrl).match(/\/functions\/v1\/([a-z0-9-]+)-oauth$/) || [])[1];
    if (_starting.has(service)) return;
    _markStarting(service, true);
    const failed = status => {
      // Only /start can report a missing route or missing registration.
      // Outages, sign-in failures and cancellations keep the normal error.
      if (onUnavailable && navigator.onLine !== false && (status === 'not_configured' || status === 404)) return onUnavailable();
      if (typeof Notify !== 'undefined') Notify.send({ title: 'Connection failed', message: _startError(service, name, status), type: 'error' });
    };
    let session;
    try { session = await SB.auth.getSession(); } catch (_) { /* treated as signed out */ }
    if (!_matchesSession(session, user.id)) {
      _markStarting(service, false);
      if (State.get('user')?.id === user.id) failed(401);
      return;
    }
    if (desk && service) {
      let started = false, status;
      try {
        started = await desk.connectorStart(service, session.access_token) === true;
      } catch (err) {
        if (err?.code === 'ENOTCONFIGURED') status = 'not_configured';
        else if (err?.code === 'ESTART') status = err.status;
      } finally { _markStarting(service, false); }
      if (State.get('user')?.id !== user.id) return;
      if (!started) return failed(status);
      if (typeof Notify !== 'undefined') Notify.send({ title: 'Finish in your browser', message: `Sign in to ${name} in your browser, then come back to LaForge.`, type: 'system' });
      return;
    }
    let consentUrl = null;
    let status;
    try {
      const res = await fetch(`${baseUrl}/start`, {
        method: 'POST', redirect: 'error',
        // The response sets the cookie the callback checks to prove this
        // browser started the flow, so it must be stored.
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
        body: JSON.stringify({ redirect_url: window.location.origin + '/app/#/connections' }),
        signal: AbortSignal.timeout(20000),
      });
      status = res.status;
      const body = res.ok || status === 503 ? await res.json() : null;
      if (status === 503 && body?.code === 'not_configured') status = 'not_configured';
      if (res.ok && typeof body?.url === 'string' && body.url.startsWith('https://')) consentUrl = body.url;
    } catch (_) { /* reported below */ }
    if (State.get('user')?.id !== user.id) return _markStarting(service, false);
    if (!consentUrl) {
      _markStarting(service, false);
      return failed(status);
    }
    window.location.href = consentUrl;
    // Should this page stay (another app took the link) or be shown again on Back.
    setTimeout(() => _markStarting(service, false), 5000);
  }

  /** The desktop app's browser finished a connector's sign-in and handed
   *  back laforge://connected?service=<id>&claim=<id>. The server holds that
   *  sign-in until this app claims it with its user's token, and refuses
   *  any other user, so a start link someone forwarded connects nothing.
   *  Any web page can open such a link, so after that it only reloads: it
   *  says the connector is connected when the server has it so. */
  async function desktopConnected(service, claim, declined) {
    const desk = typeof window !== 'undefined' && window.NiceDesktop && typeof window.NiceDesktop.connectorClaim === 'function' ? window.NiceDesktop : null;
    const catalog = MCP_CATALOG.find(m => m.id === service);
    const name = catalog?.name || 'this connector';
    const userId = State.get('user')?.id;
    const say = (title, message, type) => { if (typeof Notify !== 'undefined') Notify.send({ title, message, type }); };
    // The user said no on the provider's page: nothing was saved or held.
    if (declined === true) return say('Not connected', `Signing in to ${name} didn't finish. Connect it again when you're ready.`, 'error');
    let done = null;
    if (claim && desk) {
      let session = null;
      try { session = await SB.auth.getSession(); } catch (_) { /* treated as signed out */ }
      if (!_matchesSession(session, userId)) return say('Sign in required', `Sign in to LaForge to finish connecting ${name}.`, 'error');
      try {
        done = await desk.connectorClaim(service, claim, session.access_token);
      } catch (e) {
        const code = e && e.code;
        if (code === 'EACCESS') return say('Not connected', _permissionError(service), 'error');
        if (code === 'EOTHERACCOUNT') return say('Not connected', 'This sign-in was started for a different LaForge account.', 'error');
        if (code === 'EEXPIRED') return say('Not connected', `This sign-in expired. Connect ${name} again.`, 'error');
        if (code === 'ENOTHING') return say('Not connected', NOTHING_TICKED, 'error');
        return say('Connection failed', `Could not finish connecting ${name}, please try again.`, 'error');
      }
    }
    if (State.get('user')?.id !== userId) return;
    if (catalog?.project) {
      if (claim && _validSetup(done?.setup)) return _chooseProject(catalog, done.setup, userId);
      return say('Not connected', `Start ${name} sign-in again to choose a project.`, 'error');
    }
    try { await _loadMcps(); } catch (_) { return; }
    if (State.get('user')?.id !== userId) return;
    _sayConnected(String(service), _unticked(done && done.missing));
  }

  /* Every row one card stands for. Google's card covers its Gmail, Calendar
     and Drive rows, so disconnecting it has to remove all three. */
  function _cardConns(connId, catalogId) {
    const rows = _conns();
    const group = catalogId
      ? rows.filter(c => c.catalog_id === catalogId || (c.catalog_id && c.catalog_id.startsWith(catalogId + '-')))
      : [];
    return group.length ? group : rows.filter(c => c.id === connId);
  }

  function _cardName(connId, catalogId) {
    const entry = MCP_CATALOG.find(m => m.id === catalogId);
    if (entry) return entry.name;
    const row = _conns().find(c => c.id === connId);
    return (row && row.name) || 'this integration';
  }

  let _disconnectTarget = null;
  let _disconnectKeys = null;

  /* The dialog is built on <body> for as long as it is open: inside the view
     it would sit under the sidebar and the side panels. */
  function _askDisconnect(connId, catalogId, el) {
    const rows = _cardConns(connId, catalogId);
    // Already being disconnected: the toast will say how it went.
    if (_pending() || !rows.length || rows.some(c => _disconnecting.has(c.id))) return;
    _closeDisconnect();
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay open';
    overlay.id = 'modal-disconnect';
    overlay.innerHTML = `
      <div class="modal-box" role="alertdialog" aria-modal="true" aria-labelledby="disconnect-title" aria-describedby="disconnect-desc">
        <div class="modal-hdr">
          <h3 class="modal-title" id="disconnect-title">Disconnect ${_esc(_cardName(connId, catalogId))}?</h3>
        </div>
        <div class="modal-body">
          <p class="intg-confirm-text" id="disconnect-desc">LaForge loses access to it right away. You can connect it again at any time.</p>
          <div class="intg-confirm-actions">
            <button type="button" class="btn" id="disconnect-cancel">Cancel</button>
            <button type="button" class="btn btn-danger" id="disconnect-confirm"><span class="status-dot dot-r"></span> Disconnect</button>
          </div>
        </div>
      </div>`;
    const cancel = overlay.querySelector('#disconnect-cancel');
    const confirmBtn = overlay.querySelector('#disconnect-confirm');
    cancel.addEventListener('click', () => _closeDisconnect(el));
    confirmBtn.addEventListener('click', () => _confirmDisconnect(el));
    overlay.addEventListener('click', (e) => { if (e.target === overlay) _closeDisconnect(el); });
    // On document, in the capture phase: the keys keep working when focus has
    // left the dialog (a click on its text), and Escape stops here instead of
    // also closing whatever else listens for it.
    _disconnectKeys = (e) => {
      // Something opened on top (the command palette) owns its own keys.
      if (e.target instanceof Element && e.target !== document.body && !overlay.contains(e.target)) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); _closeDisconnect(el); return; }
      if (e.key !== 'Tab') return;
      // Two buttons and nothing else: Tab moves between them and stays inside.
      e.preventDefault();
      (document.activeElement === cancel && !confirmBtn.disabled ? confirmBtn : cancel).focus();
    };
    document.addEventListener('keydown', _disconnectKeys, true);
    window.addEventListener('hashchange', _closeDisconnect);
    _disconnectTarget = { connId, catalogId };
    document.body.appendChild(overlay);
    cancel.focus();
  }

  function _closeDisconnect(el) {
    const target = _disconnectTarget;
    _disconnectTarget = null;
    window.removeEventListener('hashchange', _closeDisconnect);
    if (_disconnectKeys) document.removeEventListener('keydown', _disconnectKeys, true);
    _disconnectKeys = null;
    document.getElementById('modal-disconnect')?.remove();
    // The cards may have been redrawn since the dialog opened, so hand focus
    // back to whichever button the card shows now.
    if (!target || !(el instanceof Element)) return;
    // Custom servers all have an empty catalogue id: theirs goes by the row.
    const btn = [...el.querySelectorAll('button[data-catalog-id]')].find(b => b.dataset.catalogId === (target.catalogId || '') && (target.catalogId || b.dataset.connId === target.connId));
    if (btn) btn.focus();
  }

  async function _confirmDisconnect(el) {
    const target = _disconnectTarget;
    const confirmBtn = document.getElementById('disconnect-confirm');
    if (!target || !confirmBtn || confirmBtn.disabled) return;
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Disconnecting…';
    document.getElementById('disconnect-cancel')?.focus();
    await _disconnectMcp(target.connId, target.catalogId);
    // Closed or pointed at another card while the delete ran: leave it be.
    if (_disconnectTarget === target) _closeDisconnect(el);
  }

  async function _disconnectMcp(connId, catalogId) {
    if (_pending()) return;
    const rows = _cardConns(connId, catalogId);
    if (!rows.length || rows.some(c => _disconnecting.has(c.id))) return;
    const name = _cardName(connId, catalogId);
    const userId = State.get('user')?.id ?? null;

    // A local-only row (created in-session, never assigned a DB id) has
    // nothing server-side to delete. For a persisted row, mcp-gateway loads
    // its OAuth tokens server-side and keeps invoking the provider until the
    // row is gone, so a row leaves State only once the DB confirms its delete:
    // a silently failed write must not leave a revoked-looking integration
    // live for the agents.
    const gone = new Set(rows.filter(c => !_isPersistedId(c.id)).map(c => c.id));
    const persisted = rows.filter(c => _isPersistedId(c.id));
    persisted.forEach(c => _disconnecting.add(c.id));
    // The gateway also ends the permission at the app itself. Without it (an
    // older backend, or one that is down) the rows are deleted from here.
    const ids = persisted.map(c => c.id);
    const done = ids.length > 0 && !(await SB.functions.invoke('mcp-gateway', { timeout: 15000, body: { action: 'disconnect', connectionIds: ids } })).error;
    await Promise.all(persisted.map(async (c) => {
      try {
        if (!done) await SB.db('mcp_connections').remove(c.id);
        gone.add(c.id);
      } catch (_) {
        // Stays in State, so the card still reads "Connected": the truth
        // server-side.
      } finally {
        _disconnecting.delete(c.id);
      }
    }));

    // Another account signed in while the deletes ran: these rows are not its.
    if ((State.get('user')?.id ?? null) !== userId || _pending()) return;
    if (gone.size) _setConns(_conns().filter(c => !gone.has(c.id)));
    if (typeof Notify === 'undefined') return;
    if (gone.size < rows.length) {
      Notify.send({ title: 'Disconnect failed', message: `Could not disconnect ${name}. It is still active, please try again.`, type: 'error' });
    } else {
      const project = MCP_CATALOG.some(m => m.id === catalogId && m.project);
      Notify.send({ title: `${name} disconnected`, message: project ? 'LaForge removed the connection. Revoke any unused access in your provider settings.' : 'LaForge no longer has access to it.', type: 'system' });
    }
  }

  // Project tokens are entered only here. The gateway checks the selected
  // project and keeps the credential. Reload the normal public columns after
  // success, never use the submitted form as a connection row.
  let _projectWindow = null;
  let _projectAttempt = 0;
  function _closeProject() {
    _projectAttempt++;
    if (_projectWindow) Utils.shutWindow(_projectWindow);
  }

  function _projectName(catalog, conn) {
    const prefix = catalog.name + ' · ';
    if (!conn?.name?.startsWith(prefix)) return '';
    const name = conn.name.slice(prefix.length);
    return /^[a-z0-9-]{1,58}$/.test(name) ? name : '';
  }

  // The setup reference is a short-lived handle, usable only by the
  // account that started sign-in. Strip it immediately, even on bad links.
  const _validSetup = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
  let _waitingProject = null;
  function _readProjectReturn() {
    const [path, query] = window.location.hash.split('?');
    const params = new URLSearchParams(query);
    if (!params.has('setup')) return null;
    history.replaceState(null, '', path);
    const service = params.get('service');
    const catalog = MCP_CATALOG.find(c => c.project && c.id === service);
    const setup = params.get('setup');
    if (!catalog || !_validSetup(setup) || params.getAll('setup').length !== 1 ||
        params.getAll('service').length !== 1 || [...params.keys()].some(k => k.endsWith('_error'))) {
      Notify.send({ title: 'Not connected', message: 'This project link is invalid. Start the connection again.', type: 'error' });
      return null;
    }
    return { catalog, setup };
  }

  function _resumeProject(pending) {
    _waitingProject = null;
    const userId = State.get('user')?.id;
    if (userId) return _chooseProject(pending.catalog, pending.setup, userId);
    // On a fresh page the router can render before auth has restored the
    // signed-in user. Keep only the handle in memory until then.
    if (Utils.hasAuthSession()) _waitingProject = pending;
    else Notify.send({ title: 'Sign in required', message: `Sign in to LaForge and reconnect ${pending.catalog.name}.`, type: 'error' });
  }

  function _setupError(status) {
    if (navigator.onLine === false) return _projectError();
    switch (status) {
      case 400: return 'Check your project selection and try again.';
      case 401: return 'Sign in to LaForge again, then reconnect.';
      case 403: return 'Access denied. Check the account and permissions you chose, then reconnect.';
      case 422: return 'Too many results. Choose fewer accounts when signing in or use Manual setup.';
      case 404:
      case 410: return 'This sign-in has expired. Close this window and reconnect.';
      default: return _projectError(status);
    }
  }

  // Only public account and project labels come back. The provider's
  // credential stays on the server, including during project selection.
  function _chooseProject(catalog, setup, userId) {
    _closeProject();
    const pages = catalog.id === 'cf-pages';
    const win = document.createElement('div');
    win.id = 'modal-project-picker';
    win.className = 'modal-overlay';
    win.innerHTML = `
      <div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="picker-title">
        <div class="modal-hdr">
          <h3 id="picker-title" class="modal-title">Connect ${catalog.name}</h3>
          <button type="button" class="modal-close" aria-label="Close">${Utils.icon('x', 'icon-sm')}</button>
        </div>
        <form class="modal-body auth-form">
          <p class="auth-sub">${pages
            ? 'Cloudflare grants Pages access at the account level. LaForge limits this connection to one project and asks before each deployment. Publishing replaces the entire site.'
            : 'Choose one project. NICE Chat can read project details, table names, functions and migration history.'}</p>
          ${pages ? `<div class="auth-field">
            <label for="picker-account">Cloudflare account</label>
            <select id="picker-account" class="filter-select" required disabled></select>
          </div>` : ''}
          <div class="auth-field">
            <label for="picker-project">${pages ? 'Pages project' : 'Supabase project'}</label>
            <select id="picker-project" class="filter-select" required disabled></select>
          </div>
          <p class="auth-sub" role="status"></p>
          <div class="auth-error" role="alert"></div>
          <button type="submit" class="auth-submit" disabled>Connect project</button>
        </form>
      </div>`;
    document.body.appendChild(win);
    _projectWindow = win;
    const form = win.querySelector('form');
    const account = form.querySelector('#picker-account');
    const project = form.querySelector('#picker-project');
    const status = form.querySelector('[role="status"]');
    const error = form.querySelector('[role="alert"]');
    const submit = form.querySelector('button');
    const active = () => win === _projectWindow && State.get('user')?.id === userId;
    let saving = false, submitted = false;
    async function post(action, fields = {}) {
      const session = await SB.auth.getSession();
      if (!_matchesSession(session, userId)) throw { status: 401 };
      if (action !== 'cancel' && !active()) throw { status: 410 };
      // Selection can be consumed even if its answer never reaches us.
      if (action === 'select') submitted = true;
      const res = await fetch(`${_oauthUrl(catalog)}/${action}`, {
        method: 'POST', redirect: 'error', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ setup, expectedUserId: userId, ...fields }),
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw { status: res.status };
      if (action !== 'cancel') return res.json();
    }

    // A desktop link can arrive while another view is open.
    const accountChanged = () => { if (!active()) Utils.shutWindow(win); };
    window.addEventListener('pagehide', _closeProject);
    Utils.openWindow(win, {
      busy: () => saving,
      onShut: () => {
        window.removeEventListener('pagehide', _closeProject);
        State.off('user', accountChanged);
        _projectWindow = null;
        win.remove();
        if (!submitted && State.get('user')?.id === userId) post('cancel').catch(() => {});
      },
    });
    State.on('user', accountChanged);

    function reset(select, label) {
      select.replaceChildren(new Option(label, ''));
      select.disabled = true;
    }
    function enable() {
      submit.disabled = saving || project.disabled || !project.value;
    }
    async function load() {
      const accounts = pages && !account.value;
      const target = accounts ? account : project;
      const label = accounts ? 'account' : 'project';
      error.textContent = '';
      reset(target, `Choose ${accounts ? 'an' : 'a'} ${label}`);
      enable();
      if (account) account.disabled = true;
      status.textContent = `Loading ${label}s…`;
      try {
        const data = await post('projects', account?.value ? { accountId: account.value } : {});
        if (!active()) return;
        const choices = accounts ? data.accounts : data.projects;
        const idPattern = accounts ? /^[0-9a-f]{32}$/i : pages ? /^[a-z0-9](?:[a-z0-9-]{0,56}[a-z0-9])?$/ : /^[a-z0-9]{20}$/;
        if (!Array.isArray(choices) || !choices.every(c => typeof c?.id === 'string' && idPattern.test(c.id) && typeof c.name === 'string')) throw { status: 502 };
        const existing = !accounts && _projectName(catalog, _matchConnection(catalog.id, _conns()));
        for (const choice of choices) {
          if (existing && choice.id !== existing) continue;
          const labelId = accounts ? '…' + choice.id.slice(-6) : choice.id;
          const text = choice.name && choice.name !== choice.id ? `${choice.name} · ${labelId}` : labelId;
          target.add(new Option(text, choice.id));
        }
        target.disabled = target.options.length === 1;
        status.textContent = existing ? 'Reconnect the same project. To change projects, disconnect first.' : '';
        if (target.disabled) {
          error.textContent = existing
            ? `No access to ${existing}. Check your account or reconnect to grant access.`
            : `No ${label}s available. Check your permissions or create ${accounts ? 'an' : 'a'} ${label} in ${accounts ? 'Cloudflare' : catalog.name} first.`;
        } else target.focus();
      } catch (err) {
        if (!active()) return;
        status.textContent = '';
        error.textContent = _setupError(err?.name === 'TimeoutError' ? 504 : err?.status);
      } finally {
        if (account && !accounts) account.disabled = false;
      }
    }
    reset(project, 'Choose a project');
    if (account) account.addEventListener('change', () => {
      reset(project, 'Choose a project');
      enable();
      status.textContent = error.textContent = '';
      if (account.value) load();
    });
    project.addEventListener('change', enable);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (!active() || saving || submitted || project.disabled || !project.value || (account && !account.value)) return;
      saving = true;
      if (account) account.disabled = true;
      submit.disabled = project.disabled = true;
      status.textContent = 'Connecting…';
      error.textContent = '';
      try {
        const result = await post('select', { project: project.value, ...(account ? { accountId: account.value } : {}) });
        if (!result?.ok || !_isPersistedId(result.connectionId)) throw { status: 502 };
        if (active()) _closeProject();
        await _projectSaved(catalog, result.connectionId, userId);
      } catch (err) {
        if (!active()) return;
        status.textContent = '';
        error.textContent = _setupError(err?.name === 'TimeoutError' ? 504 : err?.status);
        if (submitted) {
          if (!err?.status || err.status >= 500) error.textContent = 'Could not confirm the project connection.';
          error.textContent += ' Check Connectors and reconnect if needed.';
          win.querySelector('.modal-close').focus();
        } else {
          if (account) account.disabled = false;
          submit.disabled = project.disabled = false;
        }
      } finally {
        saving = false;
      }
    });
    return load();
  }

  // Neither a provider response nor a thrown transport error is safe to
  // display here. Both might include the request.
  function _projectError(status) {
    if (navigator.onLine === false) return 'You’re offline. Reconnect to the internet and try again.';
    switch (status) {
      case 400: return 'Check the project details and token format, then try again.';
      case 401: return 'Sign in to LaForge again, then reconnect the project.';
      case 403: return 'Access was denied. Check the token, its permissions and the selected project.';
      case 404: return 'Project not found. Check the project details and token access.';
      case 409: return 'Reload Connectors and check the current project. Disconnect it first to switch projects.';
      case 429: return 'Too many requests. Wait a moment and try again.';
      case 502: return 'The project service did not respond as expected. Try again later.';
      case 503: return 'Project connections are unavailable on this server. Please try again later.';
      case 504: return 'The connection timed out. Check the connector before trying again.';
      default: return 'Could not confirm the connection. Check your network and try again in a moment.';
    }
  }

  async function _projectSaved(catalog, connectionId, userId) {
    if (State.get('user')?.id !== userId) return;
    await _loadMcps();
    if (State.get('user')?.id !== userId) return;
    const loaded = _conns().some(c => c.id === connectionId && c.catalog_id === catalog.id && c.status === 'connected');
    if (typeof Notify !== 'undefined') Notify.send(loaded
      ? { title: catalog.name + ' connected', message: 'Choose this connector in the chat where you want to use it.', type: 'system' }
      : { title: 'Project saved', message: 'Reload Connectors to see the updated connection.', type: 'error' });
  }

  function _openProject(el, catalog, existing, { loginUnavailable = false } = {}) {
    const userId = State.get('user')?.id;
    if (!userId) {
      if (typeof Notify !== 'undefined') Notify.send({ title: 'Sign in required', message: `Sign in to LaForge to connect ${catalog.name}.`, type: 'error' });
      return;
    }
    const pages = catalog.id === 'cf-pages';
    const buttonLabel = existing ? 'Reconnect' : 'Connect';
    const launch = existing?.status === 'connected' ? `Replace ${catalog.name} token` : `${buttonLabel} ${catalog.name}`;
    const key = catalog.id + ':' + userId;
    if (_connecting.has(key)) return;
    _closeProject();
    const win = document.createElement('div');
    win.className = 'modal-overlay';
    win.id = 'modal-project-connector';
    win.innerHTML = `
      <div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="project-connector-title"${loginUnavailable ? ' aria-describedby="project-login-note"' : ''}>
        <div class="modal-hdr">
          <h3 class="modal-title" id="project-connector-title">${launch}</h3>
          <button type="button" class="modal-close" aria-label="Close">${Utils.icon('x', 'icon-sm')}</button>
        </div>
        <div class="modal-body">
          <form id="project-connector-form" class="auth-form" method="post" autocomplete="off" novalidate>
            ${loginUnavailable ? `<p class="auth-sub" id="project-login-note">${catalog.name} sign-in isn’t available here yet. Use a token to connect this project.</p>` : ''}
            <p class="auth-sub">${pages
              ? 'Connect one existing Pages project. Use a <a href="https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/" target="_blank" rel="noopener noreferrer">Cloudflare token</a> with only Account → Cloudflare Pages → Edit for this account. Deployments replace the whole site in the selected environment.'
              : 'Create a <a href="https://supabase.com/dashboard/account/tokens" target="_blank" rel="noopener noreferrer">scoped access token</a> for one project. Give Project settings read-only access. For additional tools, grant read-only access to Database, Edge Functions or Migrations.'}</p>
            ${existing ? '<p class="auth-sub">Use the same project. To change projects, disconnect first.</p>' : ''}
            ${pages ? `<div class="auth-field">
              <label for="project-connector-account">Cloudflare account ID</label>
              <input id="project-connector-account" type="text" required autocapitalize="none" spellcheck="false" placeholder="32 hexadecimal characters" aria-describedby="project-connector-error">
            </div>` : ''}
            <div class="auth-field">
              <label for="project-connector-project">${pages ? 'Pages project name' : 'Project reference'}</label>
              <input id="project-connector-project" type="text" required autocapitalize="none" spellcheck="false" placeholder="${pages ? 'my-site' : '20 letters and numbers'}" aria-describedby="project-connector-error">
            </div>
            <div class="auth-field">
              <label for="project-connector-token">${pages ? 'Cloudflare API token' : 'Scoped personal access token'}</label>
              <input id="project-connector-token" type="password" required autocomplete="off" autocapitalize="none" spellcheck="false" aria-describedby="project-connector-note project-connector-error">
            </div>
            <p class="auth-sub" id="project-connector-note">LaForge stores this token on the server. Never paste it into chat.</p>
            <div class="auth-error" id="project-connector-error" role="alert"></div>
            <button type="submit" class="auth-submit">${launch}</button>
          </form>
        </div>
      </div>`;
    el.appendChild(win);
    _projectWindow = win;
    const form = win.querySelector('form');
    const account = form.querySelector('#project-connector-account');
    const project = form.querySelector('#project-connector-project');
    const secret = form.querySelector('#project-connector-token');
    const submit = form.querySelector('button');
    const error = form.querySelector('.auth-error');
    project.value = _projectName(catalog, existing);
    project.readOnly = !!project.value;
    const active = () => win === _projectWindow && State.get('user')?.id === userId;
    const fail = (field, message) => {
      error.textContent = message;
      field.focus();
    };
    window.addEventListener('pagehide', _closeProject);
    Utils.openWindow(win, {
      first: account || (project.readOnly ? secret : project),
      onShut: () => {
        window.removeEventListener('pagehide', _closeProject);
        form.reset();
        win.remove();
        _projectWindow = null;
      },
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const token = secret.value.trim();
      secret.value = '';
      if (!active() || _connecting.has(key)) return;
      if (_pending()) return fail(secret, _NOT_LOADED);
      const accountId = account?.value.trim().toLowerCase();
      const name = project.value.trim();
      if (pages && !/^[a-f0-9]{32}$/i.test(accountId)) return fail(account, 'Enter the 32-character Cloudflare account ID.');
      if (pages && !/^[a-z0-9](?:[a-z0-9-]{0,56}[a-z0-9])?$/.test(name)) return fail(project, 'Enter the Pages project name using lowercase letters, numbers and hyphens.');
      if (!pages && !/^[a-z0-9]{20}$/.test(name)) return fail(project, 'Enter the 20-character project reference from your Supabase settings.');
      if (!pages && !/^sbp_fc[A-Za-z0-9_.-]{18,506}$/.test(token)) return fail(secret, 'Use a scoped access token beginning with sbp_fc. Project API keys cannot be used here.');
      if (pages && (!/^[\x21-\x7e]{24,512}$/.test(token) || /^sb[p_]/.test(token))) return fail(secret, 'Use a Cloudflare Pages API token without spaces.');
      if (navigator.onLine === false) return fail(secret, _projectError());
      _connecting.add(key);
      error.textContent = '';
      submit.textContent = 'Connecting…';
      if (account) account.disabled = true;
      submit.disabled = secret.disabled = project.disabled = true;
      try {
        const { data, error: issue } = await SB.functions.invoke('mcp-gateway', {
          body: { action: 'connect-project', catalogId: catalog.id, project: name, token, expectedUserId: userId, ...(pages ? { accountId } : {}) },
        });
        if (State.get('user')?.id !== userId) return;
        if (issue || !data?.ok || !_isPersistedId(data.connectionId)) {
          if (active()) error.textContent = _projectError(issue?.context?.status);
          return;
        }
        if (active()) _closeProject();
        await _projectSaved(catalog, data.connectionId, userId);
      } catch {
        if (active()) error.textContent = _projectError();
      } finally {
        _connecting.delete(key);
        if (active()) {
          submit.textContent = launch;
          if (account) account.disabled = false;
          submit.disabled = secret.disabled = project.disabled = false;
          secret.focus();
        }
      }
    });
  }

  // The custom and Zapier forms open empty each time.
  function _openForm(id, first) {
    const win = document.getElementById(id);
    if (!win) return;
    const clear = () => { win.querySelector('form').reset(); win.querySelector('.auth-error').textContent = ''; };
    clear();
    Utils.openWindow(win, { first, onShut: clear });
  }

  async function _addCustomMcp(e, el) {
    e.preventDefault();
    const errEl = document.getElementById('mcp-error');
    if (_pending()) { if (errEl) errEl.textContent = _NOT_LOADED; return; }
    const name = document.getElementById('mcp-name').value.trim();
    const url = document.getElementById('mcp-url').value.trim();
    const transport = document.getElementById('mcp-transport').value;
    // The form has nowhere to enter a key or token, so none is claimed.
    const auth = 'none';
    if (!name || !url) { errEl.textContent = 'Name and URL are required.'; return; }

    // The row goes in (and gets its card) and the form closes. Whether it
    // is connected is for the server to say: see _discoverCustom.
    const finish = (conn) => {
      _setConns([..._conns(), conn]);
      Utils.shutWindow(document.getElementById('modal-add-mcp'));
    };

    const user = State.get('user');
    if (!user) {
      finish({ id: 'mc-' + Date.now(), name, server_url: url, transport, auth_type: auth, available_tools: [], status: 'connected', catalog_id: null, created_at: new Date().toISOString() });
      // No account, so no saved row for the gateway to reach the server by.
      // Signing in does not keep it either: the account's saved servers
      // are loaded in place of what is on the page, so it is added again.
      if (typeof Notify !== 'undefined') Notify.send({ title: `${name} is not saved`, message: 'You are signed out, so it is only on this page. Sign in, then add it again to use it in chats.', type: 'error' });
      return;
    }

    // Await the insert so the row enters State with its real Supabase UUID,
    // reconciled with the DB. A synthetic 'mc-…' id can't be matched back to
    // the row, so a same-session disconnect would orphan it server-side.
    const key = 'custom:' + url;
    if (_connecting.has(key)) return;
    _connecting.add(key);
    let row;
    try {
      // Not connected yet: the gateway marks it so once the server has answered.
      row = await SB.db('mcp_connections').create({ user_id: user.id, spaceship_id: 'account', name, server_url: url, transport, auth_type: auth, available_tools: [], status: 'error' });
    } catch (_) {
      // fall through to the inline error below
    } finally {
      _connecting.delete(key);
    }
    if (!row) {
      if (errEl) errEl.textContent = 'Could not save this connection. Please try again.';
      return;
    }
    finish({ ...row, status: 'connected' });
    await _discoverCustom(row.id, name);
  }

  function _openZapierConnect() {
    const user = State.get('user');
    if (!user) {
      if (typeof Notify !== 'undefined') Notify.send({ title: 'Sign in required', message: 'Please sign in to connect Zapier.', type: 'error' });
      return;
    }
    _openForm('modal-zapier', '#zapier-url');
  }

  // An existing Zapier MCP URL can still be used instead of login. It
  // contains its own credential and needs no Authorization header.
  async function _connectZapier(e, el) {
    e.preventDefault();
    const errEl = document.getElementById('zapier-error');
    if (_pending()) { if (errEl) errEl.textContent = _NOT_LOADED; return; }
    const url = (document.getElementById('zapier-url')?.value || '').trim();
    let parsed;
    try { parsed = new URL(url); } catch (_) { if (errEl) errEl.textContent = 'Enter a valid URL.'; return; }
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'mcp.zapier.com') {
      if (errEl) errEl.textContent = 'Paste the MCP Server URL from mcp.zapier.com. It should start with https://mcp.zapier.com/.';
      return;
    }

    const catalog = MCP_CATALOG.find(m => m.id === 'zapier');
    const existing = _matchConnection('zapier', _conns());
    // Never overwrite a row whose OAuth credential is held on the server.
    if (existing?.auth_type === 'oauth') {
      if (errEl) errEl.textContent = 'Disconnect Zapier before switching to a private URL.';
      return;
    }
    const user = State.get('user');
    if (!user) { if (errEl) errEl.textContent = 'Sign in to connect Zapier.'; return; }

    // Await the write and seed State from the returned row so its id is the
    // real Supabase UUID. Updating in place only works when the existing row
    // is already persisted; an in-session mc- row has no DB counterpart yet,
    // so it must be created (and then replaces the mc- row, not duplicated).
    if (_connecting.has('zapier')) return;
    _connecting.add('zapier');
    const win = document.getElementById('modal-zapier');
    const button = win?.querySelector('.auth-submit');
    if (errEl) errEl.textContent = '';
    if (button) button.textContent = 'Connecting…';
    let saved = null;
    let tools = null;
    let why = '';
    try {
      // Not connected yet: the gateway reaches the server by its row, and
      // marks it connected once the server has answered.
      const row = { server_url: url, auth_type: 'none', status: 'error' };
      saved = existing && _isPersistedId(existing.id)
        ? await SB.db('mcp_connections').update(existing.id, row)
        : await SB.db('mcp_connections').create({ user_id: user.id, spaceship_id: 'account', name: 'Zapier', transport: catalog.transport, available_tools: [], catalog_id: 'zapier', ...row });
      if (State.get('user')?.id !== user.id) return;
      if (saved) {
        const cur = _conns();
        _setConns(existing ? cur.map(c => (c.id === existing.id ? saved : c)) : [...cur, saved]);
        tools = await McpBridge.discoverTools(saved.id);
      }
    } catch (err) {
      why = (err && err.reason && Utils.plainError({ message: err.reason }, '')) || '';
    } finally {
      _connecting.delete('zapier');
      if (button) button.textContent = 'Connect Zapier';
    }
    if (State.get('user')?.id !== user.id) return;
    if (!saved) {
      if (errEl) errEl.textContent = 'Could not save the connection. Please try again.';
      return;
    }
    // Disconnected, or another account, while the server answered.
    if (!_conns().some(c => c.id === saved.id)) return;
    if (tools) {
      Utils.shutWindow(win);
      if (typeof Notify !== 'undefined') Notify.send({ title: 'Zapier connected', message: 'Your Zapier MCP server is now linked. Enable specific actions at mcp.zapier.com.', type: 'system' });
      return;
    }
    const failed = `Zapier did not answer at this address${why ? ` (${why.replace(/\.$/, '')})` : ''}.`;
    if (win?.classList.contains('open')) { if (errEl) errEl.textContent = `${failed} Check it and try again.`; }
    else if (typeof Notify !== 'undefined') Notify.send({ title: 'Zapier is not connected', message: `${failed} Choose Reconnect to sign in or Manual setup to enter another address.`, type: 'error' });
  }

  // Leaving the page closes what it opened over the app. The tool picker
  // sits on <body> with a key listener on the document: both outlived the
  // page, over whatever came next.
  function destroy() {
    _waitingProject = null;
    _closeDisconnect();
    _closeToolPicker();
    _closeProject();
  }

  return { title, render, destroy, MCP_CATALOG, _isPersistedId, _disconnectMcp, _askDisconnect, _connectMcp, _addCustomMcp, _connectZapier, _initiateOAuthGeneric, desktopConnected };
})();
