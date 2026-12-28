'use strict';
/**
 * Visual verification pass: seeds a demo database, signs in through the real
 * forms and captures the screens. Screenshots land in /downloads.
 *   node scripts/screenshot.js
 */
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');

const DEMO_DB = '/tmp/zeno-demo.db';
for (const suffix of ['', '-wal', '-shm']) {
  try {
    fs.rmSync(DEMO_DB + suffix);
  } catch (_) {
    /* ignore */
  }
}
process.env.DATABASE_PATH = DEMO_DB;
process.env.PUBLIC_BASE_URL = 'http://127.0.0.1:3011';
process.env.SESSION_SECRET = 'demo-secret-'.padEnd(48, 'y');

const { start } = require('../src/server');
const { migrate } = require('../src/db/migrate');
const db = require('../src/db');
const security = require('../src/core/security');
const registration = require('../src/services/registration');
const tenantsService = require('../src/services/tenants');
const plans = require('../src/services/plans');
const notifications = require('../src/services/notifications');

const OUT = '/downloads';

async function seed() {
  const now = new Date().toISOString();
  const founderHash = await security.hashPassword('FounderDemo123');
  db.run(
    `INSERT INTO users (id, email, email_normalized, phone, full_name, password_hash, status, is_platform, platform_role, locale, title, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', 1, 'super_admin', 'ar', 'Founder & Owner', ?, ?)`,
    ['usr_demo_founder', 'mohamed@zeno.dev', 'mohamed@zeno.dev', '+201215397276', 'Programmer Mohamed Fathy', founderHash, now, now]
  );

  const requests = [
    {
      full_name: 'أحمد محمود',
      company_name: 'متجر النور',
      email: 'ahmed@nour.dev',
      phone: '01012345678',
      password: 'NourStore2026',
      password_confirm: 'NourStore2026',
      business_activity: 'ملابس وموضة',
      requested_system: 'business',
      country: 'مصر',
      city: 'بنها',
      business_description: 'متجر ملابس أونلاين بفرعين',
      terms: 'on'
    },
    {
      full_name: 'منى سعيد',
      company_name: 'صيدلية الشفاء',
      email: 'mona@shifa.dev',
      phone: '01123456789',
      password: 'ShifaPharm2026',
      password_confirm: 'ShifaPharm2026',
      business_activity: 'صيدلية',
      requested_system: 'seller',
      country: 'مصر',
      city: 'القاهرة',
      business_description: 'صيدلية بثلاثة فروع',
      terms: 'on'
    },
    {
      full_name: 'كريم فؤاد',
      company_name: 'شركة السرعة للشحن',
      email: 'karim@soraa.dev',
      phone: '01234567890',
      password: 'SoraaShip2026',
      password_confirm: 'SoraaShip2026',
      business_activity: 'شحن وتوصيل',
      requested_system: 'ship',
      country: 'مصر',
      city: 'الجيزة',
      business_description: 'شركة شحن داخلي',
      terms: 'on'
    }
  ];

  const created = [];
  for (const [index, payload] of requests.entries()) {
    const submitted = await registration.submit(payload, { req: { ip: '127.0.0.1', headers: {} } });
    const approved = await registration.approve({
      requestId: submitted.requestId,
      actor: { id: 'usr_demo_founder' },
      req: { ip: '127.0.0.1', headers: {}, user: { id: 'usr_demo_founder', email: 'mohamed@zeno.dev' } },
      options: {
        planCode: payload.requested_system === 'business' ? 'business' : payload.requested_system === 'seller' ? 'seller_professional' : 'ship_starter',
        trial: index === 2 ? { mode: 'none' } : { mode: 'custom', days: index === 0 ? 14 : 7 }
      }
    });
    created.push({ ...approved, payload });
  }

  // Distinct tenant branding so the white-label claim is visible in the shots.
  tenantsService.updateBranding({
    tenantId: created[0].tenantId,
    data: { display_name: 'متجر النور', color_primary: '#1F2A5A', color_secondary: '#E4572E', color_accent: '#F3C969', contact_phone: '01012345678', address: 'بنها — شارع فريد ندا' },
    actor: null,
    req: null
  });
  tenantsService.updateBranding({
    tenantId: created[1].tenantId,
    data: { display_name: 'صيدلية الشفاء', color_primary: '#0B3B36', color_secondary: '#0E9F6E', color_accent: '#8CE99A' },
    actor: null,
    req: null
  });

  // A few notifications so the workspace is not empty.
  notifications.notify({ userId: created[0].userId, tenantId: created[0].tenantId, templateKey: 'trial.started', locale: 'ar', vars: { days: 14, plan: 'بزنس', ends: '2027-01-10' } });
  return created;
}

(async () => {
  migrate({ silent: true });
  const created = await seed();
  const started = await start({ port: 3011, host: '127.0.0.1', migrateOnBoot: false });
  const base = 'http://127.0.0.1:3011';
  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none']
  });

  const shots = [];
  async function shot(page, name, fullPage = true) {
    const file = path.join(OUT, `zeno-${name}.png`);
    await page.waitForTimeout(350);
    await page.screenshot({ path: file, fullPage });
    shots.push(file);
    console.log('captured', file);
  }

  // Public pages
  const pub = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'ar-EG' });
  const p1 = await pub.newPage();
  await p1.goto(`${base}/`, { waitUntil: 'networkidle' });
  await shot(p1, '01-landing');
  await p1.goto(`${base}/register`, { waitUntil: 'networkidle' });
  await shot(p1, '02-register');
  await p1.goto(`${base}/pricing`, { waitUntil: 'networkidle' });
  await shot(p1, '03-pricing');

  // Founder / ZENO Control
  const ctl = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'ar-EG' });
  const p2 = await ctl.newPage();
  await p2.goto(`${base}/control/login`, { waitUntil: 'networkidle' });
  await shot(p2, '04-control-login');
  await p2.fill('input[name="email"]', 'mohamed@zeno.dev');
  await p2.fill('input[name="password"]', 'FounderDemo123');
  await Promise.all([p2.waitForNavigation({ waitUntil: 'networkidle' }), p2.click('button[type="submit"]')]);
  await shot(p2, '05-control-dashboard');
  await p2.goto(`${base}/control/registrations`, { waitUntil: 'networkidle' });
  await shot(p2, '06-registrations');
  await p2.goto(`${base}/control/tenants`, { waitUntil: 'networkidle' });
  await shot(p2, '07-tenants');
  await p2.goto(`${base}/control/tenants/${created[0].tenantId}`, { waitUntil: 'networkidle' });
  await shot(p2, '08-tenant-detail');
  await p2.goto(`${base}/control/plans`, { waitUntil: 'networkidle' });
  await shot(p2, '09-plans');

  // Tenant workspace (white-label)
  const tenant = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'ar-EG' });
  const p3 = await tenant.newPage();
  await p3.goto(created[0].setupUrl, { waitUntil: 'networkidle' });
  await p3.fill('input[name="password"]', 'NourOwner2026');
  await p3.fill('input[name="password_confirm"]', 'NourOwner2026');
  await Promise.all([p3.waitForNavigation({ waitUntil: 'networkidle' }), p3.click('button[type="submit"]')]);
  await p3.goto(`${base}/app/login`, { waitUntil: 'networkidle' });
  await p3.fill('input[name="email"]', 'ahmed@nour.dev');
  await p3.fill('input[name="password"]', 'NourOwner2026');
  await Promise.all([p3.waitForNavigation({ waitUntil: 'networkidle' }), p3.click('button[type="submit"]')]);
  await shot(p3, '10-workspace-dashboard');
  await p3.goto(`${base}/app/company`, { waitUntil: 'networkidle' });
  await shot(p3, '11-workspace-branding');

  // Mobile
  const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ar-EG' });
  const p4 = await mob.newPage();
  await p4.goto(`${base}/`, { waitUntil: 'networkidle' });
  await shot(p4, '12-mobile-landing');

  await browser.close();
  started.server.close();
  db.close();
  console.log(`\n${shots.length} screenshots written to ${OUT}`);
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
