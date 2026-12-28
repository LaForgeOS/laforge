import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { tar } from '../app/js/__tests__/helpers/npm-archive.js';

const metadata = { name: 'example-labeler', version: '1.0.0', type: 'module', exports: './index.js' };
const archive = gzipSync(tar([
  ['package.json', JSON.stringify(metadata)],
  ['index.js', 'export { format } from "./lib/format.mjs";'],
  ['lib/format.mjs', [
    'if (typeof fetch !== "undefined" || typeof document !== "undefined") throw Error("Requires isolation");',
    'export function format(text) { return text.trim().toUpperCase(); }',
  ].join('\n')],
]));
const registry = 'https://registry.npmjs.org/example-labeler/';
const dist = { tarball: registry + '-/example-labeler-1.0.0.tgz',
  integrity: 'sha512-' + createHash('sha512').update(archive).digest('base64') };

export const requestsForOneInstall = [registry + metadata.version, dist.tarball];
export const digest = dist.integrity;

export async function mockNpm(page) {
  const requests = [];
  await page.route(url => url.origin === 'https://registry.npmjs.org', route => {
    const url = route.request().url();
    requests.push(url);
    const headers = { 'Access-Control-Allow-Origin': '*' };
    if (url === dist.tarball) return route.fulfill({ headers, contentType: 'application/octet-stream', body: archive });
    if (url === registry + metadata.version) return route.fulfill({ headers, json: { ...metadata, dist } });
    return route.abort();
  });
  return requests;
}

export const labelApp = {
  'package.json': '{"dependencies":{"example-labeler":"1.0.0"}}',
  'schema.sql': 'CREATE TABLE labels (title TEXT);',
  'server.js': [
    'import { format } from "example-labeler";',
    'export async function handle(action, fields, db) {',
    '  if (action === "add") await db.run("INSERT INTO labels VALUES (?)", [format(fields.title)]);',
    '  return db.all("SELECT title FROM labels");',
    '}',
  ].join('\n'),
  // A project file cannot shadow a relative dependency inside a package.
  'lib/format.js': 'export const format = () => "wrong file";',
  'view.js': 'export function render(rows) { return \'<form data-action="add"><label>Title<input name="title"></label><button>Add</button></form>\' + rows.map(r => r.title).join(", "); }',
};
