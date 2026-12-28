-- ZENO — safe initial configuration seed.
-- Idempotent (INSERT OR IGNORE). Everything here is editable by the Founder
-- from ZENO Control; nothing is a hardcoded business rule.

-- ── Permissions ────────────────────────────────────────────────────────────
INSERT OR IGNORE INTO permissions (key, scope, category, name_ar, name_en) VALUES
  ('control.dashboard.view',        'platform', 'control', 'عرض لوحة التحكم', 'View control dashboard'),
  ('control.registrations.view',    'platform', 'control', 'عرض طلبات التسجيل', 'View registration requests'),
  ('control.registrations.review',  'platform', 'control', 'مراجعة طلبات التسجيل', 'Review registration requests'),
  ('control.tenants.view',          'platform', 'control', 'عرض العملاء', 'View tenants'),
  ('control.tenants.manage',        'platform', 'control', 'إدارة العملاء', 'Manage tenants'),
  ('control.plans.view',            'platform', 'control', 'عرض الباقات', 'View plans'),
  ('control.plans.manage',          'platform', 'control', 'تعديل الباقات والأسعار', 'Manage plans and prices'),
  ('control.settings.manage',       'platform', 'control', 'إعدادات المنصة', 'Manage platform settings'),
  ('control.audit.view',            'platform', 'control', 'عرض سجل النشاط', 'View audit log'),
  ('control.staff.manage',          'platform', 'control', 'إدارة فريق المنصة', 'Manage platform staff'),
  ('control.support_access.approve','platform', 'control', 'اعتماد وصول الدعم', 'Approve support access'),
  ('app.dashboard.view',            'tenant',   'workspace', 'عرض لوحة العميل', 'View workspace dashboard'),
  ('app.company.manage',            'tenant',   'workspace', 'إدارة هوية الشركة', 'Manage company identity'),
  ('app.users.manage',              'tenant',   'workspace', 'إدارة المستخدمين', 'Manage users'),
  ('app.subscription.view',         'tenant',   'workspace', 'عرض الاشتراك', 'View subscription'),
  ('app.subscription.request',      'tenant',   'workspace', 'طلب ترقية', 'Request an upgrade'),
  ('app.reports.view',              'tenant',   'workspace', 'عرض التقارير', 'View reports'),
  ('app.support.request',           'tenant',   'workspace', 'طلب دعم', 'Request support');

-- ── Platform roles ─────────────────────────────────────────────────────────
INSERT OR IGNORE INTO roles (key, scope, name_ar, name_en) VALUES
  ('super_admin',        'platform', 'المؤسس / مدير المنصة', 'Super Admin / Founder'),
  ('platform_support',   'platform', 'دعم المنصة', 'Platform Support'),
  ('platform_accountant','platform', 'محاسب المنصة', 'Platform Accountant');

INSERT OR IGNORE INTO role_permissions (role_key, permission_key)
  SELECT 'super_admin', key FROM permissions WHERE scope = 'platform';

INSERT OR IGNORE INTO role_permissions (role_key, permission_key) VALUES
  ('platform_support', 'control.dashboard.view'),
  ('platform_support', 'control.registrations.view'),
  ('platform_support', 'control.registrations.review'),
  ('platform_support', 'control.tenants.view'),
  ('platform_support', 'control.plans.view'),
  ('platform_support', 'control.audit.view'),
  ('platform_accountant', 'control.dashboard.view'),
  ('platform_accountant', 'control.tenants.view'),
  ('platform_accountant', 'control.plans.view'),
  ('platform_accountant', 'control.plans.manage'),
  ('platform_accountant', 'control.audit.view');

-- ── Tenant roles ───────────────────────────────────────────────────────────
INSERT OR IGNORE INTO roles (key, scope, name_ar, name_en) VALUES
  ('owner',            'tenant', 'مالك الحساب', 'Account Owner'),
  ('admin',            'tenant', 'مدير', 'Admin'),
  ('store_manager',    'tenant', 'مدير متجر', 'Store Manager'),
  ('seller_owner',     'tenant', 'مالك نظام البيع', 'Seller Owner'),
  ('seller_staff',     'tenant', 'موظف بيع', 'Seller Staff'),
  ('warehouse_manager','tenant', 'مدير مخزن', 'Warehouse Manager'),
  ('cashier',          'tenant', 'كاشير', 'Cashier'),
  ('shipping_owner',   'tenant', 'مالك شركة شحن', 'Shipping Owner'),
  ('shipping_manager', 'tenant', 'مدير شحن', 'Shipping Manager'),
  ('shipping_staff',   'tenant', 'موظف شحن', 'Shipping Staff'),
  ('delivery_agent',   'tenant', 'مندوب توصيل', 'Delivery Agent'),
  ('customer',         'tenant', 'عميل', 'Customer');

INSERT OR IGNORE INTO role_permissions (role_key, permission_key)
  SELECT 'owner', key FROM permissions WHERE scope = 'tenant';

INSERT OR IGNORE INTO role_permissions (role_key, permission_key) VALUES
  ('admin', 'app.dashboard.view'),
  ('admin', 'app.company.manage'),
  ('admin', 'app.users.manage'),
  ('admin', 'app.subscription.view'),
  ('admin', 'app.reports.view'),
  ('admin', 'app.support.request'),
  ('store_manager', 'app.dashboard.view'),
  ('store_manager', 'app.reports.view'),
  ('seller_owner', 'app.dashboard.view'),
  ('seller_owner', 'app.reports.view'),
  ('seller_staff', 'app.dashboard.view'),
  ('warehouse_manager', 'app.dashboard.view'),
  ('warehouse_manager', 'app.reports.view'),
  ('cashier', 'app.dashboard.view'),
  ('shipping_owner', 'app.dashboard.view'),
  ('shipping_owner', 'app.reports.view'),
  ('shipping_manager', 'app.dashboard.view'),
  ('shipping_manager', 'app.reports.view'),
  ('shipping_staff', 'app.dashboard.view'),
  ('delivery_agent', 'app.dashboard.view'),
  ('customer', 'app.dashboard.view');

-- ── Feature catalog (limits are configurable, never hardcoded) ─────────────
INSERT OR IGNORE INTO features (key, unit, category, name_ar, name_en) VALUES
  ('users',               'count', 'limits',    'عدد المستخدمين', 'Users'),
  ('branches',            'count', 'limits',    'عدد الفروع', 'Branches'),
  ('warehouses',          'count', 'limits',    'عدد المخازن', 'Warehouses'),
  ('products',            'count', 'limits',    'عدد المنتجات', 'Products'),
  ('monthly_orders',      'count', 'limits',    'الطلبات الشهرية', 'Monthly orders'),
  ('monthly_shipments',   'count', 'limits',    'الشحنات الشهرية', 'Monthly shipments'),
  ('storage_gb',          'count', 'limits',    'مساحة التخزين (جيجابايت)', 'Storage (GB)'),
  ('custom_domain',       'bool',  'features',  'دومين مخصص', 'Custom domain'),
  ('api_access',          'bool',  'features',  'الوصول إلى الـAPI', 'API access'),
  ('marketing_tools',     'bool',  'features',  'أدوات تسويق', 'Marketing tools'),
  ('coupons',             'bool',  'features',  'كوبونات وخصومات', 'Coupons and promotions'),
  ('seo_tools',           'bool',  'features',  'أدوات SEO', 'SEO tools'),
  ('advanced_reports',    'bool',  'features',  'تقارير متقدمة', 'Advanced reports'),
  ('pos',                 'bool',  'features',  'نقاط البيع', 'POS'),
  ('multi_branch',        'bool',  'features',  'فروع متعددة', 'Multiple branches'),
  ('multi_warehouse',     'bool',  'features',  'مخازن متعددة', 'Multiple warehouses'),
  ('advanced_inventory',  'bool',  'features',  'عمليات مخزنية متقدمة', 'Advanced inventory'),
  ('delivery_agents',     'bool',  'features',  'إدارة مندوبين', 'Delivery agents'),
  ('territories',         'bool',  'features',  'إدارة المناطق', 'Territory management'),
  ('cod_settlements',     'bool',  'features',  'تحصيل الدفع عند الاستلام', 'COD collections'),
  ('merchant_settlements','bool',  'features',  'تسويات التجار', 'Merchant settlements'),
  ('support_priority',    'text',  'support',   'أولوية الدعم', 'Support priority');

-- ── Approved launch plans (initial prices, EGP) ────────────────────────────
INSERT OR IGNORE INTO plans (id, code, name_ar, name_en, system, tier, price_monthly, price_annual, currency, is_active, is_composite, sort_order, created_at, updated_at) VALUES
  ('plan_store_starter',  'store_starter',  'متجر — سترارتر',      'Store — Starter',      'store', 'starter',      399,  3990, 'EGP', 1, 0, 10, '2026-12-27T00:00:00.000Z', '2026-12-27T00:00:00.000Z'),
  ('plan_store_pro',      'store_professional', 'متجر — احترافي',  'Store — Professional', 'store', 'professional', 699,  6990, 'EGP', 1, 0, 20, '2026-12-27T00:00:00.000Z', '2026-12-27T00:00:00.000Z'),
  ('plan_seller_starter', 'seller_starter', 'بيع ومخازن — سترارتر', 'Seller — Starter',    'seller','starter',      499,  4990, 'EGP', 1, 0, 30, '2026-12-27T00:00:00.000Z', '2026-12-27T00:00:00.000Z'),
  ('plan_seller_pro',     'seller_professional', 'بيع ومخازن — احترافي', 'Seller — Professional', 'seller','professional', 899, 8990, 'EGP', 1, 0, 40, '2026-12-27T00:00:00.000Z', '2026-12-27T00:00:00.000Z'),
  ('plan_ship_starter',   'ship_starter',   'شحن — سترارتر',       'Ship — Starter',       'ship',  'starter',      699,  6990, 'EGP', 1, 0, 50, '2026-12-27T00:00:00.000Z', '2026-12-27T00:00:00.000Z'),
  ('plan_ship_pro',       'ship_professional', 'شحن — احترافي',    'Ship — Professional',  'ship',  'professional', 1199, 11990,'EGP', 1, 0, 60, '2026-12-27T00:00:00.000Z', '2026-12-27T00:00:00.000Z'),
  ('plan_business',       'business',       'بزنس',                'Business',             'business','composite',  950,  9500, 'EGP', 1, 1, 70, '2026-12-27T00:00:00.000Z', '2026-12-27T00:00:00.000Z'),
  ('plan_business_pro',   'business_pro',   'بزنس برو',            'Business Pro',         'business_pro','composite', 1490, 14900,'EGP', 1, 1, 80, '2026-12-27T00:00:00.000Z', '2026-12-27T00:00:00.000Z'),
  ('plan_enterprise',     'enterprise',     'إنتربرايز',           'Enterprise',           'enterprise','composite', 2490, 24900,'EGP', 1, 1, 90, '2026-12-27T00:00:00.000Z', '2026-12-27T00:00:00.000Z');

-- ── Plan entitlements ──────────────────────────────────────────────────────
INSERT OR IGNORE INTO plan_features (plan_id, feature_key, enabled, limit_value) VALUES
  ('plan_store_starter','users',1,'2'), ('plan_store_starter','products',1,'500'),
  ('plan_store_starter','monthly_orders',1,'500'), ('plan_store_starter','storage_gb',1,'5'),
  ('plan_store_starter','custom_domain',0,NULL), ('plan_store_starter','api_access',0,NULL),
  ('plan_store_starter','marketing_tools',0,NULL), ('plan_store_starter','coupons',0,NULL),
  ('plan_store_starter','seo_tools',0,NULL), ('plan_store_starter','advanced_reports',0,NULL),
  ('plan_store_starter','support_priority',1,'standard'),

  ('plan_store_pro','users',1,'8'), ('plan_store_pro','products',1,'5000'),
  ('plan_store_pro','monthly_orders',1,'5000'), ('plan_store_pro','storage_gb',1,'25'),
  ('plan_store_pro','custom_domain',1,NULL), ('plan_store_pro','api_access',1,NULL),
  ('plan_store_pro','marketing_tools',1,NULL), ('plan_store_pro','coupons',1,NULL),
  ('plan_store_pro','seo_tools',1,NULL), ('plan_store_pro','advanced_reports',1,NULL),
  ('plan_store_pro','support_priority',1,'priority'),

  ('plan_seller_starter','users',1,'3'), ('plan_seller_starter','branches',1,'1'),
  ('plan_seller_starter','warehouses',1,'1'), ('plan_seller_starter','products',1,'2000'),
  ('plan_seller_starter','monthly_orders',1,'1000'), ('plan_seller_starter','pos',1,NULL),
  ('plan_seller_starter','advanced_reports',0,NULL), ('plan_seller_starter','multi_branch',0,NULL),
  ('plan_seller_starter','multi_warehouse',0,NULL), ('plan_seller_starter','advanced_inventory',0,NULL),
  ('plan_seller_starter','support_priority',1,'standard'),

  ('plan_seller_pro','users',1,'15'), ('plan_seller_pro','branches',1,'5'),
  ('plan_seller_pro','warehouses',1,'5'), ('plan_seller_pro','products',1,'20000'),
  ('plan_seller_pro','monthly_orders',1,'10000'), ('plan_seller_pro','pos',1,NULL),
  ('plan_seller_pro','advanced_reports',1,NULL), ('plan_seller_pro','multi_branch',1,NULL),
  ('plan_seller_pro','multi_warehouse',1,NULL), ('plan_seller_pro','advanced_inventory',1,NULL),
  ('plan_seller_pro','support_priority',1,'priority'),

  ('plan_ship_starter','users',1,'3'), ('plan_ship_starter','monthly_shipments',1,'1000'),
  ('plan_ship_starter','delivery_agents',0,NULL), ('plan_ship_starter','territories',0,NULL),
  ('plan_ship_starter','cod_settlements',0,NULL), ('plan_ship_starter','merchant_settlements',0,NULL),
  ('plan_ship_starter','support_priority',1,'standard'),

  ('plan_ship_pro','users',1,'20'), ('plan_ship_pro','monthly_shipments',1,'20000'),
  ('plan_ship_pro','delivery_agents',1,NULL), ('plan_ship_pro','territories',1,NULL),
  ('plan_ship_pro','cod_settlements',1,NULL), ('plan_ship_pro','merchant_settlements',1,NULL),
  ('plan_ship_pro','advanced_reports',1,NULL), ('plan_ship_pro','support_priority',1,'priority'),

  ('plan_business','users',1,'5'), ('plan_business','branches',1,'1'),
  ('plan_business','warehouses',1,'1'), ('plan_business','products',1,'1000'),
  ('plan_business','monthly_orders',1,'1500'), ('plan_business','pos',1,NULL),
  ('plan_business','coupons',1,NULL), ('plan_business','advanced_reports',0,NULL),
  ('plan_business','support_priority',1,'standard'),

  ('plan_business_pro','users',1,'20'), ('plan_business_pro','branches',1,'5'),
  ('plan_business_pro','warehouses',1,'5'), ('plan_business_pro','products',1,'20000'),
  ('plan_business_pro','monthly_orders',1,'10000'), ('plan_business_pro','pos',1,NULL),
  ('plan_business_pro','coupons',1,NULL), ('plan_business_pro','marketing_tools',1,NULL),
  ('plan_business_pro','advanced_reports',1,NULL), ('plan_business_pro','multi_warehouse',1,NULL),
  ('plan_business_pro','support_priority',1,'priority'),

  ('plan_enterprise','users',1,'40'), ('plan_enterprise','branches',1,'10'),
  ('plan_enterprise','warehouses',1,'10'), ('plan_enterprise','products',1,'100000'),
  ('plan_enterprise','monthly_orders',1,'50000'), ('plan_enterprise','monthly_shipments',1,'50000'),
  ('plan_enterprise','pos',1,NULL), ('plan_enterprise','coupons',1,NULL),
  ('plan_enterprise','marketing_tools',1,NULL), ('plan_enterprise','advanced_reports',1,NULL),
  ('plan_enterprise','multi_branch',1,NULL), ('plan_enterprise','multi_warehouse',1,NULL),
  ('plan_enterprise','advanced_inventory',1,NULL), ('plan_enterprise','delivery_agents',1,NULL),
  ('plan_enterprise','territories',1,NULL), ('plan_enterprise','cod_settlements',1,NULL),
  ('plan_enterprise','merchant_settlements',1,NULL), ('plan_enterprise','custom_domain',1,NULL),
  ('plan_enterprise','api_access',1,NULL), ('plan_enterprise','support_priority',1,'dedicated');

INSERT OR IGNORE INTO plan_includes (plan_id, included_plan) VALUES
  ('plan_business','plan_store_starter'), ('plan_business','plan_seller_starter'),
  ('plan_business_pro','plan_store_pro'), ('plan_business_pro','plan_seller_pro'),
  ('plan_enterprise','plan_store_pro'), ('plan_enterprise','plan_seller_pro'),
  ('plan_enterprise','plan_ship_pro');

-- ── Platform settings (all Founder-editable) ───────────────────────────────
INSERT OR IGNORE INTO platform_settings (key, value, updated_at) VALUES
  ('brand.name',                '"ZENO"', '2026-12-27T00:00:00.000Z'),
  ('brand.name_ar',             '"زينو للبرمجة"', '2026-12-27T00:00:00.000Z'),
  ('brand.tagline',             '"POWER YOUR BUSINESS."', '2026-12-27T00:00:00.000Z'),
  ('brand.logo_url',            '"/brand/zeno-logo.svg"', '2026-12-27T00:00:00.000Z'),
  ('brand.color_navy',          '"#061426"', '2026-12-27T00:00:00.000Z'),
  ('brand.color_electric',      '"#1B6BFF"', '2026-12-27T00:00:00.000Z'),
  ('brand.color_cyan',          '"#22D3EE"', '2026-12-27T00:00:00.000Z'),
  ('brand.support_email',       '"support@zeno.example"', '2026-12-27T00:00:00.000Z'),
  ('registration.auto_approve', 'false', '2026-12-27T00:00:00.000Z'),
  ('registration.terms_version','"2026-12"', '2026-12-27T00:00:00.000Z'),
  ('trial.enabled',             'true', '2026-12-27T00:00:00.000Z'),
  ('trial.default_days',        '7', '2026-12-27T00:00:00.000Z'),
  ('trial.reminder_days',       '[3,1,0]', '2026-12-27T00:00:00.000Z'),
  ('trial.expiry_behavior',     '"read_only"', '2026-12-27T00:00:00.000Z'),
  ('subscription.grace_days',   '0', '2026-12-27T00:00:00.000Z'),
  ('security.session_hours',    '12', '2026-12-27T00:00:00.000Z'),
  ('security.password_min_length','10', '2026-12-27T00:00:00.000Z'),
  ('security.mfa_required_platform','false', '2026-12-27T00:00:00.000Z'),
  ('currency.primary',          '"EGP"', '2026-12-27T00:00:00.000Z'),
  ('locale.default',            '"ar"', '2026-12-27T00:00:00.000Z');

-- ── Notification templates (Arabic + English) ──────────────────────────────
INSERT OR IGNORE INTO notification_templates (key, locale, title, body) VALUES
  ('registration.received','ar','تم استلام طلبك','وصلنا طلب التسجيل الخاص بـ{{company}}. هيتم مراجعته والتواصل معاك.'),
  ('registration.received','en','We received your request','Your registration request for {{company}} has been received and is under review.'),
  ('registration.info_requested','ar','محتاجين معلومات إضافية','طلب التسجيل بتاع {{company}} محتاج توضيح: {{note}}'),
  ('registration.info_requested','en','More information needed','Your request for {{company}} needs clarification: {{note}}'),
  ('registration.approved','ar','تمت الموافقة على حسابك','تمت الموافقة على {{company}}. رابط تفعيل الحساب اتبعت على بريدك.'),
  ('registration.approved','en','Your account was approved','{{company}} has been approved. Your account setup link has been sent to your email.'),
  ('registration.rejected','ar','طلب التسجيل لم يُقبل','طلب {{company}} لم يُقبل. السبب: {{note}}'),
  ('registration.rejected','en','Registration not approved','The request for {{company}} was not approved. Reason: {{note}}'),
  ('tenant.activated','ar','تم تفعيل حسابك','حساب {{company}} على ZENO اتفعّل. تقدر تدخل من {{url}}'),
  ('tenant.activated','en','Your account is active','The {{company}} workspace on ZENO is active. Sign in at {{url}}'),
  ('trial.started','ar','بدأت التجربة المجانية','عندك {{days}} يوم تجربة على باقة {{plan}}. تنتهي في {{ends}}'),
  ('trial.started','en','Your free trial started','You have {{days}} days on {{plan}}. It ends on {{ends}}'),
  ('trial.expiring','ar','تجربتك قربت تخلص','فاضل {{days}} يوم على نهاية تجربة {{company}}. جدد عشان البيانات تفضل متاحة.'),
  ('trial.expiring','en','Your trial is ending','{{days}} day(s) left on the {{company}} trial. Renew to keep full access.'),
  ('trial.expired','ar','انتهت التجربة المجانية','انتهت تجربة {{company}}. بياناتك محفوظة بالكامل، وتقدر تجدد في أي وقت.'),
  ('trial.expired','en','Your trial has ended','The {{company}} trial has ended. All your data is preserved and you can renew at any time.'),
  ('subscription.activated','ar','تم تفعيل الاشتراك','اشتراك {{company}} على باقة {{plan}} بقى نشط.'),
  ('subscription.activated','en','Subscription activated','The {{company}} subscription on {{plan}} is now active.'),
  ('account.suspended','ar','تم إيقاف الحساب','تم إيقاف حساب {{company}}. للاستفسار تواصل مع الدعم.'),
  ('account.suspended','en','Account suspended','The {{company}} account has been suspended. Contact support for help.'),
  ('account.reactivated','ar','تم تفعيل الحساب','حساب {{company}} رجع نشط.'),
  ('account.reactivated','en','Account reactivated','The {{company}} account is active again.');
