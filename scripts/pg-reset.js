'use strict';
/**
 * Empty a PostgreSQL database and rebuild it from the schema baseline.
 *
 *   DATABASE_URL=postgresql://…/zeno_test node scripts/pg-reset.js
 *
 * Refuses any database whose name does not contain "test": this drops a schema,
 * and the only thing it is allowed to drop is a test one.
 */
const { Client } = require('pg');

const url = process.env.DATABASE_URL || '';
if (!url) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}

let database = '';
try {
  database = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
} catch (err) {
  console.error(`DATABASE_URL could not be parsed: ${err.message}`);
  process.exit(1);
}
if (!/test/i.test(database)) {
  console.error(`refusing to reset "${database}": the database name must contain "test"`);
  process.exit(1);
}

async function main() {
  const client = new Client({ connectionString: url, ssl: false });
  await client.connect();
  await client.query('DROP SCHEMA IF EXISTS public CASCADE');
  await client.query('CREATE SCHEMA public');
  await client.end();
  const { migrate } = require('../src/db/migrate');
  migrate({ silent: true });
  require('../src/db').close();
  console.log(`reset ${database} and applied the schema baseline`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
