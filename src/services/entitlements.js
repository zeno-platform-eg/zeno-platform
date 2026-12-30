'use strict';
/**
 * What a tenant's plan actually allows, read from the plan's own feature rows.
 *
 * The screens may show a feature; this module is what decides whether the
 * server lets it happen. Every limit here is data (plan_features), so changing
 * a tier is an edit to a plan, never a change to this file.
 */
const db = require('../db');
const plans = require('./plans');

const DAY_MS = 86400000;

/** The plan the tenant is running on today, or null when there is no subscription. */
/**
 * The plan whose rules apply today.
 *
 * A tenant with no subscription, or one that is pending, expired or suspended,
 * runs on the most restrictive plan of its system: a pending account must never
 * be treated as unlimited.
 */
function activePlan(tenantId) {
  const sub = db.get(
    'SELECT plan_id, status FROM subscriptions WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1',
    [tenantId]
  );
  const usable = sub && (sub.status === 'active' || sub.status === 'trial');
  const plan = usable ? plans.getById(sub.plan_id) : null;
  if (plan) return plan;
  return mostRestrictivePlan(sub ? sub.plan_id : null);
}

/** The cheapest active plan in the same system: the floor every tenant sits on. */
function mostRestrictivePlan(planId) {
  const known = planId ? plans.getById(planId) : null;
  const system = known ? known.system : 'store';
  const floor = db.get(
    'SELECT * FROM plans WHERE is_active = 1 AND system = ? ORDER BY price_monthly ASC LIMIT 1',
    [system]
  );
  return floor || db.get('SELECT * FROM plans WHERE is_active = 1 ORDER BY price_monthly ASC LIMIT 1') || null;
}

/** { enabled, limit } for one feature key, or null when the plan says nothing. */
function rule(tenantId, key) {
  const plan = activePlan(tenantId);
  if (!plan) return null;
  const row = db.get('SELECT enabled, limit_value FROM plan_features WHERE plan_id = ? AND feature_key = ?', [plan.id, key]);
  if (!row) return null;
  const enabled = Number(row.enabled) === 1;
  const limit = row.limit_value === null || row.limit_value === undefined ? Infinity : Number(row.limit_value);
  return { enabled, limit, planCode: plan.code, planName: plan.name_ar };
}

/**
 * Every answer for one tenant's plan, in three queries instead of one per
 * feature.
 *
 * A screen asks for seven features in a row, and each ask used to re-read the
 * subscription, the plan and that one feature row. Nothing is cached: the
 * subscription is read here, every time, because it is the row that changes
 * when somebody upgrades or a trial ends, and a stale answer here decides what
 * a merchant is allowed to do. The saving comes from asking once and answering
 * everything from that one read.
 */
function rulesFor(tenantId) {
  const sub = db.get(
    'SELECT plan_id, status FROM subscriptions WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1',
    [tenantId]
  );
  const usable = sub && (sub.status === 'active' || sub.status === 'trial');
  const plan = (usable ? plans.getById(sub.plan_id) : null) || mostRestrictivePlan(sub ? sub.plan_id : null);
  const rules = new Map();
  if (plan) {
    for (const row of db.all('SELECT feature_key, enabled, limit_value FROM plan_features WHERE plan_id = ?', [plan.id])) {
      rules.set(row.feature_key, {
        enabled: Number(row.enabled) === 1,
        limit: row.limit_value === null || row.limit_value === undefined ? Infinity : Number(row.limit_value),
        planCode: plan.code,
        planName: plan.name_ar
      });
    }
  }
  return {
    plan,
    get: (key) => rules.get(key) || null,
    has: (key) => rules.has(key)
  };
}

function usage(tenantId, key) {
  if (key === 'products') return Number((db.get('SELECT COUNT(*) AS n FROM products WHERE tenant_id = ? AND is_active = 1', [tenantId]) || {}).n || 0);
  if (key === 'users') {
    return Number((db.get('SELECT COUNT(*) AS n FROM tenant_members WHERE tenant_id = ? AND status = ?', [tenantId, 'active']) || {}).n || 0);
  }
  if (key === 'categories') {
    return Number((db.get('SELECT COUNT(*) AS n FROM categories WHERE tenant_id = ?', [tenantId]) || {}).n || 0);
  }
  if (key === 'store_images') {
    return Number((db.get('SELECT COUNT(*) AS n FROM product_images WHERE tenant_id = ?', [tenantId]) || {}).n || 0);
  }
  if (key === 'delivery_agents') {
    return Number((db.get('SELECT COUNT(*) AS n FROM couriers WHERE tenant_id = ? AND is_active = 1', [tenantId]) || {}).n || 0);
  }
  if (key === 'monthly_orders') {
    const from = new Date(Date.now() - 30 * DAY_MS).toISOString();
    return Number((db.get('SELECT COUNT(*) AS n FROM orders WHERE tenant_id = ? AND created_at >= ?', [tenantId, from]) || {}).n || 0);
  }
  return null;
}

/**
 * Throws a message a merchant can read when the plan does not allow one more of
 * something. `what` is the Arabic noun for the thing being counted.
 */
function assertWithin(tenantId, key, what) {
  const limit = rule(tenantId, key);
  if (!limit) return; // no plan row for this feature: nothing to enforce
  if (!limit.enabled) {
    throw new Error(`${what} مش متاح في باقة ${limit.planName || ''}. ارقى الباقة عشان تستخدمه.`);
  }
  // An on/off feature has no counter: being enabled is the whole answer.
  const current = usage(tenantId, key);
  if (current === null) return;
  if (current >= limit.limit) {
    throw new Error(`وصلت للحد الأقصى في باقة ${limit.planName || ''}: ${limit.limit} ${what}. عشان تزود، ارقى الباقة.`);
  }
}

/**
 * The plan's ceiling on a counted feature, as one line a person can read, or
 * null when the plan says nothing about it. A screen prints a number only
 * where the plan has one: an empty plan row is not a zero.
 */
function quotaLine(tenantId, key, whatAr, whatEn) {
  if (!tenantId) return null;
  const limit = rule(tenantId, key);
  if (!limit || !limit.enabled || !Number.isFinite(limit.limit)) return null;
  const used = usage(tenantId, key);
  if (used === null) return null;
  return {
    used,
    limit: limit.limit,
    ar: `${limit.limit} ${whatAr} في باقتك، استخدمت ${used}`,
    en: `${limit.limit} ${whatEn} on your plan, ${used} used`
  };
}

/** True when the plan turns a feature on (coupons, custom_domain, api_access…). */
function allows(tenantId, key) {
  const limit = rule(tenantId, key);
  return limit ? limit.enabled : true;
}

/** Everything the current plan allows, for a screen that shows the tier. */
function summary(tenantId) {
  const plan = activePlan(tenantId);
  if (!plan) return { plan: null, features: [] };
  const rows = db.all(
    `SELECT pf.feature_key, pf.enabled, pf.limit_value, f.unit, f.name_ar, f.name_en
       FROM plan_features pf JOIN features f ON f.key = pf.feature_key
      WHERE pf.plan_id = ? ORDER BY f.category, f.key`,
    [plan.id]
  );
  return {
    plan: { code: plan.code, name_ar: plan.name_ar, name_en: plan.name_en },
    features: rows.map((row) => ({
      key: row.feature_key,
      enabled: Number(row.enabled) === 1,
      limit: row.limit_value,
      unit: row.unit,
      name_ar: row.name_ar,
      name_en: row.name_en
    }))
  };
}

module.exports = {
  rulesFor, activePlan, rule, usage, assertWithin, allows, summary, quotaLine };
