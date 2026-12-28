'use strict';
/**
 * Failed deliveries, retries, and returns.
 *
 * A failed attempt is recorded with its reason, its date and the courier's note.
 * Every attempt stays in the history; the shipment carries the count, the last
 * reason and the next attempt date. A return is its own numbered document: what
 * came back, what was good, what was damaged, what went back to stock, and what
 * was refunded.
 *
 * The money rule: a refund is what the customer actually paid for the returned
 * line, never the current list price. Damaged stock is recorded as damaged and
 * is not silently returned to the shelf.
 */
const db = require('../db');
const security = require('../core/security');
const audit = require('../core/audit');

const REASONS = {
  customer_unreachable: { ar: 'العميل مش بيرد', en: 'Customer did not answer' },
  wrong_address: { ar: 'العنوان غلط', en: 'Wrong address' },
  customer_refused: { ar: 'العميل رفض الاستلام', en: 'Customer refused the parcel' },
  postponed: { ar: 'العميل طلب تأجيل', en: 'Customer asked to postpone' },
  no_cash: { ar: 'مفيش كاش مع العميل', en: 'Customer had no cash' },
  area_unreachable: { ar: 'المنطقة مش متاحة', en: 'Area not reachable' },
  other: { ar: 'سبب تاني', en: 'Another reason' }
};

// A refusal or an unreachable area ends the attempt loop; the rest are retried.
const FINAL_REASONS = new Set(['customer_refused', 'area_unreachable']);

function nowIso() {
  return new Date().toISOString();
}

function shipmentOf(tenantId, shipmentId) {
  return db.get('SELECT * FROM shipments WHERE id = ? AND tenant_id = ?', [shipmentId, tenantId]);
}

function attempts(tenantId, shipmentId) {
  return db.all('SELECT * FROM delivery_attempts WHERE tenant_id = ? AND shipment_id = ? ORDER BY attempt_no', [tenantId, shipmentId]);
}

/**
 * Record a failed attempt. The shipment moves to postponed when another attempt
 * makes sense, and to refused when the reason ends it. A next attempt date is
 * stored only when one was given.
 */
function recordAttempt({ tenantId, shipmentId, reasonCode = 'other', note = null, attemptedAt = null, nextAttemptAt = null, req = null }) {
  const shipment = shipmentOf(tenantId, shipmentId);
  if (!shipment) throw new Error('الشحنة مش موجودة — shipment not found');
  const reason = REASONS[reasonCode] ? reasonCode : 'other';
  const at = attemptedAt ? new Date(attemptedAt).toISOString() : nowIso();
  const next = nextAttemptAt ? new Date(nextAttemptAt).toISOString() : null;
  const count = db.get('SELECT count(*) AS c FROM delivery_attempts WHERE tenant_id = ? AND shipment_id = ?', [tenantId, shipmentId]).c + 1;
  const final = FINAL_REASONS.has(reason);
  const outcome = final ? 'refused' : 'postponed';

  db.tx(() => {
    db.run(
      `INSERT INTO delivery_attempts (id, tenant_id, shipment_id, attempt_no, outcome, reason_code, reason_text, courier_note, attempted_at, next_attempt_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [security.randomId('att'), tenantId, shipmentId, count, outcome, reason, REASONS[reason].ar, note ? String(note).slice(0, 500) : null, at, next, nowIso()]
    );
    db.run(
      `UPDATE shipments SET attempt_count = ?, failure_reason = ?, next_attempt_at = ?, status = ?, status_at = ?, status_source = 'manual', updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [count, reason, next, final ? 'refused' : 'postponed', at, nowIso(), shipmentId, tenantId]
    );
  });

  audit.log(req, { action: 'shipping.attempt_recorded', entityType: 'shipment', entityId: shipmentId, tenantId, meta: { reason, outcome } });
  return { attempt: count, outcome, shipment: shipmentOf(tenantId, shipmentId) };
}

/** Put a postponed shipment back in the queue for another try. */
function retry({ tenantId, shipmentId, nextAttemptAt = null, req = null }) {
  const shipment = shipmentOf(tenantId, shipmentId);
  if (!shipment) throw new Error('الشحنة مش موجودة — shipment not found');
  if (shipment.status === 'delivered') throw new Error('الشحنة اتسلّمت خلاص — the shipment is already delivered');
  const next = nextAttemptAt ? new Date(nextAttemptAt).toISOString() : nowIso();
  db.run(
    "UPDATE shipments SET status = 'out_for_delivery', next_attempt_at = ?, status_at = ?, status_source = 'manual', updated_at = ? WHERE id = ? AND tenant_id = ?",
    [next, nowIso(), nowIso(), shipmentId, tenantId]
  );
  audit.log(req, { action: 'shipping.retry_scheduled', entityType: 'shipment', entityId: shipmentId, tenantId, meta: { next } });
  return shipmentOf(tenantId, shipmentId);
}

function nextReturnNumber(tenantId) {
  const count = db.get('SELECT count(*) AS c FROM order_returns WHERE tenant_id = ?', [tenantId]).c;
  return `RET-${String(count + 1).padStart(4, '0')}`;
}

/**
 * Open a return for a shipment: the reverse leg. Nothing is restocked and
 * nothing is refunded until the parcel is back and inspected.
 */
function startReturn({ tenantId, shipmentId, reason = null, items = null, req = null }) {
  const shipment = shipmentOf(tenantId, shipmentId);
  if (!shipment) throw new Error('الشحنة مش موجودة — shipment not found');
  const order = db.get('SELECT * FROM orders WHERE id = ? AND tenant_id = ?', [shipment.order_id, tenantId]);
  if (!order) throw new Error('الطلب مش موجود — order not found');
  const open = db.get("SELECT * FROM order_returns WHERE tenant_id = ? AND shipment_id = ? AND status IN ('requested','in_transit','received')", [tenantId, shipmentId]);
  if (open) throw new Error('فيه مرتجع مفتوح للشحنة دي — this shipment already has an open return');

  const id = security.randomId('ret');
  const number = nextReturnNumber(tenantId);
  const at = nowIso();
  const lines = (items && items.length ? items : db.all('SELECT * FROM order_items WHERE order_id = ?', [order.id]).map((item) => ({ order_item_id: item.id, product_id: item.product_id, name: item.name, quantity: item.quantity, unit_price: item.unit_price })));

  db.tx(() => {
    db.run(
      `INSERT INTO order_returns (id, tenant_id, order_id, shipment_id, number, reason, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'requested', ?, ?)`,
      [id, tenantId, order.id, shipmentId, number, reason ? String(reason).slice(0, 200) : null, at, at]
    );
    for (const line of lines) {
      db.run(
        `INSERT INTO order_return_items (id, tenant_id, return_id, order_item_id, product_id, name, quantity, unit_price, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [security.randomId('rti'), tenantId, id, line.order_item_id, line.product_id || null, line.name || null, Number(line.quantity) || 0, Number(line.unit_price) || 0, at]
      );
    }
    db.run("UPDATE shipments SET return_status = 'requested', return_requested_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?", [at, at, shipmentId, tenantId]);
  });

  audit.log(req, { action: 'shipping.return_opened', entityType: 'order_return', entityId: id, tenantId, meta: { shipmentId, lines: lines.length } });
  return detail(tenantId, id);
}

function list(tenantId) {
  return db.all(
    `SELECT r.*, o.number AS order_number, o.customer_name, s.tracking_number
       FROM order_returns r JOIN orders o ON o.id = r.order_id
       LEFT JOIN shipments s ON s.id = r.shipment_id
      WHERE r.tenant_id = ? ORDER BY r.created_at DESC LIMIT 200`,
    [tenantId]
  );
}

function detail(tenantId, id) {
  const row = db.get('SELECT * FROM order_returns WHERE id = ? AND tenant_id = ?', [id, tenantId]);
  if (!row) return null;
  row.items = db.all('SELECT * FROM order_return_items WHERE return_id = ? ORDER BY created_at', [id]);
  const order = db.get('SELECT * FROM orders WHERE id = ?', [row.order_id]);
  row.order = order || null;
  return row;
}

/**
 * Receive the parcel back and inspect it: good units go back to stock, damaged
 * units are recorded as damaged and stay out of it, and the refund is what the
 * customer actually paid for the good units.
 */
function receive({ tenantId, returnId, lines = [], notes = null, req = null }) {
  const row = detail(tenantId, returnId);
  if (!row) throw new Error('المرتجع مش موجود — return not found');
  if (row.status === 'refunded' || row.status === 'closed') throw new Error('المرتجع اتقفل خلاص — this return is already closed');
  const at = nowIso();
  let refund = 0;
  let restockedUnits = 0;
  let damagedUnits = 0;

  db.tx(() => {
    for (const item of row.items) {
      const given = lines.find((line) => line.id === item.id);
      if (!given) continue;
      const quantity = Math.max(0, Math.min(Number(item.quantity) || 0, Math.round(Number(given.quantity) || 0)));
      const condition = given.condition === 'damaged' ? 'damaged' : 'good';
      const restock = condition === 'good' ? quantity : 0;
      db.run('UPDATE order_return_items SET quantity = ?, condition = ?, restocked = ? WHERE id = ? AND tenant_id = ?', [quantity, condition, restock, item.id, tenantId]);
      if (restock && item.product_id) {
        db.run('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ? AND tenant_id = ?', [restock, at, item.product_id, tenantId]);
        require('./inventory').mirror({
          tenantId,
          productId: item.product_id,
          delta: restock,
          reason: 'sale_return',
          referenceType: 'order_return',
          referenceId: row.id,
          note: 'مرتجع استلام',
          req
        });
        restockedUnits += restock;
      }
      if (condition === 'damaged') damagedUnits += quantity;
      // What was paid for these units, not today's price.
      refund += quantity * Number(item.unit_price || 0);
    }
    db.run(
      "UPDATE order_returns SET status = 'received', received_at = coalesce(received_at, ?), inspected_at = ?, notes = coalesce(?, notes), refund_amount = ?, updated_at = ? WHERE id = ? AND tenant_id = ?",
      [at, at, notes, refund, at, returnId, tenantId]
    );
    if (row.shipment_id) {
      db.run(
        "UPDATE shipments SET return_status = 'received', return_received_at = ?, status = 'refused', status_source = 'manual', status_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?",
        [at, at, at, row.shipment_id, tenantId]
      );
    }
    if (row.order) {
      // The order's own status set has no "returned": a return that brings back
      // every unit cancels the order, and a partial return leaves it as it was
      // with the return document recording what came back.
      const ordered = db.get('SELECT coalesce(sum(quantity), 0) AS q FROM order_items WHERE order_id = ?', [row.order_id]).q;
      const back = db.get("SELECT coalesce(sum(quantity), 0) AS q FROM order_return_items WHERE return_id = ? AND condition IS NOT NULL", [returnId]).q;
      if (ordered > 0 && back >= ordered) {
        db.run("UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ? AND tenant_id = ?", [at, row.order_id, tenantId]);
      } else {
        db.run('UPDATE orders SET updated_at = ? WHERE id = ? AND tenant_id = ?', [at, row.order_id, tenantId]);
      }
    }
  });

  audit.log(req, { action: 'shipping.return_received', entityType: 'order_return', entityId: returnId, tenantId, meta: { refund, restockedUnits, damagedUnits } });
  return { return: detail(tenantId, returnId), refund, restockedUnits, damagedUnits };
}

/** Record the money going back to the customer, once. */
function refund({ tenantId, returnId, amount = null, method = 'cash', req = null }) {
  const row = detail(tenantId, returnId);
  if (!row) throw new Error('المرتجع مش موجود — return not found');
  if (row.status === 'refunded' || row.status === 'closed') throw new Error('المرتجع اترجّع خلاص — this return is already refunded');
  const value = amount === null || amount === undefined ? Number(row.refund_amount) || 0 : Math.round(Number(amount) || 0);
  const at = nowIso();
  db.run(
    "UPDATE order_returns SET status = 'refunded', refund_amount = ?, refund_method = ?, refunded_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?",
    [value, method, at, at, returnId, tenantId]
  );
  audit.log(req, { action: 'shipping.return_refunded', entityType: 'order_return', entityId: returnId, tenantId, meta: { value, method } });
  return detail(tenantId, returnId);
}

module.exports = { REASONS, FINAL_REASONS, recordAttempt, attempts, retry, startReturn, list, detail, receive, refund };
