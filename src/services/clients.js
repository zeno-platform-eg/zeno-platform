'use strict';
/**
 * Clients who registered from the front door.
 *
 * A row here is a person, not a system: what he is called, how to reach him,
 * and the link to the system he already has if he has one. The owner reads the
 * list and decides what to create; nothing here creates or approves anything.
 *
 * A registration request is a different thing (a system being asked for), so
 * the two are linked by what they share — a phone number or an email — rather
 * than being merged. One person who registers and then asks for a system shows
 * as one client with his request beside him, not as two strangers.
 */
const db = require('../db');
const security = require('../core/security');

function create({ name, phone, email = '', contact = '', systemLink = '' }) {
  const cleanName = String(name || '').trim().slice(0, 120);
  const cleanPhone = String(phone || '').trim().slice(0, 40);
  if (!cleanName) throw new Error('اكتب اسمك');
  if (!cleanPhone) throw new Error('اكتب رقم الموبايل');
  const id = security.randomId('cli');
  db.run(
    'INSERT INTO client_registrations (id, name, phone, email, contact, system_link, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, cleanName, cleanPhone, String(email || '').trim().slice(0, 160), String(contact || '').trim().slice(0, 400), String(systemLink || '').trim().slice(0, 400), 'new', new Date().toISOString()]
  );
  return id;
}

/** Every client, newest first, with the request that belongs to the same person. */
function list({ limit = 200 } = {}) {
  return db.all(
    `SELECT c.*,
            (SELECT r.id FROM registration_requests r
              WHERE (c.phone <> '' AND r.phone = c.phone)
                 OR (c.email <> '' AND lower(r.email) = lower(c.email))
              ORDER BY r.created_at DESC LIMIT 1) AS request_id,
            (SELECT r.reference FROM registration_requests r
              WHERE (c.phone <> '' AND r.phone = c.phone)
                 OR (c.email <> '' AND lower(r.email) = lower(c.email))
              ORDER BY r.created_at DESC LIMIT 1) AS request_reference,
            (SELECT r.status FROM registration_requests r
              WHERE (c.phone <> '' AND r.phone = c.phone)
                 OR (c.email <> '' AND lower(r.email) = lower(c.email))
              ORDER BY r.created_at DESC LIMIT 1) AS request_status
       FROM client_registrations c
      ORDER BY c.created_at DESC
      LIMIT ?`,
    [Number(limit) || 200]
  );
}

function count() {
  const row = db.get('SELECT count(*) AS c FROM client_registrations');
  return row ? row.c : 0;
}

module.exports = { create, list, count };
