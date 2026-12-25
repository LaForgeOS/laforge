/**
 * A stand-in for chat_sync_items as the API serves it, for ChatSync's tests:
 *   - each write is stamped later than the last, by the table's own clock,
 *   - an insert that finds its row there leaves it (ignoreDuplicates), and
 *     gives back only what it put in,
 *   - an update writes only where every filter holds, and gives back what it
 *     changed,
 *   - a delete takes away every row its filters hold for,
 *   - text that is not valid (half an emoji, a NUL) is turned away (22P02),
 *     and with it the whole request, as is a row `refuse` names (23514).
 * `gate` holds each read until it is let go, `hold` each write. was() is the
 * table as it stands; `stale` set to one answers the next read from it, as
 * when another device writes while the answer is on its way.
 */
const copy = (v) => JSON.parse(JSON.stringify(v));
const name = (r) => r.kind + ':' + r.item_id;
const broken = (v) => { const s = JSON.stringify(v); return /\\ud[89a-f]|\\u0000/i.test(s); };

export function syncTable() {
  const t = {};
  t.reset = () => Object.assign(t, { rows: new Map(), clock: Date.parse('2026-12-09T12:00:00Z'), writes: [], requests: [], gate: null, hold: null, refuse: null, stale: null, client: { from } });
  t.was = () => new Map([...t.rows].map(([k, r]) => [k, copy(r)]));
  const put = (r) => {
    t.clock += 1000;
    const row = { ...copy(r), updated_at: new Date(t.clock).toISOString() };
    t.rows.set(name(r), row);
    t.writes.push(name(r) + (r.deleted ? ' (deleted)' : ''));
    return { kind: r.kind, item_id: r.item_id, updated_at: row.updated_at };
  };
  const turnedAway = (list) => {
    if (list.some(r => broken(r.data))) return { data: null, error: { code: '22P02', message: 'invalid input syntax for type json' } };
    if (t.refuse && list.some(t.refuse)) return { data: null, error: { code: '23514', message: 'new row violates check constraint' } };
    return null;
  };
  function from() {
    const filters = [];
    let most = 1e9, run = null;
    const held = (r) => filters.every(f => f(r));
    const api = {
      select: () => api,
      order: () => api,
      limit: (n) => { most = n; return api; },
      gte: (k, v) => { filters.push(r => r[k] >= v); return api; },
      gt: (k, v) => { filters.push(r => r[k] > v); return api; },
      eq: (k, v) => { filters.push(r => r[k] === v); return api; },
      in: (k, list) => { filters.push(r => list.includes(r[k])); return api; },
      upsert: (list, opts = {}) => {
        run = async () => {
          if (t.hold) await t.hold();
          t.requests.push(list.map(name));
          const no = turnedAway(list);
          if (no) return no;
          return { data: list.filter(r => !(opts.ignoreDuplicates && t.rows.has(name(r)))).map(put), error: null };
        };
        return api;
      },
      update: (patch) => {
        run = async () => {
          if (t.hold) await t.hold();
          const found = [...t.rows.values()].filter(held);
          t.requests.push(found.map(name));
          const no = turnedAway(found.map(r => ({ ...r, ...patch })));
          if (no) return no;
          return { data: found.map(r => put({ ...r, ...patch })), error: null };
        };
        return api;
      },
      delete: () => {
        run = async () => {
          const found = [...t.rows.values()].filter(held);
          found.forEach(r => t.rows.delete(name(r)));
          return { data: null, error: null };
        };
        return api;
      },
      then: (ok, bad) => (run ? run() : (async () => {
        if (t.gate) await t.gate();
        const rows = t.stale || t.rows;
        t.stale = null;
        return { data: [...rows.values()].filter(held).sort((a, b) => a.updated_at.localeCompare(b.updated_at)).slice(0, most).map(copy), error: null };
      })()).then(ok, bad),
    };
    return api;
  }
  return t.reset();
}
