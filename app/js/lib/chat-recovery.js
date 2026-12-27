/* When neither chat store can write, show what is still only in this
   window. Keep the details here, out of notification history and push. */
const ChatRecovery = (() => {
  const ID = 'chat-save-warning';
  const count = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's');
  const byId = list => new Map((list || []).map(item => [item.id, item]));
  const different = (a, b) => JSON.stringify(a) !== JSON.stringify(b);

  // Compare snapshots rather than counting save attempts. Streaming,
  // retries and edits can all write the same message more than once.
  function changes(previous, current) {
    const lines = [];
    let chats = 0, projects = 0, messages = 0;
    for (const kind of ['chats', 'projects']) {
      const before = byId(previous?.[kind]), after = byId(current[kind]);
      for (const id of new Set([...after.keys(), ...before.keys()])) {
        const a = before.get(id), b = after.get(id);
        const what = [];
        if (!b) what.push('deleted');
        else if (!a) what.push('new');
        if (kind === 'chats' && b) {
          const old = byId(previous?.messages?.[id]), now = byId(current.messages[id]);
          let added = 0, edited = 0, deleted = 0;
          for (const [mid, msg] of now) {
            if (!old.has(mid)) added++;
            else if (different(old.get(mid), msg)) edited++;
          }
          for (const mid of old.keys()) if (!now.has(mid)) deleted++;
          messages += added + edited + deleted;
          if (added) what.push(count(added, 'new message'));
          if (edited) what.push(count(edited, 'edited message'));
          if (deleted) what.push(count(deleted, 'deleted message'));
        }
        if (!what.length && !different(a, b)) continue;
        if (kind === 'chats') chats++; else projects++;
        const item = b || a;
        const name = kind === 'projects' ? item.name : item.title || (item.conductor ? 'NICE' : 'New chat');
        lines.push(name + ' — ' + (what.join(', ') || 'changed'));
      }
    }
    const summary = [chats && count(chats, 'chat'), messages && count(messages, 'message'), projects && count(projects, 'project')];
    return { label: summary.filter(Boolean).join(' · ') || 'Chat settings', lines };
  }

  function show(banners, retry, backup) {
    const bar = document.createElement('div');
    bar.id = ID;
    bar.className = 'app-banner update-banner chat-save-warning';
    bar.innerHTML = `
      <div role="alert"><strong>Not saved on this device.</strong> <span data-help></span></div>
      <details>
        <summary></summary>
        <ul></ul>
        <small>The export includes chats and projects. It leaves out temporary chats and separately stored files.</small>
      </details>
      <div class="chat-save-actions">
        <button type="button" class="btn btn-xs btn-primary" data-export>Export chats</button>
        <button type="button" class="btn btn-xs" data-retry>Retry now</button>
      </div>`;
    const help = bar.querySelector('[data-help]');
    const details = bar.querySelector('details');
    const action = bar.querySelector('[data-retry]');
    bar.querySelector('[data-export]').addEventListener('click', backup);
    action.addEventListener('click', retry);
    details.addEventListener('toggle', () => banners?.resized());
    let last = null;
    function update(previous, text, conflict, retried) {
      if (last !== text) {
        const { label, lines } = changes(previous, JSON.parse(text));
        bar.querySelector('summary').textContent = label;
        bar.querySelector('ul').replaceChildren(...lines.map(line => {
          const li = document.createElement('li');
          li.textContent = line;
          return li;
        }));
        last = text;
      }
      const hint = conflict
        ? 'Chats changed in another window. Saving paused. Export before reloading.'
        : (retried ? 'Retry failed. ' : '') + 'Closing or reloading may lose changes. Free up space and LaForge will retry automatically.';
      if (help.textContent !== hint) help.textContent = hint;
      action.hidden = conflict;
      if (!bar.isConnected) (banners ? banners.stack() : document.body).prepend(bar);
      banners?.resized();
    }
    return { update, close: () => banners ? banners.remove(ID) : bar.remove() };
  }

  return { show };
})();
