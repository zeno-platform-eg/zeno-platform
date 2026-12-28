'use strict';
/**
 * The platform's shipping centre: every carrier, every merchant, read-only.
 *
 * This is the Founder's view, so it reads across tenants — but it never edits a
 * merchant's records. It answers: which carriers are connected and healthy,
 * which webhooks are failing, how much is moving, what is stuck, what is owed,
 * and how each carrier actually performs.
 */
const db = require('../db');
const { REASONS } = require('./returns');

/** The same Arabic labels the merchant screens use, so a code never leaks. */
function reasonLabel(code, locale = 'ar') {
  const entry = REASONS[code];
  if (!entry) return code;
  return locale === 'en' ? entry.en : entry.ar;
}

function num(value) {
  return Number(value) || 0;
}

function carriers() {
  const connections = db.all(
    `SELECT c.*, t.name AS tenant_name FROM carrier_connections c JOIN tenants t ON t.id = c.tenant_id ORDER BY c.carrier, t.name`
  );
  const hooks = db.all('SELECT * FROM carrier_webhooks ORDER BY carrier');
  return connections.map((row) => {
    const hook = hooks.find((entry) => entry.tenant_id === row.tenant_id && entry.carrier === row.carrier) || null;
    return {
      carrier: row.carrier,
      tenant_id: row.tenant_id,
      tenant_name: row.tenant_name,
      status: row.status,
      environment: row.environment,
      last_tested_at: row.last_tested_at,
      last_error: row.last_error,
      webhook_status: hook ? hook.status : 'none',
      webhook_last_event: hook ? hook.last_event_at : null,
      webhook_last_error: hook ? hook.last_error : null
    };
  });
}

function volumes() {
  return db.all(
    `SELECT s.carrier_code AS carrier, s.status, count(*) AS shipments, coalesce(sum(s.cod_amount), 0) AS cod
       FROM shipments s WHERE s.carrier_code IS NOT NULL
      GROUP BY s.carrier_code, s.status ORDER BY s.carrier_code, s.status`
  ).map((row) => ({ carrier: row.carrier, status: row.status, shipments: num(row.shipments), cod: num(row.cod) }));
}

/** A shipment that has not reached a final state after this many days is stuck. */
function stuck(days = 7) {
  const cutoff = new Date(Date.now() - days * 24 * 3600 * 1000).toISOString();
  return db.all(
    `SELECT s.id, s.carrier_code, s.tracking_number, s.status, s.created_at, s.attempt_count, o.number AS order_number, t.name AS tenant_name
       FROM shipments s JOIN orders o ON o.id = s.order_id JOIN tenants t ON t.id = s.tenant_id
      WHERE s.status IN ('pending', 'out_for_delivery', 'postponed') AND s.created_at <= ?
      ORDER BY s.created_at LIMIT 100`,
    [cutoff]
  );
}

function settlementWatch() {
  const rows = db.all(
    `SELECT st.carrier, t.name AS tenant_name, st.number, st.status, st.net_due, st.transferred_amount, st.difference, st.created_at
       FROM carrier_settlements st JOIN tenants t ON t.id = st.tenant_id
      WHERE st.status IN ('open', 'transferred') ORDER BY st.created_at`
  );
  return {
    rows,
    open_count: rows.filter((row) => row.status === 'open').length,
    outstanding: rows.filter((row) => row.status === 'open').reduce((sum, row) => sum + num(row.net_due), 0),
    differences: rows.reduce((sum, row) => sum + num(row.difference), 0)
  };
}

/**
 * Carrier performance, from the events ZENO actually recorded: how many parcels,
 * how many delivered, how long delivery took, and why the failed ones failed.
 */
function carrierPerformance() {
  const totals = db.all(
    `SELECT carrier_code AS carrier, status, count(*) AS c FROM shipments WHERE carrier_code IS NOT NULL GROUP BY carrier_code, status`
  );
  const carriersSeen = [...new Set(totals.map((row) => row.carrier))];
  const deliveryTimes = db.all(
    `SELECT carrier_code AS carrier,
            avg((julianday(status_at) - julianday(created_at)) * 24) AS hours
       FROM shipments
      WHERE carrier_code IS NOT NULL AND status = 'delivered' AND status_at IS NOT NULL
      GROUP BY carrier_code`
  );
  const reasons = db.all(
    `SELECT s.carrier_code AS carrier, a.reason_code, count(*) AS c
       FROM delivery_attempts a JOIN shipments s ON s.id = a.shipment_id
      GROUP BY s.carrier_code, a.reason_code ORDER BY c DESC`
  );
  return carriersSeen.map((carrier) => {
    const rows = totals.filter((row) => row.carrier === carrier);
    const delivered = num((rows.find((row) => row.status === 'delivered') || {}).c);
    const refused = num((rows.find((row) => row.status === 'refused') || {}).c);
    const total = rows.reduce((sum, row) => sum + num(row.c), 0);
    const time = deliveryTimes.find((row) => row.carrier === carrier);
    return {
      carrier,
      shipments: total,
      delivered,
      refused,
      success_rate: total ? Math.round((delivered / total) * 100) : null,
      failure_rate: total ? Math.round((refused / total) * 100) : null,
      avg_delivery_hours: time && time.hours !== null ? Math.round(num(time.hours) * 10) / 10 : null,
      failure_reasons: reasons
        .filter((row) => row.carrier === carrier)
        .map((row) => ({ reason: row.reason_code, label: reasonLabel(row.reason_code), label_en: reasonLabel(row.reason_code, 'en'), count: num(row.c) }))
    };
  });
}

function costByZone() {
  return db.all(
    `SELECT o.city, s.carrier_code AS carrier, count(*) AS shipments,
            coalesce(avg(s.cost), 0) AS avg_cost, coalesce(sum(s.cost), 0) AS total_cost
       FROM shipments s JOIN orders o ON o.id = s.order_id
      WHERE s.carrier_code IS NOT NULL
      GROUP BY o.city, s.carrier_code ORDER BY shipments DESC`
  ).map((row) => ({
    city: row.city || '—',
    carrier: row.carrier,
    shipments: num(row.shipments),
    avg_cost: Math.round(num(row.avg_cost)),
    total_cost: num(row.total_cost)
  }));
}

function returnsAndCod() {
  const returns = db.get(
    `SELECT count(*) AS c, coalesce(sum(refund_amount), 0) AS refunded,
            coalesce(sum(CASE WHEN status IN ('requested','in_transit','received') THEN 1 ELSE 0 END), 0) AS open_count
       FROM order_returns`
  );
  const cod = db.get(
    `SELECT coalesce(sum(cod_amount), 0) AS expected,
            coalesce(sum(coalesce(cod_collected, CASE WHEN status = 'delivered' THEN cod_amount ELSE 0 END)), 0) AS collected
       FROM shipments WHERE carrier_code IS NOT NULL`
  );
  return {
    returns: { count: num(returns.c), open: num(returns.open_count), refunded: num(returns.refunded) },
    cod: { expected: num(cod.expected), collected: num(cod.collected), gap: num(cod.expected) - num(cod.collected) }
  };
}

function overview() {
  const watch = settlementWatch();
  const money = returnsAndCod();
  return {
    carriers: carriers(),
    volumes: volumes(),
    stuck: stuck(),
    settlements: watch,
    performance: carrierPerformance(),
    costByZone: costByZone(),
    returns: money.returns,
    cod: money.cod
  };
}

const REPORTS = {
  performance: {
    title: 'carrier-performance',
    header: ['carrier', 'shipments', 'delivered', 'refused', 'success_rate', 'failure_rate', 'avg_delivery_hours'],
    rows: () => carrierPerformance().map((row) => [row.carrier, row.shipments, row.delivered, row.refused, row.success_rate, row.failure_rate, row.avg_delivery_hours])
  },
  reasons: {
    title: 'failure-reasons',
    header: ['carrier', 'reason_ar', 'reason_en', 'reason_code', 'count'],
    rows: () => carrierPerformance().flatMap((row) => row.failure_reasons.map((reason) => [row.carrier, reason.label, reason.label_en, reason.reason, reason.count]))
  },
  zones: {
    title: 'cost-by-zone',
    header: ['city', 'carrier', 'shipments', 'avg_cost', 'total_cost'],
    rows: () => costByZone().map((row) => [row.city, row.carrier, row.shipments, row.avg_cost, row.total_cost])
  },
  stuck: {
    title: 'late-shipments',
    header: ['tenant', 'carrier', 'tracking', 'order', 'status', 'attempts', 'created_at'],
    rows: () => stuck().map((row) => [row.tenant_name, row.carrier_code, row.tracking_number, row.order_number, row.status, row.attempt_count, row.created_at])
  },
  settlements: {
    title: 'settlements',
    header: ['tenant', 'carrier', 'statement', 'status', 'net_due', 'transferred', 'difference', 'created_at'],
    rows: () => settlementWatch().rows.map((row) => [row.tenant_name, row.carrier, row.number, row.status, row.net_due, row.transferred_amount, row.difference, row.created_at])
  },
  connections: {
    title: 'carrier-connections',
    header: ['carrier', 'tenant', 'status', 'environment', 'last_tested_at', 'webhook_status'],
    rows: () => carriers().map((row) => [row.carrier, row.tenant_name, row.status, row.environment, row.last_tested_at || '', row.webhook_status])
  },
  returns: {
    title: 'returns',
    header: ['tenant', 'return', 'order', 'status', 'refund_amount', 'created_at'],
    rows: () =>
      db.all(
        `SELECT r.number, r.status, r.refund_amount, r.created_at, o.number AS order_number, t.name AS tenant_name
           FROM order_returns r JOIN orders o ON o.id = r.order_id JOIN tenants t ON t.id = r.tenant_id ORDER BY r.created_at`
      ).map((row) => [row.tenant_name, row.number, row.order_number, row.status, row.refund_amount, row.created_at])
  },
  cod: {
    title: 'cod-due',
    header: ['tenant', 'carrier', 'tracking', 'order', 'expected', 'collected', 'status'],
    rows: () =>
      db.all(
        `SELECT t.name AS tenant_name, s.carrier_code, s.tracking_number, o.number AS order_number, s.cod_amount, s.cod_collected, s.status
           FROM shipments s JOIN orders o ON o.id = s.order_id JOIN tenants t ON t.id = s.tenant_id
          WHERE s.carrier_code IS NOT NULL AND s.cod_amount > 0 ORDER BY s.created_at`
      ).map((row) => [row.tenant_name, row.carrier_code, row.tracking_number, row.order_number, row.cod_amount, row.cod_collected, row.status])
  }
};

function reportCsv(name) {
  const report = REPORTS[name];
  if (!report) return null;
  const rows = report.rows();
  return [report.header, ...rows]
    .map((row) => row.map((cell) => (cell === null || cell === undefined ? '' : String(cell).replace(/[",\n]/g, ' '))).join(','))
    .join('\n');
}

module.exports = { overview, REPORTS, reportCsv, carrierPerformance, costByZone, stuck, settlementWatch };
