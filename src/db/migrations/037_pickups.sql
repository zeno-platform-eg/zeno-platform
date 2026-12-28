-- Pickup requests: a merchant asks the shipping company to collect parcels on a
-- given day, and the desk schedules it. One row per request.
CREATE TABLE IF NOT EXISTS shipping_pickups (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  merchant_name TEXT NOT NULL,
  pickup_date TEXT NOT NULL,
  window_from TEXT,
  window_to TEXT,
  parcels INTEGER NOT NULL DEFAULT 1,
  courier_id TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pickups_tenant ON shipping_pickups (tenant_id, pickup_date);
