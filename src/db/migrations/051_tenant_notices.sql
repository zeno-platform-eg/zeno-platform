-- Notices the Founder sends to a tenant, with read receipts.
--
-- A notice belongs to the tenant rather than to one person: the workspace shows
-- it in its notifications, the first open records who read it and when, and
-- Control shows that receipt back to him.
CREATE TABLE IF NOT EXISTS tenant_notices (
  id         text PRIMARY KEY,
  tenant_id  text NOT NULL,
  body       text NOT NULL,
  sent_by    text,
  created_at text NOT NULL,
  read_at    text,
  read_by    text
);

CREATE INDEX IF NOT EXISTS tenant_notices_tenant_idx ON tenant_notices (tenant_id, created_at DESC);
