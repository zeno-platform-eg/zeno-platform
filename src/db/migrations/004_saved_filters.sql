-- Saved named filters per user and resource (§2 of the 27 Dec review: a manager
-- must be able to save a view and come back to it).
CREATE TABLE IF NOT EXISTS saved_filters (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  surface    TEXT NOT NULL CHECK (surface IN ('control', 'app')),
  resource   TEXT NOT NULL,
  name       TEXT NOT NULL,
  query_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, resource, name)
);
CREATE INDEX IF NOT EXISTS idx_saved_filters_user ON saved_filters(user_id, resource);
