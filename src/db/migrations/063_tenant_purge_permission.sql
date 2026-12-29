-- Purging a tenant is its own permission, separate from managing one: the
-- everyday actions are activate, suspend and close, and this one is permanent.
INSERT INTO permissions (key, scope, category, name_ar, name_en) VALUES
  ('control.tenants.purge', 'platform', 'tenants', 'حذف حساب نهائي', 'Purge a tenant')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_key, permission_key) VALUES
  ('super_admin', 'control.tenants.purge')
ON CONFLICT DO NOTHING;
