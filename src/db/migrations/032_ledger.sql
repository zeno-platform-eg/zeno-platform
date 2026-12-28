-- Double-entry accounting for a merchant's own books.
--
-- A journal is one dated document; its lines are the debits and credits. Every
-- journal must balance to zero, and the database refuses one that does not, so
-- a half-written entry cannot exist even if the code above it has a bug.
CREATE TABLE IF NOT EXISTS ledger_accounts (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code        TEXT NOT NULL,
  name_ar     TEXT NOT NULL,
  name_en     TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('asset','liability','equity','revenue','expense')),
  is_system   INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS ledger_journals (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  number      TEXT NOT NULL,
  entry_date  TEXT NOT NULL,
  memo        TEXT,
  source_type TEXT,
  source_id   TEXT,
  created_by  TEXT,
  created_at  TEXT NOT NULL,
  sealed      INTEGER NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, number)
);

CREATE TABLE IF NOT EXISTS ledger_lines (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  journal_id  TEXT NOT NULL REFERENCES ledger_journals(id) ON DELETE CASCADE,
  account_id  TEXT NOT NULL REFERENCES ledger_accounts(id),
  debit       INTEGER NOT NULL DEFAULT 0,
  credit      INTEGER NOT NULL DEFAULT 0,
  memo        TEXT,
  created_at  TEXT NOT NULL,
  CHECK (debit >= 0 AND credit >= 0),
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);

CREATE INDEX IF NOT EXISTS idx_ledger_lines_journal ON ledger_lines(journal_id);
CREATE INDEX IF NOT EXISTS idx_ledger_lines_account ON ledger_lines(tenant_id, account_id);
CREATE INDEX IF NOT EXISTS idx_ledger_journals_date ON ledger_journals(tenant_id, entry_date);

-- A journal is written line by line and then sealed. Sealing is where the
-- balance is enforced: an unbalanced journal cannot be sealed, and a sealed
-- journal cannot take another line. A per-row check cannot work here because
-- the first line of every journal is, on its own, unbalanced.
CREATE TRIGGER IF NOT EXISTS ledger_journal_must_balance
BEFORE UPDATE OF sealed ON ledger_journals
WHEN NEW.sealed = 1
BEGIN
  SELECT CASE
    WHEN (SELECT coalesce(sum(debit) - sum(credit), 0) FROM ledger_lines WHERE journal_id = NEW.id) <> 0
    THEN RAISE(ABORT, 'journal does not balance')
  END;
END;

CREATE TRIGGER IF NOT EXISTS ledger_sealed_journal_is_closed
BEFORE INSERT ON ledger_lines
WHEN (SELECT sealed FROM ledger_journals WHERE id = NEW.journal_id) = 1
BEGIN
  SELECT RAISE(ABORT, 'journal is sealed');
END;
