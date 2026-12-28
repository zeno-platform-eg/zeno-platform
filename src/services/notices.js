'use strict';
/**
 * Notices the Founder sends to a tenant, with read receipts.
 *
 * A notice is a short message that belongs to the tenant, not to one person: it
 * appears in the workspace's notifications until somebody opens them, and the
 * first time it is opened the row records who read it and when. Control then
 * shows the receipt — «اتقريت في …» or «لسه ما اتقريتش» — so he knows whether
 * the merchant actually saw it.
 */
const db = require('../db');
const security = require('../core/security');

function create({ tenantId, body, sentBy = null, req = null }) {
  const text = String(body || '').trim();
  if (!text) throw new Error('A notice needs a message');
  if (text.length > 2000) throw new Error('The notice is too long');
  const tenant = db.get('SELECT id, name FROM tenants WHERE id = ?', [String(tenantId || '')]);
  if (!tenant) throw new Error('Tenant not found');
  const id = security.randomId('note');
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO tenant_notices (id, tenant_id, body, sent_by, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [id, tenant.id, text, sentBy, now]
  );
  return { id, tenantId: tenant.id, createdAt: now };
}

/** Every notice this tenant has, newest first, with its receipt. */
function forTenant(tenantId, limit = 20) {
  return db.all(
    `SELECT n.id, n.body, n.created_at, n.read_at, u.full_name AS read_by_name
       FROM tenant_notices n
       LEFT JOIN users u ON u.id = n.read_by
      WHERE n.tenant_id = ?
      ORDER BY n.created_at DESC
      LIMIT ?`,
    [String(tenantId), Number(limit) || 20]
  );
}

function unreadCount(tenantId) {
  const row = db.get('SELECT count(*) AS c FROM tenant_notices WHERE tenant_id = ? AND read_at IS NULL', [String(tenantId)]);
  return row ? Number(row.c) : 0;
}

/** First open of the workspace's notifications reads every notice it can see. */
function markAllRead({ tenantId, userId }) {
  const now = new Date().toISOString();
  db.run('UPDATE tenant_notices SET read_at = ?, read_by = ? WHERE tenant_id = ? AND read_at IS NULL', [
    now,
    userId || null,
    String(tenantId)
  ]);
  return now;
}

module.exports = { create, forTenant, unreadCount, markAllRead };
