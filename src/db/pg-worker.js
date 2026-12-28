'use strict';
/**
 * The PostgreSQL side of the synchronous database bridge.
 *
 * The application's data layer is synchronous: every repository function calls
 * db.get / db.all / db.run and uses the row immediately. node-postgres is
 * asynchronous, so the query runs here, on a worker thread, while the caller
 * waits on Atomics.wait in src/db/pg.js. One worker, one connection: queries
 * serialize exactly as they did against SQLite, which keeps transactions and
 * statement order identical to what the application already expects.
 */
const { parentPort, workerData } = require('node:worker_threads');
const pg = require('pg');

// SQLite hands numbers back as numbers. PostgreSQL hands bigint and numeric back
// as strings, so count(*), sum() and money would silently become text. Convert
// them here, once, rather than at a thousand call sites.
const asNumber = (value) => (value === null || value === undefined ? null : Number(value));
pg.types.setTypeParser(20, asNumber); // int8
pg.types.setTypeParser(1700, asNumber); // numeric
pg.types.setTypeParser(700, asNumber); // real
pg.types.setTypeParser(701, asNumber); // double precision
// Timestamps stay strings: the application stores and compares ISO text.
pg.types.setTypeParser(1082, (v) => v); // date
pg.types.setTypeParser(1083, (v) => v); // time
pg.types.setTypeParser(1114, (v) => v); // timestamp
pg.types.setTypeParser(1184, (v) => v); // timestamptz

const flag = new Int32Array(workerData.sab, 0, 2);
const data = new Uint8Array(workerData.sab, 8);

function reply(payload) {
  let bytes;
  try {
    bytes = Buffer.from(JSON.stringify(payload), 'utf8');
  } catch (err) {
    bytes = Buffer.from(JSON.stringify({ error: { message: `result could not be serialised: ${err.message}` } }));
  }
  if (bytes.length > data.length) {
    bytes = Buffer.from(
      JSON.stringify({ error: { message: `result of ${bytes.length} bytes exceeds the bridge buffer` } })
    );
  }
  data.set(bytes, 0);
  Atomics.store(flag, 1, bytes.length);
  Atomics.store(flag, 0, 1);
  Atomics.notify(flag, 0, 1);
}

const client = new pg.Client({
  connectionString: workerData.connectionString,
  ssl: workerData.ssl ? { rejectUnauthorized: false } : false
});

client
  .connect()
  .then(() => reply({ ready: true }))
  .catch((err) => reply({ error: { message: err.message, code: err.code } }));

client.on('error', (err) => {
  // A dropped connection would otherwise wait forever in the caller.
  reply({ error: { message: `postgres connection lost: ${err.message}` } });
});

parentPort.on('message', async (message) => {
  if (message.close) {
    try {
      await client.end();
    } catch (_) {
      /* the connection is going away regardless */
    }
    process.exit(0);
    return;
  }
  try {
    const result = await client.query({
      text: message.sql,
      values: message.params && message.params.length ? message.params : undefined
    });
    const last = Array.isArray(result) ? result[result.length - 1] : result;
    reply({
      rows: (last && last.rows) || [],
      rowCount: (last && last.rowCount) || 0
    });
  } catch (err) {
    reply({ error: { message: err.message, code: err.code, detail: err.detail, constraint: err.constraint } });
  }
});
