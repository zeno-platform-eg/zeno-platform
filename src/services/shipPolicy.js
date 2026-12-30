'use strict';
/**
 * إعدادات السياسة: what an order assumes before anybody decides anything.
 *
 * Three numbers and one list: the shipping price when nobody priced it, the
 * courier's commission when nobody set one, the product price when the merchant
 * leaves the field empty, and the statuses at which a courier has earned. An
 * office that never opens this screen gets the platform's own answers, so the
 * screen is a place to change a default, not a thing to fill before working.
 *
 * Custom statuses are the office's own: each one declares how its money is
 * collected and whether it counts as finished, because those two answers decide
 * the courier's day and whether the order is done.
 */
const db = require('../db');

const DEFAULTS = { defaultShippingPrice: 0, defaultCourierCommission: 0, defaultProductPrice: 0 };
// A courier earns when the parcel is delivered, until the office says otherwise.
const DEFAULT_EARNING_STATUSES = ['delivered'];
const COLLECTION_METHODS = ['cash', 'prepaid', 'none'];

function get(tenantId) {
  const row = db.get('SELECT * FROM ship_policy WHERE tenant_id = ?', [tenantId]);
  let statuses = DEFAULT_EARNING_STATUSES;
  if (row && row.commission_statuses) {
    try {
      const parsed = JSON.parse(row.commission_statuses);
      if (Array.isArray(parsed) && parsed.length) statuses = parsed;
    } catch (err) {
      statuses = DEFAULT_EARNING_STATUSES;
    }
  }
  return {
    defaultShippingPrice: row ? Number(row.default_shipping_price || 0) : DEFAULTS.defaultShippingPrice,
    defaultCourierCommission: row ? Number(row.default_courier_commission || 0) : DEFAULTS.defaultCourierCommission,
    defaultProductPrice: row ? Number(row.default_product_price || 0) : DEFAULTS.defaultProductPrice,
    commissionStatuses: statuses,
    stored: Boolean(row)
  };
}

/** The three numbers and the earning list, written together or not at all. */
function save({ tenantId, values = {}, actor = null, req = null }) {
  const money = (value) => {
    const number = Math.round(Number(value));
    if (!Number.isFinite(number) || number < 0) throw new Error('اكتب رقم أكبر من صفر أو صفر');
    return number;
  };
  const current = get(tenantId);
  const shipping = values.defaultShippingPrice === undefined ? current.defaultShippingPrice : money(values.defaultShippingPrice);
  const commission = values.defaultCourierCommission === undefined ? current.defaultCourierCommission : money(values.defaultCourierCommission);
  const product = values.defaultProductPrice === undefined ? current.defaultProductPrice : money(values.defaultProductPrice);
  const earning = Array.isArray(values.commissionStatuses) ? values.commissionStatuses.filter(Boolean) : current.commissionStatuses;
  if (!earning.length) throw new Error('اختار حالة واحدة على الأقل المندوب بيستحق فيها');
  const now = new Date().toISOString();
  const existing = db.get('SELECT 1 AS x FROM ship_policy WHERE tenant_id = ?', [tenantId]);
  if (existing) {
    db.run(
      `UPDATE ship_policy SET default_shipping_price = ?, default_courier_commission = ?, default_product_price = ?,
              commission_statuses = ?, updated_at = ? WHERE tenant_id = ?`,
      [shipping, commission, product, JSON.stringify(earning), now, tenantId]
    );
  } else {
    db.run(
      `INSERT INTO ship_policy (tenant_id, default_shipping_price, default_courier_commission, default_product_price, commission_statuses, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [tenantId, shipping, commission, product, JSON.stringify(earning), now]
    );
  }
  if (req) {
    require('../core/audit').log(req, {
      action: 'ship.policy_saved',
      entityType: 'ship_policy',
      entityId: tenantId,
      tenantId,
      meta: { shipping, commission, product, earning }
    });
  }
  return get(tenantId);
}

/** The platform's statuses, then the office's own, in one list. */
function statuses(tenantId) {
  const platform = db.all('SELECT key, name_ar, name_en, sort_order, is_terminal FROM shipment_status_catalog WHERE is_active = 1 ORDER BY sort_order');
  const custom = db.all('SELECT * FROM ship_statuses WHERE tenant_id = ? AND is_active = 1 ORDER BY sort_order', [tenantId]);
  const policy = get(tenantId);
  return [
    ...platform.map((row) => ({
      key: row.key,
      nameAr: row.name_ar,
      nameEn: row.name_en,
      sortOrder: Number(row.sort_order || 0),
      collection: row.key === 'delivered' ? 'cash' : 'none',
      countsCompleted: Number(row.is_terminal) === 1 || row.key === 'delivered',
      own: false,
      earns: policy.commissionStatuses.includes(row.key)
    })),
    ...custom.map((row) => ({
      key: row.key,
      nameAr: row.name_ar,
      nameEn: row.name_en,
      sortOrder: Number(row.sort_order || 0),
      collection: row.collection_method,
      countsCompleted: Number(row.counts_completed) === 1,
      own: true,
      earns: policy.commissionStatuses.includes(row.key)
    }))
  ].sort((a, b) => a.sortOrder - b.sortOrder);
}

/** A status the office added: its name, how its money is collected, and whether it finishes an order. */
function addStatus({ tenantId, name, collection = 'cash', countsCompleted = false, actor = null, req = null }) {
  const cleanName = String(name || '').trim();
  if (cleanName.length < 2) throw new Error('اكتب اسم الحالة');
  const method = COLLECTION_METHODS.includes(String(collection)) ? String(collection) : 'cash';
  const base = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, '-')
    .replace(/[\u0600-\u06FF]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'status';
  let key = `own_${base}`.slice(0, 40);
  let attempt = 1;
  while (db.get('SELECT 1 AS x FROM ship_statuses WHERE tenant_id = ? AND key = ?', [tenantId, key])) {
    attempt += 1;
    key = `own_${base}-${attempt}`.slice(0, 40);
  }
  const now = new Date().toISOString();
  const maxOrder = db.get('SELECT COALESCE(MAX(sort_order), 0) AS m FROM ship_statuses WHERE tenant_id = ?', [tenantId]);
  db.run(
    `INSERT INTO ship_statuses (tenant_id, key, name_ar, name_en, sort_order, collection_method, counts_completed, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    [tenantId, key, cleanName, cleanName, Number(maxOrder.m || 0) + 10, method, countsCompleted ? 1 : 0, now]
  );
  if (req) {
    require('../core/audit').log(req, {
      action: 'ship.status_added',
      entityType: 'ship_statuses',
      entityId: key,
      tenantId,
      meta: { name: cleanName, collection: method, countsCompleted: Boolean(countsCompleted) }
    });
  }
  return { key, name: cleanName };
}

module.exports = { DEFAULTS, DEFAULT_EARNING_STATUSES, COLLECTION_METHODS, get, save, statuses, addStatus };
