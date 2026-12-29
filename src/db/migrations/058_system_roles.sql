-- Roles and permissions belong to a system.
--
-- A delivery rep exists in the shipping system and means nothing in a store; a
-- cashier belongs to the seller system. So every role and every permission names
-- its system, and a tenant sees the sets for the systems it actually bought.
ALTER TABLE roles ADD COLUMN IF NOT EXISTS system TEXT;
ALTER TABLE permissions ADD COLUMN IF NOT EXISTS system TEXT;

UPDATE roles SET system = 'store' WHERE key IN ('store_manager');
UPDATE roles SET system = 'seller' WHERE key IN ('seller_owner', 'seller_staff', 'warehouse_manager', 'cashier');
UPDATE roles SET system = 'ship' WHERE key IN ('shipping_manager', 'shipping_staff', 'delivery_agent');
-- owner and admin span every system a tenant holds.

UPDATE permissions SET system = 'ship' WHERE key IN ('app.shipping.carriers', 'app.ship.merchants', 'app.shipping.create', 'app.shipping.edit');
UPDATE permissions SET system = 'seller' WHERE key LIKE 'app.pos.%' OR key LIKE 'app.inventory.%';
UPDATE permissions SET system = 'store' WHERE key LIKE 'app.store.%' OR key LIKE 'app.orders.%' OR key LIKE 'app.products.%' OR key = 'app.customers.edit';

-- Roles that belong to each system, named for what the people around a business
-- actually do — not one generic list repeated three times.
INSERT INTO roles (key, scope, name_ar, name_en, system) VALUES
  ('store_orders_clerk', 'tenant', 'مسؤول طلبات المتجر', 'Store orders clerk', 'store'),
  ('store_catalog_editor','tenant', 'مسؤول منتجات', 'Catalogue editor', 'store'),
  ('store_customer_care','tenant', 'خدمة عملاء المتجر', 'Store customer care', 'store'),
  ('ship_dispatch',      'tenant', 'مسؤول إسناد الشحنات', 'Dispatch officer', 'ship'),
  ('ship_receiving',     'tenant', 'موظف استلام', 'Receiving clerk', 'ship'),
  ('ship_courier_lead',  'tenant', 'مشرف مناديب', 'Courier supervisor', 'ship'),
  ('seller_shift_lead',  'tenant', 'مشرف وردية', 'Shift lead', 'seller'),
  ('seller_stock_keeper','tenant', 'أمين مخزن', 'Stock keeper', 'seller')
ON CONFLICT DO NOTHING;

-- What each of those roles may do, from the same permission keys the server checks.
INSERT INTO role_permissions (role_key, permission_key) VALUES
  ('store_orders_clerk', 'app.dashboard.view'), ('store_orders_clerk', 'app.store.view'),
  ('store_orders_clerk', 'app.store.orders'), ('store_orders_clerk', 'app.orders.edit'),
  ('store_orders_clerk', 'app.customers.edit'),
  ('store_catalog_editor', 'app.dashboard.view'), ('store_catalog_editor', 'app.store.view'),
  ('store_catalog_editor', 'app.store.products'), ('store_catalog_editor', 'app.products.create'),
  ('store_catalog_editor', 'app.products.edit'), ('store_catalog_editor', 'app.inventory.view'),
  ('store_customer_care', 'app.dashboard.view'), ('store_customer_care', 'app.store.view'),
  ('store_customer_care', 'app.store.orders'), ('store_customer_care', 'app.support.request'),
  ('store_customer_care', 'app.customers.edit'),
  ('ship_dispatch', 'app.dashboard.view'), ('ship_dispatch', 'app.shipping.create'),
  ('ship_dispatch', 'app.shipping.edit'), ('ship_dispatch', 'app.ship.merchants'),
  ('ship_receiving', 'app.dashboard.view'), ('ship_receiving', 'app.shipping.edit'),
  ('ship_courier_lead', 'app.dashboard.view'), ('ship_courier_lead', 'app.shipping.edit'),
  ('ship_courier_lead', 'app.reports.view'),
  ('seller_shift_lead', 'app.dashboard.view'), ('seller_shift_lead', 'app.pos.view'),
  ('seller_shift_lead', 'app.pos.sell'), ('seller_shift_lead', 'app.pos.discount'),
  ('seller_shift_lead', 'app.pos.shift'),
  ('seller_stock_keeper', 'app.dashboard.view'), ('seller_stock_keeper', 'app.inventory.view'),
  ('seller_stock_keeper', 'app.inventory.manage')
ON CONFLICT DO NOTHING;
