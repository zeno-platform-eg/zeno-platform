-- The merchant hears from the platform before a trial ends, and again when it has.
-- The lead time is a platform setting the owner changes from his own screens; the
-- default is three days and nothing here hard-codes it again.
INSERT OR IGNORE INTO notification_templates (key, locale, title, body) VALUES
  ('trial.ending', 'ar', 'التجربة قربت تخلص', 'فاضل لك {{days}} أيام على نهاية التجربة. لو حابب تكمل، اختار الباقة اللي تناسبك.'),
  ('trial.ending', 'en', 'Your trial is ending', 'You have {{days}} days left on your trial. If you want to continue, choose the package that suits you.'),
  ('trial.ending_one', 'ar', 'التجربة قربت تخلص', 'فاضل لك يوم واحد على نهاية التجربة. لو حابب تكمل، اختار الباقة اللي تناسبك.'),
  ('trial.ending_one', 'en', 'Your trial is ending', 'You have one day left on your trial. If you want to continue, choose the package that suits you.'),
  ('trial.ended', 'ar', 'التجربة انتهت', 'التجربة انتهت. الأنظمة اللي كنت مشترك فيها اتقفلت لحد ما تختار باقة وتفعّلها.'),
  ('trial.ended', 'en', 'Your trial has ended', 'Your trial has ended. The systems you were using are closed until you choose a package and activate it.');

INSERT OR IGNORE INTO platform_settings (key, value, updated_at) VALUES
  ('trial_reminder_days', '3', datetime('now'));
