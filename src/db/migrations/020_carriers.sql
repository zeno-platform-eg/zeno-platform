-- Carrier connections.
--
-- A carrier is never shown as connected because a row exists: the row records
-- what was saved and what the last real call answered. The key is stored
-- encrypted, the raw response of every call is kept so a merchant or the Founder
-- can see exactly what the carrier said, and a shipment keeps the carrier's own
-- identifiers beside the waybill the merchant can print.

CREATE TABLE IF NOT EXISTS carrier_connections (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  carrier         TEXT NOT NULL,
  environment     TEXT NOT NULL DEFAULT 'staging' CHECK (environment IN ('staging', 'production')),
  api_key_cipher  TEXT,
  zone_id         TEXT,
  package_size    INTEGER NOT NULL DEFAULT 1,
  status          TEXT NOT NULL DEFAULT 'not_connected'
                  CHECK (status IN ('not_connected', 'connected', 'error')),
  last_tested_at  TEXT,
  last_error      TEXT,
  connected_at    TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  UNIQUE (tenant_id, carrier)
);

CREATE TABLE IF NOT EXISTS carrier_logs (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL,
  carrier        TEXT NOT NULL,
  method         TEXT NOT NULL,
  endpoint       TEXT NOT NULL,
  status_code    INTEGER,
  request_body   TEXT,
  response_body  TEXT,
  error          TEXT,
  created_at     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_carrier_logs ON carrier_logs(tenant_id, carrier, created_at);

ALTER TABLE shipments ADD COLUMN carrier_code TEXT;
ALTER TABLE shipments ADD COLUMN carrier_order_id TEXT;
ALTER TABLE shipments ADD COLUMN label_url TEXT;
ALTER TABLE shipments ADD COLUMN last_synced_at TEXT;

-- A waybill number is a carrier's document: once recorded it is not silently
-- replaced. The status and the sync time may change; the number may not.
CREATE TRIGGER IF NOT EXISTS shipments_tracking_immutable
BEFORE UPDATE OF tracking_number ON shipments
WHEN OLD.tracking_number IS NOT NULL AND NEW.tracking_number IS NOT NULL AND NEW.tracking_number <> OLD.tracking_number
BEGIN
  SELECT RAISE(ABORT, 'a recorded waybill number cannot be replaced');
END;

INSERT OR IGNORE INTO permissions (key, scope, category, name_ar, name_en) VALUES
  ('app.shipping.carriers', 'tenant', 'shipping', 'ربط شركات الشحن', 'Connect shipping carriers');

-- Connecting a carrier spends the merchant's money at that carrier, so it is the
-- owner's decision (and the shipping owner's, where that role runs the desk).
INSERT OR IGNORE INTO role_permissions (role_key, permission_key) VALUES
  ('owner', 'app.shipping.carriers'),
  ('shipping_owner', 'app.shipping.carriers'),
  ('shipping_manager', 'app.shipping.carriers');
