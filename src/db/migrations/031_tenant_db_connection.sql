-- The connection string that lets provisioning create the schema.
--
-- The project URL and its API key are enough to verify a project and to read and
-- write rows through its REST API, but they cannot create tables: DDL needs a
-- Postgres connection. It is stored encrypted like the key, and it is only ever
-- used server-side by the provisioning step.
ALTER TABLE tenant_databases ADD COLUMN conn_cipher TEXT;
