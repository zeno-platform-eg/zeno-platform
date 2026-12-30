'use strict';
/**
 * Provisioning a tenant's own database.
 *
 * Three rules, and they are the reason this file exists at all:
 *
 *   1. It never destroys anything. Every statement it runs is a CREATE that is
 *      allowed to find the object already there, or an index on a table it just
 *      made sure exists. There is no DROP, no TRUNCATE, no ALTER ... DROP, and
 *      a statement that contains one is refused before it reaches the target.
 *   2. It runs against an empty project and against one that already carries our
 *      tables. Both end in the same state, and neither loses a row.
 *   3. It is resumable. Each step that lands is recorded, so a run that dies
 *      half way is picked up from the last recorded step instead of starting over
 *      or believing it finished.
 *
 * The client is injected (a `pg` client in production, a stub in the tests), so
 * the logic is testable without a live database.
 */
const fs = require('node:fs');
const path = require('node:path');

const MIGRATIONS_DIR = path.join(__dirname, '..', 'db', 'migrations');
// Two baselines, one per side of the split. A merchant database gets the
// merchant one; the platform's own database gets the platform one.
const MERCHANT_BASELINE = path.join(__dirname, '..', 'db', 'merchant-baseline.sql');
const PLATFORM_BASELINE = path.join(__dirname, '..', 'db', 'platform-baseline.sql');
const BASELINE = MERCHANT_BASELINE;

/** Anything that could remove or rewrite existing data is refused outright. */
const DESTRUCTIVE = /\b(drop\s+(table|schema|column|database)|truncate|delete\s+from|alter\s+table\s+\S+\s+drop)\b/i;

/**
 * Files that rebuild a table by dropping it. They are history, not a schema:
 * they were written to move the shared SQLite database from one shape to the
 * next, and replaying them against a customer's project would delete his rows.
 * A fresh tenant database gets the final shape from a baseline instead, so these
 * are skipped here by name and reported, never run.
 */
const HISTORICAL_REBUILDS = new Set(['018_pos.sql', '026_courier_portal.sql']);

function migrationFiles() {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort();
}

/**
 * The baseline is what a tenant's project actually gets: one generated file,
 * every table and index in its current shape, each statement idempotent. The
 * migration history is kept below only as a fallback for when the baseline has
 * not been generated yet.
 */
function baselineStatements(side = 'merchant') {
  const file = side === 'platform' ? PLATFORM_BASELINE : MERCHANT_BASELINE;
  if (!fs.existsSync(file)) return null;
  const sql = fs.readFileSync(file, 'utf8');
  return sql
    .split(/;\s*(?:\r?\n|$)/)
    .map((part) => part.replace(/^--.*$/gm, '').trim())
    .filter(Boolean);
}

/**
 * Order the baseline so every table comes after the tables it points at.
 *
 * The baseline is generated from the live SQLite schema, and SQLite lets a
 * CREATE TABLE name a table that does not exist yet. Postgres does not: the
 * first foreign key met before its target stops the whole run. Running it in
 * the file's own order against a real project failed on the second statement
 * and would have stopped provisioning for good. Everything that is not a table
 * (indexes, triggers) is placed after every table has been created.
 */
function inDependencyOrder(statements) {
  const tables = [];
  const rest = [];
  for (const statement of statements) {
    const created = /create\s+table\s+(?:if\s+not\s+exists\s+)?"?([\w.]+)"?/i.exec(statement);
    if (created) {
      const refs = [...statement.matchAll(/references\s+"?([\w.]+)"?/gi)].map((m) => m[1].toLowerCase());
      tables.push({ name: created[1].toLowerCase(), statement, refs });
    } else {
      rest.push(statement);
    }
  }
  const known = new Set(tables.map((t) => t.name));
  const placed = new Set();
  const out = [];
  let guard = tables.length + 1;
  while (placed.size < tables.length && guard-- > 0) {
    for (const table of tables) {
      if (placed.has(table.name)) continue;
      const waiting = table.refs.filter((ref) => known.has(ref) && !placed.has(ref));
      if (waiting.length) continue;
      out.push(table.statement);
      placed.add(table.name);
    }
  }
  // A cycle among tables cannot be ordered this way; the rest keep their order.
  for (const table of tables) if (!placed.has(table.name)) out.push(table.statement);
  return out.concat(rest);
}


/**
 * Tables the generated baseline predates.
 *
 * The merchant baseline is produced from the live schema by
 * scripts/build-baselines.js, which still walks the old SQLite catalogue and so
 * has not been regenerated since the inbox, branch and pickup migrations
 * landed. Without these six, a tenant's own project would be missing the tables
 * those features write to, and moving his rows would silently skip them. They
 * are plain tables with no foreign keys, they are idempotent, and they are
 * filtered out below if the baseline ever catches up.
 */
const SUPPLEMENT = [
  `CREATE TABLE IF NOT EXISTS customer_threads (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, customer_id TEXT, customer_name TEXT NOT NULL,
    customer_phone TEXT, channel TEXT NOT NULL DEFAULT 'in_app', subject TEXT, last_message_at TEXT,
    last_message_preview TEXT, unread_count INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_customer_threads_tenant ON customer_threads (tenant_id, last_message_at DESC)`,
  `CREATE TABLE IF NOT EXISTS customer_messages (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, thread_id TEXT NOT NULL, direction TEXT NOT NULL,
    body TEXT NOT NULL, author_name TEXT, created_at TEXT NOT NULL, read_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS idx_customer_messages_thread ON customer_messages (thread_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS support_tickets (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT, subject TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS support_messages (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, ticket_id TEXT NOT NULL, author TEXT NOT NULL,
    author_name TEXT, body TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_support_tickets_tenant ON support_tickets (tenant_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_support_messages_ticket ON support_messages (ticket_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS shipping_branches (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, phone TEXT, governorates TEXT,
    is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_shipping_branches_tenant ON shipping_branches (tenant_id, name)`,
  `CREATE TABLE IF NOT EXISTS shipping_pickups (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, merchant_name TEXT NOT NULL, pickup_date TEXT NOT NULL,
    window_from TEXT, window_to TEXT, parcels INTEGER NOT NULL DEFAULT 1, courier_id TEXT,
    status TEXT NOT NULL DEFAULT 'scheduled', notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_pickups_tenant ON shipping_pickups (tenant_id, pickup_date)`,
  // The assignment desk's scanned run: the parcels a clerk has scanned for one
  // courier before the whole run is handed over.
  `CREATE TABLE IF NOT EXISTS shipment_scans (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, shipment_id TEXT NOT NULL, courier_id TEXT NOT NULL,
    barcode TEXT NOT NULL, scanned_by TEXT, scanned_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_shipment_scans_courier ON shipment_scans (tenant_id, courier_id, scanned_at)`,
  // يومية المندوب: the cash a courier handed over at the end of one day. The
  // rest of the sheet is counted from the parcels; this is the only number a
  // person types, and it belongs to the merchant's own books.
  `CREATE TABLE IF NOT EXISTS courier_days (
    tenant_id TEXT NOT NULL, courier_id TEXT NOT NULL, day TEXT NOT NULL,
    handed_over INTEGER NOT NULL DEFAULT 0, note TEXT, recorded_by TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY (tenant_id, courier_id, day))`,
  `CREATE INDEX IF NOT EXISTS idx_courier_days_tenant_day ON courier_days (tenant_id, day)`,
  // الإدارة المالية: the withdrawals the office is asked for. The accounts and the
  // journals are in the baseline; this is the queue that leads to a journal.
  `CREATE TABLE IF NOT EXISTS money_requests (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, account_id TEXT NOT NULL, amount INTEGER NOT NULL,
    reason TEXT, status TEXT NOT NULL DEFAULT 'pending', requested_by TEXT, decided_by TEXT,
    decided_at TEXT, decision_note TEXT, journal_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_money_requests_tenant ON money_requests (tenant_id, status)`,
  // إعدادات السياسة: the office's own defaults and its own statuses.
  `CREATE TABLE IF NOT EXISTS ship_policy (
    tenant_id TEXT PRIMARY KEY, default_shipping_price INTEGER NOT NULL DEFAULT 0,
    default_courier_commission INTEGER NOT NULL DEFAULT 0, default_product_price INTEGER NOT NULL DEFAULT 0,
    commission_statuses TEXT, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ship_statuses (
    tenant_id TEXT NOT NULL, key TEXT NOT NULL, name_ar TEXT NOT NULL, name_en TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 100, collection_method TEXT NOT NULL DEFAULT 'cash',
    counts_completed INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL, PRIMARY KEY (tenant_id, key))`
];

/** Statements from SUPPLEMENT whose table the baseline does not already create. */
function supplementFor(statements) {
  const present = new Set();
  for (const statement of statements) {
    const created = /create\s+table\s+(?:if\s+not\s+exists\s+)?"?([\w.]+)"?/i.exec(statement);
    if (created) present.add(created[1].toLowerCase());
  }
  const tables = new Set();
  for (const statement of SUPPLEMENT) {
    const created = /create\s+table\s+(?:if\s+not\s+exists\s+)?"?([\w.]+)"?/i.exec(statement);
    if (created) tables.add(created[1].toLowerCase());
  }
  const needed = [...tables].filter((name) => !present.has(name));
  return SUPPLEMENT.filter((statement) => {
    const created = /create\s+table\s+(?:if\s+not\s+exists\s+)?"?([\w.]+)"?/i.exec(statement);
    if (created) return needed.includes(created[1].toLowerCase());
    // An index belongs with its table; keep it only if that table is new.
    const on = /\bon\s+"?([\w.]+)"?/i.exec(statement);
    return on ? needed.includes(on[1].toLowerCase()) : true;
  });
}

function statementsOf(sql) {
  return String(sql)
    .split(/;\s*(?:\r?\n|$)/)
    .map((part) => part.trim())
    .filter((part) => part && !/^--/.test(part));
}

/**
 * What this run would do, without doing it: the statements, the files, and any
 * statement refused for being destructive.
 */
function plan({ from = 0, files = migrationFiles(), useBaseline = true, side = 'merchant' } = {}) {
  const steps = [];
  const refused = [];
  const skipped = [];

  const baseline = useBaseline ? baselineStatements(side) : null;
  if (baseline) {
    inDependencyOrder(baseline.concat(supplementFor(baseline))).slice(from).forEach((statement, offset) => {
      if (DESTRUCTIVE.test(statement)) {
        refused.push({ file: 'tenant-baseline.sql', statement: statement.slice(0, 120) });
        return;
      }
      steps.push({ file: 'tenant-baseline.sql', index: from + offset, statement });
    });
    return { steps, refused, skipped, source: side === 'platform' ? 'platform-baseline' : 'baseline' };
  }

  files.slice(from).forEach((file, index) => {
    if (HISTORICAL_REBUILDS.has(file)) {
      skipped.push({ file, reason: 'إعادة بناء جدول بإسقاطه — تاريخي، لا يُنفّذ على قاعدة عميل' });
      return;
    }
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    for (const statement of statementsOf(sql)) {
      if (DESTRUCTIVE.test(statement)) {
        refused.push({ file, statement: statement.slice(0, 120) });
        continue;
      }
      steps.push({ file, index: from + index, statement });
    }
  });
  return { steps, refused, skipped, source: 'migrations' };
}

/**
 * Apply the plan. `onStep` is called after each file lands, which is what makes
 * a resumed run start where the last one stopped.
 */
async function apply({ client, from = 0, files = migrationFiles(), onStep = null, planOverride = null, side = 'merchant' } = {}) {
  const { steps, refused, source } = planOverride || plan({ from, files, side });
  if (refused.length) {
    return { ok: false, refused, applied: 0, reason: 'الخطة تحتوي على أمر مدمّر — مرفوضة قبل التنفيذ' };
  }
  let applied = 0;
  let lastIndex = from - 1;
  for (const step of steps) {
    try {
      await client.query(step.statement);
    } catch (err) {
      return {
        ok: false,
        applied,
        reason: `فشل عند الخطوة ${step.index + 1} (${step.file}): ${err.message}`,
        resumableFrom: lastIndex + 1
      };
    }
    applied += 1;
    lastIndex = step.index;
    if (onStep) await onStep({ file: step.file, index: step.index + 1 });
  }
  return { ok: true, applied, schemaVersion: lastIndex + 1, source };
}

module.exports = { inDependencyOrder, plan, apply, migrationFiles, baselineStatements, statementsOf, supplementFor, SUPPLEMENT, MERCHANT_BASELINE, PLATFORM_BASELINE, DESTRUCTIVE, HISTORICAL_REBUILDS, BASELINE };
