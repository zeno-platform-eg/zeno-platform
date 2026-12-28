'use strict';
/**
 * Notification center. In-app notifications are delivered immediately. Email
 * rows are queued and stay `queued` until a transactional email provider is
 * configured (SMTP_URL); nothing pretends an email was sent.
 */
const db = require('../db');
const security = require('../core/security');
const config = require('../config');

function render(templateKey, locale, vars) {
  const row =
    db.get('SELECT * FROM notification_templates WHERE key = ? AND locale = ?', [templateKey, locale]) ||
    db.get('SELECT * FROM notification_templates WHERE key = ? AND locale = ?', [templateKey, 'ar']);
  if (!row) return { title: templateKey, body: '' };
  const fill = (str) =>
    String(str).replace(/\{\{(\w+)\}\}/g, (_, key) => (vars && vars[key] !== undefined ? String(vars[key]) : ''));
  return { title: fill(row.title), body: fill(row.body) };
}

function notify({ userId = null, tenantId = null, audience = 'user', templateKey, locale = 'ar', vars = {}, email = false }) {
  const { title, body } = render(templateKey, locale, vars);
  const now = new Date().toISOString();
  // One event, one message: a repeated call inside the same two seconds for the
  // same recipient and wording is the same notification, not a new one.
  const duplicate = db.get(
    `SELECT id FROM notifications
      WHERE channel = 'in_app' AND template_key = ? AND body = ?
        AND coalesce(user_id, '') = coalesce(?, '') AND coalesce(tenant_id, '') = coalesce(?, '')
        AND created_at >= ?`,
    [templateKey, body, userId, tenantId, new Date(Date.now() - 2000).toISOString()]
  );
  if (duplicate) return [];
  const ids = [];
  db.run(
    `INSERT INTO notifications (id, user_id, tenant_id, audience, template_key, locale, title, body, channel, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'in_app', 'sent', ?)`,
    [security.randomId('ntf'), userId, tenantId, audience, templateKey, locale, title, body, now]
  );
  if (email) {
    const status = config.smtpUrl ? 'queued' : 'queued';
    db.run(
      `INSERT INTO notifications (id, user_id, tenant_id, audience, template_key, locale, title, body, channel, status, error_message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'email', ?, ?, ?)`,
      [
        security.randomId('ntf'),
        userId,
        tenantId,
        audience,
        templateKey,
        locale,
        title,
        body,
        status,
        config.smtpUrl ? null : 'Email provider not configured (SMTP_URL)',
        now
      ]
    );
  }
  return ids;
}

function forUser(userId, limit = 20) {
  // The centre lists in-app messages only. An email row is a delivery attempt
  // for the same message, not a second notification: listing both is what made
  // one order appear twice with the same timestamp.
  return db.all(
    "SELECT * FROM notifications WHERE user_id = ? AND channel = 'in_app' ORDER BY created_at DESC LIMIT ?",
    [userId, limit]
  );
}

function forTenant(tenantId, limit = 20) {
  return db.all(
    "SELECT * FROM notifications WHERE tenant_id = ? AND channel = 'in_app' ORDER BY created_at DESC LIMIT ?",
    [tenantId, limit]
  );
}

function unreadCount(userId) {
  return db.get("SELECT count(*) AS c FROM notifications WHERE user_id = ? AND channel = 'in_app' AND read_at IS NULL", [userId]).c;
}

function markAllRead(userId) {
  db.run(
    "UPDATE notifications SET read_at = ?, status = 'read' WHERE user_id = ? AND channel = 'in_app' AND read_at IS NULL",
    [new Date().toISOString(), userId]
  );
}

module.exports = { notify, render, forUser, forTenant, unreadCount, markAllRead };
