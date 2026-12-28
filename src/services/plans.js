'use strict';
/** Plans, features and the configurable entitlement engine (§7). */
const db = require('../db');
const security = require('../core/security');

const SYSTEM_ORDER = ['store', 'seller', 'ship', 'business', 'business_pro', 'enterprise'];

function list({ activeOnly = true } = {}) {
  const where = activeOnly ? 'WHERE is_active = 1' : '';
  const plans = db.all(`SELECT * FROM plans ${where} ORDER BY sort_order, price_monthly`);
  const features = db.all(
    `SELECT pf.plan_id, pf.feature_key, pf.enabled, pf.limit_value, f.unit, f.name_ar, f.name_en
       FROM plan_features pf JOIN features f ON f.key = pf.feature_key`
  );
  const includes = db.all('SELECT * FROM plan_includes');
  const byPlan = new Map();
  for (const f of features) {
    if (!byPlan.has(f.plan_id)) byPlan.set(f.plan_id, []);
    byPlan.get(f.plan_id).push(f);
  }
  const incByPlan = new Map();
  for (const i of includes) {
    if (!incByPlan.has(i.plan_id)) incByPlan.set(i.plan_id, []);
    incByPlan.get(i.plan_id).push(i.included_plan);
  }
  return plans.map((p) => ({
    ...p,
    features: byPlan.get(p.id) || [],
    includes: incByPlan.get(p.id) || []
  }));
}

function getByCode(code) {
  return db.get('SELECT * FROM plans WHERE code = ?', [String(code || '')]);
}

function getById(id) {
  return db.get('SELECT * FROM plans WHERE id = ?', [String(id || '')]);
}

function featureCatalog() {
  return db.all('SELECT * FROM features ORDER BY category, key');
}

function featuresFor(planId) {
  const rows = db.all(
    `SELECT f.key, f.unit, f.category, f.name_ar, f.name_en, pf.enabled, pf.limit_value
       FROM plan_features pf JOIN features f ON f.key = pf.feature_key
      WHERE pf.plan_id = ? ORDER BY f.category, f.key`,
    [planId]
  );
  const out = {};
  for (const row of rows) {
    out[row.key] = {
      enabled: !!row.enabled,
      limit: row.limit_value === null ? null : Number.isNaN(Number(row.limit_value)) ? row.limit_value : Number(row.limit_value),
      unit: row.unit,
      nameAr: row.name_ar,
      nameEn: row.name_en
    };
  }
  return out;
}

/** Default plan proposed when a registration is approved. */
function defaultPlanForSystem(system) {
  return db.get(
    'SELECT * FROM plans WHERE system = ? AND is_active = 1 ORDER BY sort_order LIMIT 1',
    [String(system || '')]
  );
}

/** Founder edits a price. Existing subscriptions keep their recorded price. */
function updatePlan({ planId, priceMonthly, priceAnnual, nameAr, nameEn, isActive, actorId }) {
  const plan = getById(planId);
  if (!plan) throw new Error('Plan not found');
  const before = { price_monthly: plan.price_monthly, price_annual: plan.price_annual };
  db.run(
    `UPDATE plans SET price_monthly = ?, price_annual = ?, name_ar = ?, name_en = ?, is_active = ?, updated_at = ? WHERE id = ?`,
    [
      priceMonthly === undefined || priceMonthly === null ? plan.price_monthly : Math.max(0, Math.round(Number(priceMonthly))),
      priceAnnual === undefined || priceAnnual === null ? plan.price_annual : Math.max(0, Math.round(Number(priceAnnual))),
      nameAr || plan.name_ar,
      nameEn || plan.name_en,
      isActive === undefined ? plan.is_active : isActive ? 1 : 0,
      new Date().toISOString(),
      plan.id
    ]
  );
  return { before, after: getById(planId) };
}

function setFeature({ planId, featureKey, enabled, limitValue, actorId }) {
  const exists = db.get('SELECT 1 AS x FROM features WHERE key = ?', [featureKey]);
  if (!exists) throw new Error('Unknown feature');
  db.run(
    `INSERT INTO plan_features (plan_id, feature_key, enabled, limit_value) VALUES (?, ?, ?, ?)
     ON CONFLICT(plan_id, feature_key) DO UPDATE SET enabled = excluded.enabled, limit_value = excluded.limit_value`,
    [planId, featureKey, enabled ? 1 : 0, limitValue === null || limitValue === undefined || limitValue === '' ? null : String(limitValue)]
  );
}

/** Human-readable limit for a feature value. */
function formatLimit(feature) {
  if (!feature) return '—';
  if (feature.unit === 'bool') return feature.enabled ? '✓' : '—';
  if (feature.limit === null || feature.limit === undefined) return feature.enabled ? '✓' : '—';
  return String(feature.limit);
}

/** The plan a tenant is on right now: an active plan wins over a trial. */
function currentForTenant(tenantId) {
  return db.get(
    `SELECT p.* FROM subscriptions s JOIN plans p ON p.id = s.plan_id
      WHERE s.tenant_id = ? AND s.status IN ('active', 'trial')
      ORDER BY CASE s.status WHEN 'active' THEN 0 ELSE 1 END, s.created_at DESC
      LIMIT 1`,
    [tenantId]
  );
}

/** The system of the tenant's own plan, which decides how much he sees. */
function systemForTenant(tenantId) {
  const plan = currentForTenant(tenantId);
  return plan ? plan.system : null;
}

/** One numeric limit from the tenant's plan; null means the plan sets none. */
function limitForTenant(tenantId, key) {
  const plan = currentForTenant(tenantId);
  if (!plan) return null;
  const feature = featuresFor(plan.id)[key];
  if (!feature || !feature.enabled || feature.limit === null || feature.limit === undefined) return null;
  return Number(feature.limit);
}

module.exports = {
  list,
  getByCode,
  getById,
  featureCatalog,
  featuresFor,
  currentForTenant,
  systemForTenant,
  limitForTenant,
  defaultPlanForSystem,
  updatePlan,
  setFeature,
  formatLimit,
  SYSTEM_ORDER
};
