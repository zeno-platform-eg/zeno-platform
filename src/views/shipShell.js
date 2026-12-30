'use strict';
/**
 * The ZENO Ship shell.
 *
 * Ship is its own system, not a section inside Seller: its own sign-in, its own
 * navigation and its own look. It shares the design language — the same type,
 * the same spacing, the same blue — but reads as a different product: a top bar
 * instead of Seller's sidebar, and a teal accent that Seller never uses.
 */
const { esc, attr, dateTime } = require('./layout');
const { t, bi } = require('../core/i18n');

const NAV = [
  { key: 'dashboard', href: '/ship/dashboard' },
  { key: 'intake', href: '/ship/intake' },
  { key: 'incoming', href: '/ship/incoming' },
  { key: 'pickups', href: '/ship/pickups' },
  { key: 'desk', href: '/ship' },
  { key: 'settlements', href: '/ship/settlements' },
  { key: 'cod', href: '/ship/cod' },
  { key: 'partial', href: '/ship/partial' },
  { key: 'assign', href: '/ship/assign' },
  { key: 'daily', href: '/ship/daily' },
  { key: 'money', href: '/ship/money' },
  { key: 'policy', href: '/ship/policy' },
  { key: 'returns', href: '/ship/returns' },
  { key: 'merchants', href: '/ship/merchants' },
  { key: 'couriers', href: '/ship/couriers' },
  { key: 'branches', href: '/ship/branches' },
  { key: 'invoices', href: '/ship/invoices' },
  { key: 'users', href: '/ship/users' },
  { key: 'alerts', href: '/ship/alerts' },
  { key: 'reports', href: '/ship/reports' },
  { key: 'settings', href: '/ship#carriers' }
];

function navLabel(locale, key) {
  return {
    dashboard: bi(locale, 'اللوحة', 'Dashboard'),
    intake: bi(locale, 'شحنة جديدة', 'New shipment'),
    desk: bi(locale, 'الشحنات', 'Shipments'),
    incoming: bi(locale, 'الطلبات الواردة', 'Incoming orders'),
    pickups: bi(locale, 'جدولة الاستلام', 'Pickups'),
    settlements: bi(locale, 'التسويات', 'Settlements'),
    cod: bi(locale, 'التحصيل (COD)', 'Cash on delivery'),
    partial: bi(locale, 'المدفوع جزئيًا', 'Part-paid'),
    assign: bi(locale, 'الاسكان والإسناد', 'Assignment desk'),
    daily: bi(locale, 'يومية المندوب', "The courier's day"),
    money: bi(locale, 'الإدارة المالية', 'Money'),
    policy: bi(locale, 'إعدادات السياسة', 'Policy'),
    returns: bi(locale, 'المرتجعات', 'Returns'),
    merchants: bi(locale, 'التجار', 'Merchants'),
    couriers: bi(locale, 'المناديب', 'Couriers'),
    branches: bi(locale, 'الفروع', 'Branches'),
    invoices: bi(locale, 'فواتير الشحن', 'Invoices'),
    users: bi(locale, 'المستخدمون', 'Users'),
    alerts: bi(locale, 'الإشعارات', 'Alerts'),
    reports: bi(locale, 'التقارير', 'Reports'),
    settings: bi(locale, 'الشركات', 'Carriers')
  }[key];
}

function page(ctx, { title, subtitle = '', body, active = 'desk', scripts = [] }) {
  // Every screen names its own section, and that name is the nav key. A screen
  // that names something the nav does not know marks nothing, which is the
  // honest answer: it is better than lighting up a section you are not on.
  const current = NAV.some((item) => item.key === active) ? active : null;
  const locale = ctx.locale;
  const user = ctx.user || {};
  // White label: when the tenant has an identity, it is the brand on this bar.
  // The product word (الشحن / Ship) stays, because that is what they bought.
  const tb = ctx.branding || null;
  const brandName = tb && tb.display_name ? tb.display_name : bi(locale, 'الشحن', 'Shipping');
  const brandMark = tb && tb.logo_url
    ? `<img class="ship-logo" src="${attr(tb.logo_url)}" alt="" width="30" height="30">`
    : `<span class="ship-mark">${esc(brandName)}</span>`;
  const dir = locale === 'en' ? 'ltr' : 'rtl';
  const flash = ctx.flash ? `<div class="alert alert-${ctx.flash.type === 'ok' ? 'ok' : 'danger'}">${esc(ctx.flash.message)}</div>` : '';
  const nav = NAV.map(
    (item) => `<a class="ship-nav-item${item.key === current ? ' is-active' : ''}" href="${attr(item.href)}${locale === 'en' ? '?lang=en' : ''}"${item.key === current ? ' aria-current="page"' : ''}>${esc(navLabel(locale, item.key))}</a>`
  ).join('');
  return `<!doctype html>
<html lang="${locale}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${esc(brandName)}</title>
<link rel="stylesheet" href="/assets/styles.css">
<link rel="stylesheet" href="/assets/ship.css">
<link rel="stylesheet" href="/assets/theme-dark.css">
<link rel="stylesheet" href="/assets/brand.css">
<link rel="stylesheet" href="/assets/ui.css">
<link rel="stylesheet" href="/theme.css${tb && tb.tenant_id ? `?t=${encodeURIComponent(tb.tenant_id)}` : ''}">
</head>
<body class="ship">
<input type="checkbox" id="ship-drawer" class="ship-drawer-toggle">
<header class="ship-bar">
  <div class="ship-bar-inner">
    <label for="ship-drawer" class="ship-drawer-btn" aria-label="${attr(bi(locale, 'القائمة', 'Menu'))}">
      <span class="ship-drawer-lines" aria-hidden="true"></span>
    </label>
    <div class="ship-brand">
      ${brandMark}
      <span class="ship-word">${esc(bi(locale, 'الشحن', 'Ship'))}</span>
    </div>
    <div class="ship-user">
      <span class="ship-user-name">${esc(user.full_name || '')}</span>
      <form method="post" action="/ship/logout" class="inline-form">
        <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
        <button class="ship-logout" type="submit">${esc(bi(locale, 'خروج', 'Sign out'))}</button>
      </form>
    </div>
  </div>
</header>
<aside class="ship-side" id="ship-side">
  <label for="ship-drawer" class="ship-drawer-close" aria-label="${attr(bi(locale, 'إغلاق القائمة', 'Close menu'))}">
    <span aria-hidden="true">×</span>
  </label>
  <nav class="ship-nav" aria-label="${attr(bi(locale, 'تنقل نظام الشحن', 'Ship navigation'))}">${nav}</nav>
</aside>
<label for="ship-drawer" class="ship-scrim" aria-hidden="true"></label>
<main class="ship-main">
  <div class="ship-head">
    <h1>${esc(title)}</h1>
    ${subtitle ? `<p>${esc(subtitle)}</p>` : ''}
  </div>
  ${flash}
  ${body}
</main>
${scripts.map((src) => `<script src="${attr(src)}" defer></script>`).join('')}
<footer class="ship-foot">${esc(tb ? tb.display_name : bi(locale, 'نظام الشحن', 'Ship'))} · ${esc(bi(locale, 'منفصل عن مساحة عمل المتجر', 'a separate system from the merchant workspace'))}</footer>
</body>
</html>`;
}

module.exports = { page, NAV };
