'use strict';
/**
 * The three questions the Founder asks every morning, answered across every
 * tenant at once instead of by opening them one by one:
 *   · which subscriptions are about to end,
 *   · which invoices are still unpaid,
 *   · which tenant databases failed their check.
 *
 * Control's landing shows one flat tab per question. Nothing here writes.
 */
const db = require('../db');

function attention() {
  const soon = new Date(Date.now() + 7 * 86400_000).toISOString();
  const expiring = db.all(
    `SELECT t.id, t.name, t.slug, s.status, s.trial_ends_at, s.current_period_end,
            p.name_ar, p.name_en, u.email AS owner_email, u.phone AS owner_phone
       FROM subscriptions s
       JOIN tenants t ON t.id = s.tenant_id
       LEFT JOIN plans p ON p.id = s.plan_id
       LEFT JOIN users u ON u.id = t.owner_user_id
      WHERE s.status IN ('trial','active')
        AND s.created_at = (SELECT max(s2.created_at) FROM subscriptions s2 WHERE s2.tenant_id = t.id)
        AND coalesce(s.trial_ends_at, s.current_period_end) IS NOT NULL
        AND coalesce(s.trial_ends_at, s.current_period_end) <= ?
      ORDER BY coalesce(s.trial_ends_at, s.current_period_end)`,
    [soon]
  );
  const unpaid = db.all(
    `SELECT i.number, i.total, i.currency, i.status, i.issued_at, i.due_at,
            t.id AS tenant_id, t.name AS tenant_name
       FROM platform_invoices i JOIN tenants t ON t.id = i.tenant_id
      WHERE i.status IN ('open','draft')
      ORDER BY i.issued_at`
  );
  let failedDatabases = [];
  try {
    failedDatabases = db.all(
      `SELECT t.id, t.name, t.slug, d.status, d.last_checked_at
         FROM tenant_databases d JOIN tenants t ON t.id = d.tenant_id
        WHERE d.status IN ('failed','pending')
        ORDER BY d.last_checked_at`
    );
  } catch (err) {
    failedDatabases = [];
  }
  return { expiring, unpaid, failedDatabases };
}

module.exports = { attention };
