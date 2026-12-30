-- إعدادات السياسة: the defaults that decide an order before anyone thinks, and
-- the statuses the office runs on.
--
-- Three numbers decide most of an order: what shipping costs when nobody priced
-- it, what a courier earns per delivery when nobody said, and what a product
-- costs when the merchant leaves the price empty. One row per tenant holds them,
-- with the list of statuses at which a courier earns.
--
-- A custom status is the office's own: it says how its money is collected and
-- whether it counts as finished, because those two answers decide the courier's
-- day sheet and the order's completion.
--
-- MIGRATION NUMBER: provisional. The pusher renumbers it; scripts/backup.js
-- applies later migrations by their numeric prefix.

CREATE TABLE IF NOT EXISTS ship_policy (
  tenant_id                 TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  default_shipping_price    INTEGER NOT NULL DEFAULT 0,
  default_courier_commission INTEGER NOT NULL DEFAULT 0,
  default_product_price     INTEGER NOT NULL DEFAULT 0,
  commission_statuses       TEXT,
  updated_at                TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ship_statuses (
  tenant_id         TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key               TEXT NOT NULL,
  name_ar           TEXT NOT NULL,
  name_en           TEXT NOT NULL,
  sort_order        INTEGER NOT NULL DEFAULT 100,
  collection_method TEXT NOT NULL DEFAULT 'cash' CHECK (collection_method IN ('cash', 'prepaid', 'none')),
  counts_completed  INTEGER NOT NULL DEFAULT 0,
  is_active         INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT NOT NULL,
  PRIMARY KEY (tenant_id, key)
);
