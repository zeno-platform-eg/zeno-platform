'use strict';
/**
 * Migration runner.
 *
 * On an empty database it applies src/db/postgres-schema.sql — the PostgreSQL
 * shape generated from the live database by scripts/build-postgres-schema.js —
 * and records every migration file in the repository as applied, because that
 * shape is what those migrations add up to. After that it applies, in filename
 * order, any migration file that is newer than the baseline. Every step runs
 * inside a transaction and is recorded in schema_migrations, so a run that dies
 * half way leaves the database where it was.
 *
 * Safe to re-run.
 */
const fs = require('node:fs');
const path = require('node:path');
const db = require('./index');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
const BASELINE = path.join(__dirname, 'postgres-schema.sql');

function ensureTable() {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version text PRIMARY KEY,
    applied_at text NOT NULL
  )`);
}

function appliedVersions() {
  return new Set(db.all('SELECT version FROM schema_migrations').map((r) => r.version));
}

function migrationFiles() {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
}

function record(versions) {
  const now = new Date().toISOString();
  for (const version of versions) {
    db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?) ON CONFLICT DO NOTHING', [
      version,
      now
    ]);
  }
}

function applyBaseline(files) {
  const sql = fs.readFileSync(BASELINE, 'utf8');
  db.exec('BEGIN');
  try {
    db.exec(sql);
    record(files.map((f) => f.replace(/\.sql$/, '')));
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw new Error(`schema baseline failed: ${err.message}`);
  }
}

function migrate({ silent = false } = {}) {
  ensureTable();
  const files = migrationFiles();
  let applied = appliedVersions();
  const done = [];

  if (applied.size === 0 && fs.existsSync(BASELINE)) {
    applyBaseline(files);
    applied = appliedVersions();
    if (!silent) console.log('applied the PostgreSQL schema baseline');
  }

  for (const file of files) {
    const version = file.replace(/\.sql$/, '');
    if (applied.has(version)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    db.exec('BEGIN');
    try {
      db.exec(sql);
      record([version]);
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

module.exports = { migrate, migrationFiles };
