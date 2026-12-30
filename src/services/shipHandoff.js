'use strict';
/**
 * تسليم التاجر للشركة — a parcel crossing between two companies.
 *
 * The merchant and the shipping company may live in two different databases, so
 * the parcel cannot be inserted into the other side. What crosses is the handoff
 * row on the platform database: the merchant writes his own shipment in his own
 * database and one row here; the shipping desk reads the rows addressed to it,
 * writes the parcel in its own database when it accepts, and marks the row.
 *
 * Three rules make that safe:
 *
 *   · each side writes only its own rows, and nothing is ever copied between
 *     tenant databases;
 *   · accepting is a claim first (`sent` → `receiving`), so two clerks cannot
 *     both write the same parcel, and a failure puts it back in the queue;
 *   · a rejection is kept, with its reason and who gave it. The merchant's own
 *     shipment is not deleted by the shipping company's refusal.
 */
const db = require('../db');
const validate = require('../core/validate');
const audit = require('../core/audit');

/** The shipping companies a merchant can hand a parcel to. */
function companies() {
  return db.all(
    `SELECT t.id, t.name, t.slug
       FROM tenants t
       JOIN subscriptions s ON s.tenant_id = t.id AND s.status IN ('active', 'trial')
       JOIN plans p ON p.id = s.plan_id
      WHERE p.system = 'ship' AND t.status = 'active'
      GROUP BY t.id, t.name, t.slug
      ORDER BY t.name`
  );
}

function isShippingCompany(tenantId) {
  return Boolean(
    db.get(
      `SELECT 1 AS ok
         FROM subscriptions s JOIN plans p ON p.id = s.plan_id
        WHERE s.tenant_id = ? AND p.system = 'ship' AND s.status IN ('active', 'trial')
        LIMIT 1`,
      [tenantId]
    )
  );
}

function byId(id) {
  return db.get('SELECT * FROM ship_handoffs WHERE id = ?', [id]);
}

/** What one shipping company has been offered, newest first. */
function forCompany(shipTenantId, limit = 100) {
  return db.all(
    `SELECT h.*, t.name AS merchant_tenant_name
       FROM ship_handoffs h JOIN tenants t ON t.id = h.merchant_tenant_id
      WHERE h.ship_tenant_id = ?
      ORDER BY CASE h.status WHEN 'sent' THEN 0 ELSE 1 END, h.sent_at DESC
      LIMIT ?`,
    [shipTenantId, limit]
  );
}

/** The handoffs on one merchant order, so his own screen can say where it is. */
function forOrder(merchantTenantId, orderId) {
  return db.all(
    `SELECT h.*, t.name AS ship_tenant_name
       FROM ship_handoffs h JOIN tenants t ON t.id = h.ship_tenant_id
      WHERE h.merchant_tenant_id = ? AND h.order_id = ?
      ORDER BY h.sent_at DESC`,
    [merchantTenantId, orderId]
  );
}

function openForShipment(merchantTenantId, merchantShipmentId) {
  return db.get(
    `SELECT * FROM ship_handoffs
      WHERE merchant_tenant_id = ? AND merchant_shipment_id = ? AND status IN ('sent', 'receiving', 'received')`,
    [merchantTenantId, merchantShipmentId]
  );
}

/**
 * The merchant hands a prepared order to a shipping company.
 *
 * The parcel is his own shipment first — the same row the order screen has
 * always written, with the same rules — and the handoff is written after it, so
 * the merchant never ends up with a handoff for a parcel that does not exist in
 * his own book.
 */
function send({ merchantTenantId, shipTenantId, orderId, data = {}, req = null }) {
  const shipping = require('./shipping');
  const company = db.get('SELECT id, name FROM tenants WHERE id = ?', [shipTenantId]);
  if (!company) throw new Error('شركة الشحن مش موجودة');
  if (!isShippingCompany(shipTenantId)) throw new Error('الحساب ده مش شركة شحن');
  if (String(shipTenantId) === String(merchantTenantId)) throw new Error('مش ممكن تبعت الشحنة لنفسك');

  const order = shipping.orderById(merchantTenantId, orderId);
  if (!order) throw new Error('الطلب مش موجود');
  if (order.status === 'cancelled') throw new Error('الطلب ملغي — مفيش شحنة تتسلّم');
  if (order.status === 'new' || order.status === 'confirmed') {
    throw new Error('جهّز الطلب الأول (قيد التحضير) وبعدين سلّمه لشركة الشحن');
  }
  const existing = db.get(
    "SELECT * FROM shipments WHERE tenant_id = ? AND order_id = ? AND status IN ('pending', 'out_for_delivery')",
    [merchantTenantId, orderId]
  );
  if (existing) throw new Error('فيه شحنة مفتوحة للطلب ده بالفعل');

  // The merchant's own parcel, through the same service the order screen uses.
  const shipment = shipping.createShipment({
    tenantId: merchantTenantId,
    orderId,
    data: {
      carrier_name: company.name,
      cost: data.cost === undefined ? order.shipping_fee : data.cost,
      cod_amount: data.cod_amount === undefined ? order.total : data.cod_amount,
      notes: validate.text(data.notes, { max: 300 })
    },
    req
  });

  const already = openForShipment(merchantTenantId, shipment.id);
  if (already) throw new Error('الشحنة دي اتسلّمت لشركة الشحن بالفعل');

  const items = order.items || [];
  const quantity = items.reduce((total, item) => total + Number(item.quantity || 0), 0) || 1;
  const product = items.map((item) => `${item.name} × ${item.quantity}`).join(' · ') || validate.text(data.product, { max: 120 }) || 'شحنة';
  const unitPrice = items.length ? Number(items[0].unit_price || 0) : 0;
  const merchant = db.get('SELECT name FROM tenants WHERE id = ?', [merchantTenantId]);
  const now = new Date().toISOString();
  const id = require('../core/security').randomId('hnd');
  db.run(
    `INSERT INTO ship_handoffs (id, merchant_tenant_id, ship_tenant_id, merchant_shipment_id, order_id, order_number, customer_name, phone,
       governorate, area, address, merchant_name, product, quantity, price, shipping_price, cod_amount, weight_g, notes,
       status, sent_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?)`,
    [
      id,
      merchantTenantId,
      shipTenantId,
      shipment.id,
      order.id,
      order.number,
      order.customer_name,
      order.phone,
      order.city,
      order.area || null,
      order.address,
      merchant ? merchant.name : null,
      product,
      quantity,
      unitPrice,
      Number(shipment.cost || 0),
      Number(shipment.cod_amount || 0),
      null,
      validate.text(data.notes, { max: 300 }),
      now,
      now,
      now
    ]
  );
  audit.log(req, {
    action: 'ship.handoff_sent',
    entityType: 'ship_handoff',
    entityId: id,
    tenantId: merchantTenantId,
    meta: { to: shipTenantId, shipment: shipment.id, order: order.number }
  });
  return { handoff: byId(id), shipment };
}

/**
 * The desk takes the parcel into its own book.
 *
 * The claim comes first so two clerks cannot both accept it. The parcel is then
 * written through the same intake the counter uses, which is what makes it
 * appear in the COD report, the courier runs and the waybill like any other. If
 * the write fails, the claim is released and the parcel goes back to the queue.
 */
function accept({ shipTenantId, handoffId, actor = null, req = null }) {
  const handoff = byId(handoffId);
  if (!handoff || String(handoff.ship_tenant_id) !== String(shipTenantId)) throw new Error('التسليم ده مش موجود عندك');
  const now = new Date().toISOString();
  const claimed = db.run(
    "UPDATE ship_handoffs SET status = 'receiving', answered_at = ?, answered_by = ?, updated_at = ? WHERE id = ? AND ship_tenant_id = ? AND status = 'sent'",
    [now, actor && actor.id ? actor.id : null, now, handoffId, shipTenantId]
  );
  if (!claimed.changes) throw new Error('التسليم ده اتاخد بالفعل أو مش في الانتظار');

  try {
    const intake = require('./shipIntake');
    const made = intake.create({
      tenantId: shipTenantId,
      data: {
        name: handoff.customer_name,
        phone: handoff.phone,
        governorate: handoff.governorate || handoff.area || '',
        area: handoff.area || '',
        address: handoff.address || '',
        merchant_name: handoff.merchant_name || '',
        product: handoff.product || '',
        quantity: handoff.quantity || 1,
        price: handoff.price || 0,
        shipping: handoff.shipping_price || 0,
        cod: handoff.cod_amount || 0,
        weight_g: handoff.weight_g || '',
        notes: handoff.notes || ''
      },
      actor,
      req
    });
    const done = new Date().toISOString();
    db.run(
      "UPDATE ship_handoffs SET status = 'received', received_shipment_id = ?, received_tracking = ?, answered_at = ?, updated_at = ? WHERE id = ? AND ship_tenant_id = ?",
      [made.shipment.id, made.tracking, done, done, handoffId, shipTenantId]
    );
    audit.log(req, {
      action: 'ship.handoff_received',
      entityType: 'ship_handoff',
      entityId: handoffId,
      tenantId: shipTenantId,
      meta: { shipment: made.shipment.id, tracking: made.tracking, from: handoff.merchant_tenant_id }
    });
    return { handoff: byId(handoffId), ...made };
  } catch (err) {
    // The parcel was not written, so the parcel was not accepted: put it back
    // where the desk can try again instead of losing it in a claimed state.
    const back = new Date().toISOString();
    db.run(
      "UPDATE ship_handoffs SET status = 'sent', answered_at = NULL, answered_by = NULL, updated_at = ? WHERE id = ? AND status = 'receiving'",
      [back, handoffId]
    );
    throw err;
  }
}

/**
 * The desk refuses the parcel, and says why.
 *
 * The merchant's shipment stays exactly where it is: the shipping company
 * refused to carry it, not to acknowledge that he has one. The reason is kept on
 * the handoff and shown on his order.
 */
function reject({ shipTenantId, handoffId, reason, actor = null, req = null }) {
  const handoff = byId(handoffId);
  if (!handoff || String(handoff.ship_tenant_id) !== String(shipTenantId)) throw new Error('التسليم ده مش موجود عندك');
  const note = validate.text(reason, { max: 300 });
  if (!note || note.length < 3) throw new Error('اكتب سبب الرفض — التاجر هيشوفه');
  const now = new Date().toISOString();
  const done = db.run(
    "UPDATE ship_handoffs SET status = 'rejected', reason = ?, answered_at = ?, answered_by = ?, updated_at = ? WHERE id = ? AND ship_tenant_id = ? AND status IN ('sent', 'receiving')",
    [note, now, actor && actor.id ? actor.id : null, now, handoffId, shipTenantId]
  );
  if (!done.changes) throw new Error('التسليم ده مش في الانتظار');
  audit.log(req, {
    action: 'ship.handoff_rejected',
    entityType: 'ship_handoff',
    entityId: handoffId,
    tenantId: shipTenantId,
    meta: { reason: note, from: handoff.merchant_tenant_id }
  });
  return byId(handoffId);
}

const STATUS_LABEL = {
  sent: ['في انتظار الشركة', 'Waiting for the company'],
  receiving: ['بتستلمها الشركة', 'Being received'],
  received: ['استلمتها الشركة', 'Received by the company'],
  rejected: ['رفضتها الشركة', 'Refused by the company']
};

function label(status, locale = 'ar') {
  const pair = STATUS_LABEL[status];
  if (!pair) return status;
  return locale === 'en' ? pair[1] : pair[0];
}

module.exports = { companies, isShippingCompany, byId, forCompany, forOrder, send, accept, reject, label, STATUS_LABEL };
