-- Bosta publishes no sandbox, so its adapter documents one environment:
-- production. A connection row written before the adapter said so is stored as
-- staging, and the merchant's card and the Founder's centre both read the row,
-- so the correction belongs in the data as well as in the code.
UPDATE carrier_connections
   SET environment = 'production',
       updated_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
 WHERE carrier = 'bosta'
   AND environment <> 'production';
