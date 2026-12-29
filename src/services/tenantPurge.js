'use strict';
/**
 * Removing a tenant for good.
 *
 * This is the one irreversible action in the product, so it is written as a
 * checklist rather than a delete: it looks first, refuses when anything live is
 * attached, and only then removes the rows in the order the foreign keys need.
 *
 * The order matters. registration_requests holds a plain reference to the
 * tenant with no delete rule, so it blocks the tenant's own delete. The POS and
 * return children reference their parents with no delete rule either, so they
 * block the cascade. Once those are gone the tenant row takes forty-six tables
 * with it. The orphans — rows that carry a tenant_id but no foreign key — are
 * named and removed explicitly. audit_logs are kept: the history of what the
 * platform did stays even when the tenant does not.
 *
 * The owner's users row is platform-wide and survives unless he owns nothing
 * else, which is the only case where removing him is not removing someone's
 * access to another company.
 */
const db = require('../db');

/** Rows that carry a tenant_id but no foreign key: nothing cascades them. */
const ORPHANS = [
  'support_messages',
  'support_tickets',
  'customer_messages',
  'customer_threads',
  'shipping_branches',
  'shipping_pickups',
  'document_counters',
  'carrier_logs'
];

/** Children whose foreign key has no delete rule, so they block the cascade. */
const BLOCKING_CHILDREN = ['pos_cash_movements', 'pos_sales', 'sales_return_items'];

const DAY = 24 * 60 * 60 * 1000;

function count(table, tenantId) {
  const row = db.get(`SELECT count(*) AS n FROM ${table} WHERE tenant_id = ?`, [tenantId]);
  return row ? Number(row.n || 0) : 0;
}

/**
 * What is attached to this tenant, and whether anything forbids removing it.
 * Nothing here writes; the screen reads it and the purge re-reads it.
 */
function inspect(tenantId) {
  const tenant = db.get('SELECT * FROM tenants WHERE id = ?', [tenantId]);
  if (!tenant) throw new Error('Tenant not found');

  const subscription = db.get('SELECT * FROM subscriptions WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1', [tenantId]);
  const since = new Date(Date.now() - 90 * DAY).toISOString();
  const recentPayments = Number(
    (db.get('SELECT count(*) AS n FROM payments WHERE tenant_id = ? AND created_at >= ?', [tenantId, since]) || {}).n || 0
  );
  const liveOrders = Number(
    (db.get('SELECT count(*) AS n FROM orders WHERE tenant_id = ? AND status <> ?', [tenantId, 'cancelled']) || {}).n || 0
  );
  const database = db.get('SELECT * FROM tenant_databases WHERE tenant_id = ?', [tenantId]);
  const remote = database && database.provider !== 'shared' && (database.project_url || database.status !== 'none') ? database : null;

  const blockers = [];
  if (subscription && ['active', 'trial'].includes(subscription.status)) {
    blockers.push({ code: 'live_subscription', ar: 'عليه اشتراك شغّال. أوقف الاشتراك الأول (suspended) وبعدين ارجع.', en: 'It has a running subscription. Suspend it first, then come back.' });
  }
  if (recentPayments > 0) {
    blockers.push({ code: 'recent_payments', ar: `فيه ${recentPayments} دفعة في آخر 90 يوم. الأرقام دي مش بتتمسح بالزر.`, en: `${recentPayments} payment(s) in the last 90 days. This button does not remove money records.` });
  }
  if (liveOrders > 0) {
    blockers.push({ code: 'live_orders', ar: `فيه ${liveOrders} أوردر مش ملغي. اقفلهم الأول.`, en: `${liveOrders} order(s) not cancelled. Close them first.` });
  }
  if (remote) {
    blockers.push({ code: 'remote_project', ar: 'العميل على مشروع Supabase خاص بيه. افصله الأول من زرار «افصل القاعدة» في صفحته — والفصل بينقل بياناته للمنصة قبل ما يشيل الربط — وبعدها ارجع امسح الحساب.', en: 'The tenant is attached to his own Supabase project. Detach him first with «افصل القاعدة» on his page — detaching brings his rows back to the platform before it clears the link — then come back and remove the account.' });
  }

  const orphanCounts = {};
  for (const table of ORPHANS) orphanCounts[table] = count(table, tenantId);

  return {
    tenant,
    subscription: subscription || null,
    database: database || null,
    blockers,
    canPurge: blockers.length === 0,
    counts: {
      registration_requests: count('registration_requests', tenantId),
      pos_cash_movements: count('pos_cash_movements', tenantId),
      pos_sales: count('pos_sales', tenantId),
      sales_return_items: count('sales_return_items', tenantId),
      orders: count('orders', tenantId),
      products: count('products', tenantId),
      members: count('tenant_members', tenantId),
      invoices: count('platform_invoices', tenantId),
      payments: count('payments', tenantId),
      ...orphanCounts
    }
  };
}

/**
 * Remove the tenant. `confirmSlug` has to be the tenant's own address: the
 * screen asks for it so a click cannot do this by accident.
 */
function purge({ tenantId, confirmSlug, actor = null, req = null }) {
  const report = inspect(tenantId);
  const tenant = report.tenant;
  if (String(confirmSlug || '').trim().toLowerCase() !== String(tenant.slug).toLowerCase()) {
    throw new Error('The typed address does not match this tenant');
  }
  if (!report.canPurge) {
    throw new Error(report.blockers.map((b) => b.ar).join(' '));
  }

  const removed = {};
  db.tx(() => {
    // 1. the plain reference that would block the tenant's own delete
    removed.registration_requests = count('registration_requests', tenantId);
    db.run('DELETE FROM registration_requests WHERE tenant_id = ?', [tenantId]);

    // 2. the children whose foreign key has no delete rule
    for (const table of BLOCKING_CHILDREN) {
      removed[table] = count(table, tenantId);
      if (removed[table] > 0) db.run(`DELETE FROM ${table} WHERE tenant_id = ?`, [tenantId]);
    }

    // 3. the tenant row, and with it the forty-six tables that cascade
    db.run('DELETE FROM tenants WHERE id = ?', [tenantId]);

    // 4. the orphans, which nothing cascaded
    for (const table of ORPHANS) {
      removed[table] = count(table, tenantId);
      if (removed[table] > 0) db.run(`DELETE FROM ${table} WHERE tenant_id = ?`, [tenantId]);
    }

    // 5. the owner, only when he owns nothing else
    const ownerId = tenant.owner_user_id;
    if (ownerId) {
      const others = Number((db.get('SELECT count(*) AS n FROM tenants WHERE owner_user_id = ?', [ownerId]) || {}).n || 0);
      if (others === 0) {
        removed.users = 1;
        db.run('DELETE FROM users WHERE id = ?', [ownerId]);
      } else {
        removed.users = 0;
      }
    }
  });

  // The trail outlives the tenant, so it is written after the rows are gone.
  try {
    require('../core/audit').log(req, {
      action: 'tenant.purged',
      entityType: 'tenant',
      entityId: tenantId,
      tenantId: null,
      meta: { slug: tenant.slug, name: tenant.name, actor: actor ? actor.id : null, removed }
    });
  } catch (err) {
    // the purge happened; a missing trail line must not undo it
  }

  return { slug: tenant.slug, name: tenant.name, removed, kept: ['audit_logs'] };
}

module.exports = { inspect, purge, ORPHANS, BLOCKING_CHILDREN };
