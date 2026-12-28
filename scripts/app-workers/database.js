// A separate worker owns SQLite. No generated JavaScript runs here. Both
// ports reach only this preview's in-memory database, discarded on close.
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

self.onmessage = async ({ data, ports: [control, rpc] }) => {
  self.onmessage = null;
  let db;
  try {
    const SQL = await initSqlJs();
    db = new SQL.Database();
    db.run('PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA max_page_count=2048; PRAGMA hard_heap_limit=16777216;');
  } catch (err) {
    control.postMessage({ error: 'SQLite unavailable: ' + errorText(err).slice(0, 960), infrastructure: true });
    return;
  }
  try { initialize(db, data.schema); }
  catch (err) { control.postMessage({ error: 'schema.sql: ' + errorText(err).slice(0, 980) }); return; }

  // A dedicated read-only port keeps verification independent of the app.
  control.onmessage = ({ data: { sql } }) => {
    try { control.postMessage({ rows: query(db, 'all', sql, []) }); }
    catch (err) { control.postMessage({ error: errorText(err) }); }
  };
  rpc.onmessage = ({ data: { id, method, sql, params } }) => {
    try { rpc.postMessage({ id, value: query(db, method, sql, params) }); }
    catch (err) { rpc.postMessage({ id, error: errorText(err) }); }
  };
  control.postMessage({ ready: true });
};
