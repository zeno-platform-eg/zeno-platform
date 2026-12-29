-- المدفوع جزئيًا: an order the customer has part-paid.
--
-- A part payment is a state of the shipment, not a note on a COD row: the
-- parcel carries what came in and what is still owed, the office has a queue of
-- the parcels sitting in that state, and the dashboard counts them.
--
-- paid_amount is what has actually been received against the parcel. It is
-- never above cod_amount, and it accumulates: a customer may pay in two goes.

ALTER TABLE shipments ADD COLUMN IF NOT EXISTS paid_amount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS paid_note TEXT;
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS paid_at TEXT;

CREATE INDEX IF NOT EXISTS idx_shipments_partial ON shipments(tenant_id, paid_amount);
