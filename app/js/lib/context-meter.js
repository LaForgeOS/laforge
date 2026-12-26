/* ═══════════════════════════════════════════════════════════════════
   NICE — ContextMeter
   How full a model's context window the next message would be: the ring
   beside the NICE chat's model menu. "Used" is what the next send puts in
   the window. After a reply whose provider reported its input, that
   figure plus the reply and the new draft (estimated); before one, the
   whole conversation estimated (TokenConfig.estimateInputTokens, about
   four characters a token, a file by what it holds) and labelled as
   approximate.
   The tokens here are the model's text tokens, not LaForge's balance.
═══════════════════════════════════════════════════════════════════ */
const ContextMeter = (() => {
  const BUSY_AT = 0.8;
  const STOP_AT = 0.95;

  /** The model's context window in its own tokens, or 0 when unknown. */
  function windowFor(id) {
    if (typeof OwnKeys !== 'undefined' && OwnKeys.isOwnKey && OwnKeys.isOwnKey(id)) return 0;
    const m = typeof ModelCatalog !== 'undefined' && ModelCatalog.getById ? ModelCatalog.getById(id) : null;
    return m && Number.isFinite(m.context) && m.context > 0 ? m.context : 0;
  }

  const _est = (messages, model) => (typeof TokenConfig !== 'undefined' && TokenConfig.estimateInputTokens ? TokenConfig.estimateInputTokens(messages, model) : 0);

  /* What the next message would put in the window.
     history: the conversation as it will be sent ({ role, content });
     reported: { inputTokens, model, after } for the latest reply whose
     provider reported its input, `after` being that reply and anything
     since, as messages; draft: the new user message. A reported figure
     counts only for the model now picked (another counts differently);
     otherwise the whole conversation is estimated. left: the start of the
     conversation stays behind, for want of room. */
  function measure({ model, history = [], reported = null, draft = null, left = false }) {
    const window = windowFor(model);
    if (!window) return null;
    const exact = !!(reported && reported.inputTokens > 0 && reported.model === model);
    const rest = exact ? (reported.after || []) : history;
    const used = (exact ? reported.inputTokens : 0) + _est([...rest, ...(draft ? [draft] : [])], model);
    return { used, window, ratio: used / window, exact, ...(left ? { left } : {}) };
  }

  /** 'ok', 'busy' (past 80%) or 'stop' (past 95%). */
  function level(ratio) {
    return ratio >= STOP_AT ? 'stop' : ratio >= BUSY_AT ? 'busy' : 'ok';
  }

  /** 1234 → "1.2k", 375000 → "375k", 1048576 → "1.05M". */
  function short(n) {
    const r = (v, d) => String(Number(v.toFixed(d)));
    if (n >= 1e6) return r(n / 1e6, n >= 1e7 ? 1 : 2) + 'M';
    if (n >= 1e3) return r(n / 1e3, n >= 1e4 ? 0 : 1) + 'k';
    return String(Math.round(n));
  }

  /** "79% full", or "under 1% full", and whether older messages stay behind. */
  function full(m) {
    const pct = Math.min(999, Math.round(m.ratio * 100));
    return `${pct < 1 ? 'under 1' : pct}% full${m.left ? ', older messages left out' : ''}`;
  }

  /** "Context 79% full · 375k of 475k tokens", "about" when estimated: the
      ring's name for a screen reader. On screen it says the first half. */
  function label(m) {
    return `Context ${full(m)} · ${m.exact ? '' : 'about '}${short(m.used)} of ${short(m.window)} tokens`;
  }

  /** The ring: ink on a gray track, with a dot past 80% and 95%. Hovering or
      focusing it slides its words open at its left, in the same row. */
  function html(m, id = 'nc-ctx') {
    if (!m) return '';
    const lv = level(m.ratio);
    const C = 2 * Math.PI * 7;
    const fill = Math.max(0, Math.min(1, m.ratio)) * C;
    return `<button type="button" class="nc-ctx is-${lv}" id="${Utils.escAttr(id)}" aria-label="${Utils.escAttr(label(m))}">`
      + `<span class="nc-ctx-text" aria-hidden="true"><span><span class="nc-ctx-word">Context </span>${Utils.esc(full(m))}</span></span>`
      + `<svg viewBox="0 0 18 18" width="16" height="16" aria-hidden="true">`
      + `<circle class="nc-ctx-track" cx="9" cy="9" r="7"/>`
      // Under about 1% the round-capped arc would draw as a lone dot.
      + (fill >= 0.5 ? `<circle class="nc-ctx-fill" cx="9" cy="9" r="7" stroke-dasharray="${fill.toFixed(2)} ${C.toFixed(2)}" transform="rotate(-90 9 9)"/>` : '')
      + `</svg>${lv === 'ok' ? '' : '<span class="nc-ctx-dot" aria-hidden="true"></span>'}</button>`;
  }

  return { BUSY_AT, STOP_AT, windowFor, measure, level, short, full, label, html };
})();
