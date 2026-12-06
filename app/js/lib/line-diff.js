/* ═══════════════════════════════════════════════════════════════════
   NICE — LineDiff
   What changed between two versions of a text, line by line, as the
   hunks a unified diff shows: runs of removed and added lines with a few
   unchanged lines around them. Code's Diff tab draws them.

     LineDiff.diff(before, after, { context })
       → { hunks: [{ oldStart, newStart, lines: [{ type, text, old, new }] }],
           added, removed, coarse }

   `type` is ' ', '-' or '+'; `old` / `new` are the line's numbers in
   each version (null where it has none). `before` may be null for a file
   that did not exist. `coarse` is true when the two were too far apart
   to compare line by line, and the changed stretch is shown as one
   block removed and one added.
═══════════════════════════════════════════════════════════════════ */

const LineDiff = (() => {
  const CONTEXT = 3;
  // The search stops after this many edits; past it the changed stretch
  // is shown whole. It bounds the work at roughly MAX_EDITS² steps.
  const MAX_EDITS = 1000;

  // A text's lines, without the empty one a final newline leaves.
  function lines(text) {
    if (text == null || text === '') return [];
    const out = String(text).split('\n');
    if (out[out.length - 1] === '') out.pop();
    return out;
  }

  /* Myers' shortest edit script between a and b, as ops: ' ' (both),
     '-' (only in a), '+' (only in b). null when it takes more than
     MAX_EDITS edits. */
  function _script(a, b) {
    const n = a.length, m = b.length;
    if (!n && !m) return [];
    const max = Math.min(n + m, MAX_EDITS);
    const size = 2 * max + 1;
    let v = new Int32Array(size);
    const trace = [];
    let found = -1;
    for (let d = 0; d <= max && found < 0; d++) {
      trace.push(v.slice());
      for (let k = -d; k <= d; k += 2) {
        const down = k === -d || (k !== d && v[max + k - 1] < v[max + k + 1]);
        let x = down ? v[max + k + 1] : v[max + k - 1] + 1;
        let y = x - k;
        while (x < n && y < m && a[x] === b[y]) { x++; y++; }
        v[max + k] = x;
        if (x >= n && y >= m) { found = d; break; }
      }
    }
    if (found < 0) return null;
    const ops = [];
    let x = n, y = m;
    for (let d = found; d > 0; d--) {
      const prev = trace[d];
      const k = x - y;
      const down = k === -d || (k !== d && prev[max + k - 1] < prev[max + k + 1]);
      const pk = down ? k + 1 : k - 1;
      const px = prev[max + pk];
      const py = px - pk;
      while (x > px && y > py) { ops.push(' '); x--; y--; }
      ops.push(down ? '+' : '-');
      if (down) y--; else x--;
    }
    while (x > 0 && y > 0) { ops.push(' '); x--; y--; }
    return ops.reverse();
  }

  function diff(before, after, { context = CONTEXT } = {}) {
    const a = lines(before), b = lines(after);
    // What the two share at each end needs no search.
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head++;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
    const midA = a.slice(head, a.length - tail), midB = b.slice(head, b.length - tail);
    let ops = _script(midA, midB);
    const coarse = !ops;
    if (coarse) ops = [...midA.map(() => '-'), ...midB.map(() => '+')];

    // Every line of both versions in order, then the changed ones with
    // their context, cut into hunks where the gap between changes is wide.
    const all = [];
    let o = 0, n = 0;
    const push = (type) => {
      if (type === ' ') all.push({ type, text: a[o], old: ++o, new: ++n });
      else if (type === '-') all.push({ type, text: a[o], old: ++o, new: null });
      else all.push({ type, text: b[n], old: null, new: ++n });
    };
    for (let i = 0; i < head; i++) push(' ');
    ops.forEach(push);
    for (let i = 0; i < tail; i++) push(' ');

    let added = 0, removed = 0;
    const hunks = [];
    let cur = null, lastChange = -Infinity;
    all.forEach((line, i) => {
      if (line.type === ' ') return;
      if (line.type === '+') added++; else removed++;
      if (!cur || i - lastChange > 2 * context + 1) {
        if (cur) cur.end = Math.min(all.length, lastChange + context + 1);
        cur = { start: Math.max(0, i - context), end: 0 };
        hunks.push(cur);
      }
      lastChange = i;
    });
    if (cur) cur.end = Math.min(all.length, lastChange + context + 1);

    return {
      added, removed, coarse,
      hunks: hunks.map(h => {
        const part = all.slice(h.start, h.end);
        const firstOld = part.find(l => l.old != null), firstNew = part.find(l => l.new != null);
        return { oldStart: firstOld ? firstOld.old : 0, newStart: firstNew ? firstNew.new : 0, lines: part };
      }),
    };
  }

  return { diff, lines, MAX_EDITS };
})();
