'use strict';
/**
 * Clients who registered from the front door.
 *
 * A row here is a person, not a system: what he is called, how to reach him, and
 * where he stands with ZENO. The list used to match a client to a request by
 * phone and email strings, which is a guess dressed as a link; the ids are
 * written now, at the moment the platform actually creates the account and the
 * tenant, and the state columns read those rows instead of guessing.
 *
 * Nothing here creates or approves anything: the owner reads the list and
 * decides.
 */
const db = require('../db');
const security = require('../core/security');

function create({ name, phone, email = '', contact = '', systemLink = '', userId = null, tenantId = null }) {
  const cleanName = String(name || '').trim().slice(0, 120);
  const cleanPhone = String(phone || '').trim().slice(0, 40);
  if (!cleanName) throw new Error('اكتب اسمك');
  if (!cleanPhone) throw new Error('اكتب رقم الموبايل');
  const id = security.randomId('cli');
  db.run(
    'INSERT INTO client_registrations (id, name, phone, email, contact, system_link, status, user_id, tenant_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      id,
      cleanName,
      cleanPhone,
      String(email || '').trim().slice(0, 160),
      String(contact || '').trim().slice(0, 400),
      String(systemLink || '').trim().slice(0, 400),
      'new',
      userId,
      tenantId,
      new Date().toISOString()
    ]
  );
  return id;
}

/**
 * Fill in the ids at approval, where the platform has just made the account and
 * the tenant. Only the client rows belonging to the person being approved are
 * touched: same email or same phone as the request that was approved.
 */
function linkApproved({ email = '', phone = '', userId, tenantId }) {
  if (!userId || !tenantId) return 0;
  const row = db.get(
    `SELECT count(*) AS n FROM client_registrations
      WHERE (user_id IS NULL OR user_id = '')
        AND ((email <> '' AND lower(email) = lower(?)) OR (phone <> '' AND phone = ?))`,
    [String(email || ''), String(phone || '')]
  );
  const hits = row ? Number(row.n || 0) : 0;
  if (!hits) return 0;
  db.run(
    `UPDATE client_registrations SET user_id = ?, tenant_id = ?
      WHERE (user_id IS NULL OR user_id = '')
        AND ((email <> '' AND lower(email) = lower(?)) OR (phone <> '' AND phone = ?))`,
    [userId, tenantId, String(email || ''), String(phone || '')]
  );
  return hits;
}

/**
 * Every client, newest first, with the state of his account read from the rows
 * that hold it: his user, his tenant, the latest subscription on that tenant,
 * its plan, whether any payment was confirmed, and the request he came through.
 */
function list({ limit = 200 } = {}) {
  return db.all(
    `SELECT c.*,
            u.full_name AS user_name, u.status AS user_status,
            t.slug AS tenant_slug, t.name AS tenant_name, t.status AS tenant_status,
            s.status AS sub_status, s.current_period_end, s.trial_ends_at,
            p.name_ar AS plan_name_ar, p.name_en AS plan_name_en, p.system AS plan_system,
            (SELECT count(*) FROM payments pm WHERE pm.tenant_id = c.tenant_id AND pm.status = 'confirmed') AS paid_count,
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
       LEFT JOIN users u ON u.id = c.user_id
       LEFT JOIN tenants t ON t.id = c.tenant_id
       LEFT JOIN subscriptions s ON s.id = (
         SELECT s2.id FROM subscriptions s2 WHERE s2.tenant_id = c.tenant_id ORDER BY s2.created_at DESC LIMIT 1
       )
       LEFT JOIN plans p ON p.id = s.plan_id
      ORDER BY c.created_at DESC
      LIMIT ?`,
    [Number(limit) || 200]
  );
}


/**
 * The client door enters the queue.
 *
 * A person who fills the client form is asking for an account, which is the same
 * question the system form asks in more detail. So the submission writes a
 * registration request of kind 'client' beside the client row, carrying only
 * what he actually gave: no company, no password, no city. The Founder sees him
 * in «طلبات التسجيل» and acts on him there; «العملاء» keeps the record.
 *
 * One person, one open request: a submission from a phone or email already
 * waiting in the queue does not create a second row, and the success page says
 * so instead of pretending.
 */
function ensureRequest({ name, phone, email = '', systemLink = '' }) {
  const open = db.get(
    `SELECT id, reference FROM registration_requests
      WHERE status IN ('pending', 'info_requested')
        AND ((? <> '' AND phone = ?) OR (? <> '' AND lower(email) = lower(?)))
      ORDER BY created_at DESC LIMIT 1`,
    [String(phone || ''), String(phone || ''), String(email || ''), String(email || '')]
  );
  if (open) return { created: false, reference: open.reference };

  const id = security.randomId('reg');
  const now = new Date().toISOString();
  const reference = `ZR-${new Date().getFullYear()}-${security.randomId('').slice(-6).toUpperCase()}`;
  db.run(
    `INSERT INTO registration_requests (id, reference, full_name, company_name, email, email_normalized, phone,
       password_hash, business_activity, requested_system, country, city, business_description, terms_accepted_at,
       status, kind, created_at, updated_at)
     VALUES (?, ?, ?, NULL, ?, ?, ?, NULL, NULL, NULL, 'EG', NULL, ?, ?, 'pending', 'client', ?, ?)`,
    [
      id,
      reference,
      String(name || '').trim().slice(0, 120),
      String(email || '').trim().slice(0, 160),
      String(email || '').trim().toLowerCase().slice(0, 160),
      String(phone || '').trim().slice(0, 40),
      String(systemLink || '').trim().slice(0, 400) || null,
      now,
      now,
      now
    ]
  );
  return { created: true, reference };
}

function count() {
  const row = db.get('SELECT count(*) AS c FROM client_registrations');
  return row ? row.c : 0;
}

/**
 * The one word the owner scans for. Each value is decided by rows, never by the
 * literal written at registration:
 *   registered  no user and no tenant  → سجل بس
 *   account     a user, no tenant      → عنده حساب
 *   running     a tenant whose latest subscription is trial or active and has
 *               not run out              → نظامه شغال
 *   ended       anything else with a tenant → منتهي
 */
function stateOf(row) {
  const now = Date.now();
  const end = row.current_period_end || row.trial_ends_at || null;
  const future = !end || new Date(end).getTime() > now;
  if (!row.user_id && !row.tenant_id) return 'registered';
  if (row.tenant_id && ['trial', 'active'].includes(String(row.sub_status || '')) && future) return 'running';
  if (row.tenant_id) return 'ended';
  return 'account';
}


/**
 * One client, for his own page. Everything here is about his ACCOUNT: who he is,
 * whether he has a user, what tenant he holds, the plan on it, the state of that
 * plan, whether anything was paid, and the one date it ends. Nothing about his
 * business — no orders, no products, no customers of his.
 */
function get(id) {
  const row = db.get(
    `SELECT c.*,
            u.full_name AS user_name, u.email AS user_email, u.phone AS user_phone, u.status AS user_status,
            t.slug AS tenant_slug, t.name AS tenant_name, t.status AS tenant_status,
            s.status AS sub_status, s.current_period_end, s.trial_ends_at, s.billing_cycle, s.price_amount, s.currency,
            p.name_ar AS plan_name_ar, p.name_en AS plan_name_en, p.system AS plan_system,
            (SELECT count(*) FROM payments pm WHERE pm.tenant_id = c.tenant_id AND pm.status = 'confirmed') AS paid_count,
            (SELECT max(pm.confirmed_at) FROM payments pm WHERE pm.tenant_id = c.tenant_id AND pm.status = 'confirmed') AS paid_at
       FROM client_registrations c
       LEFT JOIN users u ON u.id = c.user_id
       LEFT JOIN tenants t ON t.id = c.tenant_id
       LEFT JOIN subscriptions s ON s.id = (
         SELECT s2.id FROM subscriptions s2 WHERE s2.tenant_id = c.tenant_id ORDER BY s2.created_at DESC LIMIT 1
       )
       LEFT JOIN plans p ON p.id = s.plan_id
      WHERE c.id = ?`,
    [id]
  );
  if (!row) return null;
  const activity = db.all(
    `SELECT action, actor_label, ts FROM audit_logs
      WHERE (tenant_id IS NOT NULL AND tenant_id = ?) OR (entity_id = ?)
      ORDER BY ts DESC LIMIT 20`,
    [row.tenant_id || '', row.id]
  );
  return { row, activity };
}

module.exports = { create, ensureRequest, linkApproved, list, count, stateOf, get };
