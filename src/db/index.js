'use strict';
/**
 * Database access layer.
 *
 * This environment runs SQLite (node:sqlite) so the platform boots with zero
 * external services. Every query in the application goes through this module,
 * and every tenant-owned query goes through a repository function that takes an
 * explicit tenant id taken from the authenticated session, never from the
 * request body. docs/database.md describes the PostgreSQL + Row Level Security
 * target for production, including the policy text.
 */
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const config = require('../config');

let db = null;

function normalize(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
}

function connect() {
  if (db) return db;
  const dir = path.dirname(config.dbPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  db = new DatabaseSync(config.dbPath);
  // WAL is preferred on a local disk. Some network filesystems cannot provide
  // the shared-memory mapping WAL needs, so fall back to a rollback journal
  // instead of failing to boot.
  try {
    db.exec('PRAGMA journal_mode = WAL');
  } catch (err) {
    console.warn('[zeno] WAL unavailable, using a rollback journal:', err.message);
    db.exec('PRAGMA journal_mode = DELETE');
  }
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA synchronous = NORMAL');
  return db;
}

function all(sql, params = []) {
  const conn = connect();
  const stmt = conn.prepare(sql);
  return stmt.all(...params.map(normalize));
}

function get(sql, params = []) {
  const rows = all(sql, params);
  return rows.length ? rows[0] : null;
}

function run(sql, params = []) {
  const conn = connect();
  const stmt = conn.prepare(sql);
  return stmt.run(...params.map(normalize));
}

function exec(sql) {
  connect().exec(sql);
}

/**
 * Run fn inside a single write transaction. Rolls back on any throw.
 * Nested calls reuse the outer transaction.
 */
let depth = 0;
function tx(fn) {
  const conn = connect();
  if (depth > 0) return fn();
  conn.exec('BEGIN IMMEDIATE');
  depth += 1;
  try {
    const result = fn();
    conn.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      conn.exec('ROLLBACK');
    } catch (_) {
      /* ignore rollback failure */
    }
    throw err;
  } finally {
    depth -= 1;
  }
}

function close() {
  if (db) {
    db.close();
    db = null;
  }
}

module.exports = { connect, all, get, run, exec, tx, close, normalize };
