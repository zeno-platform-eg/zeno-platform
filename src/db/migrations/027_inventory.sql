-- Warehouses, stock levels and the stock ledger.
--
-- Until now a product carried one number: products.stock. That number cannot
-- say which warehouse holds what, cannot show why it changed, and cannot be
-- counted. Here the stock becomes a ledger: a level per warehouse and product,
-- and an append-only movement for every change with its reason and its actor.
--
-- products.stock stays, and is kept equal to the sum of the levels, so every
-- screen and every existing rule that reads it keeps working unchanged.

CREATE TABLE IF NOT EXISTS warehouses (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  code       TEXT,
  address    TEXT,
  phone      TEXT,
  is_default INTEGER NOT NULL DEFAULT 0,
  is_active  INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_warehouses_tenant ON warehouses(tenant_id, is_active);

CREATE TABLE IF NOT EXISTS inventory_levels (
  tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  warehouse_id  TEXT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  product_id    TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  qty           INTEGER NOT NULL DEFAULT 0,
  reorder_point INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (tenant_id, warehouse_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_levels_product ON inventory_levels(tenant_id, product_id);

CREATE TABLE IF NOT EXISTS inventory_movements (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  warehouse_id   TEXT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  product_id     TEXT NOT NULL,
  delta          INTEGER NOT NULL,
  qty_after      INTEGER NOT NULL,
  reason         TEXT NOT NULL,
  reference_type TEXT,
  reference_id   TEXT,
  note           TEXT,
  actor_user_id  TEXT,
  actor_name     TEXT,
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_movements_tenant ON inventory_movements(tenant_id, created_at);

INSERT OR IGNORE INTO permissions (key, scope, category, name_ar, name_en) VALUES
  ('app.inventory.view', 'tenant', 'inventory', 'عرض المخزون', 'View inventory'),
  ('app.inventory.manage', 'tenant', 'inventory', 'إدارة المخزون', 'Manage inventory');

INSERT OR IGNORE INTO role_permissions (role_key, permission_key)
SELECT r.key, p.key
  FROM roles r
  CROSS JOIN (SELECT 'app.inventory.view' AS key UNION SELECT 'app.inventory.manage') p
 WHERE r.key IN ('owner', 'admin', 'warehouse_manager', 'seller_owner');
