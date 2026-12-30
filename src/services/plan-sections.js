'use strict';
/**
 * Which sections a plan actually opens.
 *
 * The module check (src/services/modules.js) says which system a tenant bought.
 * This says which sections its plan includes inside that system, so a Store
 * Basic tenant does not see a coupon screen or a staff screen its plan never
 * promised. Every answer comes from plan_features, never from a list in code.
 */
const entitlements = require('./entitlements');

// Section key (the sidebar's own key) → the plan feature that opens it.
const SECTION_FEATURE = {
  pos: 'pos',
  categories: 'categories',
  coupons: 'coupons',
  shipping: 'shipping',
  users: 'users'
};

// Route prefixes that belong to one of those sections, longest first.
const ROUTE_FEATURE = [
  ['/app/store/coupons', 'coupons'],
  ['/app/categories', 'categories'],
  ['/app/pos', 'pos'],
  ['/app/users', 'users']
];

// Every section's route, so the simple panel can refuse what it does not show.
const ROUTE_SECTION = [
  ['/app/store/coupons', 'coupons'],
  ['/app/store/orders', 'orders'],
  ['/app/store/products', 'products'],
  ['/app/store/settings', 'store-settings'],
  ['/app/store/ai', 'products'],
  ['/app/categories', 'categories'],
  ['/app/inventory', 'inventory'],
  ['/app/customers', 'customers'],
  ['/app/inbox', 'inbox'],
  ['/app/billing', 'billing'],
  ['/app/wallet', 'wallet'],
  ['/app/reports', 'reports'],
  ['/app/users', 'users'],
  ['/app/returns', 'returns'],
  ['/app/activity', 'activity'],
  ['/app/notifications', 'notifications'],
  ['/app/subscription', 'subscription'],
  ['/app/company', 'company'],
  ['/app/pos', 'pos']
];

// The sections the simple store panel is made of, exactly as he described it.
const SIMPLE_BASE = ['dashboard', 'products', 'orders', 'store-settings', 'billing', 'subscription', 'company', 'notifications', 'support'];

/** Whether the plan behind this tenant opens the given feature. */
function allows(tenantId, feature) {
  const rule = entitlements.rule(tenantId, feature);
  if (!rule) return true; // the plan says nothing about it: nothing to hold back
  // A counted feature opens only when the plan allows more than the owner alone.
  if (feature === 'users') return rule.enabled && rule.limit > 1;
  return rule.enabled;
}

/**
 * Every section answer for one tenant, from one read of the plan.
 *
 * The sidebar asks about five gated sections and then whether the panel is the
 * simple one: six questions, each of which used to read the subscription, the
 * plan and one feature row. This answers all of them from a single read.
 */
function gate(tenantId) {
  const batch = entitlements.rulesFor(tenantId);
  const allows = (feature) => {
    const rule = batch.get(feature);
    if (!rule) return true;
    if (feature === 'users') return rule.enabled && rule.limit > 1;
    return rule.enabled;
  };
  return {
    allows,
    section: (key) => {
      const feature = SECTION_FEATURE[key];
      if (!feature || !tenantId) return true;
      return allows(feature);
    },
    simplePanel: () => {
      const rule = batch.get('simple_panel');
      return !!(rule && rule.enabled);
    },
    simplePanelAllows: (key) => {
      if (SIMPLE_BASE.includes(key)) return true;
      const feature = SECTION_FEATURE[key] || key;
      return allows(feature) && batch.get(feature) !== null;
    }
  };
}

/** Whether the sidebar may show this section for this tenant. */
function sectionAllowed(tenantId, key) {
  const feature = SECTION_FEATURE[key];
  if (!feature || !tenantId) return true;
  return allows(tenantId, feature);
}

/** The feature a request path needs, or null when the path is not plan-gated. */
function featureFor(path) {
  const clean = String(path || '').split('?')[0];
  const hit = ROUTE_FEATURE.find(([prefix]) => clean === prefix || clean.startsWith(`${prefix}/`));
  return hit ? hit[1] : null;
}

/** Whether this tenant's plan runs the simple store panel rather than the workspace. */
function simplePanel(tenantId) {
  if (!tenantId) return false;
  const rule = entitlements.rule(tenantId, 'simple_panel');
  return !!(rule && rule.enabled);
}

/** The section a request path belongs to, or null for a path outside the sections. */
function sectionFor(path) {
  const clean = String(path || '').split('?')[0];
  const hit = ROUTE_SECTION.find(([prefix]) => clean === prefix || clean.startsWith(`${prefix}/`));
  return hit ? hit[1] : null;
}

/**
 * Whether the simple panel shows this section: the base set always, and any
 * section its plan explicitly opens (categories, coupons, reports, staff).
 */
function simplePanelAllows(tenantId, key) {
  if (SIMPLE_BASE.includes(key)) return true;
  const feature = SECTION_FEATURE[key] || key;
  return allows(tenantId, feature) && entitlements.rule(tenantId, feature) !== null;
}

module.exports = { SECTION_FEATURE, gate, allows, sectionAllowed, featureFor, simplePanel, sectionFor, simplePanelAllows, SIMPLE_BASE };
