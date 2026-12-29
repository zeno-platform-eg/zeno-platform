'use strict';
/**
 * Migration runner.
 *
 * On an empty database it applies src/db/postgres-schema.sql — the PostgreSQL
 * shape generated from the live SQLite database by
 * scripts/build-postgres-schema.js. That shape is the first forty-five
 * migrations and nothing more: the generator read a database that had forty-five
 * migrations applied, and the files after that were written afterwards, in
 * PostgreSQL, against the code rather than against that old database.
 *
 * So the baseline records only the files it actually represents, and the loop
 * below then applies and records every later file. Recording all of them — which
 * this runner used to do — left a fresh environment with a schema older than the
 * code while schema_migrations claimed everything was up to date: logins failed
 * on a column that did not exist and nothing said why.
 *
 * Safe to re-run.
 */
const fs = require('node:fs');
const path = require('node:path');
const db = require('./index');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
const BASELINE = path.join(__dirname, 'postgres-schema.sql');
/** The highest migration the baseline file already contains. */
const BASELINE_COVERS = 45;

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
  // Only the files the baseline file actually contains are recorded as done.
  const covered = files.filter((f) => {
    const number = Number(String(f).slice(0, 3));
    return Number.isFinite(number) && number <= BASELINE_COVERS;
  });
  db.exec('BEGIN');
  try {
    db.exec(sql);
    record(covered.map((f) => f.replace(/\.sql$/, '')));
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
