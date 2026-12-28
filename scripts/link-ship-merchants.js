'use strict';
/**
 * Attach a shipping company's parcels to its merchants.
 *
 * The invoice screen counts parcels per merchant, and a parcel with no merchant
 * is invisible to it: the company sees 40 shipments on its dashboard and an
 * invoice of zeros. This gives every unassigned parcel of a company to its first
 * merchant, once, so the invoice reflects the work that was actually done.
 */
const db = require('../src/db');

function main() {
  const tenants = db.all("SELECT DISTINCT tenant_id FROM shipments WHERE merchant_id IS NULL");
  let linked = 0;
  for (const row of tenants) {
    const merchant = db.get(
      'SELECT id, name FROM ship_merchants WHERE tenant_id = ? AND is_active = 1 ORDER BY created_at LIMIT 1',
      [row.tenant_id]
    );
    if (!merchant) continue;
    const before = db.get('SELECT count(*) AS c FROM shipments WHERE tenant_id = ? AND merchant_id IS NULL', [row.tenant_id]).c;
    db.run('UPDATE shipments SET merchant_id = ? WHERE tenant_id = ? AND merchant_id IS NULL', [merchant.id, row.tenant_id]);
    linked += before;
    console.log(`ship invoices: ${before} parcel(s) attached to ${merchant.name}`);
  }
  if (!linked) console.log('ship invoices: nothing to attach');
  db.close();
}

try {
  main();
} catch (err) {
  console.error('ship invoice link failed:', err && err.message ? err.message : err);
  process.exitCode = 1;
}
