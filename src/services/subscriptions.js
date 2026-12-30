'use strict';
/**
 * Subscriptions and trials (§8, §20).
 *
 * A trial is never forced: it exists only because the Founder granted one, with
 * its own duration per tenant. Expiry is evaluated server-side against the
 * stored timestamps. Expiry never deletes tenant data and never charges anyone.
 */
const db = require('../db');
const security = require('../core/security');
const settings = require('./settings');
const notifications = require('./notifications');
const plans = require('./plans');

function currentForTenant(tenantId) {
  return db.get(
    `SELECT s.*, p.code AS plan_code, p.name_ar AS plan_name_ar, p.name_en AS plan_name_en, p.system AS plan_system
       FROM subscriptions s JOIN plans p ON p.id = s.plan_id
      WHERE s.tenant_id = ? ORDER BY s.created_at DESC LIMIT 1`,
    [tenantId]
  );
}

function eventsFor(tenantId, limit = 30) {
  return db.all(
    'SELECT * FROM subscription_events WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?',
    [tenantId, limit]
  );
}

function recordEvent({ subscriptionId, tenantId, event, fromStatus = null, toStatus = null, actorId = null, note = null, meta = null }) {
  db.run(
    `INSERT INTO subscription_events (id, subscription_id, tenant_id, event, from_status, to_status, actor_user_id, note, meta_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      security.randomId('subev'),
      subscriptionId,
      tenantId,
      event,
      fromStatus,
      toStatus,
      actorId,
      note,
      meta ? JSON.stringify(meta) : null,
      new Date().toISOString()
    ]
  );
}

/**
 * Create the first subscription for a tenant.
 * mode: 'trial' | 'active' | 'none'
 */
function createForTenant({ tenantId, plan, mode, trialDays, actorId = null, priceAmount = null, billingCycle = 'monthly', months = null }) {
  const now = new Date();
  const id = security.randomId('sub');
  let status = 'active';
  let trialStarted = null;
  let trialEnds = null;
  let startedAt = now.toISOString();
  let periodEnd = null;

  if (mode === 'trial') {
    status = 'trial';
    trialStarted = now.toISOString();
    trialEnds = new Date(now.getTime() + Number(trialDays) * 86400_000).toISOString();
  } else if (mode === 'none') {
    // Approved but unpaid: the account exists, features stay locked until a
    // payment is verified or the Founder activates it explicitly (§19, §29).
    status = 'pending';
    startedAt = null;
  } else if (mode === 'active') {
    // The Founder sets the length at approval: any number of months, or the
    // plan's own cycle when he leaves it alone.
    const count = months ? Math.max(1, Math.min(60, Number(months))) : billingCycle === 'annual' ? 12 : 1;
    periodEnd = new Date(now.getTime() + count * 30 * 86400_000).toISOString();
  }

  const price = priceAmount === null ? (billingCycle === 'annual' ? plan.price_annual : plan.price_monthly) : Number(priceAmount);

  db.run(
    `INSERT INTO subscriptions (id, tenant_id, plan_id, status, billing_cycle, price_amount, currency, is_custom_price,
       trial_started_at, trial_ends_at, started_at, current_period_end, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      tenantId,
      plan.id,
      status,
      mode === 'trial' ? 'none' : billingCycle,
      price,
      plan.currency,
      priceAmount !== null ? 1 : 0,
      trialStarted,
      trialEnds,
      startedAt,
      periodEnd,
      actorId,
      now.toISOString(),
      now.toISOString()
    ]
  );
  // The subscription carries entitlements with it: the plan's own code decides
  // which modules the tenant holds from this moment, through the same table a
  // plan change reads, so the menu and the route guards agree with what was
  // actually bought and a tenant never keeps a module its plan does not carry.
  const modulesService = require('./modules');
  const granted = modulesForPlan(plan);
  for (const module of granted) modulesService.setModule(tenantId, module, status === 'pending' ? 'suspended' : 'active', plan.code);

  recordEvent({
    subscriptionId: id,
    tenantId,
    event: mode === 'trial' ? 'trial.started' : mode === 'none' ? 'subscription.awaiting_payment' : 'subscription.created',
    toStatus: status,
    actorId,
    meta: { plan: plan.code, trialDays: mode === 'trial' ? Number(trialDays) : null }
  });
  return db.get('SELECT * FROM subscriptions WHERE id = ?', [id]);
}

function extendTrial({ tenantId, days, actorId, note = null }) {
  const sub = currentForTenant(tenantId);
  if (!sub) throw new Error('No subscription');
  if (sub.status !== 'trial') throw new Error('Subscription is not a trial');
  const base = new Date(sub.trial_ends_at || Date.now());
  const newEnd = new Date(base.getTime() + Number(days) * 86400_000);
  db.run('UPDATE subscriptions SET trial_ends_at = ?, updated_at = ? WHERE id = ?', [
    newEnd.toISOString(),
    new Date().toISOString(),
    sub.id
  ]);
  recordEvent({
    subscriptionId: sub.id,
    tenantId,
    event: 'trial.extended',
    fromStatus: sub.status,
    toStatus: sub.status,
    actorId,
    note,
    meta: { days: Number(days), newEnd: newEnd.toISOString() }
  });
  return newEnd.toISOString();
}

/**
 * Server-side reconciliation: expire trials and paid periods whose time is up.
 * Runs on boot, on each request (cheap indexed query) and from `npm run jobs:reconcile`.
 */
function reconcile(now = new Date()) {
  // Scheduled downgrades come due on their own date; the same pass that
  // expires subscriptions applies them, so nobody has to remember to.
  try {
    applyDuePlanChanges();
  } catch (err) {
    // A plan change that cannot apply must not stop expiry handling.
  }

  const iso = now.toISOString();
  const results = [];
  const graceDays = Number(settings.get('subscription.grace_days', 0)) || 0;
  const trialBehavior = settings.get('trial.expiry_behavior', 'read_only');
  const expiredTrials = db.all(
    "SELECT * FROM subscriptions WHERE status = 'trial' AND trial_ends_at IS NOT NULL AND trial_ends_at <= ?",
    [iso]
  );
  for (const sub of expiredTrials) {
    db.run("UPDATE subscriptions SET status = 'expired', updated_at = ? WHERE id = ?", [iso, sub.id]);
    recordEvent({
      subscriptionId: sub.id,
      tenantId: sub.tenant_id,
      event: 'trial.expired',
      fromStatus: 'trial',
      toStatus: 'expired',
      note: 'automatic expiry (server-side)'
    });
    const tenant = db.get('SELECT * FROM tenants WHERE id = ?', [sub.tenant_id]);
    if (tenant && trialBehavior === 'suspend') {
      db.run("UPDATE tenants SET status = 'suspended', suspended_at = ?, updated_at = ? WHERE id = ?", [iso, iso, tenant.id]);
    }
    const owner = tenant ? tenant.owner_user_id : null;
    notifications.notify({
      userId: owner,
      tenantId: sub.tenant_id,
      templateKey: 'trial.expired',
      locale: 'ar',
      vars: { company: tenant ? tenant.name : '' }
    });
    results.push({ subscriptionId: sub.id, event: 'trial.expired', tenantId: sub.tenant_id });
  }

  const overdue = db.all(
    "SELECT * FROM subscriptions WHERE status = 'active' AND current_period_end IS NOT NULL AND current_period_end <= ?",
    [new Date(now.getTime() - graceDays * 86400_000).toISOString()]
  );
  for (const sub of overdue) {
    db.run("UPDATE subscriptions SET status = 'expired', updated_at = ? WHERE id = ?", [iso, sub.id]);
    recordEvent({
      subscriptionId: sub.id,
      tenantId: sub.tenant_id,
      event: 'subscription.expired',
      fromStatus: 'active',
      toStatus: 'expired',
      note: 'period ended without a verified renewal'
    });
    results.push({ subscriptionId: sub.id, event: 'subscription.expired', tenantId: sub.tenant_id });
  }
  try {
    const applied = require('./billing').reconcilePlanChanges(now);
    if (applied) results.push({ event: 'plan_change.applied', count: applied });
  } catch (err) {
    console.error('plan change reconciliation failed', err.message);
  }

  return results;
}

/** Days left on the current subscription (negative when past due). */
function daysLeft(sub) {
  if (!sub) return null;
  const end = sub.status === 'trial' ? sub.trial_ends_at : sub.current_period_end;
  if (!end) return null;
  return Math.ceil((new Date(end).getTime() - Date.now()) / 86400_000);
}

/** Effective entitlements for a tenant: plan features, or locked-down when expired. */
function entitlements(tenantId) {
  const sub = currentForTenant(tenantId);
  if (!sub) return { features: {}, status: 'none', plan: null, readOnly: true };
  const features = plans.featuresFor(sub.plan_id);
  const readOnly = ['expired', 'suspended', 'cancelled', 'pending', 'past_due'].includes(sub.status);
  return { features, status: sub.status, plan: sub, readOnly, daysLeft: daysLeft(sub) };
}

/**
 * The modules a plan grants. This mapping is the single source used by the
 * pricing page, the entitlements and the route guards, so a package row can
 * never promise a system the account does not get.
 */
/**
 * What each package grants, by plan code.
 *
 * The bundle is a feature of the expensive tiers, not of every merchant plan:
 * the entry store package sells the storefront alone, and the seller system
 * comes in from the professional store package upward. A seller-only plan never
 * carries the store, and a ship plan never carries either.
 */
const PLAN_MODULES_BY_CODE = {
  store_starter: ['store'],
  store_professional: ['store', 'seller'],
  seller_starter: ['seller'],
  seller_professional: ['seller'],
  ship_starter: ['ship'],
  ship_professional: ['ship'],
  business: ['store', 'seller'],
  business_pro: ['store', 'seller'],
  enterprise: ['store', 'seller', 'ship']
};

// A plan code we have never seen falls back to its system, so a new package
// still grants something sensible instead of nothing.
const PLAN_MODULES_BY_SYSTEM = {
  store: ['store'],
  seller: ['seller'],
  ship: ['ship'],
  business: ['store', 'seller'],
  business_pro: ['store', 'seller'],
  enterprise: ['store', 'seller', 'ship']
};

function modulesForPlan(plan) {
  if (!plan) return [];
  const byCode = PLAN_MODULES_BY_CODE[plan.code];
  if (byCode) return byCode.slice();
  return (PLAN_MODULES_BY_SYSTEM[plan.system] || []).slice();
}

/**
 * Upgrade or downgrade. An upgrade applies at once and grants the new modules
 * immediately; a downgrade is scheduled to the end of the paid period and the
 * dropped modules are suspended, never deleted.
 */
function changePlan({ tenantId, planCode, actorId = null, now = new Date() }) {
  const plan = db.get('SELECT * FROM plans WHERE code = ? AND is_active = 1', [String(planCode || '')]);
  if (!plan) throw new Error('unknown plan');
  const sub = currentForTenant(tenantId);
  if (!sub) throw new Error('this account has no subscription to change');
  if (sub.plan_id === plan.id) throw new Error('this is already your plan');

  const current = db.get('SELECT * FROM plans WHERE id = ?', [sub.plan_id]);
  const currentModules = modulesForPlan(current);
  const nextModules = modulesForPlan(plan);
  const isUpgrade = nextModules.some((m) => !currentModules.includes(m)) || Number(plan.price_monthly) >= Number(current.price_monthly);

  const modulesService = require('./modules');

  if (isUpgrade) {
    db.run('UPDATE subscriptions SET plan_id = ?, price_amount = ?, pending_plan_id = NULL, pending_effective_at = NULL, updated_at = ? WHERE id = ?', [
      plan.id,
      Number(plan.price_monthly),
      now.toISOString(),
      sub.id
    ]);
    // The modules move with the plan in both directions, the way a scheduled
    // downgrade and Control's plan change already move them: the new tier's
    // systems open, and the ones it does not carry are suspended rather than
    // left open on the strength of the plan before it.
    for (const module of modulesService.MODULES) {
      modulesService.setModule(tenantId, module, nextModules.includes(module) ? 'active' : 'suspended', plan.code);
    }
    recordEvent({
      subscriptionId: sub.id,
      tenantId,
      event: 'subscription.upgraded',
      toStatus: sub.status,
      actorId,
      meta: { from: current ? current.code : null, to: plan.code, modules: nextModules }
    });
    return { applied: 'now', plan: plan.code, modules: nextModules };
  }

  const effectiveAt = sub.current_period_end || sub.trial_ends_at || new Date(now.getTime() + 30 * 86400000).toISOString();
  db.run('UPDATE subscriptions SET pending_plan_id = ?, pending_effective_at = ?, updated_at = ? WHERE id = ?', [
    plan.id,
    effectiveAt,
    now.toISOString(),
    sub.id
  ]);
  recordEvent({
    subscriptionId: sub.id,
    tenantId,
    event: 'subscription.downgrade_scheduled',
    toStatus: sub.status,
    actorId,
    meta: { from: current ? current.code : null, to: plan.code, effective_at: effectiveAt, modules_kept: currentModules }
  });
  return { applied: 'scheduled', plan: plan.code, effectiveAt, modules: currentModules };
}

/** Applies scheduled downgrades that have come due. Data is never touched. */
function applyDuePlanChanges(now = new Date()) {
  const due = db.all(
    "SELECT * FROM subscriptions WHERE pending_plan_id IS NOT NULL AND pending_effective_at IS NOT NULL AND pending_effective_at <= ?",
    [now.toISOString()]
  );
  const modulesService = require('./modules');
  for (const sub of due) {
    const plan = db.get('SELECT * FROM plans WHERE id = ?', [sub.pending_plan_id]);
    if (!plan) continue;
    db.run('UPDATE subscriptions SET plan_id = ?, price_amount = ?, pending_plan_id = NULL, pending_effective_at = NULL, updated_at = ? WHERE id = ?', [
      plan.id,
      Number(plan.price_monthly),
      now.toISOString(),
      sub.id
    ]);
    const keep = modulesForPlan(plan);
    for (const module of ['store', 'seller', 'ship']) {
      if (keep.includes(module)) modulesService.setModule(sub.tenant_id, module, 'active', plan.code);
      else modulesService.setModule(sub.tenant_id, module, 'suspended', plan.code);
    }
    recordEvent({
      subscriptionId: sub.id,
      tenantId: sub.tenant_id,
      event: 'subscription.downgraded',
      toStatus: sub.status,
      meta: { to: plan.code, modules: keep }
    });
  }
  return due.length;
}

/**
 * The Founder's own hand on the term: how long the rental runs, and what was
 * paid for it, changed from the tenant's page. Nothing is re-approved: the
 * client keeps his account, and the numbers change on the subscription he
 * already holds.
 *
 * The money is recorded the way every other payment is: an invoice for the
 * amount, a payment against it, confirmed. The length is then set from today,
 * because that is what he agreed to, not the monthly default an invoice
 * activation would apply.
 */
function setTerm({ tenantId, months = null, amount = null, note = null, actorId = null }) {
  const sub = currentForTenant(tenantId);
  if (!sub) throw new Error('مفيش اشتراك على الحساب ده');
  const plan = require('./plans').getById(sub.plan_id);
  const now = new Date();
  const nowIso = now.toISOString();
  const monthCount = months === null || months === undefined || String(months).trim() === '' ? null : Math.round(Number(months));
  const paid = amount === null || amount === undefined || String(amount).trim() === '' ? null : Math.round(Number(amount));
  if (monthCount !== null && (!Number.isFinite(monthCount) || monthCount < 1 || monthCount > 60)) throw new Error('المدة لازم تكون من شهر لـ ٦٠ شهر');
  if (paid !== null && (!Number.isFinite(paid) || paid < 0)) throw new Error('المبلغ لازم يكون صفر أو أكتر');
  if (monthCount === null && paid === null) throw new Error('مفيش حاجة تتغير: اكتب مدة أو مبلغ');

  let invoice = null;
  if (paid !== null) {
    const billing = require('./billing');
    // The invoice and the payment are one movement: a payment that cannot be
    // written must not leave an open invoice behind it.
    db.tx(() => {
    invoice = billing.createInvoice({
      tenantId,
      subscriptionId: sub.id,
      planId: plan ? plan.id : sub.plan_id,
      kind: 'subscription',
      billingCycle: sub.billing_cycle === 'annual' ? 'annual' : 'monthly',
      items: [
        {
          description: monthCount ? `اشتراك ${plan ? plan.name_ar : sub.plan_code} — ${monthCount} شهر` : `اشتراك ${plan ? plan.name_ar : sub.plan_code}`,
          quantity: 1,
          unit_amount: paid,
          amount: paid
        }
      ],
      notes: note,
      createdBy: actorId
    });
    const payment = billing.declarePayment({ invoiceId: invoice.id, tenantId, method: 'cash', amount: paid, declaredBy: actorId, note });
    billing.confirmPayment({ paymentId: payment.id, actorId, actorLabel: 'ZENO Control', note });
    });
  }

  const patch = [];
  const values = [];
  if (monthCount !== null) {
    patch.push('status = ?', 'current_period_end = ?', 'started_at = COALESCE(started_at, ?)', 'trial_ends_at = NULL');
    values.push('active', new Date(now.getTime() + monthCount * 30 * 86400_000).toISOString(), nowIso);
  }
  if (paid !== null) {
    patch.push('price_amount = ?', 'is_custom_price = ?');
    values.push(paid, plan && paid === Number(plan.price_monthly) ? 0 : 1);
  }
  patch.push('updated_at = ?');
  values.push(nowIso, sub.id);
  db.run(`UPDATE subscriptions SET ${patch.join(', ')} WHERE id = ?`, values);

  recordEvent({
    subscriptionId: sub.id,
    tenantId,
    event: 'subscription.terms_set',
    fromStatus: sub.status,
    toStatus: monthCount !== null ? 'active' : sub.status,
    actorId,
    note,
    meta: { months: monthCount, amount: paid, invoice: invoice ? invoice.number : null }
  });
  return { subscription: currentForTenant(tenantId), invoice: invoice ? invoice.number : null };
}

/**
 * The owner's own lever: add days to whatever this tenant is running on, and
 * unlock it on the spot. No payment provider is involved anywhere in this path.
 */
function extendDays({ tenantId, days, actorId = null, note = null }) {
  const add = Math.round(Number(days));
  if (!isFinite(add) || add === 0) throw new Error('Pick a number of days');
  const sub = currentForTenant(tenantId);
  if (!sub) throw new Error('No subscription');
  const now = Date.now();
  const onTrial = sub.status !== 'active';
  const currentEnd = new Date((onTrial ? sub.trial_ends_at : sub.current_period_end) || now).getTime();
  const base = Math.max(isFinite(currentEnd) ? currentEnd : now, now);
  const newEnd = new Date(base + add * 86400_000).toISOString();
  const iso = new Date().toISOString();
  if (onTrial) {
    db.run("UPDATE subscriptions SET status = 'trial', trial_ends_at = ?, updated_at = ? WHERE id = ?", [newEnd, iso, sub.id]);
  } else {
    db.run('UPDATE subscriptions SET current_period_end = ?, updated_at = ? WHERE id = ?', [newEnd, iso, sub.id]);
  }
  // An account that closed itself opens again the moment time is added.
  const tenant = db.get('SELECT * FROM tenants WHERE id = ?', [tenantId]);
  if (tenant && tenant.status !== 'active') {
    db.run("UPDATE tenants SET status = 'active', suspended_at = NULL, updated_at = ? WHERE id = ?", [iso, tenantId]);
  }
  recordEvent({
    subscriptionId: sub.id,
    tenantId,
    event: 'subscription.extended',
    fromStatus: sub.status,
    toStatus: onTrial ? 'trial' : 'active',
    actorId,
    note,
    meta: { days: add, newEnd }
  });
  return { newEnd, status: onTrial ? 'trial' : 'active' };
}

module.exports = {
  PLAN_MODULES_BY_CODE,
  PLAN_MODULES_BY_SYSTEM,
  modulesForPlan,
  changePlan,
  applyDuePlanChanges,
  currentForTenant,
  eventsFor,
  createForTenant,
  extendTrial, extendDays, setTerm,
  reconcile,
  daysLeft,
  entitlements,
  recordEvent
};
