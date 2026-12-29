-- Action-level permissions on the real resources.
--
-- "Can see orders" and "can change an order" are different questions, and a shop
-- with a packer and a manager needs both answers. Each action is its own key, so
-- a role can be cut exactly, and the server checks the action, not the screen.
INSERT INTO permissions (key, scope, category, name_ar, name_en) VALUES
  ('app.orders.create',   'tenant', 'store',     'إنشاء طلب', 'Create an order'),
  ('app.orders.edit',     'tenant', 'store',     'تعديل طلب', 'Edit an order'),
  ('app.orders.cancel',   'tenant', 'store',     'إلغاء طلب', 'Cancel an order'),
  ('app.orders.delete',   'tenant', 'store',     'حذف طلب', 'Delete an order'),
  ('app.products.create', 'tenant', 'store',     'إضافة منتج', 'Create a product'),
  ('app.products.edit',   'tenant', 'store',     'تعديل منتج', 'Edit a product'),
  ('app.products.delete', 'tenant', 'store',     'حذف منتج', 'Delete a product'),
  ('app.shipping.create', 'tenant', 'shipping',  'إنشاء شحنة', 'Create a shipment'),
  ('app.shipping.edit',   'tenant', 'shipping',  'تعديل شحنة', 'Edit a shipment'),
  ('app.customers.edit',  'tenant', 'store',     'تعديل بيانات عميل', 'Edit a customer')
ON CONFLICT DO NOTHING;

-- Existing roles keep working: whoever could open orders can create and edit one,
-- whoever could open products can add and edit one. Deleting stays with the roles
-- that already manage the shop.
INSERT INTO role_permissions (role_key, permission_key)
  SELECT r.key, p.key FROM roles r, permissions p
   WHERE r.scope = 'tenant' AND p.key IN ('app.orders.create', 'app.orders.edit', 'app.orders.cancel')
     AND r.key IN ('owner', 'admin', 'store_manager', 'seller_owner', 'seller_staff', 'cashier')
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (role_key, permission_key)
  SELECT r.key, p.key FROM roles r, permissions p
   WHERE r.scope = 'tenant' AND p.key IN ('app.products.create', 'app.products.edit')
     AND r.key IN ('owner', 'admin', 'store_manager', 'warehouse_manager')
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (role_key, permission_key)
  SELECT r.key, p.key FROM roles r, permissions p
   WHERE r.scope = 'tenant' AND p.key IN ('app.orders.delete', 'app.products.delete')
     AND r.key IN ('owner', 'admin', 'store_manager')
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (role_key, permission_key)
  SELECT r.key, p.key FROM roles r, permissions p
   WHERE r.scope = 'tenant' AND p.key IN ('app.shipping.create', 'app.shipping.edit', 'app.customers.edit')
     AND r.key IN ('owner', 'admin', 'store_manager', 'shipping_manager')
ON CONFLICT DO NOTHING;
