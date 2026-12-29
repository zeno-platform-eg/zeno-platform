-- The one-click connect: ZENO's own Supabase OAuth app, and the grant it earns.
--
-- The manual path stays exactly as it was (030, 031, 061): paste a project URL,
-- a service key and a connection string, verify, provision, copy, switch. This
-- migration adds the path beside it: the Founder presses one button, approves
-- ZENO on Supabase, picks the project he made for that client, and the platform
-- derives the same three values for itself and runs the same attach.
--
--   supabase_ref / supabase_org / supabase_region   which project, whose, where
--   oauth_*_cipher                                  the grant for that project,
--                                                   encrypted like every other key
--   oauth_projects                                  the projects the grant can
--                                                   reach, while he is choosing one
ALTER TABLE tenant_databases ADD COLUMN IF NOT EXISTS supabase_ref text;
ALTER TABLE tenant_databases ADD COLUMN IF NOT EXISTS supabase_org text;
ALTER TABLE tenant_databases ADD COLUMN IF NOT EXISTS supabase_region text;
ALTER TABLE tenant_databases ADD COLUMN IF NOT EXISTS oauth_access_cipher text;
ALTER TABLE tenant_databases ADD COLUMN IF NOT EXISTS oauth_refresh_cipher text;
ALTER TABLE tenant_databases ADD COLUMN IF NOT EXISTS oauth_expires_at text;
ALTER TABLE tenant_databases ADD COLUMN IF NOT EXISTS oauth_scope text;
ALTER TABLE tenant_databases ADD COLUMN IF NOT EXISTS oauth_projects text;

-- One row per connect attempt, and the row is what makes the callback safe.
--
--   state         the value we sent to Supabase and expect back, single use
--   tenant_id     the tenant the attempt belongs to; a callback carrying a
--                 state from another tenant is refused, never redirected
--   user_id       the Founder who pressed the button
--   session_id    the session that pressed it; a different session is refused
--   code_verifier the PKCE verifier for this attempt only
--   expires_at    ten minutes from the press; after that the state is dead
CREATE TABLE IF NOT EXISTS supabase_oauth_states (
  state text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id text,
  code_verifier text NOT NULL,
  redirect_uri text NOT NULL,
  created_at text NOT NULL,
  expires_at text NOT NULL,
  used_at text,
  used_session text,
  failed_reason text
);

CREATE INDEX IF NOT EXISTS idx_supabase_oauth_states_expiry ON supabase_oauth_states (expires_at);
CREATE INDEX IF NOT EXISTS idx_supabase_oauth_states_tenant ON supabase_oauth_states (tenant_id, created_at);
