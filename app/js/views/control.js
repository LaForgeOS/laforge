// A remote inbox is shared with one authorized MCP client. It cannot pick a
// conversation in that client. Only the desktop adapter can resume a thread.
const ControlView = (() => {
  const title = 'Relay';
  const { esc } = Utils;
  const { names, inboxes, endpoint, mark:icon } = Control;
  const go = id => Router.navigate('#/control' + (id ? '/' + encodeURIComponent(id) : ''));
  const callbacks = {
    claude: 'https://claude.ai/api/mcp/auth_callback',
    chatgpt: 'https://chatgpt.com/connector_platform_oauth_redirect',
    grok: 'https://grok.com/connectors-oauth-exchange-code/',
  };
  // Provider settings open separately. No inbox data or authorization URL travels with the link.
  const settings = {
    claude: 'https://claude.ai/customize/connectors',
    chatgpt: 'https://chatgpt.com/plugins',
    grok: 'https://grok.com/connectors',
  };
  const openProvider = (p, url) =>
    `<a class="btn btn-sm btn-primary" href="${url}" target="_blank" rel="noopener noreferrer">Open ${names[p]} ${Utils.icon('external')}</a>`;
  const btn = (key, text, primary = false, glyph = '') =>
    `<button type="button" data-ctrl="${key}" class="btn btn-sm${primary ? ' btn-primary' : ''}">${glyph ? Utils.icon(glyph) : ''}${text}</button>`;
  const status = connected => `<span class="ctrl-status${connected ? ' is-ready' : ''}">${connected ? 'Connected' : 'Setup needed'}</span>`;
  const row = (key, p, name, detail, action = '', badge = '') =>
    `<button type="button" class="ctrl-row${badge ? ' ctrl-has-status' : ''}" data-ctrl="${key}">${icon(p)}<span class="ctrl-label"><b>${esc(name)}</b><small>${esc(detail)}</small></span>
      ${badge}${action ? `<span class="ctrl-cta">${action}</span>` : Utils.icon('chevron-right')}</button>`;
  const disclosure = (label, body) => `<details class="ctrl-details">
    <summary><span>Show ${label}</span><span>Hide ${label}</span>${Utils.icon('chevron-down')}</summary>${body}</details>`;

  async function call(action, fields = {}, retry = true) {
    const user = Control.owner(), start = Control.current();
    const denied = 'Sign in to LaForge to use this inbox.';
    if (!user) throw Error(denied);
    const body = { ...fields, action, owner: user };
    const valid = () => {
      if (start !== Control.current() || Control.owner() !== user) throw Error('Account changed. Reopen Relay.');
    };
    let result, code, httpStatus;
    if (['authorization', 'approve', 'deny'].includes(action)) {
      // The browser that began the connection must present its HttpOnly binding
      // cookie. Never forward the LaForge session to a provider or a supplied URL.
      const session = await SB.auth.getSession();
      valid();
      if (!session?.access_token || session.user?.id !== user) throw Error(denied);
      const res = await fetch(endpoint, {
        method: 'POST', redirect: 'error', credentials: 'include', cache: 'no-store',
        headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(20000),
      });
      if (retry && res.status === 403 && typeof TwoStep !== 'undefined' && await TwoStep.asked({ context:res })) {
        valid();
        return call(action, fields, false);
      }
      const data = await res.json();
      if (res.ok) result = data;
      else code = data?.code;
    } else {
      // A stalled inbox check shouldn't hold up later checks for the full model timeout.
      const opts = { body };
      if (action === 'status' || action === 'read') opts.timeout = 20000;
      const { data, error } = await SB.functions.invoke('control', opts);
      if (!error) result = data;
      else {
        httpStatus = error.context?.status;
        try { code = (await error.context.json()).code; } catch { /* offline */ }
      }
    }
    valid();
    if (result && !result.error) return result;
    const errors = {
      unauthenticated: denied, account_changed: denied,
      mfa_required: 'Complete two-step verification, then try again.',
      too_many_links: 'Unlink an unused inbox before adding another.',
      not_found: 'This link is no longer available. Refresh Relay.',
      disconnected: 'Reconnect this inbox in the other app first.',
      busy: 'A message is already waiting. Refresh the inbox.',
      conflict: 'This message changed. Refresh the inbox before trying again.',
      invalid: action === 'create' && fields.provider === 'grok'
        ? 'Grok inboxes are unavailable on this server. Try again later.'
        : 'Check the inbox name or message and try again.',
    };
    const failure = Error(errors[code] || (fields.ticket ? 'This connection request could not be verified. Start again in the other app.' : 'Relay could not reach the inbox. Check your connection and try again.'));
    failure.transient = !errors[code] && (!httpStatus || httpStatus === 408 || httpStatus === 429 || httpStatus >= 500);
    throw failure;
  }

  let session = null;
  function destroy() {
    session?.abort();
    session = null;
  }

  function render(el, params) {
    let uid = Control.owner();
    function start() {
      destroy();
      session = new AbortController();
      mount(el, params, session.signal);
    }
    State.onScoped('user', () => {
      if (uid !== Control.owner()) { uid = Control.owner(); start(); }
    });
    start();
  }

  function mount(el, { id, ticket }, signal) {
    let link, timer, wakeReply, sending = false, busy = false, cursor = null;
    let draft = Control.selection()?.text || '', origin = Control.selection()?.chatId;
    let requestId = null, previous = '', responses = [], displayedMessages = [];
    const live = () => !signal.aborted;
    const desk = Control.desktop();
    // At the empty list, opening a provider keeps the same hash. A link
    // to that hash cannot take the user back to the list.
    const back = Utils.icon('arrow-left') + 'All connections';
    const home = id || ticket
      ? `<a class="ctrl-back" href="#/control">${back}</a>`
      : `<button type="button" class="ctrl-back" data-ctrl="choose">${back}</button>`;
    const q = selector => el.querySelector(selector);
    const page = (html, focus) => {
      if (!live()) return;
      clearTimeout(timer);
      wakeReply = null;
      el.innerHTML = `<section class="control-view">${html}<p role="alert" class="ctrl-error"></p></section>`;
      if (focus) q(focus)?.focus();
    };
    const error = message => {
      if (live() && q('.ctrl-error')) q('.ctrl-error').textContent = message;
    };
    const signIn = '<p>Sign in to LaForge to use a shared inbox.</p>' + btn('signin', 'Sign in', true);
    const confirm = options => Confirm.ask({ ...options, signal });
    const selected = () => draft ? `<div class="ctrl-note">A reply from NICE is ready to review. No files or other messages will be included. ${btn('clear', 'Discard selection')}</div>` : '';
    const name = p => names[p];
    const instructions = 'Use the LaForge connector to fetch my waiting message with control_fetch. If there is a message, send only your answer back with control_reply using the same messageId. Keep other chats and files private.';
    const setup = p => {
      const help = {
        grok: 'Choose Add a custom connector and paste the URL.',
        claude: 'Choose Add custom connector and paste the URL.',
        chatgpt: 'Add a custom MCP server, paste the URL and choose OAuth.',
      };
      return `<div class="ctrl-note ctrl-setup">
        <ol>
          <li><div class="ctrl-address"><b>Copy the server URL</b><code>${endpoint.replaceAll('/', '/<wbr>')}/mcp</code></div>
            ${btn('copy', 'Copy URL', false, 'copy')}</li>
          <li><div><b>Add LaForge to ${name(p)}</b>${help[p]}</div>
            ${openProvider(p, settings[p])}</li>
          <li><div><b>Approve in LaForge</b>In the pop-up, choose inbox ${esc(link.id.slice(0,8))} and select Allow access.</div>
            ${btn('check', 'Check status', false, 'refresh')}</li>
        </ol>
        <div class="ctrl-check-result" role="status"></div>
        ${disclosure('setup details', `
          ${p === 'grok'
            ? '<p>You can also choose New Connector → Custom. In Add MCP Server, name it LaForge, leave headers blank and use OAuth with PKCE. If Grok asks for a client ID, enter <code>laforge-control-grok</code>. Leave the client secret blank.</p>'
            : '<p>Name the connector LaForge. Use OAuth with automatic registration.' + (p === 'chatgpt' ? ' Create it as a plugin.' : '') + '</p>'}
          <p>Connector access depends on your ${name(p)} plan and workspace settings. Any chat using this connector can fetch the text you share with this inbox. Your files and other chats stay private.</p>`)}
      </div>`;
    };

    function choose() {
      const links = Control.links();
      page(`${id === 'new' ? home : ''}
        <h2>${id === 'new' ? 'Add a connection' : draft ? 'Where should this go?' : 'Connections'}</h2>
        ${selected()}
        ${!id && links.length ? `<div class="ctrl-list">${links.map((l, i) =>
          row('open-' + i, l.provider, l.title, name(l.provider) + (l.thread ? ' · This window' : ' · Inbox ' + l.id.slice(0,8)),
            l.thread || l.connected ? 'Open' : 'Set up', l.thread ? '' : status(l.connected))).join('')}</div>
        <div class="ctrl-actions">${btn('reload', 'Refresh', false, 'refresh')}${btn('new', 'Add a connection', true, 'plus')}</div>` :
        `<p>Choose where to send a message. You’ll review the text before sharing it.</p>
        <div class="ctrl-list">${inboxes.map(p => row(p, p, name(p), 'Shared inbox', 'Connect')).join('')}${desk ? row('codex', 'codex', 'Codex', 'Local conversation', 'Choose thread') : ''}</div>
        ${desk ? '' : '<small>Direct Codex threads are available in the desktop app.</small>'}
        ${!id && Control.owner() ? btn('reload', 'Refresh') : ''}`}`);
      // Resolve the exact row shown even if a later refresh changes order.
      q('.control-view').querySelectorAll('[data-ctrl^="open-"]').forEach((b, i) => { b.dataset.link = links[i].id; });
    }

    function create(p) {
      page(`${home}<h2>${icon(p)} ${name(p)}</h2>
        <p>This inbox holds only the messages you share. Any conversation authorized to use this connector can fetch them. You choose the conversation in ${name(p)}.</p>
        ${Control.owner() ? `<form class="ctrl-card"><label for="ctrl-title">Inbox name</label>
          <input id="ctrl-title" type="text" placeholder="Game design" maxlength="80" autocomplete="off" required>
          <small>Messages are kept for up to 30 days, with up to 100 per inbox. Unlinking deletes the inbox and revokes access.</small>
          <div class="ctrl-actions">${btn('choose','Back')}<button class="btn btn-sm btn-primary" type="submit" data-provider="${p}">Create inbox</button></div></form>` : signIn}`, '#ctrl-title');
    }

    async function consent() {
      if (!Control.owner()) { page('<h2>Connect an inbox</h2>' + signIn); return; }
      if (!/^[a-zA-Z0-9_-]{43}$/.test(ticket)) throw Error('Invalid connection request.');
      const { provider } = await call('authorization', { ticket });
      if (!live()) return;
      if (!Object.hasOwn(callbacks, provider)) throw Error('Unknown provider.');
      await Control.refresh();
      if (!live()) return;
      const links = Control.links().filter(l => l.provider === provider);
      page(`<h2>${icon(provider)} Connect ${name(provider)}?</h2>
        <p>Allow ${name(provider)} to fetch waiting text and return a reply in one inbox. Any chat using this connector could retrieve the waiting message. Your other chats, files and tools stay private.</p>
        ${links.length ? `<div class="ctrl-card"><label for="ctrl-pick">Choose the inbox you created</label>
        <select id="ctrl-pick"><option value="">Select an inbox</option>${links.map((l,i) => `<option value="${i}">${esc(l.title)} · ${esc(l.id.slice(0,8))}${l.connected ? ' · Replace connection' : ''}</option>`).join('')}</select>
        <small>Replacing a connection cancels its waiting message. You can unlink this inbox in Relay.</small></div>` :
        '<p>Create an inbox in Relay first, then restart this connection from the other app.</p>'}
        <div class="ctrl-actions">${btn('deny','Decline')}${links.length ? btn('approve','Allow access',true) : home}</div>`);
      if (links.length) {
        const ok = q('[data-ctrl="approve"]');
        ok.disabled = true;
        q('#ctrl-pick').onchange = e => {
          const chosen = links[e.target.value];
          ok.disabled = !chosen;
          ok.dataset.link = chosen?.id || '';
        };
      }
      q('.control-view').dataset.provider = provider;
    }

    async function decide(action, linkId) {
      const p = q('.control-view').dataset.provider;
      if (action === 'approve' && !linkId) return;
      const { redirect } = await call(action, { ticket, linkId });
      if (!live()) return;
      const target = new URL(redirect);
      if (target.origin + target.pathname !== callbacks[p] || target.username || target.password || target.hash ||
          target.searchParams.get('iss') !== Control.endpoint) throw Error('Invalid provider callback. Return to the provider to reconnect.');
      location.replace(target.href);
    }

    async function listThreads(more) {
      const { threads, nextCursor } = await desk.list(more ? cursor : null);
      if (!live()) return;
      cursor = nextCursor;
      if (!more) page(`${home}<h2>Choose a Codex thread</h2><p>Experimental · Recent messages stay on this computer unless you share them. Choose an idle thread. Sending a turn may use your Codex quota.</p>
        <div class="ctrl-list" id="ctrl-threads"></div><div class="ctrl-actions">${btn('more','Load more')}${btn('close','Disconnect all Codex threads')}</div>`);
      const list = q('#ctrl-threads');
      for (const t of threads) {
        list.insertAdjacentHTML('beforeend', row('thread','codex',t.title || 'Codex thread',t.id.slice(0,8)));
        list.lastElementChild.thread = t;
      }
      q('[data-ctrl="more"]').hidden = !cursor;
      if (!list.childElementCount && !cursor) list.textContent = 'No saved Codex threads on this computer.';
    }

    function paint(messages) {
      const local = !!link.thread, provider = name(link.provider);
      displayedMessages = messages;
      const pending = !local && messages.find(m => ['pending','fetched'].includes(m.status));
      const connected = local || link.connected;
      responses = [];
      function answer(text, messageId) {
        const chat = messageId ? Control.source(link.id, messageId) : origin;
        const i = responses.push({ text, chat }) - 1;
        return `<div class="ctrl-answer"><b>${provider}</b><p dir="auto">${esc(text)}</p>${btn('draft-' + i,'Use in NICE draft')}</div>`;
      }
      const prompt = text => `<div class="ctrl-question"><b>${local ? 'You' : 'Shared from NICE'}</b><p dir="auto">${esc(text)}</p></div>`;
      const log = messages.map(m => local ? (m.role === 'user' ? prompt(m.text) : answer(m.text)) :
        m.status === 'cancelled' ? '<small>Cancelled</small>' : prompt(m.text) + (m.reply ? answer(m.reply,m.id) : '')).join('');
      page(`<div class="ctrl-nav">${home}<div>${connected ? btn('reload','Refresh',false,'refresh') : ''}${btn('unlink','Unlink')}</div></div>
        <div class="ctrl-head">${icon(link.provider)}<div><h2>${esc(link.title)}</h2>
          <div class="ctrl-meta">${provider} · ${local ? 'Local thread · Read-only workspace' : 'Inbox ' + esc(link.id.slice(0,8)) + status(connected)}</div></div>
        </div>
        ${connected ? '' : setup(link.provider)}
        ${log ? `<div class="ctrl-log" tabindex="0" aria-label="Recent messages">${log}</div>` : ''}
        ${pending ? `<div class="ctrl-note"><p role="status">${pending.status === 'pending' ? 'Waiting for ' + provider + ' to fetch your message.' : provider + ' fetched your message. Waiting for a reply.'}<span class="ctrl-retry"></span></p>
          ${pending.status === 'pending' ? `<p>Copy the prompt, open a ${provider} chat and enable LaForge. Paste the prompt there to request a reply.</p>
            ${disclosure('prompt', `<p>${esc(instructions)}</p>`)}` : ''}
          <div class="ctrl-actions ctrl-prompt-actions">
            ${pending.status === 'pending' ? btn('instructions','Copy prompt',false,'copy') : ''}
            ${openProvider(link.provider, new URL(settings[link.provider]).origin)}
            ${btn('cancel', 'Cancel message')}</div></div>` : connected ? `
        <div class="ctrl-card">
          <label for="ctrl-text">${origin && Control.selection() ? 'Selected text from NICE' : 'Message for ' + provider}</label>
          <textarea rows="3" id="ctrl-text" maxlength="8000" dir="auto" placeholder="Ask ${provider} a question…"></textarea>
          <small>${local ? 'Sending adds a turn to this Codex thread and may use your quota.' : 'Any chat using this connector can fetch this text. Files and chat history stay private.'}</small>
          <div class="ctrl-actions">${btn('review','Review message',true)}</div>
        </div>` : ''}`);
      const logEl = q('.ctrl-log');
      if (logEl) logEl.scrollTop = logEl.scrollHeight;
      if (pending) {
        q('[data-ctrl="cancel"]').dataset.message = pending.id;
        watchReply(pending);
      }
      if (q('#ctrl-text')) {
        q('#ctrl-text').value = draft;
        if (draft.length > 8000) error('This reply is longer than 8,000 characters. Select a shorter excerpt before sharing.');
        q('#ctrl-text').oninput = e => { draft = e.target.value; if (draft.length <= 8000) error(''); };
      }
    }

    // One watcher per rendered waiting message. A repaint or account change
    // invalidates even a response already on its way back from the server.
    function watchReply(pending) {
      const retry = q('.ctrl-retry');
      const current = () => live() && wakeReply === wake;
      const canCheck = () => !document.hidden || window.NiceDesktop?.isDesktop;
      let checking = false, delay = 5000;
      function schedule(ms) {
        clearTimeout(timer);
        timer = setTimeout(check, ms);
      }
      function wake() {
        if (checking || !canCheck()) return;
        delay = 5000;
        // Focus and visibility events can arrive together in either order.
        schedule(50);
      }
      async function check() {
        if (!current() || checking) return;
        // Hidden browser tabs resume on visibilitychange. A desktop inbox
        // can still receive its reply while another app is in front.
        if (!canCheck()) return;
        if (busy) return schedule(1000);
        checking = true;
        try {
          const { status } = await call('status', { linkId:id, messageId:pending.id });
          if (!current() || busy) return;
          if (status === pending.status) retry.textContent = '';
          else {
            const { messages } = await call('read', { linkId:id });
            if (current() && !busy) paint(messages);
          }
        } catch (err) {
          if (!current() || busy) return;
          if (err.transient) retry.textContent = ' Retrying automatically…';
          else {
            retry.textContent = '';
            wakeReply = null;
            error(err.message);
          }
        } finally {
          checking = false;
          if (current()) {
            schedule(busy ? 1000 : delay);
            delay = Math.min(delay * 1.5, 30000);
          }
        }
      }
      wakeReply = wake;
      schedule(delay);
    }

    async function load(checkButton) {
      if (ticket) return consent();
      if (id === 'new') { choose(); return; }
      // A setup check can finish while the user is confirming an unlink.
      // Only update the same setup screen when no user action is underway.
      const current = () => live() && (!checkButton || (!busy && checkButton === q('[data-ctrl="check"]')));
      let offline = false;
      if (!id?.startsWith('local-')) {
        try { await Control.refresh(); }
        catch (err) { if (checkButton) throw err; offline = true; }
      }
      if (!current()) return;
      if (!id) { choose(); if (offline) error('Inboxes could not load. Try Refresh.'); return; }
      link = Control.links().find(l => l.id === id);
      if (!link) {
        page(home + '<h2>Connection unavailable</h2>' + (!Control.owner() && !id.startsWith('local-') ? signIn : '<p>Refresh Relay or choose the thread again.</p>'));
        return;
      }
      if (checkButton && !link.connected) {
        return 'Still waiting. Select Allow access in the LaForge pop-up to finish setup.';
      }
      let messages;
      if (link.thread) {
        try { messages = await desk.read(link.thread); }
        catch (e) {
          if (live()) page(home + '<h2>Thread unavailable</h2><div class="ctrl-actions">' + btn('unlink','Unlink') + btn('reload','Try again') + '</div>');
          throw e;
        }
      } else messages = (await call('read',{linkId:id})).messages;
      if (current()) paint(messages);
    }

    async function checkStatus(button) {
      if (!live() || busy || button.disabled) return;
      error('');
      const result = q('.ctrl-check-result');
      button.disabled = true;
      result.textContent = 'Checking connection…';
      try { result.textContent = await load(button) || ''; }
      catch (e) {
        result.textContent = '';
        if (live() && !busy && button.isConnected) error(e.message);
      } finally { button.disabled = false; }
    }

    async function send() {
      const text = q('#ctrl-text').value;
      if (!text.trim() || text.length > 8000) throw Error('Enter between 1 and 8,000 characters.');
      const local = !!link.thread;
      if (!await confirm({ title: local ? 'Continue this Codex thread?' : 'Share with ' + name(link.provider) + '?',
        message: link.title + '\n\n' + text, confirm: local ? 'Continue' : 'Share text' }) || !live()) return;
      const card = q('.ctrl-card');
      if (local) {
        sending = true;
        card.innerHTML = '<p role="status">Waiting for Codex…</p>' + btn('stop','Stop');
        try {
          const response = await desk.send(link.thread, text);
          if (!live()) return;
          draft = ''; Control.clear();
          // A minimized window can't start another Codex read. The completed
          // turn already gives us both messages, even for repeated answers.
          // Keep the same recent-message limit as the desktop thread reader.
          paint([...displayedMessages, { role:'user', text }, { role:'assistant', text:response.text }].slice(-20));
        } catch (e) {
          if (live()) {
            card.innerHTML = '<p>Check the thread before sending again.</p>' + btn('reload','Refresh thread');
            throw e;
          }
        } finally { sending = false; }
      } else {
        if (previous !== text) { previous = text; requestId = crypto.randomUUID(); }
        const result = await call('send', { linkId:id, text, requestId });
        if (!live()) return;
        Control.remember(id, result.message.id, origin);
        draft = ''; previous = ''; Control.clear();
        // The send response is authoritative. Keep the prompt usable even if
        // the network stalls, and retain the inbox's last 100 exchanges.
        const previousMessages = displayedMessages.filter(m => m.id !== result.message.id);
        paint([...previousMessages, result.message].slice(-100));
      }
    }

    async function action(key, b) {
      if (key === 'signin') return AuthModal.open('Sign in to use Relay', {show:true});
      if (key === 'clear') { draft = ''; origin = null; Control.clear(); return choose(); }
      if (key === 'choose') return choose();
      if (key === 'new') return go('new');
      if (key === 'reload') return load();
      if (key === 'copy' || key === 'instructions') {
        try { await navigator.clipboard.writeText(key === 'copy' ? endpoint + '/mcp' : instructions); }
        catch { throw Error(key === 'copy' ? 'Select the server URL and copy it manually.' : 'Choose Show prompt and copy the text manually.'); }
        b.innerHTML = Utils.icon('check') + 'Copied';
        clearTimeout(b.copyTimer);
        b.copyTimer = setTimeout(() => {
          if (live() && b.isConnected) b.innerHTML = Utils.icon('copy') + (key === 'copy' ? 'Copy URL' : 'Copy prompt');
        }, 2000);
        return;
      }
      if (key === 'approve' || key === 'deny') return decide(key, b.dataset.link);
      if (inboxes.includes(key)) return create(key);
      if (key === 'codex' || key === 'more') return listThreads(key === 'more');
      if (key === 'close') { await Control.closeLocal(); if (live()) choose(); return; }
      if (key === 'thread') return go(Control.linkLocal(b.thread).id);
      if (key.startsWith('open-')) return go(b.dataset.link);
      if (key.startsWith('draft-')) {
        const answer = responses[Number(key.slice(6))];
        if (answer && !NiceChatView.draftFromControl(answer.chat,name(link.provider),answer.text)) error('A NICE draft already exists. Send or clear it first.');
        return;
      }
      if (key === 'review') return send();
      if (key === 'unlink') {
        if (!await confirm({ title: 'Unlink ' + link.title + '?', message: link.thread ? 'Close local Codex access. The original thread will remain in Codex.' :
          'Delete this inbox and its messages and revoke the connector’s access. The other app may retain text it already fetched.', danger: true, confirm: 'Unlink' }) || !live()) return;
        if (!link.thread) await call('unlink',{linkId:id});
        if (live()) { Control.forget(link); Control.clear(); go(); }
      }
      if (key === 'cancel') {
        if (!await confirm({title:'Cancel this message?',message:'The other chat may already have read it. No further reply will be accepted.', confirm:'Cancel message',cancel:'Keep waiting'}) || !live()) return;
        await call('cancel',{linkId:id,messageId:b.dataset.message});
        if (live()) await load();
      }
    }

    async function run(fn) {
      if (busy || !live()) return;
      busy = true;
      error('');
      try { await fn(); }
      catch (e) {
        if (live()) {
          if (q('[data-loading]')) page(home + '<h2>Relay unavailable</h2>' + btn('reload','Try again'));
          error(e?.message || 'Could not complete that action. Try again.');
        }
      } finally { busy = false; }
    }
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-ctrl]');
      if (!b) return;
      const key = b.dataset.ctrl;
      if (key === 'stop' && sending) {
        b.disabled = true;
        desk.stop(link.thread).catch(() => error('Could not interrupt the turn. Check Codex.'));
      } else if (key === 'check') checkStatus(b);
      else run(() => action(key,b));
    }, {signal});
    el.addEventListener('submit', e => {
      e.preventDefault();
      run(async () => {
        const title = q('#ctrl-title').value.trim();
        if (!title) throw Error('Enter a name for this inbox.');
        if (/\p{Cc}/u.test(title)) throw Error('Remove control characters from the inbox name.');
        const provider = q('[data-provider]').dataset.provider;
        const { link } = await call('create', { provider, title });
        if (!link?.id || link.provider !== provider) throw Error('Could not verify the new inbox. Refresh Relay and try again.');
        if (live()) go(link.id);
      });
    }, {signal});
    const resume = () => wakeReply?.();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) resume(); }, {signal});
    window.addEventListener('pageshow', resume, {signal});
    window.addEventListener('online', resume, {signal});
    window.addEventListener('focus', () => {
      resume();
      const button = q('[data-ctrl="check"]');
      if (button) checkStatus(button);
    }, {signal});
    document.addEventListener('nice:control-codex-closed', () => {
      if (link?.thread || q('#ctrl-threads')) {
        if (!id) choose();
        else { destroy(); go(); }
      } else if (!id && q('[data-ctrl^="open-"]')) choose();
    }, {signal});
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      if (sending) desk.stop(link.thread).catch(() => {});
    }, {once:true});
    page('<p data-loading role="status">Loading Relay…</p>');
    run(load);
  }

  return { title, render, destroy };
})();
