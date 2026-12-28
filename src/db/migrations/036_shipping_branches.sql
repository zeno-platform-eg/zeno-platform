-- The shipping company's own branches: where parcels are handed over, and the
-- governorates each one covers. A branch is a real row the desk can add to.
CREATE TABLE IF NOT EXISTS shipping_branches (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  governorates TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_shipping_branches_tenant ON shipping_branches (tenant_id, name);
