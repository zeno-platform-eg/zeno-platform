-- Store Basic is one login: the owner. Staff logins start at Store Pro, which is
-- why the limit is the number of people, not a switch.
UPDATE plan_features SET limit_value = '1'
 WHERE plan_id = 'plan_store_starter' AND feature_key = 'users';
