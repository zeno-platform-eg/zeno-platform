-- Ship is its own product, not a bundle extra.
--
-- The first backfill granted "ship" to bundled merchant plans, which reads as if
-- a shipping company's system came free with a store. It does not: only a ship
-- plan carries it. This removes the rows that backfill created.

DELETE FROM tenant_modules
 WHERE module = 'ship'
   AND coalesce(plan_code, '') NOT IN (SELECT code FROM plans WHERE system = 'ship');
