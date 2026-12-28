-- Founder decisions of 27 Dec (second review):
--   * a trial activates automatically on registration (manual approval only for
--     paid packages), controlled by this setting;
--   * self-serve password reset is removed by decision — the Founder issues
--     credentials from ZENO Control instead.
INSERT OR IGNORE INTO platform_settings (key, value, updated_at) VALUES
  ('trial.auto_activate', 'true', '2026-12-27T22:00:00.000Z'),
  ('security.self_serve_password_reset', 'false', '2026-12-27T22:00:00.000Z');

INSERT OR IGNORE INTO notification_templates (key, locale, title, body) VALUES
  ('password.reset_issued','ar','تم إصدار رابط دخول جديد','أصدر فريق ZENO رابط تفعيل جديد لحسابك. الرابط صالح ٧٢ ساعة ولمرة واحدة.'),
  ('password.reset_issued','en','A new sign-in link was issued','The ZENO team issued a new single-use setup link for your account. It is valid for 72 hours.');
