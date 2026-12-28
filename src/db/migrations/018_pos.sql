-- The counter (POS): cash sales, a drawer, and numbered returns.
--
-- A counter sale is an order like any other. It is written to the same orders
-- and order_items tables and takes its stock out of the same products column an
-- online order does, so the shop and the counter can never disagree about what
-- is on the shelf. What the counter adds is a channel, three payment methods
-- that are recorded rather than integrated, the drawer the cash belongs to, and
-- a numbered return document of its own.
--
-- SQLite cannot alter a CHECK constraint, so the orders table is rebuilt with
-- the new column and the wider method list. Every row is copied first and the
-- child tables are rebuilt in the same order, so no existing order, line or
-- history entry is lost.

CREATE TABLE orders_new (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  number          TEXT NOT NULL,
  customer_id     TEXT REFERENCES store_customers(id),
  customer_name   TEXT NOT NULL,
  phone           TEXT NOT NULL,
  email           TEXT,
  address         TEXT NOT NULL,
  city            TEXT,
  notes           TEXT,
  subtotal        INTEGER NOT NULL DEFAULT 0,
  shipping_fee    INTEGER NOT NULL DEFAULT 0,
  discount        INTEGER NOT NULL DEFAULT 0,
  total           INTEGER NOT NULL DEFAULT 0,
  coupon_code     TEXT,
  payment_method  TEXT NOT NULL DEFAULT 'cod'
                  CHECK (payment_method IN ('cod', 'manual_transfer', 'cash', 'card', 'wallet')),
  channel         TEXT NOT NULL DEFAULT 'online' CHECK (channel IN ('online', 'counter')),
  status          TEXT NOT NULL DEFAULT 'new'
                  CHECK (status IN ('new', 'confirmed', 'preparing', 'shipped', 'delivered', 'cancelled')),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  confirmed_at    TEXT,
  shipped_at      TEXT,
  delivered_at    TEXT,
  cancelled_at    TEXT,
  UNIQUE (tenant_id, number)
);

INSERT INTO orders_new (id, tenant_id, number, customer_id, customer_name, phone, email, address, city, notes,
  subtotal, shipping_fee, discount, total, coupon_code, payment_method, channel, status, created_at, updated_at,
  confirmed_at, shipped_at, delivered_at, cancelled_at)
SELECT id, tenant_id, number, customer_id, customer_name, phone, email, address, city, notes,
  subtotal, shipping_fee, discount, total, coupon_code, payment_method, 'online', status, created_at, updated_at,
  confirmed_at, shipped_at, delivered_at, cancelled_at
FROM orders;

CREATE TABLE order_items_new (
  id         TEXT PRIMARY KEY,
  order_id   TEXT NOT NULL REFERENCES orders_new(id) ON DELETE CASCADE,
  tenant_id  TEXT NOT NULL,
  product_id TEXT,
  name       TEXT NOT NULL,
  unit_price INTEGER NOT NULL,
  quantity   INTEGER NOT NULL,
  line_total INTEGER NOT NULL,
  unit_cost  INTEGER
);

INSERT INTO order_items_new (id, order_id, tenant_id, product_id, name, unit_price, quantity, line_total, unit_cost)
SELECT id, order_id, tenant_id, product_id, name, unit_price, quantity, line_total, unit_cost
FROM order_items;

CREATE TABLE order_status_history_new (
  id            TEXT PRIMARY KEY,
  order_id      TEXT NOT NULL REFERENCES orders_new(id) ON DELETE CASCADE,
  tenant_id     TEXT NOT NULL,
  from_status   TEXT,
  to_status     TEXT NOT NULL,
  note          TEXT,
  created_at    TEXT NOT NULL,
  actor_user_id TEXT,
  actor_name    TEXT
);

INSERT INTO order_status_history_new (id, order_id, tenant_id, from_status, to_status, note, created_at, actor_user_id, actor_name)
SELECT id, order_id, tenant_id, from_status, to_status, note, created_at, actor_user_id, actor_name
FROM order_status_history;

DROP TABLE order_status_history;
DROP TABLE order_items;
DROP TABLE orders;

ALTER TABLE orders_new RENAME TO orders;
ALTER TABLE order_items_new RENAME TO order_items;
ALTER TABLE order_status_history_new RENAME TO order_status_history;

CREATE INDEX IF NOT EXISTS idx_orders_tenant ON orders(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_channel ON orders(tenant_id, channel, created_at);
CREATE INDEX IF NOT EXISTS idx_order_items ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_history_order ON order_status_history(order_id, created_at);

-- A number, once issued, is a document. Nothing rewrites it, and a sold line is
-- a record of what left the shop: it is never edited in place. Returns are
-- separate documents, so the sale stays exactly as it was rung up.
CREATE TRIGGER IF NOT EXISTS orders_number_immutable
BEFORE UPDATE OF number ON orders
BEGIN
  SELECT RAISE(ABORT, 'an issued invoice number cannot be changed');
END;

CREATE TRIGGER IF NOT EXISTS order_items_no_update
BEFORE UPDATE ON order_items
BEGIN
  SELECT RAISE(ABORT, 'a sold line cannot be edited; issue a return instead');
END;

-- ── Document numbers ───────────────────────────────────────────────────────
-- One atomic statement allocates the next number per tenant and per document
-- kind. Never "highest number plus one", which two cashiers can both read.
CREATE TABLE IF NOT EXISTS document_counters (
  tenant_id  TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('invoice', 'return')),
  next_value INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, kind)
);

-- ── Cash drawer ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS pos_shifts (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  opened_by       TEXT,
  opened_by_name  TEXT,
  opening_float   INTEGER NOT NULL CHECK (opening_float >= 0),
  opened_at       TEXT NOT NULL,
  closed_at       TEXT,
  closed_by       TEXT,
  closed_by_name  TEXT,
  counted_cash    INTEGER,
  expected_cash   INTEGER,
  difference      INTEGER,
  note            TEXT
);

CREATE INDEX IF NOT EXISTS idx_pos_shifts_tenant ON pos_shifts(tenant_id, opened_at);
-- One open drawer per tenant: two cashiers on two devices must share it, not
-- open a second one and split the cash.
CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_shifts_open ON pos_shifts(tenant_id) WHERE closed_at IS NULL;

CREATE TABLE IF NOT EXISTS pos_cash_movements (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL,
  shift_id        TEXT NOT NULL REFERENCES pos_shifts(id),
  kind            TEXT NOT NULL CHECK (kind IN ('in', 'out')),
  amount          INTEGER NOT NULL CHECK (amount > 0),
  reason          TEXT NOT NULL,
  created_by      TEXT,
  created_by_name TEXT,
  created_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pos_movements_shift ON pos_cash_movements(shift_id, created_at);

-- ── Counter sales ──────────────────────────────────────────────────────────
-- What the counter adds to an order: which drawer took the cash, who rang it,
-- and the change given. Card and wallet are recorded, never charged here.
CREATE TABLE IF NOT EXISTS pos_sales (
  order_id        TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  tenant_id       TEXT NOT NULL,
  shift_id        TEXT NOT NULL REFERENCES pos_shifts(id),
  cashier_user_id TEXT,
  cashier_name    TEXT,
  method          TEXT NOT NULL CHECK (method IN ('cash', 'card', 'wallet')),
  tendered        INTEGER,
  change_due      INTEGER,
  created_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pos_sales_shift ON pos_sales(shift_id, created_at);

-- A parked sale: a customer went back for something. Lines are a snapshot of
-- what was on the screen, priced as they were at that moment.
CREATE TABLE IF NOT EXISTS pos_holds (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  label           TEXT,
  phone           TEXT,
  lines           TEXT NOT NULL,
  total           INTEGER NOT NULL,
  created_by      TEXT,
  created_by_name TEXT,
  created_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pos_holds_tenant ON pos_holds(tenant_id, created_at);

-- ── Returns ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sales_returns (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  number          TEXT NOT NULL,
  order_id        TEXT NOT NULL REFERENCES orders(id),
  shift_id        TEXT REFERENCES pos_shifts(id),
  method          TEXT NOT NULL CHECK (method IN ('cash', 'card', 'wallet')),
  total           INTEGER NOT NULL,
  reason          TEXT,
  created_by      TEXT,
  created_by_name TEXT,
  created_at      TEXT NOT NULL,
  UNIQUE (tenant_id, number)
);

CREATE INDEX IF NOT EXISTS idx_sales_returns_order ON sales_returns(order_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sales_returns_shift ON sales_returns(shift_id, created_at);

CREATE TABLE IF NOT EXISTS sales_return_items (
  id            TEXT PRIMARY KEY,
  return_id     TEXT NOT NULL REFERENCES sales_returns(id) ON DELETE CASCADE,
  tenant_id     TEXT NOT NULL,
  order_item_id TEXT NOT NULL REFERENCES order_items(id),
  product_id    TEXT,
  name          TEXT NOT NULL,
  unit_price    INTEGER NOT NULL,
  quantity      INTEGER NOT NULL CHECK (quantity > 0),
  line_total    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sales_return_items ON sales_return_items(return_id);
CREATE INDEX IF NOT EXISTS idx_sales_return_items_line ON sales_return_items(order_item_id);

-- A closed drawer is a counted fact. Nothing may be added to it afterwards,
-- and nothing about it may be rewritten.
CREATE TRIGGER IF NOT EXISTS pos_shift_closed_no_update
BEFORE UPDATE ON pos_shifts
WHEN OLD.closed_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'a closed shift cannot be changed');
END;

CREATE TRIGGER IF NOT EXISTS pos_shift_closed_no_delete
BEFORE DELETE ON pos_shifts
WHEN OLD.closed_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'a closed shift cannot be deleted');
END;

CREATE TRIGGER IF NOT EXISTS pos_movement_closed_shift
BEFORE INSERT ON pos_cash_movements
WHEN (SELECT closed_at FROM pos_shifts WHERE id = NEW.shift_id) IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'the shift is closed');
END;

CREATE TRIGGER IF NOT EXISTS pos_sale_closed_shift
BEFORE INSERT ON pos_sales
WHEN (SELECT closed_at FROM pos_shifts WHERE id = NEW.shift_id) IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'the shift is closed');
END;

-- A barcode is what a scanner types. Two products answering to the same code
-- would put the wrong item in the bag, so the lookup refuses an ambiguous code.
CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(tenant_id, barcode);

-- ── Permissions ────────────────────────────────────────────────────────────
INSERT OR IGNORE INTO permissions (key, scope, category, name_ar, name_en) VALUES
  ('app.pos.view',   'tenant', 'seller', 'عرض شاشة الكاشير', 'View the cashier screen'),
  ('app.pos.sell',   'tenant', 'seller', 'البيع من الكاشير', 'Sell at the counter'),
  ('app.pos.shift',  'tenant', 'seller', 'فتح وإغلاق الوردية', 'Open and close a shift'),
  ('app.pos.return', 'tenant', 'seller', 'مرتجع من فاتورة', 'Return against an invoice');

INSERT OR IGNORE INTO role_permissions (role_key, permission_key)
SELECT r.key, p.key
  FROM roles r CROSS JOIN permissions p
 WHERE r.scope = 'tenant'
   AND r.key IN ('owner', 'admin', 'store_manager', 'seller_owner', 'seller_staff', 'cashier')
   AND p.key IN ('app.pos.view', 'app.pos.sell', 'app.pos.shift', 'app.pos.return');
