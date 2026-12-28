'use strict';
/**
 * Hero preview — the new enterprise hero, rendered on its own page so it can be
 * reviewed before it is applied to the live landing page. Nothing here is
 * wired into `/`; this route exists only to be looked at.
 */
const express = require('express');

/** Escape a value for HTML text. The plan names come from the database. */
const esc = (value) =>
  String(value === undefined || value === null ? '' : value).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

const router = express.Router();

const NAV = [
  { href: '#top', ar: 'الرئيسية', en: 'Home' },
  { href: '/pricing', ar: 'الأنظمة', en: 'Systems' },
  { href: '#features', ar: 'المميزات', en: 'Features' },
  { href: '/pricing', ar: 'الأسعار', en: 'Pricing' },
  { href: '#demo', ar: 'تجربة الأنظمة', en: 'Live demo' },
  { href: '#about', ar: 'من نحن', en: 'About' },
  { href: '#contact', ar: 'تواصل معنا', en: 'Contact' }
];

const TRUST = [
  {
    ar: 'أربعة أنظمة متكاملة',
    en: 'Four connected systems',
    icon: '<rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/>'
  },
  {
    ar: 'قاعدة بيانات مستقلة لكل شركة',
    en: 'A separate database per company',
    icon: '<path d="M12 3l7 3v6c0 4.2-2.9 7.6-7 9-4.1-1.4-7-4.8-7-9V6l7-3z"/><path d="M9 12l2.2 2.2L15.5 10"/>'
  },
  {
    ar: 'دعم فني بالعربي',
    en: 'Support in Arabic',
    icon: '<path d="M21 12a8 8 0 0 1-8 8H7l-4 3v-6.5A8 8 0 0 1 11 4h2a8 8 0 0 1 8 8z"/><path d="M9 11h6M9 15h4"/>'
  }
];

function icon(paths, size = 16) {
  return `<svg class="pv-ico" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

/**
 * The ribbon. Drawn, not photographed: layered gradient bands with one specular
 * edge each, so it stays sharp at any width and costs no image request.
 */

/**
 * The landing page describes what the products do, so it is written from the
 * permission set and the tables that exist, not from marketing copy: the roles
 * named are the roles the code grants, and the reports named are the ones a
 * person can actually print or export today.
 */
const PRODUCTS = [
  {
    key: 'store',
    num: '01',
    ar: 'المتجر',
    en: 'Store',
    leadAr: 'متجر أونلاين كامل، من المنتج لحد الطلب اللي اتسلّم.',
    leadEn: 'A complete online store, from the product to the delivered order.',
    doesAr: [
      'منتجات ومتغيّرات وتصنيفات وصور، وسعر خصم وتكلفة',
      'سلة وشراء كزائر، كوبونات بحد أدنى وحد استخدام',
      'طلبات بدورة حالات كاملة، وسجل لكل تغيير',
      'مرتجعات ترجّع المخزون وتحسب المبلغ المدفوع',
      'مناطق توصيل وأسعارها، وشحن مجاني بشرط، ودفع عند الاستلام'
    ],
    doesEn: [
      'Products, variants, categories, images, a compare price and a cost',
      'Cart and guest checkout, coupons with a minimum and a usage limit',
      'Orders with a full status cycle and a log for every change',
      'Returns that restore stock and refund what was actually paid',
      'Delivery zones with prices, conditional free shipping, cash on delivery'
    ],
    rolesAr: ['مالك الحساب: كل صلاحيات المتجر', 'مدير المتجر: المنتجات والطلبات', 'العميل: واجهة المتجر بدون أي صلاحية إدارية'],
    rolesEn: ['Owner: every store permission', 'Store manager: products and orders', 'Customer: the storefront, with no admin permission'],
    reportsAr: ['فاتورة الطلب وإيصاله للطباعة', 'ملخص تجهيز للطباعة', 'أرقام لوحة المتجر: الطلبات والإيراد والمخزون المنخفض'],
    reportsEn: ['The order invoice and receipt, printable', 'A packing sheet, printable', 'The store dashboard numbers: orders, revenue, low stock']
  },
  {
    key: 'seller',
    num: '02',
    ar: 'البيع',
    en: 'Seller',
    leadAr: 'كاشير ومخزون، للبيع من الفرع ومن المخزن.',
    leadEn: 'Counter and stock: selling from the branch and from the warehouse.',
    doesAr: [
      'كاشير سريع: بحث وباركود، سلة، خصم بحد أعلى يحدده المالك',
      'تعليق واستكمال الفواتير، وإلغاء بصلاحية',
      'ورديات: فتح وإغلاق، عهدة، فروق نقدية، حركة نقد',
      'مخازن متعددة، أرصدة لكل مخزن، تحويل بينها، وجرد بفرق',
      'سجل حركات مخزون بكل سبب ومين عمله، وحد إعادة طلب'
    ],
    doesEn: [
      'A fast counter: search and barcode, cart, a discount ceiling the owner sets',
      'Hold and resume invoices, and a void that needs its permission',
      'Shifts: open and close, a float, cash differences, cash movement',
      'Several warehouses, a balance each, transfers between them, and stock counts',
      'A stock ledger with a reason and an actor on every movement, and reorder levels'
    ],
    rolesAr: ['مالك البيع: كل الصلاحيات', 'موظف بيع: بيع ومرتجع ووردية', 'كاشير: بيع وخصم ومرتجع ووردية', 'مدير المخزن: المخزون فقط'],
    rolesEn: ['Seller owner: everything', 'Seller staff: sell, return, shift', 'Cashier: sell, discount, return, shift', 'Warehouse manager: inventory only'],
    reportsAr: ['إيصال 80 مم بالفاتورة والدفع والباقي', 'تقرير الوردية: إجمالياتها وفروقها', 'سجل حركات المخزون لكل صنف', 'تنبيه الأصناف تحت حد الطلب'],
    reportsEn: ['An 80mm receipt with the invoice, the payment and the change', 'The shift report: its totals and its differences', 'The stock ledger per item', 'Items at or below their reorder level']
  },
  {
    key: 'ship',
    num: '03',
    ar: 'الشحن',
    en: 'Ship',
    leadAr: 'نظام شحن مستقل: شحنات ومندوبين وناقلين وتحصيل وتسويات.',
    leadEn: 'A shipping system of its own: parcels, couriers, carriers, collection and settlement.',
    doesAr: [
      'شحنة برقم تتبع وبوليصة، ومحتوى ووزن وقيمة تحصيل',
      'ستة عشر حالة للشحنة، والانتقال بينها محكوم بسبب ومن غيّره',
      'سجل حالات متسلسل ببصمة: أي تعديل أو حذف فيه يبان',
      'مناديب وبوابة مندوب بدخول مستقل بالرقم والرمز',
      'ناقلون بطبقة مستقلة لكل شركة، وWebhooks موقّعة، ومحاولات تسليم ومرتجعات',
      'تحصيل COD وتسويات وكشف لكل تاجر أو مندوب'
    ],
    doesEn: [
      'A parcel with a tracking number and a waybill, contents, weight and cash to collect',
      'Sixteen parcel states, each move governed and carrying a reason and an actor',
      'A hash-chained transition log: an edit or a deletion in it shows',
      'Couriers, and a courier portal with its own phone-and-PIN sign-in',
      'Carriers behind an adapter each, signed webhooks, delivery attempts and returns',
      'COD collection, settlements, and a statement per merchant or courier'
    ],
    rolesAr: ['مالك الشحن: كل الصلاحيات', 'مدير الشحن: الناقلون والتجار والتقارير', 'موظف شحن: التشغيل', 'المندوب: بوابة المندوب فقط'],
    rolesEn: ['Shipping owner: everything', 'Shipping manager: carriers, merchants, reports', 'Shipping staff: operations', 'Courier: the courier portal only'],
    reportsAr: ['كشف تسوية قابل للتصدير CSV', 'أداء الناقلين وأسباب الفشل', 'سجل حالة الشحنة كامل', 'يوم المندوب وفلوسه', 'أرقام لوحة الشحن'],
    reportsEn: ['A settlement statement exportable as CSV', 'Carrier performance and failure reasons', 'The full transition log of a shipment', 'The courier day and his money', 'The shipping dashboard numbers']
  }
];

/**
 * The mark, as motion: the Z is one stroke, so it draws in one direction along
 * its own diagonal and the two square caps land at the ends. It is 1 KB of
 * inline SVG and one CSS animation, which is what a logo animation should cost
 * a page — no video, no player, no layout shift.
 */
function zMark() {
  return `<svg class="pv-z" viewBox="0 0 128 128" width="18" height="18" aria-hidden="true" focusable="false">
  <defs><linearGradient id="pvZG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#22d3ee"/><stop offset="1" stop-color="#1b6bff"/></linearGradient></defs>
  <path class="pv-z-path" d="M34 34 H94 L34 94 H94" fill="none" stroke="url(#pvZG)" stroke-width="11" stroke-linecap="square" stroke-linejoin="miter" pathLength="100"/>
  <rect class="pv-z-cap" x="28" y="28" width="11" height="11" fill="#22d3ee"/>
  <rect class="pv-z-cap pv-z-cap-2" x="89" y="89" width="11" height="11" fill="#1b6bff"/>
</svg>`;
}

function ribbon() {
  return `<svg class="pv-ribbon" viewBox="0 0 1440 520" preserveAspectRatio="none" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="pvA" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#a5f3fc" stop-opacity=".08"/>
      <stop offset=".2" stop-color="#67e8f9" stop-opacity=".55"/>
      <stop offset=".52" stop-color="#2563eb" stop-opacity=".62"/>
      <stop offset=".85" stop-color="#1e3a8a" stop-opacity=".42"/>
      <stop offset="1" stop-color="#0b1e4d" stop-opacity=".12"/>
    </linearGradient>
    <linearGradient id="pvB" x1="1" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#7dd3fc" stop-opacity=".15"/>
      <stop offset=".3" stop-color="#3b82f6" stop-opacity=".55"/>
      <stop offset=".72" stop-color="#1d4ed8" stop-opacity=".45"/>
      <stop offset="1" stop-color="#0a1430" stop-opacity=".15"/>
    </linearGradient>
    <linearGradient id="pvEdge" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#e0f2fe" stop-opacity="0"/>
      <stop offset=".32" stop-color="#f0f9ff" stop-opacity=".7"/>
      <stop offset=".6" stop-color="#bae6fd" stop-opacity=".4"/>
      <stop offset="1" stop-color="#93c5fd" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="pvBloom" cx=".5" cy=".5" r=".5">
      <stop offset="0" stop-color="#38bdf8" stop-opacity=".55"/>
      <stop offset=".55" stop-color="#2563eb" stop-opacity=".22"/>
      <stop offset="1" stop-color="#2563eb" stop-opacity="0"/>
    </radialGradient>
    <filter id="pvBlur" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="34"/></filter>
    <filter id="pvBlurSm" x="-25%" y="-25%" width="150%" height="150%"><feGaussianBlur stdDeviation="9"/></filter>
  </defs>

  <ellipse cx="720" cy="90" rx="780" ry="200" fill="url(#pvBloom)" filter="url(#pvBlur)"/>

  <g class="pv-drift-b">
    <path d="M-140 150 C 240 40, 520 250, 830 120 S 1270 6, 1600 96 L 1600 260 C 1270 170, 980 330, 700 250 S 160 230, -140 320 Z" fill="url(#pvB)" opacity=".6"/>
    <path d="M-140 150 C 240 40, 520 250, 830 120 S 1270 6, 1600 96" fill="none" stroke="url(#pvEdge)" stroke-width="2.6" opacity=".95"/>
  </g>

  <g class="pv-drift-a">
    <path d="M-160 280 C 190 168, 460 350, 790 226 S 1250 100, 1620 206 L 1620 520 L -160 520 Z" fill="url(#pvA)"/>
    <path d="M-160 280 C 190 168, 460 350, 790 226 S 1250 100, 1620 206" fill="none" stroke="url(#pvEdge)" stroke-width="3" opacity="1"/>
    <path d="M-160 280 C 190 168, 460 350, 790 226 S 1250 100, 1620 206" fill="none" stroke="#f0f9ff" stroke-width="12" opacity=".22" filter="url(#pvBlurSm)"/>
  </g>
</svg>`;
}

/**
 * The plan cards on the landing page come from the plans table, so a price on
 * the page is the price in the database and a change there shows up here.
 */
/**
 * The three cards the page shows: Business, Business Pro, Enterprise.
 *
 * What each one contains is read from the database, not written here — the
 * plan_includes rows are the composition and plan_features rows are the limits,
 * so a card can never claim a module the plan does not actually grant. The
 * single systems stay sellable; they are named in one line under the cards and
 * priced in full on the pricing page.
 */
const SYSTEM_AR = { store: 'المتجر', seller: 'البيع والمخازن', ship: 'الشحن' };
const SYSTEM_EN = { store: 'Store', seller: 'Seller', ship: 'Ship' };
const LEVEL_AR = { starter: 'ستارتر', professional: 'احترافي', pro: 'احترافي' };
const LEVEL_EN = { starter: 'Starter', professional: 'Professional', pro: 'Professional' };
const FEATURE_AR = {
  users: 'مستخدم',
  products: 'منتج',
  monthly_orders: 'طلب شهريًا',
  monthly_shipments: 'شحنة شهريًا',
  branches: 'فرع',
  warehouses: 'مخزن',
  api_access: 'واجهة API',
  custom_domain: 'دومين خاص',
  multi_warehouse: 'أكثر من مخزن',
  multi_branch: 'أكثر من فرع',
  advanced_reports: 'تقارير متقدمة',
  cod_settlements: 'تسويات التحصيل',
  merchant_settlements: 'تسويات التجار',
  delivery_agents: 'مناديب التوصيل',
  territories: 'مناطق التغطية'
};
const COUNTED = new Set(['users', 'products', 'monthly_orders', 'monthly_shipments', 'branches', 'warehouses']);

function bundleCardsFor(locale) {
  const db = require('../db');
  const ar = locale !== 'en';
  const rows = db.all(
    "SELECT * FROM plans WHERE is_active = 1 AND code IN ('business','business_pro','enterprise') ORDER BY sort_order"
  );
  return rows.map((row) => {
    const includes = db.all(
      'SELECT p.code FROM plan_includes i JOIN plans p ON p.id = i.included_plan WHERE i.plan_id = ?',
      [row.id]
    );
    const systems = includes.map((inc) => {
      const system = inc.code.split('_')[0];
      const level = inc.code.split('_').slice(1).join('_');
      return {
        name: ar ? SYSTEM_AR[system] || system : SYSTEM_EN[system] || system,
        level: ar ? LEVEL_AR[level] || level : LEVEL_EN[level] || level
      };
    });
    const features = db.all('SELECT feature_key, enabled, limit_value FROM plan_features WHERE plan_id = ?', [row.id]);
    const bullets = features
      .filter((f) => f.enabled && FEATURE_AR[f.feature_key])
      .filter((f) => COUNTED.has(f.feature_key) ? f.limit_value !== null : true)
      .slice(0, 4)
      .map((f) => {
        const label = ar ? FEATURE_AR[f.feature_key] : f.feature_key.replace(/_/g, ' ');
        return COUNTED.has(f.feature_key) ? `${Number(f.limit_value).toLocaleString('en-US')} ${label}` : label;
      });
    return {
      name: ar ? row.name_ar : row.name_en,
      tagline: systems.map((x) => `${x.name} · ${x.level}`).join(ar ? '  +  ' : '  +  '),
      systems,
      bullets,
      monthly: Number(row.price_monthly || 0),
      annual: Number(row.price_annual || 0)
    };
  });
}

router.get('/preview/hero', async (req, res, next) => {
  try {
    const locale = req.query.lang === 'en' ? 'en' : 'ar';
    const ar = locale === 'ar';
    const planCards = bundleCardsFor(locale);
    res.type('html').send(`<!doctype html>
<html lang="${locale}" dir="${ar ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${ar ? 'معاينة الواجهة الرئيسية' : 'Hero preview'} · ZENO</title>
<link rel="stylesheet" href="/assets/brand.css">
<link rel="stylesheet" href="/assets/preview-hero.css">
</head>
<body class="pv">
<div class="pv-field" aria-hidden="true"></div>
<div class="pv-stage">
  <div class="pv-shell" id="top">
    <header class="pv-nav">
      <a class="pv-brand" href="/" aria-label="ZENO">
        <img class="pv-logo" src="/brand/zeno-mark-only.png" alt="" width="40" height="40">
        <span class="pv-word">ZENO</span>
      </a>
      <nav class="pv-pill" aria-label="${ar ? 'أقسام الموقع' : 'Sections'}">
        ${NAV.map((n, i) => `<a href="${n.href}"${i === 0 ? ' class="is-active" aria-current="page"' : ''}>${ar ? n.ar : n.en}</a>`).join('')}
      </nav>
      <div class="pv-actions">
        <a class="pv-lang" href="/preview/hero?lang=${ar ? 'en' : 'ar'}">${ar ? 'EN' : 'ع'}</a>
        <a class="pv-signin" href="/app/login">${ar ? 'دخول العميل' : 'Client sign-in'}</a>
        <a class="pv-navcta" href="/register">${ar ? 'ابدأ الآن' : 'Start now'}</a>
      </div>
      <details class="pv-menu">
        <summary aria-label="${ar ? 'القائمة' : 'Menu'}"><span></span></summary>
        <div class="pv-menu-panel">
          ${NAV.map((n) => `<a href="${n.href}">${ar ? n.ar : n.en}</a>`).join('')}
          <a href="/app/login">${ar ? 'دخول العميل' : 'Client sign-in'}</a>
          <a href="/register">${ar ? 'ابدأ الآن' : 'Start now'}</a>
          <a href="/preview/hero?lang=${ar ? 'en' : 'ar'}">${ar ? 'English' : 'العربية'}</a>
        </div>
      </details>
    </header>

    <div class="pv-hero">
      <span class="pv-badge">${zMark()}${ar ? 'شغّل شركتك من منصة واحدة' : 'Run your company from one platform'}</span>
      <h1 class="pv-title">${ar ? 'كل أعمالك..<br class="pv-br"> <span class="pv-grad">تحت سيطرتك</span>' : 'All your business,<br class="pv-br"> <span class="pv-grad">under control</span>'}</h1>
      <p class="pv-en">POWER YOUR BUSINESS</p>
      <p class="pv-lead">${ar
        ? 'منصة ZENO — حلول تقنية متكاملة لإدارة أعمالك، وتنظيم عملياتك، وتطوير تجارتك من مكان واحد.'
        : 'ZENO — one integrated system for your business: run it, organise it, and grow it from one place.'}</p>
      <div class="pv-btns">
        <a class="pv-btn pv-primary" href="/register">${ar ? 'ابدأ مشروعك الآن' : 'Start your project'}</a>
        <a class="pv-btn pv-quiet" href="/pricing">${ar ? 'اكتشف أنظمتنا' : 'Explore the systems'}</a>
        <a class="pv-link" href="#demo">${ar ? 'جرب الأنظمة' : 'Try the systems'}<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 6l-6 6 6 6"/></svg></a>
      </div>
      <ul class="pv-trust">
        ${TRUST.map((t) => `<li>${icon(t.icon)}<span>${ar ? t.ar : t.en}</span></li>`).join('')}
      </ul>
      <a class="pv-contact" href="tel:+201229815132">
        <span class="pv-contact-label">${ar ? 'تواصل مباشر مع المؤسس' : 'Talk to the founder'}</span>
        <span class="pv-contact-name">Programmer Mohamed Fathy</span>
        <span class="pv-contact-num" dir="ltr">+20 122 981 5132</span>
      </a>
    </div>

    <section class="pv-sec" id="features">
      <h2>${ar ? 'ثلاثة أنظمة، كل واحد لوحده' : 'Three systems, each one complete'}</h2>
      <p class="pv-sec-lead">${ar ? 'كل نظام بيتشرى ويتفعّل ويتشغّل لوحده. اللي جوه كل بلوك هو اللي بيعمله فعلًا النهاردة.' : 'Each system is bought, activated and run on its own. What sits inside each block is what it actually does today.'}</p>
      ${PRODUCTS.map((product) => {
        const does = ar ? product.doesAr : product.doesEn;
        const shown = does.slice(0, 2);
        const rest = does.slice(2);
        const li = (items) => items.map((item) => `<li>${item}</li>`).join('');
        return `<article class="pv-prod" id="p-${product.key}">
        <header class="pv-prod-head">
          <span class="pv-prod-num">${product.num}</span>
          <div>
            <h3>${ar ? product.ar : product.en}</h3>
            <p>${ar ? product.leadAr : product.leadEn}</p>
          </div>
        </header>
        <ul class="pv-prod-points">${li(shown)}</ul>
        <details class="pv-more">
          <summary>
            <span class="pv-more-open">${ar ? 'عرض المزيد' : 'Show more'}</span>
            <span class="pv-more-close">${ar ? 'عرض أقل' : 'Show less'}</span>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
          </summary>
          <div class="pv-prod-cols">
            ${rest.length ? `<div><h4>${ar ? 'اللي بيعمله' : 'What it does'}</h4><ul>${li(rest)}</ul></div>` : ''}
            <div><h4>${ar ? 'الأدوار والصلاحيات' : 'Roles and permissions'}</h4><ul>${li(ar ? product.rolesAr : product.rolesEn)}</ul></div>
            <div><h4>${ar ? 'التقارير والكشوف' : 'Reports and statements'}</h4><ul>${li(ar ? product.reportsAr : product.reportsEn)}</ul></div>
          </div>
        </details>
      </article>`;
      }).join('')}

      <h2 class="pv-plans-title">${ar ? 'الباقات' : 'Plans'}</h2>
      <p class="pv-sec-lead">${ar ? 'ثلاث باقات تجمع الأنظمة. السعر شهري بالجنيه المصري، والسنوي عشرة أشهر بدل اثنى عشر محسوبًا من السعر نفسه.' : 'Three bundles of the systems. Monthly prices in EGP; annual is ten months instead of twelve, computed from the price itself.'}</p>
      <div class="pv-plans">
        ${planCards.map((plan) => `<div class="pv-plan">
          <span class="pv-plan-name">${esc(plan.name)}</span>
          <span class="pv-plan-systems">${plan.systems.map((x) => `<span class="pv-plan-sys">${esc(x.name)}<em>${esc(x.level)}</em></span>`).join('<i aria-hidden="true">+</i>')}</span>
          <ul class="pv-plan-list">${plan.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>
          <strong class="pv-plan-price">${plan.monthly.toLocaleString('en-US')} <span>${ar ? 'ج.م / شهر' : 'EGP / month'}</span></strong>
          <span class="pv-plan-year">${plan.annual ? `${ar ? 'أو' : 'or'} ${plan.annual.toLocaleString('en-US')} ${ar ? 'ج.م سنويًا — شهرين مجانًا' : 'EGP a year — two months free'}` : (ar ? 'سنوي عند الطلب' : 'Annual on request')}</span>
        </div>`).join('')}
      </div>
      <p class="pv-plans-more">${ar
        ? 'أو اشتري نظامًا واحدًا على حدة — المتجر أو البيع والمخازن أو الشحن بأسعاره الكاملة.'
        : 'Or buy one system on its own — Store, Seller or Ship, at its own price.'} <a href="/pricing">${ar ? 'الأسعار الكاملة' : 'Full pricing'}</a></p>
    </section>

    <section class="pv-sec pv-split" id="demo">
      <div>
        <h2>${ar ? 'اطلب نظامك، وإحنا بنفعّله' : 'Request your system, we switch it on'}</h2>
        <p>${ar ? 'مفيش تفعيل تلقائي. تبعت طلب باسمك ورقمك وبريدك ونوع نشاطك، والطلب يوصل للإدارة تراجعه وتوافق عليه، وهي اللي تحدد مدة التجربة أو تحوّله لاشتراك مدفوع. لحد ما تتم الموافقة، مفيش حساب شغال ولا بيانات.' : 'Nothing switches on by itself. You send a request with your name, phone, email and what kind of business, it goes to review, and the decision — a trial with the length it sets, or a paid subscription — is theirs. Until it is approved, no account exists and nothing runs.'}</p>
        <div class="pv-sec-actions">
          <a class="pv-btn pv-primary" href="/register?system=store">${ar ? 'اطلب متجرك' : 'Request your store'}</a>
          <a class="pv-btn pv-quiet" href="/app/login">${ar ? 'دخول العملاء الحاليين' : 'Existing customers'}</a>
        </div>
      </div>
      <div class="pv-note" id="about">
        <h3>${ar ? 'من نحن' : 'About us'}</h3>
        <p>${ar ? 'ZENO منصة عربية لبناء أنظمة تشغيل الشركات. Founder &amp; Programmer Mohamed Fathy.' : 'ZENO builds business systems in Arabic. Founded by Programmer Mohamed Fathy.'}</p>
      </div>
    </section>

    <div class="pv-water" aria-hidden="true">${ribbon()}</div>

    <footer class="pv-foot" id="contact">
      <span>${ar ? 'تواصل معنا' : 'Contact'}</span>
      <a href="/register">${ar ? 'اطلب حساب' : 'Request an account'}</a>
      <a href="/pricing">${ar ? 'الأسعار' : 'Pricing'}</a>
      <span class="pv-foot-end">POWER YOUR BUSINESS.</span>
    </footer>
  </div>
</div>
</body>
</html>`);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
