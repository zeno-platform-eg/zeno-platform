'use strict';
/**
 * Couriers and their round.
 *
 * A courier belongs to one tenant. A shipment carries one courier, and the
 * courier's day is computed from the shipments he actually holds: how many, how
 * many he delivered, what he collected in cash, what his commission is, and
 * what he owes back after it. Nothing here is stored twice: the totals are read
 * from the shipments every time, so they cannot drift.
 */
const db = require('../db');
const security = require('../core/security');
const validate = require('../core/validate');
const sessions = require('../core/sessions');

function list(tenantId) {
  return db.all(
    'SELECT * FROM couriers WHERE tenant_id = ? ORDER BY is_active DESC, name COLLATE NOCASE',
    [tenantId]
  );
}

function get(tenantId, courierId) {
  return db.get('SELECT * FROM couriers WHERE id = ? AND tenant_id = ?', [courierId, tenantId]);
}

function save({ tenantId, courierId = null, data = {} }) {
  const name = validate.text(data.name, { min: 2, max: 80 });
  if (!name) throw new Error('اسم المندوب مطلوب — Courier name is required');
  const phone = data.phone ? validate.displayPhone(data.phone) : null;
  // A phone is one courier's sign-in name, so it is reserved the moment he is
  // created. Otherwise two couriers could share a number and the portal would
  // hand the sign-in to whichever row came back first.
  const key = phone ? phoneKey(phone) : null;
  if (key) {
    const clash = db.get('SELECT id FROM couriers WHERE phone_normalized = ? AND id <> ?', [key, courierId || '']);
    if (clash) throw new Error('الرقم ده مسجّل لمندوب تاني — كل مندوب له رقم واحد');
  }
  const commission = Math.max(0, Number(data.commission_per_order) || 0);
  const opening = Number(data.opening_balance) || 0;
  const active = data.is_active === undefined ? 1 : Number(data.is_active) ? 1 : 0;
  const now = new Date().toISOString();

  if (courierId) {
    const existing = get(tenantId, courierId);
    if (!existing) throw new Error('Courier not found');
    // A rep switched on counts against the plan's number from that moment, so a
    // rep saved inactive cannot be walked past the ceiling by editing him on.
    if (active && !existing.is_active) require('./entitlements').assertWithin(tenantId, 'delivery_agents', 'مندوب');
    db.run(
      `UPDATE couriers SET name = ?, phone = ?, phone_normalized = coalesce(?, phone_normalized), commission_per_order = ?, opening_balance = ?, is_active = ?, updated_at = ?
        WHERE id = ? AND tenant_id = ?`,
      [name, phone, key, commission, opening, active, now, courierId, tenantId]
    );
    return get(tenantId, courierId);
  }

  // A new rep counts against the plan's number; editing one does not.
  require('./entitlements').assertWithin(tenantId, 'delivery_agents', 'مندوب');
  const id = security.randomId('cour');
  db.run(
    `INSERT INTO couriers (id, tenant_id, name, phone, phone_normalized, commission_per_order, opening_balance, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, tenantId, name, phone, key, commission, opening, active, now, now]
  );
  return get(tenantId, id);
}

/** Assign a shipment to a courier, or clear it with courierId = null. */
function assign({ tenantId, shipmentId, courierId = null }) {
  const shipment = db.get('SELECT * FROM shipments WHERE id = ? AND tenant_id = ?', [shipmentId, tenantId]);
  if (!shipment) throw new Error('Shipment not found');
  if (courierId) {
    const courier = get(tenantId, courierId);
    if (!courier) throw new Error('Courier not found');
    if (!courier.is_active) throw new Error('Courier is not active');
  }
  db.run('UPDATE shipments SET courier_id = ?, assigned_at = ? WHERE id = ? AND tenant_id = ?', [
    courierId || null,
    courierId ? new Date().toISOString() : null,
    shipmentId,
    tenantId
  ]);
  return db.get('SELECT * FROM shipments WHERE id = ?', [shipmentId]);
}

/**
 * The courier's round, computed from his shipments.
 * `date` (YYYY-MM-DD) narrows to what happened that day; omit it for everything
 * he still holds plus everything he delivered.
 */
function round({ tenantId, courierId, date = null }) {
  const courier = get(tenantId, courierId);
  if (!courier) throw new Error('Courier not found');
  const rows = db.all(
    `SELECT s.*, o.number AS order_number, o.customer_name, o.phone AS customer_phone, o.total AS order_total
       FROM shipments s LEFT JOIN orders o ON o.id = s.order_id
      WHERE s.tenant_id = ? AND s.courier_id = ?
      ORDER BY s.created_at DESC`,
    [tenantId, courierId]
  );
  const day = date ? rows.filter((r) => String(r.status_at || r.updated_at || r.created_at).slice(0, 10) === date) : rows;
  const delivered = day.filter((r) => r.status === 'delivered');
  const open = day.filter((r) => !['delivered', 'cancelled', 'returned'].includes(r.status));
  const collected = delivered.reduce((sum, r) => sum + Number(r.cod_collected || r.cod_amount || 0), 0);
  const commission = delivered.length * Number(courier.commission_per_order || 0);
  return {
    courier,
    shipments: day,
    open,
    counts: { assigned: day.length, delivered: delivered.length, open: open.length },
    money: {
      collected,
      commission,
      required: Math.max(0, collected - commission),
      opening_balance: Number(courier.opening_balance || 0)
    }
  };
}


/**
 * The key a phone number is looked up by.
 *
 * Egypt writes a mobile as 01xxxxxxxxx at home and +201xxxxxxxxx from abroad.
 * The last ten digits are the same number in both spellings, so one key matches
 * either, and a courier who types his number the other way still gets in.
 */
function phoneKey(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return null;
  return digits.length > 10 ? digits.slice(-10) : digits;
}

const PIN_PATTERN = /^\d{4,8}$/;

/**
 * Give a courier his own sign-in: the phone he signs in with and the PIN.
 * The merchant types the PIN and hands it to him; it is hashed here and never
 * stored or shown in clear.
 */
async function setLogin({ tenantId, courierId, phone, pin = null, status = 'active' }) {
  const courier = get(tenantId, courierId);
  if (!courier) throw new Error('Courier not found');
  const key = phoneKey(phone || courier.phone);
  if (!key || key.length < 9) throw new Error('رقم موبايل صحيح مطلوب لدخول المندوب');
  const clash = db.get('SELECT id FROM couriers WHERE phone_normalized = ? AND id <> ?', [key, courierId]);
  if (clash) throw new Error('الرقم ده مسجّل لمندوب تاني — كل مندوب له رقم واحد');
  let hash = courier.pin_hash;
  const typed = pin === null || pin === undefined ? '' : String(pin).trim();
  if (typed) {
    if (!PIN_PATTERN.test(typed)) throw new Error('رمز الدخول من 4 إلى 8 أرقام');
    hash = await security.hashPassword(typed);
  }
  if (!hash) throw new Error('حدد رمز دخول للمندوب الأول');
  const now = new Date().toISOString();
  db.run(
    `UPDATE couriers SET phone = coalesce(?, phone), phone_normalized = ?, pin_hash = ?, login_status = ?,
       failed_count = 0, locked_until = NULL, updated_at = ?
     WHERE id = ? AND tenant_id = ?`,
    [phone ? validate.displayPhone(phone) : null, key, hash, status === 'disabled' ? 'disabled' : 'active', now, courierId, tenantId]
  );
  return get(tenantId, courierId);
}

/**
 * Courier sign-in: phone and PIN, checked against the courier's own row.
 *
 * A phone can belong to one courier only, so the lookup is unambiguous. Wrong
 * PINs count against the courier and lock him for fifteen minutes after eight,
 * the same rule the workspace sign-in uses.
 */
async function login({ phone, pin, req, res }) {
  const generic = { ar: 'الرقم أو رمز الدخول غير صحيح.', en: 'Wrong phone number or PIN.' };
  const key = phoneKey(phone);
  if (!key) return { ok: false, reason: 'invalid', message: generic };

  const gate = security.limiter.guard(`courier:${req.ip}:${key}`, 10, 10 * 60 * 1000);
  if (!gate.allowed) {
    return {
      ok: false,
      reason: 'rate_limited',
      message: {
        ar: `محاولات دخول كتير. جرب تاني بعد ${Math.ceil(gate.retryAfterSeconds / 60)} دقيقة.`,
        en: `Too many attempts. Try again in ${Math.ceil(gate.retryAfterSeconds / 60)} minute(s).`
      }
    };
  }

  // A courier signs in before his tenant is known, so the search cannot be
  // routed by tenant: it asks the shared table and then each merchant who keeps
  // his own database. The workspace status is read separately, because a
  // merchant's project has no tenants table.
  const base = `SELECT * FROM couriers
                 WHERE phone_normalized = ? AND login_status = 'active' AND pin_hash IS NOT NULL`;
  const candidates = db.sharedAll(base, [key]);
  for (const tenantId of require('../db/router').attachedIds()) {
    candidates.push(...db.all(`${base} AND tenant_id = ?`, [key, tenantId]));
  }
  for (const candidate of candidates) {
    const owner = db.get('SELECT status FROM tenants WHERE id = ?', [candidate.tenant_id]);
    candidate.tenant_status = owner ? owner.status : null;
  }
  const usable = candidates.filter(
    (row) => row.tenant_status !== 'closed' && !(row.locked_until && new Date(row.locked_until).getTime() > Date.now())
  );

  let match = null;
  for (const candidate of usable) {
    if (await security.verifyPassword(String(pin || ''), candidate.pin_hash)) {
      match = candidate;
      break;
    }
  }

  if (!match) {
    const nowIso = new Date().toISOString();
    for (const candidate of usable) {
      const failed = (candidate.failed_count || 0) + 1;
      const lock = failed >= 8 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
      db.run('UPDATE couriers SET failed_count = ?, locked_until = ?, updated_at = ? WHERE id = ?', [
        failed,
        lock,
        nowIso,
        candidate.id
      ]);
    }
    return { ok: false, reason: 'invalid', message: generic };
  }

  security.limiter.reset(`courier:${req.ip}:${key}`);
  const nowIso = new Date().toISOString();
  db.run('UPDATE couriers SET failed_count = 0, locked_until = NULL, last_login_at = ?, updated_at = ? WHERE id = ?', [
    nowIso,
    nowIso,
    match.id
  ]);
  const session = sessions.createSession({
    userId: null,
    courierId: match.id,
    surface: 'courier',
    tenantId: match.tenant_id,
    req
  });
  sessions.setSessionCookie(res, 'courier', session.token, session.expiresAt);
  return { ok: true, courier: get(match.tenant_id, match.id), tenant: db.get('SELECT * FROM tenants WHERE id = ?', [match.tenant_id]), session };
}

function logout(req, res) {
  sessions.destroySession(req, res, 'courier');
}

/** Every parcel this courier carries, newest first, with the order behind it. */
function mine({ tenantId, courierId }) {
  return db.all(
    `SELECT s.*, o.number AS order_number, o.customer_name, o.phone AS customer_phone, o.address AS customer_address,
            o.city AS customer_city, o.total AS order_total
       FROM shipments s LEFT JOIN orders o ON o.id = s.order_id
      WHERE s.tenant_id = ? AND s.courier_id = ?
      ORDER BY s.created_at DESC`,
    [tenantId, courierId]
  );
}

const COURIER_STATUSES = { delivered: 'delivered', refused: 'refused', postponed: 'postponed' };

/**
 * The courier moves his own parcel. The shipment must be assigned to him, it
 * must still be open, and the transition goes through the same shipping service
 * the merchant screens use, so the order, the stock and the audit trail move
 * together exactly once.
 */
function setStatus({ tenantId, courierId, shipmentId, status, note, collected, req }) {
  const target = COURIER_STATUSES[String(status || '')];
  if (!target) throw new Error('حالة غير معروفة');
  const shipment = db.get('SELECT * FROM shipments WHERE id = ? AND tenant_id = ? AND courier_id = ?', [
    shipmentId,
    tenantId,
    courierId
  ]);
  if (!shipment) throw new Error('الشحنة دي مش معاك');
  if (['delivered', 'refused', 'cancelled', 'returned'].includes(shipment.status)) {
    throw new Error('الشحنة دي مقفولة خلاص');
  }
  const shipping = require('./shipping');
  const updated = shipping.setShipmentStatus({ tenantId, shipmentId, status: target, note, req });
  require('./shipLifecycle').record({
    tenantId,
    shipmentId,
    to: target,
    reason: note || null,
    actor: { id: courierId, name: (get(tenantId, courierId) || {}).name, role: 'courier' },
    source: 'courier',
    req
  });
  if (target === 'delivered') {
    const amount = collected === undefined || collected === null || collected === '' ? Number(shipment.cod_amount || 0) : Math.max(0, Math.round(Number(collected) || 0));
    db.run('UPDATE shipments SET cod_collected = ?, updated_at = ? WHERE id = ? AND tenant_id = ?', [
      amount,
      new Date().toISOString(),
      shipmentId,
      tenantId
    ]);
  }
  return db.get('SELECT * FROM shipments WHERE id = ?', [shipmentId]) || updated;
}

module.exports = { list, get, save, assign, round, phoneKey, setLogin, login, logout, mine, setStatus, COURIER_STATUSES };
