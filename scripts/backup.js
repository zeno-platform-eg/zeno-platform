'use strict';
/**
 * Database backup, and the restore that proves it.
 *
 *   node scripts/backup.js                       take a backup, keep the rolling set
 *   node scripts/backup.js --restore FILE        restore it into a scratch database
 *   node scripts/backup.js --verify FILE         count every table in the file
 *
 * A backup is a gzipped JSON-lines dump of every table in the public schema,
 * written next to the volume, followed by a read-back that re-counts every table
 * from the file and compares it with the live database. A backup nobody has
 * restored is a guess, so --restore builds a scratch database from the file,
 * loads it, counts the rows it lands with and drops the scratch database again.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { Client } = require('pg');

const URL_ = process.env.DATABASE_URL || '';
const DIR = process.env.ZENO_BACKUP_DIR || '/data/backups';
const KEEP = Number(process.env.ZENO_BACKUP_KEEP || 14);
const KEY_TABLES = ['tenants', 'users', 'orders', 'products'];
const MIGRATIONS_DIR = path.join(__dirname, '..', 'src', 'db', 'migrations');
/** The highest migration src/db/postgres-schema.sql already contains. */
const BASELINE_COVERS = 45;

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
}

async function withClient(url, fn) {
  const client = new Client({ connectionString: url, ssl: false });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function tables(client) {
  const result = await client.query(
    "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name"
  );
  return result.rows.map((row) => row.name);
}

async function countTables(client, names) {
  const counts = {};
  for (const name of names) {
    const result = await client.query(`SELECT count(*)::int AS c FROM "${name}"`);
    counts[name] = result.rows[0].c;
  }
  return counts;
}

function summary(counts) {
  const out = {};
  for (const name of KEY_TABLES) if (counts[name] !== undefined) out[name] = counts[name];
  if (counts.schema_migrations !== undefined) out.migrations = counts.schema_migrations;
  return out;
}

async function take({ dir = DIR, keep = KEEP } = {}) {
  if (!URL_) throw new Error('DATABASE_URL is required');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `zeno_${stamp()}.json.gz`);
  let names = [];
  let live = {};
  await withClient(URL_, async (client) => {
    names = await tables(client);
    const chunks = [];
    for (const name of names) {
      const result = await client.query(`SELECT * FROM "${name}"`);
      chunks.push(JSON.stringify({ table: name, rows: result.rows }));
    }
    fs.writeFileSync(file, zlib.gzipSync(Buffer.from(chunks.join('\n'), 'utf8')));
    live = await countTables(client, names);
  });

  // Read the file back and count what is actually in it.
  const read = readDump(file);
  let integrity = 'ok';
  const problems = [];
  for (const name of names) {
    const inFile = (read.counts[name] || 0);
    if (inFile !== live[name]) {
      integrity = 'failed';
      problems.push(`${name}: file ${inFile}, database ${live[name]}`);
    }
  }
  const bytes = fs.statSync(file).size;
  const removed = [];
  const files = fs.readdirSync(dir).filter((f) => f.startsWith('zeno_') && f.endsWith('.json.gz')).sort();
  // Never remove the backup that was just taken, whatever the retention is.
  const limit = Math.max(1, keep);
  while (files.length > limit) {
    const old = files.shift();
    fs.unlinkSync(path.join(dir, old));
    removed.push(old);
  }
  const result = { file, bytes, integrity, counts: summary(live), tables: names.length, removed };
  if (problems.length) result.problems = problems;
  return result;
}

function readDump(file) {
  const text = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8');
  const counts = {};
  const chunks = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    const parsed = JSON.parse(line);
    counts[parsed.table] = parsed.rows.length;
    chunks.push(parsed);
  }
  return { counts, chunks };
}

function scratchUrl(database) {
  const url = new URL(URL_);
  url.pathname = `/${database}`;
  return url.toString();
}

/**
 * The baseline file is the first forty-five migrations and nothing more, while a
 * dump carries every column the code has added since: permissions.tenant_id from
 * 056, permissions.system from 058. Loading that dump into a baseline-only schema
 * fails on the first column the baseline never had, so the rest of the schema is
 * built here the way a boot builds it: the migrations the dump's own
 * schema_migrations records, in order. Files from 046 up are written to be safe
 * to re-run, so a version applied twice is harmless.
 */
async function applyLaterMigrations(client, recorded) {
  const wanted = recorded && recorded.size ? recorded : null;
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  let applied = 0;
  for (const file of files) {
    const number = Number(String(file).slice(0, 3));
    if (!Number.isFinite(number) || number <= BASELINE_COVERS) continue;
    const version = file.replace(/\.sql$/, '');
    if (wanted && !wanted.has(version)) continue;
    await client.query(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
    applied += 1;
  }
  return applied;
}

/**
 * Restore a backup into a scratch database and count what landed.
 * The scratch database is dropped again unless { keep: true }.
 */
async function restore(file, { database = 'zeno_restore_test', keep = false } = {}) {
  if (!/test/i.test(database)) throw new Error('the restore target must be a test database');
  const dump = readDump(file);
  const target = scratchUrl(database);

  await withClient(URL_, async (client) => {
    await client.query(`DROP DATABASE IF EXISTS "${database}"`);
    await client.query(`CREATE DATABASE "${database}"`);
  });

  const counts = {};
  try {
    await withClient(target, async (client) => {
      const schema = fs.readFileSync(path.join(__dirname, '..', 'src', 'db', 'postgres-schema.sql'), 'utf8');
      await client.query(schema);
      const recorded = new Set(
        ((dump.chunks.find((c) => c.table === 'schema_migrations') || { rows: [] }).rows || []).map((r) => r.version)
      );
      await applyLaterMigrations(client, recorded);
      // Load without foreign keys and guard triggers in the way: the dump is a
      // point-in-time picture and its rows are already consistent with each other.
      await client.query('SET session_replication_role = replica');
      for (const chunk of dump.chunks) {
        if (!chunk.rows.length) {
          counts[chunk.table] = 0;
          continue;
        }
        const columns = Object.keys(chunk.rows[0]);
        const list = columns.map((c) => `"${c}"`).join(', ');
        for (let i = 0; i < chunk.rows.length; i += 200) {
          const batch = chunk.rows.slice(i, i + 200);
          const values = [];
          const tuples = batch.map((row, r) => {
            const holders = columns.map((_, c) => `$${r * columns.length + c + 1}`);
            for (const column of columns) values.push(row[column]);
            return `(${holders.join(', ')})`;
          });
          await client.query(`INSERT INTO "${chunk.table}" (${list}) VALUES ${tuples.join(', ')} ON CONFLICT DO NOTHING`, values);
        }
        counts[chunk.table] = chunk.rows.length;
      }
      const live = await countTables(client, Object.keys(dump.counts));
      for (const name of Object.keys(live)) {
        if (live[name] !== counts[name]) throw new Error(`${name}: loaded ${counts[name]}, counted ${live[name]}`);
      }
    });
  } finally {
    if (!keep) {
      await withClient(URL_, async (client) => {
        await client.query(`DROP DATABASE IF EXISTS "${database}"`);
      });
    }
  }
  return { integrity: 'ok', counts: summary(counts), tables: Object.keys(counts).length };
}

async function main() {
  const restoreIndex = process.argv.indexOf('--restore');
  if (restoreIndex !== -1) {
    const file = process.argv[restoreIndex + 1];
    const back = await restore(file, { keep: process.argv.includes('--keep') });
    console.log(JSON.stringify({ file, ...back }, null, 2));
    return;
  }
  const verifyIndex = process.argv.indexOf('--verify');
  if (verifyIndex !== -1) {
    const dump = readDump(process.argv[verifyIndex + 1]);
    console.log(JSON.stringify({ tables: Object.keys(dump.counts).length, counts: summary(dump.counts) }, null, 2));
    return;
  }
  const taken = await take();
  console.log(JSON.stringify(taken, null, 2));
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}

module.exports = { take, restore, readDump };
