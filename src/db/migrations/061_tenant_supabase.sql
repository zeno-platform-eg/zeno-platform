-- A tenant's own Supabase project, attached by the Founder from Control.
--
-- 030 and 031 built the manual path: paste a project URL and a key, verify it,
-- create the schema. Nothing ever routed a tenant's rows to it. This migration
-- carries the state the cutover needs.
--
--   status 'provisioned'   the merchant schema is in the project
--   status 'attached'      his rows were copied and counted, and every query
--                          for him now goes to his own project
--   copy_report            what was copied, table by table, and what did not
--                          match, so a failure can be shown and retried
ALTER TABLE tenant_databases ADD COLUMN IF NOT EXISTS attached_at text;
ALTER TABLE tenant_databases ADD COLUMN IF NOT EXISTS attached_by text REFERENCES users(id);
ALTER TABLE tenant_databases ADD COLUMN IF NOT EXISTS copy_report text;
ALTER TABLE tenant_databases ADD COLUMN IF NOT EXISTS last_test text;

ALTER TABLE tenant_databases DROP CONSTRAINT IF EXISTS tenant_databases_status_check;
ALTER TABLE tenant_databases ADD CONSTRAINT tenant_databases_status_check
  CHECK (status IN ('none', 'pending', 'verified', 'failed', 'disabled', 'provisioned', 'attached'));

-- One project belongs to one tenant. Without this, a second tenant could be
-- pointed at a project that already holds somebody's orders.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_tenant_databases_project_url
  ON tenant_databases (project_url) WHERE status = 'attached';
