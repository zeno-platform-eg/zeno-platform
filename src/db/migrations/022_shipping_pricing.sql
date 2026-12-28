-- Shipping pricing: the geographic layer, the rules per zone, and the quote a
-- shopper sees before confirming an order.
--
-- The carrier's own coverage (governorate, city, zone) is imported as data, so a
-- merchant's delivery zone can point at a real carrier zone instead of at a
-- string typed by hand. Nothing here claims a carrier is connected: the import
-- only runs when a real call to that carrier answered.

ALTER TABLE shipping_zones ADD COLUMN governorate TEXT;
ALTER TABLE shipping_zones ADD COLUMN carrier_code TEXT;
ALTER TABLE shipping_zones ADD COLUMN carrier_zone_id TEXT;
-- Who pays the delivery cost. The merchant controls this per zone.
ALTER TABLE shipping_zones ADD COLUMN who_pays TEXT NOT NULL DEFAULT 'customer'
  CHECK (who_pays IN ('customer', 'merchant'));
-- Fees that sit on top of the base price, each one a number the merchant sets.
ALTER TABLE shipping_zones ADD COLUMN cod_fee INTEGER NOT NULL DEFAULT 0 CHECK (cod_fee >= 0);
ALTER TABLE shipping_zones ADD COLUMN is_remote INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shipping_zones ADD COLUMN remote_fee INTEGER NOT NULL DEFAULT 0 CHECK (remote_fee >= 0);
ALTER TABLE shipping_zones ADD COLUMN base_weight_g INTEGER NOT NULL DEFAULT 1000 CHECK (base_weight_g >= 0);
ALTER TABLE shipping_zones ADD COLUMN fee_per_kg INTEGER NOT NULL DEFAULT 0 CHECK (fee_per_kg >= 0);
ALTER TABLE shipping_zones ADD COLUMN free_items INTEGER NOT NULL DEFAULT 0 CHECK (free_items >= 0);
ALTER TABLE shipping_zones ADD COLUMN extra_item_fee INTEGER NOT NULL DEFAULT 0 CHECK (extra_item_fee >= 0);

CREATE TABLE IF NOT EXISTS carrier_coverage (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  carrier        TEXT NOT NULL,
  governorate_id TEXT,
  governorate    TEXT,
  city_id        TEXT,
  city           TEXT,
  zone_id        TEXT,
  zone_name      TEXT,
  imported_at    TEXT NOT NULL,
  UNIQUE (tenant_id, carrier, city_id, zone_id)
);

CREATE INDEX IF NOT EXISTS idx_coverage_tenant ON carrier_coverage(tenant_id, carrier, city);

-- The exact breakdown a shopper agreed to, kept with the order. A later change
-- to the merchant's rules must never rewrite what an order was priced at.
ALTER TABLE orders ADD COLUMN shipping_breakdown TEXT;
ALTER TABLE orders ADD COLUMN shipping_cost INTEGER NOT NULL DEFAULT 0;
