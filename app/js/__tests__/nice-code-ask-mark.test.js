/**
 * nice.js _initCodeAsk(): a question waiting in Code (leave for a step, or
 * a long step's price) is drawn only in Code, and the toast that says so is
 * gone in a few seconds. The Code side of the sidebar's NICE / Code switch
 * carries a mark until the question is answered. Code says when one starts
 * or stops waiting: CodeView.ASK_EVENT on document, detail { waiting }.
 *
 * The function is private to nice.js, so it is run here as written: its
 * text is cut from the file and run against the switch as index.html has it.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const src = readFileSync(resolve(__dirname, '..', 'nice.js'), 'utf-8');
const html = readFileSync(resolve(__dirname, '..', '..', 'index.html'), 'utf-8');
const css = readFileSync(resolve(__dirname, '..', '..', 'css', 'app.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
const m = src.match(/\n  function _initCodeAsk\(\) \{\n[\s\S]*?\n  \}\n/);
const SWITCH = html.match(/<div class="app-mode"[\s\S]*?<\/div>/);
// The buttons that open a closed sidebar: the floating mark, and the
// narrow window's top bar.
const OPENERS = [html.match(/<button[^>]*id="app-float-toggle"[\s\S]*?<\/button>/), html.match(/<button[^>]*id="mobile-sidebar-toggle"[\s\S]*?<\/button>/)];

const WAITING = 'Code is waiting for your answer';
// Each run listens on a document and a window of its own.
function start(CodeView) {
  const doc = new EventTarget();
  doc.getElementById = (id) => document.getElementById(id);
  const win = new EventTarget();
  new Function('document', 'window', 'CodeView', `${m[0]} _initCodeAsk();`)(doc, win, CodeView);
  return {
    say: (waiting) => doc.dispatchEvent(new CustomEvent('nice:code-ask', { detail: { waiting } })),
    go: () => win.dispatchEvent(new Event('hashchange')),
  };
}
const code = () => document.getElementById('app-mode-code');
const nice = () => document.querySelector('.app-mode-btn[data-mode="nice"]');

describe('a question waiting in Code, on the NICE / Code switch', () => {
  beforeEach(() => { document.body.innerHTML = SWITCH[0] + OPENERS.map(o => o[0]).join(''); });

  it('finds the function and the switch', () => {
    expect(m).toBeTruthy();
    expect(code().getAttribute('aria-label')).toBe('Code');
    // The sidebar starts it once the switch is on the page.
    expect(src.match(/_initCodeAsk\(/g)).toHaveLength(2);
    const sidebar = src.match(/\n  function _initSidebar\(\) \{\n[\s\S]*?\n  \}\n/)[0];
    expect(sidebar).toContain('_initCodeAsk();');
  });

  it('marks the Code side while a question waits, by name and on hover', () => {
    const page = start({ ASK_EVENT: 'nice:code-ask', asking: () => false });
    expect(code().classList.contains('is-asking')).toBe(false);
    page.say(true);
    expect(code().classList.contains('is-asking')).toBe(true);
    expect(code().getAttribute('aria-label')).toBe(WAITING);
    expect(code().dataset.tip).toBe(WAITING);
    // NICE's side is left as it was.
    expect(nice().classList.contains('is-asking')).toBe(false);
    expect(nice().getAttribute('aria-label')).toBe('NICE');
  });

  // With the sidebar closed the switch is out of sight: the button that
  // opens the sidebar carries the dot too, and says why to a screen reader.
  it('marks the buttons that open a closed sidebar too', () => {
    const page = start({ ASK_EVENT: 'nice:code-ask', asking: () => false });
    const openers = ['app-float-toggle', 'mobile-sidebar-toggle'].map(id => document.getElementById(id));
    for (const b of openers) { expect(b).toBeTruthy(); expect(b.classList.contains('is-asking')).toBe(false); expect(b.hasAttribute('aria-description')).toBe(false); }
    page.say(true);
    for (const b of openers) { expect(b.classList.contains('is-asking')).toBe(true); expect(b.getAttribute('aria-description')).toBe(WAITING); }
    // Their own names are left to the sidebar.
    expect(openers[0].getAttribute('aria-label')).toBe('Open sidebar');
    page.say(false);
    for (const b of openers) { expect(b.classList.contains('is-asking')).toBe(false); expect(b.hasAttribute('aria-description')).toBe(false); }
    const rule = css.match(/\.app-float-toggle\.is-asking::after,\s*\.mobile-bar-btn\.is-asking::after\s*\{([^}]*)\}/);
    expect(rule).toBeTruthy();
    expect(rule[1].replace(/\s+/g, '')).toContain('background:var(--dot-busy');
  });

  it('clears the mark when the question is answered', () => {
    const page = start({ ASK_EVENT: 'nice:code-ask', asking: () => false });
    page.say(true);
    page.say(false);
    expect(code().classList.contains('is-asking')).toBe(false);
    expect(code().getAttribute('aria-label')).toBe('Code');
    expect(code().dataset.tip).toBe('Code');
  });

  it('starts marked when a question is waiting already', () => {
    start({ ASK_EVENT: 'nice:code-ask', asking: () => true });
    expect(code().classList.contains('is-asking')).toBe(true);
    expect(code().getAttribute('aria-label')).toBe(WAITING);
  });

  it('keeps the mark from page to page, and drops one Code no longer stands by', () => {
    let waiting = true;
    const page = start({ ASK_EVENT: 'nice:code-ask', asking: () => waiting });
    page.say(true);
    page.go();
    expect(code().classList.contains('is-asking')).toBe(true);
    // The conversation was put away with its question, and no word came.
    waiting = false;
    page.go();
    expect(code().classList.contains('is-asking')).toBe(false);
    expect(code().getAttribute('aria-label')).toBe('Code');
  });

  it('does nothing without Code or without the switch', () => {
    expect(() => start(undefined)).not.toThrow();
    expect(code().classList.contains('is-asking')).toBe(false);
    document.body.innerHTML = '';
    expect(() => start({ ASK_EVENT: 'nice:code-ask', asking: () => true })).not.toThrow();
  });

  it('draws the mark as a dot on the button', () => {
    const rule = css.match(/\.app-mode-btn\.is-asking::after\s*\{([^}]*)\}/);
    expect(rule).toBeTruthy();
    const decl = rule[1].replace(/\s+/g, '');
    expect(decl).toContain('content:""');
    expect(decl).toContain('position:absolute');
    expect(decl).toContain('border-radius:50%');
    expect(decl).toContain('background:var(--dot-busy');
    // The dot is placed against its own button.
    expect(css.replace(/\s+/g, '')).toMatch(/\.app-mode-btn\{[^}]*position:relative/);
  });
});
