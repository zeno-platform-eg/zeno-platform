-- Store media: the shop's own logo and cover, and a gallery per product.
--
-- The logo is uploaded by the platform (the Founder takes it from the merchant
-- on WhatsApp and drops the file in), so it is a plain stored file with no
-- review step: it appears on the storefront the moment it is saved. The cover
-- is what fills the hero; when it is absent the hero is composed from the
-- store's own text and facts instead of showing an empty band.

ALTER TABLE store_settings ADD COLUMN logo_url TEXT;
ALTER TABLE store_settings ADD COLUMN cover_url TEXT;

CREATE TABLE IF NOT EXISTS product_images (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  url        TEXT NOT NULL,
  position   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS product_images_product_idx ON product_images(product_id, position);
