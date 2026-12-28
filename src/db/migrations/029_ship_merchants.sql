-- The merchant as a party inside Ship.
--
-- A shipping company has merchants who hand it parcels. Each one is a party in
-- the shipping system with his own price per parcel, his own opening balance and
-- his own statement, independent of whether he also runs a ZENO Store.
-- Shipments carry the merchant they belong to, so the statement is computed
-- from real shipments rather than from a typed total.

CREATE TABLE IF NOT EXISTS ship_merchants (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  phone             TEXT,
  email             TEXT,
  address           TEXT,
  area              TEXT,
  branch            TEXT,
  shipping_rate     INTEGER NOT NULL DEFAULT 0,
  opening_balance   INTEGER NOT NULL DEFAULT 0,
  can_create_orders INTEGER NOT NULL DEFAULT 0,
  is_active         INTEGER NOT NULL DEFAULT 1,
  notes             TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ship_merchants_tenant ON ship_merchants(tenant_id, is_active);

ALTER TABLE shipments ADD COLUMN merchant_id TEXT;
CREATE INDEX IF NOT EXISTS idx_shipments_merchant ON shipments(tenant_id, merchant_id);

INSERT OR IGNORE INTO permissions (key, scope, category, name_ar, name_en) VALUES
  ('app.ship.merchants', 'tenant', 'shipping', 'إدارة تجار الشحن', 'Manage shipping merchants');

INSERT OR IGNORE INTO role_permissions (role_key, permission_key)
SELECT r.key, 'app.ship.merchants'
  FROM roles r
 WHERE r.key IN ('owner', 'admin', 'shipping_owner', 'shipping_manager');
