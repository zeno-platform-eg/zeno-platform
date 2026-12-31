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

/**
 * One migrator at a time, across processes.
 *
 * Two services can share this database — that is the point of the split — and
 * two of them booting together would both read the same applied set and both try
 * the same file. The second one would fail on a table that already exists, or
 * worse, record a version it did not fully apply. A session-level advisory lock
 * makes the second process wait for the first, then read the set again.
 *
 * It is released in a finally, and PostgreSQL releases it on disconnect anyway.
 */
const LOCK_KEY = 728041; // any stable number; it only has to be ours

function withMigrationLock(run) {
  let locked = false;
  try {
    db.exec(`SELECT pg_advisory_lock(${LOCK_KEY})`);
    locked = true;
  } catch (err) {
    // A database that does not answer here is about to fail on the first
    // statement anyway; the migration error is the better message.
    return run();
  }
  try {
    return run();
  } finally {
    if (locked) {
      try {
        db.exec(`SELECT pg_advisory_unlock(${LOCK_KEY})`);
      } catch (err) {
        /* the connection is going away; the lock goes with it */
      }
    }
  }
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

/**
 * What a migration leaves behind, so the runner can tell the truth about the
 * schema instead of trusting its own bookkeeping.
 *
 * schema_migrations is a record of what this runner did. It is not the schema.
 * A database that was built by an older runner — one that recorded every file as
 * applied the moment it applied the baseline — can list a migration it never ran,
 * and then this runner skips it and the app boots against a schema older than the
 * code. Each entry below answers one question against the live catalogue: is this
 * migration's effect here? If it is not, the migration runs whether or not the
 * table claims it did, and the run says so.
 */
const EFFECTS = [
  { version: '049_impersonation', sql: "SELECT 1 FROM information_schema.columns WHERE table_name = 'sessions' AND column_name = 'impersonated_by'" },
  { version: '054_clients', sql: "SELECT 1 FROM information_schema.tables WHERE table_name = 'client_registrations'" },
  { version: '055_member_permissions', sql: "SELECT 1 FROM information_schema.tables WHERE table_name = 'member_permissions'" },
  { version: '056_tenant_roles', sql: "SELECT 1 FROM information_schema.columns WHERE table_name = 'roles' AND column_name = 'tenant_id'" },
  { version: '057_action_permissions', sql: "SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'username'" },
  { version: '058_system_roles', sql: "SELECT 1 FROM information_schema.columns WHERE table_name = 'roles' AND column_name = 'system'" },
  { version: '059_plan_limits', sql: "SELECT 1 FROM plan_features WHERE plan_id = 'plan_store_starter' AND feature_key = 'categories' AND limit_value = '5'" },
  { version: '060_store_image_quota', sql: "SELECT 1 FROM plan_features WHERE feature_key = 'store_images' LIMIT 1" },
  { version: '061_tenant_supabase', sql: "SELECT 1 FROM information_schema.columns WHERE table_name = 'tenant_databases' AND column_name = 'copy_report'" },
  { version: '062_action_permissions_seed', sql: "SELECT 1 FROM permissions WHERE key = 'app.store.products.create'" },
  { version: '063_tenant_purge_permission', sql: "SELECT 1 FROM permissions WHERE key = 'control.tenants.purge'" },
  { version: '064_client_links', sql: "SELECT 1 FROM information_schema.columns WHERE table_name = 'client_registrations' AND column_name = 'user_id'" },
  { version: '065_client_requests', sql: "SELECT 1 FROM information_schema.columns WHERE table_name = 'registration_requests' AND column_name = 'kind'" },
  { version: '066_request_shape', sql: "SELECT 1 FROM pg_constraint WHERE conname = 'registration_requests_kind_shape'" }
];

/** True when this migration's effect is in the catalogue. */
function effectPresent(effect) {
  try {
    return Boolean(db.get(effect.sql));
  } catch (err) {
    return false; // a table that does not exist yet is an effect that is absent
  }
}

/**
 * The second pass: the schema itself decides, not the bookkeeping. A migration
 * the table calls applied but whose effect is missing is run again — every file
 * from 046 up is written to be safe to re-run — and recorded. A migration whose
 * effect still is not there after that stops the boot with the file named,
 * because a server on a schema that does not match its code fails later, in
 * front of a customer, and says nothing useful.
 */
function reconcile(files, { silent = false } = {}) {
  const repaired = [];
  for (const effect of EFFECTS) {
    if (effectPresent(effect)) continue;
    const file = files.find((f) => f.replace(/\.sql$/, '') === effect.version);
    if (!file) continue;
    if (!silent) console.log(`schema is missing ${effect.version}; running it again`);
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    db.exec('BEGIN');
    try {
      db.exec(sql);
      record([effect.version]);
      db.exec('COMMIT');
      repaired.push(effect.version);
    } catch (err) {
      db.exec('ROLLBACK');
      throw new Error(`schema is missing ${effect.version} and re-running it failed: ${err.message}`);
    }
    if (!effectPresent(effect)) {
      throw new Error(`schema still does not match ${effect.version} after running it: the database and the code disagree`);
    }
  }
  return repaired;
}

/** The number a migration file starts with, or null when it has none. */
function versionNumber(version) {
  const match = String(version).match(/^(\d+)/);
  return match ? Number(match[1]) : null;
}

/**
 * Refuse a migration numbered below one that is already applied.
 *
 * The runner applies any file whose version is not in schema_migrations, so a
 * file numbered below the highest applied migration used to run here and be
 * recorded — while a fresh database would apply it in file order. The two then
 * disagree, silently, and the disagreement is only found when something is
 * missing on one of them. Failing loudly at the top of the run is cheaper.
 */
function outOfOrder(files, applied) {
  const appliedNumbers = [...applied].map(versionNumber).filter((n) => n !== null);
  if (!appliedNumbers.length) return null;
  const highest = Math.max(...appliedNumbers);
  const highestVersion = [...applied].find((v) => versionNumber(v) === highest) || String(highest);
  const pending = files
    .map((file) => file.replace(/\.sql$/, ''))
    .filter((version) => !applied.has(version));
  const offender = pending.find((version) => {
    const number = versionNumber(version);
    return number !== null && number < highest;
  });
  return offender ? { offender, highestVersion } : null;
}

function migrate(options = {}) {
  return withMigrationLock(() => migrateOnce(options));
}

function migrateOnce({ silent = false } = {}) {
  ensureTable();
  const files = migrationFiles();
  let applied = appliedVersions();
  const done = [];

  if (applied.size === 0 && fs.existsSync(BASELINE)) {
    applyBaseline(files);
    applied = appliedVersions();
    if (!silent) console.log('applied the PostgreSQL schema baseline');
  }

  const order = outOfOrder(files, applied);
  if (order) {
    throw new Error(
      `migration ${order.offender} is numbered below ${order.highestVersion}, which is already applied. ` +
        'Running it here would leave this database different from a fresh one. ' +
        'Renumber the file above the highest applied migration.'
    );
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
  const repaired = reconcile(files, { silent });
  if (repaired.length && !silent) console.log(`repaired ${repaired.length} migration(s) the table already claimed`);
  if (!silent && done.length === 0 && repaired.length === 0) console.log('database is up to date');
  return { applied: done, repaired, alreadyApplied: applied.size };
}

if (require.main === module) {
  migrate();
  db.close();
}

module.exports = { migrate, migrationFiles, outOfOrder, versionNumber };
