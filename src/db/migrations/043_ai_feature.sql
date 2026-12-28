-- AI help is a plan feature, not a hidden switch: the server answers in Arabic and
-- names the plan when a plan does not include it.
INSERT OR IGNORE INTO features (key, unit, category, name_ar, name_en) VALUES
  ('ai', 'bool', 'features', 'مساعد الذكاء الاصطناعي', 'AI assistant');
INSERT OR IGNORE INTO plan_features (plan_id, feature_key, enabled, limit_value) VALUES
  ('plan_store_starter', 'ai', 1, NULL),
  ('plan_store_pro', 'ai', 1, NULL),
  ('plan_business', 'ai', 1, NULL),
  ('plan_business_pro', 'ai', 1, NULL),
  ('plan_seller_starter', 'ai', 1, NULL),
  ('plan_seller_pro', 'ai', 1, NULL),
  ('plan_ship_starter', 'ai', 1, NULL),
  ('plan_ship_pro', 'ai', 1, NULL);
