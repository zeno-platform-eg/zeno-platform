'use strict';
/**
 * The customer inbox.
 *
 * One thread per customer conversation, messages inside it, and an unread count
 * that is a real count of unread inbound messages — not a stored flag that can
 * drift. Nothing is seeded here; scripts/seed-inbox.js fills the demo store.
 */
const crypto = require('node:crypto');
const db = require('../db');

function id(prefix) {
  return `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
}

function listThreads(tenantId) {
  return db.all(
    `SELECT t.*, (SELECT COUNT(*) FROM customer_messages m WHERE m.thread_id = t.id AND m.direction = 'in' AND m.read_at IS NULL) AS unread
       FROM customer_threads t
      WHERE t.tenant_id = ?
      ORDER BY coalesce(t.last_message_at, t.created_at) DESC`,
    [tenantId]
  );
}

function unreadTotal(tenantId) {
  const row = db.get(
    `SELECT COUNT(*) AS n FROM customer_messages m
       JOIN customer_threads t ON t.id = m.thread_id
      WHERE t.tenant_id = ? AND m.direction = 'in' AND m.read_at IS NULL`,
    [tenantId]
  );
  return Number((row && row.n) || 0);
}

function thread(tenantId, threadId) {
  const head = db.get('SELECT * FROM customer_threads WHERE tenant_id = ? AND id = ?', [tenantId, threadId]);
  if (!head) return null;
  const messages = db.all(
    'SELECT * FROM customer_messages WHERE tenant_id = ? AND thread_id = ? ORDER BY created_at ASC',
    [tenantId, threadId]
  );
  return { ...head, messages };
}

function markRead(tenantId, threadId, nowIso = new Date().toISOString()) {
  db.run(
    "UPDATE customer_messages SET read_at = ? WHERE tenant_id = ? AND thread_id = ? AND direction = 'in' AND read_at IS NULL",
    [nowIso, tenantId, threadId]
  );
  db.run('UPDATE customer_threads SET unread_count = 0, updated_at = ? WHERE tenant_id = ? AND id = ?', [nowIso, tenantId, threadId]);
}

function touch(threadId, body, nowIso) {
  db.run('UPDATE customer_threads SET last_message_at = ?, last_message_preview = ?, updated_at = ? WHERE id = ?', [
    nowIso,
    String(body || '').slice(0, 140),
    nowIso,
    threadId
  ]);
}

/** An inbound message from the customer. */
function addInbound({ tenantId, threadId, body, authorName = null, now = new Date() }) {
  const nowIso = now.toISOString();
  const messageId = id('msg');
  db.run(
    `INSERT INTO customer_messages (id, tenant_id, thread_id, direction, body, author_name, created_at)
     VALUES (?, ?, ?, 'in', ?, ?, ?)`,
    [messageId, tenantId, threadId, body, authorName, nowIso]
  );
  db.run('UPDATE customer_threads SET unread_count = unread_count + 1 WHERE id = ?', [threadId]);
  touch(threadId, body, nowIso);
  return messageId;
}

/** A message the merchant sends. It is never unread. */
function addOutbound({ tenantId, threadId, body, authorName = null, now = new Date() }) {
  const nowIso = now.toISOString();
  const messageId = id('msg');
  db.run(
    `INSERT INTO customer_messages (id, tenant_id, thread_id, direction, body, author_name, created_at, read_at)
     VALUES (?, ?, ?, 'out', ?, ?, ?, ?)`,
    [messageId, tenantId, threadId, body, authorName, nowIso, nowIso]
  );
  touch(threadId, body, nowIso);
  return messageId;
}

function createThread({ tenantId, customerName, customerPhone = null, customerId = null, subject = null, now = new Date() }) {
  const nowIso = now.toISOString();
  const threadId = id('thr');
  db.run(
    `INSERT INTO customer_threads (id, tenant_id, customer_id, customer_name, customer_phone, subject, last_message_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [threadId, tenantId, customerId, customerName, customerPhone, subject, nowIso, nowIso, nowIso]
  );
  return threadId;
}

module.exports = { listThreads, unreadTotal, thread, markRead, addInbound, addOutbound, createThread };
