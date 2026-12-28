'use strict';
/**
 * Audit log. Every state change and every denied access attempt is recorded
 * with actor, tenant, action, entity, outcome, ip and user agent. Records are
 * append-only from the application's point of view.
 */
const db = require('../db');
const security = require('./security');

function log(req, { action, entityType = null, entityId = null, outcome = 'ok', meta = null, tenantId = undefined }) {
  const now = new Date().toISOString();
  const actorId = req && req.user ? req.user.id : null;
  let actorLabel = null;
  let actorScope = null;
  if (req && req.user) {
    actorLabel = req.user.email;
    actorScope = req.surface === 'control' ? `platform:${req.user.platformRole || 'staff'}` : `tenant:${req.membership ? req.membership.role_key : 'member'}`;
  }
  const resolvedTenant = tenantId !== undefined ? tenantId : req && req.tenant ? req.tenant.id : null;
  try {
    db.run(
      `INSERT INTO audit_logs (id, ts, actor_user_id, actor_label, actor_scope, tenant_id, action, entity_type, entity_id, outcome, ip, user_agent, meta_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        security.randomId('aud'),
        now,
        actorId,
        actorLabel,
        actorScope,
        resolvedTenant,
        action,
        entityType,
        entityId,
        outcome,
        req ? req.ip : null,
        req ? String(req.headers['user-agent'] || '').slice(0, 255) : null,
        meta ? JSON.stringify(meta) : null
      ]
    );
  } catch (err) {
    // Audit must never break the request, but a failure must be visible.
    console.error('audit log write failed', err.message);
  }
}

function recent({ tenantId = null, limit = 50, offset = 0, action = null, from = '', to = '', actor = '' } = {}) {
  const params = [];
  let where = 'WHERE 1=1';
  if (from) {
    where += ' AND ts >= ?';
    params.push(`${from}T00:00:00.000Z`);
  }
  if (to) {
    where += ' AND ts <= ?';
    params.push(`${to}T23:59:59.999Z`);
  }
  if (actor) {
    where += ' AND actor_label LIKE ?';
    params.push(`%${actor}%`);
  }
  if (tenantId) {
    where += ' AND tenant_id = ?';
    params.push(tenantId);
  }
  if (action) {
    where += ' AND action LIKE ?';
    params.push(`${action}%`);
  }
  params.push(limit, offset);
  return db.all(`SELECT * FROM audit_logs ${where} ORDER BY ts DESC LIMIT ? OFFSET ?`, params);
}

function count({ tenantId = null, from = '', to = '', actor = '', action = null } = {}) {
  const params = [];
  let where = 'WHERE 1=1';
  if (tenantId) {
    where += ' AND tenant_id = ?';
    params.push(tenantId);
  }
  if (action) {
    where += ' AND action LIKE ?';
    params.push(`${action}%`);
  }
  if (from) {
    where += ' AND ts >= ?';
    params.push(`${from}T00:00:00.000Z`);
  }
  if (to) {
    where += ' AND ts <= ?';
    params.push(`${to}T23:59:59.999Z`);
  }
  if (actor) {
    where += ' AND actor_label LIKE ?';
    params.push(`%${actor}%`);
  }
  return db.get(`SELECT count(*) AS c FROM audit_logs ${where}`, params).c;
}

module.exports = { log, recent, count };
