'use strict';
/**
 * Build src/db/postgres-schema.sql from a SQLite database's own schema.
 *
 * The platform moved from SQLite to PostgreSQL. The live SQLite database already
 * carried the final shape (45 migrations applied), so the PostgreSQL schema is
 * generated from that shape rather than replayed from the SQLite migration
 * history — several of those migrations rebuilt tables by dropping and renaming
 * them, which is SQLite history and not a schema.
 *
 *   node scripts/build-postgres-schema.js path/to/zeno.db > src/db/postgres-schema.sql
 *
 * What it does: reads sqlite_master, keeps every table and index, converts the
 * SQLite type names to PostgreSQL ones, lifts every inline REFERENCES out to an
 * ALTER TABLE ... FOREIGN KEY (so table order never matters), and writes the
 * helper functions and the guard triggers the application relies on.
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const source = process.argv[2];
if (!source) {
  console.error('usage: node scripts/build-postgres-schema.js <sqlite-db>');
  process.exit(1);
}

const db = new DatabaseSync(source, { readOnly: true });
const objects = db
  .prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'")
  .all();
db.close();

const tables = objects.filter((o) => o.type === 'table');
const indexes = objects.filter((o) => o.type === 'index');

/**
 * The tables the migrations seed: the platform's own configuration, which has to
 * exist before anyone can sign in. Everything else in the database is somebody's
 * data and arrives through the data migration, not through the schema.
 */
const SEEDED = [
  'roles',
  'permissions',
  'role_permissions',
  'features',
  'plans',
  'plan_features',
  'plan_includes',
  'notification_templates',
  'platform_settings',
  'shipment_status_catalog'
];

function sqlValue(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'bigint') return String(value);
  if (value instanceof Uint8Array) return `'\\x${Buffer.from(value).toString('hex')}'`;
  return `'${String(value).replace(/'/g, "''")}'`;
}

function seedRows() {
  const reader = new DatabaseSync(source, { readOnly: true });
  const lines = [];
  for (const table of SEEDED) {
    const rows = reader.prepare(`SELECT * FROM ${table}`).all();
    if (!rows.length) continue;
    lines.push(`-- ${table}`);
    for (const row of rows) {
      const columns = Object.keys(row);
      const values = columns.map((c) => sqlValue(row[c]));
      lines.push(
        `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${values.join(', ')}) ON CONFLICT DO NOTHING;`
      );
    }
    lines.push('');
  }
  reader.close();
  return lines;
}

/** Split a parenthesised body on commas that sit at depth 0. */
function splitTopLevel(body) {
  const parts = [];
  let depth = 0;
  let current = '';
  let quote = null;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quote) {
      current += ch;
      if (ch === quote) {
        if (body[i + 1] === quote) {
          current += body[i + 1];
          i += 1;
        } else {
          quote = null;
        }
      }
      continue;
    }
    if (ch === '-' && body[i + 1] === '-') {
      // A comment inside the table body: copy it through, commas and all.
      let j = body.indexOf('\n', i);
      if (j === -1) j = body.length;
      current += body.slice(i, j);
      i = j - 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

const TYPE_MAP = [
  [/\bDOUBLE PRECISION\b/i, 'double precision'],
  [/\bREAL\b/i, 'double precision'],
  [/\bFLOAT\b/i, 'double precision'],
  [/\bBLOB\b/i, 'bytea'],
  [/\bDATETIME\b/i, 'text'],
  [/\bNUMERIC\b/i, 'numeric'],
  [/\bINTEGER\b/i, 'integer'],
  [/\bTEXT\b/i, 'text']
];

function convertTypes(sql) {
  let out = sql;
  for (const [pattern, replacement] of TYPE_MAP) out = out.replace(pattern, replacement);
  out = out.replace(/\(\s*datetime\s*\(\s*'now'\s*\)\s*\)/gi, '(zeno_now_iso())');
  out = out.replace(/\bAUTOINCREMENT\b/gi, '');
  out = out.replace(/\bCOLLATE\s+NOCASE\b/gi, '');
  return out;
}

const foreignKeys = [];

function buildTable(table) {
  const name = table.name;
  const open = table.sql.indexOf('(');
  const body = table.sql.slice(open + 1, table.sql.lastIndexOf(')'));
  const items = splitTopLevel(body);
  const columns = [];
  const constraints = [];
  for (const item of items) {
    const refMatch = item.match(/\bREFERENCES\s+("?[\w]+"?)\s*\(([^)]*)\)([^,]*)$/i);
    if (/^(CONSTRAINT|PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY)\b/i.test(item)) {
      constraints.push(convertTypes(item));
      continue;
    }
    if (refMatch) {
      const column = item.trim().split(/\s+/)[0].replace(/"/g, '');
      const rest = item.slice(0, item.length - refMatch[0].length).trim();
      const target = refMatch[1].replace(/"/g, '');
      const targetCols = refMatch[2].trim();
      const tail = (refMatch[3] || '').trim();
      columns.push(convertTypes(rest));
      foreignKeys.push(
        `ALTER TABLE ${name} ADD CONSTRAINT ${name}_${column}_fkey FOREIGN KEY (${column}) REFERENCES ${target}(${targetCols})${tail ? ` ${tail}` : ''};`
      );
      continue;
    }
    columns.push(convertTypes(item));
  }
  const all = [...columns, ...constraints];
  return `CREATE TABLE IF NOT EXISTS ${name} (\n  ${all.join(',\n  ')}\n);`;
}

const out = [];
out.push('-- ZENO PostgreSQL schema.');
out.push('-- GENERATED by scripts/build-postgres-schema.js from the live database shape.');
out.push('-- Every statement is idempotent; the whole file runs once, in one transaction,');
out.push('-- when the database is empty.');
out.push('');
out.push('-- ── Helpers the application SQL expects ──────────────────────────────────');
out.push('CREATE OR REPLACE FUNCTION zeno_now_iso() RETURNS text AS $$');
out.push("  SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS');");
out.push('$$ LANGUAGE sql STABLE;');
out.push('');
out.push('CREATE OR REPLACE FUNCTION zeno_julianday(value text) RETURNS double precision AS $$');
out.push('  SELECT CASE');
out.push("           WHEN value IS NULL OR value = '' THEN NULL");
out.push('           ELSE extract(epoch FROM (value::timestamptz)) / 86400.0 + 2440587.5');
out.push('         END;');
out.push('$$ LANGUAGE sql IMMUTABLE;');
out.push('');
out.push('-- Refuse a write with the message the guard trigger was given.');
out.push('CREATE OR REPLACE FUNCTION zeno_refuse() RETURNS trigger AS $$');
out.push('BEGIN');
out.push("  RAISE EXCEPTION '%', TG_ARGV[0];");
out.push('END;');
out.push('$$ LANGUAGE plpgsql;');
out.push('');
out.push('-- ── Tables ──────────────────────────────────────────────────────────────');
for (const table of tables) {
  out.push(buildTable(table));
  out.push('');
}
out.push('-- ── Foreign keys (added after every table exists) ───────────────────────');
for (const fk of foreignKeys) out.push(fk);
out.push('');
out.push('-- ── Indexes ─────────────────────────────────────────────────────────────');
for (const index of indexes) {
  out.push(convertTypes(index.sql).replace(/^CREATE (UNIQUE )?INDEX\s+/i, (m, unique) => `CREATE ${unique || ''}INDEX IF NOT EXISTS `) + ';');
}
out.push('');
out.push('-- ── Platform configuration the migrations used to seed ──────────────────');
out.push('-- Roles, permissions, plans, features, templates and settings: the rows that');
out.push('-- have to exist before anyone can sign in. Live values overwrite these.');
for (const line of seedRows()) out.push(line);
out.push('');
out.push('-- ── Guard triggers ──────────────────────────────────────────────────────');
out.push('-- The rules that used to be SQLite triggers, in PostgreSQL form.');
out.push('');
out.push('CREATE OR REPLACE FUNCTION zeno_shift_must_be_open() RETURNS trigger AS $$');
out.push('BEGIN');
out.push('  IF (SELECT closed_at FROM pos_shifts WHERE id = NEW.shift_id) IS NOT NULL THEN');
out.push("    RAISE EXCEPTION 'the shift is closed';");
out.push('  END IF;');
out.push('  RETURN NEW;');
out.push('END;');
out.push('$$ LANGUAGE plpgsql;');
out.push('');
out.push('CREATE OR REPLACE FUNCTION zeno_ledger_must_balance() RETURNS trigger AS $$');
out.push('BEGIN');
out.push('  IF NEW.sealed = 1 THEN');
out.push('    IF (SELECT coalesce(sum(debit) - sum(credit), 0) FROM ledger_lines WHERE journal_id = NEW.id) <> 0 THEN');
out.push("      RAISE EXCEPTION 'journal does not balance';");
out.push('    END IF;');
out.push('  END IF;');
out.push('  RETURN NEW;');
out.push('END;');
out.push('$$ LANGUAGE plpgsql;');
out.push('');
out.push('CREATE OR REPLACE FUNCTION zeno_journal_must_be_open() RETURNS trigger AS $$');
out.push('BEGIN');
out.push('  IF (SELECT sealed FROM ledger_journals WHERE id = NEW.journal_id) = 1 THEN');
out.push("    RAISE EXCEPTION 'journal is sealed';");
out.push('  END IF;');
out.push('  RETURN NEW;');
out.push('END;');
out.push('$$ LANGUAGE plpgsql;');
out.push('');
out.push("DROP TRIGGER IF EXISTS orders_number_immutable ON orders;");
out.push("CREATE TRIGGER orders_number_immutable BEFORE UPDATE OF number ON orders FOR EACH ROW EXECUTE FUNCTION zeno_refuse('an issued invoice number cannot be changed');");
out.push("DROP TRIGGER IF EXISTS order_items_no_update ON order_items;");
out.push("CREATE TRIGGER order_items_no_update BEFORE UPDATE ON order_items FOR EACH ROW EXECUTE FUNCTION zeno_refuse('a sold line cannot be edited; issue a return instead');");
out.push("DROP TRIGGER IF EXISTS pos_shift_closed_no_update ON pos_shifts;");
out.push("CREATE TRIGGER pos_shift_closed_no_update BEFORE UPDATE ON pos_shifts FOR EACH ROW WHEN (OLD.closed_at IS NOT NULL) EXECUTE FUNCTION zeno_refuse('a closed shift cannot be changed');");
out.push("DROP TRIGGER IF EXISTS pos_shift_closed_no_delete ON pos_shifts;");
out.push("CREATE TRIGGER pos_shift_closed_no_delete BEFORE DELETE ON pos_shifts FOR EACH ROW WHEN (OLD.closed_at IS NOT NULL) EXECUTE FUNCTION zeno_refuse('a closed shift cannot be deleted');");
out.push("DROP TRIGGER IF EXISTS pos_movement_closed_shift ON pos_cash_movements;");
out.push("CREATE TRIGGER pos_movement_closed_shift BEFORE INSERT ON pos_cash_movements FOR EACH ROW EXECUTE FUNCTION zeno_shift_must_be_open();");
out.push("DROP TRIGGER IF EXISTS pos_sale_closed_shift ON pos_sales;");
out.push("CREATE TRIGGER pos_sale_closed_shift BEFORE INSERT ON pos_sales FOR EACH ROW EXECUTE FUNCTION zeno_shift_must_be_open();");
out.push("DROP TRIGGER IF EXISTS shipments_tracking_immutable ON shipments;");
out.push("CREATE TRIGGER shipments_tracking_immutable BEFORE UPDATE OF tracking_number ON shipments FOR EACH ROW WHEN (OLD.tracking_number IS NOT NULL AND NEW.tracking_number IS NOT NULL AND NEW.tracking_number <> OLD.tracking_number) EXECUTE FUNCTION zeno_refuse('a recorded waybill number cannot be replaced');");
out.push("DROP TRIGGER IF EXISTS ledger_journal_must_balance ON ledger_journals;");
out.push("CREATE TRIGGER ledger_journal_must_balance BEFORE UPDATE OF sealed ON ledger_journals FOR EACH ROW EXECUTE FUNCTION zeno_ledger_must_balance();");
out.push("DROP TRIGGER IF EXISTS ledger_sealed_journal_is_closed ON ledger_lines;");
out.push("CREATE TRIGGER ledger_sealed_journal_is_closed BEFORE INSERT ON ledger_lines FOR EACH ROW EXECUTE FUNCTION zeno_journal_must_be_open();");
out.push('');

process.stdout.write(`${out.join('\n')}\n`);
