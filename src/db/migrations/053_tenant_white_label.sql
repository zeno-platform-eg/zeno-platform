-- Every screen a customer sees carries the customer's identity and nothing of
-- the platform's, and the client's own account page keeps the link he filed
-- away himself.

-- The link the client saves on his own account page. The platform never writes
-- it: it comes from the client and belongs to the system he holds.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS client_link TEXT;

-- Two notification templates still named the platform inside the message the
-- customer reads, so they are reworded here. The wording is the only thing that
-- changes; the keys, the variables and the rows stay.
UPDATE notification_templates
   SET body = 'حساب {{company}} اتفعّل. تقدر تدخل من {{url}}'
 WHERE key = 'tenant.activated' AND locale = 'ar';

UPDATE notification_templates
   SET body = 'The {{company}} workspace is active. Sign in at {{url}}'
 WHERE key = 'tenant.activated' AND locale = 'en';

UPDATE notification_templates
   SET body = 'أصدر فريق الدعم رابط تفعيل جديد لحسابك. الرابط صالح ٧٢ ساعة ولمرة واحدة.'
 WHERE key = 'password.reset_issued' AND locale = 'ar';

UPDATE notification_templates
   SET body = 'The support team issued a new single-use setup link for your account. It is valid for 72 hours.'
 WHERE key = 'password.reset_issued' AND locale = 'en';
