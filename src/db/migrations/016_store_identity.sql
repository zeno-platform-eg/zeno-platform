-- Store identity beyond colours: the merchant's font, homepage section order,
-- featured products, an announcement bar and a custom domain.
-- Every column is nullable so an existing store keeps today's rendering: an
-- unset home_sections means "render the sections in the default order".

ALTER TABLE store_settings ADD COLUMN theme_font TEXT;
ALTER TABLE store_settings ADD COLUMN home_sections TEXT;
ALTER TABLE store_settings ADD COLUMN featured_product_ids TEXT;
ALTER TABLE store_settings ADD COLUMN announce_text TEXT;
ALTER TABLE store_settings ADD COLUMN announce_link TEXT;
ALTER TABLE store_settings ADD COLUMN announce_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE store_settings ADD COLUMN custom_domain TEXT;
ALTER TABLE store_settings ADD COLUMN domain_status TEXT NOT NULL DEFAULT 'unverified';
ALTER TABLE store_settings ADD COLUMN domain_checked_at TEXT;
ALTER TABLE store_settings ADD COLUMN domain_last_error TEXT;
