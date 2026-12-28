-- The appearance a person chose: identity, mode and performance level.
--
-- Stored per user so a merchant who picks the emerald identity on his phone
-- opens his laptop in it too. One row per user; the newest choice wins.
CREATE TABLE IF NOT EXISTS user_appearance (
  user_id     TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  theme       TEXT NOT NULL CHECK (theme IN ('blue','green')),
  mode        TEXT NOT NULL CHECK (mode IN ('dark','light')),
  performance TEXT NOT NULL CHECK (performance IN ('light','balanced','immersive')),
  updated_at  TEXT NOT NULL
);
