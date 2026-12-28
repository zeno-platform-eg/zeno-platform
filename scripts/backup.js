'use strict';
/**
 * Scheduled database backup, and the restore that proves it.
 *
 *   node scripts/backup.js                 take a backup, keep the rolling set
 *   node scripts/backup.js --restore FILE  restore that file into a target path
 *
 * A backup nobody has restored is a guess, so `--restore` writes to a separate
 * file (never over the live database), runs an integrity check and prints the
 * counts of the tables that matter.
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.DATABASE_PATH || path.join(__dirname, '..', 'data', 'zeno.db');
const DIR = process.env.ZENO_BACKUP_DIR || path.join(path.dirname(DB_PATH), 'backups');
const KEEP = Number(process.env.ZENO_BACKUP_KEEP || 14);

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
}

function take() {
  if (!fs.existsSync(DB_PATH)) throw new Error(`No database at ${DB_PATH}`);
  fs.mkdirSync(DIR, { recursive: true });
  const target = path.join(DIR, `zeno_${stamp()}.db`);
  const src = new DatabaseSync(DB_PATH);
  try {
    // VACUUM INTO writes a consistent copy while the app keeps running.
    src.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  } finally {
    src.close();
  }
  const check = new DatabaseSync(target);
  const integrity = check.prepare('PRAGMA integrity_check').get();
  const counts = {
    tenants: check.prepare('SELECT count(*) AS c FROM tenants').get().c,
    users: check.prepare('SELECT count(*) AS c FROM users').get().c,
    orders: check.prepare('SELECT count(*) AS c FROM orders').get().c,
    products: check.prepare('SELECT count(*) AS c FROM products').get().c
  };
  check.close();
  const files = fs.readdirSync(DIR).filter((f) => f.startsWith('zeno_') && f.endsWith('.db')).sort();
  const removed = [];
  while (files.length > KEEP) {
    const old = files.shift();
    fs.unlinkSync(path.join(DIR, old));
    removed.push(old);
  }
  return { file: target, bytes: fs.statSync(target).size, integrity: Object.values(integrity)[0], counts, removed };
}

function restore(file, target) {
  if (!fs.existsSync(file)) throw new Error(`No backup at ${file}`);
  if (path.resolve(file) === path.resolve(target)) throw new Error('Refusing to restore over the backup itself');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(file, target);
  const db = new DatabaseSync(target);
  const integrity = db.prepare('PRAGMA integrity_check').get();
  const counts = {
    tenants: db.prepare('SELECT count(*) AS c FROM tenants').get().c,
    users: db.prepare('SELECT count(*) AS c FROM users').get().c,
    orders: db.prepare('SELECT count(*) AS c FROM orders').get().c,
    products: db.prepare('SELECT count(*) AS c FROM products').get().c,
    migrations: db.prepare('SELECT count(*) AS c FROM schema_migrations').get().c
  };
  db.close();
  return { target, integrity: Object.values(integrity)[0], counts };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  try {
    if (args[0] === '--restore') {
      const file = args[1];
      const target = args[2] || `${file.replace(/\.db$/, '')}_restored.db`;
      console.log(JSON.stringify(restore(file, target), null, 2));
    } else {
      console.log(JSON.stringify(take(), null, 2));
    }
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}

module.exports = { take, restore };
