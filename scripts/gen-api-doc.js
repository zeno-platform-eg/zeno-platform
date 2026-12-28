'use strict';
/**
 * Regenerates the endpoint table in docs/api.md from the endpoint table in
 * src/api/endpoints.js, so the documentation cannot drift from the code.
 *
 *   node scripts/gen-api-doc.js
 */
const fs = require('fs');
const path = require('path');
const { endpoints } = require('../src/api/endpoints');

const docPath = path.join(__dirname, '..', 'docs', 'api.md');
const doc = fs.readFileSync(docPath, 'utf8');

const authLabel = (endpoint) => {
  if (endpoint.auth === 'public') return endpoint.csrf ? 'public + CSRF' : 'public';
  const base = endpoint.auth === 'platform' ? 'platform' : 'tenant';
  return endpoint.csrf ? `${base} + CSRF` : base;
};

const rows = endpoints.map(
  (e) => `| ${e.method} | \`${e.path}\` | ${authLabel(e)} | ${e.permission ? `\`${e.permission}\`` : '—'} |`
);

const table = ['| Method | Path | Auth | Permission |', '| --- | --- | --- | --- |', ...rows].join('\n');

const start = doc.indexOf('| Method | Path | Auth | Permission |');
const endMarker = '\n\nMoney and shipping operations';
const end = doc.indexOf(endMarker);
if (start === -1 || end === -1) {
  console.error('Could not find the endpoint table markers in docs/api.md');
  process.exit(1);
}
const next = `${doc.slice(0, start)}${table}${doc.slice(end)}`;
fs.writeFileSync(docPath, next);
console.log(`docs/api.md updated with ${endpoints.length} endpoints`);
