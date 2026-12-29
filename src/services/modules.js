'use strict';
/**
 * Modules: the four systems are four products.
 *
 * `tenant_modules` is the single source of entitlement. The navigation is built
 * from it, and a route that belongs to a module the tenant does not hold is
 * refused on the server. A tenant that bought one module never sees another
 * module's sections, and never sees a greyed-out upsell for them either.
 */
const db = require('../db');

const MODULES = ['store', 'seller', 'ship'];

// Which module each workspace section belongs to. `null` = shared by every
// module (home, notifications, account); a list = any of those modules holds it
// (the shipping desk belongs to the seller system and to the ship system, which
// is the one product that is only shipping).
const SECTION_MODULE = {
  dashboard: null,
  // The only orders this build has are online store orders, read from the
  // store's own tables. A seller-only tenant has no order screen to open, so
  // claiming the section would hand it a link that answers 403.
  pos: 'seller',
  orders: 'store',
  // The catalogue is sold at the counter as well as online, so both systems
  // that sell it own the section. A seller plan without the store module still
  // has products to ring up.
  products: ['store', 'seller'],
  categories: ['store', 'seller'],
  inventory: 'seller',
  shipping: ['seller', 'ship'],
  customers: 'seller',
  coupons: 'store',
  billing: 'seller',
  wallet: 'seller',
  reports: 'seller',
  // A store owner hires staff as surely as a seller does: the same screen, the
  // same permissions. Claiming it for the seller alone left the one screen he
  // asked for by name with no way in from a store's own menu.
  users: ['store', 'seller'],
  returns: 'seller',
  'store-settings': 'store',
  store: 'store',
  activity: 'seller',
  notifications: null,
  subscription: null,
  company: null
};

// Route prefixes that belong to a module, checked on every request.
const ROUTE_MODULE = [
  { prefix: '/app/store', module: 'store' },
  { prefix: '/app/pos', module: 'seller' },
  // Products and categories serve the store and the seller system, so their
  // pages open for either; the rest of /app/store stays store-only.
  { prefix: '/app/store/products', module: ['store', 'seller'] },
  { prefix: '/app/store/categories', module: ['store', 'seller'] },
  { prefix: '/ship', module: ['seller', 'ship'] },
  { prefix: '/app/shipping', module: ['seller', 'ship'] },
  { prefix: '/app/inventory', module: 'seller' },
  { prefix: '/app/customers', module: 'seller' },
  { prefix: '/app/wallet', module: 'seller' },
  { prefix: '/app/reports', module: 'seller' },
  { prefix: '/app/returns', module: 'seller' },
  { prefix: '/app/activity', module: 'seller' }
];

function modulesFor(tenantId) {
  const rows = db.all(
    `SELECT module FROM tenant_modules
      WHERE tenant_id = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)`,
    [tenantId, new Date().toISOString()]
  );
  return rows.map((row) => row.module);
}

function listFor(tenantId) {
  return db.all('SELECT module, status, plan_code, expires_at FROM tenant_modules WHERE tenant_id = ? ORDER BY module', [tenantId]);
}

function setModule(tenantId, module, status, planCode = null) {
  if (!MODULES.includes(module)) throw new Error('unknown module');
  db.run(
    `INSERT INTO tenant_modules (tenant_id, module, status, plan_code, activated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (tenant_id, module) DO UPDATE SET status = excluded.status, plan_code = coalesce(excluded.plan_code, tenant_modules.plan_code)`,
    [tenantId, module, status, planCode, new Date().toISOString()]
  );
}

function sectionAllowed(modules, key) {
  const owner = SECTION_MODULE[key];
  if (owner === undefined) return true;
  if (owner === null) return true;
  const held = Array.isArray(owner) ? owner : [owner];
  return held.some((module) => modules.includes(module));
}

function routeModule(path) {
  // A tenant address carries its slug in front (/<slug>/app/...), so the module
  // is read from the workspace segment, never from the first character.
  let p = String(path || '');
  const at = p.indexOf('/app');
  if (at > 0) p = p.slice(at);
  const hit = ROUTE_MODULE.find((entry) => p === entry.prefix || p.startsWith(`${entry.prefix}/`));
  return hit ? hit.module : null;
}

/** The modules a plan's system buys. A composite system holds more than one. */
const SYSTEM_MODULES = {
  store: ['store'],
  seller: ['seller'],
  ship: ['ship'],
  business: ['store', 'seller'],
  business_pro: ['store', 'seller'],
  enterprise: ['store', 'seller', 'ship']
};

function modulesForSystem(system) {
  return SYSTEM_MODULES[String(system || '')] || [];
}

module.exports = { MODULES, SECTION_MODULE, SYSTEM_MODULES, modulesFor, modulesForSystem, listFor, setModule, sectionAllowed, routeModule };
