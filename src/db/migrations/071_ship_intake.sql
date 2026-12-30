-- الاستلام: the desk takes a parcel in by hand.
--
-- A shipping company receives parcels that never had a shop order: a walk-in
-- customer at the counter, and the day's list handed over on a spreadsheet.
-- Those parcels are still bookings in the company's own book — who it goes to,
-- what is inside, what the courier collects — so intake writes the order and
-- its parcel together. Inventing a second kind of parcel that only the desk
-- knows about would leave the COD report, the settlements, the courier runs and
-- the waybill reading half a parcel.
--
-- `source` is what tells the two apart afterwards: a parcel that came from a
-- shop order, and one the office wrote itself. Nothing is deleted or rewritten
-- by this migration: every existing row becomes 'store' / 'order'.

ALTER TABLE orders ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'store';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS area TEXT;

ALTER TABLE shipments ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'order';
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS weight_g INTEGER;
-- The merchant's name as the clerk typed it, for a parcel that belongs to a
-- merchant who is not (yet) a row in the company's merchant list.
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS merchant_name TEXT;
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS created_by TEXT;

-- The desk numbers its own paper: a waybill for every parcel it takes in, and an
-- order number for the parcel's booking in its own book. Both come from the same
-- counter table the counter sales use, so a number is never handed out twice.
ALTER TABLE document_counters DROP CONSTRAINT IF EXISTS document_counters_kind_check;
ALTER TABLE document_counters ADD CONSTRAINT document_counters_kind_check
  CHECK (kind IN ('invoice', 'return', 'ship_intake', 'ship_waybill'));

CREATE INDEX IF NOT EXISTS idx_orders_source ON orders(tenant_id, source);
CREATE INDEX IF NOT EXISTS idx_shipments_source ON shipments(tenant_id, source);
