-- Modules: the four systems are four products.
--
-- A tenant buys modules. What a tenant did not buy does not exist for them: the
-- sidebar is built from this table, and a route belonging to a module the
-- tenant does not hold is refused on the server, not merely left out of a menu.
--
-- Backfill: a subscription on a merchant plan ("store") carried both the
-- storefront and the merchant management screens, so it becomes store + seller.
-- A seller-only plan becomes seller; a ship plan becomes ship. Nothing is
-- granted that the plan did not already include.

CREATE TABLE IF NOT EXISTS tenant_modules (
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  module      TEXT NOT NULL CHECK (module IN ('store', 'seller', 'ship')),
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'cancelled')),
  plan_code   TEXT,
  activated_at TEXT NOT NULL,
  expires_at  TEXT,
  PRIMARY KEY (tenant_id, module)
);

-- Store + Seller come from any merchant plan; a bundle carries everything.
INSERT OR IGNORE INTO tenant_modules (tenant_id, module, status, plan_code, activated_at)
SELECT s.tenant_id, m.module, 'active', p.code, COALESCE(s.created_at, datetime('now'))
  FROM subscriptions s
  JOIN plans p ON p.id = s.plan_id
  JOIN (SELECT 'store' AS module UNION SELECT 'seller') m
 WHERE s.status IN ('trial', 'active')
   AND (p.system = 'store' OR p.system IN ('business', 'business_pro', 'enterprise'));

INSERT OR IGNORE INTO tenant_modules (tenant_id, module, status, plan_code, activated_at)
SELECT s.tenant_id, 'seller', 'active', p.code, COALESCE(s.created_at, datetime('now'))
  FROM subscriptions s JOIN plans p ON p.id = s.plan_id
 WHERE p.system = 'seller' AND s.status IN ('trial', 'active');

INSERT OR IGNORE INTO tenant_modules (tenant_id, module, status, plan_code, activated_at)
SELECT s.tenant_id, 'ship', 'active', p.code, COALESCE(s.created_at, datetime('now'))
  FROM subscriptions s JOIN plans p ON p.id = s.plan_id
 WHERE (p.system = 'ship' OR p.system IN ('business', 'business_pro', 'enterprise'))
   AND s.status IN ('trial', 'active');
