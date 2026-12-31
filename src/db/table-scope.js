'use strict';
/**
 * Which database each table belongs in.
 *
 * The platform database is the business of running ZENO: who registered, what
 * they asked for, what they pay, and who may sign in. A merchant's database is
 * his trading: what he sells, what he sold, who bought it, what is on the shelf
 * and what the carrier did with it.
 *
 * 'platform' — lives in the platform database only.
 * 'tenant'   — lives in the merchant's own database only.
 * 'shared'   — the same shape exists on both sides because each side records its
 *              own events; the rows never cross. Nothing is shared as data.
 *
 * Two of these lists carry a consequence that is written down in docs/data-split.md:
 * a merchant database has no tenants row and no users row, so every foreign key
 * that points at one has to be answered on the merchant's side instead.
 */
const PLATFORM = [
  'users', 'user_appearance', 'roles', 'permissions', 'role_permissions', 'saved_filters',
  'one_time_tokens', 'idempotency_keys', 'schema_migrations',
  'tenants', 'tenant_members', 'tenant_branding', 'tenant_modules', 'tenant_databases',
  'subscriptions', 'subscription_events', 'plan_changes', 'trial_claims',
  'plans', 'plan_features', 'plan_includes', 'features',
  'platform_invoices', 'invoice_items', 'payments',
  'registration_requests', 'support_access_grants',
  'platform_settings', 'notification_templates', 'sessions', 'rate_limits',
  // Three tables the roles and clients work added. Each is on the platform side
  // because the row is the platform's record, not the merchant's trading:
  // · tenant_notices — written by the Founder and its receipt names a platform
  //   user (`sent_by`, `read_by` are users.id), and its read path joins `users`,
  //   which a merchant database does not have. The merchant is the subject of
  //   the notice, not its owner: he reads it through the platform database even
  //   after he has a project of his own, and Control keeps the receipt.
  // · client_registrations — a person who asked for a system before any tenant
  //   existed; the row carries user_id and tenant_id and is read by Control's
  //   clients screen. It is the platform's intake record.
  // · member_permissions — per-person permission overrides that point at
  //   tenant_members and permissions, both platform tables, and are loaded once
  //   for the whole request in core/rbac.js. Splitting it per merchant would
  //   mean one round trip per tenant database on every request.
  'tenant_notices', 'client_registrations', 'member_permissions',
  // The OAuth connect's state rows: they belong to the platform's attempt to
  // link a tenant, carry the Founder's user id and session, and are read by
  // Control's callback before any merchant database is involved.
  'supabase_oauth_states',
  'registration_databases',
  // ship_handoffs — a parcel changing hands between two companies that may keep
  // their data in two different databases. It carries both tenant ids and is
  // read and written by both sides, so it cannot live in either one's trading
  // database: it is the platform's record of the handoff, not a parcel.
  'ship_handoffs',
  // The company layer. None of it is a tenant's trading: a sector, a service, a
  // product, a recorded problem, a published question, or a person who asked for
  // a quote. All of it is the platform's own record, and every page that reads it
  // is a public page on the platform database.
  'company_categories', 'company_sectors', 'company_services', 'company_products',
  'company_problems', 'company_faqs', 'company_leads',
  // The research side of the same layer: the kinds of product ZENO searches for,
  // the shapes a solution can take, the sources, the competitors, the
  // opportunities and the comparison that decides a shape. All platform records,
  // none of them a merchant's trading.
  'company_product_types', 'company_solution_shapes', 'company_sources',
  'company_competitors', 'company_opportunities', 'company_shape_checks',
  'company_research_gaps'
];

const TENANT = [
  'products', 'product_images', 'product_variants', 'categories', 'reviews',
  'orders', 'order_items', 'order_status_history',
  'order_returns', 'order_return_items',
  'store_customers', 'store_settings', 'coupons', 'carts', 'cart_items',
  'customer_threads', 'customer_messages', 'support_tickets', 'support_messages',
  'shipping_branches',
  'shipping_pickups',
  'warehouses', 'inventory_levels', 'inventory_movements',
  'shipments', 'shipment_events', 'shipment_transitions', 'shipping_zones',
  // shipment_scans — the parcels a clerk has scanned for one courier before the
  // run is handed over. It is the office's own working state about its own
  // parcels, so it lives and dies with the merchant's database.
  'shipment_scans',
  'courier_days',
  'carrier_connections', 'carrier_coverage', 'carrier_logs', 'carrier_settlements',
  'settlement_lines', 'carrier_webhooks',
  'couriers', 'delivery_attempts',
  'pos_settings', 'pos_shifts', 'pos_sales', 'pos_cash_movements', 'pos_holds',
  'sales_returns', 'sales_return_items',
  'ship_merchants', 'document_counters', 'shipment_status_catalog', 'ship_policy', 'ship_statuses',
  'ledger_accounts', 'ledger_journals', 'ledger_lines', 'money_requests',
  // tenant_identity — the one row in a merchant's project that says which
  // company it is (id, slug, name, created_at). It is generated into the
  // merchant baseline by scripts/build-baselines.js and does not exist in the
  // platform database, so it belongs to the merchant side. It is not in the
  // copy list in tenantDb.js: the copy writes that row from `tenants` itself.
  'tenant_identity'
];

/**
 * Written on both sides, about its own side's events.
 *
 * Neither baseline creates these, so the table physically lives in the platform
 * database and a statement that names only one of them runs there. A statement
 * that names one of them *together with* a merchant table cannot run on either
 * side — the merchant's project has no audit_logs table — so the router refuses
 * it instead of sending it somewhere it will fail halfway.
 */
const SHARED = ['audit_logs', 'notifications'];


function scopeOf(table) {
  const name = String(table || '').toLowerCase();
  if (PLATFORM.includes(name)) return 'platform';
  if (TENANT.includes(name)) return 'tenant';
  if (SHARED.includes(name)) return 'shared';
  return null;
}

function all() {
  return { platform: PLATFORM, tenant: TENANT, shared: SHARED };
}

module.exports = { PLATFORM, TENANT, SHARED, scopeOf, all };
