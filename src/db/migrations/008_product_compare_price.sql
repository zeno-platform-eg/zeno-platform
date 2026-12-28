-- A struck-through "was" price, so a merchant can show a discount. Optional:
-- NULL means the product has no comparison price.
ALTER TABLE products ADD COLUMN compare_price INTEGER;
