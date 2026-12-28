'use strict';
/**
 * Believable sample data for the two demo shops, so a panel opened for a review
 * is not a wall of zeros.
 *
 * Only the two demo slugs are touched, and only while they still have no
 * products of their own: a real merchant's catalogue is never seeded, and a
 * second run changes nothing.
 */
const db = require('../src/db');

const CATALOGUE = {
  'baraka-store': [
    { name: 'قميص قطن — أبيض', sku: 'BRK-SH-WHT', price: 449, compare: 550, cost: 240, stock: 32, desc: 'قميص قطن مصري ١٠٠٪، مقاسات M إلى XXL.' },
    { name: 'بنطلون تشينو — كحلي', sku: 'BRK-CH-NVY', price: 599, compare: null, cost: 330, stock: 24, desc: 'تشينو قطن بقصة مستقيمة، ينفع الشغل والخروج.' },
    { name: 'تيشيرت بولو — كحلي', sku: 'BRK-PL-NVY', price: 329, compare: 399, cost: 170, stock: 48, desc: 'بولو بيكيه، خامة تتنفس في الصيف.' },
    { name: 'جاكيت جينز — أزرق', sku: 'BRK-JK-BLU', price: 899, compare: 1100, cost: 520, stock: 12, desc: 'جاكيت جينز ثقيل بقصة كلاسيك.' },
    { name: 'حزام جلد طبيعي', sku: 'BRK-BL-01', price: 249, compare: null, cost: 110, stock: 40, desc: 'حزام جلد طبيعي بإبزيم معدني.' },
    { name: 'شوز سنيكرز — أبيض', sku: 'BRK-SN-WHT', price: 749, compare: 899, cost: 420, stock: 18, desc: 'سنيكرز خفيف للاستخدام اليومي.' }
  ],
  'ward-store': [
    { name: 'بوكيه ورد طبيعي — ٢٠ وردة', sku: 'WRD-BQ-20', price: 650, compare: 750, cost: 380, stock: 15, desc: 'بوكيه ورد بلدي مع تغليف وشريطة.' },
    { name: 'بوكيه ورد جوري أحمر', sku: 'WRD-BQ-RED', price: 1200, compare: null, cost: 700, stock: 8, desc: 'ورد جوري هولندي، ١٥ وردة.' },
    { name: 'صندوق ورد مع شوكولاتة', sku: 'WRD-BOX-CH', price: 950, compare: 1100, cost: 560, stock: 10, desc: 'صندوق خشب فيه ورد طبيعي وعلبة شوكولاتة.' },
    { name: 'توزيعة ورد صغيرة', sku: 'WRD-MINI', price: 320, compare: null, cost: 165, stock: 22, desc: 'توزيعة صغيرة تنفع هدية سريعة.' },
    { name: 'أوركيد في أصيص', sku: 'WRD-ORCH', price: 480, compare: 550, cost: 260, stock: 6, desc: 'أوركيد أبيض في أصيص سيراميك.' }
  ]
};

const CUSTOMERS = [
  { name: 'أحمد سمير', email: 'ahmed.samir@example.com', phone: '01011223344', city: 'القاهرة', address: 'مدينة نصر — شارع عباس العقاد ٢٤' },
  { name: 'منى عبد الرحمن', email: 'mona.abdelrahman@example.com', phone: '01122334455', city: 'الجيزة', address: 'الدقي — شارع التحرير ١٥' },
  { name: 'كريم مصطفى', email: 'karim.mostafa@example.com', phone: '01233445566', city: 'الإسكندرية', address: 'سموحة — شارع فوزي معاذ ٧' },
  { name: 'سارة إبراهيم', email: 'sara.ibrahim@example.com', phone: '01099887766', city: 'المنصورة', address: 'المشاية — شارع الجيش ٣١' },
  { name: 'يوسف حسن', email: 'youssef.hassan@example.com', phone: '01555667788', city: 'القاهرة', address: 'المعادي — شارع ٩ ١٢' }
];

// How each of the last fourteen days went: how many orders, and which of them
// reached which stage. A shop mid-week looks different from a shop on Friday.
const DAY_PLAN = [
  { back: 13, orders: 2, statuses: ['delivered', 'delivered'] },
  { back: 12, orders: 1, statuses: ['delivered'] },
  { back: 11, orders: 3, statuses: ['delivered', 'cancelled', 'delivered'] },
  { back: 10, orders: 2, statuses: ['delivered', 'delivered'] },
  { back: 9, orders: 2, statuses: ['delivered', 'delivered'] },
  { back: 8, orders: 4, statuses: ['delivered', 'delivered', 'delivered', 'delivered'] },
  { back: 7, orders: 3, statuses: ['delivered', 'delivered', 'delivered'] },
  { back: 6, orders: 2, statuses: ['delivered', 'delivered'] },
  { back: 5, orders: 5, statuses: ['delivered', 'delivered', 'delivered', 'delivered', 'delivered'] },
  { back: 4, orders: 3, statuses: ['shipped', 'delivered', 'delivered'] },
  { back: 3, orders: 4, statuses: ['shipped', 'shipped', 'delivered', 'delivered'] },
  { back: 2, orders: 3, statuses: ['preparing', 'shipped', 'delivered'] },
  { back: 1, orders: 4, statuses: ['new', 'preparing', 'shipped', 'shipped'] },
  { back: 0, orders: 3, statuses: ['new', 'new', 'preparing'] }
];

function iso(daysBack, hour) {
  const d = new Date();
  d.setDate(d.getDate() - daysBack);
  d.setHours(hour, (hour * 7) % 60, 0, 0);
  return d.toISOString();
}

function seedCatalogue(tenant) {
  const items = CATALOGUE[tenant.slug];
  if (!items) return [];
  const have = db.get('SELECT count(*) AS c FROM products WHERE tenant_id = ?', [tenant.id]).c;
  if (have > 0) return db.all('SELECT * FROM products WHERE tenant_id = ? ORDER BY name', [tenant.id]);
  const now = new Date().toISOString();
  const ids = [];
  items.forEach((item, index) => {
    const id = `prd_demo_${tenant.slug.replace(/[^a-z0-9]/g, '')}_${index + 1}`;
    db.run(
      `INSERT INTO products (name, description, sku, barcode, price, compare_price, cost, weight_g, stock, track_stock, image_url,
         seo_title, seo_description, is_active, category_id, id, tenant_id, created_at, updated_at)
       VALUES (?, ?, ?, NULL, ?, ?, ?, NULL, ?, 1, NULL, NULL, NULL, 1, NULL, ?, ?, ?, ?)`,
      [item.name, item.desc, item.sku, item.price, item.compare, item.cost, item.stock, id, tenant.id, now, now]
    );
    ids.push(id);
  });
  return db.all('SELECT * FROM products WHERE tenant_id = ? ORDER BY name', [tenant.id]);
}

function seedShop(tenant, products) {
  if (!products.length) return;
  // A sold line can no longer be edited (the database refuses it), so a demo
  // order set that predates the cost column is rebuilt rather than patched. Only
  // the rows this script itself wrote are touched, and only when not one of them
  // carries a cost.
  const ordersHave = db.get('SELECT count(*) AS c FROM orders WHERE tenant_id = ?', [tenant.id]).c;
  const costed = db.get(
    `SELECT count(*) AS c FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE o.tenant_id = ? AND i.unit_cost IS NOT NULL`,
    [tenant.id]
  ).c;
  if (ordersHave > 0 && costed > 0) return;
  if (ordersHave > 0 && costed === 0) {
    db.run("DELETE FROM order_items WHERE tenant_id = ? AND order_id IN (SELECT id FROM orders WHERE tenant_id = ? AND id LIKE 'ord_demo_%')", [tenant.id, tenant.id]);
    db.run("DELETE FROM order_returns WHERE tenant_id = ? AND id LIKE 'ret_demo_%'", [tenant.id]);
    db.run("DELETE FROM orders WHERE tenant_id = ? AND id LIKE 'ord_demo_%'", [tenant.id]);
  }

  const now = new Date().toISOString();
  const customerIds = [];
  CUSTOMERS.forEach((customer, index) => {
    const id = `cus_demo_${tenant.slug.replace(/[^a-z0-9]/g, '')}_${index + 1}`;
    db.run(
      `INSERT INTO store_customers (id, tenant_id, email, full_name, phone, orders_count, total_spent, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)
       ON CONFLICT (tenant_id, email) DO UPDATE SET full_name = excluded.full_name, phone = excluded.phone, updated_at = excluded.updated_at`,
      [id, tenant.id, customer.email, customer.name, customer.phone, iso(14 - index, 10), now]
    );
    customerIds.push(id);
  });

  let sequence = 1000;
  let customerIndex = 0;
  for (const day of DAY_PLAN) {
    for (let n = 0; n < day.orders; n += 1) {
      sequence += 1;
      const customer = CUSTOMERS[customerIndex % CUSTOMERS.length];
      const customerId = customerIds[customerIndex % customerIds.length];
      customerIndex += 1;
      const first = products[(sequence + n) % products.length];
      const second = products[(sequence + n + 2) % products.length];
      const lines = [
        { product: first, qty: 1 + ((sequence + n) % 2) },
        { product: second, qty: 1 }
      ];
      const subtotal = lines.reduce((sum, line) => sum + line.product.price * line.qty, 0);
      const shipping = subtotal >= 1000 ? 0 : 50;
      const total = subtotal + shipping;
      const status = day.statuses[n % day.statuses.length];
      const orderId = `ord_demo_${tenant.slug.replace(/[^a-z0-9]/g, '')}_${sequence}`;
      const createdAt = iso(day.back, 10 + (n * 2) % 9);
      db.run(
        `INSERT INTO orders (id, tenant_id, number, customer_id, customer_name, phone, email, address, city, notes,
           subtotal, shipping_fee, discount, total, coupon_code, payment_method, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 0, ?, NULL, 'cod', ?, ?, ?)`,
        [
          orderId, tenant.id, `Z-${sequence}`, customerId, customer.name, customer.phone, customer.email,
          customer.address, customer.city, subtotal, shipping, total, status, createdAt, createdAt
        ]
      );
      for (const line of lines) {
        db.run(
          `INSERT INTO order_items (id, order_id, tenant_id, product_id, name, unit_price, quantity, line_total, unit_cost)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            `itm_demo_${orderId.slice(-8)}_${line.product.id.slice(-2)}_${line.qty}`,
            orderId, tenant.id, line.product.id, line.product.name, line.product.price, line.qty,
            line.product.price * line.qty, line.product.cost
          ]
        );
      }
      if (status === 'delivered' || status === 'shipped') {
        db.run('UPDATE store_customers SET orders_count = orders_count + 1, total_spent = total_spent + ?, updated_at = ? WHERE id = ?', [
          total, now, customerId
        ]);
      }
    }
  }

  // One return on a delivered order, so the returns screen has a real row.
  const delivered = db.get("SELECT * FROM orders WHERE tenant_id = ? AND status = 'delivered' ORDER BY created_at DESC LIMIT 1", [tenant.id]);
  if (delivered) {
    const item = db.get('SELECT * FROM order_items WHERE order_id = ? LIMIT 1', [delivered.id]);
    const returnId = `ret_demo_${tenant.slug.replace(/[^a-z0-9]/g, '')}_1`;
    db.run(
      `INSERT INTO order_returns (id, tenant_id, order_id, shipment_id, number, reason, status, refund_amount, refund_method, refunded_at, received_at, inspected_at, notes, created_at, updated_at)
       VALUES (?, ?, ?, NULL, ?, ?, 'refunded', ?, 'cod', ?, ?, ?, ?, ?, ?)`,
      [
        returnId, tenant.id, delivered.id, 'R-1001', 'المقاس مش مناسب',
        item ? item.line_total : 0, iso(1, 12), iso(2, 12), iso(2, 13), 'تم الاستلام والفحص',
        iso(3, 11), now
      ]
    );
    if (item) {
      db.run(
        `INSERT INTO order_return_items (id, tenant_id, return_id, order_item_id, product_id, name, quantity, unit_price, condition, restocked, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, 'good', 1, ?)`,
        [`rit_demo_${tenant.slug.replace(/[^a-z0-9]/g, '')}_1`, tenant.id, returnId, item.id, item.product_id, item.name, item.unit_price, iso(2, 12)]
      );
    }
  }
}

function main() {
  let seeded = 0;
  for (const slug of Object.keys(CATALOGUE)) {
    const tenant = db.get('SELECT * FROM tenants WHERE slug = ?', [slug]);
    if (!tenant) continue;
    const products = seedCatalogue(tenant);
    seedShop(tenant, products);
    // A line written before the cost column was filled in would make the profit
    // card read zero, so the demo shops' lines are given their cost every run.
    db.run(
      `UPDATE order_items SET unit_cost = (SELECT p.cost FROM products p WHERE p.id = order_items.product_id)
        WHERE tenant_id = ? AND unit_cost IS NULL AND product_id IS NOT NULL`,
      [tenant.id]
    );
    const counts = {
      products: db.get('SELECT count(*) AS c FROM products WHERE tenant_id = ?', [tenant.id]).c,
      orders: db.get('SELECT count(*) AS c FROM orders WHERE tenant_id = ?', [tenant.id]).c,
      customers: db.get('SELECT count(*) AS c FROM store_customers WHERE tenant_id = ?', [tenant.id]).c,
      returns: db.get('SELECT count(*) AS c FROM order_returns WHERE tenant_id = ?', [tenant.id]).c
    };
    seeded += 1;
    console.log(`showcase ${slug}: ${counts.products} products, ${counts.orders} orders, ${counts.customers} customers, ${counts.returns} returns`);
  }
  if (!seeded) console.log('showcase: demo tenants not found, nothing seeded');
  db.close();
}

try {
  main();
} catch (err) {
  console.error('showcase seed failed:', err && err.stack ? err.stack : err);
  process.exitCode = 1;
}
