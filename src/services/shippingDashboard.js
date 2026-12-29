'use strict';
/**
 * The merchant's shipping dashboard.
 *
 * Every number here is counted from the database: shipments by status, delivery
 * attempts, what the carrier should collect and what came back, returns, and the
 * state of the connection. Nothing is estimated, and an empty state says zero
 * instead of showing a sample figure.
 */
const db = require('../db');

function count(tenantId, sql, params = []) {
  const row = db.get(sql, [tenantId, ...params]);
  return row ? Number(Object.values(row)[0]) || 0 : 0;
}

function shippingDashboard(tenantId) {
  const shipmentsByStatus = db.all(
    'SELECT status, count(*) AS c, coalesce(sum(cod_amount), 0) AS cod FROM shipments WHERE tenant_id = ? GROUP BY status',
    [tenantId]
  );
  const totalShipments = shipmentsByStatus.reduce((sum, row) => sum + Number(row.c), 0);
  const byStatus = {};
  for (const row of shipmentsByStatus) byStatus[row.status] = Number(row.c);

  const attempts = count(tenantId, 'SELECT count(*) FROM delivery_attempts WHERE tenant_id = ?');
  const shipmentsWithAttempts = count(tenantId, 'SELECT count(DISTINCT shipment_id) FROM delivery_attempts WHERE tenant_id = ?');
  const delivered = byStatus.delivered || 0;
  const refused = byStatus.refused || 0;
  const openShipments = (byStatus.pending || 0) + (byStatus.out_for_delivery || 0) + (byStatus.postponed || 0);

  const statements = db.get(
    `SELECT count(*) AS c, coalesce(sum(net_due), 0) AS due, coalesce(sum(transferred_amount), 0) AS transferred,
            coalesce(sum(difference), 0) AS difference,
            coalesce(sum(CASE WHEN status = 'open' THEN net_due ELSE 0 END), 0) AS outstanding
       FROM carrier_settlements WHERE tenant_id = ?`,
    [tenantId]
  );

  const cod = db.get(
    `SELECT coalesce(sum(cod_amount), 0) AS expected,
            coalesce(sum(coalesce(cod_collected, CASE WHEN status = 'delivered' THEN cod_amount ELSE 0 END)), 0) AS collected
       FROM shipments WHERE tenant_id = ?`,
    [tenantId]
  );

  // المدفوع جزئيًا: the parcels a customer has part-paid. Counted from the same
  // paid_amount the queue reads, so the tile and the queue cannot disagree.
  const partial = db.get(
    `SELECT count(*) AS c,
            coalesce(sum(paid_amount), 0) AS paid,
            coalesce(sum(cod_amount - paid_amount), 0) AS remaining
       FROM shipments
      WHERE tenant_id = ? AND paid_amount > 0 AND paid_amount < cod_amount`,
    [tenantId]
  );

  const returns = db.get(
    `SELECT count(*) AS c,
            coalesce(sum(CASE WHEN status IN ('requested','in_transit','received') THEN 1 ELSE 0 END), 0) AS open_count,
            coalesce(sum(CASE WHEN status = 'refunded' THEN 1 ELSE 0 END), 0) AS refunded_count,
            coalesce(sum(refund_amount), 0) AS refunded_amount
       FROM order_returns WHERE tenant_id = ?`,
    [tenantId]
  );

  const carrierRows = db.all('SELECT carrier, status, environment, last_tested_at FROM carrier_connections WHERE tenant_id = ?', [tenantId]);
  // The webhook state must be the same one the carrier card shows, including a
  // registration that points at an address this deployment no longer serves.
  const webhookState = require('./carriers/webhooks').webhookState;
  const webhooks = carrierRows.map((carrier) => {
    const state = webhookState(tenantId, carrier.carrier);
    return { carrier: carrier.carrier, status: state.status, last_event_at: state.last_event_at };
  });

  const deliveredRate = totalShipments ? Math.round((delivered / totalShipments) * 100) : null;

  return {
    totalShipments,
    byStatus,
    openShipments,
    delivered,
    refused,
    attempts,
    shipmentsWithAttempts,
    attemptsPerShipment: shipmentsWithAttempts ? Math.round((attempts / shipmentsWithAttempts) * 10) / 10 : 0,
    deliveredRate,
    cod: { expected: Number(cod.expected) || 0, collected: Number(cod.collected) || 0 },
    partial: {
      count: Number(partial.c) || 0,
      paid: Number(partial.paid) || 0,
      remaining: Number(partial.remaining) || 0
    },
    statements: {
      count: Number(statements.c) || 0,
      due: Number(statements.due) || 0,
      transferred: Number(statements.transferred) || 0,
      difference: Number(statements.difference) || 0,
      outstanding: Number(statements.outstanding) || 0
    },
    returns: {
      count: Number(returns.c) || 0,
      open: Number(returns.open_count) || 0,
      refunded: Number(returns.refunded_count) || 0,
      refundedAmount: Number(returns.refunded_amount) || 0
    },
    carriers: carrierRows,
    webhooks
  };
}

module.exports = { shippingDashboard };
