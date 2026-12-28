-- The store plans get the simple panel: shop link, product count, plan and the
-- three actions that run the shop. The full workspace belongs to Business Pro.
INSERT OR IGNORE INTO features (key, unit, category, name_ar, name_en) VALUES
  ('simple_panel', 'bool', 'features', 'لوحة المتجر المبسطة', 'Simple store panel');
INSERT OR IGNORE INTO plan_features (plan_id, feature_key, enabled, limit_value) VALUES
  ('plan_store_starter', 'simple_panel', 1, NULL),
  ('plan_store_pro', 'simple_panel', 1, NULL),
  ('plan_business', 'simple_panel', 0, NULL),
  ('plan_business_pro', 'simple_panel', 0, NULL),
  ('plan_seller_starter', 'simple_panel', 0, NULL),
  ('plan_seller_pro', 'simple_panel', 0, NULL);
