/* NICE-1 feedback. This is a new, versioned permission, independent of chat
   sync and legacy training_consent. No account cache, autosave or send queue.
   Only the review screen can submit a contribution. */
const ConsentPrompt = (() => {
  const VERSION = 'nice1-v1';
  const outcomes = { unknown: 'Skip', yes: 'Yes', partly: 'Partly', no: 'No' };
  const reasons = { '': 'Skip', accuracy: 'Accuracy', instructions: 'Following instructions', clarity: 'Clarity', other: 'Other' };
  const errors = {
    nice1_auth_required: 'Sign in again before sharing feedback.',
    nice1_version_changed: 'Update LaForge to review the latest feedback terms.',
    nice1_consent_required: 'Feedback is off. Close this window and review your preference again.',
    nice1_sensitive_content: 'Remove personal details, links and secrets, or leave out the example.',
    nice1_limit_reached: 'You have 100 contributions. Delete one in Settings before sending another.',
    nice1_invalid_payload: 'Check your example and try again.',
    nice1_id_conflict: 'Check your previous submission in Settings before trying again.',
  };
  const current = id => !!id && State.get('user')?.id === id && !State.get('user')?.is_anonymous;
  const ratingLabel = rating => rating === 'up' ? 'Helpful' : 'Unhelpful';
  const esc = text => Utils.esc(String(text));
  const options = values => Object.entries(values).map(([key, label]) => '<option value="' + key + '">' + label + '</option>').join('');
  let active = null;

  // The server authenticates the requester, checks the account, version and
  // consent in the same transaction, and returns only a receipt list.
  async function call(id, action, payload = {}) {
    if (!current(id) || !SB.client) throw new Error('nice1_auth_required');
    const request = SB.client.rpc('nice1_feedback', {
      p_user_id: id, p_action: action, p_version: VERSION, p_payload: payload,
    });
    const { data, error } = await (request.abortSignal && typeof AbortSignal.timeout === 'function'
      ? request.abortSignal(AbortSignal.timeout(20000)) : request);
    if (error) throw error;
    if (!current(id) || data?.version !== VERSION || typeof data.enabled !== 'boolean' || !Array.isArray(data.items)) {
      throw new Error('nice1_version_changed');
    }
    return data;
  }

  // A native dialog confines keyboard focus and handles Escape. Discard the
  // draft on navigation, sign-out, or an account change, even mid-request.
  function panel(userId, trigger) {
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
      if (trigger?.isConnected && current(userId)) trigger.focus({ preventScroll: true });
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
        const state = await call(userId, action, payload);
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

  function enable(ui, done) {
    ui.show('Help improve NICE-1?',
      '<p>LaForge can use feedback you send to evaluate and train NICE-1, our own AI model. Participation is optional. We save your choice, its date and the terms you accept with your account.</p>' +
      '<p>Each time, you can share a rating alone or add a question and a better answer you write. You review exactly what you send. Your other messages and the model’s reply stay out.</p>' +
      '<p>We keep feedback with your account until you delete it. Turning this off in Settings deletes all your NICE-1 contributions. Deletion can’t undo training already completed.</p>',
      'Turn on feedback', () => ui.request('enable', {}, data => {
        if (!data.enabled) throw new Error('nice1_consent_required');
        done(data);
      }));
  }

  function mount(section, id) {
    if (!section) return;
    if (!current(id)) { section.hidden = true; return; }
    const toggle = section.querySelector('#set-training-consent');
    const manage = section.querySelector('#nice1-manage');
    const status = section.querySelector('[role=status]');
    let saved;
    const live = () => section.isConnected && current(id);
    function paint(data) {
      if (!live()) return;
      saved = data;
      toggle.checked = data.enabled;
      toggle.disabled = false;
      const n = data.items.length;
      status.textContent = data.enabled ? (n ? n + (n === 1 ? ' contribution' : ' contributions') : 'On · No feedback sent yet') : 'Off';
      manage.textContent = 'Manage feedback';
      manage.hidden = !n;
    }
    async function load() {
      manage.hidden = true;
      try { paint(await call(id, 'status')); }
      catch {
        if (!live()) return;
        toggle.disabled = true;
        status.textContent = 'Couldn’t load your feedback settings.';
        manage.textContent = 'Retry';
        manage.hidden = false;
      }
    }
    toggle.addEventListener('change', () => {
      if (!live() || !saved) return;
      toggle.checked = saved.enabled;
      const ui = panel(id, toggle);
      if (!ui) return;
      const done = data => { paint(data); ui.close(); };
      if (!saved.enabled) return enable(ui, done);
      ui.show('Turn off feedback?', '<p>This deletes all NICE-1 feedback you’ve sent from this account, including examples. Your chats stay the same. Completed training can’t be undone.</p>',
        'Turn off and delete', () => ui.request('disable', {}, done));
    });
    manage.addEventListener('click', () => {
      if (!saved) return load();
      const ui = panel(id, manage);
      if (!ui) return;
      function list(data) {
        paint(data);
        if (!data.items.length) {
          ui.show('No feedback saved', '<p>There are no NICE-1 contributions on this account.</p>', 'Done', ui.close, null);
          return;
        }
        const labels = data.items.map(item => ratingLabel(item.rating) + (item.example ? ' with example' : '') + ' · ' + new Date(item.created_at).toLocaleString());
        ui.show('Manage feedback', '<p>Delete a contribution without changing the chat it came from.</p><ul>' +
          labels.map(label => '<li><span>' + esc(label) + '</span><button class="btn btn-sm">Delete</button></li>').join('') +
          '</ul>', 'Done', ui.close, null);
        ui.find('ul').querySelectorAll('button').forEach((button, i) => {
          button.setAttribute('aria-label', 'Delete ' + labels[i]);
          button.onclick = () => ui.show('Delete this contribution?', '<p>' + esc(labels[i]) + '</p><p>This removes it from NICE-1 feedback. Completed training can’t be undone.</p>',
            'Delete feedback', () => ui.request('delete', { id: data.items[i].id }, list), 'Cancel', () => list(data));
        });
      }
      ui.show('Manage feedback', '<p>Checking saved feedback…</p>');
      ui.request('status', {}, list);
    });
    load();
  }

  // Screen locally before the review so a rejected example never has to
  // leave this device. The database independently enforces its own checks.
  function sensitive(text) {
    const value = text.normalize('NFKC');
    return /[@\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]|:\/\/|www\.|\b(?:mailto|data|file):|-----BEGIN|\bBearer\s+/i.test(value) ||
      /(?:api[-_ ]?key|token|secret|password|authorization)\s*["']?\s*[:=]|\b(?:sk[-_]|pk_live_|rk_live_|gh[pousr]_|github_pat_|xox[baprs]-|sbp_|sb_secret_|cfat_|AKIA|AIza|eyJ)[\w.-]{5,}/i.test(value) ||
      /[\w=-]{32,}|(?:\d[ ()+.\-]*){7,}/.test(value);
  }

  function feedback({ userId, rating, question, model }, trigger) {
    if (!['up','down'].includes(rating) || typeof question !== 'string' ||
        !Object.hasOwn(TokenConfig.MODELS, model) || !window.crypto?.randomUUID) return;
    const ui = panel(userId, trigger);
    if (!ui) return;
    const draft = { id: window.crypto.randomUUID(), rating, model, outcome: 'unknown' };
    const modelLabel = LLMConfig.label(model) || model;
    const label = ratingLabel(rating);

    function edit() {
      ui.show(label + ' reply', '<p>Share a rating for ' + esc(modelLabel) + '. The reply itself won’t be sent.</p>' +
        '<label>Did this solve your task?<select id="nice1-outcome">' + options(outcomes) + '</select></label>' +
        '<label>What stood out?<select id="nice1-reason">' + options(reasons) + '</select></label>' +
        '<label class="nice1-check"><input type="checkbox" id="nice1-example">Add an example (optional)</label>' +
        '<div id="nice1-fields" hidden><p>Use your own words. Leave out personal details, links, secrets and other people’s work. Checks can miss sensitive text.</p>' +
        '<label>Your question<textarea id="nice1-question" maxlength="2000" rows="3" autocomplete="off" spellcheck="false"></textarea></label>' +
        '<label>Your suggested answer<textarea id="nice1-correction" maxlength="2000" rows="4" autocomplete="off" spellcheck="false"></textarea></label></div>',
        'Review feedback', review);
      ui.find('#nice1-outcome').value = draft.outcome;
      ui.find('#nice1-reason').value = draft.reason || '';
      const checkbox = ui.find('#nice1-example');
      checkbox.checked = !!draft.question;
      const fields = ui.find('#nice1-fields');
      fields.hidden = !checkbox.checked;
      const q = ui.find('#nice1-question');
      const answer = ui.find('#nice1-correction');
      q.value = draft.question || '';
      answer.value = draft.correction || '';
      checkbox.onchange = () => {
        fields.hidden = !checkbox.checked;
        if (checkbox.checked) {
          if (!q.value && question.length <= 2000 && !sensitive(question)) q.value = question;
          q.focus();
        } else {
          q.value = answer.value = '';
        }
      };
    }

    function review() {
      const out = ui.find('#nice1-outcome').value;
      const why = ui.find('#nice1-reason').value;
      const add = ui.find('#nice1-example').checked;
      const q = ui.find('#nice1-question').value.trim();
      const a = ui.find('#nice1-correction').value.trim();
      if (add && (!q || !a || sensitive(q) || sensitive(a))) {
        ui.find('.nice1-error').textContent = !q || !a ? 'Fill in both fields or leave out the example.' : errors.nice1_sensitive_content;
        return;
      }
      const payload = { id: draft.id, rating, model, outcome: out };
      if (why) payload.reason = why;
      if (add) Object.assign(payload, { question: q, correction: a });
      const rows = [
        ['Rating', label], ['Model', modelLabel], ['Task solved', out === 'unknown' ? 'Not specified' : outcomes[out]],
        ['Reason', why && reasons[why]],
        ['Question', payload.question], ['Suggested answer', payload.correction],
      ].filter(([, v]) => v);
      ui.show('Review feedback', '<dl>' + rows.map(([name, value]) => '<dt>' + name + '</dt><dd>' + esc(value) + '</dd>').join('') +
        '</dl><p>' + (add ? '' : 'No chat text is included. ') +
        'LaForge will save this with your account and the time sent to evaluate and train NICE&#8209;1. Delete it anytime in Settings.</p>',
        'Send feedback', () => ui.request('submit', payload, state => {
          if (!state.items.some(item => item.id === payload.id)) throw new Error('nice1_consent_required');
          ui.show('Feedback sent', '<p>Thank you. You can remove this contribution in Settings → Privacy &amp; data.</p>', 'Done', ui.close, null);
        }), 'Back', () => {
          if (ui.find('.nice1-next').disabled) return;
          delete draft.question;
          delete draft.correction;
          delete draft.reason;
          Object.assign(draft, payload);
          edit();
        });
    }
    ui.show('NICE-1 feedback', '<p>Checking your preference…</p>');
    ui.request('status', {}, data => data.enabled ? edit() : enable(ui, edit));
  }

  return { VERSION, mount, feedback };
})();
