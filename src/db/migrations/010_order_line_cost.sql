-- The cost of a line is snapshotted when it is sold.
--
-- Reading today's product cost to explain last month's profit silently rewrites
-- history every time a merchant corrects a cost price. The line keeps the cost
-- it was sold at, so profit is a record, not a recomputation.

ALTER TABLE order_items ADD COLUMN unit_cost INTEGER;

UPDATE order_items
   SET unit_cost = (SELECT p.cost FROM products p WHERE p.id = order_items.product_id)
 WHERE unit_cost IS NULL;
