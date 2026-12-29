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
    inDependencyOrder(baseline).slice(from).forEach((statement, offset) => {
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

module.exports = { inDependencyOrder, plan, apply, migrationFiles, baselineStatements, MERCHANT_BASELINE, PLATFORM_BASELINE, statementsOf, DESTRUCTIVE, HISTORICAL_REBUILDS, BASELINE };
