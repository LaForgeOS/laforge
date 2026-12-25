/* ═══════════════════════════════════════════════════════════════════
   NICE — SharedChatView (#/shared/<data>)
   A chat someone shared by link (ChatShare): read-only, as it was when
   the link was made, signed in or not. "Continue this chat" copies it into
   the reader's own chats, where it goes on with their models.
═══════════════════════════════════════════════════════════════════ */
const SharedChatView = (() => {
  const title = 'Shared chat';
  let _el = null;
  let _chat = null;
  let _seq = 0;

  const _esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const _label = (id) => (typeof ChatImage !== 'undefined' && id === ChatImage.MODEL ? ChatImage.LABEL : typeof LLMConfig !== 'undefined' && LLMConfig.label ? LLMConfig.label(id) : id) || 'Model';
  const _md = (t) => (typeof Markdown !== 'undefined' && Markdown.render ? Markdown.render(t) : `<p>${_esc(t)}</p>`);

  function _msgHTML(m) {
    const files = m.files.length
      ? `<div class="nc-msg-files">${m.files.map(n => `<span class="nc-file"><span class="nc-file-name">${_esc(n)}</span></span>`).join('')}</div>`
      : '';
    if (m.role === 'user') return `<div class="nc-msg nc-msg-user"><span class="sr-only">They said: </span>${files}${m.text ? `<div class="nc-bubble" dir="auto">${_esc(m.text)}</div>` : ''}</div>`;
    return `<div class="nc-msg nc-msg-assistant"><div class="nc-who">${_esc(m.model ? _label(m.model) : 'Model')}</div><div class="nc-md" dir="auto">${_md(m.text)}</div></div>`;
  }

  function _paint() {
    if (!_el) return;
    if (!_chat) {
      _el.innerHTML = `<div class="app-empty"><h2>This link doesn't open a chat</h2><p>It may have been cut short when it was copied. Ask for the link again.</p><div class="app-empty-acts"><a href="#/" class="btn btn-sm">New chat</a></div></div>`;
      return;
    }
    const files = _chat.messages.some(m => m.files.length);
    _el.innerHTML = `<div class="nc nc-shared">
      <header class="nc-head">
        <div class="nc-head-name"><h1 class="nc-title">${_esc(_chat.title || 'Shared chat')}</h1></div>
        <div class="nc-head-acts"><button type="button" class="btn btn-sm btn-primary" data-act="continue">Continue this chat</button></div>
      </header>
      <div class="nc-thread" id="nc-thread" role="log" aria-label="Shared conversation">
        <div class="nc-thread-inner">
          <p class="nc-shared-note">A copy of a chat shared from La Forge, as it was when the link was made.${files ? ' Files show by name only.' : ''}</p>
          ${_chat.messages.map(_msgHTML).join('')}
        </div>
      </div>
    </div>`;
  }

  /** Copies the shared chat into the reader's own chats and opens it. */
  function _continue() {
    // Once: the button is still there while the page changes.
    const chat = _chat;
    _chat = null;
    if (!chat) return null;
    const c = ChatStore.createChat({ title: chat.title || '' });
    for (const m of chat.messages) ChatStore.addMessage(c.id, { role: m.role, text: m.text, model: m.model, files: m.files.map(name => ({ name })) });
    Router.navigate('#/chat/' + encodeURIComponent(c.id));
    return c;
  }

  function _onClick(e) {
    const btn = e.target.closest('[data-act="continue"]');
    if (btn && _el && _el.contains(btn)) _continue();
  }

  function render(el, params) {
    _el = el;
    _chat = null;
    el.addEventListener('click', _onClick);
    el.innerHTML = '<div class="nc"></div>';
    const seq = ++_seq;
    return ChatShare.decode(params && params.data).then((chat) => {
      if (seq !== _seq || _el !== el) return;
      _chat = chat;
      _paint();
    });
  }

  function destroy() {
    if (_el) _el.removeEventListener('click', _onClick);
    _el = null;
    _chat = null;
    _seq++;
  }

  return { title, ownHead: true, render, destroy, _continue };
})();

if (typeof window !== 'undefined') window.SharedChatView = SharedChatView;
