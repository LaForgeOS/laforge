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

  // Consecutive item lines become lists, nested by indent.
  function _lists(s) {
    return s.replace(/(?:^\x00LI[uo]\d+\x00.*(?:\n|$))+/gm, (block) => {
      const nl = block.endsWith('\n') ? '\n' : '';
      const stack = [];  // { indent, tag }
      let out = '';
      for (const line of block.replace(/\n$/, '').split('\n')) {
        const m = line.match(/^\x00LI([uo])(\d+)\x00(.*)$/);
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

  function render(text) {
    // Extract fenced code blocks BEFORE escaping (preserve raw content)
    const codeBlocks = [];
    let s = text.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push(
        '<pre class="monitor-code-block"' + (lang ? ' data-lang="' + Utils.escAttr(lang) + '"' : '') + '>' +
        '<code>' + Utils.esc(code.replace(/\n$/, '')) + '</code></pre>'
      );
      return '\x00CODE' + idx + '\x00';
    });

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
      const re = /\[([^\]\n]{1,300})\]\((?=https?:\/\/)/g;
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
      s = s.replace('\x00CODE' + i + '\x00', block);
    });
    return s;
  }

  return { render };
})();
