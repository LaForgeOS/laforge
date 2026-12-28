// A separate worker owns SQLite. No generated JavaScript runs here. Both
// ports reach only this preview's in-memory database. The trusted frame
// alone controls transactions and can snapshot a persistent preview.
import initSqlJs from 'sql.js/dist/sql-wasm-inline.js';

function errorText(err) {
  return String(err?.message || err || 'Database operation failed.').slice(0, 1000);
}

// Let SQLite itself find statement boundaries, including quotes and comments.
function skipComments(source) {
  let text = source.trim();
  while (text.startsWith('--') || text.startsWith('/*')) {
    const line = text.startsWith('--');
    const end = text.indexOf(line ? '\n' : '*/', 2);
    if (end < 0) return '';
    text = text.slice(end + (line ? 1 : 2)).trimStart();
  }
  return text;
}

function initialize(db, schema) {
  if (typeof schema !== 'string' || schema.length > 256000 || schema.includes('\0')) throw new Error('Invalid schema.sql.');
  for (const stmt of db.iterateStatements(schema)) {
    const text = skipComments(stmt.getSQL());
    if (!/^(?:CREATE|INSERT|REPLACE|BEGIN|COMMIT|END)\b/i.test(text) &&
        !/^PRAGMA\s+foreign_keys\s*=\s*(?:ON|1|true)\s*;?$/i.test(text)) {
      throw new Error('Use CREATE and seed INSERT statements in schema.sql.');
    }
    stmt.step();
  }
}

function all(stmt) {
  const names = stmt.getColumnNames();
  const rows = [];
  let length = 2;
  while (stmt.step()) {
    const values = stmt.get();
    if (values.some(v => v !== null && typeof v !== 'string' && !Number.isFinite(v))) {
      throw new Error('Return only text, finite numbers or null from SQLite.');
    }
    const row = Object.fromEntries(names.map((name, i) => [name, values[i]]));
    length += JSON.stringify(row).length + (rows.length ? 1 : 0);
    if (length > 50000) throw new Error('The SQL result exceeds 50,000 characters. Use LIMIT.');
    rows.push(row);
  }
  return rows;
}

function query(db, method, sql, params) {
  if (typeof sql !== 'string' || sql.length > 30000 || sql.includes('\0')) throw new Error('Expected one SQL statement.');
  if (!Array.isArray(params) || params.length > 1000 ||
      !params.every(p => p === null || typeof p === 'string' || typeof p === 'boolean' || Number.isFinite(p))) {
    throw new Error('Use a list of SQL parameters containing text, numbers, booleans or null.');
  }
  const read = method === 'all';
  const text = skipComments(sql);
  if (read && !/^SELECT\b/i.test(text)) throw new Error('Only a SELECT statement is allowed here.');
  if (!read && (method !== 'run' || !/^(INSERT|REPLACE|UPDATE|DELETE)\b/i.test(text))) {
    throw new Error('Use db.run for INSERT, UPDATE, REPLACE or DELETE.');
  }
  if (read) db.run('PRAGMA query_only = ON');
  const it = db.iterateStatements(sql);
  try {
    const stmt = it.next().value;
    if (!stmt || skipComments(it.getRemainingSQL())) throw new Error('Use one SQL statement at a time.');
    stmt.bind(params);
    if (read) return all(stmt);
    // A RETURNING clause can yield rows before SQLite updates changes().
    if (stmt.step() && !stmt.reset()) throw new Error('Could not finish the SQL change.');
    return { changes: db.getRowsModified(), lastInsertRowid: db.exec('SELECT last_insert_rowid()')[0].values[0][0] };
  } finally {
    it.return();
    if (read) db.run('PRAGMA query_only = OFF');
  }
}

function configure(db) {
  db.run('PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA max_page_count=2048; PRAGMA hard_heap_limit=16777216;');
}

self.onmessage = async ({ data, ports: [control, rpc] }) => {
  self.onmessage = null;
  let db;
  try {
    const SQL = await initSqlJs();
    db = new SQL.Database(data.saved || undefined);
    configure(db);
  } catch (err) {
    control.postMessage({ error: 'SQLite unavailable: ' + errorText(err).slice(0, 960), infrastructure: true });
    return;
  }
  const persistent = data.persistent === true;
  let fresh = !data.saved;
  if (fresh) {
    try { initialize(db, data.schema); }
    catch (err) { control.postMessage({ error: 'schema.sql: ' + errorText(err).slice(0, 980) }); return; }
  }

  // Only the frame receives this control port. Verification uses SELECT
  // only. Interactive persistent actions commit after view validation,
  // so a broken handler or invalid view cannot leak writes to a later save.
  // total_changes() includes writes performed by INSTEAD OF triggers.
  const changes = () => db.exec('SELECT total_changes()')[0].values[0][0];
  let before = null;
  control.onmessage = ({ data: { sql, command } }) => {
    try {
      if (!command) return control.postMessage({ rows: query(db, 'all', sql, []) });
      if (!persistent) throw new Error('This is a temporary database.');
      if (command === 'begin' && before === null) {
        db.run('BEGIN');
        before = changes();
      } else if (command === 'rollback' && before !== null) {
        db.run('ROLLBACK');
        before = null;
      } else if (command === 'commit' && before !== null) {
        const dirty = fresh || changes() !== before;
        db.run('COMMIT');
        before = null;
        if (dirty) {
          // sql.js export reopens the connection and resets its pragmas.
          const saved = db.export();
          configure(db);
          fresh = false;
          return control.postMessage({ saved }, [saved.buffer]);
        }
      } else throw new Error('Invalid database transaction.');
      control.postMessage({ done: true });
    } catch (err) { control.postMessage({ error: errorText(err), infrastructure: !!command }); }
  };
  rpc.onmessage = ({ data: { id, method, sql, params } }) => {
    try {
      if (persistent && before === null) throw new Error('Database action ended.');
      const value = query(db, method, sql, params);
      rpc.postMessage({ id, value });
    } catch (err) { rpc.postMessage({ id, error: errorText(err) }); }
  };
  control.postMessage({ ready: true, transactions: persistent });
};
