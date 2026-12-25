/* ═══════════════════════════════════════════════════════════════════
   NICE — Markdown
   Turns a model's reply into HTML for the NICE chat, Code, Space and
   the crew cards. Runs on raw text: fenced code is held aside, the
   rest is escaped before any markup is added, and links are http and
   https only. Styles: the .monitor-* Markdown block in app.css.
═══════════════════════════════════════════════════════════════════ */
const Markdown = (() => {
  // Where an address that starts at i ends: at a space, a tag, an escaped
  // < or >, a held-aside token or an unbalanced ')', so Mercury_(planet) keeps its parentheses
  // and "(see https://x.y)" leaves the last one out (as CommonMark does).
  function _urlEnd(s, i) {
    let depth = 0;
    for (; i < s.length; i++) {
      const c = s[i];
      if (/\s/.test(c) || c === '<' || c === '\x00' || s.startsWith('&lt;', i) || s.startsWith('&gt;', i)) break;
      if (c === '(') depth++;
      else if (c === ')') { if (!depth) break; depth--; }
    }
    return i;
  }

  const _href = (url) => url.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const _link = (url, label) => `<a href="${_href(url)}" target="_blank" rel="noopener noreferrer" class="monitor-link">${label}</a>`;

  // A list item's marker and indent, held as a token so the inline passes
  // can't read a '*' bullet as italics: \x00LI<u|o><indent>\x00, and for a
  // numbered item its number after a colon (\x00LIo0:3\x00), since a list
  // starts at the number its first item was written with.
  const LIST_ITEM = /^([ \t]*)(?:([-*+•])|(\d{1,9})[.)])[ \t]+(?=\S)/gm;
  const QUOTED_ITEM = /^([ \t]*&gt;[ \t]?)([ \t]*)(?:([-*+•])|(\d{1,9})[.)])[ \t]+(?=\S)/gm;

  // Consecutive item lines become lists, nested by indent. A line indented
  // under an item, not an item itself, goes on in that item: a quote there
  // (a model's "  > what it said") stays inside it, on lines of its own for
  // _quotes to find.
  function _lists(s) {
    return s.replace(/(?:^\x00LI[uo]\d+(?::\d+)?\x00.*(?:\n|$)(?:^[ \t]{2,}(?!\x00)\S.*(?:\n|$))*)+/gm, (block) => {
      const nl = block.endsWith('\n') ? '\n' : '';
      const stack = [];  // { indent, tag }
      let out = '', quoting = false;
      for (const line of block.replace(/\n$/, '').split('\n')) {
        const m = line.match(/^\x00LI([uo])(\d+)(?::(\d+))?\x00(.*)$/);
        if (!m) {
          const more = line.trim();
          if (more.startsWith('&gt;')) { out = (quoting ? out.replace(/\n$/, '') : out) + '\n' + more + '\n'; quoting = true; }
          else { out += '<br>' + more; quoting = false; }
          continue;
        }
        quoting = false;
        const tag = m[1] === 'o' ? 'ol' : 'ul', indent = +m[2];
        while (stack.length && indent < stack[stack.length - 1].indent) out += '</li></' + stack.pop().tag + '>';
        const top = stack[stack.length - 1];
        if (top && indent === top.indent && tag !== top.tag) { out += '</li></' + stack.pop().tag + '>'; }
        const cur = stack[stack.length - 1];
        // Steps parted by a blank line or a code block are each a list of
        // their own: without its number each would start again at 1.
        const from = tag === 'ol' && m[3] && +m[3] !== 1 ? ' start="' + (+m[3]) + '"' : '';
        if (!cur || indent > cur.indent) { out += '<' + tag + from + '>'; stack.push({ indent, tag }); }
        else out += '</li>';
        out += tag === 'ol' ? '<li class="monitor-ol-item">' : '<li>';
        out += m[4];
      }
      while (stack.length) out += '</li></' + stack.pop().tag + '>';
      return out + nl;
    });
  }

  // Headings, #### to #: one to a line.
  const _headings = (s) => s
    .replace(/^#{3,6}[ \t]+(.+)$/gm, '<h4 class="monitor-h">$1</h4>')
    .replace(/^##?[ \t]+(.+)$/gm, '<h3 class="monitor-h">$1</h3>');

  // Quotes: consecutive lines starting with >. A whole reply can be quoted
  // (NICE passing on what a model said), so its headings, lists, tables,
  // code and own quotes are drawn as they are outside one.
  function _quotes(s) {
    if (!s.includes('&gt;')) return s;
    return s.replace(/(?:^[ \t]*&gt;[ \t]?.*(?:\n|$))+/gm, (block) => {
      let inner = block.replace(/\n$/, '').split('\n').map(l => l.replace(/^[ \t]*&gt;[ \t]?/, '')).join('\n');
      inner = _tables(_quotes(_headings(inner)));
      if (inner.includes('\x00LI')) inner = _lists(inner).replace(/(<\/(?:ul|ol)>)\n(?!\n)/g, '$1').replace(/([^\n])\n(?=<(?:ul|ol)[ >])/g, '$1');
      return '<blockquote class="monitor-quote">' + inner + '</blockquote>' + (block.endsWith('\n') ? '\n' : '');
    });
  }

  // Tables: a row of cells, a row of dashes under it, then the rows. The
  // text is escaped and its inline markup made by now, so a cell keeps its
  // code and links; a | inside inline code, or written \|, is not a border.
  // Nor is one in a link's address: it cut the <a> in two there, and what
  // the next row said became the link's own style, over the whole page.
  const TABLE_RULE = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
  function _tables(s) {
    if (!s.includes('|')) return s;
    s = s.replace(/<code class="monitor-inline-code">[^<]*<\/code>|<[^>]*>/g, (m) => m.replace(/\|/g, '\x00PIPE\x00')).replace(/\\\|/g, '\x00PIPE\x00');
    const cells = (line) => {
      let t = line.trim();
      if (t.startsWith('|')) t = t.slice(1);
      if (t.endsWith('|')) t = t.slice(0, -1);
      return t.split('|').map(c => c.trim());
    };
    const lines = s.split('\n'), out = [];
    for (let i = 0; i < lines.length; i++) {
      const rule = lines[i + 1];
      if (rule !== undefined && lines[i].includes('|') && rule.includes('|') && TABLE_RULE.test(rule)) {
        const head = cells(lines[i]);
        const align = cells(rule).map(c => /^:-+:$/.test(c) ? ' class="monitor-td-center"' : /-:$/.test(c) ? ' class="monitor-td-right"' : '');
        if (head.length === align.length) {
          const rows = [];
          let j = i + 2;
          for (; j < lines.length && lines[j].includes('|') && lines[j].trim(); j++) rows.push(cells(lines[j]));
          out.push('<div class="monitor-table-wrap"><table class="monitor-table"><thead><tr>' + head.map((c, k) => '<th' + align[k] + '>' + c + '</th>').join('') + '</tr></thead><tbody>'
            + rows.map(r => '<tr>' + head.map((_, k) => '<td' + align[k] + '>' + (r[k] || '') + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>');
          i = j - 1;
          continue;
        }
      }
      out.push(lines[i]);
    }
    return out.join('\n').replace(/\x00PIPE\x00/g, '|');
  }

  /* The fenced code blocks of a text, in order: { start, end, lang, code,
     closed, indent }. The language is anything without a space ("c++",
     "c#", "objective-c"). A fence opened at the start of a line and never
     closed takes the rest of the text: that is every code block while its
     reply is still being written, and one in a reply that was stopped,
     which must not be drawn as prose (a "# comment" as a heading) until the
     closing fence lands. The chat's code buttons count blocks with this
     too, so the two always agree.
     A block written under a list item is indented with it ("   ```"): the
     spaces before its fence are `indent`, and that much is taken off each
     line of `code`, so the code is shown and copied as code (Python would
     refuse it indented). One inside a quote ("> ```") has the > as its
     indent, and loses it the same way. start is at the fence itself, after the indent;
     whoever writes a block back puts the indent on each line again. */
  const _CLOSED = /```([^\s`]*)[ \t]*\n([\s\S]*?)```/g;
  const _OPEN = /(^|\n)([ \t]*(?:>[ \t]*)?)```([^\s`]*)[ \t]*\n([\s\S]*)$/;
  // The spaces a fence at `at` is indented by: all there is before it on its line, or none.
  function _indentAt(s, at) {
    const before = s.slice(s.lastIndexOf('\n', at - 1) + 1, at);
    return /^[ \t]*(?:>[ \t]*)?$/.test(before) ? before : '';
  }
  function _dedent(code, indent) {
    if (!indent) return code;
    if (indent.includes('>')) return code.split('\n').map(l => l.replace(/^[ \t]*>[ \t]?/, '')).join('\n');
    const n = indent.length;
    return code.split('\n').map(l => l.slice(l.slice(0, n).search(/[^ \t]|$/))).join('\n');
  }
  function fences(text) {
    const s = String(text == null ? '' : text);
    const out = [];
    let last = 0;
    for (const m of s.matchAll(_CLOSED)) {
      const indent = _indentAt(s, m.index);
      out.push({ start: m.index, end: m.index + m[0].length, lang: m[1], code: _dedent(m[2], indent), closed: true, indent });
      last = m.index + m[0].length;
    }
    const open = s.slice(last).match(_OPEN);
    if (open) out.push({ start: last + open.index + open[1].length + open[2].length, end: s.length, lang: open[3], code: _dedent(open[4], open[2]), closed: false, indent: open[2] });
    return out;
  }

  /* A block's code, escaped. A diff's added and removed lines are marked. */
  function _code(f) {
    const code = Utils.esc(f.code.replace(/\n$/, ''));
    if (!/^(diff|patch)$/i.test(f.lang || '')) return code;
    return code.replace(/^(\+(?!\+\+ )|-(?!-- )).*$/gm, (line, sign) =>
      '<span class="code-diff-' + (sign === '+' ? 'add' : 'del') + '">' + line + '</span>');
  }

  // Every tag render() writes, whole. Whatever else would be read as a tag
  // was cut or run together by a pass, and is shown as the text it is: no
  // text of a reply can give the page an attribute of its own.
  const _TAG = /^<(?:\/(?:p|strong|em|del|code|pre|a|[uo]l|li|h[34]|blockquote|table|thead|tbody|t[rhd]|div|span)|(?:p|br|hr|strong|em|del|code|pre|a|[uo]l|li|h[34]|blockquote|table|thead|tbody|t[rhd]|div|span)(?: (?:class|href|target|rel|start|data-lang)="[^"<>]*")*)>$/;
  const _wholeTags = (s) => s.replace(/<[^>]*>?/g, (t) => (_TAG.test(t) ? t : '&lt;' + t.slice(1).replace(/</g, '&lt;')));

  function render(text) {
    // Extract fenced code blocks BEFORE escaping (preserve raw content)
    const codeBlocks = [];
    // \x00 is how the passes below mark a place, so none in the text may
    // stay one (CommonMark draws it as \uFFFD too).
    text = String(text == null ? '' : text).replace(/\x00/g, '\uFFFD');
    let s = '';
    let at = 0;
    for (const f of fences(text)) {
      codeBlocks.push(
        '<pre class="monitor-code-block"' + (f.lang ? ' data-lang="' + Utils.escAttr(f.lang) + '"' : '') + '>' +
        '<code>' + _code(f) + '</code></pre>'
      );
      s += text.slice(at, f.start) + '\x00CODE' + (codeBlocks.length - 1) + '\x00';
      at = f.end;
    }
    s += text.slice(at);

    // Escape remaining text
    s = Utils.esc(s);

    // A rule: a line that is only ---, *** or ___. Held as a token before
    // the passes below can read its stars or underscores as bold. A table's
    // row of dashes has a | in it and a bullet has text after its dash, so
    // neither is a whole line of them.
    s = s.replace(/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/gm, '\x00HR\x00');

    s = s.replace(LIST_ITEM, (m, ind, bullet, num) => '\x00LI' + (bullet ? 'u' : 'o') + ind.replace(/\t/g, '    ').length + (num ? ':' + num : '') + '\x00');
    // A list quoted whole (a model passing on a reply "word for word"):
    // its items are held the same way, after the >, for _quotes to draw.
    s = s.replace(QUOTED_ITEM, (m, q, ind, bullet, num) => q + '\x00LI' + (bullet ? 'u' : 'o') + ind.replace(/\t/g, '    ').length + (num ? ':' + num : '') + '\x00');

    // Inline code: `text`. Held aside until the bold, italic and strike
    // passes are done, so what is in it stays as written (`__init__`,
    // `*args, **kwargs`).
    const inline = [];
    s = s.replace(/`([^`]+?)`/g, (m, code) => { inline.push('<code class="monitor-inline-code">' + code + '</code>'); return '\x00IC' + (inline.length - 1) + '\x00'; });
    // Bold: **text** or __text__. Underscores only around words, and not
    // around one name alone: __init__ and __name__ are Python's own names
    // far more often than they are bold.
    s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(?<!\w)__(?=\S)(?!\w+__(?!\w))(.+?)(?<=\S)__(?!\w)/g, '<strong>$1</strong>');
    // Italic: *text*, not inside words, and with no space inside the stars
    // ("a * b * c" is arithmetic).
    s = s.replace(/(?<!\w)\*(?=\S)([^*\n]+?)(?<=\S)\*(?!\w)/g, '<em>$1</em>');
    // Struck through: ~~text~~
    s = s.replace(/~~(?=\S)([^~\n]+?)(?<=\S)~~/g, '<del>$1</del>');
    s = s.replace(/\x00IC(\d+)\x00/g, (m, i) => inline[+i] || '');
    // Markdown links [text](https://…): http and https only. Held aside as
    // tokens so the bare-URL pass below doesn't link the address again.
    const mdLinks = [];
    {
      // The text may hold one level of brackets: a model's [[1]](https://…).
      const re = /\[((?:[^[\]\n]|\[[^[\]\n]*\]){1,300})\]\((?=https?:\/\/)/g;
      let out = '', i = 0, m;
      while ((m = re.exec(s))) {
        const start = m.index + m[0].length, end = _urlEnd(s, start);
        if (s[end] !== ')') continue;
        mdLinks.push(_link(s.slice(start, end), m[1]));
        out += s.slice(i, m.index) + '\x00LINK' + (mdLinks.length - 1) + '\x00';
        i = re.lastIndex = end + 1;
      }
      s = out + s.slice(i);
    }
    // URLs → clickable links (after escaping so &amp; etc. are already in place)
    // s is already HTML-escaped here, but esc() doesn't touch quotes, so a
    // model-emitted URL with a " would break out of href and inject a handler.
    // Escape quotes for the attribute; the link text keeps the already-escaped
    // url. Punctuation that ends a sentence after the address stays text.
    {
      const re = /(?<![="'\w])https?:\/\//g;
      let out = '', i = 0, m;
      while ((m = re.exec(s))) {
        let end = _urlEnd(s, m.index);
        while (end > m.index && /[.,:!?]/.test(s[end - 1])) end--;
        const url = s.slice(m.index, end);
        out += s.slice(i, m.index) + _link(url, url);
        i = re.lastIndex = Math.max(end, re.lastIndex);
      }
      s = out + s.slice(i);
    }
    s = s.replace(/\x00LINK(\d+)\x00/g, (m, i) => mdLinks[+i] || '');
    // Headers: ### text, ## text, # text; #### to ###### are drawn as ###.
    // The text is on the hashes' own line: \s would reach past a line of
    // bare hashes and make a heading of the paragraph under it.
    s = _headings(s);
    // Lists: - * + • bullets and 1. or 1) numbers, nested by indent. The
    // newlines between items go, or the <br> pass below puts a blank line
    // between every item (and one above and under the list).
    s = _lists(s);
    // Quotes, with no line break above or under them either.
    s = _quotes(s);
    s = s.replace(/([^\n])\n(?=<blockquote class="monitor-quote">)/g, '$1');
    s = s.replace(/(<\/blockquote>)\n(?!\n)/g, '$1');
    // Tables, with no line break above or under them either.
    s = _tables(s);
    s = s.replace(/(<\/table><\/div>)\n(?!\n)/g, '$1');
    s = s.replace(/([^\n])\n(?=<div class="monitor-table-wrap">)/g, '$1');
    s = s.replace(/(<\/(?:ul|ol)>)\n(?!\n)/g, '$1');
    s = s.replace(/([^\n])\n(?=<(?:ul|ol)[ >])/g, '$1');
    // A rule stands between paragraphs, in none of its own.
    s = s.replace(/\n*\x00HR\x00\n*/g, '</p><hr><p>');
    // Paragraphs: double newlines
    s = s.replace(/\n{2,}/g, '</p><p>');
    // Single newlines → <br>
    s = s.replace(/\n/g, '<br>');
    // Wrap in paragraph
    s = '<p>' + s + '</p>';
    // Clean empty paragraphs
    s = s.replace(/<p>\s*<\/p>/g, '');
    // Restore code blocks
    codeBlocks.forEach((block, i) => {
      // A function, so "$&", "$'" or "$$" in the code are not read as
      // replacement patterns (shell and PHP are full of them).
      s = s.replace('\x00CODE' + i + '\x00', () => block);
    });
    return _wholeTags(s);
  }

  return { render, fences };
})();
