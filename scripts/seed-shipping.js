'use strict';
/**
 * Demo data for a shipping company: three weeks of shipments across Egyptian
 * cities, with the statuses, COD amounts, couriers and return reasons a real
 * desk sees. Written because a demo screen full of zeros reads as broken.
 *
 * Idempotent: it does nothing if the company already has more than ten
 * shipments of its own.
 */
const crypto = require('node:crypto');
const db = require('../src/db');

// The demo shipping company: whichever tenant actually holds the ship system,
// preferring the one this deployment names. A demo seed must never write into a
// tenant that did not buy shipping.
const preferred = String(process.env.SHIP_DEMO_SLUG || 'soraa-ship');
const tenant =
  db.get('SELECT t.id, t.name FROM tenants t WHERE t.slug = ?', [preferred]) ||
  db.get(`SELECT t.id, t.name FROM tenants t
            JOIN tenant_modules m ON m.tenant_id = t.id AND m.module = 'ship' AND m.status = 'active'
           ORDER BY t.created_at DESC LIMIT 1`);
if (!tenant) {
  console.log('shipping demo tenant not found; nothing seeded');
  process.exit(0);
}

const existing = db.get('SELECT COUNT(*) AS n FROM shipments WHERE tenant_id = ?', [tenant.id]);
if (Number(existing.n) > 10) {
  console.log(`already ${existing.n} shipments for ${tenant.name}; nothing to do`);
  process.exit(0);
}
// A previous partial run leaves its own rows behind; clear them so the demo is
// exactly the set this script writes.
db.run("DELETE FROM shipments WHERE tenant_id = ? AND order_id IN (SELECT id FROM orders WHERE tenant_id = ? AND number LIKE 'SHP-%')", [tenant.id, tenant.id]);
db.run("DELETE FROM orders WHERE tenant_id = ? AND number LIKE 'SHP-%'", [tenant.id]);

const id = (prefix) => `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
const now = Date.now();
const day = 86400000;

const cities = ['القاهرة', 'الجيزة', 'الإسكندرية', 'المنصورة', 'طنطا', 'أسيوط', 'المنيا', 'بورسعيد', 'السويس', 'الفيوم'];
const names = ['أحمد سمير', 'منى عبد الله', 'كريم فؤاد', 'سارة محمود', 'ياسمين حسن', 'محمد رضا', 'هدى إبراهيم', 'عمرو صلاح', 'نورهان علي', 'طارق منير', 'إيمان فتحي', 'خالد يوسف'];
const reasons = ['العميل مش بيرد', 'العنوان غلط', 'العميل رفض الاستلام', 'تأجيل من العميل'];
// A shipping desk without couriers has nobody to assign a parcel to, so the
// seed creates the team it needs before it writes a single shipment.
let couriers = db.all('SELECT id FROM couriers WHERE tenant_id = ?', [tenant.id]);
if (!couriers.length) {
  const team = [
    { name: 'محمود عبد الرحمن', phone: '+201110002001' },
    { name: 'أيمن السيد', phone: '+201110002002' },
    { name: 'حسن الجندي', phone: '+201110002003' }
  ];
  for (const member of team) {
    const courierId = id('cour');
    db.run(
      `INSERT INTO couriers (id, tenant_id, name, phone, commission_per_order, opening_balance, is_active, login_status, failed_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, 8, 0, 1, 'none', 0, ?, ?)`,
      [courierId, tenant.id, member.name, member.phone, new Date().toISOString(), new Date().toISOString()]
    );
  }
  couriers = db.all('SELECT id FROM couriers WHERE tenant_id = ?', [tenant.id]);
}
const carrierCodes = ['shipblu', 'bosta'];

let orders = 0;
let shipments = 0;

for (let index = 0; index < 44; index += 1) {
  const createdAt = new Date(now - Math.floor(Math.random() * 20 + 1) * day - Math.floor(Math.random() * 8) * 3600000);
  const total = Math.round((150 + Math.random() * 3200) / 5) * 5;
  const city = cities[index % cities.length];
  const name = names[index % names.length];
  const orderId = id('ord');
  const number = `SHP-${String(100000 + index)}`;
  db.run(
    `INSERT INTO orders (id, tenant_id, number, customer_name, phone, address, city, subtotal, shipping_fee, discount, total, payment_method, channel, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 'cod', 'online', 'confirmed', ?, ?)`,
    [orderId, tenant.id, number, name, `+2010${String(10000000 + index * 137).slice(0, 8)}`, `${10 + index} شارع الجمهورية`, city, total, total, createdAt.toISOString(), createdAt.toISOString()]
  );
  orders += 1;

  // The last four orders stay without a shipment: they are the inbox.
  if (index >= 40) continue;

  const roll = index % 10;
  const status = roll < 6 ? 'delivered' : roll < 8 ? 'out_for_delivery' : roll < 9 ? 'pending' : 'refused';
  const shipmentId = id('shp');
  const cod = status === 'delivered' || status === 'out_for_delivery' || status === 'pending' ? total : 0;
  db.run(
    `INSERT INTO shipments (id, tenant_id, order_id, carrier_name, tracking_number, status, cost, cod_amount, cod_collected, failure_reason, courier_id, attempt_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      shipmentId,
      tenant.id,
      orderId,
      carrierCodes[index % 2],
      `TRK-${String(700000 + index)}`,
      status,
      Math.round(45 + Math.random() * 40),
      cod,
      status === 'delivered' ? 1 : 0,
      status === 'refused' ? reasons[index % reasons.length] : null,
      couriers.length ? couriers[index % couriers.length].id : null,
      status === 'delivered' ? 1 : Math.min(3, (index % 3) + 1),
      createdAt.toISOString(),
      new Date(createdAt.getTime() + 2 * day).toISOString()
    ]
  );
  shipments += 1;
}

console.log(`seeded ${orders} orders and ${shipments} shipments for ${tenant.name}`);
