'use strict';
/**
 * Subscription reconciliation job.
 * Expires trials and paid periods whose server-side time is up, applies the
 * configured expiry behaviour, notifies tenants and keeps all data.
 *   npm run jobs:reconcile
 * (The server also runs this on boot and every 60 seconds.)
 */
const db = require('../src/db');
const { migrate } = require('../src/db/migrate');
const subscriptions = require('../src/services/subscriptions');

migrate({ silent: true });
const results = subscriptions.reconcile();
if (results.length === 0) {
  console.log('nothing to reconcile');
} else {
  for (const row of results) console.log(`${row.event} → tenant ${row.tenantId}`);
}
db.close();
