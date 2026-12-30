-- يومية المندوب: what the office enters at the end of a courier's day.
--
-- Everything else on the sheet is computed from the parcels themselves — orders,
-- deliveries, the cash he collected, his commission and what he owes. The one
-- thing the system cannot know is the cash he actually handed over, so that is
-- the only number stored here, with the day it belongs to and who wrote it.
--
-- MIGRATION NUMBER: 076 is provisional — the pusher renumbers it to whatever
-- live is at. It cannot be left unnumbered: scripts/backup.js applies later
-- migrations by their numeric prefix, so a file without one never runs on a
-- restore and the table is missing from every restored database.

CREATE TABLE IF NOT EXISTS courier_days (
  tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  courier_id    TEXT NOT NULL,
  day           TEXT NOT NULL,
  handed_over   INTEGER NOT NULL DEFAULT 0,
  note          TEXT,
  recorded_by   TEXT REFERENCES users(id),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (tenant_id, courier_id, day)
);

CREATE INDEX IF NOT EXISTS idx_courier_days_tenant_day ON courier_days (tenant_id, day);
