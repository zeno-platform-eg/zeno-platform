'use strict';
/**
 * Migration runner. Applies every .sql file in src/db/migrations in filename
 * order, inside a transaction, and records the version. Safe to re-run.
 */
const fs = require('node:fs');
const path = require('node:path');
const db = require('./index');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

function ensureTable() {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`);
}

function appliedVersions() {
  return new Set(db.all('SELECT version FROM schema_migrations').map((r) => r.version));
}

function migrate({ silent = false } = {}) {
  ensureTable();
  const applied = appliedVersions();
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const done = [];
  for (const file of files) {
    const version = file.replace(/\.sql$/, '');
    if (applied.has(version)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(sql);
      db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [
        version,
        new Date().toISOString()
      ]);
      db.exec('COMMIT');
      done.push(version);
      if (!silent) console.log(`applied migration ${version}`);
    } catch (err) {
      db.exec('ROLLBACK');
      throw new Error(`migration ${version} failed: ${err.message}`);
    }
  }
  if (!silent && done.length === 0) console.log('database is up to date');
  return done;
}

if (require.main === module) {
  migrate();
  db.close();
}

module.exports = { migrate };
