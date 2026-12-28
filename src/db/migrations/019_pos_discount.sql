-- Counter discounts.
--
-- A discount at the counter is a decision with money on it, so it is recorded
-- as its own number on the invoice rather than by quietly lowering the line
-- prices: the original price stays visible on the receipt, and the discount is
-- a separate line the merchant can see and count.
--
-- Who may give one, and how much, are both data: a permission decides the role
-- and a per-tenant setting decides the ceiling, so the owner changes the limit
-- without a deployment.

ALTER TABLE orders ADD COLUMN discount_kind TEXT CHECK (discount_kind IN ('percent', 'amount'));
ALTER TABLE orders ADD COLUMN discount_value INTEGER;

CREATE TABLE IF NOT EXISTS pos_settings (
  tenant_id            TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  max_discount_percent INTEGER NOT NULL DEFAULT 10 CHECK (max_discount_percent >= 0 AND max_discount_percent <= 100),
  updated_at           TEXT,
  updated_by           TEXT
);

INSERT OR IGNORE INTO permissions (key, scope, category, name_ar, name_en) VALUES
  ('app.pos.discount', 'tenant', 'seller', 'خصم على فاتورة الكاشير', 'Discount a counter invoice'),
  ('app.pos.settings', 'tenant', 'seller', 'إعدادات الكاشير', 'Counter settings');

-- Exactly two roles may discount at the counter: the cashier standing there and
-- the account owner. A store manager or seller staff member is refused by the
-- server, not by a hidden button.
INSERT OR IGNORE INTO role_permissions (role_key, permission_key) VALUES
  ('owner', 'app.pos.discount'),
  ('cashier', 'app.pos.discount'),
  ('owner', 'app.pos.settings');
