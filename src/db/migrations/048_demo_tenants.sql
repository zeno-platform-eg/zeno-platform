-- The rest of the demo shops, marked the same way as the ones migration 047
-- caught. They were built by the boot seeds on a live instance, so their owner
-- addresses are example.com and .dev addresses, not customers'.
UPDATE tenants
   SET name = 'تجريبي · ' || name,
       notes = 'demo',
       updated_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
 WHERE (notes IS NULL OR notes <> 'demo')
   AND name NOT LIKE 'تجريبي%'
   AND owner_user_id IN (
     SELECT id FROM users
      WHERE email_normalized LIKE '%@example.com'
         OR email_normalized LIKE '%.dev'
   );

UPDATE registration_requests
   SET review_note = 'بيانات تجريبية — اعتماد تلقائي وقت التهيئة'
 WHERE tenant_id IN (SELECT id FROM tenants WHERE notes = 'demo')
   AND (review_note IS NULL OR review_note NOT LIKE 'بيانات تجريبية%');
