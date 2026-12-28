-- A client who registers from the front door, before he has a system.
--
-- This is not a system request: it is a person who wants to be a client, with
-- the details the owner needs to reach him. Nothing is created and nothing is
-- approved here; the owner reads the list and does the rest himself.
CREATE TABLE IF NOT EXISTS client_registrations (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  phone       TEXT NOT NULL,
  email       TEXT,
  contact     TEXT,
  system_link TEXT,
  status      TEXT NOT NULL DEFAULT 'new',
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS client_registrations_created ON client_registrations (created_at DESC);
