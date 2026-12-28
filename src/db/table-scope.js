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
  'platform_settings', 'notification_templates', 'sessions'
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
  'carrier_connections', 'carrier_coverage', 'carrier_logs', 'carrier_settlements',
  'settlement_lines', 'carrier_webhooks',
  'couriers', 'delivery_attempts',
  'pos_settings', 'pos_shifts', 'pos_sales', 'pos_cash_movements', 'pos_holds',
  'sales_returns', 'sales_return_items',
  'ship_merchants', 'document_counters', 'shipment_status_catalog',
  'ledger_accounts', 'ledger_journals', 'ledger_lines'
];

/** Written on both sides, about its own side's events. */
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
