-- Signing in as a customer, from Control.
--
-- The Founder sometimes has to see exactly what the merchant sees. The session
-- that opens is an ordinary tenant session, marked with who opened it, and the
-- workspace shows a bar saying so until it is closed.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS impersonated_by text;
