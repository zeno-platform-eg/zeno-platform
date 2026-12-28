-- The merchant's customer inbox: one thread per customer conversation, and the
-- messages inside it. Nothing here is derived from an order: a thread exists
-- only because a customer wrote, or the merchant started one.
CREATE TABLE IF NOT EXISTS customer_threads (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  customer_id TEXT,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  channel TEXT NOT NULL DEFAULT 'in_app',
  subject TEXT,
  last_message_at TEXT,
  last_message_preview TEXT,
  unread_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_customer_threads_tenant ON customer_threads (tenant_id, last_message_at DESC);

CREATE TABLE IF NOT EXISTS customer_messages (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  direction TEXT NOT NULL,
  body TEXT NOT NULL,
  author_name TEXT,
  created_at TEXT NOT NULL,
  read_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_customer_messages_thread ON customer_messages (thread_id, created_at);
