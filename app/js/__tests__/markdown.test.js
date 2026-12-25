/**
 * Markdown.render: the reply renderer the NICE chat, Code, Space and the crew
 * cards share. setup.js loads it as a global.
 */
import { describe, it, expect } from 'vitest';

describe('Markdown.render lists', () => {
  it('puts no line breaks between list items or under the list', () => {
    const html = Markdown.render('Ideas:\n\n- Morning ritual\n- Neighborhood\n\n1. One\n2. Two\n\nWant more?');
    expect(html).toContain('<ul><li>Morning ritual</li><li>Neighborhood</li></ul>');
    expect(html).toContain('<ol><li class="monitor-ol-item">One</li><li class="monitor-ol-item">Two</li></ol>');
    expect(html).not.toMatch(/<\/(ul|ol)><br>/);
    expect(html).toContain('Want more?');
  });

  it('keeps line breaks in ordinary text', () => {
    expect(Markdown.render('Line one\nLine two')).toBe('<p>Line one<br>Line two</p>');
  });
});

describe('Markdown.render links', () => {
  it('links [text](https://…) once, and leaves other schemes as text', () => {
    const html = Markdown.render('See [Node <b>releases</b>](https://nodejs.org/en/a?x=1&y="2") and [bad](javascript:alert(1)).');
    const box = document.createElement('div');
    box.innerHTML = html;
    const links = [...box.querySelectorAll('a')];
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('https://nodejs.org/en/a?x=1&y="2"');
    expect(links[0].textContent).toBe('Node <b>releases</b>');
    expect(box.querySelector('b')).toBeNull();
    expect(box.textContent).toContain('[bad](javascript:alert(1))');
  });
});

describe('Markdown.render bullets', () => {
  const items = (html, sel = 'li') => {
    const box = document.createElement('div');
    box.innerHTML = html;
    return box;
  };

  it('makes a list of - and * bullets, bold first word or not', () => {
    for (const b of ['-', '*', '+']) {
      const box = items(Markdown.render(`Inner planets:\n${b} **Mercury**: closest\n${b} Venus`));
      expect(box.querySelectorAll('ul > li')).toHaveLength(2);
      expect(box.querySelector('li strong').textContent).toBe('Mercury');
      expect(box.querySelector('em')).toBeNull();
      expect(box.innerHTML).not.toContain('<br><ul>');
    }
  });

  it('takes the wide spacing models use after a bullet', () => {
    const box = items(Markdown.render('*   **Mercury**\n*   Venus'));
    expect([...box.querySelectorAll('li')].map(li => li.textContent)).toEqual(['Mercury', 'Venus']);
  });

  it('keeps *italics* as italics, on one line only', () => {
    expect(Markdown.render('a *word* here')).toContain('<em>word</em>');
    expect(Markdown.render('a *b\nc* d')).not.toContain('<em>');
  });

  it('nests an indented list inside its item', () => {
    const box = items(Markdown.render('- Planets\n  - Mercury\n  - Venus\n- Moons\n\n1. One\n   * Sub\n2. Two'));
    const top = box.querySelector('ul');
    expect([...top.children].map(li => li.firstChild.textContent)).toEqual(['Planets', 'Moons']);
    expect([...top.querySelectorAll(':scope > li:first-child > ul > li')].map(li => li.textContent)).toEqual(['Mercury', 'Venus']);
    const ol = box.querySelector('ol');
    expect(ol.children).toHaveLength(2);
    expect(ol.querySelector('li > ul > li').textContent).toBe('Sub');
  });
});

describe('Markdown.render addresses with parentheses', () => {
  const links = (text) => {
    const box = document.createElement('div');
    box.innerHTML = Markdown.render(text);
    return { box, a: [...box.querySelectorAll('a')] };
  };

  it('keeps balanced parentheses in a [text](url) link', () => {
    const { box, a } = links('[Mercury on Wikipedia](https://en.wikipedia.org/wiki/Mercury_(planet)) is first.');
    expect(a).toHaveLength(1);
    expect(a[0].getAttribute('href')).toBe('https://en.wikipedia.org/wiki/Mercury_(planet)');
    expect(a[0].textContent).toBe('Mercury on Wikipedia');
    expect(box.textContent).toBe('Mercury on Wikipedia is first.');
  });

  it('keeps balanced parentheses in a bare address', () => {
    const { a } = links('See https://en.wikipedia.org/wiki/Mercury_(planet) for more.');
    expect(a[0].getAttribute('href')).toBe('https://en.wikipedia.org/wiki/Mercury_(planet)');
  });

  it('leaves a closing parenthesis outside a bare address in brackets', () => {
    const { box, a } = links('The probe (https://science.nasa.gov/mission/messenger) mapped it.');
    expect(a[0].getAttribute('href')).toBe('https://science.nasa.gov/mission/messenger');
    expect(box.textContent).toBe('The probe (https://science.nasa.gov/mission/messenger) mapped it.');
  });

  it('leaves a sentence\'s full stop and an escaped > outside the address', () => {
    expect(links('Go to https://a.com/x.').a[0].getAttribute('href')).toBe('https://a.com/x');
    expect(links('Go to <https://a.com/x>').a[0].getAttribute('href')).toBe('https://a.com/x');
  });

  it('still links only http and https, and escapes quotes in the address', () => {
    const { a } = links('[x](javascript:alert(1)) and [y](https://a.com/(b"onmouseover="alert(1)))');
    expect(a).toHaveLength(1);
    expect(a[0].getAttribute('href')).toBe('https://a.com/(b"onmouseover="alert(1))');
    expect(a[0].getAttribute('onmouseover')).toBeNull();
  });

  it('links a numbered citation whose text is in brackets, as xAI writes them', () => {
    const { box, a } = links('From the blog. [[1]](https://nodejs.org/en/blog) [[2]](https://github.com/nodejs/node)');
    expect(a.map(x => [x.textContent, x.getAttribute('href')])).toEqual([['[1]', 'https://nodejs.org/en/blog'], ['[2]', 'https://github.com/nodejs/node']]);
    expect(box.textContent).toBe('From the blog. [1] [2]');
  });

  it('leaves an unclosed [text](url as text', () => {
    const { box, a } = links('[x](https://a.com/(b');
    expect(box.textContent).toContain('[x](');
    expect(a).toHaveLength(1);
  });
});

describe('Markdown.render tables', () => {
  const table = '| Function | Called as |\n|---|---|\n| `greet` | `greet(name)` |\n| `greetAll` | one **each** |';

  it('draws a table from a row of cells, a row of dashes and the rows under it', () => {
    const html = Markdown.render('Added:\n\n' + table + '\n\nDone.');
    expect(html).toContain('<table class="monitor-table"><thead><tr><th>Function</th><th>Called as</th></tr></thead>');
    expect(html).toContain('<tr><td><code class="monitor-inline-code">greet</code></td><td><code class="monitor-inline-code">greet(name)</code></td></tr>');
    expect(html).toContain('<td>one <strong>each</strong></td>');
    expect(html).not.toContain('|');
    // No line break above or under it, and the text around it is still there.
    expect(html).not.toMatch(/<br><div class="monitor-table-wrap">|<\/table><\/div><br>/);
    expect(html).toContain('Added:');
    expect(html).toContain('Done.');
  });

  it('keeps what a cell holds as text: a tag, a pipe in code, a pipe written with a backslash', () => {
    const html = Markdown.render('| a | b |\n| --- | --- |\n| <img src=x onerror=alert(1)> | `x | y` |\n| one \\| two | |');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('<td><code class="monitor-inline-code">x | y</code></td>');
    expect(html).toContain('<td>one | two</td><td></td>');
  });

  it('sets a column to the side its rule names, and fills a short row', () => {
    const html = Markdown.render('| n | name | note |\n|--:|:-:|---|\n| 1 | a |');
    expect(html).toContain('<th class="monitor-td-right">n</th><th class="monitor-td-center">name</th><th>note</th>');
    expect(html).toContain('<tr><td class="monitor-td-right">1</td><td class="monitor-td-center">a</td><td></td></tr>');
  });

  // In a table Markdown asks for \| where a | is meant, in code as well.
  it('drops the backslash of an escaped pipe, in a link and in code too', () => {
    const t = document.createElement('template');
    t.innerHTML = Markdown.render('| a | b |\n|---|---|\n| [x](https://a.example/?q=1\\|2) | `string \\| null` |');
    expect(t.content.querySelector('a').getAttribute('href')).toBe('https://a.example/?q=1|2');
    expect(t.content.querySelector('code').textContent).toBe('string | null');
    // Code outside a table is shown as written.
    expect(Markdown.render('`grep "a\\|b"`')).toContain('a\\|b');
  });

  it('leaves lines with a pipe that are no table as they were', () => {
    expect(Markdown.render('a | b\nc | d')).toBe('<p>a | b<br>c | d</p>');
    expect(Markdown.render('use `a | b` here')).toContain('<code class="monitor-inline-code">a | b</code>');
    // A rule with a different number of columns is no table.
    expect(Markdown.render('| a | b |\n|---|\n| 1 | 2 |')).not.toContain('<table');
    // A list under a line with a pipe stays a list.
    expect(Markdown.render('a | b\n- one\n- two')).toContain('<ul><li>one</li><li>two</li></ul>');
  });
});

describe('Markdown.render quotes', () => {
  it('draws lines that start with > as one quote, with no break above or under it', () => {
    expect(Markdown.render('It said:\n> one\n> two\nThen this.')).toBe('<p>It said:<blockquote class="monitor-quote">one<br>two</blockquote>Then this.</p>');
    expect(Markdown.render('Para.\n\n> a quote\n\nNext.')).toBe('<p>Para.</p><p><blockquote class="monitor-quote">a quote</blockquote></p><p>Next.</p>');
  });

  it('draws a list quoted whole as a list inside the quote', () => {
    expect(Markdown.render('It said, word for word:\n\n> - **Whole milk** is best.\n> - *Oat milk* is next.\n\nDone.'))
      .toBe('<p>It said, word for word:</p><p><blockquote class="monitor-quote"><ul><li><strong>Whole milk</strong> is best.</li><li><em>Oat milk</em> is next.</li></ul></blockquote></p><p>Done.</p>');
    expect(Markdown.render('> Steps:\n> 1. One\n> 2. Two')).toBe('<p><blockquote class="monitor-quote">Steps:<ol><li class="monitor-ol-item">One</li><li class="monitor-ol-item">Two</li></ol></blockquote></p>');
  });

  it('keeps a quote indented under a list item inside that item', () => {
    // How NICE reports what another model said.
    const html = Markdown.render('* **Gemma replied with:**\n  > *"Coffee crafted for every palate."*\n  > Second line\n* **Next**');
    expect(html).toBe('<p><ul><li><strong>Gemma replied with:</strong><blockquote class="monitor-quote"><em>"Coffee crafted for every palate."</em><br>Second line</blockquote></li><li><strong>Next</strong></li></ul></p>');
  });

  it('keeps any other line indented under an item in that item', () => {
    expect(Markdown.render('- one\n  more about one\n- two')).toBe('<p><ul><li>one<br>more about one</li><li>two</li></ul></p>');
  });

  it('leaves a > inside a line, and a tag in a quote, as text', () => {
    expect(Markdown.render('5 > 3 is true')).toBe('<p>5 &gt; 3 is true</p>');
    expect(Markdown.render('> <img src=x onerror=alert(1)>')).toBe('<p><blockquote class="monitor-quote">&lt;img src=x onerror=alert(1)&gt;</blockquote></p>');
  });
});

describe('Markdown.render code blocks', () => {
  it('draws code with $ sequences in it as it was written', () => {
    const code = "echo \"$&\" '$$' `$'` $` $1 $<name>\nsed 's/a/$&$&/'";
    const html = Markdown.render('Before\n```sh\n' + code + '\n```\nAfter');
    const div = document.createElement('div');
    div.innerHTML = html;
    expect(div.querySelector('pre code').textContent).toBe(code);
    expect(div.querySelectorAll('pre').length).toBe(1);
    expect(div.textContent).toContain('After');
  });

  it('takes a language that is not only letters', () => {
    for (const lang of ['c++', 'c#', 'objective-c', 'shell-session', 'f#']) {
      const html = Markdown.render('```' + lang + '\n#include <a>\nint x = __LINE__;\n```');
      expect(html).toContain('data-lang="' + lang + '"');
      expect(html).toContain('#include &lt;a&gt;');
      expect(html).not.toContain('<strong>');
    }
  });

  it('draws a block that has not closed yet as code, not as prose', () => {
    const html = Markdown.render('Here it is:\n```python\n# Load the data\ndef __init__(self):\n    pass');
    const div = document.createElement('div');
    div.innerHTML = html;
    expect(div.querySelectorAll('pre').length).toBe(1);
    expect(div.querySelector('pre code').textContent).toBe('# Load the data\ndef __init__(self):\n    pass');
    expect(div.querySelector('h1, h2, h3, strong')).toBeNull();
    expect(div.textContent).toContain('Here it is:');
    // Closed blocks before it are still their own.
    expect(Markdown.fences('```js\na\n```\ntext\n```css\nb').map(f => [f.lang, f.code, f.closed])).toEqual([['js', 'a\n', true], ['css', 'b', false]]);
  });

  it('does not take three backticks inside a line for the start of a block', () => {
    expect(Markdown.fences('Use ```x``` here\nand go on')).toEqual([]);
    expect(Markdown.fences('a ``` b\nc')).toEqual([]);
    const text = 'Use ```x``` then\n```js\nreal()\n```';
    expect(Markdown.fences(text).map(f => f.code)).toEqual(['real()\n']);
  });
});

describe('Markdown code blocks with code blocks inside them', () => {
  const blocks = (text) => Markdown.fences(text).map(f => [f.lang, f.code, f.closed]);
  const readme = '# App\n\n```js\nlet a = 1;\n```\n\nDone.\n';

  it('reads one marked with four backticks or with ~~~ whole', () => {
    for (const [open, close] of [['````md', '````'], ['~~~md', '~~~'], ['~~~~ md', '~~~~~']]) {
      const text = `Here:\n\n${open}\n${readme}${close}\n\nAfter.`;
      expect(blocks(text)).toEqual([['md', readme, true]]);
      const div = document.createElement('div');
      div.innerHTML = Markdown.render(text);
      expect(div.querySelectorAll('pre')).toHaveLength(1);
      expect(div.querySelector('pre code').textContent).toBe(readme.trim());
      expect(div.textContent).toMatch(/^Here:# App[^]*Done\.After\.$/);
    }
    // One still being written, too.
    expect(blocks('````md\n' + readme)).toEqual([['md', readme, false]]);
  });

  // Models forget the fourth backtick.
  it('reads Markdown in three backticks whole when the blocks in it name their language', () => {
    const more = readme + '\n```sh\nnpm i\n```\n';
    expect(blocks('```markdown\n' + more + '```\nAfter\n```css\nb {}\n```')).toEqual([['markdown', more, true], ['css', 'b {}\n', true]]);
    // Only Markdown holds blocks: one that never closed ends where the next does.
    expect(blocks('```js\na\n```css\nb\n```\nAfter')).toEqual([['js', 'a\n```css\nb\n', true]]);
  });

  it('takes the first word after the mark for the language, whatever follows it', () => {
    expect(blocks('```js title="a.js"\nlet a;\n```')).toEqual([['js', 'let a;\n', true]]);
    expect(blocks('``` python \nx\n```  \nAfter')).toEqual([['python', 'x\n', true]]);
    expect(blocks('```js\r\nlet a;\r\n```\r\nAfter')).toEqual([['js', 'let a;\r\n', true]]);
    expect(Markdown.fences('```js title="a.js"\nlet a;\n```')[0]).toMatchObject({ mark: '```', info: 'js title="a.js"' });
  });

  it('ends one at its own mark, not at backticks in its code', () => {
    const js = 'const t = ````js\\nx`;\nconst u = 1;\n';
    expect(blocks('```html\n' + js + '```')).toEqual([['html', js, true]]);
    const py = 'def f():\n    """Example:\n\n    ```\n    f()\n    ```\n    """\n';
    expect(blocks('```python\n' + py + '```\nAfter')).toEqual([['python', py, true]]);
    expect(blocks('```\n~~~\n> ```\n```')).toEqual([['', '~~~\n> ```\n', true]]);
    // A model that leaves out the line end before it still means the end.
    expect(blocks('```js\nlet a;```\nAfter')).toEqual([['js', 'let a;', true]]);
  });

  it('takes backticks at the end of a line of words for a block only when it is closed', () => {
    expect(blocks('Type ```\nto start one:\n\n```js\na')).toEqual([['js', 'a', false]]);
    expect(blocks('1. ```sh\n   ls\n   ```\n2. Done')).toEqual([['sh', '   ls\n', true]]);
  });

  it('is quick with a long text of marks', () => {
    const t0 = Date.now();
    for (const line of ['a ```x\n', '```x\n', '``` x', '`'.repeat(50) + ' ', '~~~\n> ']) Markdown.fences(line.repeat(20000));
    Markdown.fences(Array.from({ length: 600 }, (_, i) => 'a ' + '`'.repeat(603 - i) + 'x\n').join(''));
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

describe('Markdown.render to-do items and pictures', () => {
  it('draws the box of a to-do item, and a picture as the link it is', () => {
    const items = (text) => { const div = document.createElement('div'); div.innerHTML = Markdown.render(text); return [...div.querySelectorAll('li')].map(li => li.textContent); };
    expect(items('- [ ] Milk\n- [x] Eggs\n* [X] Tea\n1. [ ] Go')).toEqual(['\u2610 Milk', '\u2611 Eggs', '\u2611 Tea', '\u2610 Go']);
    expect(items('- [x](https://a.example/) a link\n- [ ]\n- a [ ] b')).toEqual(['x a link', '[ ]', 'a [ ] b']);
    expect(Markdown.render('See ![a fox](https://a.example/fox.png).')).toBe('<p>See <a href="https://a.example/fox.png" target="_blank" rel="noopener noreferrer" class="monitor-link">a fox</a>.</p>');
  });
});

describe('Markdown.render numbered steps', () => {
  const lists = (text) => {
    const box = document.createElement('div');
    box.innerHTML = Markdown.render(text);
    return [...box.querySelectorAll('ol')];
  };

  it('keeps each step\'s number when blank lines or code part the steps', () => {
    const html = Markdown.render('1. a\n\n2. b\n\n3. c');
    expect(html).toContain('<ol><li class="monitor-ol-item">a</li></ol>');
    expect(html).toContain('<ol start="2"><li class="monitor-ol-item">b</li></ol>');
    expect(html).toContain('<ol start="3"><li class="monitor-ol-item">c</li></ol>');
    const steps = lists('1. Install it:\n\n   ```bash\n   npm i\n   ```\n\n2. Run it:\n\n   ```python\n   run()\n   ```\n\n3. Done');
    expect(steps.map(ol => ol.start)).toEqual([1, 2, 3]);
  });

  it('starts a list at the number it was written with', () => {
    expect(Markdown.render('3. x\n4. y')).toBe('<p><ol start="3"><li class="monitor-ol-item">x</li><li class="monitor-ol-item">y</li></ol></p>');
    expect(Markdown.render('Then:\n7) x\n8) y\nDone')).toBe('<p>Then:<ol start="7"><li class="monitor-ol-item">x</li><li class="monitor-ol-item">y</li></ol>Done</p>');
    // One list numbers itself; a list under a bullet has its own start.
    expect(lists('1. a\n1. b\n1. c').map(ol => [ol.start, ol.children.length])).toEqual([[1, 3]]);
    expect(lists('- top\n  5. five\n  6. six').map(ol => ol.start)).toEqual([5]);
  });

  it('shows code under a step without the step\'s indent', () => {
    const text = '1. Run:\n\n   ```python\n   def f():\n       return 1\n   ```\n2. Done';
    expect(Markdown.render(text)).toContain('<code>def f():\n    return 1</code>');
    expect(Markdown.fences(text).map(f => [f.indent, f.code])).toEqual([['   ', 'def f():\n    return 1\n']]);
    // A line with less indent than the fence keeps what it has; one not indented is left alone.
    expect(Markdown.fences('  ```\n  a\n b\nc\n  ```')[0].code).toBe('a\nb\nc\n');
    expect(Markdown.fences('```js\n  a\n```')[0]).toMatchObject({ indent: '', code: '  a\n' });
    // A fence opened inside a line has no indent of its own.
    expect(Markdown.fences('   Use: ```js\n   a\n```')[0]).toMatchObject({ indent: '', code: '   a\n' });
    // One still being written.
    expect(Markdown.fences('1. Run:\n   ```sh\n   ls\n     -l')[0]).toMatchObject({ indent: '   ', code: 'ls\n  -l', closed: false });
    expect(Markdown.render('1. Run:\n   ```sh\n   ls\n     -l')).toContain('<code>ls\n  -l</code>');
  });
});

describe('Markdown.render emphasis', () => {
  it('leaves names like __init__ as they were written', () => {
    const html = Markdown.render('Define __init__ and check __name__ == "__main__", then obj.__dict__ and __FILE__.');
    expect(html).not.toContain('<strong>');
    expect(html).toBe('<p>Define __init__ and check __name__ == "__main__", then obj.__dict__ and __FILE__.</p>');
    expect(Markdown.render('snake__case__name')).toBe('<p>snake__case__name</p>');
  });

  it('still makes bold of ** and of __ around more than a name', () => {
    expect(Markdown.render('**bold** and __two words__ and **__init__**')).toBe('<p><strong>bold</strong> and <strong>two words</strong> and <strong>__init__</strong></p>');
  });

  it('leaves stars with spaces inside them as stars', () => {
    expect(Markdown.render('a * b * c')).toBe('<p>a * b * c</p>');
    expect(Markdown.render('2 * 3 and *ok* and *two words*')).toBe('<p>2 * 3 and <em>ok</em> and <em>two words</em></p>');
  });

  it('draws inline code as it was written, whatever is in it', () => {
    const html = Markdown.render('Use `__init__`, `*args, **kwargs`, `a * b * c` and `~~x~~`.');
    const box = document.createElement('div');
    box.innerHTML = html;
    expect([...box.querySelectorAll('code.monitor-inline-code')].map(c => c.textContent)).toEqual(['__init__', '*args, **kwargs', 'a * b * c', '~~x~~']);
    expect(box.querySelector('strong, em, del')).toBeNull();
    // Around the code, the marks still work.
    expect(Markdown.render('**run `x_y` now**')).toBe('<p><strong>run <code class="monitor-inline-code">x_y</code> now</strong></p>');
    // And a tag in it is still text.
    expect(Markdown.render('`<img src=x onerror=alert(1)>`')).toBe('<p><code class="monitor-inline-code">&lt;img src=x onerror=alert(1)&gt;</code></p>');
  });

  it('strikes ~~text~~ through', () => {
    expect(Markdown.render('~~x~~')).toBe('<p><del>x</del></p>');
    expect(Markdown.render('More ~~old words~~ text, about ~5 or ~~ nothing')).toBe('<p>More <del>old words</del> text, about ~5 or ~~ nothing</p>');
    expect(Markdown.render('~~<b onclick=x>~~')).toBe('<p><del>&lt;b onclick=x&gt;</del></p>');
  });
});

describe('Markdown.render headings and rules', () => {
  it('draws #### to ###### as headings', () => {
    expect(Markdown.render('#### Summary')).toBe('<p><h4 class="monitor-h">Summary</h4></p>');
    expect(Markdown.render('###### Small <i>')).toBe('<p><h4 class="monitor-h">Small &lt;i&gt;</h4></p>');
    expect(Markdown.render('####### seven')).toBe('<p>####### seven</p>');
    // A line of bare hashes is not the heading of the paragraph under it.
    for (const h of ['#', '##', '###', '####']) {
      const out = Markdown.render('before\n\n' + h + '\n\nafter the hashes');
      expect(out).not.toMatch(/<h\d[^>]*>after the hashes/);
      expect(out).toContain('after the hashes');
    }
    expect(Markdown.render('### Three')).toBe('<p><h4 class="monitor-h">Three</h4></p>');
  });

  it('draws a line of ---, *** or ___ as a rule between its sections', () => {
    expect(Markdown.render('a\n\n---\n\nb')).toBe('<p>a</p><hr><p>b</p>');
    expect(Markdown.render('a\n***\nb\n\n  _____  \n\nc')).toBe('<p>a</p><hr><p>b</p><hr><p>c</p>');
    expect(Markdown.render('---')).toBe('<hr>');
  });

  it('leaves dashes that are not a whole line alone', () => {
    // A table's rule, a bullet, dashes in a sentence, and two dashes.
    expect(Markdown.render('| a | b |\n|---|---|\n| 1 | 2 |')).toContain('<table');
    expect(Markdown.render('| a | b |\n|---|---|\n| 1 | 2 |')).not.toContain('<hr>');
    expect(Markdown.render('- one\n- two')).toBe('<p><ul><li>one</li><li>two</li></ul></p>');
    expect(Markdown.render('a --- b\n--')).toBe('<p>a --- b<br>--</p>');
    // In a code block it is code.
    expect(Markdown.render('```yaml\n---\na: 1\n```')).not.toContain('<hr>');
  });
});

describe('Markdown.render a whole reply, quoted', () => {
  const quoted = '> ## Plan\n>\n> ```js\n> const a = 1;\n> **no**\n> ```\n>\n> | a | b |\n> |---|---|\n> | 1 | 2 |\n>\n> > said before';
  it('draws its heading, code, table and own quote as it would outside a quote', () => {
    const div = document.createElement('div');
    div.innerHTML = Markdown.render('It said:\n\n' + quoted + '\n\nAfter.');
    const q = div.querySelector('blockquote');
    expect(q.querySelector('h3').textContent).toBe('Plan');
    expect(q.querySelector('pre code').textContent).toBe('const a = 1;\n**no**');
    expect(q.querySelector('td').textContent).toBe('1');
    expect(q.querySelector('blockquote').textContent).toBe('said before');
    expect(q.textContent).not.toContain('>');
    expect(div.lastElementChild.textContent).toBe('After.');
  });

  it('counts a quoted code block with the others, its code without the >', () => {
    const f = Markdown.fences(quoted + '\n\n```\nb\n```');
    expect(f.map(x => x.code)).toEqual(['const a = 1;\n**no**\n', 'b\n']);
    expect(f[0].indent).toBe('> ');
    expect(quoted.slice(f[0].start, f[0].start + 5)).toBe('```js');
  });
});

describe('a diff in a reply', () => {
  it('marks what was added and removed, and nothing else', () => {
    document.body.innerHTML = Markdown.render('```diff\n--- a/x\n+++ b/x\n same\n-old <b>\n+new\n```');
    const text = (q) => [...document.querySelectorAll(q)].map(e => e.textContent);
    expect(text('.code-diff-add')).toEqual(['+new']);
    expect(text('.code-diff-del')).toEqual(['-old <b>']);
    expect(document.querySelector('code').textContent).toBe('--- a/x\n+++ b/x\n same\n-old <b>\n+new');
  });

  it('leaves other code alone, whatever its lines start with', () => {
    expect(Markdown.render('```yaml\n- one\n+ two\n```')).not.toContain('code-diff-');
  });
});
