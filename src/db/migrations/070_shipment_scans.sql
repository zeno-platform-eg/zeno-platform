-- الاسكان والإسناد: the parcels a clerk has scanned for one courier.
--
-- A scan is staging, not assignment: the parcel keeps no courier until the
-- whole run is handed over, so a mis-scan is deleted instead of reassigned and
-- the office can see what it is about to give a man before it gives it to him.
--
-- One row per parcel: scanning the same barcode twice says so instead of
-- counting it twice.

CREATE TABLE IF NOT EXISTS shipment_scans (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  shipment_id TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  courier_id  TEXT NOT NULL REFERENCES couriers(id) ON DELETE CASCADE,
  barcode     TEXT NOT NULL,
  scanned_by  TEXT,
  scanned_at  TEXT NOT NULL,
  UNIQUE (tenant_id, shipment_id)
);

CREATE INDEX IF NOT EXISTS idx_shipment_scans_courier ON shipment_scans(tenant_id, courier_id, scanned_at);
