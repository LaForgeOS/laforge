/* ═══════════════════════════════════════════════════════════════════
   Documentation Content (SSOT)

   Single source of truth for the in-app Documentation hub (docs.js).
   Content uses plain semantic HTML (<h1>, <h2>, <p>, <ul>, <table>…),
   scoped under .docs-content via CSS.

   UMD wrapper: works as a browser <script> (assigns DocsContent global)
   and as a Node.js require() (returns the module).
═══════════════════════════════════════════════════════════════════ */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.DocsContent = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {

  /* ── Section metadata ─────────────────────────────────────────
     `icon`          — app SVG symbol id suffix (e.g. "play" → #icon-play)
     `marketingIcon` — Font Awesome class for the marketing site
     `description`   — SEO meta + landing-page card body
  ─────────────────────────────────────────────────────────────── */
  /* The plain looks and the marketing build (Node, no Terminology) read the
     first wording; the sci-fi themes keep theirs. Bodies are getters so the
     wording follows the theme each time a section is drawn. */
  function _say(plain, scifi) {
    return (typeof Terminology !== 'undefined' && Terminology.pick) ? Terminology.pick(plain, scifi) : plain;
  }

  const SECTIONS = [
    {
      id: 'getting-started',
      slug: 'getting-started',
      label: 'Getting Started',
      icon: 'play',
      marketingIcon: 'fa-play',
      description: 'Sign in, start a chat, and find your way around La Forge.',
    },
    {
      id: 'integrations',
      slug: 'integrations',
      label: 'Connectors',
      icon: 'integrations',
      marketingIcon: 'fa-plug',
      description: 'Connect Google Workspace, Microsoft 365, and any custom MCP server to your account.',
    },
    {
      id: 'models',
      slug: 'ai-models',
      label: 'AI Models',
      icon: 'cpu',
      marketingIcon: 'fa-microchip',
      description: 'Turn La Forge\'s models on or off, or add models on your own API keys.',
    },
    {
      id: 'tokens',
      slug: 'tokens',
      label: 'Tokens',
      icon: 'zap',
      marketingIcon: 'fa-bolt',
      description: 'Subscription tiers, token pools, and top-up packs.',
    },
    {
      id: 'keyboard',
      slug: 'keyboard',
      label: 'Keyboard',
      icon: 'terminal',
      marketingIcon: 'fa-keyboard',
      description: 'Modifier shortcuts and chord ladders for power-user navigation.',
    },
  ];

  /* ── Section bodies ───────────────────────────────────────────
     Plain semantic HTML. Both surfaces scope typography under
     `.docs-content` so headings, paragraphs, lists, and tables
     render with consistent spacing.
  ─────────────────────────────────────────────────────────────── */
  const BODIES = {

    get 'getting-started'() { return `
      <h1>Getting Started</h1>
      <p class="docs-lead">Welcome to La Forge, an open-source workspace for AI models. Chat with any model in NICE, or let Code work in a folder on your computer.</p>

      <h2>Quick Start</h2>
      <ol>
        <li><strong>Sign in</strong>: create an account or sign in with Google. Gemini 3.5 Flash-Lite is unlimited and always free, with no API keys and no token meter.</li>
        <li><strong>Start a chat</strong>: type into "Ask NICE…" and press Enter. The menu under the box picks the model for that chat.</li>
        <li><strong>Keep work in projects</strong>: the + beside Projects in the sidebar makes one, and its chats sit under it.</li>
        <li><strong>Search the web</strong>: the globe under the box lets the model search, and the pages it cited show under its reply.</li>
        <li><strong>Open Code</strong>: in the desktop app, Code works in a folder on your computer. It reads the folder on its own and asks before it edits a file or runs a command.</li>
      </ol>

      <h2>Interface Overview</h2>
      <dl>
        <dt>Sidebar</dt>
        <dd>At the top, the left button opens or closes the sidebar, and the NICE / Code switch picks what it lists: NICE's projects and chats, or Code's recent folders. The account button at the bottom opens Settings, Usage, Documentation, Themes, Connectors, Models, and Security.</dd>
        <dt>Connectors</dt>
        <dd>Connect your apps and MCP servers.</dd>
        <dt>Models</dt>
        <dd>Choose the models you use: La Forge's, or ones on your own API keys.</dd>
        <dt>Themes</dt>
        <dd>Themes in the account menu opens a panel at the foot of the sidebar to pick a look, switch light or dark, and choose a font.</dd>
      </dl>
    `; },

    get 'integrations'() { return `
      <h1>Connectors</h1>
      <p class="docs-lead">Connect the services you use through MCP (Model Context Protocol). Each connection belongs to your account and signs in once, with the service's own sign-in.</p>

      <h2>Wired integrations</h2>
      <p>19 services are connected and ready to use today. All run through <code>mcp-gateway</code>, which refreshes OAuth tokens before every tool call.</p>

      <h3>Workspace &amp; communications</h3>
      <ul>
        <li><strong>Google Workspace</strong> — Gmail (search, read, send, draft, labels), Calendar (read, create, update, delete events), Drive (search, read, create, upload — files created or opened by La Forge)</li>
        <li><strong>Microsoft 365</strong> — Outlook Mail, Outlook Calendar, Contacts, OneDrive</li>
        <li><strong>Slack</strong> — messages, channels, threads, canvases, users (read-only)</li>
      </ul>

      <h3>Engineering &amp; observability</h3>
      <ul>
        <li><strong>GitHub</strong> — repos, issues, PRs, code, releases, Actions (read-only)</li>
        <li><strong>Linear</strong> — issues, projects, comments, teams, cycles, docs (read-only)</li>
        <li><strong>Atlassian</strong> — Jira issues, Confluence pages, Compass components (read-only)</li>
        <li><strong>Sentry</strong> — issues, events, projects, releases, Seer analysis (read-only)</li>
        <li><strong>Cloudflare</strong> — Workers, KV, R2, D1, Hyperdrive (read-only; D1 query allows raw SQL)</li>
        <li><strong>Cloudflare Browser</strong> — fetch URLs as HTML, Markdown, or screenshot (BYO Cloudflare account)</li>
        <li><strong>Cloudflare Observability</strong> — Workers logs, metrics, field discovery (read-only)</li>
        <li><strong>Cloudflare Builds</strong> — Workers Builds CI/CD: list, fetch, logs (read-only)</li>
      </ul>

      <h3>Sales, marketing &amp; payments</h3>
      <ul>
        <li><strong>HubSpot</strong> — CRM objects, properties, campaigns, owners (read &amp; write)</li>
        <li><strong>Stripe</strong> — customers, payments, subscriptions, invoices, products (read-only)</li>
        <li><strong>Klaviyo</strong> — profiles, lists, segments, campaigns, flows, events, metrics (read-only)</li>
      </ul>

      <h3>Docs, design &amp; automation</h3>
      <ul>
        <li><strong>Notion</strong> — pages, databases, comments, teams, users (read-only)</li>
        <li><strong>Airtable</strong> — workspaces, bases, tables, records, comments (read-only)</li>
        <li><strong>Miro</strong> — boards, items, connectors, tags, search (read-only)</li>
        <li><strong>Zapier</strong> — discover and run any of 9,000+ Zapier-connected apps (actions you enable surface as tools)</li>
        <li><strong>Replicate</strong> — search and run thousands of open-source models (Flux, Stable Diffusion, Kling, Luma, Bark) — billed to <em>your</em> Replicate account, not La Forge</li>
      </ul>

      <h2>Coming soon</h2>
      <p>Five more integrations are pending partner approval: monday.com, Vercel, Asana, Figma, and DocuSign.</p>

      <h2>Adding Custom MCPs</h2>
      <p>Any MCP-compatible server can be connected. Open <strong>Connectors</strong> from the account menu, click <strong>Add Custom MCP</strong>, provide the server URL, select the transport (Streamable HTTP or SSE), and configure authentication.</p>
    `; },

    /* The 'models' section has dynamic content in-app: docs.js replaces
       the table rows below with live VaultView.MODEL_CATALOG entries
       when rendering. The static rows here serve the marketing site and
       any context where the catalog isn't available. The marker
       attribute `data-models-table` is what docs.js targets. */
    get 'models'() { return `
      <h1>AI Models</h1>
      <p class="docs-lead">La Forge hosts its models, so you never need an API key. Turn them on or off under <strong>Models</strong> in the account menu, and the chat and Code offer the ones you switch on. In the desktop app you can also add models on your own API keys.</p>

      <h2>Available Models</h2>
      <table data-models-table>
        <thead><tr><th>Model</th><th>Provider</th><th>Tier</th><th>Notes</th></tr></thead>
        <tbody>
          <tr><td>Gemini 3.5 Flash-Lite</td><td>Google</td><td><span class="docs-badge docs-badge-free">Free</span></td><td>Unlimited default model for all users</td></tr>
          <tr><td>GPT-6 Luna</td><td>OpenAI</td><td><span class="docs-badge docs-badge-pro">Standard</span></td><td>Low-cost reliable workhorse</td></tr>
          <tr><td>GPT-OSS 120B</td><td>OpenAI</td><td><span class="docs-badge docs-badge-pro">Standard</span></td><td>Open-weights frontier reasoning on Groq silicon</td></tr>
          <tr><td>Grok 4.7</td><td>xAI</td><td><span class="docs-badge docs-badge-pro">Standard</span></td><td>1M context, always-on reasoning, real-time research</td></tr>
          <tr><td>DeepSeek V4.1 Flash</td><td>DeepSeek</td><td><span class="docs-badge docs-badge-pro">Standard</span></td><td>Frontier open-source intelligence, 1M context</td></tr>
          <tr><td>Kimi K3.1 Pro</td><td>Moonshot AI</td><td><span class="docs-badge docs-badge-pro">Standard</span></td><td>Agentic open-source model for long-horizon work</td></tr>
          <tr><td>Nemotron 3.5 Super</td><td>NVIDIA</td><td><span class="docs-badge docs-badge-pro">Standard</span></td><td>Efficient open reasoning, 12B active parameters</td></tr>
          <tr><td>Claude Sonnet 5.5</td><td>Anthropic</td><td><span class="docs-badge docs-badge-pro">Claude</span></td><td>Best balance of speed, cost, and reasoning</td></tr>
          <tr><td>Claude Opus 5.5</td><td>Anthropic</td><td><span class="docs-badge docs-badge-pro">Claude</span></td><td>Expert writing and nuanced synthesis</td></tr>
          <tr><td>GPT-6.2 Astra</td><td>OpenAI</td><td><span class="docs-badge docs-badge-pro">Premium</span></td><td>1M context multimodal flagship</td></tr>
          <tr><td>GPT-6.2 Sol</td><td>OpenAI</td><td><span class="docs-badge docs-badge-pro">Premium</span></td><td>Frontier reasoning and STEM</td></tr>
          <tr><td>Gemini 4 Carbon</td><td>Google</td><td><span class="docs-badge docs-badge-pro">Premium</span></td><td>Native multimodal, 1M+ context</td></tr>
        </tbody>
      </table>

      <h2>How Model Selection Works</h2>
      <ul>
        <li><strong>Default:</strong> Gemini 3.5 Flash-Lite (free for everyone)</li>
        <li><strong>Per chat:</strong> Pick a model in the menu under the box; the chat keeps it, and the next new chat starts on it</li>
        <li><strong>Your own keys:</strong> Models on your own API keys join the menus in the desktop app; the provider bills you, not La Forge</li>
      </ul>

      <h2>Paid Models</h2>
      <p>Paid models spend tokens from the pool in their Tier column: Standard (with Pro), Claude, or Premium. The free model (Gemini 3.5 Flash-Lite) is unlimited. See your balance under <strong>Billing</strong> in the account menu.</p>
    `; },

    get 'tokens'() { return `
      <h1>Tokens</h1>
      <p class="docs-lead">Tokens pay for AI model usage.</p>

      <h2>Subscriptions</h2>
      <p>Gemini 3.5 Flash-Lite is free for everyone, always. Paid plans unlock larger model pools and more active projects.</p>
      <table>
        <thead><tr><th>Plan</th><th>Price</th><th>What you get</th></tr></thead>
        <tbody>
          <tr><td>Free</td><td>$0</td><td>One active project, Gemini 3.5 Flash-Lite unlimited</td></tr>
          <tr><td>Pro</td><td>$9.99/mo</td><td>Run as many projects as you need, 1,000 Standard tokens/month covering GPT-6 Luna, GPT-OSS 120B, Grok, DeepSeek, Kimi, and Nemotron</td></tr>
          <tr><td>Pro + Claude</td><td>+$9.99/mo</td><td>Claude Sonnet 5.5 &amp; Opus 5.5, 500 Claude tokens/month</td></tr>
          <tr><td>Pro + Premium</td><td>+$9.99/mo</td><td>GPT-6.2 Astra, GPT-6.2 Sol, Gemini 4 Carbon, 500 Premium tokens/month</td></tr>
        </tbody>
      </table>

      <h2>Token Top-ups</h2>
      <p>Need more headroom? Pro subscribers can buy top-ups that never expire. Each top-up credits the matching pool.</p>
      <table>
        <thead><tr><th>Pack</th><th>Pool</th><th>Tokens</th><th>Price</th></tr></thead>
        <tbody>
          <tr><td>Standard Boost</td><td>Standard</td><td>+1,000</td><td>$29.99</td></tr>
          <tr><td>Standard Max</td><td>Standard</td><td>+2,500</td><td>$49.99</td></tr>
          <tr><td>Claude Boost</td><td>Claude</td><td>+500</td><td>$29.99</td></tr>
          <tr><td>Claude Max</td><td>Claude</td><td>+1,250</td><td>$49.99</td></tr>
          <tr><td>Premium Boost</td><td>Premium</td><td>+500</td><td>$29.99</td></tr>
          <tr><td>Premium Max</td><td>Premium</td><td>+1,250</td><td>$49.99</td></tr>
        </tbody>
      </table>
      <p>Each pool is independent — Claude tokens cost more per message because Claude models are more expensive. Max packs are the best value (17% discount).</p>
    `; },

    get 'keyboard'() { return `
      <h1>Keyboard Shortcuts</h1>
      <p class="docs-lead">Power-user shortcuts for faster navigation. Press <kbd>?</kbd> any time to bring up the live overlay.</p>

      <h2>Modifier Shortcuts</h2>
      <table>
        <thead><tr><th>Shortcut</th><th>Action</th></tr></thead>
        <tbody>
          <tr><td><kbd>Cmd/Ctrl + K</kbd></td><td>Command Palette</td></tr>
          <tr><td><kbd>Cmd/Ctrl + Shift + O</kbd></td><td>New Chat</td></tr>
          <tr><td><kbd>?</kbd></td><td>Show Shortcuts overlay</td></tr>
        </tbody>
      </table>

      <h2>Navigation Chords</h2>
      <p>Two-key sequences with a 500ms window between presses. Tap <kbd>G</kbd> then a letter (release between presses) to navigate.</p>
      <table>
        <thead><tr><th>Chord</th><th>Action</th></tr></thead>
        <tbody>
          <tr><td><kbd>G  H</kbd></td><td>Go Home</td></tr>
          <tr><td><kbd>G  C</kbd></td><td>${_say('Go Alerts', 'Go Comms')}</td></tr>
          <tr><td><kbd>G  V</kbd></td><td>Go Models</td></tr>
          <tr><td><kbd>G  P</kbd></td><td>Go Profile</td></tr>
          <tr><td><kbd>G  T</kbd></td><td>Go Settings</td></tr>
        </tbody>
      </table>

      <h2>Command Palette</h2>
      <p>Press <kbd>Cmd+K</kbd> to open the command palette. Type to fuzzy-search across chats, pages, actions, and settings. Hit Enter to execute.</p>
    `; },

  };

  return { SECTIONS, BODIES };
}));
