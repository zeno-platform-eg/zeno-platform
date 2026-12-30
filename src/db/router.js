'use strict';
/**
 * Where a merchant's data lives, and which connection serves a statement.
 *
 * One question, answered in one place: given a tenant, which database holds his
 * trading data. Every tenant answers "the shared database" until a Supabase
 * project is attached for him, and answers "his own project" from then on.
 *
 * The second job is the one that makes the split real: `routeFor` looks at a
 * statement that is about to run and decides which connection it goes on. The
 * rules are deliberately narrow, because guessing wrong here writes a
 * customer's order into the wrong database:
 *
 *   · a statement that names only merchant tables, and carries the id of a
 *     tenant who has his own project, runs on that project;
 *   · a statement that names a platform table as well stays on the platform
 *     database — the platform tables do not exist in a merchant project;
 *   · a statement that names two tenants who both have their own projects is
 *     refused, never guessed;
 *   · when a tenant's project cannot be reached the call fails loudly. It does
 *     not fall back to the shared database: a silent fallback would put his
 *     rows back in a database he was told they had left.
 */
const { PgBridge } = require('./pg');
const scope = require('./table-scope');
const secrets = require('../core/secrets');

const TABLE_RX = /(?:\bfrom\b|\bjoin\b|\binto\b|\bupdate\b)\s+"?([a-zA-Z_][a-zA-Z0-9_]*)"?/gi;

/** Every table name a statement reads or writes. Unknown words are ignored. */
function tablesIn(sql) {
  const found = new Set();
  let match;
  TABLE_RX.lastIndex = 0;
  while ((match = TABLE_RX.exec(String(sql || '')))) {
    const name = match[1].toLowerCase();
    if (name === 'select' || name === 'set' || name === 'where') continue;
    found.add(name);
  }
  return found;
}

const SHARED = Object.freeze({ kind: 'shared' });

let cache = { at: 0, ids: new Set() };
const CACHE_MS = 5000;
const bridges = new Map();

/** The tenants whose data now lives in their own project. */
function attachedIds() {
  const now = Date.now();
  if (now - cache.at < CACHE_MS) return cache.ids;
  // Required lazily: this module is required by the data layer itself.
  const db = require('./index');
  const rows = db.sharedAll("SELECT tenant_id FROM tenant_databases WHERE status = 'attached'");
  cache = { at: now, ids: new Set(rows.map((row) => String(row.tenant_id))) };
  return cache.ids;
}

/** Called after a tenant is attached or detached, so the next query sees it. */
function invalidate(tenantId) {
  cache = { at: 0, ids: cache.ids };
  if (tenantId) {
    const bridge = bridges.get(tenantId);
    if (bridge) {
      try {
        bridge.close();
      } catch (err) {
        /* the connection is going away regardless */
      }
      bridges.delete(tenantId);
    }
  }
}

function connectionStringFor(tenantId) {
  const db = require('./index');
  const row = db.sharedGet('SELECT conn_cipher, project_url FROM tenant_databases WHERE tenant_id = ?', [tenantId]);
  if (!row || !row.conn_cipher) return null;
  const url = secrets.decrypt(row.conn_cipher);
  if (!url) return null;
  // A connection attempt must not hang a request for two minutes.
  return /connect_timeout=/.test(url) ? url : `${url}${url.includes('?') ? '&' : '?'}connect_timeout=10`;
}

/**
 * The connection for one tenant's own project. Built once and kept, because
 * every request for that tenant goes through it. A bridge that cannot connect
 * throws here — the caller gets an error, not the shared database.
 */
function bridgeFor(tenantId) {
  const existing = bridges.get(tenantId);
  if (existing && !existing.closed) return existing;
  const connectionString = connectionStringFor(tenantId);
  if (!connectionString) {
    const err = new Error('tenant database is attached but its connection string is not readable');
    err.code = 'TENANT_DB_UNAVAILABLE';
    throw err;
  }
  // A project on this machine (development, or the test suite's second
  // database) has no certificate to check; everything else is TLS.
  const local = /@(127\.0\.0\.1|localhost)[:/]/.test(connectionString);
  let bridge = null;
  try {
    bridge = new PgBridge({ connectionString, ssl: !local });
  } catch (err) {
    // A project that stops answering must leave a mark where Control reads it,
    // not only in the log. Required lazily: tenantDb loads this module.
    try {
      require('../services/tenantDb').noteConnectionFailure({ tenantId, reason: `postgres connection failed: ${err.message}` });
    } catch (_) {
      /* the note must never hide the real error */
    }
    throw err;
  }
  bridges.set(tenantId, bridge);
  return bridge;
}

/** Which connection this statement belongs on. Throws rather than guess. */
function routeFor(sql, params = []) {
  const tables = tablesIn(sql);
  if (!tables.size) return SHARED;
  let merchant = false;
  let straddling = null;
  for (const table of tables) {
    const side = scope.scopeOf(table);
    if (side === 'tenant') merchant = true;
    else if (side === 'platform') return SHARED;
    else if (side === 'shared') straddling = table;
  }
  if (!merchant) return SHARED;
  // A shared table (audit_logs, notifications) exists in the platform database
  // and not in a merchant's project. A statement that names it beside a merchant
  // table would fail on whichever side it ran, so it is refused here rather than
  // discovered as a missing relation later.
  if (straddling) {
    const err = new Error(`a statement names ${straddling} beside a merchant table, and that table lives on the platform side`);
    err.code = 'SHARED_AND_MERCHANT_REFUSED';
    throw err;
  }
  const attached = attachedIds();
  if (!attached.size) return SHARED;
  const named = new Set();
  for (const value of params) {
    if (typeof value === 'string' && attached.has(value)) named.add(value);
  }
  if (named.size === 0) return SHARED;
  if (named.size > 1) {
    const err = new Error('a single statement names two tenants that keep separate databases');
    err.code = 'CROSS_TENANT_REFUSED';
    throw err;
  }
  const tenantId = [...named][0];
  return { kind: 'own', tenantId, bridge: bridgeFor(tenantId) };
}

/** 'shared' until a project is linked and attached; 'own' after that. */
function homeOf(tenantId) {
  const db = require('./index');
  const row = db.sharedGet(
    'SELECT provider, project_url, status, schema_version, last_checked_at, attached_at FROM tenant_databases WHERE tenant_id = ?',
    [tenantId]
  );
  if (!row || row.status !== 'attached' || !row.project_url) {
    return {
      kind: 'shared',
      tenantId,
      provider: 'shared',
      projectUrl: null,
      schemaVersion: row ? Number(row.schema_version) || 0 : 0,
      reason: row ? row.status : 'not_linked'
    };
  }
  return {
    kind: 'own',
    tenantId,
    provider: row.provider,
    projectUrl: row.project_url,
    schemaVersion: Number(row.schema_version) || 0,
    lastCheckedAt: row.last_checked_at || null,
    attachedAt: row.attached_at || null,
    reason: 'attached'
  };
}

/** True when this tenant's trading data must be read from his own project. */
function isSeparate(tenantId) {
  return homeOf(tenantId).kind === 'own';
}

function closeAll() {
  for (const [id, bridge] of bridges) {
    try {
      bridge.close();
    } catch (err) {
      /* shutting down */
    }
    bridges.delete(id);
  }
}

module.exports = { homeOf, isSeparate, routeFor, bridgeFor, attachedIds, invalidate, tablesIn, closeAll };
