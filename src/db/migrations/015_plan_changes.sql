-- Plan changes: an upgrade takes effect now, a downgrade at the end of what was
-- paid for. Nothing is deleted when a module is dropped: the rows stay, the
-- entitlement stops, so the data is there again the day the tenant comes back.

ALTER TABLE subscriptions ADD COLUMN pending_plan_id TEXT;
ALTER TABLE subscriptions ADD COLUMN pending_effective_at TEXT;
