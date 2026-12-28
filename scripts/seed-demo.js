'use strict';
/**
 * Demo seed for a live instance.
 * Creates the Founder (if missing), three tenants with different plans and
 * branding, and a pending registration so ZENO Control has something to review.
 *
 *   PUBLIC_BASE_URL=https://example.trycloudflare.com node scripts/seed-demo.js
 */
const db = require('../src/db');
const { migrate } = require('../src/db/migrate');
const security = require('../src/core/security');
const registration = require('../src/services/registration');
const tenantsService = require('../src/services/tenants');
const notifications = require('../src/services/notifications');
const settings = require('../src/services/settings');
const store = require('../src/services/store');

const FOUNDER = { email: process.env.DEMO_FOUNDER_EMAIL || 'mohamed@zeno.dev', password: process.env.DEMO_FOUNDER_PASSWORD || '' };
// Demo merchant passwords come from the environment only: nothing in this
// repository is a working credential.
const DEMO_PASSWORD = String(process.env.DEMO_MERCHANT_PASSWORD || '').trim();


// A storefront with nothing in it reads as broken, so the demo merchant gets a
// small catalogue the first time this runs. Only that demo tenant is touched,
// and only while it still has no products of its own.
const DEMO_CATALOG = [
  { name: 'تيشيرت قطن — أسود', sku: 'NOUR-TS-BLK', price: 249, compare_price: 320, cost: 140, stock: 40, description: 'تيشيرت قطن ١٠٠٪، مقاسات M إلى XXL.' },
  { name: 'قميص كتان — أزرق', sku: 'NOUR-SH-BLU', price: 399, compare_price: 450, cost: 220, stock: 25, description: 'قميص كتان صيفي بقصة مستقيمة.' },
  { name: 'بنطلون جينز — كحلي', sku: 'NOUR-JN-NVY', price: 549, compare_price: null, cost: 310, stock: 18, description: 'جينز مستقيم بخامة ثقيلة.' },
  { name: 'جاكيت خفيف — بيج', sku: 'NOUR-JK-BGE', price: 799, compare_price: 950, cost: 470, stock: 10, description: 'جاكيت خفيف ينفع الربيع والخريف.' },
  { name: 'كاب قطن بشعار المتجر', sku: 'NOUR-CAP-01', price: 129, compare_price: null, cost: 60, stock: 60, description: 'كاب قطن مقاس واحد.' }
];

function ensureDemoCatalog(founder) {
  const tenant = tenantsService.getBySlug('nour-store');
  if (!tenant) return;
  const have = db.get('SELECT count(*) AS c FROM products WHERE tenant_id = ?', [tenant.id]).c;
  if (have > 0) return;
  const req = { ip: '127.0.0.1', headers: {}, user: founder };
  for (const item of DEMO_CATALOG) store.saveProduct({ tenantId: tenant.id, data: item, actor: founder, req });
  console.log(`demo catalogue seeded: ${DEMO_CATALOG.length} products for ${tenant.slug}`);
}

async function main() {
  migrate({ silent: true });
  // A seed builds each demo tenant deliberately: submit, then approve with the
  // plan and trial this demo is meant to have. Auto-approval would decide both
  // for us and leave approve() with nothing to do, so it is off for the run and
  // put back exactly as it was afterwards.
  const autoApproveWas = settings.get('registration.auto_approve', false);
  const trialAutoWas = settings.get('trial.auto_activate', true);
  settings.set('registration.auto_approve', false, null);
  settings.set('trial.auto_activate', false, null);
  try {
    await build();
  } finally {
    settings.set('registration.auto_approve', autoApproveWas, null);
    settings.set('trial.auto_activate', trialAutoWas, null);
  }
  db.close();
}

async function build() {
  const now = new Date().toISOString();

  if (!DEMO_PASSWORD) {
    console.log('DEMO_MERCHANT_PASSWORD is not set — demo seed skipped');
    return;
  }

  let founder = db.get("SELECT * FROM users WHERE is_platform = 1 AND platform_role = 'super_admin'");
  const hash = await security.hashPassword(FOUNDER.password);
  if (founder) {
    // An existing owner keeps his password unless DEMO_FOUNDER_PASSWORD is set
    // on purpose: a demo seed must never quietly change the password of the
    // person who runs the system to a value that is written in the code.
    const explicit = String(process.env.DEMO_FOUNDER_PASSWORD || '').trim();
    if (explicit) {
      db.run('UPDATE users SET password_hash = ?, full_name = ?, title = ?, updated_at = ? WHERE id = ?', [
        hash,
        'Mohamed Fathey',
        'Founder & Owner',
        now,
        founder.id
      ]);
      console.log('founder password reset from DEMO_FOUNDER_PASSWORD');
    } else {
      console.log('founder password left as it is (set DEMO_FOUNDER_PASSWORD to reset it)');
    }
  } else {
    db.run(
      `INSERT INTO users (id, email, email_normalized, phone, full_name, password_hash, status, is_platform, platform_role, locale, title, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', 1, 'super_admin', 'ar', 'Founder & Owner', ?, ?)`,
      ['usr_demo_founder', FOUNDER.email, FOUNDER.email.toLowerCase(), '+201215397276', 'Mohamed Fathey', hash, now, now]
    );
    founder = db.get('SELECT * FROM users WHERE id = ?', ['usr_demo_founder']);
  }
  console.log(`founder ready: ${founder.email}`);

  if (db.get('SELECT count(*) AS c FROM tenants').c > 0) {
    // The demo tenants are already there. Keep them, but make sure the demo
    // merchant can sign in with the password this environment carries, so a
    // re-run after a password change is not a dead end.
    const demoUser = db.get("SELECT * FROM users WHERE email_normalized = 'ahmed@nour.dev'");
    if (demoUser) {
      const demoHash = await security.hashPassword(DEMO_PASSWORD);
      db.run("UPDATE users SET password_hash = ?, status = CASE WHEN status = 'invited' THEN 'active' ELSE status END, failed_login_count = 0, locked_until = NULL, updated_at = ? WHERE id = ?", [
        demoHash,
        now,
        demoUser.id
      ]);
      console.log('demo merchant password refreshed from DEMO_MERCHANT_PASSWORD');
    }
    ensureDemoCatalog(founder);
    console.log('tenants already exist — demo seed skipped');
    return;
  }

  const req = { ip: '127.0.0.1', headers: {}, user: founder };
  const demos = [
    {
      payload: {
        full_name: 'أحمد محمود',
        company_name: 'متجر النور',
        email: 'ahmed@nour.dev',
        phone: '01012345678',
        password: DEMO_PASSWORD,
        password_confirm: DEMO_PASSWORD,
        business_activity: 'ملابس وموضة',
        requested_system: 'business',
        country: 'مصر',
        city: 'بنها',
        business_description: 'متجر ملابس أونلاين بفرعين',
        terms: 'on'
      },
      plan: 'business',
      trial: { mode: 'custom', days: 14 },
      branding: {
        display_name: 'متجر النور',
        color_primary: '#1F2A5A',
        color_secondary: '#E4572E',
        color_accent: '#F3C969',
        contact_phone: '01012345678',
        contact_email: 'ahmed@nour.dev',
        address: 'بنها — شارع فريد ندا'
      }
    },
    {
      payload: {
        full_name: 'منى سعيد',
        company_name: 'صيدلية الشفاء',
        email: 'mona@shifa.dev',
        phone: '01123456789',
        password: DEMO_PASSWORD,
        password_confirm: DEMO_PASSWORD,
        business_activity: 'صيدلية',
        requested_system: 'seller',
        country: 'مصر',
        city: 'القاهرة',
        business_description: 'صيدلية بثلاثة فروع',
        terms: 'on'
      },
      plan: 'seller_professional',
      trial: { mode: 'custom', days: 7 },
      branding: {
        display_name: 'صيدلية الشفاء',
        color_primary: '#0B3B36',
        color_secondary: '#0E9F6E',
        color_accent: '#8CE99A',
        contact_phone: '01123456789',
        address: 'القاهرة — مدينة نصر'
      }
    },
    {
      payload: {
        full_name: 'كريم فؤاد',
        company_name: 'شركة السرعة للشحن',
        email: 'karim@soraa.dev',
        phone: '01234567890',
        password: DEMO_PASSWORD,
        password_confirm: DEMO_PASSWORD,
        business_activity: 'شحن وتوصيل',
        requested_system: 'ship',
        country: 'مصر',
        city: 'الجيزة',
        business_description: 'شركة شحن داخلي',
        terms: 'on'
      },
      plan: 'ship_starter',
      trial: { mode: 'none' },
      branding: { display_name: 'شركة السرعة للشحن', color_primary: '#3B2A12', color_secondary: '#C8871B', color_accent: '#F5D06F' }
    }
  ];

  for (const demo of demos) {
    const submitted = await registration.submit(demo.payload, { req });
    const approved = await registration.approve({
      requestId: submitted.requestId,
      actor: founder,
      req,
      options: { planCode: demo.plan, trial: demo.trial }
    });
    tenantsService.updateBranding({ tenantId: approved.tenantId, data: demo.branding, actor: null, req: null });
    notifications.notify({
      userId: approved.userId,
      tenantId: approved.tenantId,
      templateKey: 'tenant.activated',
      locale: 'ar',
      vars: { company: demo.payload.company_name, url: `${require('../src/config').publicBaseUrl}/app/login` }
    });
    console.log(`tenant ready: ${demo.payload.company_name} → setup ${approved.setupUrl}`);
  }

  // One request left pending so the review inbox is not empty.
  const pending = await registration.submit(
    {
      full_name: 'هالة عبد الله',
      company_name: 'مخبز الحلاوة',
      email: 'hala@halawa.dev',
      phone: '01555667788',
      password: DEMO_PASSWORD,
      password_confirm: DEMO_PASSWORD,
      business_activity: 'مخبوزات',
      requested_system: 'store',
      country: 'مصر',
      city: 'المنصورة',
      business_description: 'مخبز وحلويات — طلب فرع تاني',
      terms: 'on'
    },
    { req }
  );
  if (!pending || !pending.ok) {
    throw new Error(`The pending demo request was rejected: ${JSON.stringify((pending && pending.errors) || {})}`);
  }
  console.log('pending request created: مخبز الحلاوة');

  // A freshly approved tenant starts with a setup link, not a password. The
  // demo merchant has to be able to sign in straight away, so give the first
  // demo account the password this environment carries.
  const demoMerchant = db.get("SELECT * FROM users WHERE email_normalized = 'ahmed@nour.dev'");
  if (demoMerchant) {
    const demoHash = await security.hashPassword(DEMO_PASSWORD);
    db.run('UPDATE users SET password_hash = ?, status = CASE WHEN status = \'invited\' THEN \'active\' ELSE status END, failed_login_count = 0, locked_until = NULL, updated_at = ? WHERE id = ?', [
      demoHash,
      now,
      demoMerchant.id
    ]);
    console.log('demo merchant can sign in with DEMO_MERCHANT_PASSWORD');
  }
  ensureDemoCatalog(founder);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
