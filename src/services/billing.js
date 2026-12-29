'use strict';
/**
 * Billing, manual payments, plan changes and trial-abuse prevention (Phase 3).
 *
 * Honest scope: there is no online payment provider. A customer declares a bank
 * transfer or cash payment; only an authorised platform user (Founder or
 * accountant) can confirm it, and only a confirmed payment activates a paid
 * subscription. A screenshot never activates anything.
 */
const db = require('../db');
const security = require('../core/security');
const settings = require('./settings');
const plans = require('./plans');
const notifications = require('./notifications');
const subscriptions = require('./subscriptions');

const DAY = 86400_000;

function nextInvoiceNumber(now = new Date()) {
  const year = now.getUTCFullYear();
  const count = db.get("SELECT count(*) AS c FROM platform_invoices WHERE number LIKE ?", [`ZINV-${year}-%`]).c;
  return `ZINV-${year}-${String(count + 1).padStart(4, '0')}`;
}

// ── Invoices ───────────────────────────────────────────────────────────────
function createInvoice({ tenantId, subscriptionId = null, planId = null, kind = 'subscription', billingCycle = 'monthly', items = [], discount = 0, notes = null, dueInDays = 7, createdBy = null }) {
  const now = new Date();
  const subtotal = items.reduce((sum, item) => sum + Math.round(Number(item.amount) || 0), 0);
  const total = Math.max(0, subtotal - Math.round(Number(discount) || 0));
  const id = security.randomId('inv');
  const number = nextInvoiceNumber(now);
  db.tx(() => {
    db.run(
      `INSERT INTO platform_invoices (id, number, tenant_id, subscription_id, plan_id, kind, billing_cycle, currency, subtotal, discount, total, status, issued_at, due_at, notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'EGP', ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?)`,
      [
        id,
        number,
        tenantId,
        subscriptionId,
        planId,
        kind,
        billingCycle,
        subtotal,
        Math.round(Number(discount) || 0),
        total,
        now.toISOString(),
        new Date(now.getTime() + dueInDays * DAY).toISOString(),
        notes,
        createdBy,
        now.toISOString(),
        now.toISOString()
      ]
    );
    items.forEach((item, index) => {
      db.run('INSERT INTO invoice_items (id, invoice_id, description, quantity, unit_amount, amount, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)', [
        security.randomId('itm'),
        id,
        String(item.description || ''),
        Number(item.quantity || 1),
        Math.round(Number(item.unit_amount) || 0),
        Math.round(Number(item.amount) || 0),
        index
      ]);
    });
  });
  return getInvoice(id);
}

function getInvoice(id) {
  const invoice = db.get(
    `SELECT i.*, t.name AS tenant_name, t.slug AS tenant_slug, p.code AS plan_code, p.name_ar AS plan_name_ar, p.name_en AS plan_name_en
       FROM platform_invoices i
       LEFT JOIN tenants t ON t.id = i.tenant_id
       LEFT JOIN plans p ON p.id = i.plan_id
      WHERE i.id = ?`,
    [id]
  );
  if (!invoice) return null;
  invoice.items = db.all('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY sort_order', [id]);
  invoice.payments = db.all('SELECT * FROM payments WHERE invoice_id = ? ORDER BY created_at DESC', [id]);
  return invoice;
}

function listInvoices({ status = 'all', tenantId = null, q = '', from = '', to = '', page = 1, perPage = 20 } = {}) {
  const params = [];
  let where = 'WHERE 1=1';
  if (status && status !== 'all') {
    where += ' AND i.status = ?';
    params.push(status);
  }
  if (tenantId) {
    where += ' AND i.tenant_id = ?';
    params.push(tenantId);
  }
  if (from) {
    where += ' AND i.created_at >= ?';
    params.push(`${from}T00:00:00.000Z`);
  }
  if (to) {
    where += ' AND i.created_at <= ?';
    params.push(`${to}T23:59:59.999Z`);
  }
  if (q) {
    where += ' AND (i.number LIKE ? OR t.name LIKE ?)';
    params.push(`%${q}%`, `%${q}%`);
  }
  const base = `FROM platform_invoices i LEFT JOIN tenants t ON t.id = i.tenant_id ${where}`;
  const total = db.get(`SELECT count(*) AS c ${base}`, params).c;
  const rows = db.all(
    `SELECT i.*, t.name AS tenant_name FROM platform_invoices i LEFT JOIN tenants t ON t.id = i.tenant_id ${where} ORDER BY i.created_at DESC LIMIT ? OFFSET ?`,
    [...params, perPage, (page - 1) * perPage]
  );
  return { rows, total, page, perPage, pages: Math.max(1, Math.ceil(total / perPage)) };
}

function voidInvoice({ id, actorId, note = null }) {
  const invoice = getInvoice(id);
  if (!invoice) throw new Error('Invoice not found');
  if (invoice.status === 'paid') throw new Error('A paid invoice cannot be voided');
  db.run("UPDATE platform_invoices SET status = 'void', notes = ?, updated_at = ? WHERE id = ?", [note, new Date().toISOString(), id]);
  return getInvoice(id);
}

// ── Payments ───────────────────────────────────────────────────────────────
function declarePayment({ invoiceId, tenantId, method = 'manual_bank_transfer', reference = '', amount = null, declaredBy = null, note = null }) {
  const invoice = getInvoice(invoiceId);
  if (!invoice) throw new Error('Invoice not found');
  if (invoice.tenant_id !== tenantId) throw new Error('Invoice does not belong to this tenant');
  if (!['open', 'draft'].includes(invoice.status)) throw new Error('Invoice is not payable');
  const value = amount === null || amount === undefined || amount === '' ? invoice.total : Math.round(Number(amount));
  if (!Number.isFinite(value) || value <= 0) throw new Error('Amount must be positive');
  const now = new Date().toISOString();
  const id = security.randomId('pay');
  db.run(
    `INSERT INTO payments (id, invoice_id, tenant_id, method, reference, amount, currency, status, declared_by, declared_at, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
    [id, invoiceId, tenantId, method, String(reference || '').slice(0, 120), value, invoice.currency, declaredBy, now, note, now, now]
  );
  return db.get('SELECT * FROM payments WHERE id = ?', [id]);
}

function listPayments({ status = 'all', tenantId = null, from = '', to = '', page = 1, perPage = 20 } = {}) {
  const params = [];
  let where = 'WHERE 1=1';
  if (status && status !== 'all') {
    where += ' AND p.status = ?';
    params.push(status);
  }
  if (tenantId) {
    where += ' AND p.tenant_id = ?';
    params.push(tenantId);
  }
  if (from) {
    where += ' AND p.created_at >= ?';
    params.push(`${from}T00:00:00.000Z`);
  }
  if (to) {
    where += ' AND p.created_at <= ?';
    params.push(`${to}T23:59:59.999Z`);
  }
  const base = `FROM payments p JOIN platform_invoices i ON i.id = p.invoice_id LEFT JOIN tenants t ON t.id = p.tenant_id ${where}`;
  const total = db.get(`SELECT count(*) AS c ${base}`, params).c;
  const rows = db.all(
    `SELECT p.*, i.number AS invoice_number, t.name AS tenant_name ${base} ORDER BY p.created_at DESC LIMIT ? OFFSET ?`,
    [...params, perPage, (page - 1) * perPage]
  );
  return { rows, total, page, perPage, pages: Math.max(1, Math.ceil(total / perPage)) };
}

/**
 * Confirm a declared payment. Only a platform user holding
 * control.billing.manage can do this. Confirmation is what activates a paid
 * subscription — never a customer's claim or a screenshot.
 */
function confirmPayment({ paymentId, actorId, actorLabel, note = null }) {
  const payment = db.get('SELECT * FROM payments WHERE id = ?', [paymentId]);
  if (!payment) throw new Error('Payment not found');
  if (payment.status !== 'pending') throw new Error('Payment is not pending');
  const invoice = getInvoice(payment.invoice_id);
  if (!invoice) throw new Error('Invoice not found');
  const now = new Date().toISOString();
  const tenant = db.get('SELECT * FROM tenants WHERE id = ?', [payment.tenant_id]);

  db.tx(() => {
    db.run(
      "UPDATE payments SET status = 'confirmed', confirmed_by = ?, confirmed_at = ?, note = COALESCE(?, note), updated_at = ? WHERE id = ?",
      [actorId, now, note, now, paymentId]
    );
    const confirmedTotal = db
      .get("SELECT coalesce(sum(amount),0) AS s FROM payments WHERE invoice_id = ? AND status = 'confirmed'", [invoice.id]).s;
    if (confirmedTotal >= invoice.total) {
      db.run("UPDATE platform_invoices SET status = 'paid', paid_at = ?, updated_at = ? WHERE id = ?", [now, now, invoice.id]);
    }
    activateForInvoice(invoice, now, actorId);
  });

  notifications.notify({
    userId: tenant ? tenant.owner_user_id : null,
    tenantId: payment.tenant_id,
    templateKey: 'payment.received',
    locale: 'ar',
    vars: { total: payment.amount }
  });
  return { payment: db.get('SELECT * FROM payments WHERE id = ?', [paymentId]), invoice: getInvoice(invoice.id) };
}

/** Turn a paid invoice into an active subscription (or apply a plan change). */
function activateForInvoice(invoice, nowIso, actorId) {
  if (invoice.kind === 'upgrade' && invoice.subscription_id) {
    const change = db.get("SELECT * FROM plan_changes WHERE invoice_id = ? AND status = 'awaiting_payment'", [invoice.id]);
    if (change) applyPlanChange({ changeId: change.id, actorId, nowIso });
    return;
  }
  const sub = invoice.subscription_id
    ? db.get('SELECT * FROM subscriptions WHERE id = ?', [invoice.subscription_id])
    : subscriptions.currentForTenant(invoice.tenant_id);
  if (!sub) return;
  const plan = plans.getById(invoice.plan_id) || plans.getById(sub.plan_id);
  const months = invoice.billing_cycle === 'annual' ? 12 : 1;
  const periodEnd = new Date(new Date(nowIso).getTime() + months * 30 * DAY).toISOString();
  const wasStatus = sub.status;
  db.run(
    "UPDATE subscriptions SET status = 'active', plan_id = ?, billing_cycle = ?, price_amount = ?, current_period_end = ?, started_at = COALESCE(started_at, ?), updated_at = ? WHERE id = ?",
    [plan.id, invoice.billing_cycle, invoice.total, periodEnd, nowIso, nowIso, sub.id]
  );
  subscriptions.recordEvent({
    subscriptionId: sub.id,
    tenantId: sub.tenant_id,
    event: wasStatus === 'trial' ? 'trial.converted' : 'subscription.activated',
    fromStatus: wasStatus,
    toStatus: 'active',
    actorId,
    note: `payment confirmed for invoice ${invoice.number}`,
    meta: { invoice: invoice.number, plan: plan.code, period_end: periodEnd }
  });
}

function rejectPayment({ paymentId, actorId, reason }) {
  const payment = db.get('SELECT * FROM payments WHERE id = ?', [paymentId]);
  if (!payment) throw new Error('Payment not found');
  if (payment.status !== 'pending') throw new Error('Payment is not pending');
  db.run(
    "UPDATE payments SET status = 'rejected', confirmed_by = ?, confirmed_at = ?, rejection_reason = ?, updated_at = ? WHERE id = ?",
    [actorId, new Date().toISOString(), String(reason || '').slice(0, 300), new Date().toISOString(), paymentId]
  );
  const tenant = db.get('SELECT * FROM tenants WHERE id = ?', [payment.tenant_id]);
  notifications.notify({
    userId: tenant ? tenant.owner_user_id : null,
    tenantId: payment.tenant_id,
    templateKey: 'payment.rejected',
    locale: 'ar',
    vars: { total: payment.amount, reason: reason || '' }
  });
  return db.get('SELECT * FROM payments WHERE id = ?', [paymentId]);
}

// ── Plan changes with proration ────────────────────────────────────────────
function proration({ subscription, fromPlan, toPlan, billingCycle }) {
  const now = Date.now();
  const periodEnd = subscription.current_period_end ? new Date(subscription.current_period_end).getTime() : now + 30 * DAY;
  const remainingDays = Math.max(0, Math.ceil((periodEnd - now) / DAY));
  const totalDays = billingCycle === 'annual' ? 360 : 30;
  const fromPrice = billingCycle === 'annual' ? fromPlan.price_annual : fromPlan.price_monthly;
  const toPrice = billingCycle === 'annual' ? toPlan.price_annual : toPlan.price_monthly;
  const credit = Math.round((fromPrice * remainingDays) / totalDays);
  const amountDue = Math.max(0, toPrice - credit);
  return { remainingDays, totalDays, credit, amountDue, fromPrice, toPrice };
}

function requestPlanChange({ tenantId, toPlanCode, actorId = null, note = null, requestedBy = null }) {
  const sub = subscriptions.currentForTenant(tenantId);
  if (!sub) throw new Error('No subscription on this account');
  const toPlan = plans.getByCode(toPlanCode);
  if (!toPlan) throw new Error('Unknown plan');
  if (toPlan.id === sub.plan_id) throw new Error('The account is already on this plan');
  const fromPlan = plans.getById(sub.plan_id);
  const cycle = sub.billing_cycle === 'annual' ? 'annual' : 'monthly';
  const quote = proration({ subscription: sub, fromPlan, toPlan, billingCycle: cycle });
  const kind = quote.toPrice > quote.fromPrice ? 'upgrade' : 'downgrade';
  const id = security.randomId('chg');
  const now = new Date().toISOString();

  if (kind === 'downgrade') {
    db.run(
      `INSERT INTO plan_changes (id, tenant_id, subscription_id, from_plan_id, to_plan_id, kind, status, effective_at, proration_credit, amount_due, note, requested_by, created_at)
       VALUES (?, ?, ?, ?, ?, 'downgrade', 'scheduled', ?, 0, 0, ?, ?, ?)`,
      [id, tenantId, sub.id, fromPlan.id, toPlan.id, sub.current_period_end || null, note, requestedBy || actorId, now]
    );
    notifications.notify({
      userId: null,
      tenantId,
      templateKey: 'plan_change.scheduled',
      locale: 'ar',
      vars: {}
    });
    return { change: db.get('SELECT * FROM plan_changes WHERE id = ?', [id]), quote, invoice: null };
  }

  const invoice = createInvoice({
    tenantId,
    subscriptionId: sub.id,
    planId: toPlan.id,
    kind: 'upgrade',
    billingCycle: cycle,
    items: [
      {
        description: `ترقية إلى ${toPlan.name_ar} (${cycle === 'annual' ? 'سنوي' : 'شهري'}) — خصم الفترة المتبقية ${quote.remainingDays} يوم`,
        quantity: 1,
        unit_amount: quote.toPrice,
        amount: quote.amountDue
      }
    ],
    notes: note,
    createdBy: actorId
  });
  db.run(
    `INSERT INTO plan_changes (id, tenant_id, subscription_id, from_plan_id, to_plan_id, kind, status, proration_credit, amount_due, invoice_id, note, requested_by, created_at)
     VALUES (?, ?, ?, ?, ?, 'upgrade', 'awaiting_payment', ?, ?, ?, ?, ?, ?)`,
    [id, tenantId, sub.id, fromPlan.id, toPlan.id, quote.credit, quote.amountDue, invoice.id, note, requestedBy || actorId, now]
  );
  notifications.notify({
    userId: null,
    tenantId,
    templateKey: 'invoice.issued',
    locale: 'ar',
    vars: { total: invoice.total, number: invoice.number, company: '' }
  });
  return { change: db.get('SELECT * FROM plan_changes WHERE id = ?', [id]), quote, invoice };
}

function applyPlanChange({ changeId, actorId = null, nowIso = new Date().toISOString() }) {
  const change = db.get('SELECT * FROM plan_changes WHERE id = ?', [changeId]);
  if (!change) throw new Error('Plan change not found');
  if (!['awaiting_payment', 'scheduled', 'requested'].includes(change.status)) throw new Error('Plan change cannot be applied');
  const sub = db.get('SELECT * FROM subscriptions WHERE id = ?', [change.subscription_id]);
  const toPlan = plans.getById(change.to_plan_id);
  const cycle = sub.billing_cycle === 'annual' ? 'annual' : 'monthly';
  const months = cycle === 'annual' ? 12 : 1;
  const periodEnd = new Date(new Date(nowIso).getTime() + months * 30 * DAY).toISOString();
  db.tx(() => {
    db.run("UPDATE subscriptions SET plan_id = ?, price_amount = ?, status = 'active', current_period_end = ?, updated_at = ? WHERE id = ?", [
      toPlan.id,
      cycle === 'annual' ? toPlan.price_annual : toPlan.price_monthly,
      periodEnd,
      nowIso,
      sub.id
    ]);
    db.run("UPDATE plan_changes SET status = 'applied', applied_at = ? WHERE id = ?", [nowIso, changeId]);
    // The modules move with the plan, by the same table every other grant reads:
    // the new tier's systems open now and the ones it does not carry are
    // suspended, never deleted, so the menu and the route guards follow.
    const keep = subscriptions.modulesForPlan(toPlan);
    const modulesService = require('./modules');
    for (const module of modulesService.MODULES) {
      modulesService.setModule(change.tenant_id, module, keep.includes(module) ? 'active' : 'suspended', toPlan.code);
    }
    subscriptions.recordEvent({
      subscriptionId: sub.id,
      tenantId: change.tenant_id,
      event: change.kind === 'downgrade' ? 'plan.downgraded' : 'plan.upgraded',
      fromStatus: sub.status,
      toStatus: 'active',
      actorId,
      meta: { to_plan: toPlan.code, period_end: periodEnd }
    });
  });
  return db.get('SELECT * FROM plan_changes WHERE id = ?', [changeId]);
}

/**
 * A merchant asking to move plan. Nothing is charged and nothing moves: the
 * request is a row the Founder reads in Control and answers. The subscription
 * only changes when the Founder applies it, so a tenant never moves himself.
 */
function requestChangeByTenant({ tenantId, toPlanCode, requestedBy = null, note = null }) {
  const sub = subscriptions.currentForTenant(tenantId);
  if (!sub) throw new Error('No subscription on this account');
  const toPlan = plans.getByCode(toPlanCode);
  if (!toPlan) throw new Error('Unknown plan');
  if (toPlan.id === sub.plan_id) throw new Error('The account is already on this plan');
  const open = db.get(
    "SELECT id FROM plan_changes WHERE tenant_id = ? AND to_plan_id = ? AND status = 'requested'",
    [tenantId, toPlan.id]
  );
  if (open) throw new Error('A request for this plan is already open');
  const fromPlan = plans.getById(sub.plan_id);
  const kind = (toPlan.price_monthly || 0) >= ((fromPlan && fromPlan.price_monthly) || 0) ? 'upgrade' : 'downgrade';
  const id = security.randomId('chg');
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO plan_changes (id, tenant_id, subscription_id, from_plan_id, to_plan_id, kind, status, amount_due, note, requested_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'requested', 0, ?, ?, ?)`,
    [id, tenantId, sub.id, fromPlan ? fromPlan.id : null, toPlan.id, kind, note, requestedBy, now]
  );
  return db.get('SELECT * FROM plan_changes WHERE id = ?', [id]);
}

/** The requests the Founder has not answered yet, oldest first. */
function listOpenRequests({ tenantId = null, limit = 100 } = {}) {
  const params = [];
  let where = "c.status = 'requested'";
  if (tenantId) {
    where += ' AND c.tenant_id = ?';
    params.push(tenantId);
  }
  return db.all(
    `SELECT c.*, t.name AS tenant_name, pf.code AS from_code, pf.name_ar AS from_name_ar,
            pt.code AS to_code, pt.name_ar AS to_name_ar, u.full_name AS requested_by_name
       FROM plan_changes c
       LEFT JOIN tenants t ON t.id = c.tenant_id
       LEFT JOIN plans pf ON pf.id = c.from_plan_id
       LEFT JOIN plans pt ON pt.id = c.to_plan_id
       LEFT JOIN users u ON u.id = c.requested_by
      WHERE ${where} ORDER BY c.created_at ASC LIMIT ?`,
    [...params, limit]
  );
}

/** Turning a request down moves nothing; it only closes the row. */
function rejectPlanChange({ changeId, actorId = null, note = null }) {
  const change = db.get('SELECT * FROM plan_changes WHERE id = ?', [changeId]);
  if (!change) throw new Error('Plan change not found');
  if (change.status !== 'requested') throw new Error('Only a request can be rejected');
  db.run("UPDATE plan_changes SET status = 'rejected', note = COALESCE(?, note) WHERE id = ?", [note || null, changeId]);
  try {
    notifications.notify({ userId: null, tenantId: change.tenant_id, templateKey: 'plan_change.rejected', locale: 'ar', vars: {} });
  } catch (err) {
    // A missing notice must not undo the decision the Founder just made.
  }
  return db.get('SELECT * FROM plan_changes WHERE id = ?', [changeId]);
}

function listPlanChanges(tenantId) {
  return db.all(
    `SELECT c.*, pf.code AS from_code, pf.name_ar AS from_name_ar, pt.code AS to_code, pt.name_ar AS to_name_ar
       FROM plan_changes c
       LEFT JOIN plans pf ON pf.id = c.from_plan_id
       LEFT JOIN plans pt ON pt.id = c.to_plan_id
      WHERE c.tenant_id = ? ORDER BY c.created_at DESC`,
    [tenantId]
  );
}

/** Downgrades whose period has ended are applied by the reconcile job. */
function reconcilePlanChanges(now = new Date()) {
  const due = db.all(
    "SELECT * FROM plan_changes WHERE status = 'scheduled' AND effective_at IS NOT NULL AND effective_at <= ?",
    [now.toISOString()]
  );
  for (const change of due) applyPlanChange({ changeId: change.id, nowIso: now.toISOString() });
  return due.length;
}

// ── Trial-abuse prevention ─────────────────────────────────────────────────
function emailDomain(email) {
  const parts = String(email || '').toLowerCase().split('@');
  return parts.length === 2 ? parts[1] : null;
}

/** Has this phone number or email domain already used a trial? */
function trialUsed({ phone, email }) {
  const domain = emailDomain(email);
  const byPhone = phone ? db.get('SELECT * FROM trial_claims WHERE phone = ? LIMIT 1', [phone]) : null;
  const byDomain = domain ? db.get('SELECT * FROM trial_claims WHERE email_domain = ? LIMIT 1', [domain]) : null;
  return { used: !!(byPhone || byDomain), reason: byPhone ? 'phone' : byDomain ? 'domain' : null, domain };
}

function recordTrialClaim({ tenantId, phone, email, source = 'registration' }) {
  db.run('INSERT INTO trial_claims (id, tenant_id, phone, email_domain, claimed_at, source) VALUES (?, ?, ?, ?, ?, ?)', [
    security.randomId('tcl'),
    tenantId,
    phone || null,
    emailDomain(email),
    new Date().toISOString(),
    source
  ]);
}

module.exports = {
  createInvoice,
  getInvoice,
  listInvoices,
  voidInvoice,
  declarePayment,
  listPayments,
  confirmPayment,
  rejectPayment,
  proration,
  requestPlanChange,
  applyPlanChange,
  listPlanChanges,
  requestChangeByTenant,
  listOpenRequests,
  rejectPlanChange,
  reconcilePlanChanges,
  trialUsed,
  recordTrialClaim,
  emailDomain
};
