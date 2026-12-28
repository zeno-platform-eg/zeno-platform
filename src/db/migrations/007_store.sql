-- Phase 4: ZENO Store — independent e-commerce per tenant.
-- Every row carries tenant_id; the store is reached by its own slug, and its
-- customers, products and orders are never shared with another tenant.

CREATE TABLE IF NOT EXISTS store_settings (
  tenant_id        TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  store_name       TEXT NOT NULL,
  slug             TEXT NOT NULL UNIQUE,
  tagline          TEXT,
  about            TEXT,
  contact_email    TEXT,
  contact_phone    TEXT,
  address          TEXT,
  shipping_fee     INTEGER NOT NULL DEFAULT 50,
  free_shipping_over INTEGER,
  cod_enabled      INTEGER NOT NULL DEFAULT 1,
  is_published     INTEGER NOT NULL DEFAULT 1,
  theme_primary    TEXT NOT NULL DEFAULT '#0F2A47',
  theme_accent     TEXT NOT NULL DEFAULT '#1B6BFF',
  return_policy    TEXT,
  privacy_policy   TEXT,
  terms            TEXT,
  seo_title        TEXT,
  seo_description  TEXT,
  updated_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  slug       TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active  INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, slug)
);

CREATE TABLE IF NOT EXISTS products (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  category_id    TEXT REFERENCES categories(id) ON DELETE SET NULL,
  name           TEXT NOT NULL,
  description    TEXT,
  sku            TEXT,
  barcode        TEXT,
  price          INTEGER NOT NULL DEFAULT 0,
  cost           INTEGER,
  weight_g       INTEGER,
  stock          INTEGER NOT NULL DEFAULT 0,
  track_stock    INTEGER NOT NULL DEFAULT 1,
  image_url      TEXT,
  seo_title      TEXT,
  seo_description TEXT,
  is_active      INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_products_tenant ON products(tenant_id, is_active);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(tenant_id, category_id);

CREATE TABLE IF NOT EXISTS product_variants (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id  TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  price_delta INTEGER NOT NULL DEFAULT 0,
  stock       INTEGER NOT NULL DEFAULT 0,
  sku         TEXT
);

CREATE TABLE IF NOT EXISTS store_customers (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email         TEXT NOT NULL,
  full_name     TEXT NOT NULL,
  phone         TEXT,
  orders_count  INTEGER NOT NULL DEFAULT 0,
  total_spent   INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  UNIQUE (tenant_id, email)
);

CREATE TABLE IF NOT EXISTS carts (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  token      TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, token)
);

CREATE TABLE IF NOT EXISTS cart_items (
  id         TEXT PRIMARY KEY,
  cart_id    TEXT NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  quantity   INTEGER NOT NULL DEFAULT 1,
  unit_price INTEGER NOT NULL,
  added_at   TEXT NOT NULL,
  UNIQUE (cart_id, product_id)
);

CREATE TABLE IF NOT EXISTS orders (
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
  payment_method  TEXT NOT NULL DEFAULT 'cod' CHECK (payment_method IN ('cod', 'manual_transfer')),
  status          TEXT NOT NULL DEFAULT 'new'
                  CHECK (status IN ('new', 'confirmed', 'preparing', 'shipped', 'delivered', 'cancelled')),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  UNIQUE (tenant_id, number)
);
CREATE INDEX IF NOT EXISTS idx_orders_tenant ON orders(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(tenant_id, status);

CREATE TABLE IF NOT EXISTS order_items (
  id         TEXT PRIMARY KEY,
  order_id   TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  tenant_id  TEXT NOT NULL,
  product_id TEXT,
  name       TEXT NOT NULL,
  unit_price INTEGER NOT NULL,
  quantity   INTEGER NOT NULL,
  line_total INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_order_items ON order_items(order_id);

CREATE TABLE IF NOT EXISTS order_status_history (
  id         TEXT PRIMARY KEY,
  order_id   TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  tenant_id  TEXT NOT NULL,
  from_status TEXT,
  to_status  TEXT NOT NULL,
  note       TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coupons (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code        TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('percent', 'fixed')),
  value       INTEGER NOT NULL,
  min_total   INTEGER NOT NULL DEFAULT 0,
  is_active   INTEGER NOT NULL DEFAULT 1,
  expires_at  TEXT,
  usage_limit INTEGER,
  used_count  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS reviews (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id    TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  customer_name TEXT NOT NULL,
  rating        INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body          TEXT,
  is_approved   INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL
);

INSERT OR IGNORE INTO permissions (key, scope, category, name_ar, name_en) VALUES
  ('app.store.view',     'tenant', 'store', 'عرض المتجر', 'View the store'),
  ('app.store.products', 'tenant', 'store', 'إدارة المنتجات', 'Manage products'),
  ('app.store.orders',   'tenant', 'store', 'إدارة الطلبات', 'Manage orders'),
  ('app.store.settings', 'tenant', 'store', 'إعدادات المتجر', 'Manage store settings');

INSERT OR IGNORE INTO role_permissions (role_key, permission_key) VALUES
  ('owner', 'app.store.view'), ('owner', 'app.store.products'), ('owner', 'app.store.orders'), ('owner', 'app.store.settings'),
  ('admin', 'app.store.view'), ('admin', 'app.store.products'), ('admin', 'app.store.orders'), ('admin', 'app.store.settings'),
  ('store_manager', 'app.store.view'), ('store_manager', 'app.store.products'), ('store_manager', 'app.store.orders');

INSERT OR IGNORE INTO notification_templates (key, locale, title, body) VALUES
  ('store.order_new','ar','طلب جديد','وصلك طلب جديد رقم {{number}} بقيمة {{total}} ج.م.'),
  ('store.order_new','en','New order','Order {{number}} for {{total}} EGP was placed.'),
  ('store.order_status','ar','تم تحديث حالة الطلب','الطلب {{number}} بقى: {{status}}.'),
  ('store.order_status','en','Order updated','Order {{number}} is now: {{status}}.');
