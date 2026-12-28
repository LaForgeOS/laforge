// Runs only inside the disposable data: worker created by the sandbox frame.
// No frame ports, SQLite internals or acceptance checks go into the modules.
import { parse } from 'acorn';
import { simple } from 'acorn-walk';
import dayjs from 'dayjs';
import lodash from 'lodash';
import Decimal from 'decimal.js';

// The frame's policy blocks network access. Also disable these APIs directly
// (notably EventSource in Firefox), including workers that could outlive a run.
for (const key of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport',
  'importScripts', 'Worker', 'SharedWorker', 'BroadcastChannel', 'postMessage']) {
  if (key in self) Object.defineProperty(self, key, { value: undefined });
}

const packages = Object.freeze({ dayjs, lodash, 'decimal.js': Decimal });
Object.defineProperty(self, '__appLibraries', { value: packages });
const dataURL = source => 'data:text/javascript;charset=utf-8,' + encodeURIComponent(source);

// Bridge the pinned libraries into native ES modules without putting a copy
// of each library into every generated import URL.
function library(name) {
  const source = ['const lib = globalThis.__appLibraries[' + JSON.stringify(name) + ']; export default lib;'];
  for (const key of Object.keys(packages[name])) {
    if (key === 'default' || !/^[\w$]+$/.test(key) || /^\d/.test(key)) continue;
    const id = 'v' + source.length;
    source.push('const ' + id + ' = lib.' + key + '; export { ' + id + ' as ' + key + ' };');
  }
  return dataURL(source.join('\n'));
}

function resolve(from, specifier) {
  if (!/^\.{1,2}\//.test(specifier)) throw new Error('Unsupported import: ' + specifier);
  const parts = from.split('/').slice(0, -1);
  for (const part of specifier.split('/')) {
    if (part === '.') continue;
    if (part === '..') {
      if (!parts.length) throw new Error('Import leaves the project: ' + specifier);
      parts.pop();
    } else if (/^[\w.-]+$/.test(part)) parts.push(part);
    else throw new Error('Invalid module path: ' + specifier);
  }
  return parts.join('/');
}

// Parse all reachable imports before loading either entry point. Only static
// imports from the project, installed files or bundled libraries can become
// module URLs. Each package resolves relative paths inside its own root.
// The browser supplies ES module semantics, including named and default exports.
function link(files, installed = {}) {
  const urls = new Map();
  const pending = new Set();
  let budget = 2000000;
  function compile(path, owner = '') {
    const root = owner ? installed[owner].files : files;
    if (!/\.m?js$/.test(path)) path += '.js';
    const label = owner ? 'npm:' + owner + '/' + path : path;
    if (urls.has(label)) return urls.get(label);
    if (pending.has(label)) throw new Error('Circular import of ' + label);
    if (!Object.hasOwn(root, path) || typeof root[path] !== 'string') throw new Error('Missing file: ' + label);
    pending.add(label);
    const source = root[path];
    let ast;
    try { ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); }
    catch (err) { throw new Error(label + ': ' + err.message); }
    simple(ast, { ImportExpression() { throw new Error(label + ': use static imports.'); } });
    let code = '', offset = 0;
    for (const node of ast.body) {
      if (!node.source) continue;
      const { value, start, end } = node.source;
      const url = Object.hasOwn(packages, value) ? library(value)
        : Object.hasOwn(installed, value) ? compile(installed[value].entry, value)
        : compile(resolve(path, value), owner);
      code += source.slice(offset, start) + JSON.stringify(url);
      if (code.length > budget) throw new Error('The linked modules are too large.');
      offset = end;
    }
    const url = dataURL(code + source.slice(offset)) + '#' + encodeURIComponent(label);
    budget -= url.length;
    if (budget < 0) throw new Error('The linked modules are too large.');
    pending.delete(label);
    urls.set(label, url);
    return url;
  }
  return [compile('server.js'), compile('view.js')];
}

// Snapshot plain JSON without calling toJSON, getters, or methods the app
// installed. Rendering receives a separate value from the one sent for checks.
const { getPrototypeOf, getOwnPropertyDescriptor, hasOwn, prototype } = Object;
const { stringify, parse: decode } = JSON;
const { isFinite } = Number;
const { ownKeys } = Reflect;
const { isArray } = Array;
const Failure = Error;
const slice = Function.call.bind(String.prototype.slice);
function snapshot(value) {
  let json = '';
  function append(s) {
    if (json.length + s.length > 50000) throw new Failure('App data exceeds 50,000 characters.');
    json += s;
  }
  function visit(item, depth) {
    const invalid = () => { throw new Failure('Expected plain JSON data with finite numbers.'); };
    if (depth > 64) throw new Failure('App data is circular or too deeply nested.');
    if (item === null || typeof item === 'boolean' || isFinite(item) ||
        (typeof item === 'string' && item.length <= 50000)) return append(stringify(item));
    if (typeof item !== 'object') invalid();
    const array = isArray(item);
    const proto = getPrototypeOf(item);
    if (!array && proto !== prototype && proto !== null) invalid();
    const keys = ownKeys(item);
    const count = array ? item.length : keys.length;
    if (array && keys.length !== count + 1) invalid();
    append(array ? '[' : '{');
    for (let i = 0; i < count; i++) {
      const key = keys[i];
      const desc = getOwnPropertyDescriptor(item, key);
      if (typeof key !== 'string' || key.length > 50000 || (array && key !== '' + i) ||
          !desc?.enumerable || !hasOwn(desc, 'value')) invalid();
      if (i) append(',');
      if (!array) append(stringify(key) + ':');
      visit(desc.value, depth + 1);
    }
    append(array ? ']' : '}');
  }
  visit(value, 0);
  return decode(json);
}

function report(send, err) {
  let error = 'App execution failed.';
  try { error = slice(err?.message || err || error, 0, 1000); } catch {}
  send({ error });
}

// Correlate concurrent queries without exposing the MessagePort to user code.
function database(port) {
  const send = port.postMessage.bind(port);
  const promises = new Map();
  const put = promises.set.bind(promises), get = promises.get.bind(promises), remove = promises.delete.bind(promises);
  const Result = Promise;
  let next = 0;
  port.onmessage = ({ data }) => {
    const p = get(data.id);
    if (!p) return;
    remove(data.id);
    if (data.error) p.reject(new Failure(data.error));
    else p.resolve(data.value);
  };
  return (method, sql, params) => new Result((resolve, reject) => {
    if (typeof sql !== 'string' || sql.length > 30000 || !isArray(params)) throw new Failure('Expected SQL and a parameter array.');
    const id = ++next;
    send({ id, method, sql, params: snapshot(params) });
    put(id, { resolve, reject });
  });
}

self.onmessage = ({ data, ports }) => {
  self.onmessage = null;
  const [control, rpc] = ports;
  const send = control.postMessage.bind(control);
  const request = database(rpc);
  const defer = setTimeout;
  let handle, render;
  control.onmessage = ({ data }) => defer(async () => {
    let open = true, count = 0, pending = 0;
    async function query(method, sql, params) {
      if (!open || ++count > 100) throw new Failure('A maximum of 100 database calls per action is allowed.');
      pending++;
      try { return await request(method, sql, params); }
      finally { pending--; }
    }
    try {
      const state = await handle(data.action, data.fields, {
        all: (sql, params = []) => query('all', sql, params),
        run: (sql, params = []) => query('run', sql, params),
      });
      open = false;
      if (pending) throw new Failure('Await all database calls before returning from handle.');
      const value = snapshot(state);
      const html = await render(state);
      if (typeof html !== 'string' || html.length > 60000) throw new Failure('render must return up to 60,000 characters of HTML.');
      send({ value, html });
    } catch (err) { report(send, err); }
    finally { open = false; }
  }, 0);

  // Leave the message dispatch carrying the two ports before any user code runs.
  defer(async () => {
    try {
      const [server, view] = link(data.files, data.packages);
      ({ handle } = await import(server));
      ({ render } = await import(view));
      if (typeof handle !== 'function' || typeof render !== 'function') {
        throw new Failure('Export handle(action, fields, db) from server.js and render(state) from view.js.');
      }
      send({ ready: true });
    } catch (err) { report(send, err); }
  }, 0);
};
