'use strict';
/**
 * Seeds a Store Basic tenant (باقة بزنس ستور — plan_store_starter) with real
 * products, prices and orders, so the Store Basic panel can be shown next to a
 * Business Pro workspace without a single zero on screen.
 *
 *   node scripts/seed-store-basic.js
 */
const db = require('../src/db');
const { migrate } = require('../src/db/migrate');
const security = require('../src/core/security');
const registration = require('../src/services/registration');
const tenantsService = require('../src/services/tenants');
const settings = require('../src/services/settings');
const store = require('../src/services/store');

const OWNER = { email: 'basma@hadaia.dev', password: 'WardaGift2026' };

async function main() {
  migrate({ silent: true });
  const founder = db.get("SELECT * FROM users WHERE is_platform = 1 AND platform_role = 'super_admin'");
  if (!founder) throw new Error('run scripts/seed-demo.js first: no founder');

  let tenant = db.get("SELECT * FROM tenants WHERE name = ?", ['بيت الهدايا']);
  if (!tenant) {
    const autoApproveWas = settings.get('registration.auto_approve', false);
    const trialAutoWas = settings.get('trial.auto_activate', true);
    settings.set('registration.auto_approve', false, null);
    settings.set('trial.auto_activate', false, null);
    try {
      const req = { ip: '127.0.0.1', headers: {}, user: founder };
      const submitted = await registration.submit({
        full_name: 'بسمة إبراهيم',
        company_name: 'بيت الهدايا',
        email: OWNER.email,
        phone: '01099887766',
        password: OWNER.password,
        password_confirm: OWNER.password,
        business_activity: 'هدايا ومستلزمات منزل',
        requested_system: 'store',
        country: 'مصر',
        city: 'بنها',
        business_description: 'متجر هدايا أونلاين — باقة بزنس ستور',
        terms: 'on'
      }, { req });
      if (!submitted || !submitted.requestId) throw new Error('submit failed: ' + JSON.stringify(submitted));
      const approved = await registration.approve({
        requestId: submitted.requestId,
        actor: founder,
        req,
        options: { planCode: 'store_starter', trial: { mode: 'custom', days: 14 } }
      });
      tenant = db.get('SELECT * FROM tenants WHERE id = ?', [approved.tenantId]);
      tenantsService.updateBranding({
        tenantId: tenant.id,
        data: {
          display_name: 'بيت الهدايا',
          color_primary: '#5B2333',
          color_secondary: '#C08A2E',
          color_accent: '#F2D6A2',
          contact_phone: '01099887766',
          contact_email: OWNER.email,
          address: 'بنها — شارع فريد ندا'
        },
        actor: null,
        req: null
      });
      console.log('tenant created: بيت الهدايا');
    } finally {
      settings.set('registration.auto_approve', autoApproveWas, null);
      settings.set('trial.auto_activate', trialAutoWas, null);
    }
  }
  const tenantId = tenant.id;

  store.ensureStore(tenantId);
  const slug = store.getSettings(tenantId).slug;
  if (slug !== 'beit-alhadaya') {
    try { store.updateSettings({ tenantId, data: { slug: 'beit-alhadaya' } }); } catch (err) { console.log('slug kept:', err.message); }
  }
  store.updateSettings({
    tenantId,
    data: {
      store_name: 'بيت الهدايا',
      tagline: 'هدايا بتوصل بالمعنى',
      about: 'بيت الهدايا بيجهز هدايا المناسبات وتجهيزات البيت، تغليف مجاني وتوصيل لكل المحافظات.',
      shipping_fee: 45,
      free_shipping_over: 900,
      cod_enabled: true,
      is_published: true,
      address: 'شارع فريد ندا، بنها، القليوبية',
      contact_phone: '01099887766'
    }
  });

  const catalogue = [
    { name: 'بوكس هدية خشبي', price: 480, stock: 22, cost: 300, sku: 'GH-001', description: 'بوكس خشبي مغلف بشريطة ساتان وفيه شمعة وكوب.' },
    { name: 'شموع معطرة 3 قطع', price: 260, stock: 40, cost: 150, sku: 'GH-002', description: 'شموع صويا بريحة الفانيليا واللافندر، 3 قطع.' },
    { name: 'كوب سيراميك بالاسم', price: 190, stock: 55, cost: 95, sku: 'GH-003', description: 'كوب سيراميك 350 مل، الاسم مطبوع عليه.' },
    { name: 'طقم فوط قطن 4 قطع', price: 640, compare: 780, stock: 14, cost: 420, sku: 'GH-004', description: 'فوط قطن مصري 100%، 4 قطع مقاسات مختلفة.' },
    { name: 'ميدالية فضة بالحروف', price: 350, stock: 30, cost: 210, sku: 'GH-005', description: 'ميدالية ستانلس مطلي فضة مع سلسلة.' },
    { name: 'بوكيه ورد صناعي', price: 420, stock: 18, cost: 250, sku: 'GH-006', description: 'بوكيه ورد صناعي بعلبة أنيقة، يدوم سنوات.' },
    { name: 'ألبوم صور جلد', price: 310, stock: 25, cost: 180, sku: 'GH-007', description: 'ألبوم جلد 60 صفحة، يتسع لـ120 صورة.' },
    { name: 'كارت معايدة مخصص', price: 75, stock: 120, cost: 30, sku: 'GH-008', description: 'كارت مطبوع بجملتك الخاصة، مع ظرف.' }
  ];
  const products = {};
  for (const item of catalogue) {
    const existing = db.get('SELECT * FROM products WHERE tenant_id = ? AND sku = ?', [tenantId, item.sku]);
    products[item.name] = store.saveProduct({
      tenantId,
      productId: existing ? existing.id : null,
      data: {
        name: item.name,
        description: item.description,
        price: item.price,
        compare_price: item.compare || null,
        stock: item.stock,
        cost: item.cost,
        sku: item.sku,
        is_active: true
      }
    });
  }

  if (!db.get('SELECT 1 AS x FROM orders WHERE tenant_id = ?', [tenantId])) {
    const orders = [
      { name: 'نهى سامي', phone: '01011223344', address: '٩ شارع الجيش، بنها', city: 'القليوبية', items: [['بوكس هدية خشبي', 1], ['كارت معايدة مخصص', 2]], status: 'delivered' },
      { name: 'عمر فتحي', phone: '01122334455', address: '٣ شارع التحرير، القاهرة', city: 'القاهرة', items: [['طقم فوط قطن 4 قطع', 1]], status: 'shipped' },
      { name: 'مي عبد الرحمن', phone: '01233445566', address: '١٢ عمارات العبور، مدينة نصر', city: 'القاهرة', items: [['شموع معطرة 3 قطع', 2]], status: 'confirmed' },
      { name: 'حسام الدين', phone: '01555667799', address: '٧ شارع النيل، المنصورة', city: 'الدقهلية', items: [['ميدالية فضة بالحروف', 1], ['كوب سيراميك بالاسم', 1]], status: 'delivered' },
      { name: 'ياسمين طارق', phone: '01066778899', address: '٤ شارع الجمهورية، طنطا', city: 'الغربية', items: [['بوكيه ورد صناعي', 1]], status: 'preparing' }
    ];
    for (const order of orders) {
      const cartStore = { tenant_id: tenantId, slug: store.getSettings(tenantId).slug, shipping_fee: 45 };
      const cart = store.addToCart(cartStore, { productId: products[order.items[0][0]].id, quantity: order.items[0][1] });
      for (const [name, qty] of order.items.slice(1)) {
        store.addToCart(cartStore, { token: cart.token, productId: products[name].id, quantity: qty });
      }
      const placed = store.checkout(
        { tenant_id: tenantId, slug: cartStore.slug },
        { token: cart.token, customer: { name: order.name, phone: order.phone, address: order.address, city: order.city } }
      );
      const path = ['new', 'confirmed', 'preparing', 'shipped', 'delivered'];
      for (const status of path.slice(1, path.indexOf(order.status) + 1)) {
        store.setOrderStatus({ tenantId, orderId: placed.id, status });
      }
    }
  }

  const stats = store.storeStats(tenantId);
  console.log('Store Basic ready:', {
    tenantId,
    slug: store.getSettings(tenantId).slug,
    products: db.get('SELECT count(*) AS c FROM products WHERE tenant_id = ? AND is_active = 1', [tenantId]).c,
    orders: stats.orders,
    revenue: stats.revenue
  });
  db.close();
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
