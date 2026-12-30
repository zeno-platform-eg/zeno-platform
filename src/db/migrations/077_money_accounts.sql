-- الإدارة المالية: the office's money accounts, and the withdrawals asked of it.
--
-- The books already exist in double entry (ledger_accounts/journals/lines), with
-- one cash account and one bank account in the fixed chart. An office does not
-- keep one cash box: it keeps the drawer, the safe, and the bank. A money
-- account is therefore a ledger asset account that says which kind it is, and
-- every movement on it is a journal like any other — no second total anywhere.
--
-- MIGRATION NUMBER: provisional. The pusher renumbers it; scripts/backup.js
-- applies later migrations by their numeric prefix, so it cannot be unnumbered.

ALTER TABLE ledger_accounts ADD COLUMN IF NOT EXISTS money_kind TEXT;

CREATE TABLE IF NOT EXISTS money_requests (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  account_id    TEXT NOT NULL,
  amount        INTEGER NOT NULL CHECK (amount > 0),
  reason        TEXT,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'refused')),
  requested_by  TEXT,
  decided_by    TEXT REFERENCES users(id),
  decided_at    TEXT,
  decision_note TEXT,
  journal_id    TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_money_requests_tenant ON money_requests (tenant_id, status);
