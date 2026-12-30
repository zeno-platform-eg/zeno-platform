-- A shipping company that cannot dispatch is not a product.
--
-- The shipping entry plan was sold with couriers switched off, so the first
-- courier form the customer filled answered «مندوب مش متاح في باقة شحن —
-- سترارتر». Couriers belong to the shipping starter plan; what grows with the
-- plan is how many of them. The desk, the plans page and the refusal message all
-- read this one row, so they cannot disagree.

UPDATE plan_features
   SET enabled = 1, limit_value = '3'
 WHERE plan_id = 'plan_ship_starter' AND feature_key = 'delivery_agents';
