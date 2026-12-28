-- The shipment lifecycle: a configurable catalogue of states, and a transition
-- log that cannot be edited silently.
--
-- The legacy `shipments.status` column stays, because the counter, the storefront
-- and the carrier webhooks read it. `lifecycle_status` carries the full state
-- vocabulary beside it and is what the Ship screens show. The two are kept in
-- step by the lifecycle service, never by hand.

CREATE TABLE IF NOT EXISTS shipment_status_catalog (
  key        TEXT PRIMARY KEY,
  name_ar    TEXT NOT NULL,
  name_en    TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  is_terminal INTEGER NOT NULL DEFAULT 0,
  is_active  INTEGER NOT NULL DEFAULT 1
);

INSERT OR IGNORE INTO shipment_status_catalog (key, name_ar, name_en, sort_order, is_terminal) VALUES
  ('new', 'جديدة', 'New', 10, 0),
  ('confirmed', 'مؤكدة', 'Confirmed', 20, 0),
  ('awaiting_pickup', 'في انتظار الاستلام', 'Awaiting pickup', 30, 0),
  ('picked_up', 'تم الاستلام', 'Picked up', 40, 0),
  ('at_sorting_centre', 'في مركز الفرز', 'At sorting centre', 50, 0),
  ('in_transit', 'في الطريق', 'In transit', 60, 0),
  ('arrived_branch', 'وصلت للفرع', 'Arrived at branch', 70, 0),
  ('with_courier', 'مع المندوب', 'With courier', 80, 0),
  ('out_for_delivery', 'خرجت للتسليم', 'Out for delivery', 90, 0),
  ('delivered', 'تم التسليم', 'Delivered', 100, 1),
  ('postponed', 'مؤجلة', 'Postponed', 110, 0),
  ('delivery_failed', 'فشل التسليم', 'Delivery failed', 120, 0),
  ('refused', 'مرفوضة', 'Refused', 130, 0),
  ('returned', 'مرتجع', 'Returned', 140, 1),
  ('under_review', 'تحت المراجعة', 'Under review', 150, 0),
  ('cancelled', 'ملغاة', 'Cancelled', 160, 1);

ALTER TABLE shipments ADD COLUMN lifecycle_status TEXT;
ALTER TABLE shipments ADD COLUMN status_changed_at TEXT;
ALTER TABLE shipments ADD COLUMN tariff_snapshot TEXT;

-- Every existing shipment starts where its legacy status says it is.
UPDATE shipments SET lifecycle_status = CASE status
    WHEN 'delivered' THEN 'delivered'
    WHEN 'refused' THEN 'refused'
    WHEN 'postponed' THEN 'postponed'
    WHEN 'out_for_delivery' THEN 'out_for_delivery'
    WHEN 'cancelled' THEN 'cancelled'
    WHEN 'returned' THEN 'returned'
    ELSE 'new'
  END
 WHERE lifecycle_status IS NULL;

CREATE INDEX IF NOT EXISTS idx_shipments_lifecycle ON shipments(tenant_id, lifecycle_status);

-- The transition log. Append-only, and chained: each row carries the hash of the
-- row before it, so removing or editing a row breaks the chain and verifyChain
-- says so.
CREATE TABLE IF NOT EXISTS shipment_transitions (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  shipment_id   TEXT NOT NULL,
  from_status   TEXT,
  to_status     TEXT NOT NULL,
  reason        TEXT,
  actor_user_id TEXT,
  actor_name    TEXT,
  actor_role    TEXT,
  source        TEXT NOT NULL DEFAULT 'manual',
  created_at    TEXT NOT NULL,
  prev_hash     TEXT,
  hash          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_transitions_shipment ON shipment_transitions(tenant_id, shipment_id, created_at);
