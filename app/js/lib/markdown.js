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
  // can't read a '*' bullet as italics: \x00LI<u|o><indent>\x00.
  const LIST_ITEM = /^([ \t]*)(?:([-*+•])|(\d{1,9})[.)])[ \t]+(?=\S)/gm;

  // Consecutive item lines become lists, nested by indent. A line indented
  // under an item, not an item itself, goes on in that item: a quote there
  // (a model's "  > what it said") stays inside it, on lines of its own for
  // _quotes to find.
  function _lists(s) {
    return s.replace(/(?:^\x00LI[uo]\d+\x00.*(?:\n|$)(?:^[ \t]{2,}(?!\x00)\S.*(?:\n|$))*)+/gm, (block) => {
      const nl = block.endsWith('\n') ? '\n' : '';
      const stack = [];  // { indent, tag }
      let out = '', quoting = false;
      for (const line of block.replace(/\n$/, '').split('\n')) {
        const m = line.match(/^\x00LI([uo])(\d+)\x00(.*)$/);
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
        if (!cur || indent > cur.indent) { out += '<' + tag + '>'; stack.push({ indent, tag }); }
        else out += '</li>';
        out += tag === 'ol' ? '<li class="monitor-ol-item">' : '<li>';
        out += m[3];
      }
      while (stack.length) out += '</li></' + stack.pop().tag + '>';
      return out + nl;
    });
  }

  // Quotes: consecutive lines starting with >, one level deep.
  function _quotes(s) {
    if (!s.includes('&gt;')) return s;
    return s.replace(/(?:^[ \t]*&gt;[ \t]?.*(?:\n|$))+/gm, (block) => {
      const inner = block.replace(/\n$/, '').split('\n').map(l => l.replace(/^[ \t]*&gt;[ \t]?/, '')).join('\n');
      return '<blockquote class="monitor-quote">' + inner + '</blockquote>' + (block.endsWith('\n') ? '\n' : '');
    });
  }

  // Tables: a row of cells, a row of dashes under it, then the rows. The
  // text is escaped and its inline markup made by now, so a cell keeps its
  // code and links; a | inside inline code, or written \|, is not a border.
  const TABLE_RULE = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
  function _tables(s) {
    if (!s.includes('|')) return s;
    s = s.replace(/<code class="monitor-inline-code">[^<]*<\/code>/g, (m) => m.replace(/\|/g, '\x00PIPE\x00')).replace(/\\\|/g, '\x00PIPE\x00');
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
     closed }. The language is anything without a space ("c++", "c#",
     "objective-c"). A fence opened at the start of a line and never closed
     takes the rest of the text: that is every code block while its reply
     is still being written, and one in a reply that was stopped, which
     must not be drawn as prose (a "# comment" as a heading) until the
     closing fence lands. The chat's code buttons count blocks with this
     too, so the two always agree. */
  const _CLOSED = /```([^\s`]*)[ \t]*\n([\s\S]*?)```/g;
  const _OPEN = /(^|\n)[ \t]*```([^\s`]*)[ \t]*\n([\s\S]*)$/;
  function fences(text) {
    const s = String(text == null ? '' : text);
    const out = [];
    let last = 0;
    for (const m of s.matchAll(_CLOSED)) {
      out.push({ start: m.index, end: m.index + m[0].length, lang: m[1], code: m[2], closed: true });
      last = m.index + m[0].length;
    }
    const open = s.slice(last).match(_OPEN);
    if (open) out.push({ start: last + open.index + open[1].length, end: s.length, lang: open[2], code: open[3], closed: false });
    return out;
  }

  function render(text) {
    // Extract fenced code blocks BEFORE escaping (preserve raw content)
    const codeBlocks = [];
    text = String(text == null ? '' : text);
    let s = '';
    let at = 0;
    for (const f of fences(text)) {
      codeBlocks.push(
        '<pre class="monitor-code-block"' + (f.lang ? ' data-lang="' + Utils.escAttr(f.lang) + '"' : '') + '>' +
        '<code>' + Utils.esc(f.code.replace(/\n$/, '')) + '</code></pre>'
      );
      s += text.slice(at, f.start) + '\x00CODE' + (codeBlocks.length - 1) + '\x00';
      at = f.end;
    }
    s += text.slice(at);

    // Escape remaining text
    s = Utils.esc(s);

    s = s.replace(LIST_ITEM, (m, ind, bullet) => '\x00LI' + (bullet ? 'u' : 'o') + ind.replace(/\t/g, '    ').length + '\x00');

    // Inline code: `text`
    s = s.replace(/`([^`]+?)`/g, '<code class="monitor-inline-code">$1</code>');
    // Bold: **text** or __text__
    s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__(.+?)__/g, '<strong>$1</strong>');
    // Italic: *text* or _text_ (but not inside words)
    s = s.replace(/(?<!\w)\*([^*\n]+?)\*(?!\w)/g, '<em>$1</em>');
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
    // Headers: ### text, ## text, # text
    s = s.replace(/^###\s+(.+)$/gm, '<h4 class="monitor-h">$1</h4>');
    s = s.replace(/^##\s+(.+)$/gm, '<h3 class="monitor-h">$1</h3>');
    s = s.replace(/^#\s+(.+)$/gm, '<h3 class="monitor-h">$1</h3>');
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
    s = s.replace(/([^\n])\n(?=<(?:ul|ol)>)/g, '$1');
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
    return s;
  }

  return { render, fences };
})();
