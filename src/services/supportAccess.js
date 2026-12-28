'use strict';
/**
 * Support access consent (§6).
 *
 * The platform has no hidden access to tenant business data. A support grant is
 * requested, explicitly approved by the tenant, limited to a stated purpose,
 * time-boxed, fully logged and revocable. Every check is server-side and every
 * use is audited.
 */
const db = require('../db');
const security = require('../core/security');

function request({ tenantId, granteeUserId, purpose, ttlHours = 24, scope = 'read_only', requestedBy }) {
  if (!tenantId || !granteeUserId || !purpose) throw new Error('tenantId, granteeUserId and purpose are required');
  const hours = Number(ttlHours);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 720) throw new Error('ttlHours must be between 1 and 720');
  const id = security.randomId('sag');
  const now = new Date();
  db.run(
    `INSERT INTO support_access_grants (id, tenant_id, granted_by, grantee_user_id, purpose, scope, status, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    [id, tenantId, requestedBy, granteeUserId, purpose, scope, new Date(now.getTime() + hours * 3600_000).toISOString(), now.toISOString()]
  );
  return get(id);
}

function get(id) {
  return db.get('SELECT * FROM support_access_grants WHERE id = ?', [id]);
}

/** The tenant approves the request; only then does access exist. */
function approve({ id, tenantId, approvedBy, ttlHours = 24 }) {
  const grant = get(id);
  if (!grant) throw new Error('Grant not found');
  if (grant.tenant_id !== tenantId) throw new Error('Grant does not belong to this tenant');
  if (grant.status !== 'pending') throw new Error('Grant is not pending');
  const hours = Number(ttlHours);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 720) throw new Error('ttlHours must be between 1 and 720');
  const now = new Date();
  db.run(
    `UPDATE support_access_grants SET status = 'active', granted_by = ?, expires_at = ? WHERE id = ?`,
    [approvedBy, new Date(now.getTime() + hours * 3600_000).toISOString(), id]
  );
  return get(id);
}

function revoke({ id, tenantId, revokedBy }) {
  const grant = get(id);
  if (!grant) throw new Error('Grant not found');
  if (grant.tenant_id !== tenantId) throw new Error('Grant does not belong to this tenant');
  db.run("UPDATE support_access_grants SET status = 'revoked', revoked_at = ?, revoked_by = ? WHERE id = ?", [
    new Date().toISOString(),
    revokedBy,
    id
  ]);
  return get(id);
}

/** True only while an approved, unexpired grant exists for this pair. */
function hasAccess({ tenantId, granteeUserId, now = new Date() }) {
  const row = db.get(
    `SELECT * FROM support_access_grants
      WHERE tenant_id = ? AND grantee_user_id = ? AND status = 'active' AND expires_at > ?
      ORDER BY expires_at DESC LIMIT 1`,
    [tenantId, granteeUserId, now.toISOString()]
  );
  return !!row;
}

/** Flip active grants past their expiry. Called by the reconcile job. */
function expireStale(now = new Date()) {
  const rows = db.all("SELECT id FROM support_access_grants WHERE status = 'active' AND expires_at <= ?", [now.toISOString()]);
  for (const row of rows) {
    db.run("UPDATE support_access_grants SET status = 'expired' WHERE id = ?", [row.id]);
  }
  return rows.length;
}

function historyForTenant(tenantId) {
  return db.all('SELECT * FROM support_access_grants WHERE tenant_id = ? ORDER BY created_at DESC', [tenantId]);
}

module.exports = { request, get, approve, revoke, hasAccess, expireStale, historyForTenant };
