-- The action-level checks the nav gate and the five handlers ask for need keys
-- that exist, or a staff member who can manage products today would be refused
-- tomorrow. Each key is granted to exactly the roles that already hold the
-- section it belongs to, so nothing gets narrower with this migration.
INSERT INTO permissions (key, scope, category, name_ar, name_en) VALUES
  ('app.store.products.create', 'tenant', 'store', 'إضافة منتج', 'Add a product'),
  ('app.store.products.edit', 'tenant', 'store', 'تعديل منتج', 'Edit a product'),
  ('app.store.products.delete', 'tenant', 'store', 'حذف منتج', 'Delete a product'),
  ('app.store.orders.status', 'tenant', 'store', 'تغيير حالة طلب', 'Change an order status'),
  ('app.store.orders.cancel', 'tenant', 'store', 'إلغاء طلب', 'Cancel an order')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_key, permission_key)
SELECT rp.role_key, k.key
  FROM role_permissions rp
  CROSS JOIN (VALUES ('app.store.products.create'), ('app.store.products.edit'), ('app.store.products.delete')) AS k(key)
 WHERE rp.permission_key = 'app.store.products'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_key, permission_key)
SELECT rp.role_key, k.key
  FROM role_permissions rp
  CROSS JOIN (VALUES ('app.store.orders.status'), ('app.store.orders.cancel')) AS k(key)
 WHERE rp.permission_key = 'app.store.orders'
ON CONFLICT DO NOTHING;
