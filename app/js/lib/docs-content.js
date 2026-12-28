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
      label: 'Getting started',
      icon: 'play',
      marketingIcon: 'fa-play',
      description: 'Sign in, start a chat, and find your way around LaForge.',
    },
    {
      id: 'account',
      slug: 'chats-and-account',
      label: 'Chats and account',
      icon: 'lock',
      marketingIcon: 'fa-lock',
      description: 'Where your chats are kept, having them on every device, and keeping your account safe.',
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
      label: 'AI models',
      icon: 'cpu',
      marketingIcon: 'fa-microchip',
      description: 'Turn LaForge\'s models on or off, or add models on your own API keys and servers.',
    },
    {
      id: 'tokens',
      slug: 'tokens',
      label: 'Pricing',
      icon: 'zap',
      marketingIcon: 'fa-bolt',
      description: 'What models cost, and adding credit.',
    },
    {
      id: 'keyboard',
      slug: 'keyboard',
      label: 'Keyboard',
      icon: 'terminal',
      marketingIcon: 'fa-keyboard',
      description: 'The shortcuts for getting around LaForge without the mouse.',
    },
  ];

  /* ── Section bodies ───────────────────────────────────────────
     Plain semantic HTML. Both surfaces scope typography under
     `.docs-content` so headings, paragraphs, lists, and tables
     render with consistent spacing.
  ─────────────────────────────────────────────────────────────── */
  const BODIES = {

    get 'getting-started'() { return `
      <h1>Getting started</h1>
      <p class="docs-lead">Welcome to LaForge, an open-source workspace for AI models. Chat with any model in NICE, or let Code work in a folder on your computer.</p>

      <h2>Quick start</h2>
      <ol>
        <li><strong>Sign in</strong>: create an account or sign in with Google. Gemini 3.5 Flash-Lite and Gemma 4 are free for up to 100 model calls a day, with no API keys and no card.</li>
        <li><strong>Start a chat</strong>: type into "Ask NICE…" and press Enter. The menu under the box picks the model for that chat.</li>
        <li><strong>Keep work in projects</strong>: the + beside Projects in the sidebar makes one, and its chats sit under it.</li>
        <li><strong>Search the web</strong>: <strong>Web search</strong> in the + menu under the box lets the model search, and the pages it cited show under its reply.</li>
        <li><strong>Open Code</strong>: in the desktop app, Code works in a folder on your computer. It reads the folder on its own and asks before it edits a file or runs a command.</li>
      </ol>

      <h2>Interface overview</h2>
      <dl>
        <dt>Sidebar</dt>
        <dd>At the top, the left button opens or closes the sidebar, and the NICE / Code switch picks what it lists: NICE's projects and chats, or Code's recent folders. The account button at the bottom opens Settings, Credit, Usage, Documentation, Themes, Scheduled, Connectors, Models, and Security.</dd>
        <dt>NICE, your conductor</dt>
        <dd>The button with the colored outline, above Projects, opens NICE (the Neural Intelligence Command Engine): one assistant that can see every project and chat on this device. Ask it where a project stands or what a chat decided, and it reads them and says which ones its answer comes from. It can search the web for anything current, and reads a page you link in your message; the pages its answer came from are listed under the reply. It can also put the models to work: it sends a message into a chat for that chat's model to answer, or starts a new chat on a model you name, and carries one model's work to another. Once it has read a chat, a page or a file, it asks you before it writes in a chat. A message it wrote is marked with its name in that chat, and the chats it is working with appear beside it as they are written. Each reply it asks for is charged like any other. Rename it from the menu on its button: hover the button and press the dots at its right. Left unnamed, it takes the theme's name: Computer in LCARS, Dwight in The Office.</dd>
        <dt>Voice</dt>
        <dd>The round button beside NICE's opens a spoken conversation with it, in the theme's voice, with the theme's centerpiece on screen. Talk, pause, and it answers aloud. To interrupt, talk over it, click the centerpiece or press Space; Escape or End leaves. What was said is kept in NICE's conversation. In a browser it needs speech recognition (Chrome, Edge or Safari). The desktop app hears on your computer, and downloads what it needs the first time. NICE's own voice is made on your device and costs nothing; the first time, it downloads about 44 MB. You can choose which voice it speaks in: the button with the voice's name, beside the microphone, lists them, and a click on one plays a line in it and keeps it. Cyberpunk's is made there too. The other themes' voices are charged by the characters spoken, from your credit (see Pricing). LaForge says the price and asks before the first one speaks. Without credit, a free voice speaks for them. Either way the model's tokens are charged as usual.</dd>
        <dt>Connectors</dt>
        <dd>Connect your apps and MCP servers.</dd>
        <dt>Models</dt>
        <dd>Choose the models you use: LaForge's, ones on your own API keys, or ones on your own servers.</dd>
        <dt>Themes</dt>
        <dd>Themes in the account menu opens the Themes page, to pick a look. The Theme Editor there makes one of your own from LaForge, light or dark, with a card you design, and can save it to a file to add again later. Under Reactor, say what you want at the center of the voice screen and a model draws it, then ask for changes. A model that is not free uses your credit. Its Code side has the same theme as code: styles, a reactor you draw in SVG, and the words for NICE, projects and chats. Library has themes other people made: look at one and add it. To share yours, press Share to the library in the Theme Editor. LaForge looks at it first, and once accepted it gets its own number. The font for every theme is in Settings.</dd>
      </dl>
    `; },

    get 'account'() { return `
      <h1>Chats and account</h1>
      <p class="docs-lead">Where your chats are kept, how to have them on every device, and how to keep your account safe.</p>

      <h2>Where your chats are kept</h2>
      <p>Your projects and chats are saved on the device you use, in the browser or the app. Chats you make signed out move to your account when you sign in there.</p>
      <p>To have them on your other devices, turn on <strong>Sync chats with your account</strong> in Settings, on each one. Your projects, chats and memory notes are then kept in your account too, with the files you send, the pictures NICE makes and the files you add to a project.</p>

      <h2>Files and pictures</h2>
      <p>To attach photos or documents to a message, choose <strong>Files</strong> in the + menu under the box, or paste them, or drop them on the chat.</p>

      <h2>Memory</h2>
      <p>Memory is short notes about you that every chat knows, such as "I write in UK English". Add and remove them under <strong>Memory</strong> in Settings, or ask NICE to remember or forget one.</p>

      <h2>Temporary chats</h2>
      <p>Press <strong>Temporary</strong> before you start for a chat that isn't saved or synced and doesn't use your memory notes. It ends when you leave it or reload the page.</p>

      <h2>Archive and delete</h2>
      <p>The dots beside a chat or project in the sidebar open its menu, to rename, archive or delete it. Archived ones move under <strong>Archived</strong> at the foot of the list, and can come back. Deleting one can't be undone.</p>

      <h2>Export and import</h2>
      <p>Under <strong>Your data</strong> in Settings, Export saves the chats and settings of this device to a file, and Import puts them back, here or on another device. Files and pictures are not in it.</p>

      <h2>Two-step sign-in</h2>
      <p>Turn it on under <strong>Security</strong> in the account menu, and LaForge asks for a code from an authenticator app each time you sign in. Keep the recovery codes it gives you: if you lose your phone, one of them gets you back in. Each works once, and using one turns two-step sign-in off until you set it up again.</p>

      <h2>Delete your account</h2>
      <p><strong>Delete account</strong>, at the foot of Settings, deletes your account and what is saved with it: your chats, connections and billing records, and what LaForge keeps on that device. It can't be undone, so export your data first if you want a copy.</p>
    `; },

    get 'integrations'() { return `
      <h1>Connectors</h1>
      <p class="docs-lead">Open Connectors in the account menu to link a service. In NICE Chat, choose Connectors beside the prompt or in the + menu. Select the accounts this chat can use. The Tools button on each connected card controls which tools are available.</p>

      <h2>What you can connect</h2>
      <p>Choose <strong>Connect</strong> on a service’s card. Sign in on the provider’s site, check what LaForge can access, then return to LaForge. On a phone or tablet, connect on the web or desktop using the same LaForge account. Choose <strong>Reconnect</strong> if access expires.</p>

      <h3>Workspace &amp; communications</h3>
      <ul>
        <li><strong>Google Workspace</strong> — Gmail (search, read, labels), Calendar (read events), Drive (search, read, create, upload, only files made by LaForge)</li>
        <li><strong>Microsoft 365</strong> — Outlook Mail, Outlook Calendar, Contacts, OneDrive</li>
        <li><strong>Slack</strong> — messages, channels, threads, canvases, users (read &amp; write)</li>
      </ul>

      <h3>Engineering &amp; observability</h3>
      <ul>
        <li><strong>GitHub</strong> — repos, issues, PRs, code, releases, Actions (read &amp; write)</li>
        <li><strong>Linear</strong> — issues, projects, comments, teams, cycles, docs&nbsp;(read-only)</li>
        <li><strong>Atlassian</strong> — Jira issues, Confluence pages, Compass components&nbsp;(read-only)</li>
        <li><strong>Sentry</strong> — issues, events, projects, releases, Seer analysis&nbsp;(read-only)</li>
        <li><strong>Supabase</strong> — project details, table names, Edge Functions and migration history in one project (read-only)</li>
        <li><strong>Cloudflare Pages</strong> — deploy a static site to one existing Pages project after you confirm and check deployment status</li>
        <li><strong>Cloudflare</strong> — Workers, KV, R2, D1, Hyperdrive (read-only; D1 query allows raw SQL)</li>
        <li><strong>Cloudflare Browser</strong> — fetch URLs as HTML, Markdown, or screenshot (BYO Cloudflare account)</li>
        <li><strong>Cloudflare Observability</strong> — Workers logs, metrics, field discovery&nbsp;(read-only)</li>
        <li><strong>Cloudflare Builds</strong> — Workers Builds CI/CD: list, fetch, logs&nbsp;(read-only)</li>
      </ul>

      <h3>Sales, marketing &amp; payments</h3>
      <ul>
        <li><strong>HubSpot</strong> — CRM objects, properties, campaigns, owners (read &amp; write)</li>
        <li><strong>Stripe</strong> — customers, payments, subscriptions, invoices, products</li>
        <li><strong>Klaviyo</strong> — profiles, lists, segments, campaigns, flows, events, metrics</li>
      </ul>

      <h3>Docs, design &amp; automation</h3>
      <ul>
        <li><strong>Notion</strong> — pages, databases, comments, teams, users</li>
        <li><strong>Airtable</strong> — workspaces, bases, tables, records, comments&nbsp;(read-only)</li>
        <li><strong>Miro</strong> — boards, items, connectors, tags, search&nbsp;(read-only)</li>
        <li><strong>Calendly</strong> — event types, availability, booked meetings</li>
        <li><strong>Zapier</strong> — runs actions in the apps you use with Zapier (the ones you turn on there show up as tools)</li>
        <li><strong>Replicate</strong> — search and run thousands of open-source models (Flux, Stable Diffusion, Kling, Luma, Bark) — billed to <em>your</em> Replicate account, not LaForge</li>
      </ul>

      <h2>Coming soon</h2>
      <p>More are coming, among them monday.com, Vercel, Asana, Figma and DocuSign.</p>

      <h2>Connecting a project</h2>
      <p>If Supabase or Cloudflare Pages sign-in isn’t set up on this server, <strong>Connect</strong> and <strong>Reconnect</strong> open the token form described under Manual setup.</p>
      <p>For <strong>Supabase</strong>, sign in and grant read-only access to exactly one project. If project selection is unavailable, use Manual setup. Back in LaForge, select the project and choose <strong>Connect project</strong>. Chat cannot query your rows or change your database through this connector.</p>
      <p>For <strong>Cloudflare Pages</strong>, sign in to Cloudflare, choose an account and an existing Pages project, then select <strong>Connect project</strong>. Cloudflare grants Pages access at the account level. LaForge limits this connector to the selected project. Start with a preview deployment. Anyone with its link may be able to view it. Upload a complete static site with up to 50 text files (512 KiB total), including an index.html or index.htm. Publishing to production replaces the entire site and removes omitted files. Check the destination and file contents before confirming. If the upload stalls, check its status before retrying.</p>
      <p>Choose <strong>Reconnect</strong> and select the same project to renew access. To switch projects, disconnect first. Disconnecting removes the connection from LaForge. Revoke unused access and tokens in the provider’s settings.</p>

      <h2>Manual setup</h2>
      <p>If provider sign-in is unavailable, <strong>Manual setup</strong> accepts a Supabase token scoped to one project, a Cloudflare Pages token or a private Zapier MCP server URL. Enter these only in the connector form. Never paste them into chat.</p>
      <p>For Supabase, give Project settings read-only access. Table metadata, functions and migration history need read-only access to Database, Edge Functions and Migrations respectively. For Cloudflare, limit the token to Cloudflare Pages Edit on the intended account and enter the account ID and existing project name.</p>

      <h2>Adding custom MCP servers</h2>
      <p>Any MCP-compatible server can be connected. Open <strong>Connectors</strong> from the account menu, choose <strong>Add custom MCP server</strong>, and give its name, its URL and its transport (Streamable HTTP or SSE).</p>
    `; },

    /* The 'models' section has dynamic content in-app: docs.js replaces
       the table rows below with live VaultView.MODEL_CATALOG entries
       when rendering. The static rows here serve the marketing site and
       any context where the catalog isn't available. The marker
       attribute `data-models-table` is what docs.js targets. */
    get 'models'() { return `
      <h1>AI models</h1>
      <p class="docs-lead">LaForge hosts its models, so you never need an API key. Turn them on or off under <strong>Models</strong> in the account menu, and the chat and Code offer the ones you switch on. In the desktop app you can also add models on your own API keys, or connect your own server: Ollama, LM Studio or llama.cpp on your computer, or any server that speaks OpenAI's API.</p>

      <h2>Available models</h2>
      <table data-models-table>
        <thead><tr><th>Model</th><th>Provider</th><th>Price</th><th>Notes</th></tr></thead>
        <tbody>
          <tr><td colspan="4">See every model and its price on the Models page in the app.</td></tr>
        </tbody>
      </table>

      <h2>How model selection works</h2>
      <ul>
        <li><strong>Default:</strong> Gemini 3.5 Flash-Lite (free for everyone)</li>
        <li><strong>Per chat:</strong> Pick a model in the menu under the box; the chat keeps it, and the next new chat starts on it</li>
        <li><strong>Your own keys:</strong> Models on your own API keys join the menus in the desktop app; the provider bills you, not LaForge</li>
        <li><strong>Your own servers:</strong> Under <strong>Models › Keys</strong> in the desktop app, add Ollama, LM Studio, llama.cpp or any OpenAI-compatible address. Its models join the menus, and requests go straight from your computer to the server</li>
      </ul>

      <h2>Performance</h2>
      <p>In NICE Chat, open <strong>+ → Performance</strong>. Cloud AI effort follows the chat and the selected model. Higher effort can take longer and cost more. Models with fixed reasoning use their normal setting.</p>
      <p>Local AI and Build and verify have separate limits for work running at the same time in one window. Eco runs one job, Balanced two and Parallel three. Lower limits can reduce memory pressure. Extra jobs wait, and changing the limit lets running jobs finish. Every build still runs its checks in order.</p>
      <p>Local AI requires the desktop app and a model on this device or a private network. Choose a smaller model in the model menu to reduce memory use. The server controls its own memory allocation and can set a lower limit.</p>

      <h2>Paid models</h2>
      <p>Each paid model charges a reply for the text tokens it uses, at the rate in its Price column, from your credit. The free models are free for up to 100 model calls a day. A message uses one, or more when the model searches or uses tools, and each comes back a day later. See <span class="docs-buy">and add to </span>your credit under <strong>Credit</strong> in the account menu.</p>
    `; },

    get 'tokens'() { return `
      <h1>Pricing</h1>
      <p class="docs-lead">The paid AI models draw on your credit, in dollars. <span class="docs-buy">You add credit when you need it, and it never expires. </span>There are no plans or subscriptions.</p>

      <h2>What a reply costs</h2>
      <p>A reply costs the text tokens it really uses: what it sends the model (the chat so far, its text and its files) and what the model writes, thinking included, each at the model's rate. Every model's rate per million tokens is on its card in Models, in the model menus and on the Credit page, with about what a short message costs. On some models a very long message costs more, all of it; its rate is beside the other. These tokens are the model's own count of text, not something you buy. Higher effort makes a model think longer, so it costs more; each web search adds 1 to 3 cents, and a picture is about 8 cents. The voices of LaForge and Cyberpunk are free; the other themes' cost $0.08 per 1,000 characters, or $0.16 in <span class="whole">16-BIT</span> and The Office. A reply you stop pays for what it wrote.</p>
      <p>The arrow beside the model's name over a reply opens the tokens it used: the total, then what went in, what came out and what that came to in dollars. On a phone, they are in Details, under the reply. In Code, the agent calls the model at every step of a task, and each step sends the conversation so far, so steps grow as the task goes on; before a step that would cost more than 5¢, Code shows about what it costs and asks you to continue or stop. You can allow long steps on a model for the rest of a conversation. Scheduled chats have no one to ask: a step your credit can't cover stops the run, with the reason in its result, and isn't charged. A message on a model you can't pay for moves to the free model. The free models (Gemini 3.5 Flash-Lite and Gemma 4) cost nothing.</p>

      <div class="docs-buy">
      <h2>Adding credit</h2>
      <p>On the Credit page, pick any whole amount from $5 to $1,000 with the slider. Bigger amounts come with bonus credit:</p>
      <table>
        <thead><tr><th>You pay</th><th>Bonus</th><th>You get</th></tr></thead>
        <tbody>
          <tr><td>$5 to $10</td><td>none</td><td>$5 to $10</td></tr>
          <tr><td>$25</td><td>10%</td><td>$27.50</td></tr>
          <tr><td>$50 to $1,000</td><td>25%</td><td>$62.50 to $1,250</td></tr>
        </tbody>
      </table>
      <p>Between those amounts the bonus rises in a straight line.</p>
      </div>
      <p>The Credit page shows <span class="docs-buy">what an amount buys, </span>what a task costs on each model, and how long your credit lasts at your recent pace. <strong>Usage</strong>, under Credit in the account menu, shows the last 30 days of spending by model.</p>
    `; },

    get 'keyboard'() { return `
      <h1>Keyboard shortcuts</h1>
      <p class="docs-lead">Get around LaForge without the mouse. Press <kbd>?</kbd> at any time to see the shortcuts.</p>

      <h2>Shortcuts</h2>
      <table>
        <thead><tr><th>Keys</th><th>What they do</th></tr></thead>
        <tbody>
          <tr><td><kbd>Cmd/Ctrl + K</kbd></td><td>Search</td></tr>
          <tr><td><kbd>Cmd/Ctrl + Shift + O</kbd></td><td>New chat</td></tr>
          <tr><td><kbd>Cmd/Ctrl + ,</kbd></td><td>Settings</td></tr>
          <tr><td><kbd>Cmd/Ctrl + /</kbd></td><td>Show shortcuts</td></tr>
          <tr><td><kbd>?</kbd></td><td>Show shortcuts</td></tr>
        </tbody>
      </table>

      <h2>Go to a page</h2>
      <p>Press <kbd>G</kbd>, then the letter, one after the other and within half a second.</p>
      <table>
        <thead><tr><th>Keys</th><th>What they do</th></tr></thead>
        <tbody>
          <tr><td><kbd>G  H</kbd></td><td>Go home</td></tr>
          <tr><td><kbd>G  C</kbd></td><td>${_say('Go to alerts', 'Go to comms')}</td></tr>
          <tr><td><kbd>G  V</kbd></td><td>Go to models</td></tr>
          <tr><td><kbd>G  P</kbd></td><td>Go to profile</td></tr>
          <tr><td><kbd>G  T</kbd></td><td>Go to settings</td></tr>
        </tbody>
      </table>

      <h2>Search</h2>
      <p>Press <kbd>Cmd+K</kbd>, or <kbd>Ctrl+K</kbd> on Windows, and type to find a chat, a page or an action. Press Enter to open the one you want.</p>
    `; },

  };

  return { SECTIONS, BODIES };
}));
