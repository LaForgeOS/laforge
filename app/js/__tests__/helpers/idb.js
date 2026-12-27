/**
 * A small IndexedDB in memory, as much of it as Utils.bigStore's users ask
 * for: stores with a key (one field or several), get, getKey, put, delete,
 * getAll, and an index by its field's name (getAll, openCursor).
 *   full     a put fails, as with no room left
 *   noOpen   the database does not open
 *   shutAll  closes every open connection without a word, as a phone does
 * rows(db, store) gives what is kept, and seed() puts a row there.
 */
const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

export function fakeIDB() {
  const dbs = new Map();
  let open = [];
  const idb = { full: false, noOpen: false, opened: 0 };
  const later = (fn) => setTimeout(fn);
  idb.rows = (name, store) => [...((dbs.get(name) || new Map()).get(store) || { rows: new Map() }).rows.values()];
  const keyed = (keyPath, v) => (Array.isArray(keyPath) ? JSON.stringify(keyPath.map(f => v[f])) : v[keyPath]);
  idb.seed = (name, store, row) => { const s = dbs.get(name).get(store); s.rows.set(keyed(s.keyPath, row), copy(row)); };
  idb.shutAll = () => { open.forEach(d => { d.shut = true; }); open = []; };

  function connection(name) {
    const db = { shut: false, close() { db.shut = true; } };
    db.createObjectStore = (store, { keyPath }) => { dbs.get(name).set(store, { keyPath, rows: new Map() }); return { createIndex() {} }; };
    db.transaction = (store) => {
      if (db.shut) { const e = new Error('The database connection is closing.'); e.name = 'InvalidStateError'; throw e; }
      const { keyPath, rows } = dbs.get(name).get(store);
      const key = (k) => (Array.isArray(k) ? JSON.stringify(k) : k);
      const tx = { error: null };
      let waiting = 0, over = false;
      const end = () => { if (over || waiting) return; over = true; if (tx.error) { if (tx.onabort) tx.onabort(); } else if (tx.oncomplete) tx.oncomplete(); };
      const req = (fn, r = {}) => {
        waiting++;
        later(() => {
          waiting--;
          try { r.result = fn(); if (r.onsuccess) r.onsuccess(); }
          catch (e) { r.error = tx.error = e; if (r.onerror) r.onerror(); }
          later(end);
        });
        return r;
      };
      const by = (field, v) => [...rows.values()].filter(x => x[field] === v);
      tx.objectStore = () => ({
        get: (k) => req(() => copy(rows.get(key(k)))),
        getKey: (k) => req(() => (rows.has(key(k)) ? k : undefined)),
        getAll: () => req(() => [...rows.values()].map(copy)),
        getAllKeys: () => req(() => [...rows.values()].map(v => Array.isArray(keyPath) ? keyPath.map(f => v[f]) : v[keyPath])),
        clear: () => req(() => { if (idb.denyClear) throw new Error('denied'); rows.clear(); }),
        count: () => req(() => rows.size),
        put: (v) => req(() => { if (idb.full) { const e = new Error('no room'); e.name = 'QuotaExceededError'; throw e; } rows.set(keyed(keyPath, v), copy(v)); return keyed(keyPath, v); }),
        delete: (k) => req(() => { if (!idb.ignoreDelete) rows.delete(key(k)); }),
        index: (field) => ({
          getAll: (v) => req(() => by(field, v).map(copy)),
          openCursor: (v) => {
            const list = by(field, v).map(copy), r = {};
            let i = 0;
            const step = () => req(() => (i < list.length ? { value: list[i], continue: () => { i++; step(); } } : null), r);
            return step();
          },
        }),
      });
      later(end);
      return tx;
    };
    open.push(db);
    return db;
  }

  idb.open = (name) => {
    const r = {};
    later(() => {
      idb.opened++;
      if (idb.noOpen) { if (r.onerror) r.onerror(); return; }
      const fresh = !dbs.has(name);
      if (fresh) dbs.set(name, new Map());
      r.result = connection(name);
      if (fresh && r.onupgradeneeded) r.onupgradeneeded();
      if (r.onsuccess) r.onsuccess();
    });
    return r;
  };
  idb.deleteDatabase = (name) => { const r = {}; later(() => { dbs.delete(name); if (r.onsuccess) r.onsuccess(); }); return r; };
  return idb;
}
