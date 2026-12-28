-- Shipping: delivery zones with their own price, and shipments per order.
--
-- A zone is a named group of cities with one fee and one free-shipping
-- threshold. The fee a shopper is charged is resolved from the zone their city
-- falls in, so the number on the checkout is the merchant's rule and not a
-- value typed per order. Carriers are not connected here: a shipment carries
-- whatever waybill and tracking number the merchant's carrier gave them, and
-- nothing in this table claims a carrier integration exists.

CREATE TABLE IF NOT EXISTS shipping_zones (
  id           TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  cities       TEXT NOT NULL DEFAULT '',
  fee          INTEGER NOT NULL DEFAULT 0 CHECK (fee >= 0),
  free_over    INTEGER,
  eta_days_min INTEGER,
  eta_days_max INTEGER,
  is_active    INTEGER NOT NULL DEFAULT 1,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE (tenant_id, name)
);

CREATE INDEX IF NOT EXISTS idx_zones_tenant ON shipping_zones(tenant_id, sort_order);

CREATE TABLE IF NOT EXISTS shipments (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id        TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  carrier_name    TEXT,
  tracking_number TEXT,
  waybill_url     TEXT,
  status          TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'out_for_delivery', 'delivered', 'refused', 'postponed')),
  cost            INTEGER NOT NULL DEFAULT 0 CHECK (cost >= 0),
  cod_amount      INTEGER NOT NULL DEFAULT 0 CHECK (cod_amount >= 0),
  notes           TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_shipments_order ON shipments(order_id);
CREATE INDEX IF NOT EXISTS idx_shipments_tenant ON shipments(tenant_id, status);
