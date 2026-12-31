-- The company layer's own actions. Reading the leads a person submitted and
-- moving one along the pipeline are two separate permissions, because a
-- support person may need to read a request without being able to mark it won.
INSERT INTO permissions (key, scope, category, name_ar, name_en) VALUES
  ('control.leads.view', 'platform', 'leads', 'عرض طلبات العملاء', 'View client requests'),
  ('control.leads.manage', 'platform', 'leads', 'تحريك طلب في المسار', 'Move a client request')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_key, permission_key) VALUES
  ('super_admin', 'control.leads.view'),
  ('super_admin', 'control.leads.manage'),
  ('platform_support', 'control.leads.view')
ON CONFLICT DO NOTHING;
