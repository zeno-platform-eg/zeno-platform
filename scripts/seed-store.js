'use strict';
/**
 * Seeds a realistic ZENO Store for the demo tenant (متجر النور) using the same
 * service functions the application calls, so the demo data obeys the same
 * validation, stock and totals rules as real traffic.
 *
 *   node scripts/seed-store.js
 */
const db = require('../src/db');
const store = require('../src/services/store');

const tenant = db.get("SELECT * FROM tenants WHERE name = ?", ['متجر النور']);
if (!tenant) {
  console.error('Demo tenant not found. Run scripts/seed-demo.js first.');
  process.exit(1);
}
const tenantId = tenant.id;
const settings = store.ensureStore(tenantId);
if (settings.slug !== 'nour-store') {
  // A fresh install generates a placeholder slug. The demo store always answers
  // on the same address so the README can name one URL.
  try {
    store.updateSettings({ tenantId, data: { slug: 'nour-store' } });
  } catch (err) {
    console.error(`Could not set the demo slug (${err.message}); keeping ${settings.slug}.`);
  }
}

store.updateSettings({
  tenantId,
  data: {
    store_name: 'متجر النور',
    tagline: 'كل احتياجات البيت في مكان واحد',
    about: 'متجر النور بيوفر مستلزمات البيت والملابس والإلكترونيات بأسعار مناسبة، توصيل لكل محافظات مصر.',
    shipping_fee: 35,
    free_shipping_over: 750,
    cod_enabled: true,
    is_published: true,
    address: 'شارع الجمهورية، بنها، القليوبية',
    contact_phone: '0100 123 4567',
    return_policy: 'الاستبدال أو الاسترجاع خلال 14 يوم من الاستلام بشرط إن المنتج بحالته الأصلية.'
  }
});

const categories = {};
for (const name of ['ملابس', 'إلكترونيات', 'مستلزمات المنزل']) {
  const existing = db.get('SELECT * FROM categories WHERE tenant_id = ? AND name = ?', [tenantId, name]);
  categories[name] = existing ? existing.id : store.createCategory({ tenantId, name }).id;
}

const catalogue = [
  { name: 'تيشيرت قطن رجالي', category: 'ملابس', price: 350, compare: 450, stock: 24, cost: 230, sku: 'TS-001', description: 'تيشيرت قطن 100% مقاس L، متوفر بكل المقاسات.' },
  { name: 'بنطلون جينز مستقيم', category: 'ملابس', price: 690, stock: 12, cost: 450, sku: 'JN-014', description: 'جينز مستقيم قماش ثقيل، مقاسات 30 إلى 38.' },
  { name: 'حذاء رياضي خفيف', category: 'ملابس', price: 890, compare: 1100, stock: 8, cost: 590, sku: 'SH-220', description: 'حذاء رياضي للجري، نعل مرن وتهوية كاملة.' },
  { name: 'سماعة بلوتوث لاسلكية', category: 'إلكترونيات', price: 1250, stock: 15, cost: 860, sku: 'AU-900', description: 'سماعة بلوتوث 5.3، بطارية 30 ساعة، عزل للضوضاء.' },
  { name: 'شاحن سريع 25 وات', category: 'إلكترونيات', price: 280, stock: 40, cost: 180, sku: 'CH-025', description: 'شاحن USB-C سريع 25 وات مع كابل 1 متر.' },
  { name: 'كابل Type-C مضفر', category: 'إلكترونيات', price: 120, stock: 60, cost: 70, sku: 'CB-100', description: 'كابل شحن ونقل بيانات بطول 1.5 متر.' },
  { name: 'طقم أكواب زجاج 6 قطع', category: 'مستلزمات المنزل', price: 240, stock: 18, cost: 150, sku: 'GL-006', description: 'أكواب زجاج مقاوم للحرارة، 6 قطع.' },
  { name: 'منظم أدراج خشبي', category: 'مستلزمات المنزل', price: 420, compare: 520, stock: 9, cost: 270, sku: 'OR-011', description: 'منظم أدراج من الخشب الطبيعي، 4 أقسام.' }
];

const products = {};
for (const item of catalogue) {
  const existing = db.get('SELECT * FROM products WHERE tenant_id = ? AND sku = ?', [tenantId, item.sku]);
  // Re-running the seed refreshes the catalogue instead of skipping it, so a
  // schema change (a new product field) reaches already-seeded demo data.
  products[item.name] = store.saveProduct({
    tenantId,
    productId: existing ? existing.id : null,
    data: {
      name: item.name,
      description: item.description,
      category_id: categories[item.category],
      price: item.price,
      compare_price: item.compare || null,
      stock: item.stock,
      cost: item.cost,
      sku: item.sku,
      is_active: true
    }
  });
}

if (!db.get('SELECT 1 AS x FROM coupons WHERE tenant_id = ?', [tenantId])) {
  store.createCoupon({ tenantId, data: { code: 'NOUR10', kind: 'percent', value: 10, min_total: 500, usage_limit: 50 } });
  store.createCoupon({ tenantId, data: { code: 'WELCOME50', kind: 'fixed', value: 50, min_total: 300, usage_limit: 100 } });
}

if (!db.get('SELECT 1 AS x FROM orders WHERE tenant_id = ?', [tenantId])) {
  const orders = [
    { name: 'سارة محمود', phone: '01098765432', address: '١٢ شارع النيل، المعادي', city: 'القاهرة', items: [['تيشيرت قطن رجالي', 2], ['كابل Type-C مضفر', 1]], status: 'delivered' },
    { name: 'أحمد عبد الله', phone: '01155667788', address: '٥ شارع الجيش، بنها', city: 'القليوبية', items: [['سماعة بلوتوث لاسلكية', 1]], status: 'shipped' },
    { name: 'منة الله حسن', phone: '01277889900', address: '٧ عمارات العبور، مدينة نصر', city: 'القاهرة', items: [['طقم أكواب زجاج 6 قطع', 1], ['منظم أدراج خشبي', 1]], status: 'confirmed', coupon: 'NOUR10' }
  ];
  for (const order of orders) {
    const cart = store.addToCart(
      { tenant_id: tenantId, slug: store.getSettings(tenantId).slug, shipping_fee: 35 },
      { productId: products[order.items[0][0]].id, quantity: order.items[0][1] }
    );
    for (const [name, qty] of order.items.slice(1)) {
      store.addToCart(
        { tenant_id: tenantId, slug: store.getSettings(tenantId).slug, shipping_fee: 35 },
        { token: cart.token, productId: products[name].id, quantity: qty }
      );
    }
    const placed = store.checkout(
      { tenant_id: tenantId, slug: store.getSettings(tenantId).slug },
      { token: cart.token, customer: { name: order.name, phone: order.phone, address: order.address, city: order.city }, couponCode: order.coupon }
    );
    if (order.status !== 'new') {
      const path = ['new', 'confirmed', 'preparing', 'shipped', 'delivered'];
      for (const status of path.slice(1, path.indexOf(order.status) + 1)) {
        store.setOrderStatus({ tenantId, orderId: placed.id, status });
      }
    }
  }
}

if (!db.get('SELECT 1 AS x FROM reviews WHERE tenant_id = ?', [tenantId])) {
  store.addReview(
    { tenant_id: tenantId },
    { productId: products['سماعة بلوتوث لاسلكية'].id, name: 'أحمد ع.', rating: 5, body: 'الصوت نقي جدًا والبطارية بتقعد يومين.' }
  );
}

const stats = store.storeStats(tenantId);
console.log('Store ready:', {
  slug: store.getSettings(tenantId).slug,
  products: db.get('SELECT count(*) AS c FROM products WHERE tenant_id = ?', [tenantId]).c,
  orders: stats.orders,
  revenue: stats.revenue
});
