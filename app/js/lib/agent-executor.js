/* ═══════════════════════════════════════════════════════════════════
   NICE — Agent Executor
   ReAct-style execution loop for agents with tool access.
   Iteratively: Think → Act → Observe until Final Answer or maxSteps.
═══════════════════════════════════════════════════════════════════ */

const AgentExecutor = (() => {

  /**
   * Execute an agent with tools using a ReAct loop.
   *
   * @param {Object} agentBlueprint - Blueprint with id, name, config, flavor
   * @param {string} prompt - User prompt
   * @param {Object} opts
   *   - tools: string[] of tool IDs to make available; nothing else runs
   *   - maxSteps: number (default 5)
   *   - spaceshipId: string
   *   - onStep: function(step) callback per step
   *   - toolContext: passed to every tool call as ctx.toolContext (a reply's own state, e.g. ChatBrowse's session)
   *   - shouldStop: () => bool; true calls the run off before its next
   *     model call or tool (no single-shot fallback; `stopped: true`)
   * @returns {{ steps: Array, finalAnswer: string, metadata: Object }}
   */
  async function execute(agentBlueprint, prompt, opts) {
    opts = opts || {};
    const maxSteps   = opts.maxSteps || 5;
    // Preserve the undefined-vs-[] distinction so _buildExecContext can tell
    // "no tools field" (fall back to all MCPs) from "explicitly empty"
    // (no tools available). Collapsing both to [] re-introduced the
    // hallucination path on stub agents — see _buildExecContext for detail.
    const toolIds    = opts.tools;
    // Don't fabricate a sentinel like 'default-ship' — ship_log.spaceship_id
    // is a UUID column and any non-UUID string produces 400s on every step
    // write. Callers that don't have a real ship should pass nothing;
    // _logToShipLog no-ops cleanly on null.
    const spaceshipId = opts.spaceshipId || null;
    const onStep     = opts.onStep || null;
    const startMs    = Date.now();
    const agentId    = (agentBlueprint && agentBlueprint.id) || null;
    // opts.logMeta rides on this run's request and answer rows, so a reader
    // can tell how the run came about (a lead's brief, a lead's handoff or
    // summary round; see MissionRunner.runWithDispatch).
    // The brief (the request without its dispatch guidance) rides only on the
    // request row; a row's own fields always win over the tags.
    const logMeta = (opts.logMeta && typeof opts.logMeta === 'object') ? opts.logMeta : null;
    const _tag = (m) => {
      if (!logMeta) return m;
      const { brief, ...rest } = logMeta;
      return Object.assign({}, rest, m.event === 'mission_start' && brief ? { brief } : {}, m);
    };

    // Log the user prompt at the start of the run so the Execution Log
    // has the seed entry. Without this, an empty inbox-captain mission
    // produces zero ship_log rows and the detail view shows "no log yet"
    // even though the agent did complete a multi-turn tool-use session.
    _logToShipLog(spaceshipId, agentId, 'user', prompt, _tag({ event: 'mission_start' }));

    const ctx = _buildExecContext(agentBlueprint, toolIds);

    // If no tools available, fall back to single-shot
    if (!ctx.availableTools.length) {
      return _singleShot(agentBlueprint, prompt, spaceshipId, startMs, opts.attachments, _tag({ event: 'final_answer' }));
    }

    // First user turn carries any attachments as multimodal parts; ship_log
    // still records the plain `prompt` text (logged above).
    const conversationMessages = [{ role: 'user', content: AttachmentUtils.buildUserContent(prompt, opts.attachments) }];
    const steps = [];
    const tokensRef = { value: 0 };

    const loop = await _runReactLoop({
      agentBlueprint,
      systemPrompt: ctx.systemPrompt,
      toolsSchema: ctx.toolsSchema,
      allowedTools: ctx.allowedTools,
      conversationMessages,
      spaceshipId,
      agentId,
      maxSteps,
      steps,
      tokensRef,
      opts,
      onStep,
      startMs,
    });

    if (loop.stopped) {
      _logToShipLog(spaceshipId, agentId, 'agent', _STOP_TURN_NOTE, _tag({
        event: 'turn_stopped',
        stopped: true,
        duration_ms: Date.now() - startMs,
        steps_used: loop.stepsUsed,
        total_tokens: tokensRef.value,
      }));
      return {
        steps,
        finalAnswer: null,
        stopped: true,
        metadata: {
          totalTokens: tokensRef.value,
          duration: Date.now() - startMs,
          stepsUsed: loop.stepsUsed,
          maxSteps,
          toolsAvailable: toolIds,
        },
      };
    }

    if (loop.error) {
      if (loop.billingStepConflict) {
        _logToShipLog(spaceshipId, agentId, 'agent', 'Error: ' + loop.error, _tag({ event: 'turn_error' }));
        throw new Error(loop.error);
      }
      // LLM call failed mid-loop — fall back to single-shot like the
      // original execute() did, so callers always get a finalAnswer.
      console.warn('[AgentExecutor] LLM call failed, falling back to single-shot:', loop.error);
      return _singleShot(agentBlueprint, prompt, spaceshipId, startMs, opts.attachments, _tag({ event: 'final_answer' }));
    }

    if (loop.finalAnswer != null) {
      _logToShipLog(spaceshipId, agentId, 'agent', loop.finalAnswer, _tag({
        event: 'final_answer',
        duration_ms: Date.now() - startMs,
        steps_used: loop.stepsUsed,
        total_tokens: tokensRef.value,
      }));

      return {
        steps,
        finalAnswer: loop.finalAnswer,
        metadata: {
          totalTokens: tokensRef.value,
          duration: Date.now() - startMs,
          stepsUsed: loop.stepsUsed,
          maxSteps,
          toolsAvailable: toolIds,
        },
      };
    }

    // The step limit: the model's own account of where things stand, or a
    // plain line. Never a tool's raw result.
    const finalAnswer = loop.closing || _STEP_LIMIT_TEXT;
    _logToShipLog(spaceshipId, agentId, 'agent', finalAnswer, _tag({
      event: 'max_steps_reached',
      duration_ms: Date.now() - startMs,
      steps_used: maxSteps,
      total_tokens: tokensRef.value,
    }));

    return {
      steps,
      finalAnswer,
      metadata: {
        totalTokens: tokensRef.value,
        duration: Date.now() - startMs,
        stepsUsed: maxSteps,
        maxSteps,
        toolsAvailable: toolIds,
        maxStepsReached: true,
      },
    };
  }

  /* ── Build the per-run context shared by execute() and converse() ──
     Resolves MCP tools into ToolRegistry, computes the tool schema for
     native tool-use, builds the system prompt, and snapshots the agent
     memory context. Pure function over current State + ToolRegistry — no
     side effects beyond the McpBridge.loadTools registration. */
  function _buildExecContext(agentBlueprint, toolIds) {
    // Always call McpBridge.loadTools — it registers connected MCP tools
    // into the ToolRegistry so blueprint-declared names like
    // 'gmail_search_messages' resolve to the live MCP tool. We don't
    // automatically merge those IDs into the available list anymore;
    // narrowly-scoped umbrella agents (HubSpot/Workspace/M365) declare
    // their tool set explicitly and were leaking other providers' tools
    // into the LLM schema (Workspace agent picked Microsoft's
    // `calendar_ms_list_events` on 2026-05-04 because both MCPs were
    // connected and every tool was offered).
    let mcpToolIds = [];
    if (typeof McpBridge !== 'undefined') {
      mcpToolIds = McpBridge.loadTools(Array.isArray(toolIds) ? toolIds : undefined);
    }

    // Tool resolution chain (most specific wins):
    //   1. Explicit `toolIds` array (even empty) → use as-is. Empty means
    //      "no tools available." The previous check used `length > 0`
    //      which silently turned `tools: []` into "use everything" —
    //      Adama on the Battlestar got M365's `calendar_ms_list_events`
    //      that way and answered calendar questions he should have refused.
    //   2. No `toolIds`, blueprint has `config.capability_id` → resolve
    //      that capability blueprint and use ITS tools. Slot characters
    //      (Apollo, Geordi, R2-D2) are persona stubs that wrap an
    //      umbrella capability via capability_id. Without this resolution
    //      they leak the union of every connected MCP into the LLM schema
    //      (Falcon's R2 saw ~314 tools instead of GitHub's 23 on the
    //      2026-05-07 dispatch session) — blowing past Gemini's
    //      function_declarations limits and surfacing schema bugs
    //      (Klaviyo's deeply-nested enum) that capability-scoped agents
    //      never encounter.
    //   3. Otherwise → fall back to all connected MCPs. The legacy
    //      "generic agent" path; broad by design.
    let allToolIds;
    if (Array.isArray(toolIds)) {
      allToolIds = toolIds.filter(Boolean);
    } else {
      let capabilityTools = null;
      const capId = agentBlueprint && agentBlueprint.config && agentBlueprint.config.capability_id;
      if (capId && typeof Blueprints !== 'undefined' && Blueprints.isReady()) {
        // Try strict capability first (kind='capability'); fall through to
        // getAgent which also returns character-kind umbrellas (HubSpot/
        // GitHub/Slack agents). Slot defaults wired via ship_slots.
        // default_agent_id point at characters, so the strict-only resolver
        // returned null and dropped the auto-created agent into the
        // all-MCPs fallback (Path 3) — exactly what Path 2 was meant to
        // prevent.
        let cap = null;
        if (typeof Blueprints.getCapability === 'function') {
          cap = Blueprints.getCapability(capId);
        }
        if (!cap && typeof Blueprints.getAgent === 'function') {
          cap = Blueprints.getAgent(capId);
        }
        const capTools = cap && cap.config && cap.config.tools;
        if (Array.isArray(capTools)) capabilityTools = capTools.filter(Boolean);
      }
      allToolIds = capabilityTools != null ? capabilityTools : mcpToolIds;
    }
    const availableTools = [];
    const seen = new Set();
    if (typeof ToolRegistry !== 'undefined') {
      allToolIds.forEach(nameOrId => {
        const tool = (typeof ToolRegistry.resolve === 'function')
          ? ToolRegistry.resolve(nameOrId)
          : ToolRegistry.get(nameOrId);
        if (tool && !seen.has(tool.id)) {
          seen.add(tool.id);
          availableTools.push(tool);
        }
      });
    }

    // Provider-agnostic tools schema for nice-ai. LLM sees the bare tool
    // name (the same one ToolRegistry auto-aliases), not the mcp:prefix.
    //
    // No two may share a name: Gemini's function_declarations API rejects
    // duplicates with `Duplicate function declaration found: <name>` and the
    // whole call fails. Multiple MCPs can expose tools with the same bare
    // name (GitHub's and Linear's list_issues), so the second goes out with
    // its app's name in front (_offeredName).
    //
    // The model sees each tool under a function name every provider takes
    // (_callName): letters, digits, _ and - only, so "Code Generator" goes out
    // as Web_Search. A display name with a space made every provider refuse
    // the whole call.
    const seenNames = new Set();
    const toolsSchema = [];
    const dedupedTools = [];
    const callNames = new Map();
    for (const t of availableTools) {
      const name = _offeredName(t, seenNames);
      if (!name) {
        console.warn('[AgentExecutor] Duplicate tool name dropped from LLM schema:', t.name, '(kept earlier registration; this one was', t.id + ')');
        continue;
      }
      seenNames.add(name);
      dedupedTools.push(t);
      callNames.set(t, name);
      toolsSchema.push({
        name,
        description: t.description || '',
        parameters: _normalizeSchema(t.schema),
      });
    }

    // Legacy ReAct text fallback for providers that haven't wired native
    // tool-use yet. On modern Claude / Gemini / OpenAI the API pins
    // stop_reason='tool_use' and the model can't skip the call.
    const toolDescriptions = dedupedTools.map(t =>
      callNames.get(t) + ': ' + (t.description || '')
    ).join('\n');
    // Agent memory is folded into the system prompt by PromptBuilder.build
    // (see _buildSystemPrompt). Do NOT also prepend it to the first user
    // message — that double-sent the entire memory block on every
    // tool-using turn for any agent with accumulated memory.
    const systemPrompt = _buildSystemPrompt(agentBlueprint, toolDescriptions);

    // The only tools _runReactLoop will run: the ones this agent was given,
    // reachable by id or by the name toolsSchema showed the model.
    const byName = new Map(dedupedTools.map(t => [callNames.get(t), t.id]));
    for (const t of dedupedTools) if (!byName.has(t.name)) byName.set(t.name, t.id);
    const allowedTools = { ids: new Set(availableTools.map(t => t.id)), byName };

    return { availableTools, toolsSchema, systemPrompt, allowedTools };
  }

  // A tool's name as a function name: what Anthropic, Gemini and the
  // OpenAI-style APIs all accept (letters, digits, _ and -, at most 64,
  // starting with a letter or _ for Gemini).
  function _callName(tool) {
    const clean = s => {
      const c = String(s || '').trim().replace(/[^A-Za-z0-9_-]+/g, '_');
      return /^[A-Za-z0-9-]/.test(c) && !/^[A-Za-z]/.test(c) ? ('_' + c).slice(0, 64) : c.slice(0, 64);
    };
    const name = clean(tool.name);
    return (name && name !== '_' ? name : '') || clean(tool.id) || 'tool';
  }

  // The name a tool goes out under: _callName's, or when another tool has
  // it, that with the tool's own app in front (linear_list_issues). Null for
  // a tool of LaForge's own, which has no app.
  function _offeredName(tool, taken) {
    const name = _callName(tool);
    if (!taken.has(name)) return name;
    const app = /^mcp:([^:]+):/.exec(tool.id);
    if (!app) return null;
    const who = _callName({ name: String(tool.source || app[1]).slice(0, 24) }).replace(/_+$/, '');
    for (let n = 1; ; n++) {
      const own = `${who}${n > 1 ? n : ''}_${name}`.slice(0, 64);
      if (!taken.has(own)) return own;
    }
  }

  /* The id of the tool a reply asks for, or null when this agent was not
     given it. ToolRegistry.resolve also matches aliases and fuzzy names
     across every registered tool, so its answer counts only inside the set,
     and a name the model was shown wins over a registry alias for it (the
     built-in "summary" alias points at summarize, not a connected tool
     called "summary"). */
  function _allowedToolId(requested, allowedTools) {
    if (!requested || typeof requested !== 'string' || !allowedTools) return null;
    // The names the model was shown come first: one may match another
    // tool's id.
    if (allowedTools.byName.has(requested)) return allowedTools.byName.get(requested);
    if (allowedTools.ids.has(requested)) return requested;
    const tool = typeof ToolRegistry !== 'undefined' && typeof ToolRegistry.resolve === 'function'
      ? ToolRegistry.resolve(requested)
      : null;
    return tool && allowedTools.ids.has(tool.id) ? tool.id : null;
  }

  /* ── Long steps ──
     A step's input is the whole conversation so far, and a paid reply is
     charged the tokens it uses (TokenConfig). A step whose estimate (its
     input, its system prompt and tools, and a reply allowance) passes TokenConfig.ESTIMATE_LINE_MICROS (5¢)
     goes out only once opts.onCostAsk({ model, micros, stepIndex })
     resolves true; with no onCostAsk it goes out (the chat shows its
     estimate before it sends). Returns null to go on, or false to stop. */
  async function _stepCap(agentBlueprint, messages, opts, stepIndex, { systemPrompt, toolsSchema } = {}) {
    if (typeof TokenConfig === 'undefined' || !TokenConfig.estimateMicros) return null;
    const picked = agentBlueprint && agentBlueprint.config && agentBlueprint.config.llm_engine;
    const model = typeof LLMConfig !== 'undefined' && LLMConfig.resolve ? LLMConfig.resolve(picked) : picked;
    if (!model || _isOwnKeyModel(model) || TokenConfig.isFreeModel(model)) return null;
    // All the step sends: the system prompt and the tools' schemas too.
    const sent = systemPrompt ? [{ role: 'system', content: systemPrompt }, ..._prepToolImages(messages, model)] : _prepToolImages(messages, model);
    const micros = TokenConfig.estimateMicros(model, sent, { tools: toolsSchema });
    if (micros <= TokenConfig.ESTIMATE_LINE_MICROS || !opts || typeof opts.onCostAsk !== 'function') return null;
    let ok = false;
    try { ok = await opts.onCostAsk({ model, micros, stepIndex }); } catch { ok = false; }
    return ok ? null : false;
  }

  /* ── Shared ReAct loop body ──
     Iterates LLM call → tool execution → tool_result, mutating
     `conversationMessages` and `steps` in place. Both execute() and
     converse().send() use this — keeps the native tool-use protocol in
     one place instead of two divergent copies.

     Returns { finalAnswer, stepsUsed, error, maxStepsReached, stopped }.
     `finalAnswer === null` + `maxStepsReached` lets the caller decide
     how to render the timeout (single-shot fallback vs. last observation).
     `stopped` means opts.shouldStop called the run off. */
  // What a model is told once every call it made was turned down. The small
  // models repeat what they read, so it asks for the words a person would use:
  // "I did not send it.", not "Action blocked: user declined approval."
  const _SAID_NO = 'The user said no to that, so it was not done. Don\'t call it again: go on another way if there is one, or else stop here. '
    + 'Then say, in the first person and in one short sentence in the user\'s language, what you did not do.';
  // What the log says when a run is called off. Neutral: nobody declined
  // anything. The rows carry `stopped: true`, and ShipLog.buildContext folds
  // them into one note that the request was dropped, so a later call never
  // reads them back as turns.
  const _STOP_TOOL_NOTE = 'Stopped: the chat moved on before this ran.';
  const _STOP_TURN_NOTE = 'Stopped: the chat moved on before a final answer.';
  // The step limit: what a call that never ran is answered with, what the
  // model is asked for once the steps are used up, and what the user reads
  // when even that brought no words.
  const _STEP_LIMIT_TOOL_NOTE = 'Not run: this reply reached its step limit.';
  const _STEP_LIMIT_ASK = 'You have used every step allowed for this reply. Call no more tools. In a few sentences, say what you did, what is left to do, and that the user can say "continue" to go on.';
  const _STEP_LIMIT_TEXT = 'I used every step allowed for one reply before finishing. Say "continue" and I will carry on from here.';

  /* One tool result as the model gets it. It stays in the conversation and
     goes out again with every later step, so a result of megabytes (a
     connector's dump, a page) is cut, with a line that says so. */
  const _OBSERVATION_MAX = 100000;
  function _capObservation(text) {
    const s = String(text == null ? '' : text);
    if (s.length <= _OBSERVATION_MAX) return s;
    return s.slice(0, _OBSERVATION_MAX) + '\n… [cut here: ' + (s.length - _OBSERVATION_MAX) + ' more characters did not fit. Ask for a smaller piece.]';
  }

  /* The conversation as one call can take it. A long one (Code keeps every
     tool result) outgrows the model's context window, and then every call
     is refused, the failed turn grows it further, and nothing can be sent.
     Past _FIT_AT of the window, the oldest tool results go out as a line
     saying they were left out, oldest first, until it fits; the latest
     _FIT_KEEP are never touched. Only what is sent changes: the
     conversation keeps everything, for a model with more room. A model
     whose window is not known (one on the user's own key) is sent it all. */
  const _FIT_AT = 0.8;
  const _FIT_KEEP = 4;
  const _RESULT_GONE = '[Result left out to save room. Run the tool again if you need it.]';
  function _fitWindow(messages, modelId, tools) {
    if (typeof ContextMeter === 'undefined' || !ContextMeter.windowFor || typeof TokenConfig === 'undefined' || !TokenConfig.estimateSendTokens) return messages;
    const size = ContextMeter.windowFor(modelId);
    if (!size) return messages;
    const budget = size * _FIT_AT;
    if (TokenConfig.estimateSendTokens(messages, { tools, model: modelId, fit: true }) <= budget) return messages;
    const out = messages.slice();
    const holding = [];
    out.forEach((m, i) => { if (m && Array.isArray(m.content) && m.content.some(p => p && p.type === 'tool_result')) holding.push(i); });
    for (const i of holding.slice(0, Math.max(0, holding.length - _FIT_KEEP))) {
      out[i] = { ...out[i], content: out[i].content.map(p => (p && p.type === 'tool_result' && String(typeof p.content === 'string' ? p.content : JSON.stringify(p.content || '')).length > _RESULT_GONE.length ? { ...p, content: _RESULT_GONE } : p)) };
      if (TokenConfig.estimateSendTokens(out, { tools, model: modelId, fit: true }) <= budget) break;
    }
    return out;
  }

  // The parts of a reply as they are kept and sent back: without the mark
  // the desktop host puts on a call it could not read (a provider, or
  // nice-ai when the model is changed mid-conversation, may refuse a field
  // it does not know).
  const _kept = (parts) => parts.map(p => (p && p.type === 'tool_use' && 'bad_input' in p ? (({ bad_input, ...rest }) => rest)(p) : p));

  /** The required arguments a call left out, when it came with none at all. */
  function _missing(tool, input) {
    const required = tool && tool.schema && Array.isArray(tool.schema.required) ? tool.schema.required : [];
    if (!required.length || (input && typeof input === 'object' && Object.keys(input).length)) return [];
    return required.map(String);
  }

  async function _runReactLoop(params) {
    const {
      agentBlueprint, systemPrompt, toolsSchema, allowedTools, conversationMessages,
      spaceshipId, agentId, maxSteps, steps, tokensRef, opts, onStep,
    } = params;

    let stepIdx = 0;
    // Every model call that came back, in order: which model answered and
    // whether nice-ai switched it to the free one, so the caller can say
    // what the turn cost.
    const calls = [];
    // The caller can call the run off (the chat it answers moved on): it
    // stops before the next model call and before the next tool, so nothing
    // more runs for an answer nobody will see.
    const shouldStop = (opts && typeof opts.shouldStop === 'function') ? opts.shouldStop : null;
    // Billing IDs are scoped to an account. Never continue under another balance.
    const userId = () => typeof State !== 'undefined' && State.get?.('user')?.id;
    const startedBy = userId();
    const stopped = () => !!((shouldStop && shouldStop()) || (startedBy && startedBy !== userId()));
    const conflict = err => ({ finalAnswer: null, stepsUsed: stepIdx, error: err.message, billingStepConflict: true, calls });

    while (stepIdx < maxSteps) {
      if (stopped()) return { finalAnswer: null, stepsUsed: stepIdx, stopped: true, calls };
      // A long step asks first (_stepCap); the chat shows its estimate itself.
      if (await _stepCap(agentBlueprint, conversationMessages, opts, stepIdx, { systemPrompt, toolsSchema }) === false || stopped()) {
        return { finalAnswer: null, stepsUsed: stepIdx, stopped: true, calls, ...(stopped() ? {} : { costDeclined: true }) };
      }
      let llmResponse;
      try {
        llmResponse = await _callLLM(
          agentBlueprint, systemPrompt, conversationMessages, spaceshipId, toolsSchema,
          { webSearch: !!(opts && opts.webSearch), effort: (opts && opts.effort) || null, onDelta: opts && opts.onDelta, onMeta: opts && opts.onMeta, shouldStop: stopped, needsTools: opts && opts.needsTools }
        );
      } catch (err) {
        // A reply that broke after it was charged for is one of the calls.
        if (err && err.call) calls.push(err.call);
        if (stopped()) return { finalAnswer: null, stepsUsed: stepIdx, stopped: true, calls };
        if (err?.billingStepConflict) return conflict(err);
        // The calls before this one were made (and charged): they go back too.
        return { finalAnswer: null, stepsUsed: stepIdx, error: err.message || String(err), calls };
      }
      // The call happened (nice-ai charges a reply once it starts), so it
      // counts even when Stop came while it ran: the caller shows its price.
      calls.push({ model: llmResponse.answeredBy, downgraded: !!llmResponse.downgraded, ...(llmResponse.cost ? { cost: llmResponse.cost } : {}), ...(llmResponse.inputTokens ? { inputTokens: llmResponse.inputTokens } : {}), ...(llmResponse.outputTokens ? { outputTokens: llmResponse.outputTokens } : {}) });
      if (stopped()) return { finalAnswer: null, stepsUsed: stepIdx, stopped: true, calls };

      tokensRef.value += llmResponse.tokensUsed || 0;

      // Canonical content is an array of {type:"text"|"tool_use"} blocks.
      // Fall back to string shape for providers that return plain text.
      const contentParts = _normalizeContentParts(llmResponse.content);
      const toolUseBlocks = contentParts.filter(p => p.type === 'tool_use');
      const textBlocks = contentParts.filter(p => p.type === 'text');
      const combinedText = textBlocks.map(p => p.text || '').join('\n').trim();

      // ── Native tool-use path ─────────────────────────────────────────
      // Trust the content shape over `stop_reason`: if the provider emitted
      // structured tool_use blocks, execute them even if the edge function
      // mislabels the stop reason. nice-ai sets stop_reason='tool_use' for
      // all three provider families, but relying on block presence is the
      // robust invariant.
      if (toolUseBlocks.length > 0) {
        // The approval gate lives in ToolRegistry.execute (the shared dispatch
        // point) — we pass the review-mode context per call and treat a thrown
        // `declined` error as the user rejecting that tool. `declined` tracks
        // which blocks were rejected so the all-declined nudge below still fires.
        const declined = new Set();
        const toolResultParts = [];
        const toolImages = [];
        // Stopped partway through this response: the calls that already ran
        // stay on record (converse keepToolTurns), as the reply with just
        // those calls and their results. `skip` is a call that did not run.
        const stopMid = (skip) => {
          const ran = toolResultParts.filter(p => p.type === 'tool_result').map(p => p.tool_use_id).filter(id => id !== skip);
          if (ran.length) {
            conversationMessages.push({ role: 'assistant', content: _kept(contentParts.filter(p => p.type !== 'tool_use' || ran.includes(p.id))) });
            conversationMessages.push({ role: 'user', content: toolResultParts.filter(p => ran.includes(p.tool_use_id)) });
          }
          return { finalAnswer: null, stepsUsed: stepIdx, stopped: true, calls };
        };
        // Groups of tools (batchGroup) one of whose calls failed in this
        // reply: the group's later calls don't run.
        const failedGroups = new Set();
        for (const block of toolUseBlocks) {
          if (stopped()) return stopMid();
          let observation;
          let isError = false;
          let wasStopped = false;
          let stepImages = [];
          const toolId = _allowedToolId(block.name, allowedTools);
          // The tool's own name for people (approval prompts, step lines);
          // block.name is the function name the model was shown.
          const shownTool = toolId && typeof ToolRegistry !== 'undefined' && ToolRegistry.get(toolId);
          const label = (shownTool && shownTool.name) || block.name;
          const group = shownTool && shownTool.batchGroup;
          if (!toolId) {
            // Never run, but answered, so the model can carry on without it.
            observation = 'Error: tool "' + block.name + '" is not available to this agent';
            isError = true;
          } else if (typeof block.bad_input === 'string') {
            // Running it with nothing in place of what was lost would do
            // the wrong thing without saying so. Tell the model instead.
            observation = 'Error: the arguments for "' + block.name + '" could not be read: the reply was cut off or they were not valid JSON. Nothing was run. Send the call again with complete arguments.';
            isError = true;
          } else if (_missing(shownTool, block.input).length) {
            // A call with none of what its tool must have is one whose
            // arguments were lost on the way (cut at the reply's length
            // limit, by a provider that does not say so). Not run.
            observation = 'Error: "' + block.name + '" was called with no arguments, but it needs ' + _missing(shownTool, block.input).join(', ') + '. Nothing was run. If the reply was cut off, send the call again, with less in it (a large file in parts).';
            isError = true;
          } else if (group && failedGroups.has(group)) {
            // It was planned on a screen (or state) the failure changed.
            // Claude's computer toolset expects exactly these words.
            observation = 'Not executed: an earlier ' + group + ' action in this turn failed.';
            isError = true;
          } else {
            try {
              const raw = await ToolRegistry.execute(toolId, block.input || {}, {
                approvalMode:     opts && opts.approvalMode,
                onApprovalNeeded: opts && opts.onApprovalNeeded,
                toolLabel:        label,
                thought:          combinedText,
                stepIndex:        stepIdx + 1,
                toolContext:      opts && opts.toolContext,
              });
              const { result, images } = _splitToolImages(raw);
              stepImages = images;
              toolImages.push(...images.map(url => ({ url, for: block.id })));
              observation = _capObservation(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
            } catch (err) {
              if (err?.billingStepConflict) return conflict(err);
              if (err && err.declined && stopped()) {
                // Turned down because the run was called off, not by the user.
                wasStopped = true;
                observation = _STOP_TOOL_NOTE;
              } else if (err && err.declined) {
                // A gate's own refusal carries its reason; the nudge below
                // is for the user's no.
                if (!err.refused) declined.add(block.id);
                observation = err.message || 'Action blocked — user declined approval.';
              } else {
                observation = 'Error: ' + (err.message || 'Tool execution failed');
              }
              isError = true;
            }
          }

          if (isError && group) failedGroups.add(group);
          toolResultParts.push({
            type: 'tool_result',
            tool_use_id: block.id,
            name: block.name,   // Gemini needs the function name on the echo
            content: observation,
            ...(isError ? { is_error: true } : {}),
          });

          stepIdx++;
          const step = {
            index: stepIdx,
            thought: combinedText,
            action: label,
            ...(toolId ? { toolId } : {}),
            actionInput: block.input || {},
            observation,
            ...(stepImages.length ? { images: stepImages } : {}),
            finalAnswer: null,
          };
          steps.push(step);
          if (onStep) onStep(step);

          // Persist the tool-use turn so the Execution Log can replay
          // the trace later. Two entries per step: the assistant's
          // intent (thought + which tool with what input), and the
          // observation (tool output, error or success).
          _logToShipLog(spaceshipId, agentId, 'agent', combinedText || `(tool call: ${block.name})`, {
            event: 'tool_use',
            tool_name: block.name,
            tool_use_id: block.id,
            input: block.input || {},
            step: stepIdx,
            ...(wasStopped ? { stopped: true } : {}),
          });
          _logToShipLog(spaceshipId, agentId, 'system', observation, {
            event: 'tool_result',
            tool_name: block.name,
            tool_use_id: block.id,
            is_error: !!isError,
            step: stepIdx,
            ...(wasStopped ? { stopped: true } : {}),
          });

          if (wasStopped) return stopMid(block.id);
          if (stepIdx >= maxSteps) break;
        }
        // The step limit fell inside this reply: its later calls did not
        // run. Each is answered so, which keeps the reply whole: a call
        // with no result would have the whole reply, and the calls that
        // did run, dropped from what the conversation keeps.
        const answeredIds = new Set(toolResultParts.filter(p => p.type === 'tool_result').map(p => p.tool_use_id));
        for (const block of toolUseBlocks) {
          if (answeredIds.has(block.id)) continue;
          toolResultParts.push({ type: 'tool_result', tool_use_id: block.id, name: block.name, content: _STEP_LIMIT_TOOL_NOTE, is_error: true });
        }

        // Echo assistant turn + tool_result turn for the next iteration.
        // If EVERY tool call in this turn was declined, append an explicit
        // nudge so the model knows to change approach instead of re-emitting
        // the same rejected tool calls and burning through maxSteps.
        conversationMessages.push({ role: 'assistant', content: _kept(contentParts) });
        // Images go after every tool result: Claude wants the results first.
        // _for names the call an image came from (the desktop host puts a
        // computer screenshot inside its own result for Claude's toolset).
        toolImages.forEach(im => toolResultParts.push({ type: 'image_url', image_url: { url: im.url }, _toolImage: true, _for: im.for }));
        const allDeclined = toolUseBlocks.length > 0 && toolUseBlocks.every(b => declined.has(b.id));
        if (allDeclined) toolResultParts.push({ type: 'text', text: _SAID_NO });
        conversationMessages.push({ role: 'user', content: toolResultParts });
        continue;
      }

      // ── No native tool_use — plain text response ─────────────────────
      // Model either gave a final answer or (on providers without native
      // tool-use) responded in legacy ReAct text format. Parse once, act.
      // With no tools nothing in the reply can be a call, so it stands as
      // written.
      // A model that was given the tools natively calls them natively. Its
      // text is an answer, and may quote an "Action:" block or a JSON call
      // from a file or page it read: only a reply that is nothing but a
      // call counts as one (strict). A model sent no tools has only text
      // to call with, so its replies are read the loose way.
      const parsed = allowedTools && allowedTools.ids.size
        ? _parseReActResponse(combinedText || '', { strict: !!llmResponse.nativeTools })
        : { thought: null, action: null, actionInput: null, finalAnswer: null };
      const isCall = !!parsed.action && !parsed.finalAnswer;
      const textToolId = isCall ? _allowedToolId(parsed.action, allowedTools) : null;
      const textTool = textToolId && typeof ToolRegistry !== 'undefined' && ToolRegistry.get(textToolId);
      const textLabel = (textTool && textTool.name) || parsed.action;
      // A call for a tool outside the set is answered like the native path,
      // so the model can carry on without it (the system prompt can still
      // name a tool whose integration is not connected). It counts as a call
      // only with an Action Input: "Action: Bob sends the deck" in meeting
      // notes is part of the answer.
      const refused = isCall && !textToolId && parsed.actionInput != null;

      if (textToolId || refused) {
        // Same shared gate as the native path: route through ToolRegistry.execute
        // with review-mode context. A declined action throws `declined`, which we
        // surface with the dedicated "try a different approach" nudge so the model
        // doesn't just re-emit the rejected call.
        let observation;
        let toolFailed = false;
        let wasDeclined = false;
        let wasStopped = false;
        if (stopped()) return { finalAnswer: null, stepsUsed: stepIdx, stopped: true, calls };
        if (refused) {
          observation = 'Error: tool "' + parsed.action + '" is not available to this agent';
          toolFailed = true;
        } else {
          try {
            const raw = await ToolRegistry.execute(textToolId, parsed.actionInput || {}, {
              approvalMode:     opts && opts.approvalMode,
              onApprovalNeeded: opts && opts.onApprovalNeeded,
              toolLabel:        textLabel,
              thought:          parsed.thought,
              stepIndex:        stepIdx + 1,
              toolContext:      opts && opts.toolContext,
            });
            // A reply in text form gets text back, so a tool's images are left
            // out here, with a note; never their data in the observation.
            const { result, images } = _splitToolImages(raw);
            observation = _capObservation(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
            if (images.length || (raw && typeof raw === 'object' && Array.isArray(raw.__images))) observation += '\n' + _IMAGE_TEXT_PATH;
          } catch (err) {
            if (err?.billingStepConflict) return conflict(err);
            if (err && err.declined && stopped()) {
              // Turned down because the run was called off, not by the user.
              wasStopped = true;
              observation = _STOP_TOOL_NOTE;
            } else if (err && err.declined) {
              // A gate's own refusal goes to the model in its own words.
              wasDeclined = !err.refused;
              observation = err.message || 'Action blocked — user declined approval.';
            } else {
              observation = 'Error: ' + (err.message || 'Tool execution failed');
            }
            toolFailed = true;
          }
        }
        stepIdx++;
        const step = {
          index: stepIdx,
          thought: parsed.thought || '',
          action: textLabel,
          ...(textToolId ? { toolId: textToolId } : {}),
          actionInput: parsed.actionInput,
          observation,
          finalAnswer: null,
        };
        steps.push(step);
        if (onStep) onStep(step);
        _logToShipLog(spaceshipId, agentId, 'agent', parsed.thought || `(tool call: ${parsed.action})`, {
          event: 'tool_use', tool_name: parsed.action, input: parsed.actionInput || {}, step: stepIdx,
          ...(wasStopped ? { stopped: true } : {}),
        });
        _logToShipLog(spaceshipId, agentId, 'system', observation, {
          event: 'tool_result', tool_name: parsed.action, is_error: toolFailed, step: stepIdx,
          ...(wasStopped ? { stopped: true } : {}),
        });
        if (wasStopped) return { finalAnswer: null, stepsUsed: stepIdx, stopped: true, calls };
        conversationMessages.push({ role: 'assistant', content: combinedText });
        conversationMessages.push({
          role: 'user',
          content: wasDeclined
            ? 'Observation: ' + _SAID_NO
            : 'Observation: ' + observation,
        });
        continue;
      }

      // Final answer — record the step and return.
      const finalAnswer = parsed.finalAnswer || combinedText || '';
      stepIdx++;
      const step = {
        index: stepIdx,
        thought: parsed.thought || '',
        action: null,
        actionInput: null,
        observation: null,
        finalAnswer,
      };
      steps.push(step);
      if (onStep) onStep(step);

      // A reply that ran into its length limit is not finished, whatever it
      // looks like. 'credit': the limit was what the balance could pay for.
      return { finalAnswer, stepsUsed: stepIdx, calls, ...(llmResponse.stopReason === 'max_tokens' ? { cutOff: llmResponse.limitedByCredit ? 'credit' : true } : {}), ...(llmResponse.search ? { search: llmResponse.search } : {}) };
    }

    // The steps are used up and the last thing in the conversation is a
    // tool's result. Shown as it is, that result would pass for the answer.
    // The model gets one more call to say where things stand; it is asked
    // for words only, and any tool call in its reply is left unrun.
    let closing = null;
    if (!stopped() && await _stepCap(agentBlueprint, conversationMessages, opts, stepIdx, { systemPrompt, toolsSchema }) !== false && !stopped()) {
      const last = conversationMessages[conversationMessages.length - 1];
      const asked = last && last.role === 'user'
        ? [...conversationMessages.slice(0, -1), { role: 'user', content: Array.isArray(last.content) ? [...last.content, { type: 'text', text: _STEP_LIMIT_ASK }] : String(last.content || '') + '\n\n' + _STEP_LIMIT_ASK }]
        : [...conversationMessages, { role: 'user', content: _STEP_LIMIT_ASK }];
      try {
        const res = await _callLLM(
          agentBlueprint, systemPrompt, asked, spaceshipId, toolsSchema,
          { effort: (opts && opts.effort) || null, shouldStop: stopped }
        );
        calls.push({ model: res.answeredBy, downgraded: !!res.downgraded, ...(res.cost ? { cost: res.cost } : {}), ...(res.inputTokens ? { inputTokens: res.inputTokens } : {}), ...(res.outputTokens ? { outputTokens: res.outputTokens } : {}) });
        tokensRef.value += res.tokensUsed || 0;
        // Words that come with another call are that call's preamble
        // ("Looking."), not an account of the turn.
        const parts = _normalizeContentParts(res.content);
        closing = parts.some(p => p.type === 'tool_use') ? null : (parts.filter(p => p.type === 'text').map(p => p.text || '').join('\n').trim() || null);
      } catch (err) {
        if (err?.billingStepConflict) return conflict(err);
        // Otherwise the caller says the limit was reached.
      }
    }
    if (stopped()) return { finalAnswer: null, stepsUsed: maxSteps, stopped: true, calls };
    return { finalAnswer: null, closing, stepsUsed: maxSteps, maxStepsReached: true, calls };
  }

  /* ── Normalize LLM response content to canonical parts array ──
     nice-ai returns either a string (legacy) or an array of
     {type:"text",text} / {type:"tool_use",id,name,input} blocks. */
  function _normalizeContentParts(content) {
    if (!content) return [];
    if (typeof content === 'string') {
      return content.trim() ? [{ type: 'text', text: content }] : [];
    }
    if (!Array.isArray(content)) return [];
    const out = [];
    for (const p of content) {
      if (!p) continue;
      if (typeof p === 'string') {
        if (p.trim()) out.push({ type: 'text', text: p });
      } else if (p.type === 'text' && typeof p.text === 'string') {
        out.push({ type: 'text', text: p.text });
      } else if (p.type === 'tool_use' && p.id && p.name) {
        // signature: Gemini's thought signature, which a call made on the
        // user's own key must carry back on the next request.
        // bad_input: the arguments could not be read (the reply was cut
        // off). The call is answered with an error and never run.
        out.push({ type: 'tool_use', id: p.id, name: p.name, input: p.input || {}, ...(typeof p.signature === 'string' ? { signature: p.signature } : {}), ...(typeof p.bad_input === 'string' ? { bad_input: p.bad_input } : {}) });
      }
    }
    return out;
  }

  /* ── JSON Schema fields Gemini's function_declarations API rejects.
     Gemini accepts an OpenAPI-3.0 subset; these produce INVALID_ARGUMENT
     400s and AgentExecutor falls back to single-shot (no tool use). MCP
     servers ship raw JSON Schema — strip the unsupported fields before
     handing the schema off to the provider. Safe for Anthropic + OpenAI
     too: they accept the subset.

     Audited against the live Gemini failure on 2026-05-08 (Falcon
     captain dispatch via Gemini 2.5 Flash). ── */
  const _GEMINI_DROP_FIELDS = new Set([
    '$schema', '$ref', '$defs', '$id', 'definitions',
    'additionalProperties', 'unevaluatedProperties',
    'propertyNames', 'patternProperties',
    'dependentSchemas', 'dependentRequired',
    'if', 'then', 'else', 'not', 'contains',
    'exclusiveMinimum', 'exclusiveMaximum',
    // Each refused by Gemini 2.5 Flash, checked one at a time on 2026-12-11
    // (uniqueItems, in a connector's tool, failed every chat that offered it).
    'uniqueItems', 'prefixItems', 'additionalItems', 'unevaluatedItems',
    'minContains', 'maxContains', 'multipleOf',
    'readOnly', 'writeOnly', 'deprecated', 'examples',
    'contentEncoding', 'contentMediaType',
  ]);

  /* Coerce an enum value to a Gemini-compatible string. Gemini's `enum`
     is TYPE_STRING — booleans, numbers, null all get rejected with
     `Invalid value at ...enum[0] (TYPE_STRING)`. JSON-stringify objects
     so a sliced view stays readable; everything else gets String(). */
  function _stringifyEnumValue(v) {
    if (typeof v === 'string') return v;
    if (v === null || v === undefined) return String(v);
    if (typeof v === 'object') {
      try { return JSON.stringify(v); } catch { return String(v); }
    }
    return String(v);
  }

  function _sanitizeForGemini(node) {
    if (Array.isArray(node)) return node.map(_sanitizeForGemini);
    if (!node || typeof node !== 'object') return node;
    const out = {};
    let enumSet = false;
    for (const key of Object.keys(node)) {
      const value = node[key];
      // `properties` maps the tool's own parameter names, which may be
      // anything (one called "not", or "x-id"): each is kept, its schema cleaned.
      if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
        out.properties = Object.fromEntries(Object.entries(value).map(([name, v]) => [name, _sanitizeForGemini(v)]));
        continue;
      }
      if (_GEMINI_DROP_FIELDS.has(key)) continue;
      // Vendor extensions are not schema, and Gemini refuses any key it
      // doesn't know: GitHub's MCP marks 76 parameters with `x-mcp-header`,
      // which failed every request that offered its tools (2026-12-10).
      // `$` keywords ($comment, $anchor, ...) aren't Gemini's either.
      if (/^(x-|\$)/i.test(key)) continue;
      if (key === 'const') {
        // Gemini doesn't support `const` — express as a single-value enum.
        // Gemini's enum is TYPE_STRING-only, so coerce non-string consts
        // (boolean discriminators, numeric literals) to their string form
        // rather than producing `enum: [true]` which Gemini rejects.
        const one = _stringifyEnumValue(value);
        if (one !== '') { out.enum = [one]; enumSet = true; }
        continue;
      }
      if (key === 'enum' && Array.isArray(value)) {
        // Same TYPE_STRING constraint applies to `enum` directly. Source
        // schemas with `enum: [true, false]` or `enum: [1, 2, 3]` would
        // otherwise fail with `Invalid value at ...enum[0] (TYPE_STRING)`.
        // Gemini refuses an empty value ("enum[0]: cannot be empty"):
        // Klaviyo's text_decoration lists "" among its choices (2026-12-11).
        const values = value.map(_stringifyEnumValue).filter(v => v !== '');
        if (values.length) { out.enum = values; enumSet = true; }
        continue;
      }
      if (key === 'type' && Array.isArray(value)) {
        // type: ["string", "null"] is JSON Schema 2020 syntax; Gemini
        // wants type as a scalar plus nullable: true for the null case.
        const nonNull = value.filter(t => t !== 'null');
        out.type = nonNull[0] || 'string';
        if (value.includes('null')) out.nullable = true;
        continue;
      }
      out[key] = _sanitizeForGemini(value);
    }
    // Gemini rejects `enum` on a node without `type: "string"` with
    // `only allowed for STRING type`. Source schemas (Klaviyo's MCP for
    // one) put plain `{ enum: [...] }` leaves inside any_of/oneOf
    // branches with no type declared — JSON Schema infers string from
    // the literals, Gemini doesn't. Default the type when an enum was
    // set without one. Existing `type: "boolean"` / `"integer"` / etc.
    // are preserved per #433 (Gemini parses string-encoded enums back
    // to the parent type at function-call time).
    if (enumSet && !out.type) out.type = 'string';
    return out;
  }

  /* ── Coerce tool.schema to a JSONSchema object for the tools param ── */
  function _normalizeSchema(schema) {
    let normalized;
    if (!schema || typeof schema !== 'object') {
      normalized = { type: 'object', properties: {} };
    } else if (schema.type === 'object') {
      normalized = schema;
    } else {
      normalized = { type: 'object', properties: { input: schema } };
    }
    return _sanitizeForGemini(normalized);
  }

  /* ── Build system prompt ──
     Native tool-use (Anthropic tool_use blocks / Gemini functionCall /
     OpenAI tool_calls) is the happy path: the provider API forces the
     call and we never see it as text. The ReAct text protocol below is
     a narrow fallback for providers that don't support native tool-use
     — verified on live 2026-04-23 that Claude 4.6 + Gemini 2.5 Flash
     ignore it when tools are available via the native API. */
  function _buildSystemPrompt(blueprint, toolDescriptions) {
    var hasTools = !!(toolDescriptions && String(toolDescriptions).trim());

    // Nothing resolved (integration not connected yet): a prompt advertising
    // tools that cannot be called confuses the model and the user. Suppress
    // config.tools on a clone so PromptBuilder's informational "Tools
    // available:" line stays out too, and skip the ReAct section entirely.
    var bp = blueprint;
    if (!hasTools && blueprint && blueprint.config
        && Array.isArray(blueprint.config.tools) && blueprint.config.tools.length) {
      bp = Object.assign({}, blueprint, {
        config: Object.assign({}, blueprint.config, { tools: [] }),
      });
    }

    var identity = typeof PromptBuilder !== 'undefined'
      ? PromptBuilder.build(bp)
      : 'You are ' + (bp ? bp.name : 'NICE AI') + ', a ' +
        ((bp && bp.config && bp.config.role) || 'General') + ' agent. ' +
        ((bp && bp.flavor) || '');

    if (!hasTools) return identity;

    return identity + '\n\n' +
      'You have access to the following tools:\n\n' + toolDescriptions + '\n\n' +
      'Call tools via the provider\u2019s native tool-use API. If your API ' +
      'does not support tool-use, fall back to emitting:\n' +
      '  Action: [tool name]\n' +
      '  Action Input: [JSON input]\n' +
      'followed by a Final Answer once you have enough information.';
  }

  /* ── Parse a ReAct-formatted response ── */
  /* `strict` is for a reply from a model that had the tools natively: a
     call counts only when the reply is nothing but the call (an optional
     Thought, then Action and its input; or one JSON object, bare or
     fenced). Anything else is the answer as written, quoted calls and all. */
  function _parseReActResponse(text, { strict = false } = {}) {
    const result = { thought: null, action: null, actionInput: null, finalAnswer: null };

    // Try structured JSON tool call format first (native LLM tool use)
    // Models may return: {"tool_call": {"name": "...", "arguments": {...}}, "thought": "..."}
    // Or: {"action": "...", "action_input": {...}, "thought": "..."}
    const jsonResult = _tryParseStructuredCall(text, { strict });
    if (jsonResult) return jsonResult;

    // Fall back to text-based ReAct parsing

    // Extract Thought
    const thoughtMatch = text.match(/Thought\**[ \t]*:\**\s*([\s\S]*?)(?=\n[ \t>*_#+\-\d.)]*\**[ \t]*(?:Action|Final Answer)\b|$)/i);
    if (thoughtMatch) result.thought = thoughtMatch[1].trim();

    // Check for Final Answer first. It is a label only at the start of a
    // line, and only when what stands before it is the protocol's own
    // (nothing, or a Thought): after ordinary prose, "**Final answer:** 750"
    // is the last line of an answer whose working must not be cut away,
    // and "my final answer: B" mid-sentence is just words.
    const finalMatch = /^[ \t>*_#]*Final Answer\**[ \t]*:\**[ \t]*/im.exec(text);
    if (finalMatch) {
      const before = text.slice(0, finalMatch.index).trim();
      if (!before || /^[ \t>*_#+\-\d.)]*\**[ \t]*(?:Thought|Action)\b/i.test(before)) {
        result.finalAnswer = text.slice(finalMatch.index + finalMatch[0].length).trim();
      } else {
        result.thought = null;
      }
      return result;
    }

    // Action and Action Input count at the start of a line, with the
    // Markdown models wrap them in (**Action:**, "- Action:", "1. Action:",
    // "> Action:"), and never inside a word, so prose like "one transaction:
    // BEGIN …" never reads as a call.
    const LEAD = '^[ \\t>*_#+\\-\\d.)]*\\**[ \\t]*';
    const TAIL = '[ \\t]*\\**[ \\t]*:[ \\t]*\\**[ \\t]*';
    const actionMatch = text.match(new RegExp(LEAD + 'Action(?![ \\t]*Input)' + TAIL + '(\\S[^\\n]*)$', 'im'));
    if (actionMatch) {
      // Strict: nothing but a Thought may stand before the call, and a
      // quoted line ("> Action:") is a quotation.
      const before = text.slice(0, actionMatch.index).trim();
      const ownLine = !/^[ \t]*>/.test(actionMatch[0]);
      const leads = !before || new RegExp(LEAD + 'Thought\\b', 'i').test(before);
      if (strict && !(ownLine && leads)) { result.thought = null; return result; }
      result.action = actionMatch[1].replace(/[*`]+/g, ' ').trim();
    }

    const NEXT = '(?=\\n' + LEAD.slice(1) + '(?:Thought|Action|Final Answer)\\b|(?![\\s\\S]))';
    const inputMatch = text.match(new RegExp(LEAD + 'Action[ \\t]+Input' + TAIL + '([\\s\\S]*?)' + NEXT, 'im'));
    if (inputMatch) {
      const raw = inputMatch[1].trim();
      try {
        result.actionInput = JSON.parse(raw);
      } catch {
        // Strict: an input with words after it is a call being talked
        // about, not made.
        if (strict) return { thought: null, action: null, actionInput: null, finalAnswer: null };
        // Try to extract JSON from the text
        const jsonMatch = raw.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          try {
            result.actionInput = JSON.parse(jsonMatch[0]);
          } catch {
            result.actionInput = { input: raw };
          }
        } else {
          result.actionInput = { input: raw };
        }
      }
    }

    return result;
  }

  /* ── Try to parse structured JSON tool calls from LLM output ──
     Only a reply that IS the object, bare or as one fenced block, counts:
     an object quoted inside an answer (a Redux action, an API example) is
     part of the answer. */
  function _tryParseStructuredCall(text, { strict = false } = {}) {
    if (!text || typeof text !== 'string') return null;
    const asCall = (obj, whole) => {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
      // Format 1: { tool_call: { name, arguments }, thought }
      if (obj.tool_call && typeof obj.tool_call.name === 'string') {
        return { thought: obj.thought || null, action: obj.tool_call.name, actionInput: obj.tool_call.arguments || {}, finalAnswer: null };
      }
      // Format 2: { action, action_input, thought }. The input key is what
      // makes it a call: { "action": "Send the deck", "owner": "Bob" } is data.
      const hasInput = Object.prototype.hasOwnProperty.call(obj, 'action_input') || Object.prototype.hasOwnProperty.call(obj, 'actionInput');
      if (typeof obj.action === 'string' && hasInput && !obj.final_answer) {
        return { thought: obj.thought || null, action: obj.action, actionInput: obj.action_input || obj.actionInput || {}, finalAnswer: null };
      }
      // Format 3: { final_answer, thought }, only as the whole reply
      if (whole && obj.final_answer) {
        const fa = obj.final_answer;
        return { thought: obj.thought || null, action: null, actionInput: null, finalAnswer: typeof fa === 'string' ? fa : JSON.stringify(fa, null, 2) };
      }
      return null;
    };
    const parse = (body) => { try { return JSON.parse(body); } catch { return null; } };
    // The whole reply as one object, bare or fenced.
    let body = text.trim();
    const fenced = body.match(/^```[\w-]*[ \t]*\n([\s\S]*?)\n[ \t]*```$/);
    if (fenced) body = fenced[1].trim();
    if (body.startsWith('{') && body.endsWith('}')) {
      const call = asCall(parse(body), true);
      if (call) return call;
    }
    // Or a fenced call after some prose ("Let me check. ```json {…}```"),
    // from a model with only text to call with. One that had the tools
    // natively is showing an example.
    if (strict) return null;
    for (const m of text.matchAll(/```[\w-]*[ \t]*\n([\s\S]*?)\n[ \t]*```/g)) {
      const inner = m[1].trim();
      if (!inner.startsWith('{') || !inner.endsWith('}')) continue;
      const call = asCall(parse(inner), false);
      if (call) return call;
    }
    return null;
  }

  /* ── Per-provider hard caps on the `tools` array ──
     OpenAI rejects requests with more than 128 function declarations:
       400 Invalid 'tools': array too long. Expected an array with maximum
       length 128, but got an array with length 284 instead.
     Groq behaves the same: a 210-tool schema to gpt-oss-120b fast-fails
     while 128 succeeds (probed live 2026-08-02). The other standard
     providers accepted a 210-tool schema in the same probe and still
     called the right tool (xAI, DeepSeek, Moonshot, NVIDIA), and
     Anthropic and Gemini have no count-based cap in current
     documentation, so their bodies stay untouched.

     When a generic agent (no capability_id, falls through to all-MCP
     tools) lands on a capped provider — either as its declared primary
     or via the runtime fallback chain — sending 200+ tools is a
     guaranteed 400, which _isRetryableError does not rescue. The cap is
     deterministic (first N from the dedup order in _buildExecContext),
     so the same tools win across retries. */
  const PROVIDER_TOOL_LIMITS = {
    openai: 128,
    groq: 128,
  };

  function _providerForModel(modelId) {
    if (!modelId || typeof modelId !== 'string') return null;
    // gpt-oss is Groq-hosted; test it before the generic gpt- prefix.
    if (modelId.startsWith('gpt-oss')) return 'groq';
    // The catalog id for o3 is 'openai-o3'; match both forms so the one
    // provider with a documented 128-tool cap never escapes it.
    if (modelId.startsWith('gpt-') || modelId === 'o3' || modelId.startsWith('openai-o')) return 'openai';
    if (modelId.startsWith('claude-')) return 'anthropic';
    if (modelId.startsWith('gemini-')) return 'google';
    if (modelId.startsWith('grok-')) return 'xai';
    if (modelId.startsWith('llama-')) return 'meta';
    if (modelId.startsWith('deepseek-')) return 'deepseek';
    if (modelId.startsWith('kimi-')) return 'moonshot';
    return null;
  }

  function _capToolsForModel(modelId, tools) {
    if (!Array.isArray(tools) || tools.length === 0) return tools;
    const provider = _providerForModel(modelId);
    const limit = provider && PROVIDER_TOOL_LIMITS[provider];
    if (!limit || tools.length <= limit) return tools;
    console.warn('[AgentExecutor] Truncating tools for', modelId, '(' + provider + '): ' + tools.length + ' → ' + limit + '. Generic-agent / capability_id-missing path is sending more tools than the provider accepts. First ' + limit + ' kept in dedup order.');
    return tools.slice(0, limit);
  }

  /* ── Call LLM via nice-ai edge function ──
     Passes `tools` when the executor has a tools schema so nice-ai can
     translate to each provider's native tool-use API (Anthropic tool_use,
     Gemini function_declarations, OpenAI tools). Returns the raw content
     (string or canonical parts array) + stop_reason for the executor to
     decide whether to loop.

     Auto-fallback: on transient/availability errors (503/429/404) walks
     LLMConfig.fallbackChain in capability order, capped at MAX_FALLBACKS.
     Tool count is capped per-provider on every call (primary + each
     fallback) since the fallback chain can cross provider families. */
  async function _callLLM(blueprint, systemPrompt, messages, spaceshipId, toolsSchema, callOpts) {
    // A model on the user's own key (desktop app) is called as given: no
    // plan check, no NICE fallback chain, no nice-ai. A LaForge model the
    // user pays for with their key goes to its twin there (LLMConfig
    // .resolve); the blueprint keeps the catalog id.
    const picked = blueprint && blueprint.config && blueprint.config.llm_engine;
    if (picked && typeof OwnKeys !== 'undefined' && OwnKeys.ready) { try { await OwnKeys.ready(picked); } catch {} }
    if (picked && typeof OwnKeys !== 'undefined' && OwnKeys.blocked && OwnKeys.blocked(picked)) throw new Error(OwnKeys.unavailable(picked));
    const engine = typeof LLMConfig !== 'undefined' && LLMConfig.resolve ? LLMConfig.resolve(picked) : picked;
    const ownKey = _isOwnKeyModel(engine);
    if (!ownKey && (typeof SB === 'undefined' || !SB.functions)) {
      throw new Error('SB.functions not available');
    }

    let llmConfig = {};
    if (ownKey) {
      const cfg = blueprint.config;
      // (engine, not cfg.llm_engine: it may be the resolved twin.)
      // max_tokens is left to the desktop host, which knows each provider's
      // limits, unless the agent sets one (as LLMConfig.forBlueprint reads it).
      const cap = cfg.model_profile && cfg.model_profile.max_output_tokens;
      llmConfig = { model: engine, temperature: cfg.temperature, max_tokens: (typeof cap === 'number' && cap > 0) ? Math.round(cap) : (cfg.max_tokens || null), fallbackChain: [] };
    } else if (typeof LLMConfig !== 'undefined' && blueprint) {
      llmConfig = LLMConfig.forBlueprint(blueprint);
    }

    const apiMessages = [{ role: 'system', content: systemPrompt }, ...messages];
    const messagesFor = (modelId) => _fitWindow(_wordsInResults(_prepToolImages(apiMessages, modelId), modelId), modelId, toolsSchema);
    const primaryModel = llmConfig.model || 'gemini-2-5-flash';
    let requestBody = {
      model:          primaryModel,
      messages:       messagesFor(primaryModel),
      temperature:    llmConfig.temperature || 0.3,
      max_tokens:     llmConfig.max_tokens || (ownKey ? undefined : 2048),
      // Blueprint-assigned model: if the user can't pay for it, fall back to
      // Gemini Flash inside nice-ai and surface a toast. Without this, the
      // catalog's llm_engine would 402 every dispatch for non-subscribers.
      // Renewals, backoff and fallback reuse this body. A new send or the
      // next step after a tool calls _callLLM again and gets a fresh ID.
      ...(ownKey ? {} : { auto_downgrade: true, billing_step_id: Utils.billingStepId() }),
      // The model searches the web with its own provider's tool (nice-ai, or
      // the desktop host for a model on the user's own key).
      ...(callOpts && callOpts.webSearch ? { web_search: true } : {}),
      // How hard the model thinks (TokenConfig effort level). nice-ai prices
      // the reply by it and says which level ran and what it cost.
      // On the user's key the desktop app sends it as the provider names it.
      ...(callOpts && callOpts.effort ? { effort: callOpts.effort } : {}),
    };
    // A plain reply (no tools, no web search, which nice-ai can't stream) to
    // a caller that shows it as it is written comes streamed: the text
    // arrives in pieces through onDelta, and Max can run (nice-ai runs it as
    // High on a reply that isn't streamed).
    // On the user's key the desktop app streams it (OwnKeys.chatStream).
    const canStreamHere = !ownKey || (typeof OwnKeys !== 'undefined' && OwnKeys.canStream && OwnKeys.canStream());
    const streamOpts = (canStreamHere && callOpts && typeof callOpts.onDelta === 'function'
      && !requestBody.web_search && !(Array.isArray(toolsSchema) && toolsSchema.length))
      ? { onDelta: callOpts.onDelta, onMeta: callOpts.onMeta, shouldStop: callOpts.shouldStop }
      : null;
    if (streamOpts && !ownKey) requestBody.stream = true;
    if (Array.isArray(toolsSchema) && toolsSchema.length > 0) {
      // noTools models (tool passthrough unverified through nice-ai's
      // translator) get no native schema on the PRIMARY call either — the
      // system prompt's ReAct fallback still lets them call tools as text.
      // Previously only fallback calls honored the flag.
      const chainEntry = (typeof LLMConfig !== 'undefined' && LLMConfig.CAPABILITY_CHAIN)
        ? LLMConfig.CAPABILITY_CHAIN.find(m => m.id === requestBody.model)
        : null;
      if (!chainEntry || !chainEntry.noTools) {
        requestBody.tools = _capToolsForModel(requestBody.model, toolsSchema);
      }
    }

    const _activity = (typeof LLMActivity !== 'undefined')
      ? LLMActivity.start(requestBody.model, blueprint?.id || blueprint?.name || null)
      : null;
    let _activityTokens = 0;

    try {
      const shouldStop = callOpts && typeof callOpts.shouldStop === 'function' ? callOpts.shouldStop : null;
      let { data, error } = await _invokeWithBackoff(requestBody, streamOpts, shouldStop);
      if (!ownKey && error && error.context && error.context.status === 401) {
        if (shouldStop?.() || !await _renewSession() || shouldStop?.()) throw new Error('Your sign-in has ended. Sign in again, then press Retry.');
        ({ data, error } = await _invokeWithBackoff(requestBody, streamOpts, shouldStop));
      }

      // Whether a model on the user's own server or key takes tools, only
      // that server knows. One that doesn't is asked again without them,
      // like a noTools model above. Where tools are the whole point
      // (needsTools), the user is told instead.
      const said = ownKey && error && requestBody.tools ? String(error.message || '') : '';
      const cannot = /not support (tools?|function)|support tool use|\b(tools?|function)( calling| use)?\W{1,3}(is|are) not (supported|enabled)/i.test(said);
      if (callOpts && callOpts.needsTools) {
        if (cannot) throw new Error(`${OwnKeys.label(engine)} can't use tools, which ${callOpts.needsTools} needs. Pick another model.`);
      } else if (cannot || /tools? (param|choice) requires/i.test(said)) {
        requestBody = { ...requestBody, tools: undefined };
        ({ data, error } = await _invokeWithBackoff(requestBody, streamOpts, shouldStop));
      }

      // Walk LLMConfig.fallbackChain on retryable errors (503/429/404 — see
      // _isRetryableError). Stops on success, non-retryable error, or cap.
      const fallbackChain = llmConfig.fallbackChain || [];
      const MAX_FALLBACKS = 3;
      let tried = 0;
      let prevModel = requestBody.model;
      // By the names the model menu shows, not their ids.
      const named = (id) => (typeof LLMConfig !== 'undefined' && LLMConfig.label ? LLMConfig.label(id) : id);
      // Whether the request that was answered carried the tools natively.
      let nativeTools = Array.isArray(requestBody.tools) && requestBody.tools.length > 0;
      // Whether each one refused the request itself (503): a long wait (429) is not that.
      const refuses = async (err) => err?.context?.status === 503 && await _wantsAnotherModel(err);
      let refused = await refuses(error);
      // DeepSeek takes back only the tool calls it made itself (checked
      // live 2026-12-09: another model's calls, or its own renamed, are
      // refused), so it can't carry on a run another model started.
      const othersCalls = !/^deepseek/.test(String(primaryModel)) && apiMessages.some(m => Array.isArray(m.content) && m.content.some(p => p && p.type === 'tool_use'));
      for (const fb of fallbackChain) {
        if (tried >= MAX_FALLBACKS || (shouldStop && shouldStop())) break;
        if (!((error || data?.error) && _isRetryableError(error, data))) break;
        if (othersCalls && /^deepseek/.test(fb.id)) continue;
        if (!_readsAsMuch(fb.id, primaryModel, apiMessages)) continue;
        if (typeof Notify !== 'undefined') {
          Notify.send({ title: 'Switching model', message: named(prevModel) + ' is unavailable. Trying ' + named(fb.id) + '.', type: 'info' });
        }
        const fbBody = fb.noTools
          ? { ...requestBody, model: fb.id, tools: undefined }
          : { ...requestBody, model: fb.id, tools: _capToolsForModel(fb.id, toolsSchema) };
        fbBody.messages = messagesFor(fb.id);
        const fbRes = await _invokeWithBackoff(fbBody, streamOpts, shouldStop);
        data  = fbRes.data;
        error = fbRes.error;
        prevModel = fb.id;
        nativeTools = Array.isArray(fbBody.tools) && fbBody.tools.length > 0;
        refused = refused && await refuses(error);
        tried++;
      }

      // Every model tried is busy. The last one's words name a maker nobody
      // picked, and say to switch: what was just done. Where all refused the
      // request itself (a file or a length none takes), waiting changes nothing.
      if (tried && (error || data?.error) && _isRetryableError(error, data)) {
        throw new Error(`${named(primaryModel)} and ${tried > 1 ? 'the others tried' : named(prevModel)} can't ${refused
          ? 'take this message. Try a shorter one, or one without files.' : 'answer right now. Try again in a minute.'}`);
      }

      if (error) {
        let body = null;
        if (error.context && typeof error.context.json === 'function') {
          try { body = await error.context.json(); } catch { /* not JSON */ }
        }
        if (body && typeof Subscription !== 'undefined' && Subscription.creditPage) body.error = Subscription.creditPage(body.error, body.code);
        if (body && body.code && typeof Subscription !== 'undefined' && Subscription.handleBillingError) {
          Subscription.handleBillingError(body);
        }
        if (body && body.code === 'price_changed' && body.rates && typeof TokenConfig !== 'undefined' && TokenConfig.raiseRate) TokenConfig.raiseRate(prevModel, body.rates);
        // Signed out from another device: asked who this is, the server says
        // so, and the sign-in window opens (nice.js). The reply says it too.
        if (body && body.error === 'Unauthorized' && error.context.status === 401 && typeof SB !== 'undefined' && SB.auth && SB.auth.checkUser) {
          SB.auth.checkUser().catch(() => {});
          body.error = 'Your sign-in had ended. Sign in and try again.';
        }
        // body.error can be a nested object ({message, code, details}) when an
        // upstream provider error gets forwarded as-is. `new Error(obj)` would
        // coerce that to literal '[object Object]' — flatten it first.
        const failed = new Error(_coerceErrorMessage(body && body.error)
          || (typeof error === 'string' ? error : null)
          || _coerceErrorMessage(error && error.message)
          || 'Edge function error');
        // One that broke part way was charged for what it wrote.
        if (error.cost) failed.call = { model: prevModel, downgraded: false, cost: error.cost };
        if (error.context?.status === 409 && (body?.reason === 'billing_step_pending' || body?.reason === 'billing_step_charged')) {
          failed.billingStepConflict = true;
        }
        throw failed;
      }
      if (!data || data.error) throw new Error(data?.error || 'Empty response');

      // v85 auto_downgrade: nice-ai fell back to Gemini Flash because the
      // user can't pay for the catalog-assigned model. Surface a one-shot
      // toast (deduped per from-model in Subscription.handleDowngrade).
      if (data.downgraded && typeof Subscription !== 'undefined' && Subscription.handleDowngrade) {
        Subscription.handleDowngrade(data.downgraded);
      }

      const rawContent = data.content ?? '';
      const tokensUsed = data.usage
        ? ((data.usage.input_tokens || 0) + (data.usage.output_tokens || 0))
        : Math.floor(JSON.stringify(rawContent).length / 4);
      _activityTokens = tokensUsed;

      // A reply that was asked to search: the pages it cited, Google's
      // Search suggestions, and why it couldn't search if it couldn't.
      const search = requestBody.web_search ? {
        citations: Array.isArray(data.citations) ? data.citations : [],
        ...(typeof data.search_suggestions === 'string' ? { suggestions: data.search_suggestions } : {}),
        ...(data.web_search && data.web_search.note ? { note: String(data.web_search.note) } : {}),
      } : null;

      // The model that answered, by its LaForge id: a fallback's, or the
      // free model nice-ai switched to when the user couldn't pay for this
      // one. Callers price a reply by it (nice-ai debits nothing on a
      // downgrade).
      const answeredBy = data.downgraded && data.downgraded.to
        ? (typeof LLMConfig !== 'undefined' && LLMConfig.canonicalize ? LLMConfig.canonicalize(data.downgraded.to) : data.downgraded.to)
        : prevModel;

      // The model declined: an error that says it (as the desktop app has it
      // on the user's own key), not an empty reply or the part of one it had
      // written. Only GPT's words, sent whole, are its answer: why not.
      if (data.stop_reason === 'refusal' && (streamOpts || /^claude-/.test(answeredBy) || !_normalizeContentParts(rawContent).some(p => p.type !== 'text' || p.text.trim()))) {
        throw Object.assign(new Error('The model declined to answer this. Try other words or another model.'),
          data.cost ? { call: { model: answeredBy, downgraded: !!data.downgraded, cost: data.cost } } : {});
      }

      return {
        content:    rawContent,
        stopReason: data.stop_reason || 'end_turn',
        // The balance paid for a shorter reply than this one could be.
        limitedByCredit: !!data.limited_by_credit,
        model:      data.model || llmConfig.model,
        answeredBy,
        nativeTools,
        downgraded: !!data.downgraded,
        // What nice-ai charged, in dollars, for the tokens the reply used:
        // { micros, tokens_in, tokens_out, cached, thinking, searches }.
        ...(data.cost && typeof data.cost.micros === 'number' ? { cost: data.cost } : {}),
        tokensUsed,
        // The input the provider counted (the context window used), when it said.
        ...(data.usage && data.usage.input_tokens > 0 ? { inputTokens: data.usage.input_tokens } : {}),
        // And the tokens it wrote, so a free reply can say what it used too.
        ...(data.usage && data.usage.output_tokens > 0 ? { outputTokens: data.usage.output_tokens } : {}),
        ...(search ? { search } : {}),
      };
    } finally {
      if (_activity) _activity.end({ totalTokens: _activityTokens });
    }
  }

  /* Returns true for errors that warrant a model swap.
     YES — 404 (model not found, e.g. stale id like 'claude-4' before #515 alias),
           429 (rate limit), 503 (overload).
     NO  — 402 (billing — handled by Subscription.handleBillingError, never auto-upgrade
           a paying user to a model on a different pool),
           400/401/403 (validation/auth — same problem on every model). */
  function _isRetryableError(error, data) {
    if (error && error.final) return false; // charged already: see _invokeStream
    const httpStatus = error?.context?.status;
    if (httpStatus === 402 || httpStatus === 400 || httpStatus === 401 || httpStatus === 403 || httpStatus === 409) return false;
    if (httpStatus === 404 || httpStatus === 429 || httpStatus === 503) return true;
    const msg = String(
      _coerceErrorMessage(data?.error) ||
      _coerceErrorMessage(error?.message) ||
      ''
    );
    return /\b(404|429|503)\b|overload|unavailable|high.?demand|rate.?limit|capacity|not.?found|unknown.?model/i.test(msg);
  }

  /* Backoff base (ms) for same-model retries. Zeroed under Vitest so retry
     tests stay fast; real browsers (where `process` is undefined) get the
     full backoff. */
  const _RETRY_BASE_MS = (typeof process !== 'undefined' && process.env && process.env.VITEST) ? 0 : 600;

  /* True only for TRANSIENT overload (503/429) — the SAME model usually
     succeeds on a short retry, so back off and retry in place before walking
     the fallbackChain (which may be empty: a model on the user's own key).
     404/unknown-model is not transient (needs a model swap) so it skips
     straight to fallback. Keep in sync with ship-log.js. */
  function _isTransientOverload(error, data) {
    if (error && error.final) return false;
    const httpStatus = error?.context?.status;
    if (httpStatus === 409) return false; // A pending or charged step must not be sent again.
    if (httpStatus === 503 || httpStatus === 429) return true;
    if (httpStatus === 404) return false;
    const msg = String(_coerceErrorMessage(data?.error) || _coerceErrorMessage(error?.message) || '');
    if (/\b404\b|not.?found|unknown.?model/i.test(msg)) return false;
    return /\b(429|503)\b|overload|unavailable|high.?demand|rate.?limit|capacity/i.test(msg);
  }

  /* nice-ai says the model won't take this request soon (too large for its
     limit, or a long wait asked): straight to the fallback chain, no retry. */
  async function _wantsAnotherModel(error) {
    const ctx = error && error.context;
    if (!ctx || typeof ctx.clone !== 'function') return false;
    try {
      const body = await ctx.clone().json();
      return !!body && body.reason === 'try_another_model';
    } catch { return false; }
  }

  /* Invoke nice-ai with bounded same-model exponential backoff on transient
     overload (up to 3 attempts: immediate, +600ms, +1200ms). Stop ends it. */
  async function _invokeWithBackoff(body, streamOpts, shouldStop) {
    // A streamed reply on the user's key is never sent twice: each attempt
    // is billed to their key, and one that broke part way is an error.
    if (_isOwnKeyModel(body.model) && streamOpts) return _invokeOwnKey(body, streamOpts);
    // What the app shows the model costs: nice-ai says so first when it is more now.
    const rates = typeof TokenConfig !== 'undefined' && TokenConfig.rateFor && !_isOwnKeyModel(body.model) && TokenConfig.rateFor(body.model);
    if (rates) body = { ...body, shown_rates: rates };
    const invoke = _isOwnKeyModel(body.model) ? (b) => _invokeOwnKey(b, null, shouldStop)
      : streamOpts ? (b) => _invokeStream(b, streamOpts)
      : (b) => SB.functions.invoke('nice-ai', { body: b });
    let res = await invoke(body);
    for (let i = 1; i <= 2; i++) {
      if (!((res.error || res.data?.error) && _isTransientOverload(res.error, res.data))) break;
      if (await _wantsAnotherModel(res.error)) break;
      await new Promise(r => setTimeout(r, _RETRY_BASE_MS * Math.pow(2, i - 1)));
      if (shouldStop && shouldStop()) break;
      res = await invoke(body);
    }
    return res;
  }

  /* A streamed reply from nice-ai, read as it comes and handed back in the
     shape SB.functions.invoke gives, so the retry, fallback and billing
     handling above apply unchanged: a refusal (not 2xx) comes back as
     { error } with the response as `context`, like a FunctionsHttpError.
     nice-ai's stream is Server-Sent Events: Anthropic's own events for
     Claude, its normalized ones (content_block_delta, usage, message_stop)
     for the rest, a first `meta` event (downgraded, effort) and comment
     lines as a heartbeat. onDelta gets the whole text so far; shouldStop
     ends the read at once (checked on a timer too, as a long think can be
     quiet), keeping what arrived.

     nice-ai charges once a stream starts. So a failure inside the stream
     (an error event, a broken read, after text or before any) comes back
     as a final error, never retried or handed to a fallback: each new
     attempt would be charged again. A reply cut off part way is an error
     too, not a finished reply, and so is one that ends with no
     message_stop: the provider broke off. */
  const FIRST_READ_MS = 1500;
  // A stream with nothing on it for this long, not even the heartbeat, is
  // dead. Counted in ticks: a computer that slept has not been waiting.
  const QUIET_TICK_MS = 5000, QUIET_TICKS = 12;
  // After Stop, how long to look for the charge nice-ai writes when it
  // settles the stopped reply (ms between reads). It comes at once, but for
  // an answer that followed a long think: nice-ai listens on for up to 20s
  // for the count of what that used.
  const SETTLE_WAITS = [300, 500, 800, 1200, 1700, 7000, 11500];
  // The longest a reply whose connection broke waits for that charge before
  // the user hears that it broke.
  const BROKE_WAIT_MS = 1000;

  /* What a stopped reply in dollars was charged: the charge row nice-ai
     writes for its hold (named in the stream's meta event) once the stream
     is cut. The server's own charge (a $0 one too), never an estimate; null
     when no row comes in time (not settled yet, or the hold was released). */
  async function _settledCost(holdId) {
    const client = SB.client;
    if (!holdId || !client || typeof client.from !== 'function') return null;
    for (const ms of SETTLE_WAITS) {
      await new Promise(r => setTimeout(r, ms));
      try {
        const { data, error } = await client.from('credit_transactions')
          .select('amount_micros, tokens_in, tokens_out, tokens_cached, tokens_thinking, searches')
          .eq('type', 'charge').eq('hold_id', holdId).limit(1);
        if (error) return null;
        const row = Array.isArray(data) ? data[0] : data;
        if (row) {
          return {
            micros: Math.abs(Number(row.amount_micros) || 0),
            tokens_in: Number(row.tokens_in) || 0, tokens_out: Number(row.tokens_out) || 0,
            cached: Number(row.tokens_cached) || 0, thinking: Number(row.tokens_thinking) || 0,
            searches: Number(row.searches) || 0,
          };
        }
      } catch { return null; }
    }
    return null;
  }
  async function _invokeStream(body, { onDelta, shouldStop, onMeta } = {}, again = false) {
    let res;
    try {
      const client = SB.client || {};
      const { data: { session } = {} } = client.auth ? await client.auth.getSession() : { data: {} };
      const key = client.supabaseKey;
      const base = client.functionsUrl ? String(client.functionsUrl.href || client.functionsUrl).replace(/\/$/, '') : '';
      res = await Utils.fetchWithin(base + '/nice-ai', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + ((session && session.access_token) || key || ''),
          ...(key ? { apikey: key } : {}),
        },
        body: JSON.stringify(body),
      });
    } catch (err) {
      return { data: null, error: { message: (err && err.message) || 'Network error' } };
    }
    if (!res.ok) {
      const error = { name: 'FunctionsHttpError', message: 'Edge Function returned a non-2xx status code', context: res };
      if (res.status !== 409 && !again && typeof TwoStep !== 'undefined' && await TwoStep.asked(error) && !shouldStop?.()) return _invokeStream(body, { onDelta, shouldStop, onMeta }, true);
      return { data: null, error };
    }
    if (!res.body || !String(res.headers.get('Content-Type') || '').includes('text/event-stream')) {
      // Answered whole after all: read it as invoke would.
      try { return { data: await res.json(), error: null }; } catch { return { data: null, error: { message: 'Empty response' } }; }
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let stopped = false;
    // The first chunk is read whatever Stop says: nice-ai sends its `meta`
    // event (a downgrade, the effort level's price) first thing, and has
    // already charged the reply, so the caller needs it to show the cost.
    // If none comes within FIRST_READ_MS there is none to wait for.
    let firstDone = false;
    const t0 = Date.now();
    const first = reader.read().finally(() => { firstDone = true; });
    const stopTimer = shouldStop ? setInterval(() => {
      if (!stopped && ((firstDone && (sawEvent || !buf)) || Date.now() - t0 > FIRST_READ_MS) && shouldStop()) { stopped = true; reader.cancel().catch(() => {}); }
    }, 250) : null;
    // It says what the reply was charged: the provider bills what it read.
    const final = (message) => ({ data: null, error: { message, final: true, ...(meta.cost ? { cost: meta.cost } : {}) } });
    let buf = '', text = '', stop = 'end_turn', inTok = 0, outTok = 0, failure = null;
    const meta = {};
    const handle = (raw) => {
      let event = 'message', data = '';
      for (const line of raw.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      if (!data) return;
      let p;
      try { p = JSON.parse(data); } catch { return; }
      if (event === 'meta') {
        Object.assign(meta, p);
        if (onMeta) { try { onMeta({ ...meta }); } catch { /* the caller's own */ } }
        return;
      }
      // nice-ai's last word on a streamed reply: what it cost.
      if (event === 'cost' && p && p.cost) { meta.cost = p.cost; return; }
      if (p.type === 'content_block_delta' && p.delta && p.delta.type === 'text_delta' && typeof p.delta.text === 'string') {
        text += p.delta.text;
        if (onDelta) onDelta(text);
      } else if (p.type === 'message_start' && p.message && p.message.usage) {
        inTok = Math.max(inTok, p.message.usage.input_tokens || 0);
        outTok = Math.max(outTok, p.message.usage.output_tokens || 0);
      } else if (p.type === 'message_delta') {
        if (p.usage) outTok = Math.max(outTok, p.usage.output_tokens || 0);
        if (p.delta && p.delta.stop_reason) stop = p.delta.stop_reason;
      } else if (p.type === 'usage' && p.usage) {
        inTok = Math.max(inTok, p.usage.input_tokens || 0);
        outTok = Math.max(outTok, p.usage.output_tokens || 0);
      } else if (p.type === 'message_stop') {
        ended = true;
      } else if (p.type === 'error' || event === 'error') {
        failure = _coerceErrorMessage(p.error) || p.message || 'The model stopped with an error.';
      }
    };
    let ended = false; // a message_stop came, so the reply is whole
    let sawEvent = false; // a whole event has been read
    let quiet = 0;
    const quietTimer = setInterval(() => {
      if (++quiet < QUIET_TICKS) return;
      clearInterval(quietTimer);
      failure = failure || 'The model stopped answering. Try again.';
      reader.cancel().catch(() => {});
    }, QUIET_TICK_MS);
    try {
      // Within the first FIRST_READ_MS, a Stop waits for the first whole
      // event (meta), even if it comes in pieces; after that, Stop is at once.
      const inTime = (read) => {
        const left = FIRST_READ_MS - (Date.now() - t0);
        if (left <= 0) return Promise.resolve(null);
        let wait;
        return Promise.race([read, new Promise(r => { wait = setTimeout(() => r(null), left); })]).finally(() => clearTimeout(wait));
      };
      for (let n = 0; ; n++) {
        let chunk;
        const asked = shouldStop && shouldStop();
        if (asked && (n > 0 && (sawEvent || !buf))) { stopped = true; reader.cancel().catch(() => {}); break; }
        const read = n === 0 ? first : reader.read();
        chunk = asked ? await inTime(read) : await read;
        quiet = 0;
        if (!chunk) { stopped = true; reader.cancel().catch(() => {}); break; }
        const { done, value } = chunk;
        if (done) break;
        buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n');
        let cut;
        while ((cut = buf.indexOf('\n\n')) !== -1) {
          handle(buf.slice(0, cut));
          buf = buf.slice(cut + 2);
          sawEvent = true;
        }
      }
      if (buf.trim()) handle(buf);
      // Stopped while the first chunk was read: what it held still counts
      // (its meta), and Stop wins from here.
      if (!stopped && shouldStop && shouldStop()) stopped = true;
    } catch (err) {
      if (!stopped) failure = failure || (err && err.message) || 'The reply was cut off.';
    } finally {
      if (stopTimer) clearInterval(stopTimer);
      clearInterval(quietTimer);
    }
    // Stopped by the caller, or broken off: a reply in dollars is still
    // charged for what it used (nice-ai settles it when the stream is cut),
    // so read that charge to show it. A reply moved to the free model
    // (nice-ai's auto_downgrade only ever moves to it) is priced free;
    // nothing to read.
    if ((stopped || !ended) && !meta.cost && !meta.downgraded && typeof meta.hold === 'string') {
      const read = _settledCost(meta.hold);
      const cost = await (stopped ? read : Promise.race([read, new Promise(r => setTimeout(() => r(null), BROKE_WAIT_MS))]));
      if (cost) meta.cost = cost;
    }
    if (!stopped && failure) return final(text ? `The reply was cut off: ${failure}` : failure);
    if (!stopped && !ended) return final(text ? 'The reply was cut off before it finished.' : 'The model sent back an empty reply.');
    // Stopped or whole: what arrived, for the caller to drop or keep.
    return {
      data: {
        content: [{ type: 'text', text }],
        stop_reason: stop,
        model: body.model,
        usage: { input_tokens: inTok, output_tokens: outTok },
        ...(meta.downgraded ? { downgraded: meta.downgraded } : {}),
        ...(meta.effort !== undefined ? { effort: meta.effort } : {}),
        ...(meta.cost ? { cost: meta.cost } : {}),
        ...(meta.limited_by_credit ? { limited_by_credit: true } : {}),
      },
      error: null,
    };
  }

  /* Models on the user's own API keys are named 'byo:<provider>:<model>'
     and called through the desktop host (desktop/llm-host.js), which holds
     the key and answers in nice-ai's shape. Its { code, message, status }
     failures come back as { error } with the status where the retry rules
     look for it. */
  function _isOwnKeyModel(id) {
    return typeof id === 'string' && id.startsWith('byo:');
  }

  /* ── Images from tools ──
     A tool can return images (browser_screenshot) as data URLs in
     `__images`. They ride in the tool-result turn as image parts after the
     tool results, marked `_toolImage`, so every provider reads them: Claude
     takes an image after its tool_result, OpenAI-style APIs after the tool
     messages, Gemini beside the functionResponse. Each call sends only the
     latest MAX_TOOL_IMAGES; a model that can't see images gets a line of
     text instead, and so does a reply that called the tool in text form.
     A model ModelCatalog doesn't know counts as blind: safe, if quiet. A model on the user's own key counts as seeing: the
     desktop host knows each provider's models and leaves images out there.
     With keepToolTurns, images the user attached count the same way. */
  const MAX_TOOL_IMAGES = 2;
  const _IMAGE_GONE = '[An earlier screenshot was left out to save space.]';
  const _IMAGE_TEXT_PATH = '[A picture came back, but replies written as text cannot carry images. If you have browser_read, use it for the page as text.]';
  const _IMAGE_BLIND = '[A picture came back, but this model cannot see images. If you have browser_read, use it for the page as text.]';
  const _DATA_IMAGE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

  function _modelSees(id) {
    if (_isOwnKeyModel(id)) return true;
    const m = typeof ModelCatalog !== 'undefined' && ModelCatalog.getById ? ModelCatalog.getById(id) : null;
    return !!(m && m.vision);
  }

  /** A tool's result without its images, and the images: { result, images }. */
  function _splitToolImages(result) {
    if (!result || typeof result !== 'object' || !Array.isArray(result.__images)) return { result, images: [] };
    const { __images, ...rest } = result;
    // Nothing but words beside the pictures: they go as words, not as JSON.
    const words = Object.keys(rest).length === 1 && typeof rest.text === 'string' ? rest.text : rest;
    return { result: words, images: __images.filter(u => typeof u === 'string' && _DATA_IMAGE.test(u)) };
  }

  /** The messages as sent to `modelId`: for Gemma, words that follow a tool's result go into that result. It takes them for its own and writes on from them (seen live 2026-12-25), where the other models follow them better beside it. Never changes `messages`. */
  function _wordsInResults(messages, modelId) {
    if (!/gemma/i.test(String(modelId))) return messages;
    return messages.map(m => {
      if (!m || !Array.isArray(m.content)) return m;
      const content = [];
      for (const p of m.content) {
        const last = content[content.length - 1];
        if (p && p.type === 'text' && last && last.type === 'tool_result') content[content.length - 1] = { ...last, content: `${last.content}\n\n${p.text}` };
        else content.push(p);
      }
      return { ...m, content };
    });
  }

  /** The messages as sent to `modelId`: tool images past the latest few, or all of them for a model that can't see, become text. Never changes `messages`. */
  function _prepToolImages(messages, modelId) {
    if (!messages.some(m => m && Array.isArray(m.content) && m.content.some(p => p && p._toolImage))) return messages;
    const sees = _modelSees(modelId);
    let kept = 0;
    const out = messages.slice();
    for (let i = out.length - 1; i >= 0; i--) {
      const m = out[i];
      if (!m || !Array.isArray(m.content) || !m.content.some(p => p && p._toolImage)) continue;
      const parts = m.content.slice();
      for (let j = parts.length - 1; j >= 0; j--) {
        const p = parts[j];
        if (!p || !p._toolImage) continue;
        // Which call it came from goes only to the desktop host (own keys),
        // which reads it; nice-ai gets the parts as before.
        const tag = p._for && _isOwnKeyModel(modelId) ? { _for: p._for } : {};
        if (sees && kept < MAX_TOOL_IMAGES) { kept++; parts[j] = { type: 'image_url', image_url: { url: p.image_url.url }, ...tag }; }
        else parts[j] = { type: 'text', text: sees ? _IMAGE_GONE : _IMAGE_BLIND, ...tag };
      }
      out[i] = { ...m, content: parts };
    }
    return out;
  }

  /* Whether a model reads each file in the conversation that the one picked
     reads. One that can't would answer as if the file was not there. */
  function _readsAsMuch(id, picked, messages) {
    const card = (x) => (typeof ModelCatalog !== 'undefined' && ModelCatalog.getById && ModelCatalog.getById(x)) || {};
    const has = card(id), had = card(picked);
    const needs = (p) => p.type === 'document' ? 'pdf'
      : p.type === 'media' ? (/^data:video\//.test(p.media.url) ? 'video' : 'audio')
      : p.type === 'image_url' && !p._toolImage ? 'vision' : null;
    return !messages.some(m => Array.isArray(m.content) && m.content.some(p => p && had[needs(p)] && !has[needs(p)]));
  }

  /* shouldStop: for a reply that is not shown as it is written (one with
     tools or web search: every step of Code). It goes by the same route as
     a streamed one, which the desktop app can stop at the provider, so
     Stop ends the request (and what the key is billed for) instead of
     waiting out a slow model. The app answers it whole. */
  async function _invokeOwnKey(body, streamOpts, shouldStop) {
    const llm = typeof window !== 'undefined' && window.NiceDesktop && window.NiceDesktop.llm;
    if (!llm) return { data: null, error: { message: 'Models on your own API key run in the LaForge desktop app.' } };
    try {
      if (streamOpts && typeof OwnKeys !== 'undefined' && OwnKeys.chatStream) return { data: await OwnKeys.chatStream(body, streamOpts), error: null };
      if (!streamOpts && typeof shouldStop === 'function' && typeof OwnKeys !== 'undefined' && OwnKeys.chatStream && OwnKeys.canStream && OwnKeys.canStream()) {
        return { data: await OwnKeys.chatStream(body, { shouldStop }), error: null };
      }
      if (typeof OwnKeys !== 'undefined' && OwnKeys.chat) return { data: await OwnKeys.chat(body, { shouldStop }), error: null };
      return { data: await llm.chat(body), error: null };
    } catch (e) {
      return { data: null, error: { message: (e && e.message) || String(e), code: e && e.code, context: { status: e && e.status } } };
    }
  }

  /* ── Single-shot fallback (no tools, just call ShipLog directly) ── */
  // replyMeta marks the answer row as the run's answer (execute() already
  // logged the request), so the team cards can pair the two.
  async function _singleShot(blueprint, prompt, spaceshipId, startMs, attachments, replyMeta) {
    if (typeof ShipLog !== 'undefined') {
      const id = blueprint && blueprint.id;
      let result;
      try {
        result = await ShipLog.execute(spaceshipId, blueprint, prompt, { attachments, replyMeta });
      } catch (err) {
        // The request is logged; log why it got no answer, which also marks
        // the agent idle (as the tool loop's turn_error does).
        _logToShipLog(spaceshipId, id, 'agent', 'Error: ' + ((err && err.message) || 'The agent could not answer.'),
          Object.assign({}, replyMeta || {}, { event: 'turn_error' }));
        throw err;
      }
      // ShipLog writes this answer itself, so say the agent is done here,
      // as _logToShipLog does for the tool loop.
      _emitActivity(id, { event: 'final_answer' });
      return {
        steps: [],
        finalAnswer: result ? result.content : 'No response from agent.',
        metadata: {
          totalTokens: result && result.metadata ? result.metadata.tokens_used : 0,
          duration:    Date.now() - startMs,
          stepsUsed:   0,
          maxSteps:    0,
          toolsAvailable: [],
          singleShot:  true,
        },
      };
    }
    throw new Error('ShipLog not available for single-shot execution');
  }

  /* ── Detect tools with external side effects ──
     The heuristic (SIDE_EFFECT_PATTERNS) is the registry's SSOT now — the
     shared dispatch point that enforces the approval gate. This delegates so
     the agent loop, the Integrations pill labels, and the bus all agree on
     what counts as a write. ToolRegistry loads before AgentExecutor (script
     order + hard dependency), so it is always present at call time. */
  function _isSideEffectTool(toolId, hints) {
    return typeof ToolRegistry !== 'undefined' && typeof ToolRegistry.isSideEffect === 'function'
      ? ToolRegistry.isSideEffect(toolId, hints)
      : false;
  }

  /* The server turned the sign-in away: renewed, as only its key may have
     run out. One the sign-in service won't renew is over (ended on another
     device), so it goes here too, and the sign-in window opens (nice.js,
     SIGNED_OUT). */
  async function _renewSession() {
    const auth = typeof SB !== 'undefined' && SB.client && SB.client.auth;
    if (!auth || !auth.refreshSession) return false;
    const { error } = await auth.refreshSession().catch((e) => ({ error: e }));
    if (error && error.status >= 400 && error.status < 500) await auth.signOut({ scope: 'local' }).catch(() => {});
    return !error;
  }

  /* ── Coerce an unknown error value into a useful string ──
     `body.error` from nice-ai may be a string, an object with `.message`,
     or a fully nested provider error. Returning '[object Object]' from
     `new Error(obj)` was visible to users on the M365 Agent on 2026-05-04.
     Returns null when nothing useful can be extracted, so callers can
     fall through to their own default. */
  function _coerceErrorMessage(val) {
    if (val == null) return null;
    if (typeof val === 'string') return val.trim() || null;
    if (typeof val === 'object') {
      if (typeof val.message === 'string' && val.message.trim()) return val.message.trim();
      if (typeof val.error === 'string' && val.error.trim()) return val.error.trim();
      try {
        const json = JSON.stringify(val);
        if (json && json !== '{}' && json !== '[]') return json;
      } catch { /* circular or non-serializable — fall through */ }
      return null;
    }
    return String(val);
  }

  /**
   * Classify a tool as read-only vs write/destructive. Used by the
   * Integrations view to badge each tool pill so users can see at a
   * glance what a connection is capable of. Returns 'write' for any
   * side-effect tool, 'read' otherwise. `hints`: ToolRegistry.isSideEffect's.
   */
  function classifyTool(toolId, hints) {
    return _isSideEffectTool(toolId, hints) ? 'write' : 'read';
  }

  /**
   * Multi-turn conversation mode. Maintains message history across turns
   * AND uses native tool-use (Anthropic tool_use / Gemini functionCall /
   * OpenAI tool_calls) within each turn — same protocol as execute(),
   * just looped over multiple sends with persistent history.
   *
   * Each send() runs the full ReAct loop for that turn: LLM → tool_use
   * → tool_result → ... → final answer. The user message and the
   * assistant's final text get appended to `history`; intermediate
   * tool_use / tool_result pairs do NOT (the next turn doesn't need
   * them — the assistant's summary is the canonical record).
   *
   * @param {Object} agentBlueprint - Blueprint with id, name, config, flavor
   * @param {Object} opts
   *   - tools: string[] of tool IDs
   *   - maxSteps: number per turn (default 5)
   *   - spaceshipId: string
   *   - onStep: function(step) callback per step
   *   - toolContext: passed to every tool call as ctx.toolContext (a reply's own state, e.g. ChatBrowse's session)
   *   - effort: how hard the model thinks ('low' | 'medium' | 'high' |
   *     'max', TokenConfig's levels); nice-ai prices the reply by it, and the
   *     turn's `calls` carry what each call cost (`price`)
   *   - onDelta: (textSoFar) => void; a reply with no tools and no web
   *     search then streams, and this gets its text as it is written
   *   - webSearch: the model searches the web with its own provider's tool
   *     (nice-ai's web_search, or the desktop host's for an own-key model).
   *     The turn result then carries
   *     `search`: { citations, suggestions?, note? }
   *   - onTurn: function(turnResult) callback per turn
   *   - approvalMode: 'review' | 'autonomous' (gates side-effect tools)
   *   - onApprovalNeeded: ({tool, input, thought, stepIndex}) => Promise<bool>
   *   - onCostAsk: ({model, micros, stepIndex}) => Promise<bool>; asked
   *     before a step estimated over TokenConfig.ESTIMATE_LINE_MICROS (see
   *     _stepCap); false ends the turn (`stopped`, `costDeclined`)
   *   - keepToolTurns: keep each turn's tool calls and results in the
   *     history, not only its answer
   *   - needsTools: who can't do without tools ('Code'); a model that takes
   *     none then ends the turn with words that say so
   *   - shouldStop: () => bool; true calls the turn off before its next
   *     model call or tool (the result comes back with `stopped: true`)
   * @returns {Object} Conversation controller with send(), history(), reset()
   */
  function converse(agentBlueprint, opts) {
    opts = opts || {};
    // opts.history carries an earlier conversation on (a saved chat): plain
    // { role, content } turns, user and assistant only.
    const history = Array.isArray(opts.history)
      ? opts.history.filter(m => m && (m.role === 'user' || m.role === 'assistant') && m.content != null)
        .map(m => ({ role: m.role, content: m.content }))
      : [];
    // See execute() — preserve undefined-vs-[] so _buildExecContext can
    // tell "generic agent" from "explicitly tool-less".
    const toolIds = opts.tools;
    // See execute(): null is the correct "no ship" signal — the sentinel
    // 'default-ship' is not a valid UUID and explodes every ship_log write.
    const spaceshipId = opts.spaceshipId || null;
    const agentId = (agentBlueprint && agentBlueprint.id) || null;
    const onStep = opts.onStep || null;
    let totalTokens = 0;

    const ctx = _buildExecContext(agentBlueprint, toolIds);
    // The date line the system prompt was built with (see send).
    let builtOn = typeof PromptBuilder !== 'undefined' && PromptBuilder.today ? PromptBuilder.today() : '';

    /**
     * Send a user message and get the agent's response.
     * Returns the agent's text (final answer or — if max steps reached —
     * the last observation as a best-effort fallback).
     */
    async function send(userMessage, attachments) {
      const startMs = Date.now();
      const isFirstTurn = history.length === 0;

      // Log the user prompt at turn start so the Execution Log captures
      // multi-turn conversations the same way it captures one-shot
      // mission runs.
      _logToShipLog(spaceshipId, agentId, 'user', userMessage, {
        event: isFirstTurn ? 'mission_start' : 'turn_start',
      });

      // Attachments ride the user turn as multimodal parts; the plain text
      // was logged to ship_log above.
      const userTurn = { role: 'user', content: AttachmentUtils.buildUserContent(userMessage, attachments) };
      // A conversation that keeps its turns (Code) treats the user's own
      // images as it does screenshots from tools: only the latest few go to
      // each call, and a model that can't see gets a line of text instead.
      if (opts.keepToolTurns && Array.isArray(userTurn.content)) {
        userTurn.content.forEach(p => { if (p && p.type === 'image_url') p._toolImage = true; });
      }
      history.push(userTurn);

      const maxSteps = opts.maxSteps || 5;
      const conversationMessages = [...history];
      const steps = [];
      const tokensRef = { value: 0 };

      // A conversation left open overnight (Code keeps one per session)
      // would go on being told the day it started. Only the date line is
      // made again: the tools a kept history refers to stay as they are.
      const todayNow = typeof PromptBuilder !== 'undefined' && PromptBuilder.today ? PromptBuilder.today() : '';
      if (todayNow && builtOn && todayNow !== builtOn && typeof ctx.systemPrompt === 'string' && ctx.systemPrompt.includes(builtOn)) {
        ctx.systemPrompt = ctx.systemPrompt.replace(builtOn, () => todayNow);
        builtOn = todayNow;
      }

      const loop = await _runReactLoop({
        agentBlueprint,
        systemPrompt: ctx.systemPrompt,
        toolsSchema: ctx.toolsSchema,
        allowedTools: ctx.allowedTools,
        conversationMessages,
        spaceshipId,
        agentId,
        maxSteps,
        steps,
        tokensRef,
        opts,
        onStep,
        startMs,
      });

      totalTokens += tokensRef.value;

      // keepToolTurns: the tool calls and results of this turn stay in the
      // history, so a later turn still knows what it read and changed
      // (Code). Otherwise only the answer is kept. A turn cut off at
      // maxSteps can end on tool calls whose results never
      // came back; providers refuse a history like that, so the kept part
      // stops before the first call left without its result.
      const keepTurn = () => {
        if (!opts.keepToolTurns) return;
        const at = history.lastIndexOf(userTurn);
        if (at === -1) return;
        const turn = conversationMessages.slice(conversationMessages.indexOf(userTurn) + 1);
        let keep = 0;
        while (keep < turn.length) {
          const m = turn[keep];
          const calls = Array.isArray(m.content) ? m.content.filter(p => p && p.type === 'tool_use').map(p => p.id) : [];
          if (m.role === 'assistant' && calls.length) {
            const next = turn[keep + 1];
            const answered = new Set(next && Array.isArray(next.content)
              ? next.content.filter(p => p && p.type === 'tool_result').map(p => p.tool_use_id) : []);
            if (!calls.every(id => answered.has(id))) break;
          }
          keep += m.role === 'assistant' ? 2 : 1;
        }
        history.splice(at + 1, 0, ...turn.slice(0, Math.min(keep, turn.length)));
        // Screenshots past the latest few are never sent again: keep the note,
        // not the image. This changes the kept turns' content arrays in place
        // on purpose (they are the finished loop's own), so memory stays small.
        let seen = 0;
        for (let i = history.length - 1; i >= 0; i--) {
          const c = history[i] && history[i].content;
          if (!Array.isArray(c)) continue;
          for (let j = c.length - 1; j >= 0; j--) {
            if (c[j] && c[j]._toolImage && ++seen > MAX_TOOL_IMAGES) c[j] = { type: 'text', text: _IMAGE_GONE };
          }
        }
      };

      if (loop.stopped) {
        // The turn never finished. Its finished tool calls may have changed
        // things, so with keepToolTurns they stay, closed by a note;
        // otherwise its prompt comes back out so the history still
        // alternates user / assistant if the conversation goes on.
        const before = history.length;
        keepTurn();
        if (history.length > before) {
          history.push({ role: 'assistant', content: _STOP_TURN_NOTE });
        } else {
          const at = history.lastIndexOf(userTurn);
          if (at !== -1) history.splice(at, 1);
        }
        _logToShipLog(spaceshipId, agentId, 'agent', _STOP_TURN_NOTE, {
          event: 'turn_stopped',
          stopped: true,
          duration_ms: Date.now() - startMs,
          steps_used: loop.stepsUsed,
          total_tokens: tokensRef.value,
        });
        // What the calls that ran cost goes back too: they were charged.
        const turnResult = { text: '', steps, done: false, stopped: true, totalTokens, duration: Date.now() - startMs, ...(loop.costDeclined ? { costDeclined: true } : {}), ...(loop.calls && loop.calls.length ? { calls: loop.calls } : {}) };
        if (opts.onTurn) opts.onTurn(turnResult);
        return turnResult;
      }

      if (loop.error) {
        const errorMsg = 'Error: ' + loop.error;
        keepTurn();
        history.push({ role: 'assistant', content: errorMsg });
        _logToShipLog(spaceshipId, agentId, 'agent', errorMsg, {
          event: 'turn_error',
          duration_ms: Date.now() - startMs,
          steps_used: loop.stepsUsed,
          total_tokens: tokensRef.value,
        });
        const turnResult = { text: errorMsg, steps, done: false, error: true, totalTokens, duration: Date.now() - startMs, ...(loop.calls && loop.calls.length ? { calls: loop.calls } : {}) };
        if (opts.onTurn) opts.onTurn(turnResult);
        return turnResult;
      }

      if (loop.finalAnswer != null) {
        keepTurn();
        history.push({ role: 'assistant', content: loop.finalAnswer });
        _logToShipLog(spaceshipId, agentId, 'agent', loop.finalAnswer, {
          event: 'final_answer',
          duration_ms: Date.now() - startMs,
          steps_used: loop.stepsUsed,
          total_tokens: tokensRef.value,
        });
        const turnResult = { text: loop.finalAnswer, steps, done: true, totalTokens, duration: Date.now() - startMs, ...(loop.calls ? { calls: loop.calls } : {}), ...(loop.cutOff ? { cutOff: loop.cutOff } : {}), ...(loop.search ? { search: loop.search } : {}) };
        if (opts.onTurn) opts.onTurn(turnResult);
        return turnResult;
      }

      // The step limit. The model was asked to say where things stand
      // (loop.closing); with no words from it, a plain line says the limit
      // was reached. Never a tool's raw result: that would pass for the
      // answer. The conversation stays open (`done: false`) so "continue"
      // goes on, with every call that ran still on record.
      const fallback = loop.closing || _STEP_LIMIT_TEXT;
      keepTurn();
      history.push({ role: 'assistant', content: fallback });
      _logToShipLog(spaceshipId, agentId, 'agent', fallback, {
        event: 'max_steps_reached',
        duration_ms: Date.now() - startMs,
        steps_used: maxSteps,
        total_tokens: tokensRef.value,
      });
      const turnResult = {
        text: fallback, steps, done: false, totalTokens,
        duration: Date.now() - startMs, maxStepsReached: true,
        ...(loop.calls && loop.calls.length ? { calls: loop.calls } : {}),
      };
      if (opts.onTurn) opts.onTurn(turnResult);
      return turnResult;
    }

    function getHistory() { return [...history]; }
    function reset() { history.length = 0; totalTokens = 0; }
    function getTokensUsed() { return totalTokens; }

    return { send, history: getHistory, reset, getTokensUsed };
  }

  /* ── Persist a single step boundary to ship_log (fire-and-forget) ──
     Caps content length so a 50-thread gmail_search dump or pathological
     tool result doesn't blow the row. ShipLog handles routing of the
     synthetic 'mission-<uuid>' scope id to the mission_id column —
     see ship-log.js _resolveScope. We swallow any error: persistence is
     observability, never the critical path of a mission run. */
  const _SHIP_LOG_CONTENT_CAP = 8000;
  function _logToShipLog(spaceshipId, agentId, role, content, metadata) {
    // Activity signal fires regardless of ShipLog persistence — surfaces
    // like the schematic status node need it for ephemeral runs that
    // never bind to a real spaceship UUID (top-level chat, no-ship execute).
    _emitActivity(agentId, metadata);

    if (typeof ShipLog === 'undefined' || typeof ShipLog.append !== 'function') return;
    if (!spaceshipId) return;
    let safe;
    if (typeof content === 'string') {
      safe = content.length > _SHIP_LOG_CONTENT_CAP
        ? content.slice(0, _SHIP_LOG_CONTENT_CAP) + '… [truncated]'
        : content;
    } else {
      try { safe = JSON.stringify(content); } catch { safe = String(content); }
      if (safe.length > _SHIP_LOG_CONTENT_CAP) safe = safe.slice(0, _SHIP_LOG_CONTENT_CAP) + '… [truncated]';
    }
    try {
      const p = ShipLog.append(spaceshipId, { agentId, role, content: safe, metadata: metadata || {} });
      if (p && typeof p.then === 'function') p.catch(() => { /* non-critical */ });
    } catch { /* non-critical */ }
  }

  const _ACTIVE_EVENTS = new Set(['mission_start', 'turn_start']);
  const _IDLE_EVENTS = new Set(['final_answer', 'turn_error', 'turn_stopped', 'max_steps_reached']);
  function _emitActivity(agentId, metadata) {
    if (!agentId || typeof AgentActivity === 'undefined') return;
    const ev = (metadata || {}).event;
    if (_ACTIVE_EVENTS.has(ev)) AgentActivity.markActive(agentId);
    else if (_IDLE_EVENTS.has(ev)) AgentActivity.markIdle(agentId);
  }

  return { execute, converse, classifyTool, _isSideEffectTool, _logToShipLog, _normalizeSchema, _sanitizeForGemini, _prepToolImages, _fitWindow };
})();
