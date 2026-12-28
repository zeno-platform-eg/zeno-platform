-- Failed deliveries, retries and returns.
--
-- A failed attempt is a fact with a reason, a date and a note from the courier.
-- The shipment keeps every attempt, not just the last one, and a return is a
-- document of its own: what came back, what was good, what was damaged, and what
-- was refunded.

CREATE TABLE IF NOT EXISTS delivery_attempts (
  id           TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  shipment_id  TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  attempt_no   INTEGER NOT NULL,
  outcome      TEXT NOT NULL CHECK (outcome IN ('failed', 'postponed', 'delivered', 'refused')),
  reason_code  TEXT,
  reason_text  TEXT,
  courier_note TEXT,
  attempted_at TEXT NOT NULL,
  next_attempt_at TEXT,
  created_at   TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attempts_shipment ON delivery_attempts(shipment_id, attempted_at);

ALTER TABLE shipments ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shipments ADD COLUMN next_attempt_at TEXT;
ALTER TABLE shipments ADD COLUMN failure_reason TEXT;
ALTER TABLE shipments ADD COLUMN return_status TEXT;
ALTER TABLE shipments ADD COLUMN return_requested_at TEXT;
ALTER TABLE shipments ADD COLUMN return_received_at TEXT;

CREATE TABLE IF NOT EXISTS order_returns (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id       TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  shipment_id    TEXT,
  number         TEXT NOT NULL,
  reason         TEXT,
  status         TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'in_transit', 'received', 'inspected', 'refunded', 'closed')),
  refund_amount  INTEGER NOT NULL DEFAULT 0,
  refund_method  TEXT,
  refunded_at    TEXT,
  received_at    TEXT,
  inspected_at   TEXT,
  notes          TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  UNIQUE (tenant_id, number)
);

CREATE INDEX IF NOT EXISTS idx_returns_tenant ON order_returns(tenant_id, status);

CREATE TABLE IF NOT EXISTS order_return_items (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  return_id     TEXT NOT NULL REFERENCES order_returns(id) ON DELETE CASCADE,
  order_item_id TEXT NOT NULL,
  product_id    TEXT,
  name          TEXT,
  quantity      INTEGER NOT NULL DEFAULT 0,
  unit_price    INTEGER NOT NULL DEFAULT 0,
  condition     TEXT CHECK (condition IN ('good', 'damaged')),
  restocked     INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_return_items ON order_return_items(return_id);
