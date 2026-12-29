-- Roles are data, and a tenant owns its own.
--
-- A system role has tenant_id NULL and ships with the platform. A role the owner
-- builds has his tenant_id on it, lives in the same table, and is granted
-- permissions through the same role_permissions rows the platform's roles use —
-- so enforcement needs no new path and nothing is hard-coded in the code.
ALTER TABLE roles ADD COLUMN IF NOT EXISTS tenant_id TEXT;
CREATE INDEX IF NOT EXISTS idx_roles_tenant ON roles(tenant_id);

-- A key the owner defines for something only his business cares about. It lives
-- in the same catalogue as the platform's permissions and is checked the same way.
ALTER TABLE permissions ADD COLUMN IF NOT EXISTS tenant_id TEXT;
