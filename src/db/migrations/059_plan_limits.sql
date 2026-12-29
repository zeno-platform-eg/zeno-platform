-- The plan ladder stops being a set of switches where it should be a number.
--
-- Basic is a small shop with a few staff and a handful of categories; above it
-- the shop grows and the platform opens self-registration to the people around
-- it. Every number here is a row, so the Founder can move it from Control
-- without a deploy, and the enforcement that reads it already exists.
--
-- Chosen against the ladder the plans already carry: products go 500 -> 5,000
-- on the store plans, so categories go 5 -> 50, and users go 2 -> 8. Reps are a
-- shipping number: 25 on professional, 100 on enterprise.

-- Categories: a number on both store plans. Basic had it switched off entirely.
UPDATE plan_features SET enabled = 1, limit_value = '5'
 WHERE plan_id = 'plan_store_starter' AND feature_key = 'categories';
UPDATE plan_features SET limit_value = '50'
 WHERE plan_id = 'plan_store_pro' AND feature_key = 'categories';

-- Basic: the owner plus one staff member, not the owner alone.
UPDATE plan_features SET limit_value = '2'
 WHERE plan_id = 'plan_store_starter' AND feature_key = 'users';

-- Reps: a number where the plan opens them.
UPDATE plan_features SET limit_value = '25'
 WHERE plan_id = 'plan_ship_pro' AND feature_key = 'delivery_agents';
UPDATE plan_features SET limit_value = '100'
 WHERE plan_id = 'plan_enterprise' AND feature_key = 'delivery_agents';

-- Self-registration is its own feature, so a door can ask one question: does
-- this plan let a person sign himself up, or does the owner create him?
-- Nothing here builds that flow; it only answers the question.
INSERT INTO features (key, unit, category, name_ar, name_en)
VALUES ('self_registration', 'bool', 'features', 'تسجيل ذاتي للمناديب والتجار والعملاء', 'Self-registration for reps, merchants and customers')
ON CONFLICT DO NOTHING;

INSERT INTO plan_features (plan_id, feature_key, enabled, limit_value) VALUES
  ('plan_store_starter',    'self_registration', 0, NULL),
  ('plan_seller_starter',   'self_registration', 0, NULL),
  ('plan_ship_starter',     'self_registration', 0, NULL),
  ('plan_store_pro',        'self_registration', 1, NULL),
  ('plan_seller_pro',       'self_registration', 1, NULL),
  ('plan_ship_pro',         'self_registration', 1, NULL),
  ('plan_business',         'self_registration', 1, NULL),
  ('plan_business_pro',     'self_registration', 1, NULL),
  ('plan_enterprise',       'self_registration', 1, NULL)
ON CONFLICT DO NOTHING;
