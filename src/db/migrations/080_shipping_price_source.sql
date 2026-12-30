-- من فين جه سعر الشحن: the price on a parcel now says where it came from.
--
-- A parcel's shipping price comes from one of three places: the clerk typed it,
-- the governorate fell in a zone, or nothing was set and the policy default
-- applied. Until now the service computed which one and then dropped it, so when
-- a merchant asked why he was charged 60 the office had to re-read the zone list
-- and guess. The row answers now.
--
-- MIGRATION NUMBER: provisional. The pusher renumbers it; scripts/backup.js
-- applies later migrations by their numeric prefix.

ALTER TABLE shipments ADD COLUMN IF NOT EXISTS shipping_source TEXT;
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS shipping_zone TEXT;
