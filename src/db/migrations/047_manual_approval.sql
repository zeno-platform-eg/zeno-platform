-- Nothing registers or activates itself.
--
-- The platform shipped with trial.auto_activate = 'true' (the Founder decision
-- of 27 Dec, taken when a trial switching on at registration was what he
-- wanted). He has since decided the opposite: every registration waits in
-- طلبات التسجيل and only he approves it. The switch stays, so he can turn
-- automatic activation back on deliberately from Control, but it is off in the
-- data now, and the review queue is the only way in.
UPDATE platform_settings
   SET value = 'false',
       updated_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
 WHERE key = 'trial.auto_activate';

INSERT INTO platform_settings (key, value, updated_at)
SELECT 'trial.auto_activate',
       'false',
       to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
 WHERE NOT EXISTS (SELECT 1 FROM platform_settings WHERE key = 'trial.auto_activate');

-- The seeded demo tenants are not customers and must never read as ones the
-- Founder approved. They keep their data (the shipping desk is being tested on
-- one of them) and are marked on their face instead: the name says تجريبي and
-- the row carries notes = 'demo', which Control shows as a badge.
UPDATE tenants
   SET name = 'تجريبي · ' || name,
       notes = 'demo',
       updated_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
 WHERE (notes IS NULL OR notes <> 'demo')
   AND name NOT LIKE 'تجريبي%'
   AND owner_user_id IN (SELECT id FROM users WHERE email_normalized LIKE '%@example.com');

-- Their registration requests were approved by the same automatic switch, not
-- by a person, and the queue should say so.
UPDATE registration_requests
   SET review_note = 'بيانات تجريبية — اعتماد تلقائي وقت التهيئة'
 WHERE tenant_id IN (SELECT id FROM tenants WHERE notes = 'demo');
