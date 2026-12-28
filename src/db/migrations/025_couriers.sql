-- Couriers, their round, and the money they carry.
--
-- A courier belongs to one tenant. A shipment is assigned to at most one courier
-- at a time, and the assignment is what makes the courier's day add up: what he
-- has, what he delivered, what he collected and what he owes back.

CREATE TABLE IF NOT EXISTS couriers (
  id                    TEXT PRIMARY KEY,
  tenant_id             TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name                  TEXT NOT NULL,
  phone                 TEXT,
  commission_per_order  REAL NOT NULL DEFAULT 0,
  opening_balance       REAL NOT NULL DEFAULT 0,
  is_active             INTEGER NOT NULL DEFAULT 1,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_couriers_tenant ON couriers(tenant_id, is_active);

ALTER TABLE shipments ADD COLUMN courier_id TEXT;
ALTER TABLE shipments ADD COLUMN assigned_at TEXT;

CREATE INDEX IF NOT EXISTS idx_shipments_courier ON shipments(tenant_id, courier_id);
