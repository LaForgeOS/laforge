/* Product feedback is a voluntary rating, independent of chat sync.
   Prior NICE-1 contributions can only be managed or removed. */
const ConsentPrompt = (() => {
  const VERSION = 'product-v1';
  const outcomes = { unknown: 'Skip', yes: 'Yes', partly: 'Partly', no: 'No' };
  const reasons = { '': 'Skip', accuracy: 'Accuracy', instructions: 'Following instructions', clarity: 'Clarity', other: 'Other' };
  const errors = {
    product_auth_required: 'Sign in again to manage feedback.',
    product_version_changed: 'Update LaForge to manage feedback.',
    product_limit_reached: 'You have 100 ratings. Delete one in Settings before sending another.',
    product_invalid_payload: 'Check your selections and try again.',
    product_id_conflict: 'Check your previous rating in Settings before trying again.',
    nice1_auth_required: 'Sign in again to manage previous contributions.',
    nice1_version_changed: 'Update LaForge to manage previous contributions.',
  };
  const current = id => !!id && State.get('user')?.id === id && !State.get('user')?.is_anonymous;
  const ratingLabel = rating => rating === 'up' ? 'Helpful' : 'Unhelpful';
  const esc = text => Utils.esc(String(text));
  const options = values => Object.entries(values).map(([key, label]) => '<option value="' + key + '">' + label + '</option>').join('');
  let active = null;

  async function call(id, action, payload, legacy) {
    if (!current(id) || !SB.client) throw new Error('product_auth_required');
    const version = legacy ? 'nice1-v1' : VERSION;
    const actions = legacy ? ['status', 'delete', 'disable'] : ['status', 'submit', 'delete', 'clear'];
    if (!actions.includes(action)) throw new Error('product_invalid_payload');
    const request = SB.client.rpc(legacy ? 'nice1_feedback' : 'product_feedback', {
      p_user_id: id, p_action: action, p_version: version, p_payload: payload,
    });
    const { data, error } = await (request.abortSignal && typeof AbortSignal.timeout === 'function'
      ? request.abortSignal(AbortSignal.timeout(20000)) : request);
    if (error) throw error;
    if (!current(id) || data?.version !== version || !Array.isArray(data.items) ||
        (legacy && (data.paused !== true || data.enabled !== false || typeof data.has_consent !== 'boolean'))) {
      throw new Error(legacy ? 'nice1_version_changed' : 'product_version_changed');
    }
    return data;
  }

  // A native dialog confines keyboard focus and handles Escape. Discard the
  // draft on navigation, sign-out, or an account change, even mid-request.
  function panel(userId, trigger, legacy = false) {
    if (!current(userId) || active) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'nice1-dialog';
    dialog.setAttribute('aria-labelledby', 'nice1-title');
    document.body.appendChild(dialog);
    active = dialog;
    const valid = () => active === dialog && current(userId);
    const find = selector => dialog.querySelector(selector);
    const changed = () => { if (!current(userId)) close(); };
    function close() {
      if (active !== dialog) return;
      active = null;
      State.off('user', changed);
      window.removeEventListener('hashchange', close);
      window.removeEventListener('pagehide', close);
      dialog.close();
      dialog.remove();
      if (trigger?.isConnected && current(userId)) {
        const target = trigger.closest('[hidden]') ? trigger.closest('section')?.querySelector('h3') : trigger;
        target?.focus({ preventScroll: true });
      }
    }
    State.on('user', changed);
    window.addEventListener('hashchange', close);
    window.addEventListener('pagehide', close);
    dialog.addEventListener('cancel', e => {
      e.preventDefault();
      if (!find('.nice1-back')?.disabled) close();
    });
    dialog.addEventListener('close', close);
    dialog.addEventListener('keydown', event => event.stopPropagation());

    function show(title, content, primary, next, secondary = 'Cancel', back = close) {
      if (!valid()) return;
      dialog.innerHTML = '<h2 tabindex="-1" id="nice1-title">' + title + '</h2>' + content +
        '<p role="alert" class="nice1-error"></p><div class="nice1-actions">' +
        (secondary ? '<button type="button" class="btn nice1-back">' + secondary + '</button>' : '') +
        (primary ? '<button type="button" class="btn btn-primary nice1-next">' + primary + '</button>' : '') + '</div>';
      find('.nice1-back')?.addEventListener('click', back);
      find('.nice1-next')?.addEventListener('click', next);
      if (!dialog.open) dialog.showModal();
      find('h2').focus();
      dialog.scrollTop = 0;
    }
    async function request(action, payload, done) {
      if (!valid() || dialog.hasAttribute('aria-busy')) return;
      const buttons = dialog.querySelectorAll(action === 'status' ? '.nice1-next' : '.nice1-actions button');
      buttons.forEach(button => { button.disabled = true; });
      dialog.setAttribute('aria-busy', 'true');
      find('.nice1-error').textContent = '';
      try {
        const state = await call(userId, action, payload, legacy);
        if (valid()) done(state);
      } catch (err) {
        if (valid()) {
          find('.nice1-error').textContent = Object.hasOwn(errors, err?.message) ? errors[err.message] :
            'Couldn’t confirm with LaForge. Check your connection and try again.';
        }
      } finally {
        dialog.removeAttribute('aria-busy');
        buttons.forEach(button => { button.disabled = false; });
      }
    }
    return { close, show, request, find };
  }

  function mount(section, id) {
    if (!section) return;
    if (!current(id)) { section.hidden = true; return; }
    const live = () => section.isConnected && current(id);

    // Keep both lists independent, including when one service is unavailable.
    function receipts(legacy) {
      const prefix = legacy ? '#nice1-' : '#product-';
      const status = section.querySelector(prefix + 'status');
      const row = status.closest('.settings-row');
      const manage = section.querySelector(prefix + 'manage');
      const clear = section.querySelector(legacy ? '#nice1-withdraw' : '#product-clear');
      const noun = legacy ? 'contribution' : 'rating';
      const title = 'Manage ' + noun + 's';
      let loaded = false;

      function paint(data) {
        if (!live()) return;
        loaded = true;
        const n = data.items.length;
        row.hidden = legacy && !n && !data.has_consent;
        status.textContent = n ? n + ' ' + noun + (n === 1 ? '' : 's') : legacy ? 'No contributions' : 'No ratings yet';
        manage.textContent = title;
        manage.hidden = !n;
        clear.hidden = legacy ? !data.has_consent : !n;
      }
      async function load() {
        manage.hidden = true;
        try { paint(await call(id, 'status', {}, legacy)); }
        catch {
          if (!live()) return;
          row.hidden = false;
          status.textContent = 'Couldn’t load your ' + noun + 's.';
          manage.textContent = 'Retry';
          manage.hidden = false;
        }
      }
      clear.addEventListener('click', () => {
        if (!live() || !loaded || clear.hidden) return;
        const ui = panel(id, clear, legacy);
        if (!ui) return;
        ui.show(legacy ? 'Withdraw consent?' : 'Delete all ratings?', legacy
          ? '<p>This withdraws your previous consent and deletes all your NICE-1 contributions, including examples. Your product ratings and chats stay the same. This can’t undo completed training.</p>'
          : '<p>This permanently deletes your product ratings. Your chats stay the same.</p>',
        legacy ? 'Withdraw and delete' : 'Delete all ratings', () => ui.request(legacy ? 'disable' : 'clear', {}, data => {
          if (data.items.length || data.has_consent) throw new Error();
          paint(data);
          ui.close();
        }));
      });
      manage.addEventListener('click', () => {
        if (!live()) return;
        if (!loaded) return load();
        const ui = panel(id, manage, legacy);
        if (!ui) return;
        function list(data) {
          paint(data);
          if (!data.items.length) {
            ui.show(title, '<p>No ' + noun + 's saved.</p>', 'Done', ui.close, null);
            return;
          }
          const labels = data.items.map(item => ratingLabel(item.rating) +
            (legacy && item.example ? ' with example' : '') + ' · ' + new Date(item.created_at).toLocaleString());
          ui.show(title, '<p>Deleting a ' + noun + ' leaves your chats unchanged.</p><ul>' +
            labels.map(label => '<li><span>' + esc(label) + '</span><button class="btn btn-sm">Delete</button></li>').join('') +
            '</ul>', 'Done', ui.close, null);
          ui.find('ul').querySelectorAll('button').forEach((button, i) => {
            button.setAttribute('aria-label', 'Delete ' + labels[i]);
            button.onclick = () => ui.show('Delete ' + noun + '?', '<p>' + esc(labels[i]) + '</p>' +
              (legacy ? '<p>This also deletes any example you sent with it. This can’t undo completed training.</p>' : ''),
              'Delete ' + noun, () => ui.request('delete', { id: data.items[i].id }, list), 'Cancel', () => list(data));
          });
        }
        ui.show(title, '<p>Checking saved ' + noun + 's…</p>');
        ui.request('status', {}, list);
      });
      load();
    }
    receipts(false);
    receipts(true);
  }

  function feedback({ userId, rating }, trigger) {
    if (!['up', 'down'].includes(rating) || !window.crypto?.randomUUID) return;
    const ui = panel(userId, trigger);
    if (!ui) return;
    const id = window.crypto.randomUUID();
    const label = ratingLabel(rating);
    function edit(outcome = 'unknown', reason = '') {
      ui.show(label + ' reply', '<p>Help improve LaForge with a product rating. Both questions are optional.</p>' +
        '<label>Did this solve your task?<select id="nice1-outcome">' + options(outcomes) + '</select></label>' +
        '<label>What stood out?<select id="nice1-reason">' + options(reasons) + '</select></label>',
        'Review feedback', review);
      ui.find('#nice1-outcome').value = outcome;
      ui.find('#nice1-reason').value = reason;
    }
    function review() {
      const outcome = ui.find('#nice1-outcome').value;
      const reason = ui.find('#nice1-reason').value;
      if (!Object.hasOwn(outcomes, outcome) || !Object.hasOwn(reasons, reason)) {
        ui.find('.nice1-error').textContent = errors.product_invalid_payload;
        return;
      }
      const payload = { id, rating, outcome };
      if (reason) payload.reason = reason;
      ui.show('Review feedback', '<dl><dt>Rating</dt><dd>' + label + '</dd>' +
        (outcome !== 'unknown' ? '<dt>Task solved</dt><dd>' + outcomes[outcome] + '</dd>' : '') +
        (reason ? '<dt>Reason</dt><dd>' + reasons[reason] + '</dd>' : '') +
        '</dl><p>No chat text is included. We use ratings only to improve LaForge, never for model training.</p>' +
        '<p>We save your selections and the time sent with your account until you delete them in Settings.</p>',
        'Send feedback', () => ui.request('submit', payload, state => {
          if (!state.items.some(item => item.id === id)) throw new Error();
          ui.show('Feedback sent', '<p>Thank you. You can remove this rating in Settings → Privacy &amp; data.</p>', 'Done', ui.close, null);
        }), 'Back', () => edit(outcome, reason));
    }
    edit();
  }

  return { VERSION, mount, feedback };
})();
