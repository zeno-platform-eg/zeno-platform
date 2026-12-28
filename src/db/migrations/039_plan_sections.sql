-- Sections a plan opens inside a system. Store Basic sells from a catalogue and a
-- link; categories, coupons, shipping, Excel import and advanced reports are the
-- higher tiers' extras, so they are rows here rather than branches in the code.
INSERT OR IGNORE INTO features (key, unit, category, name_ar, name_en) VALUES
  ('categories',   'bool', 'features', 'تصنيفات المنتجات', 'Product categories'),
  ('shipping',     'bool', 'features', 'الشحن والتوصيل', 'Shipping'),
  ('excel_import', 'bool', 'features', 'استيراد من إكسل', 'Excel import');
INSERT OR IGNORE INTO plan_features (plan_id, feature_key, enabled, limit_value) VALUES
  ('plan_store_starter', 'categories', 0, NULL),
  ('plan_store_starter', 'shipping', 0, NULL),
  ('plan_store_starter', 'excel_import', 0, NULL),
  ('plan_store_starter', 'advanced_reports', 0, NULL),
  ('plan_store_pro', 'categories', 1, NULL),
  ('plan_store_pro', 'shipping', 1, NULL),
  ('plan_store_pro', 'excel_import', 1, NULL),
  ('plan_store_pro', 'advanced_reports', 1, NULL),
  ('plan_store_pro', 'coupons', 1, NULL);
