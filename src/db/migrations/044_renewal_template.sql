-- A merchant asking to renew reaches the owner inside the platform, with no
-- payment provider anywhere in the path.
INSERT OR IGNORE INTO notification_templates (key, locale, title, body) VALUES
  ('renewal.requested', 'ar', 'طلب تجديد اشتراك', 'طلب تجديد من {{company}} ({{owner}}). كلّمهم على واتساب وحدد المدة، وبعدها مدّد الحساب من لوحة التحكم.'),
  ('renewal.requested', 'en', 'Renewal requested', 'Renewal requested by {{company}} ({{owner}}). Call them on WhatsApp, agree the period, then extend the account from the control panel.');
