// Only link metadata belongs in the sidebar. Keep the selected reply and
// the mapping to local Codex threads in this window, outside chat sync.
const Control = (() => {
  const names = { claude: 'Claude', chatgpt: 'ChatGPT', grok: 'Grok', codex: 'Codex' };
  const inboxes = ['claude', 'chatgpt', 'grok'];
  function mark(provider) {
    const glyph = provider === 'codex' ? Utils.icon('code', 'ctrl-logo')
      : provider === 'grok' ? 'xAI'
      : `<svg class="ctrl-logo"><use href="#icon-brand-${provider === 'claude' ? 'anthropic' : 'openai'}"/></svg>`;
    return `<span aria-hidden="true" class="ctrl-mark ctrl-${provider}">${glyph}</span>`;
  }
  const endpoint = 'https://api.laforgeos.com/functions/v1/control';
  const owner = () => State.get('user')?.id || null;
  const desktop = () => window.NiceDesktop?.codex;
  let account, generation = 0, request = null, cloud = [], local = [], selection = null;
  // Link a returned message back to its source NICE draft for this window.
  // This map contains opaque IDs only. Chat IDs never go to the inbox API.
  const origins = new Map();
  const changed = () => document.dispatchEvent(new Event('nice:control-links'));

  function init() {
    account = owner();
    desktop()?.onClose?.(() => {
      local = [];
      changed();
      if (/^#\/control(?:\/|$)/.test(location.hash)) {
        document.dispatchEvent(new Event('nice:control-codex-closed'));
      }
    });
    State.on('user', () => {
      if (account === owner()) return;
      desktop()?.close().catch(() => {});
      account = owner();
      generation++;
      origins.clear();
      cloud = []; local = []; selection = request = null;
      changed();
    });
    window.addEventListener('hashchange', () => {
      if (!/^#\/control(?:\/|$)/.test(location.hash)) selection = null;
    });
  }

  function refresh() {
    if (!owner()) return Promise.resolve();
    if (request) return request;
    const start = generation;
    const pending = SB.functions.invoke('control', { body: { action: 'list', owner: owner() } }).then(({ data, error }) => {
      if (start !== generation || request !== pending) return;
      if (error || !Array.isArray(data?.links)) throw Error('Could not load inboxes. Refresh to try again.');
      cloud = data.links.filter(l => inboxes.includes(l.provider));
      changed();
    }).finally(() => { if (request === pending) request = null; });
    request = pending;
    return pending;
  }

  function linkLocal(thread) {
    let link = local.find(l => l.thread === thread.id);
    if (!link) {
      link = { id: 'local-' + crypto.randomUUID(), thread: thread.id, title: thread.title || 'Codex thread', provider: 'codex' };
      local.push(link);
      changed();
    }
    return link;
  }

  function forget(link) {
    origins.delete(link.id);
    if (link.thread) {
      local = local.filter(l => l !== link);
      desktop()?.close(link.thread).catch(() => {});
    } else {
      cloud = cloud.filter(l => l.id !== link.id);
      request = null;
    }
    changed();
  }

  function share(chatId, id) {
    const chat = ChatStore.chat(chatId);
    const message = chat && !chat.temporary && ChatStore.messages(chatId).find(m => m.id === id);
    if (!message?.text || message.role !== 'assistant' || (message.status && message.status !== 'stopped')) return;
    selection = { chatId, text: message.text };
    Router.navigate('#/control');
  }

  init();
  return {
    names, inboxes, mark, endpoint, owner, desktop, current: () => generation, refresh, share, linkLocal, forget,
    links: () => [...cloud, ...local], selection: () => selection,
    clear: () => { selection = null; },
    remember(link, message, chat) {
      if (!chat) return;
      const items = origins.get(link) || new Map();
      items.set(message, chat);
      if (items.size > 100) items.delete(items.keys().next().value);
      origins.set(link, items);
    },
    source: (link, message) => origins.get(link)?.get(message),
    closeLocal() { local = []; changed(); return desktop().close(); },
  };
})();
