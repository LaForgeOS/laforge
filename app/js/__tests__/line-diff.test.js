/**
 * LineDiff (lib/line-diff.js): what changed between two texts, as hunks.
 */

import { describe, it, expect } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

loadModule('lib/line-diff.js');

const text = (arr) => arr.join('\n') + '\n';
const shape = (d) => d.hunks.map(h => h.lines.map(l => l.type + l.text));
// Both versions rebuilt from a diff with all of its context.
function rebuild(before, after) {
  const d = LineDiff.diff(before, after, { context: 1e9 });
  const all = d.hunks.flatMap(h => h.lines);
  return { d, old: all.filter(l => l.type !== '+').map(l => l.text), new: all.filter(l => l.type !== '-').map(l => l.text) };
}

describe('LineDiff', () => {
  it('finds nothing between equal texts', () => {
    expect(LineDiff.diff('a\nb\n', 'a\nb\n')).toEqual({ hunks: [], added: 0, removed: 0, coarse: false });
    expect(LineDiff.diff('', '').hunks).toEqual([]);
    expect(LineDiff.diff(null, '').hunks).toEqual([]);
  });

  it('shows a changed line with the lines around it', () => {
    const before = text(['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']);
    const after = before.replace('five', 'FIVE');
    const d = LineDiff.diff(before, after);
    expect(d).toMatchObject({ added: 1, removed: 1, coarse: false });
    expect(shape(d)).toEqual([[' two', ' three', ' four', '-five', '+FIVE', ' six', ' seven', ' eight']]);
    expect(d.hunks[0]).toMatchObject({ oldStart: 2, newStart: 2 });
    const changed = d.hunks[0].lines.filter(l => l.type !== ' ');
    expect(changed).toEqual([{ type: '-', text: 'five', old: 5, new: null }, { type: '+', text: 'FIVE', old: null, new: 5 }]);
  });

  it('numbers the lines after an insertion in both versions', () => {
    const d = LineDiff.diff('a\nb\n', 'a\nx\ny\nb\n');
    expect(shape(d)).toEqual([[' a', '+x', '+y', ' b']]);
    expect(d.hunks[0].lines[3]).toEqual({ type: ' ', text: 'b', old: 2, new: 4 });
  });

  it('shows a new file as all added, and an emptied one as all removed', () => {
    const made = LineDiff.diff(null, 'a\nb\n');
    expect(made).toMatchObject({ added: 2, removed: 0 });
    expect(shape(made)).toEqual([['+a', '+b']]);
    expect(made.hunks[0]).toMatchObject({ oldStart: 0, newStart: 1 });
    const emptied = LineDiff.diff('a\nb\n', '');
    expect(shape(emptied)).toEqual([['-a', '-b']]);
    expect(emptied.hunks[0]).toMatchObject({ oldStart: 1, newStart: 0 });
  });

  it('counts a text without a final newline like one with it', () => {
    expect(LineDiff.diff('a\nb', 'a\nb\n').hunks).toEqual([]);
    expect(LineDiff.lines('a\n\n')).toEqual(['a', '']);
  });

  it('cuts far-apart changes into hunks and joins near ones', () => {
    const base = Array.from({ length: 40 }, (_, i) => 'line ' + (i + 1));
    const far = base.slice(); far[2] = 'A'; far[30] = 'B';
    const d = LineDiff.diff(text(base), text(far));
    expect(d.hunks.length).toBe(2);
    expect(d.hunks[1]).toMatchObject({ oldStart: 28, newStart: 28 });
    const near = base.slice(); near[2] = 'A'; near[8] = 'B';
    expect(LineDiff.diff(text(base), text(near)).hunks.length).toBe(1);
    expect(LineDiff.diff(text(base), text(near), { context: 0 }).hunks.length).toBe(2);
  });

  it('rebuilds both versions from its lines, whatever the edits', () => {
    let seed = 7;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let round = 0; round < 200; round++) {
      const a = Array.from({ length: rnd(30) }, () => 'l' + rnd(6));
      const b = a.slice();
      for (let e = rnd(8); e > 0; e--) {
        const at = rnd(b.length + 1);
        if (rnd(2)) b.splice(at, 0, 'n' + rnd(6)); else b.splice(at, 1);
      }
      const r = rebuild(text(a), text(b));
      // No edits, or edits that undid each other: nothing to show.
      if (a.join('\n') === b.join('\n')) { expect(r.d.hunks).toEqual([]); continue; }
      expect(r.old).toEqual(a);
      expect(r.new).toEqual(b);
      expect(r.d.added - r.d.removed).toBe(b.length - a.length);
      r.d.hunks.flatMap(h => h.lines).forEach(l => { if (l.old != null) expect(a[l.old - 1]).toBe(l.text); if (l.new != null) expect(b[l.new - 1]).toBe(l.text); });
    }
  });

  it('finds the fewest changed lines', () => {
    const d = LineDiff.diff('a\nb\nc\nd\n', 'a\nc\nd\ne\n');
    expect([d.added, d.removed]).toEqual([1, 1]);
  });

  it('shows texts too far apart as one block out and one in, still exact', () => {
    const a = Array.from({ length: LineDiff.MAX_EDITS + 5 }, (_, i) => 'old ' + i);
    const b = Array.from({ length: LineDiff.MAX_EDITS + 5 }, (_, i) => 'new ' + i);
    const r = rebuild(text(['same', ...a, 'end']), text(['same', ...b, 'end']));
    expect(r.d.coarse).toBe(true);
    expect(r.old).toEqual(['same', ...a, 'end']);
    expect(r.new).toEqual(['same', ...b, 'end']);
    expect([r.d.added, r.d.removed]).toEqual([b.length, a.length]);
  });

  it('compares a long file with a small change quickly', () => {
    const a = Array.from({ length: 20000 }, (_, i) => 'line ' + i);
    const b = a.slice(); b[10000] = 'changed'; b.splice(15000, 0, 'extra');
    const started = Date.now();
    const d = LineDiff.diff(text(a), text(b));
    expect(Date.now() - started).toBeLessThan(500);
    expect([d.added, d.removed, d.coarse]).toEqual([2, 1, false]);
  });
});
