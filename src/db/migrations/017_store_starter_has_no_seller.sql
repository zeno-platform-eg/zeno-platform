-- The bundle belongs to the expensive tiers, not to every store plan.
--
-- 013's backfill granted store + seller to every merchant plan, so the entry
-- store package came with the seller system — and with its screens. Only the
-- professional store package and above carry the seller system now. This
-- removes the seller grant that the entry store package created, and leaves a
-- tenant that bought the seller system on its own untouched.

DELETE FROM tenant_modules
 WHERE module = 'seller'
   AND plan_code = 'store_starter';
