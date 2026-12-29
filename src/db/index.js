'use strict';
/**
 * Database access layer.
 *
 * The platform runs on PostgreSQL. Every query in the application goes through
 * this module, and every tenant-owned query goes through a repository function
 * that takes an explicit tenant id taken from the authenticated session, never
 * from the request body.
 *
 * The shape of this module is unchanged from the SQLite build on purpose: the
 * repositories call db.get / db.all / db.run / db.exec / db.tx synchronously, so
 * the PostgreSQL implementation sits behind the same five functions (a worker
 * thread holds the connection; see pg.js) and statements are translated from the
 * SQLite dialect on their way out (see sql-translate.js). docs/database.md
 * describes the PostgreSQL target, including the row-level-security policies.
 */
const config = require('../config');
const { PgBridge } = require('./pg');
const { translate } = require('./sql-translate');
const router = require('./router');

let bridge = null;
let depth = 0;

function normalize(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
}

function connect() {
  if (bridge) return bridge;
  if (!config.databaseUrl) {
    throw new Error('DATABASE_URL is required: ZENO runs on PostgreSQL');
  }
  bridge = new PgBridge({ connectionString: config.databaseUrl, ssl: config.databaseSsl });
  return bridge;
}

function execute(sql, params = []) {
  const plan = translate(sql);
  if (plan.skip) return { rows: [], rowCount: 0 };
  const values = params.map(normalize);
  /**
   * Which database this statement belongs on. A tenant who has his own project
   * answers here, and nothing below falls back: if his project cannot be
   * reached the error goes to the caller.
   */
  const route = router.routeFor(plan.text, values);
  if (route.kind === 'own') {
    // Two databases cannot share one transaction, so a statement that belongs
    // to a tenant's own project runs on its own connection, atomically there.
    return route.bridge.query(plan.text, values);
  }
  const conn = connect();
  if (depth > 0 && !plan.transactionControl) {
    // SQLite lets a failed statement leave the surrounding transaction usable.
    // PostgreSQL aborts the whole transaction instead, so each statement inside
    // a transaction runs under its own savepoint and the two behave the same.
    conn.query('SAVEPOINT zeno_stmt', []);
    try {
      const result = conn.query(plan.text, values);
      conn.query('RELEASE SAVEPOINT zeno_stmt', []);
      return result;
    } catch (err) {
      try {
        conn.query('ROLLBACK TO SAVEPOINT zeno_stmt', []);
        conn.query('RELEASE SAVEPOINT zeno_stmt', []);
      } catch (_) {
        /* the transaction is already gone; the caller's rollback decides */
      }
      throw err;
    }
  }
  return conn.query(plan.text, values);
}

function all(sql, params = []) {
  return execute(sql, params).rows;
}

function get(sql, params = []) {
  const rows = all(sql, params);
  return rows.length ? rows[0] : null;
}

function run(sql, params = []) {
  const result = execute(sql, params);
  return { changes: result.rowCount, lastInsertRowid: 0 };
}

function exec(sql) {
  execute(sql, []);
}

/**
 * Run fn inside a single write transaction. Rolls back on any throw.
 * Nested calls reuse the outer transaction.
 */
function tx(fn) {
  if (depth > 0) return fn();
  const conn = connect();
  conn.query('BEGIN', []);
  depth += 1;
  try {
    const result = fn();
    conn.query('COMMIT', []);
    return result;
  } catch (err) {
    try {
      conn.query('ROLLBACK', []);
    } catch (_) {
      /* ignore rollback failure */
    }
    throw err;
  } finally {
    depth -= 1;
  }
}

function close() {
  router.closeAll();
  if (bridge) {
    bridge.close();
    bridge = null;
  }
}

/**
 * The platform database, explicitly.
 *
 * Used by the two places that must read the shared side even when a tenant has
 * his own project: moving his rows out of it, and reporting on it. Everything
 * else asks the router.
 */
function sharedAll(sql, params = []) {
  const plan = translate(sql);
  if (plan.skip) return [];
  return connect().query(plan.text, params.map(normalize)).rows;
}

function sharedGet(sql, params = []) {
  const rows = sharedAll(sql, params);
  return rows.length ? rows[0] : null;
}

function sharedRun(sql, params = []) {
  const plan = translate(sql);
  if (plan.skip) return { changes: 0, lastInsertRowid: 0 };
  const result = connect().query(plan.text, params.map(normalize));
  return { changes: result.rowCount, lastInsertRowid: 0 };
}

function sharedExec(sql) {
  const plan = translate(sql);
  if (plan.skip) return;
  connect().query(plan.text, []);
}

module.exports = { connect, all, get, run, exec, tx, close, normalize, sharedAll, sharedGet, sharedRun, sharedExec };
