-- The client list stops guessing. A client row used to be matched to a request
-- by phone and email strings; the ids are written now, at the moment the
-- platform creates the account and the tenant.
ALTER TABLE client_registrations ADD COLUMN IF NOT EXISTS user_id text;
ALTER TABLE client_registrations ADD COLUMN IF NOT EXISTS tenant_id text;

CREATE INDEX IF NOT EXISTS client_registrations_user_idx ON client_registrations(user_id);
CREATE INDEX IF NOT EXISTS client_registrations_tenant_idx ON client_registrations(tenant_id);
