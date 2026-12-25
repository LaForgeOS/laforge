/* ═══════════════════════════════════════════════════════════════════
   La Forge — a reactor from a description
   The Theme Editor's Reactor section takes a few words ("a blue jellyfish
   that pulses when it talks") and a model writes the drawing, in the SVG
   of the Code side (ThemeCode.drawing). What it writes is read as anything
   typed there is. While the reader finds something wrong the model is told
   which lines and asked again, twice at most, and a drawing that still has
   something wrong is given to nobody.

   The call is an ordinary one (AgentExecutor): made when the person asks,
   signed in, and paid for from their credit on a paid model.
═══════════════════════════════════════════════════════════════════ */

const ReactorMaker = (() => {
  // Unless another is picked. Of five tried on the same descriptions it was the
  // cheapest that got them right: the free ones left parts out or took minutes.
  const MODEL = 'claude-5-5-haiku';
  // What one takes, about, for its price before it is made.
  const TOKENS_OUT = 5000;
  const TRIES = 3;           // the first, and two to put it right
  const WORDS_MAX = 400;     // how long a description may be
  const TOKENS_MAX = 16000;  // the most a reply may take, thinking included
  const TOLD = 12;           // how many wrong lines it is told of at once

  const _list = (o) => Object.entries(o).map(([k, about]) => `- ${k}: ${about}`).join('\n');

  // From ThemeCode's own lists, so what it is told is what is read.
  function _system() {
    const { MOVES, PACES, WHENS, SHAPES } = ThemeCode;
    const own = Object.entries(SHAPES).filter(([k]) => k !== 'svg').map(([k]) => `<${k}>`).join(' ');
    return `You draw reactors for La Forge, an AI workspace. A reactor is the animated centerpiece of its voice screen: the thing people look at while they talk with the AI. You write each one as a single SVG in a restricted format.

FORMAT
Start with <svg viewBox="0 0 400 400"> and end with </svg>. The middle is 200,200.
Elements you can use: ${own}. No others: no filter, mask, use, image, pattern, style, script, animate.
Attributes: geometry, fill, stroke, stroke-width, stroke-dasharray, stroke-dashoffset, stroke-linecap, stroke-linejoin, stroke-opacity, fill-opacity, fill-rule, opacity, transform, clip-path="url(#name)", id, class. No style attribute, no currentColor, no inherit, no color names but white and black. <text> has font-size, and font-weight as a number, and no font of its own.
Colors are hex, rgb(), rgba(), none, url(#name) for a gradient you define, or a color of the theme such as var(--accent).
Every element is closed, and every attribute value is in double quotes.

MOVEMENT
Shapes move only by the class attribute, with these words. The movement itself is ours.
${_list(MOVES)}
Beside a movement: ${Object.entries(PACES).map(([k, v]) => `${k} (${v.toLowerCase()})`).join(', ')}.
States, as classes too:
${_list(WHENS)}
A state alone means the shape is there only then. In front of a movement it means the shape moves so only then: class="thinking-turn", class="speaking-voice". For two states, say both words: class="listening speaking" is there in either, and class="listening-turn speaking-turn" moves in either.
So the body never has a state alone: class="idle breathe" is gone while it speaks. Write class="breathe", or class="idle-breathe".
A class on a <g> moves the whole group. A shape can have up to six.
turn, turn-back, breathe, voice, voice-turn and voice-spread are all about the middle of the drawing, 200,200. Use the turning ones on what is round and centered there; anything off center would orbit.
voice-bar goes on each bar by itself, never on a <g>, a <rect> whose bottom edge is its foot. For bars in a ring, draw each upright above the middle and place it with transform="rotate(30 200 200)".

WHAT MAKES A GOOD ONE
- What was asked for is recognizable at a glance. Draw it with real curves (<path> with C and Q) and in its own proportions, not as a stack of plain circles, unless it is something abstract.
- It is centered and large: it fills most of the 400 by 400, and nothing is cut off at the edges, also when it grows by a third with the voice: what has voice stays between 50 and 350, across and down.
- It has depth: a soft glow behind (a radial gradient that ends see-through), a body with gradients, bright details on top. Two to four related colors.
- There is no background: it stands on the theme's own.
- It is alive while idle, with something slow. It clearly answers the voice, with the parts where that makes sense. It looks different while thinking, with something that turns or blinks only then.
- It is whole in all four states. A part that is there only in some, such as open eyes, has another in its place for each of the rest.
- What belongs together moves together: a body and what hangs from it (a head and its ears, a bell and its tentacles) are in one <g> with the class, so nothing comes apart as it grows.
- Colors that were named are used as named, and what has colors of its own, such as a fox, has those. Otherwise it is drawn in the theme's var(--accent) and colors that go with it.
- It is under 9000 characters: 20 to 90 shapes, whole numbers or one decimal, no comments.

Reply with the SVG alone: no words before or after it, no code fence.`;
  }

  // The theme's colors, for what it is drawn on and with.
  const _colors = (c) => `The theme: background ${c.bg}, var(--accent) is ${c.accent}, var(--text) is ${c.text}, var(--surface) is ${c.panel}, var(--link) is ${c.link}. It must stand out on that background.`;

  function _ask(words, from, colors) {
    return from
      ? `This is the reactor as it is now:\n\n${from}\n\n${_colors(colors)}\n\nChange it as asked, and keep the rest as it is: ${words}\n\nReply with the whole drawing.`
      : `Draw this reactor: ${words}\n\n${_colors(colors)}`;
  }

  /** About what one costs on a model, in micros: 0 on a free one. */
  function estimate(model, from = '') {
    const c = { bg: '', accent: '', text: '', panel: '', link: '' };
    return TokenConfig.costMicros(model, TokenConfig.estimateSendTokens([{ content: _system() + _ask('', from, c) }], { model }), TOKENS_OUT);
  }

  /** The drawing in a reply, without what a model may write round it. */
  function take(text) {
    const said = String(text || ''), from = said.search(/<svg[\s>]/i), to = said.toLowerCase().lastIndexOf('</svg>');
    return from < 0 ? '' : (to > from ? said.slice(from, to + 6) : said.slice(from)).replace(/\r\n?/g, '\n').trim() + '\n';
  }

  /** What is wrong with a drawing, as [{ line, text }]; none when it can be kept. */
  function check(src) {
    if (!src) return [{ line: 1, text: 'There is no <svg> in the reply.' }];
    if (src.length > ThemeCode.MAX.drawing) return [{ line: 1, text: `It is ${src.length} characters long. Keep it under 9000.` }];
    if (!/<\/svg>\s*$/i.test(src)) return [{ line: 1, text: 'It was cut off before </svg>. Draw it with fewer shapes, in under 7000 characters.' }];
    const { errors } = ThemeCode.drawing(src);
    // A gradient that isn't there leaves its shape unseen, and says nothing.
    const has = new Set([...src.matchAll(/\sid\s*=\s*["']([^"']+)["']/g)].map(m => m[1]));
    const lost = [...src.matchAll(/url\(#([\w-]+)\)/g)].filter(m => !has.has(m[1])).map(m => ({ line: src.slice(0, m.index).split('\n').length, text: `Nothing here has the id ${m[1]}.` }));
    // Bars rise one by one, each from its own foot.
    const bars = [...src.matchAll(/<g\b[^>]*\bvoice-bar\b/g)].map(m => ({ line: src.slice(0, m.index).split('\n').length, text: 'voice-bar goes on each <rect> itself, not on a <g>.' }));
    // Meant as idle-breathe, and it takes the body away in every other state.
    const hid = [...src.matchAll(/\bclass\s*=\s*["']([^"']*)["']/g)].filter(([, c]) => {
      const words = c.split(/\s+/), only = Object.keys(ThemeCode.WHENS).filter(w => words.includes(w));
      return only.includes('idle') && only.length < 3 && (words.includes('breathe') || words.includes('voice'));
    }).map(m => ({ line: src.slice(0, m.index).split('\n').length, text: `class="${m[1]}" is gone in the other states. Write breathe alone, or idle-breathe.` }));
    return [...errors, ...lost, ...bars, ...hid, ..._gone(src)];
  }

  // Nearly all of it there in one state and gone in another: what it is can't
  // be seen then, though nothing in it is wrong.
  function _gone(src) {
    const whens = Object.keys(ThemeCode.WHENS), there = Object.fromEntries(whens.map(w => [w, 0]));
    new DOMParser().parseFromString(src, 'text/html').querySelectorAll('svg :is(circle, ellipse, rect, line, polyline, polygon, path, text)').forEach(shape => {
      if (shape.closest('defs')) return;
      let left = whens;
      for (let e = shape; e && e.tagName.toLowerCase() !== 'svg'; e = e.parentElement) {
        const only = whens.filter(w => e.classList.contains(w));
        if (only.length) left = left.filter(w => only.includes(w));
      }
      left.forEach(w => { there[w]++; });
    });
    const most = Math.max(...Object.values(there));
    return whens.filter(w => there[w] < most / 3).map(w => ({ line: 1, text: `${there[w]} of ${most} shapes are there while ${w}. Take the state off what should always be seen.` }));
  }

  function _tell(errors, src) {
    const rows = src.split('\n');
    return `That drawing can't be used yet:\n${errors.slice(0, TOLD).map(({ line, text }) => `Line ${line}: ${text}${rows[line - 1] ? `\n  ${rows[line - 1].trim().slice(0, 160)}` : ''}`).join('\n')}${errors.length > TOLD ? `\nAnd ${errors.length - TOLD} more like these.` : ''}\n\nPut these right everywhere and reply with the whole drawing, the SVG alone.`;
  }

  /**
   * Has a model draw one. `from` is the drawing to change, or none for a new
   * one; `colors` are the theme's (CustomThemes.colors). `onStep` hears
   * { fixing, shapes } as it is written; `shouldStop` calls it off.
   * Gives { drawing } or { stopped } or { error }, each with what the calls
   * cost (`micros`) and whether a free model stood in for the one picked.
   */
  async function make({ words, from = '', colors, model, shouldStop = () => false, onStep = () => {} }) {
    const spent = { micros: 0, downgraded: false, calls: 0 };
    let fixing = false;
    const convo = AgentExecutor.converse(
      { id: null, name: 'La Forge', config: { llm_engine: model, system_prompt: _system(), model_profile: { temperature: 0.7, max_output_tokens: TOKENS_MAX } } },
      { tools: [], maxSteps: 1, shouldStop, onDelta: (text) => { if (!shouldStop()) onStep({ fixing, shapes: (text.match(/<(circle|ellipse|rect|line|poly\w+|path|text)\b/g) || []).length }); } },
    );
    let say = _ask(String(words || '').replace(/\s+/g, ' ').trim().slice(0, WORDS_MAX), from, colors), why = '';
    for (let n = 0; n < TRIES; n++) {
      let r = null;
      try { r = await convo.send(say); } catch (e) { return { error: (e && e.message) || String(e), ...spent }; }
      (r.calls || []).forEach(c => { spent.calls++; spent.micros += (c.cost && c.cost.micros) || 0; if (c.downgraded) spent.downgraded = true; });
      if (r.stopped || shouldStop()) return { stopped: true, ...spent };
      if (r.error) return { error: String(r.text || '').replace(/^Error:\s*/, ''), ...spent };
      const drawing = take(r.text), errors = check(drawing);
      if (!errors.length) return { drawing, ...spent };
      why = errors[0].text;
      say = _tell(errors, drawing);
      fixing = true;
      onStep({ fixing, shapes: 0 });
    }
    return { error: '', failed: why || true, ...spent };
  }

  return { MODEL, WORDS_MAX, estimate, make, take, check, _system, _ask, _tell };
})();
