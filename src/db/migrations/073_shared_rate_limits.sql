-- A rate limit that survives more than one process.
--
-- The limiter in src/core/security.js counts in memory, which is correct while
-- one process serves every request and wrong the moment there are two: each
-- process counts its own attempts, so a password guess gets three times the
-- tries and the window resets per worker. Login, registration, set-password and
-- the courier sign-in are counted here instead, in one row per key per window,
-- so the number that refuses a login is the same number in every process.
CREATE TABLE IF NOT EXISTS rate_limits (
  key          text        NOT NULL,
  window_start bigint      NOT NULL,
  hits         integer     NOT NULL DEFAULT 0,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key, window_start)
);

CREATE INDEX IF NOT EXISTS rate_limits_updated_idx ON rate_limits (updated_at);
