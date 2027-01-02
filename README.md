<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/laforge/LaForge-wordmark-white.svg">
    <img src="assets/laforge/LaForge-wordmark-black.svg" width="184" alt="LaForge">
  </picture>
</h1>

LaForge is an open-source workspace for working with AI models: **NICE**, a chat where many models work on your projects, and **Code**, a coding assistant that can also work in a folder on your computer. Use your own models: API keys for the major providers, or your own server (Ollama, LM Studio, llama.cpp, or anything that speaks OpenAI's API) on your computer, your network or the cloud. LaForge's hosted models are there too, for when you'd rather not set anything up.

- Website: [laforgeos.com](https://laforgeos.com)
- Licence: [Apache 2.0](LICENSE), © NICE SPACESHIP
- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md) · Security: [SECURITY.md](SECURITY.md) · Code of conduct: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)

## What's here

- `app/`: the web app, served at laforgeos.com/app. Plain JavaScript modules loaded in order by `app/index.html`, no build step.
- `desktop/`: the Electron desktop app, which adds local folder tools to Code, a shared browser, and models on your own API keys and servers.
- `mobile/`: the iPhone, iPad and Android apps, the web app in a Capacitor shell.
- `site/`: the laforgeos.com front page.
- `e2e/` and `app/js/__tests__/`: the Playwright and Vitest suites.

The app talks to LaForge's hosted backend (sign-in, the model proxy, connections and billing), which stays private.

<a name="control-in-nice-chat"></a>

## Relay in NICE Chat

Open **Relay** between **Chats** and **Archived**, then select **+**. To start with an existing NICE answer, use **Relay** under the reply. Edit the text and review it before sending. Files and the surrounding chat stay out of the handoff. Temporary chats omit this action.

- **Claude, ChatGPT and Grok** each use a shared MCP inbox. Choose **Connect**, name your inbox and select **Copy URL**. Open the provider from Relay and add LaForge as a custom connector using OAuth with automatic registration. Approve the matching inbox in LaForge. Relay checks the connection when you return. You can also select **Check status** or **Show setup details**. The provider must be enabled on the LaForge server and your workspace must allow custom connectors.
  - In [Grok Connectors](https://grok.com/connectors), choose **Add a custom connector** (or **New Connector** → **Custom**). Name it **LaForge**, paste the server URL and leave the headers blank. Grok registers automatically. If prompted, use the public client ID `laforge-control-grok` with PKCE and leave the client secret blank. In a Grok chat, choose **+** → **Connectors** → **LaForge** before pasting the prompt.
- **Codex** uses the installed, signed-in Codex CLI on desktop. Approve listing local threads, select an idle thread, then approve reading its recent messages. A follow-up adds a real turn, can use quota and asks for confirmation. The workspace is read-only. Stop interrupts the current turn. Unlink leaves the original thread in Codex.

For a shared inbox, click **Copy prompt** and paste it in the Claude, ChatGPT or Grok conversation you want to answer. Any conversation authorized to use that connector can fetch the pending text. The connector offers `control_fetch` and `control_reply`. It cannot browse other LaForge chats or select an existing chat in the other app.

Keep the Relay inbox open to see the reply automatically. The desktop app keeps checking while minimized. Browser tabs resume when visible. Relay retries temporary connection failures and checks again when you return or reconnect. If you leave the inbox, reopen it to see the latest messages.

**Use in NICE draft** brings an answer back as text. Review it before sending. LaForge keeps an existing draft intact. A shared inbox holds one waiting message and up to 100 exchanges for up to 30 days. Cancel clears the pending text and blocks further replies. Unlink deletes the inbox and revokes access. Other apps may retain text they already received.

## Build and verify in NICE Chat

Open **+** and choose **Build and verify** for one message. Describe a self-contained JavaScript function with JSON arguments and a JSON return value. For example, send the following message.

```text
Write a function that counts open tickets for a project.
Check: openCount([{"project":"A","done":false},{"project":"A","done":true}],"A") => 1
Check: openCount([],"A") => 0
Check: openCount([{"project":"B","done":false}],"A") => 0
```

Give up to ten distinct examples, one per line. If you omit them, the model proposes examples before writing the code. Review those examples against your requirements. A pass covers only the checks shown.

Each check runs in a fresh, sandboxed browser worker with a ten-second timeout. No network, files, DOM, connectors or installed packages are available. LaForge compares the actual results with the fixed expectations and can ask the selected model for two repairs. The model gets the current message and, when a fix is needed, the code and observed results. Paid models charge per model call, up to four calls per message. Open **Tokens and steps** or **Details** to inspect the attempts.

To test existing code, include one fenced JavaScript block or choose **Check & fix** below a JavaScript reply. Review the prepared message and checks before sending. If you supply both code and checks and they all pass, the run needs no model call.

### Full app

Choose **+ → Build and verify → Full app** to build a small interactive web app. Try this request.

> Make a reading list. Use Lodash to trim book titles before saving them in SQLite. Let me add books, remove a book, and reload the list. Show how many books remain.

**Working offline on Mac and Windows.** Desktop includes both the verifier and the interactive preview, SQLite, Lodash, Day.js and Decimal.js. To run without a model, paste a complete project with its checks into a Full app message. If the checks pass, you can choose **Open app** and use the app without visiting the website. For generation or automatic repairs while offline, select a running local model. Download new npm dependencies before disconnecting. A saved project can reopen with the packages it already contains. Deployment requires a connection.

NICE validates the model's proposed checks before generating files. It can ask for one revised plan if the original is invalid. For a simple list that saves a single text field in insertion order, NICE derives the expected rows from the submitted values and adds a separate entry containing quotes, an ampersand and angle brackets. It checks the literal text of every entry in order on save and reload. These checks travel with the saved app and its ZIP. Your own checks stay as supplied.

NICE freezes the checks before writing code. Every attempt starts with a fresh in-memory SQLite database. The runner operates the app's rendered controls, checks the visible text and compares the exact rows returned by independent SELECT queries. At least one user action must change a database row. The model can repair the files up to twice against the same checks, within four model calls including planning. If a repair changes the handler and other files, NICE tests the handler change alone first. When that passes, it keeps the original view, styles, schema and helpers. Open **Tokens and steps** to see the results. A pass covers only those inputs, text fragments and database queries.

For newly generated text lists, NICE can also correct two common errors locally. It can move an existing read and return outside a load-only branch so that a save returns the updated rows, or add a missing Lodash import for text escaping. It keeps a local edit only after every check passes again on an empty database. These edits use no additional model calls.

**Accessibility checks** inspect the first rendered view and every tested action, even when the first check starts by filling a form. A visible label must activate its control. For example, use `<label>Title <input name="title"></label>` or a label whose `for` matches a unique control `id`. The isolated verifier uses local axe-core rules and browser label associations to check field and button names, ARIA references, text contrast and other markup. Failures enter the same repair loop as incorrect text or database rows. When only accessibility fails, the repair can change the view and styles while preserving the handler, schema and installed packages. Publication requires another clean run, including for older saved apps.

**Keyboard and screen reader checks** flag fake controls, text forms without an Enter action, CSS that reverses the natural focus order, missing focus indicators and controls hidden from assistive technology. The audit compares rendered flex/grid positions and probes focus styles without moving focus away from chat. Use native fields and submit buttons in reading order. Keep the default focus ring or supply a clear replacement. Interactive apps restore focus after updates, fall back to a nearby control or heading if the active element disappears, and announce completed actions and errors. The verifier flags interactive forms inside live regions. Keep live counts and other independent status messages outside the form. When an action succeeds, the runner waits for focus to settle and posts one polite confirmation. A fresh status element lets VoiceOver read the same message again. Storage progress remains visible without a competing announcement. These automated checks cover tested states and common layout patterns. Verify unusual layouts and spoken output with your target browser and screen reader.

**Desktop and mobile screenshots** are checked on the initial view and after each tested action. The isolated verifier renders the same state at 1280 × 800 and 390 × 844. It compares image pixels with the layout to flag blank views, nearly invisible text, clipping, overlapping controls, horizontal page overflow and missing mobile actions. Findings include the viewport and affected view. The model gets a text report and can try up to two repairs. When only the interface fails, the verifier keeps the working handler, schema and dependencies. Deployment runs these checks again.

Choose **Open app → Check layouts** to compare the initial screenshots or inspect the first visual failure at full size. This runs locally with your draft and a fresh test database. Screenshot images stay on the device. The verifier renders the app itself, without capturing your desktop. Native controls can look different on another device. Check other sizes, long pages, interactions and design quality yourself.

These checks cover the screens exercised by the test sequence. Review keyboard navigation, screen reader behavior and other screens manually before relying on an app. The scanner runs only during verification and adds no dependency to the published app.

**Open app** runs the app. In a saved chat, even when signed out and offline, each verified app keeps up to 8 MiB of SQLite data in the current device profile. Wait for **Saved on this device**, then reopen the same reply after a restart. **Restored from this device** confirms the database loaded. If you sign in, the data follows the guest chat into that account on this device. The rows stay out of chat sync and project ZIPs.

Temporary chats, edited previews and verification runs use disposable databases. Each new reply or version starts fresh. **Reset database** clears the current version after confirmation. Deleting the chat or clearing local app data also removes its records.

**Check & fix** prepares a new message with the original request, edited files and fixed checks. Review it before sending. To reuse a downloaded ZIP, paste its `project.md` into a Full app message. The ZIP contains source, checks and dependency metadata. Saved database records stay out of the archive.

**Install npm packages** by requesting exact versions, such as “Use camelcase 8.0.0 to convert each title to a slug before saving.” You can also supply a fenced `json package.json` block containing `{"dependencies":{"camelcase":"8.0.0"}}`. Review the names and versions before approving. LaForge downloads public archives directly from registry.npmjs.org, checks SHA-512 integrity and saves the installed source with the project. Only install packages you trust with this app’s data. The runner accepts up to four small browser ES modules with a combined source and license limit of 160 KiB. Pin any required dependencies explicitly. There is no automatic dependency resolution, install script execution, native code or Node.js runtime.

**Deploy** appears in the workbench. Connect a Cloudflare Pages project and enable deployment and status. Start with **Pages preview** and choose **Review deployment**. LaForge reruns the checks against a clean database and shows the destination and files for approval. A production deployment replaces the connected site. Wait for Pages to confirm success before sharing the link. If status is unclear, check the deployment before submitting again.

The published site includes the source, installed packages, schema and any seed rows. Review them for private information and redistribution rights. Chat history, checks and saved records stay out of the deployment. Each visitor gets a separate local database for that app version and origin. Visitors need access to the pinned runtime files on laforgeos.com. This static deployment provides no shared server database or user authentication.

You can supply your own checks in the request. For example, include this block with a request for a reading list that stores titles in a `books` table and accepts an `add` action.

````text
```checks
[
  {"action":"add","fields":{"title":"  Dune  "},"text":"Dune","sql":"SELECT title FROM books","rows":[{"title":"Dune"}]},
  {"action":"load","text":"Dune","sql":"SELECT COUNT(*) AS n FROM books","rows":[{"n":1}]}
]
```
````

To require every expected title to appear on screen in row order, add `"visibleColumn":"title"` to a check with a nonempty `rows` array of titles. The ordinary `text` and SQLite checks still apply.

An app can have up to 16 files and 80,000 characters of source, with up to eight supplied checks. To submit your own files, put each in a fenced block labeled with its language and filename, such as `js server.js`.

- `schema.sql` creates tables and can insert seed data.
- `server.js` exports `async function handle(action, fields, db)`. Use `db.run(sql, params)` for changes and `db.all(sql, params)` for reads. Return JSON state on every action, including `load`.
- `view.js` exports `render(state)` returning an HTML string. Use named inputs in a `<form data-action="add">` or buttons like `<button data-action="remove" data-id="1">`. The host sanitizes output and handles interactions.
- Optional files include `style.css` and local JavaScript modules. Static imports can use local modules, `lodash`, `dayjs` and `decimal.js`. Run `npm run build:workers` after changing the pinned packages, workers, frame, storage, launcher or runner and `npm run build:workers -- --check` to verify the packaged assets.

The handler and SQLite run in separate disposable browser workers inside a sandboxed frame. Generated code and installed packages have no network access or connector credentials. The host handles installation, local storage and approved deployment. Timeouts and size limits apply. Browser workers share device resources, so unusually large computations can still affect the tab. Keep secrets out of files, checks and prompts.

## Getting started with Code

Choose **Code** on the web or desktop and type a question, paste a snippet or attach a file. The suggestions fill the prompt for you to edit. Chats stay on this device. Choose **New chat** to start another one.

On desktop, choose **Open folder** to give Code access to a project. The default **Ask first** mode asks before edits and commands. Use the sidebar to switch between chats and folders. On narrow windows the drawer closes when you make a selection.

The project panel includes Files, Search, Terminal, Diff and Browser. Select a search result to add its file and line number to the prompt. Three more tools work in the open folder.

- **Git** — Open the repository root and choose **Refresh** to see the current branch and local changes. With a clean working tree, you can switch to an existing local branch or create a new one. Nothing is pushed.
- **Tests** — Review the suggested test command or enter your own. Run it to see the output, reported totals and individual results when available. Choose **Failures only** to narrow a mixed list.
- **Diagnostics** — Run a linter, compiler or type checker. Select a reported location to open it in Files. Use **+** to add one finding to the prompt before sending it.

These three tools show the command and folder for approval each time. Only run commands in projects you trust. Test and check results stay in memory for the open folder and clear on a branch switch through Git.

## Running it

**In GitHub Codespaces**, open **Code → Codespaces** on your branch and create a 2-core codespace. Setup installs the web dependencies. Run `npm run dev`, open **Ports**, confirm port **3000** is **Private**, and open its forwarded address in a browser. The development server serves the repository, so keep the port private and secrets out of the workspace. The preview uses the live service for sign-in. You can run `npm test` and `npm run build:site` without signing in to LaForge.

Commit and push the changes you want to keep. Stop the codespace when you finish and reopen it from [Your codespaces](https://github.com/codespaces) on another computer. Stopping ends compute usage. Storage continues until deletion.

You need Node 24. For the browser tests, run `npx playwright install` once. To build Mac Google sign-in and computer control from source, install Xcode's command line tools first (`xcode-select --install`).

```bash
npm ci
npm run dev          # http://localhost:3000/app/
npm test             # unit tests
npm run test:e2e     # end-to-end tests: desktop Chrome and Safari, iPhone, iPad, Android
npm run test:e2e -- --project=iphone   # one of them: chromium, webkit, iphone, ipad, android
npm run test:e2e:dist   # the same, against the built site in dist/
npm run build:site   # what laforgeos.com serves, in dist/
```

The web app signs in to LaForge's live service: chatting there needs an account, and paid models use its credit. With no account, use the desktop app, with your own API key or a model server on your computer.

The desktop app:

```bash
cd desktop
npm ci
npm start            # run it from the repository
npm run build:mac    # the Mac app as a .dmg and .zip in desktop/dist/, signed ad hoc (no Apple account)
npm run build:win    # Windows installers (x64 and Arm) in desktop/dist/, unsigned
```

On Mac, Google sign-in opens a system browser session that returns to the copy of LaForge that started it. The callback is `com.laforgeos.app://auth`, also used on phones. If the sign-in helper is missing, run `node scripts/computer-helper.js --strict` in `desktop/` and restart the app.

To sign and notarize the Mac build, set `MAC_SIGN_IDENTITY` (a Developer ID Application certificate in your keychain) and either `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`, or `APPLE_API_KEY`, `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`. See `desktop/electron-builder.config.js`.

The built app keeps its data where `npm start` does (`~/Library/Application Support/nice-spaceship-desktop` on a Mac, `%APPDATA%\nice-spaceship-desktop` on Windows), so sign-in and saved API keys carry over, and only one of the two runs at a time. A build without a Developer ID asks for Keychain access the first time it reads a saved key; each new such build asks again.

The phone apps need Node 24. The iPhone and iPad app is built with Xcode, the Android app with Android Studio, Java 21 and the Android SDK 37:

```bash
cd mobile
npm ci
npm run ios          # copies the web app into the iOS project and opens it in Xcode
npm run android      # the same for the Android project, in Android Studio
```

They bundle the same `app/`, `public/` and `assets/` as the desktop app and serve them from `capacitor://localhost` on iPhone and `https://localhost` on Android. Google and Microsoft sign-in open Apple's sign-in sheet, or a browser tab on Android, and come back to `com.laforgeos.app://auth`, which must be in Supabase Auth's redirect URLs.

Code opens a standalone coding chat on Android, iPhone and iPad. You can ask questions, paste code and attach files without pairing. Code saves the chat history on that device. Choose **Remote** to work in a folder on a paired computer. In the desktop app, open Git, Tests or Diagnostics and select **Share tool results** for that folder. Open **Tools** in Remote to view the latest shared results. On tablets the panel opens beside or below chat when space permits. Phones and narrow windows use a drawer. Refresh Git and run checks on the computer. Sharing resets when you leave the folder, change accounts or restart.

Remote (`app/js/lib/remote.js`, `app/js/views/remote.js`) requires the same account on both devices. The desktop app's Remote page shows a QR code holding a `com.laforgeos.app://pair` link with a fresh 256-bit key; the phone keeps the key, and the two exchange AES-GCM-sealed messages over a Supabase Realtime broadcast channel named after a hash of the key. The desktop acts only for a phone signed in to the same account, and only through Code's own approvals.

### Microsoft sign-in

The dialog and Profile page offer Microsoft when the Supabase project's public Auth settings report `external.azure` as enabled. This uses the Azure sign-in provider with the email scope. It does not connect Microsoft 365.

For a separate deployment, follow [Supabase's Microsoft setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-azure). Register the project's Supabase Auth callback in Microsoft Entra, configure the verified email claim (`xms_edov`), and choose the intended tenant and supported account types. Configure the provider in Supabase Auth and allow the web app's `/app/` URL, the desktop return page (`https://laforgeos.com/desktop-return` here) and the mobile return URL above. Keep provider credentials in the service settings.

## History

The app moved here from NICE SPACESHIP's earlier repository, [nicespaceship/nice](https://github.com/nicespaceship/nice), with its history. Pull request numbers in older commits refer to that repository. Blueprints (agent and project templates, crews and missions) stayed behind there.

The names LaForge and NICE and the LaForge mark are trademarks of NICE SPACESHIP: see [TRADEMARKS.md](TRADEMARKS.md).
