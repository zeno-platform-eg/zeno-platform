-- Images are a plan number in two places: how many one product may carry,
-- and how many the whole store may hold. The per-product cap has been a row
-- since the plans were seeded; the store-wide one did not exist, so a merchant
-- on Basic could put three pictures on two hundred products and the plan's
-- promise meant nothing.
--
-- Chosen against the ladder the plans already carry: Basic keeps a small
-- catalogue, so it gets 60 pictures for the store; every plan above Basic gets
-- 500, which is 500 products with one picture each or a hundred with five.
-- Nothing here turns the per-product cap off: both numbers are checked, and
-- the store-wide one is checked first, because when the shop is full that is
-- the honest reason and the per-product number is not.

INSERT INTO features (key, unit, category, name_ar, name_en)
VALUES ('store_images', 'count', 'limits', 'صور المنتجات في المتجر', 'Images in the store')
ON CONFLICT DO NOTHING;

INSERT INTO plan_features (plan_id, feature_key, enabled, limit_value) VALUES
  ('plan_store_starter',  'store_images', 1, '60'),
  ('plan_seller_starter', 'store_images', 1, '60'),
  ('plan_store_pro',      'store_images', 1, '500'),
  ('plan_seller_pro',     'store_images', 1, '500'),
  ('plan_business',       'store_images', 1, '500'),
  ('plan_business_pro',   'store_images', 1, '500'),
  ('plan_enterprise',     'store_images', 1, '500')
ON CONFLICT DO NOTHING;

-- A plan change now starts as a request the Founder reads, so the tenant needs
-- a notice when it is answered. The wording says who decided, not that the
-- platform charged anything.
INSERT INTO notification_templates (key, locale, title, body) VALUES
  ('plan_change.rejected', 'ar', 'طلب تغيير الباقة', 'طلب تغيير الباقة اتراجع من فريق ZENO. باقتك زي ما هي.'),
  ('plan_change.rejected', 'en', 'Plan change request', 'The ZENO team reviewed your plan change request and kept your current plan.')
ON CONFLICT DO NOTHING;
