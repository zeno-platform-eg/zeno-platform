'use strict';
/**
 * The merchants of a shipping company.
 *
 * A merchant here is a party in the shipping system, not a tenant workspace: he
 * has a price per parcel, an opening balance, and a statement computed from the
 * shipments that actually carry his id. Nothing in this module reads the store
 * or the seller tables, so Ship keeps working with neither of them installed.
 */
const db = require('../db');
const security = require('../core/security');
const validate = require('../core/validate');
const audit = require('../core/audit');

function list(tenantId) {
  return db.all('SELECT * FROM ship_merchants WHERE tenant_id = ? ORDER BY is_active DESC, name COLLATE NOCASE', [tenantId]);
}

function get(tenantId, merchantId) {
  return db.get('SELECT * FROM ship_merchants WHERE id = ? AND tenant_id = ?', [merchantId, tenantId]);
}

function save({ tenantId, merchantId = null, data = {}, req }) {
  const name = validate.text(data.name, { min: 2, max: 80 });
  if (!name) throw new Error('اسم التاجر مطلوب');
  const rate = Math.max(0, Math.round(Number(data.shipping_rate) || 0));
  const opening = Math.round(Number(data.opening_balance) || 0);
  const phone = data.phone ? validate.displayPhone(data.phone) : null;
  const now = new Date().toISOString();
  if (merchantId) {
    if (!get(tenantId, merchantId)) throw new Error('Merchant not found');
    db.run(
      `UPDATE ship_merchants SET name = ?, phone = ?, email = ?, address = ?, area = ?, branch = ?, shipping_rate = ?,
         opening_balance = ?, can_create_orders = ?, is_active = ?, notes = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [
        name,
        phone,
        validate.text(data.email, { max: 120 }),
        validate.text(data.address, { max: 200 }),
        validate.text(data.area, { max: 80 }),
        validate.text(data.branch, { max: 80 }),
        rate,
        opening,
        data.can_create_orders ? 1 : 0,
        data.is_active === undefined || data.is_active ? 1 : 0,
        validate.text(data.notes, { max: 300 }),
        now,
        merchantId,
        tenantId
      ]
    );
    audit.log(req, { action: 'ship.merchant_updated', entityType: 'ship_merchant', entityId: merchantId, tenantId });
    return get(tenantId, merchantId);
  }
  const id = security.randomId('mrc');
  db.run(
    `INSERT INTO ship_merchants (id, tenant_id, name, phone, email, address, area, branch, shipping_rate, opening_balance,
       can_create_orders, is_active, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      tenantId,
      name,
      phone,
      validate.text(data.email, { max: 120 }),
      validate.text(data.address, { max: 200 }),
      validate.text(data.area, { max: 80 }),
      validate.text(data.branch, { max: 80 }),
      rate,
      opening,
      data.can_create_orders ? 1 : 0,
      data.is_active === undefined || data.is_active ? 1 : 0,
      validate.text(data.notes, { max: 300 }),
      now,
      now
    ]
  );
  audit.log(req, { action: 'ship.merchant_created', entityType: 'ship_merchant', entityId: id, tenantId });
  return get(tenantId, id);
}

/** Attach a shipment to a merchant of the same shipping company. */
function assignShipment({ tenantId, shipmentId, merchantId }) {
  const shipment = db.get('SELECT * FROM shipments WHERE id = ? AND tenant_id = ?', [shipmentId, tenantId]);
  if (!shipment) throw new Error('الشحنة مش موجودة');
  if (merchantId && !get(tenantId, merchantId)) throw new Error('التاجر مش موجود');
  db.run('UPDATE shipments SET merchant_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ?', [
    merchantId || null,
    new Date().toISOString(),
    shipmentId,
    tenantId
  ]);
  return db.get('SELECT * FROM shipments WHERE id = ?', [shipmentId]);
}

/**
 * The merchant's statement, computed from his shipments.
 *
 * owed_to_merchant = what was collected on his behalf, minus the shipping he
 * owes. The opening balance is carried in as it stands; nothing here is typed.
 */
function statement(tenantId, merchantId) {
  const merchant = get(tenantId, merchantId);
  if (!merchant) throw new Error('التاجر مش موجود');
  const shipments = db.all('SELECT * FROM shipments WHERE tenant_id = ? AND merchant_id = ? ORDER BY created_at DESC', [tenantId, merchantId]);
  const delivered = shipments.filter((row) => row.lifecycle_status === 'delivered' || row.status === 'delivered');
  const collected = delivered.reduce((sum, row) => sum + Number(row.cod_collected || 0), 0);
  const dueCod = shipments
    .filter((row) => !['delivered', 'refused', 'returned', 'cancelled'].includes(row.lifecycle_status || row.status))
    .reduce((sum, row) => sum + Number(row.cod_amount || 0), 0);
  const shipping = shipments
    .filter((row) => !['cancelled'].includes(row.lifecycle_status || row.status))
    .reduce((sum, row) => sum + Number(row.cost || merchant.shipping_rate || 0), 0);
  const opening = Number(merchant.opening_balance || 0);
  return {
    merchant,
    shipments,
    counts: {
      total: shipments.length,
      delivered: delivered.length,
      open: shipments.length - delivered.length
    },
    money: {
      collected,
      due_cod: dueCod,
      shipping,
      opening_balance: opening,
      owed_to_merchant: collected - shipping + opening
    }
  };
}

module.exports = { list, get, save, assignShipment, statement };
