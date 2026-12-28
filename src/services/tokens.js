'use strict';
/** One-time tokens for account setup and password reset. Only hashes are stored. */
const db = require('../db');
const security = require('../core/security');

function create(userId, purpose, { ttlHours = 72, createdBy = null } = {}) {
  const raw = security.randomToken(32);
  const now = new Date();
  const expires = new Date(now.getTime() + ttlHours * 3600 * 1000);
  db.run(
    `INSERT INTO one_time_tokens (id, user_id, purpose, token_hash, expires_at, created_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [security.randomId('ott'), userId, purpose, security.sha256(raw), expires.toISOString(), now.toISOString(), createdBy]
  );
  return { token: raw, expiresAt: expires.toISOString() };
}

/** Resolve a raw token without consuming it. */
function resolve(raw, purpose) {
  if (!raw) return null;
  const row = db.get(
    `SELECT t.*, u.email, u.full_name, u.status FROM one_time_tokens t
       JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ? AND t.purpose = ?`,
    [security.sha256(String(raw)), purpose]
  );
  if (!row) return null;
  if (row.used_at) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null;
  return row;
}

/** Mark a token as used (single use). */
function consume(raw, purpose) {
  const row = resolve(raw, purpose);
  if (!row) return null;
  db.run('UPDATE one_time_tokens SET used_at = ? WHERE id = ?', [new Date().toISOString(), row.id]);
  return row;
}

function invalidateAll(userId, purpose) {
  db.run(
    'UPDATE one_time_tokens SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL',
    [new Date().toISOString(), userId, purpose]
  );
}

module.exports = { create, resolve, consume, invalidateAll };
