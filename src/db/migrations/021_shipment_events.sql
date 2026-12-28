-- Carrier webhooks and the shipment event history.
--
-- The rule this schema enforces: a shipment's status is derived from an
-- append-only history of events, never overwritten in place. A webhook that
-- arrives twice writes nothing new; an event that arrives late is kept in the
-- history but cannot move the shipment backwards.

CREATE TABLE IF NOT EXISTS shipment_events (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  shipment_id     TEXT REFERENCES shipments(id) ON DELETE SET NULL,
  carrier         TEXT NOT NULL,
  tracking_number TEXT,
  status_raw      TEXT NOT NULL,
  status          TEXT NOT NULL,
  message         TEXT,
  occurred_at     TEXT NOT NULL,
  received_at     TEXT NOT NULL,
  source          TEXT NOT NULL CHECK (source IN ('webhook', 'sync', 'manual')),
  dedupe_key      TEXT NOT NULL,
  raw_payload     TEXT,
  UNIQUE (tenant_id, carrier, dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_shipment_events_shipment ON shipment_events(shipment_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_shipment_events_tenant ON shipment_events(tenant_id, received_at);
CREATE INDEX IF NOT EXISTS idx_shipment_events_tracking ON shipment_events(tenant_id, carrier, tracking_number);

-- The registered endpoint at the carrier, with the secret we chose. The
-- carrier does not sign its webhooks, so the shared header is the only proof
-- that a request came from it; the secret is stored encrypted like an API key.
CREATE TABLE IF NOT EXISTS carrier_webhooks (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  carrier       TEXT NOT NULL,
  endpoint_url  TEXT NOT NULL,
  secret_cipher TEXT NOT NULL,
  remote_id     TEXT,
  subscribed_to TEXT,
  status        TEXT NOT NULL DEFAULT 'not_registered',
  last_error    TEXT,
  last_event_at TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  UNIQUE (tenant_id, carrier)
);

ALTER TABLE shipments ADD COLUMN status_at TEXT;
ALTER TABLE shipments ADD COLUMN status_source TEXT;
-- When the carrier's own label document was pulled. The ZENO waybill stays as
-- the fallback; label_url itself already exists.
ALTER TABLE shipments ADD COLUMN label_fetched_at TEXT;
