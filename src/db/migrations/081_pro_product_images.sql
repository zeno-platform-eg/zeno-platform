-- صور المنتج على باقة المتجر الاحترافي: a ceiling that was sold and never written.
--
-- store_starter carried product_images = 3 and store_professional carried no row
-- at all. entitlements.rule() returns null for a missing row, so the limit was
-- not enforced on Pro at all — the higher package quietly had no ceiling while
-- the lower one had three, and the approval screen read the gap out loud as
-- «مش في الباقة». The row belongs in the plan data, not in a label.
--
-- MIGRATION NUMBER: provisional. The pusher renumbers it; scripts/backup.js
-- applies later migrations by their numeric prefix.

INSERT INTO plan_features (plan_id, feature_key, enabled, limit_value)
SELECT p.id, 'product_images', 1, 10
  FROM plans p
 WHERE p.code = 'store_professional'
   AND NOT EXISTS (
     SELECT 1 FROM plan_features pf WHERE pf.plan_id = p.id AND pf.feature_key = 'product_images'
   );

-- Any other paid tier that carries the store and sells images per product should
-- not be left with the same hole: give the business packages the same ceiling.
INSERT INTO plan_features (plan_id, feature_key, enabled, limit_value)
SELECT p.id, 'product_images', 1, 10
  FROM plans p
 WHERE p.code IN ('business', 'business_pro', 'enterprise')
   AND NOT EXISTS (
     SELECT 1 FROM plan_features pf WHERE pf.plan_id = p.id AND pf.feature_key = 'product_images'
   );
