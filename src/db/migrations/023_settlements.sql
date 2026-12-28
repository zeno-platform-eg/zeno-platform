-- Cash on delivery and settlement.
--
-- The rule this schema enforces: a shipment is not financially settled because
-- its status says delivered. It settles when a statement that contains it is
-- reconciled against a transfer that actually arrived, and the difference
-- between what the carrier should have sent and what it sent is recorded, not
-- rounded away.

CREATE TABLE IF NOT EXISTS carrier_settlements (
  id                 TEXT PRIMARY KEY,
  tenant_id          TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  carrier            TEXT NOT NULL,
  number             TEXT NOT NULL,
  period_from        TEXT NOT NULL,
  period_to          TEXT NOT NULL,
  shipments_count    INTEGER NOT NULL DEFAULT 0,
  order_value        INTEGER NOT NULL DEFAULT 0,
  cod_expected       INTEGER NOT NULL DEFAULT 0,
  cod_collected      INTEGER NOT NULL DEFAULT 0,
  shipping_cost      INTEGER NOT NULL DEFAULT 0,
  cod_fee            INTEGER NOT NULL DEFAULT 0,
  commission         INTEGER NOT NULL DEFAULT 0,
  net_due            INTEGER NOT NULL DEFAULT 0,
  transferred_amount INTEGER,
  difference         INTEGER NOT NULL DEFAULT 0,
  status             TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'transferred', 'closed')),
  expected_date      TEXT,
  transferred_at     TEXT,
  transfer_reference TEXT,
  notes              TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  UNIQUE (tenant_id, number)
);

CREATE INDEX IF NOT EXISTS idx_settlements_tenant ON carrier_settlements(tenant_id, status);

CREATE TABLE IF NOT EXISTS settlement_lines (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  settlement_id TEXT NOT NULL REFERENCES carrier_settlements(id) ON DELETE CASCADE,
  shipment_id   TEXT NOT NULL,
  order_id      TEXT NOT NULL,
  order_number  TEXT,
  tracking      TEXT,
  order_value   INTEGER NOT NULL DEFAULT 0,
  cod_expected  INTEGER NOT NULL DEFAULT 0,
  cod_collected INTEGER NOT NULL DEFAULT 0,
  shipping_cost INTEGER NOT NULL DEFAULT 0,
  cod_fee       INTEGER NOT NULL DEFAULT 0,
  commission    INTEGER NOT NULL DEFAULT 0,
  net_due       INTEGER NOT NULL DEFAULT 0,
  delivered_at  TEXT,
  created_at    TEXT NOT NULL,
  -- One shipment settles once, however many statements are built.
  UNIQUE (tenant_id, shipment_id)
);

CREATE INDEX IF NOT EXISTS idx_settlement_lines ON settlement_lines(settlement_id);

-- What the carrier says it actually collected at the door, when it says
-- anything. NULL means nobody has told us yet; the statement treats a delivered
-- shipment with no figure as having collected what it was supposed to.
ALTER TABLE shipments ADD COLUMN cod_collected INTEGER;
