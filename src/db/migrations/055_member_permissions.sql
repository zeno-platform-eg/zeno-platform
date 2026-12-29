-- Per-person permissions on top of the role.
--
-- A role is the starting set; a row here either grants one more permission or
-- takes one away, for that member only. Nothing is stored as "the full list",
-- so a role that gains a permission later still reaches everyone who did not
-- have it switched off by hand.
CREATE TABLE IF NOT EXISTS member_permissions (
  member_id      TEXT NOT NULL REFERENCES tenant_members(id) ON DELETE CASCADE,
  permission_key TEXT NOT NULL REFERENCES permissions(key) ON DELETE CASCADE,
  allowed        INTEGER NOT NULL CHECK (allowed IN (0, 1)),
  updated_at     TEXT NOT NULL,
  PRIMARY KEY (member_id, permission_key)
);
CREATE INDEX IF NOT EXISTS idx_member_permissions_member ON member_permissions(member_id);

-- A staff account signs in with a username or an email; both are unique per user.
ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;
