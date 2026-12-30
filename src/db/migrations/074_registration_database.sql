-- The client's own Supabase project is bound to his request, before approval.
--
-- Approval is what creates the tenant, so at the moment the Founder presses
-- «تسجيل» there is no tenant to attach a project to. The project is therefore
-- linked to the request itself — he presses «ربط Supabase», signs in, picks the
-- project he made for this client, and comes back — and approval copies it onto
-- the tenant it creates. No tenant is approved without one.

ALTER TABLE supabase_oauth_states ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE supabase_oauth_states ADD COLUMN IF NOT EXISTS registration_id TEXT;

CREATE INDEX IF NOT EXISTS idx_supabase_oauth_states_registration ON supabase_oauth_states (registration_id, created_at);

CREATE TABLE IF NOT EXISTS registration_databases (
  registration_id text PRIMARY KEY,
  project_ref text,
  project_name text,
  project_region text,
  oauth_access_cipher text,
  oauth_refresh_cipher text,
  oauth_expires_at text,
  oauth_projects text,
  chosen_at text,
  chosen_by text REFERENCES users(id),
  created_at text NOT NULL,
  updated_at text NOT NULL
);
