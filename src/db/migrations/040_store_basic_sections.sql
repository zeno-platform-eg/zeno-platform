-- Store Basic is a catalogue and a link: no counter, no shipping desk, no coupons,
-- no categories. Those are the Store Pro extras, so they are rows on the plan.
INSERT OR IGNORE INTO plan_features (plan_id, feature_key, enabled, limit_value) VALUES
  ('plan_store_starter', 'pos', 0, NULL),
  ('plan_store_pro', 'pos', 1, NULL);
