'use strict';
/**
 * Trial reminders.
 *
 * Two notices reach the merchant's own التنبيهات list: one before the trial
 * ends, and one when it has. The lead time is read from the platform settings
 * on every run, so the owner changes the number from his screens and the next
 * check uses it; nothing here carries a fixed number of days.
 *
 * The check is idempotent: it writes at most one reminder per subscription per
 * day and one closing notice for good, so opening the page twice does not fill
 * the list with the same message.
 */
const db = require('../db');
const settings = require('./settings');
const notifications = require('./notifications');

const DEFAULT_DAYS = 3;
const DAY = 24 * 60 * 60 * 1000;

function reminderDays() {
  const raw = Number(settings.get('trial_reminder_days', DEFAULT_DAYS));
  if (!isFinite(raw) || raw < 0) return DEFAULT_DAYS;
  return Math.min(60, Math.round(raw));
}

function notifyOnce({ subscription, templateKey, vars, dayKey }) {
  const owner = db.get('SELECT owner_user_id FROM tenants WHERE id = ?', [subscription.tenant_id]);
  const userId = owner ? owner.owner_user_id : null;
  const exists = db.get(
    `SELECT id FROM notifications
      WHERE channel = 'in_app' AND template_key = ? AND coalesce(tenant_id, '') = ?
        AND created_at >= ?`,
    [templateKey, subscription.tenant_id, dayKey]
  );
  if (exists) return false;
  notifications.notify({
    userId,
    tenantId: subscription.tenant_id,
    templateKey,
    locale: 'ar',
    vars
  });
  return true;
}

/** Run the check for every trial. Returns what it wrote, so a caller can log it. */
function run({ now = new Date() } = {}) {
  const days = reminderDays();
  // A trial and a paid period both end on a date, and both are worth a warning.
  const rows = db.all(
    `SELECT id, tenant_id, status, trial_ends_at, current_period_end FROM subscriptions
      WHERE ((status = 'trial' AND trial_ends_at IS NOT NULL)
          OR (status = 'active' AND current_period_end IS NOT NULL))`
  );
  const written = [];
  for (const subscription of rows) {
    const ends = new Date(subscription.trial_ends_at || subscription.current_period_end).getTime();
    if (!isFinite(ends)) continue;
    const left = ends - now.getTime();
    const dayStart = new Date(now.getTime() - (now.getTime() % DAY)).toISOString();
    if (left <= 0) {
      if (notifyOnce({ subscription, templateKey: 'trial.ended', vars: {}, dayKey: '1970-01-01' })) {
        written.push({ subscription: subscription.id, key: 'trial.ended' });
      }
      continue;
    }
    const daysLeft = Math.ceil(left / DAY);
    if (daysLeft > days) continue;
    const key = daysLeft <= 1 ? 'trial.ending_one' : 'trial.ending';
    if (notifyOnce({ subscription, templateKey: key, vars: { days: daysLeft }, dayKey: dayStart })) {
      written.push({ subscription: subscription.id, key, days: daysLeft });
    }
  }
  return { days, written };
}

module.exports = { run, reminderDays, DEFAULT_DAYS };
