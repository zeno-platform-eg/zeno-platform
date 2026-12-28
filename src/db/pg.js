'use strict';
/**
 * A synchronous door onto PostgreSQL.
 *
 * node-postgres is asynchronous and the application is not: it reads a row and
 * uses it on the next line. This bridge keeps that shape by running the query on
 * a worker thread and blocking the caller on Atomics.wait until the answer is
 * written into a shared buffer. It costs a thread and a copy, and it is what
 * lets every existing repository function keep working unchanged.
 *
 * One worker holds one connection, so statements and transactions run in the
 * same order SQLite ran them, and nothing from two requests interleaves inside a
 * transaction.
 */
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const RESULT_BYTES = 32 * 1024 * 1024;
const WAIT_LIMIT_MS = 120000;

class PgBridge {
  constructor({ connectionString, ssl = false }) {
    this.sab = new SharedArrayBuffer(8 + RESULT_BYTES);
    this.flag = new Int32Array(this.sab, 0, 2);
    this.data = new Uint8Array(this.sab, 8);
    this.closed = false;
    this.worker = new Worker(path.join(__dirname, 'pg-worker.js'), {
      workerData: { connectionString, ssl, sab: this.sab }
    });
    this.worker.on('error', (err) => {
      this.fatal = err;
      Atomics.store(this.flag, 1, 0);
      Atomics.store(this.flag, 0, 1);
      Atomics.notify(this.flag, 0, 1);
    });
    const ready = this.receive();
    if (ready.error) {
      this.worker.terminate();
      throw new Error(`postgres connection failed: ${ready.error.message}`);
    }
  }

  receive() {
    const status = Atomics.wait(this.flag, 0, 0, WAIT_LIMIT_MS);
    if (status === 'timed-out') throw new Error('postgres query timed out');
    const length = Atomics.load(this.flag, 1);
    Atomics.store(this.flag, 0, 0);
    if (this.fatal) throw this.fatal;
    if (!length) throw new Error('postgres bridge returned nothing');
    const text = Buffer.from(this.data.buffer, this.data.byteOffset, length).toString('utf8');
    return JSON.parse(text);
  }

  query(sql, params) {
    Atomics.store(this.flag, 0, 0);
    Atomics.store(this.flag, 1, 0);
    this.worker.postMessage({ sql, params: params || [] });
    const result = this.receive();
    if (result.error) {
      const err = new Error(result.error.message);
      err.code = result.error.code;
      err.detail = result.error.detail;
      err.constraint = result.error.constraint;
      throw err;
    }
    return result;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.worker.postMessage({ close: true });
    } catch (_) {
      /* already gone */
    }
    setTimeout(() => this.worker.terminate(), 200).unref();
  }
}

module.exports = { PgBridge };
