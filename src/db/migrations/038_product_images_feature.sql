-- Images per product is a plan limit like any other: the count lives in
-- plan_features, never in the code. Plans with no row for it are unlimited.
INSERT OR IGNORE INTO features (key, unit, category, name_ar, name_en) VALUES
  ('product_images', 'count', 'limits', 'صور المنتج الواحد', 'Images per product');
INSERT OR IGNORE INTO plan_features (plan_id, feature_key, enabled, limit_value) VALUES
  ('plan_store_starter', 'product_images', 1, '3');
