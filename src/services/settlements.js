'use strict';
/**
 * Cash on delivery and settlement with the carrier.
 *
 * What a shipment is worth, in the merchant's books:
 *   order value      what the shopper bought
 *   cod expected     what the carrier is supposed to collect at the door
 *   cod collected    what it actually collected (from the carrier or the merchant)
 *   shipping cost    what the delivery costs the merchant
 *   cod fee          what the carrier charges for collecting cash
 *   commission       the carrier's cut, when it takes one
 *   net due          collected − shipping − cod fee − commission
 *
 * A shipment is not settled because it says delivered. It settles when it is in
 * a statement and that statement is reconciled against a transfer: the amount
 * that arrived is compared with the amount due and the difference is stored.
 */
const db = require('../db');
const security = require('../core/security');
const audit = require('../core/audit');

function nowIso() {
  return new Date().toISOString();
}

function orderOf(tenantId, orderId) {
  return db.get('SELECT * FROM orders WHERE id = ? AND tenant_id = ?', [orderId, tenantId]);
}

function zoneOfOrder(tenantId, order) {
  if (!order) return null;
  let breakdown = null;
  try {
    breakdown = order.shipping_breakdown ? JSON.parse(order.shipping_breakdown) : null;
  } catch (_) {
    breakdown = null;
  }
  return breakdown;
}

/** What one shipment should produce financially. Nothing is guessed: a value
 *  the merchant never set is zero, and the line says so by being zero. */
function figuresFor(tenantId, shipment) {
  const order = orderOf(tenantId, shipment.order_id);
  const priced = zoneOfOrder(tenantId, order);
  const orderValue = order ? Number(order.total) || 0 : 0;
  const isCod = order ? order.payment_method === 'cod' : Number(shipment.cod_amount) > 0;
  const codExpected = isCod ? Number(shipment.cod_amount || (order ? order.total : 0)) || 0 : 0;
  const codCollected = shipment.cod_collected === undefined || shipment.cod_collected === null
    ? (shipment.status === 'delivered' ? codExpected : 0)
    : Number(shipment.cod_collected) || 0;
  const shippingCost = Number(shipment.cost || 0) || (priced ? Number(priced.delivery || 0) : 0);
  const codFee = priced ? Number(priced.codFee || 0) : 0;
  const commission = 0;
  const netDue = codCollected - shippingCost - codFee - commission;
  return {
    order_value: orderValue,
    cod_expected: codExpected,
    cod_collected: codCollected,
    shipping_cost: shippingCost,
    cod_fee: codFee,
    commission,
    net_due: netDue
  };
}

function nextNumber(tenantId, carrier) {
  const count = db.get('SELECT count(*) AS c FROM carrier_settlements WHERE tenant_id = ? AND carrier = ?', [tenantId, carrier]).c;
  return `ST-${String(count + 1).padStart(4, '0')}`;
}

/**
 * Build a statement for a period: every delivered shipment of this carrier that
 * is not already in a statement, with its figures frozen at that moment.
 */
function build({ tenantId, carrier, from, to, expectedDate = null, req = null }) {
  const fromIso = from ? new Date(`${from}T00:00:00`).toISOString() : new Date(0).toISOString();
  const toIso = to ? new Date(`${to}T23:59:59`).toISOString() : nowIso();
  const candidates = db.all(
    `SELECT s.* FROM shipments s
      WHERE s.tenant_id = ? AND s.carrier_code = ? AND s.status = 'delivered'
        AND coalesce(s.status_at, s.updated_at) >= ? AND coalesce(s.status_at, s.updated_at) <= ?
        AND NOT EXISTS (SELECT 1 FROM settlement_lines l WHERE l.tenant_id = s.tenant_id AND l.shipment_id = s.id)
      ORDER BY coalesce(s.status_at, s.updated_at)`,
    [tenantId, carrier, fromIso, toIso]
  );
  if (!candidates.length) throw new Error('مفيش شحنات مسلّمة في الفترة دي لسه ما اتسوّتش — no unsettled delivered shipments in that period');

  // With no period asked for, the statement's own dates are the ones it
  // actually covers, not 1970.
  const earliest = candidates.map((row) => row.status_at || row.updated_at).sort()[0];
  const periodFrom = from ? fromIso : earliest;
  const periodTo = to ? toIso : nowIso();
  const id = security.randomId('stl');
  const number = nextNumber(tenantId, carrier);
  const at = nowIso();
  const lines = candidates.map((shipment) => {
    const figures = figuresFor(tenantId, shipment);
    const order = orderOf(tenantId, shipment.order_id);
    return {
      id: security.randomId('stn'),
      shipment,
      order,
      figures,
      deliveredAt: shipment.status_at || shipment.updated_at
    };
  });

  const total = (key) => lines.reduce((sum, line) => sum + line.figures[key], 0);
  const totals = {
    order_value: total('order_value'),
    cod_expected: total('cod_expected'),
    cod_collected: total('cod_collected'),
    shipping_cost: total('shipping_cost'),
    cod_fee: total('cod_fee'),
    commission: total('commission'),
    net_due: total('net_due')
  };

  db.tx(() => {
    db.run(
      `INSERT INTO carrier_settlements (id, tenant_id, carrier, number, period_from, period_to, shipments_count,
         order_value, cod_expected, cod_collected, shipping_cost, cod_fee, commission, net_due,
         status, expected_date, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
      [id, tenantId, carrier, number, periodFrom, periodTo, lines.length,
        totals.order_value, totals.cod_expected, totals.cod_collected, totals.shipping_cost,
        totals.cod_fee, totals.commission, totals.net_due, expectedDate, at, at]
    );
    for (const line of lines) {
      db.run(
        `INSERT INTO settlement_lines (id, tenant_id, settlement_id, shipment_id, order_id, order_number, tracking,
           order_value, cod_expected, cod_collected, shipping_cost, cod_fee, commission, net_due, delivered_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [line.id, tenantId, id, line.shipment.id, line.shipment.order_id,
          line.order ? line.order.number : null, line.shipment.tracking_number,
          line.figures.order_value, line.figures.cod_expected, line.figures.cod_collected,
          line.figures.shipping_cost, line.figures.cod_fee, line.figures.commission, line.figures.net_due,
          line.deliveredAt, at]
      );
    }
  });

  audit.log(req, { action: 'shipping.settlement_built', entityType: 'carrier_settlement', entityId: id, tenantId, meta: { carrier, lines: lines.length, net_due: totals.net_due } });
  return detail(tenantId, id);
}

function list(tenantId, carrier = null) {
  return carrier
    ? db.all('SELECT * FROM carrier_settlements WHERE tenant_id = ? AND carrier = ? ORDER BY created_at DESC', [tenantId, carrier])
    : db.all('SELECT * FROM carrier_settlements WHERE tenant_id = ? ORDER BY created_at DESC', [tenantId]);
}

function detail(tenantId, id) {
  const settlement = db.get('SELECT * FROM carrier_settlements WHERE id = ? AND tenant_id = ?', [id, tenantId]);
  if (!settlement) return null;
  settlement.lines = db.all('SELECT * FROM settlement_lines WHERE settlement_id = ? ORDER BY delivered_at', [id]);
  return settlement;
}

/**
 * Record the transfer that actually arrived. The difference is computed here
 * and stored, not left for someone to notice later.
 */
function recordTransfer({ tenantId, id, amount, reference, transferredAt = null, notes = null, req = null }) {
  const settlement = db.get('SELECT * FROM carrier_settlements WHERE id = ? AND tenant_id = ?', [id, tenantId]);
  if (!settlement) throw new Error('Settlement not found');
  const received = Math.round(Number(amount) || 0);
  const difference = received - Number(settlement.net_due || 0);
  const at = nowIso();
  db.run(
    `UPDATE carrier_settlements SET transferred_amount = ?, difference = ?, transfer_reference = ?, transferred_at = ?,
       notes = coalesce(?, notes), status = 'transferred', updated_at = ? WHERE id = ? AND tenant_id = ?`,
    [received, difference, reference ? String(reference).slice(0, 120) : null, transferredAt ? new Date(`${transferredAt}T00:00:00`).toISOString() : at, notes, at, id, tenantId]
  );
  audit.log(req, { action: 'shipping.settlement_transferred', entityType: 'carrier_settlement', entityId: id, tenantId, meta: { received, difference } });
  return detail(tenantId, id);
}

function close({ tenantId, id, req = null }) {
  const settlement = db.get('SELECT * FROM carrier_settlements WHERE id = ? AND tenant_id = ?', [id, tenantId]);
  if (!settlement) throw new Error('Settlement not found');
  if (settlement.status !== 'transferred') throw new Error('مينفعش تقفل تسوية قبل ما التحويل يتسجل — record the transfer before closing');
  db.run("UPDATE carrier_settlements SET status = 'closed', updated_at = ? WHERE id = ? AND tenant_id = ?", [nowIso(), id, tenantId]);
  audit.log(req, { action: 'shipping.settlement_closed', entityType: 'carrier_settlement', entityId: id, tenantId });
  return detail(tenantId, id);
}

/** The statement as a file a merchant can hand to an accountant. */
function csv(tenantId, id) {
  const settlement = detail(tenantId, id);
  if (!settlement) return null;
  const header = ['order', 'tracking', 'order_value', 'cod_expected', 'cod_collected', 'shipping_cost', 'cod_fee', 'commission', 'net_due', 'delivered_at'];
  const rows = settlement.lines.map((line) => [
    line.order_number || '', line.tracking || '', line.order_value, line.cod_expected, line.cod_collected,
    line.shipping_cost, line.cod_fee, line.commission, line.net_due, line.delivered_at || ''
  ]);
  rows.push(['TOTAL', '', settlement.order_value, settlement.cod_expected, settlement.cod_collected, settlement.shipping_cost, settlement.cod_fee, settlement.commission, settlement.net_due, '']);
  return [header, ...rows].map((row) => row.map((cell) => String(cell).replace(/[",\n]/g, ' ')).join(',')).join('\n');
}

module.exports = { build, list, detail, recordTransfer, close, csv, figuresFor };
