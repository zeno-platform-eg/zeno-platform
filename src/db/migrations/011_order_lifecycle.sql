-- Order lifecycle: who moved the order, when, and the milestone stamps.
--
-- A status on its own is a claim without a witness. Every move records the
-- person who made it, the state it came from and the minute it happened, and
-- the milestone columns let the list sort by "shipped at" without walking the
-- history table.

ALTER TABLE order_status_history ADD COLUMN actor_user_id TEXT;
ALTER TABLE order_status_history ADD COLUMN actor_name TEXT;

ALTER TABLE orders ADD COLUMN confirmed_at TEXT;
ALTER TABLE orders ADD COLUMN shipped_at TEXT;
ALTER TABLE orders ADD COLUMN delivered_at TEXT;
ALTER TABLE orders ADD COLUMN cancelled_at TEXT;

CREATE INDEX IF NOT EXISTS idx_order_history_order ON order_status_history(order_id, created_at);
