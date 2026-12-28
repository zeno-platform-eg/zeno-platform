'use strict';
/** Support tickets: the merchant writes, the owner answers, the thread is the record. */
const db = require('../db');
const security = require('../core/security');

function open({ tenantId, userId = null, subject, body, authorName = '' }) {
  const cleanSubject = String(subject || '').trim();
  const cleanBody = String(body || '').trim();
  if (!cleanSubject) throw new Error('اكتب موضوع التذكرة');
  if (!cleanBody) throw new Error('اكتب تفاصيل المشكلة');
  const now = new Date().toISOString();
  const id = security.randomId('tkt');
  db.run('INSERT INTO support_tickets (id, tenant_id, user_id, subject, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, tenantId, userId, cleanSubject, 'open', now, now]);
  db.run('INSERT INTO support_messages (id, tenant_id, ticket_id, author, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [security.randomId('tkm'), tenantId, id, 'merchant', authorName, cleanBody, now]);
  return id;
}

function reply({ tenantId, ticketId, author, authorName = '', body }) {
  const clean = String(body || '').trim();
  if (!clean) throw new Error('اكتب الرد');
  const ticket = db.get('SELECT * FROM support_tickets WHERE id = ? AND tenant_id = ?', [ticketId, tenantId]);
  if (!ticket) throw new Error('التذكرة مش موجودة');
  const now = new Date().toISOString();
  db.run('INSERT INTO support_messages (id, tenant_id, ticket_id, author, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [security.randomId('tkm'), tenantId, ticketId, author, authorName, clean, now]);
  db.run('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?', [author === 'owner' ? 'answered' : 'open', now, ticketId]);
  return true;
}

function listForTenant(tenantId) {
  return db.all(
    `SELECT t.*, (SELECT count(*) FROM support_messages m WHERE m.ticket_id = t.id) AS messages
       FROM support_tickets t WHERE t.tenant_id = ? ORDER BY t.updated_at DESC LIMIT 50`,
    [tenantId]
  );
}

function threadFor(tenantId, ticketId) {
  const ticket = db.get('SELECT * FROM support_tickets WHERE id = ? AND tenant_id = ?', [ticketId, tenantId]);
  if (!ticket) return null;
  return { ticket, messages: db.all('SELECT * FROM support_messages WHERE ticket_id = ? ORDER BY created_at ASC', [ticketId]) };
}

function listAll({ status = 'open' } = {}) {
  const where = status === 'all' ? '' : 'WHERE t.status = ?';
  const params = status === 'all' ? [] : [status === 'answered' ? 'answered' : 'open'];
  return db.all(
    `SELECT t.*, tn.name AS tenant_name, (SELECT count(*) FROM support_messages m WHERE m.ticket_id = t.id) AS messages
       FROM support_tickets t LEFT JOIN tenants tn ON tn.id = t.tenant_id ${where}
      ORDER BY t.updated_at DESC LIMIT 100`,
    params
  );
}

module.exports = { open, reply, listForTenant, threadFor, listAll };
