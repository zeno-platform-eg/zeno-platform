'use strict';
/**
 * Move the data from a SQLite database into PostgreSQL.
 *
 *   DATABASE_URL=postgresql://…/railway node scripts/migrate-sqlite-to-postgres.js /data/zeno.db
 *
 * The PostgreSQL schema has to be in place first (src/db/postgres-schema.sql).
 * Every row is written with an upsert, so the live database's own values win over
 * the configuration rows the schema seeds, and the run can be repeated without
 * duplicating anything. Foreign keys and guard triggers are switched off while
 * the rows land — the source database is already consistent and a half-loaded
 * table would otherwise fail on a row whose parent has not arrived yet — and the
 * counts are compared table by table at the end.
 */
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { Client } = require('pg');

const source = process.argv[2];
const url = process.env.DATABASE_URL || '';
if (!source || !fs.existsSync(source)) {
  console.error('usage: DATABASE_URL=… node scripts/migrate-sqlite-to-postgres.js <sqlite-db>');
  process.exit(1);
}
if (!url) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}

const BATCH = 200;

function quote(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

async function main() {
  const sqlite = new DatabaseSync(source, { readOnly: true });
  const tables = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => row.name);

  const client = new Client({ connectionString: url, ssl: false });
  await client.connect();

  const primaryKeys = {};
  const pkRows = await client.query(
    `SELECT tc.table_name AS table, kcu.column_name AS column
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
      WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = 'public'
      ORDER BY kcu.ordinal_position`
  );
  for (const row of pkRows.rows) {
    (primaryKeys[row.table] = primaryKeys[row.table] || []).push(row.column);
  }

  await client.query('SET session_replication_role = replica');
  await client.query('BEGIN');

  const report = [];
  let totalRows = 0;
  for (const table of tables) {
    const exists = await client.query('SELECT to_regclass($1) AS name', [`public.${table}`]);
    if (!exists.rows[0].name) {
      report.push({ table, source: null, target: null, note: 'no such table in PostgreSQL' });
      continue;
    }
    const rows = sqlite.prepare(`SELECT * FROM ${quote(table)}`).all();
    if (rows.length) {
      const columns = Object.keys(rows[0]);
      const pk = primaryKeys[table] || [];
      const updatable = columns.filter((c) => !pk.includes(c));
      const conflict = pk.length
        ? `ON CONFLICT (${pk.map(quote).join(', ')}) ${updatable.length ? `DO UPDATE SET ${updatable.map((c) => `${quote(c)} = EXCLUDED.${quote(c)}`).join(', ')}` : 'DO NOTHING'}`
        : 'ON CONFLICT DO NOTHING';
      for (let i = 0; i < rows.length; i += BATCH) {
        const batch = rows.slice(i, i + BATCH);
        const values = [];
        const tuples = batch.map((row, r) => {
          const holders = columns.map((_, c) => `$${r * columns.length + c + 1}`);
          for (const column of columns) values.push(row[column] === undefined ? null : row[column]);
          return `(${holders.join(', ')})`;
        });
        await client.query(
          `INSERT INTO ${quote(table)} (${columns.map(quote).join(', ')}) VALUES ${tuples.join(', ')} ${conflict}`,
          values
        );
      }
    }
    const after = await client.query(`SELECT count(*)::int AS c FROM ${quote(table)}`);
    report.push({ table, source: rows.length, target: after.rows[0].c });
    totalRows += rows.length;
  }

  await client.query('COMMIT');
  await client.query('SET session_replication_role = DEFAULT');
  await client.end();
  sqlite.close();

  const mismatched = report.filter((row) => row.source !== null && row.source !== row.target);
  const missing = report.filter((row) => row.source === null);
  console.log(
    JSON.stringify(
      {
        tables: report.length,
        rows: totalRows,
        mismatched,
        missing,
        empty: report.filter((row) => row.source === 0).length
      },
      null,
      2
    )
  );
  if (mismatched.length || missing.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
