-- تسليم التاجر للشركة: one parcel crossing from a merchant's database to a
-- shipping company's database.
--
-- The merchant and the shipping company may keep their data in two different
-- databases, so a parcel cannot simply be inserted into the other side. What
-- crosses is a record of the handoff itself — who sent what, to whom, and what
-- the shipping desk did with it — and that record belongs to neither tenant's
-- trading data: it is the platform's record of a parcel changing hands.
--
-- Each side writes only its own rows. The merchant writes his shipment in his
-- own database and this row here; the shipping desk reads the rows addressed to
-- it and, when it accepts one, writes the parcel in its own database and marks
-- this row received. Nothing is copied between databases, and no tenant ever
-- reads the other's tables.
--
-- A rejection is a first-class outcome, because it will happen: the row keeps
-- the reason and who gave it, the merchant's own shipment stays where it is,
-- and the merchant sees the reason on his order.

CREATE TABLE IF NOT EXISTS ship_handoffs (
  id                   TEXT PRIMARY KEY,
  merchant_tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ship_tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- The merchant's own shipment row. It lives in his database, so this is a
  -- value he sent, not a foreign key: nothing here points across a database.
  merchant_shipment_id TEXT NOT NULL,
  order_id             TEXT,
  order_number         TEXT,
  customer_name        TEXT NOT NULL,
  phone                TEXT,
  governorate          TEXT,
  area                 TEXT,
  address              TEXT,
  merchant_name        TEXT,
  product              TEXT,
  quantity             INTEGER NOT NULL DEFAULT 1,
  price                INTEGER NOT NULL DEFAULT 0,
  shipping_price       INTEGER NOT NULL DEFAULT 0,
  cod_amount           INTEGER NOT NULL DEFAULT 0,
  weight_g             INTEGER,
  notes                TEXT,
  -- sent → receiving → received, or sent → rejected. `receiving` is the claim a
  -- desk takes before it writes the parcel, so two clerks cannot both accept
  -- the same parcel and a failure puts it back in the queue.
  status               TEXT NOT NULL DEFAULT 'sent'
                       CHECK (status IN ('sent', 'receiving', 'received', 'rejected')),
  sent_at              TEXT NOT NULL,
  answered_at          TEXT,
  answered_by          TEXT,
  reason               TEXT,
  -- The parcel as the shipping company wrote it in its own database.
  received_shipment_id TEXT,
  received_tracking    TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_handoffs_ship ON ship_handoffs(ship_tenant_id, status, sent_at);
CREATE INDEX IF NOT EXISTS idx_handoffs_merchant ON ship_handoffs(merchant_tenant_id, order_id);
CREATE INDEX IF NOT EXISTS idx_handoffs_shipment ON ship_handoffs(merchant_shipment_id);
