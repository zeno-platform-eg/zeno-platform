-- The courier portal: a courier signs in on his own and sees only his parcels.
--
-- A courier is a third principal. Not a workspace user (he has no email, no
-- membership, no workspace) and not platform staff. His session is a `courier`
-- session with its own cookie, so one session store, one expiry rule and one
-- revoke path serve all three surfaces, and a courier cookie cannot reach a
-- workspace route even by typing its URL.

CREATE TABLE IF NOT EXISTS sessions_next (
  id           TEXT PRIMARY KEY,
  user_id      TEXT REFERENCES users(id) ON DELETE CASCADE,
  courier_id   TEXT REFERENCES couriers(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  surface      TEXT NOT NULL CHECK (surface IN ('control', 'app', 'courier')),
  tenant_id    TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  csrf_token   TEXT NOT NULL,
  ip           TEXT,
  user_agent   TEXT,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  revoked_at   TEXT,
  CHECK (user_id IS NOT NULL OR courier_id IS NOT NULL)
);

INSERT INTO sessions_next (id, user_id, courier_id, token_hash, surface, tenant_id, csrf_token, ip, user_agent, created_at, last_seen_at, expires_at, revoked_at)
SELECT id, user_id, NULL, token_hash, surface, tenant_id, csrf_token, ip, user_agent, created_at, last_seen_at, expires_at, revoked_at
  FROM sessions;

DROP TABLE sessions;
ALTER TABLE sessions_next RENAME TO sessions;
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, surface);
CREATE INDEX IF NOT EXISTS idx_sessions_courier ON sessions(courier_id);

-- The courier's own credentials. The PIN is stored the same way a password is
-- (hashed, never in clear), and the phone is stored twice: as the merchant typed
-- it for display, and normalized for sign-in lookup.
ALTER TABLE couriers ADD COLUMN phone_normalized TEXT;
ALTER TABLE couriers ADD COLUMN pin_hash TEXT;
ALTER TABLE couriers ADD COLUMN login_status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE couriers ADD COLUMN failed_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE couriers ADD COLUMN locked_until TEXT;
ALTER TABLE couriers ADD COLUMN last_login_at TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_couriers_phone ON couriers(phone_normalized) WHERE phone_normalized IS NOT NULL;
