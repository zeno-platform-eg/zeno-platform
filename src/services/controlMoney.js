'use strict';
/**
 * The platform's money, aggregated. Every figure is a SQL sum over the rows the
 * billing service already writes: confirmed payments for what came in, open
 * invoices for what is due. Nothing here is typed by hand or estimated.
 */
const db = require('../db');
const modulesService = require('./modules');

function plusDays(iso, days) {
  return new Date(new Date(iso).getTime() + days * 86400000).toISOString();
}

function summary(now = new Date()) {
  const iso = now.toISOString();
  const monthStart = `${iso.slice(0, 7)}-01T00:00:00.000Z`;
  const yearStart = `${iso.slice(0, 4)}-01-01T00:00:00.000Z`;
  const num = (row) => Number((row && (row.total ?? row.t)) || 0);
  const collectedMonth = db.get("SELECT COALESCE(SUM(amount), 0) AS t, COUNT(*) AS n FROM payments WHERE status = 'confirmed' AND confirmed_at >= ?", [monthStart]);
  const collectedYear = db.get("SELECT COALESCE(SUM(amount), 0) AS t, COUNT(*) AS n FROM payments WHERE status = 'confirmed' AND confirmed_at >= ?", [yearStart]);
  const collectedAll = db.get("SELECT COALESCE(SUM(amount), 0) AS t, COUNT(*) AS n FROM payments WHERE status = 'confirmed'");
  const pending = db.get("SELECT COALESCE(SUM(amount), 0) AS t, COUNT(*) AS n FROM payments WHERE status = 'pending'");
  const openAll = db.get("SELECT COALESCE(SUM(total), 0) AS t, COUNT(*) AS n FROM platform_invoices WHERE status = 'open'");
  const overdue = db.get("SELECT COALESCE(SUM(total), 0) AS t, COUNT(*) AS n FROM platform_invoices WHERE status = 'open' AND due_at < ?", [iso]);
  const dueSoon = db.get("SELECT COALESCE(SUM(total), 0) AS t, COUNT(*) AS n FROM platform_invoices WHERE status = 'open' AND due_at >= ? AND due_at < ?", [iso, plusDays(iso, 7)]);
  return {
    currency: 'EGP',
    asOf: iso,
    monthStart,
    collected: { month: num(collectedMonth), year: num(collectedYear), all: num(collectedAll), monthCount: Number(collectedMonth.n), allCount: Number(collectedAll.n) },
    pending: { amount: num(pending), count: Number(pending.n) },
    open: { amount: num(openAll), count: Number(openAll.n) },
    overdue: { amount: num(overdue), count: Number(overdue.n) },
    dueSoon: { amount: num(dueSoon), count: Number(dueSoon.n) }
  };
}

function dueList(limit = 200) {
  return db.all(
    `SELECT i.id, i.number, i.total, i.currency, i.status, i.due_at, i.issued_at, t.name AS tenant_name,
            pl.name_ar AS plan_name_ar, pl.name_en AS plan_name_en,
            (SELECT COALESCE(SUM(p.amount), 0) FROM payments p WHERE p.invoice_id = i.id AND p.status = 'confirmed') AS paid
       FROM platform_invoices i
       JOIN tenants t ON t.id = i.tenant_id
       LEFT JOIN plans pl ON pl.id = i.plan_id
      WHERE i.status = 'open'
      ORDER BY i.due_at ASC
      LIMIT ?`,
    [limit]
  ).map((row) => ({ ...row, balance: Number(row.total) - Number(row.paid || 0) }));
}

/** Who is subscribed to each system, counted from the tenants' own module rows. */
function systemCounts() {
  const rows = db.all('SELECT module, status, COUNT(*) AS n FROM tenant_modules GROUP BY module, status');
  const out = {};
  for (const module of modulesService.MODULES) out[module] = { active: 0, suspended: 0, total: 0 };
  for (const row of rows) {
    if (!out[row.module]) out[row.module] = { active: 0, suspended: 0, total: 0 };
    out[row.module][row.status === 'active' ? 'active' : 'suspended'] += Number(row.n);
    out[row.module].total += Number(row.n);
  }
  return out;
}

module.exports = { summary, dueList, systemCounts };
