-- Per-tenant database provisioning state.
--
-- A tenant runs on the shared database until someone connects a Supabase
-- project for him, and keeps running on it if that never happens. This table
-- records what was offered, what was verified, and — when a check fails — the
-- real reason, so the Control screen can show a failure instead of a tick.
CREATE TABLE IF NOT EXISTS tenant_databases (
  tenant_id      TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  provider       TEXT NOT NULL DEFAULT 'shared'
                 CHECK (provider IN ('shared', 'supabase', 'firebase')),
  project_url    TEXT,
  key_cipher     TEXT,            -- the service key, AES-256-GCM, never returned
  key_last4      TEXT,            -- so a person can recognise which key is stored
  status         TEXT NOT NULL DEFAULT 'none'
                 CHECK (status IN ('none', 'pending', 'verified', 'failed', 'disabled')),
  schema_version INTEGER NOT NULL DEFAULT 0,
  last_checked_at TEXT,
  last_error     TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  updated_by     TEXT REFERENCES users(id)
);
