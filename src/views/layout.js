'use strict';

/** The founder's name, with his title, from one place. English on every surface. */
const FOUNDER_NAME = require('../config').brand.founderName || 'Programmer Mohamed Fathy';
/**
 * The founder line: title and name together, English in every language. He
 * asked for this one line to stay English even on the Arabic pages, so it is
 * not routed through the bilingual helper at all.
 */
function founderLine() {
  return `Founder & ${FOUNDER_NAME}`;
}

/** A hex colour or the fallback: a value from the database never goes in raw. */
function hexOr(value, fallback) {
  return /^#[0-9a-fA-F]{3,8}$/.test(String(value || '')) ? String(value) : fallback;
}

/**
 * The tab icon of a page that is not the platform's.
 *
 * A customer's page must not carry the platform's mark in the browser tab, so
 * the customer's own logo is the icon when they have one. When they have not,
 * the icon is drawn from their own initial and their own colour, inline, so
 * nothing on their page is fetched from the platform's /brand folder.
 */
function tenantIcon({ logoUrl = '', name = '', color = '' } = {}) {
  const own = logoUrl && !String(logoUrl).startsWith('/brand/') ? String(logoUrl) : '';
  if (own) return `<link rel="icon" href="${attr(own)}">
<link rel="apple-touch-icon" href="${attr(own)}">`;
  const fill = hexOr(color, '#0F2A47');
  const letter = esc(String(name || '').trim().charAt(0).toUpperCase());
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${fill}"/>${letter ? `<text x="32" y="44" font-family="system-ui,-apple-system,sans-serif" font-size="34" font-weight="700" fill="#ffffff" text-anchor="middle">${letter}</text>` : ''}</svg>`;
  return `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(svg)}">`;
}

// The platform's business timezone. All dates and times render in it.
const BUSINESS_TIMEZONE = 'Africa/Cairo';
const APP_VERSION = (() => {
  try { return String(require('../../package.json').version || ''); } catch (err) { return ''; }
})();
/**
 * HTML layout and shared components.
 *
 * Arabic-first: <html lang="ar" dir="rtl"> by default, LTR for English. The
 * platform chrome uses the ZENO identity; a tenant workspace uses ONLY the
 * tenant's own tokens, so ZENO branding never dominates inside a customer's
 * private workspace (§5).
 */
const { t, bi } = require('../core/i18n');

function esc(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function attr(value) {
  return esc(value);
}

/** Amount + currency with bidi isolation so RTL pages keep "950 EGP" order. */
function money(amount, currency = 'EGP') {
  const n = Number(amount || 0);
  const code = currency === 'EGP' ? 'ج.م' : currency;
  return `\u2066${n.toLocaleString('en-US')} ${code}\u2069`;
}

/** Billing cycle label; empty for a trial (there is no cycle yet). */
function cycleLabel(locale, cycle) {
  if (cycle === 'monthly') return bi(locale, 'شهري', 'monthly');
  if (cycle === 'annual') return bi(locale, 'سنوي', 'annual');
  return '';
}

function date(iso, locale = 'ar') {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  // Every date is the business's own calendar date, in the platform timezone.
  // Without an explicit zone the server's clock decides, and a due date stored
  // at 22:02Z renders as one day or the next depending on where the process
  // runs. Pinned so a due date never rolls.
  const opts = { year: 'numeric', month: 'short', day: 'numeric', timeZone: BUSINESS_TIMEZONE };
  return d.toLocaleDateString(locale === 'en' ? 'en-GB' : 'ar-EG', opts);
}

function dateTime(iso, locale = 'ar') {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(locale === 'en' ? 'en-GB' : 'ar-EG', {
    timeZone: BUSINESS_TIMEZONE,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

const STATUS_TONE = {
  active: 'ok',
  approved: 'ok',
  trial: 'info',
  pending: 'warn',
  info_requested: 'warn',
  past_due: 'warn',
  suspended: 'danger',
  expired: 'danger',
  rejected: 'danger',
  cancelled: 'muted',
  closed: 'muted',
  none: 'muted'
};

function badge(locale, status, label) {
  const tone = STATUS_TONE[status] || 'muted';
  const text = label || t(locale, `status.${status}`);
  return `<span class="badge badge-${tone}">${esc(text)}</span>`;
}

// The mark is the Founder's own artwork from his identity board: the horizontal
// lockup on dark (mark, divider, ZENO, زينو للبرمجة, tagline). Nothing is
// redrawn, re-spaced or re-composed.
/**
 * The founder's lockup, typeset in HTML so the Arabic is solid and comes from the
 * real Arabic face. Only the mark is artwork; everything else is live text.
 *
 * Shape from his board: mark, thin vertical divider, ZENO set large, the Arabic
 * line tight under ZENO's baseline and right-aligned to ZENO's right edge, then
 * the single tagline tracked out to the width of the ZENO block. No rules or
 * dashes on either side of the Arabic.
 */
function lockup({ size = 'hero', compact = false } = {}) {
  const variant = typeof size === 'number' ? (size >= 70 ? 'hero' : size >= 44 ? 'foot' : 'head') : size;
  // The founder's own square lockup image is the whole identity: the mark, ZENO,
  // زينو للبرمجة and POWER YOUR BUSINESS are baked into it. Nothing is typeset
  // beside it, under it, or between its parts.
  return `<img class="lockup lockup-img lk-${variant}" src="/brand/zeno-lockup.jpg" alt="ZENO — زينو للبرمجة — POWER YOUR BUSINESS." width="1072" height="1072" decoding="async">`;
}

const logo = (options = {}) => lockup(options);

/** The stacked lockup used in the hero and the footer. */
function lockupStack({ size = 'hero' } = {}) {
  return lockup({ size });
}

/**
 * A colour chip. Drawn as an inline SVG rather than an inline style, because
 * the page CSP (`style-src 'self'`) drops `style="background:#…"` silently.
 */
function swatch(color) {
  const fill = /^#[0-9a-fA-F]{3,8}$/.test(String(color || '')) ? color : '#0F2A47';
  return `<svg class="swatch-chip" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect width="16" height="16" rx="5" fill="${attr(fill)}" stroke="rgba(0,0,0,.12)"/></svg>`;
}

function flashHtml(flash) {
  if (!flash || !flash.message) return '';
  const tone = flash.type === 'error' ? 'danger' : flash.type === 'warn' ? 'warn' : 'ok';
  return `<div class="alert alert-${tone}" role="status">${esc(flash.message)}</div>`;
}

function navItem({ href, label, active, icon }) {
  return `<a class="nav-item${active ? ' is-active' : ''}" href="${attr(href)}">
    <span class="nav-icon">${icon || ''}</span><span>${esc(label)}</span>
  </a>`;
}

const ICONS = {
  grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
  inbox: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 13h4l2 3h6l2-3h4"/><path d="M5 5h14l2 8v6H3v-6l2-8z"/></svg>',
  building: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 21V6l8-3 8 3v15"/><path d="M9 21v-5h6v5"/><path d="M9 9h.01M15 9h.01M9 12.5h.01M15 12.5h.01"/></svg>',
  tag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M20.6 13.4 12 22l-9-9V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="8" cy="8" r="1.4"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 7 19.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 13.6H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.7 7L4.6 7a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3.1V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 3 5 6v6c0 4.5 3 7.6 7 9 4-1.4 7-4.5 7-9V6l-7-3z"/><path d="m9.2 12.2 2 2 3.6-3.8"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 21c.8-3.7 3.8-5.6 7.5-5.6s6.7 1.9 7.5 5.6"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M6 9a6 6 0 1 1 12 0c0 4 1.5 5.5 2 6H4c.5-.5 2-2 2-6z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>',
  card: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19"/></svg>',
  box: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 3 3 7.5v9L12 21l9-4.5v-9L12 3z"/><path d="m3 7.5 9 4.5 9-4.5"/><path d="M12 12v9"/></svg>',
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/></svg>',
  users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="9" cy="8" r="3.2"/><path d="M3 20c.7-3.2 3.2-4.8 6-4.8s5.3 1.6 6 4.8"/><path d="M16 5.2a3 3 0 0 1 0 5.6"/><path d="M17.5 15.4c2 .5 3.3 2 3.8 4.1"/></svg>',
  wallet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18"/><circle cx="17" cy="14.5" r="1.2"/></svg>',
  chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 20V4"/><path d="M4 20h16"/><rect x="7.5" y="12" width="3" height="5"/><rect x="12.5" y="8" width="3" height="9"/><rect x="17" y="5" width="3" height="12"/></svg>',
  history: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3 4v4h4"/><path d="M12 8v4.5l3 1.8"/></svg>',
  rotate: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 10a8 8 0 0 1 13.5-3.5L20 9"/><path d="M20 4v5h-5"/><path d="M20 14a8 8 0 0 1-13.5 3.5L4 15"/><path d="M4 20v-5h5"/></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  truck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 7h10v9H3z"/><path d="M13 10h4l4 3v3h-8z"/><circle cx="7" cy="18" r="1.6"/><circle cx="17.5" cy="18" r="1.6"/></svg>',
  logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M14 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-5"/><path d="M10 8l-4 4 4 4"/><path d="M6 12h9"/></svg>'
};

/**
 * Shell for authenticated surfaces.
 * opts: { locale, title, brand, user, nav, active, csrf, flash, body, tenantBrand, subtitle, actions }
 */
function shell(opts) {
  const {
    locale = 'ar',
    title,
    brand,
    user,
    nav = [],
    active,
    flash,
    body,
    tenantBrand = null,
    impersonating = false,
    csrf = '',
    subtitle = '',
    actions = '',
    surface = 'control',
    extraCss = []
  } = opts;
  const dir = locale === 'en' ? 'ltr' : 'rtl';
  const brandName = tenantBrand ? tenantBrand.display_name : brand.name;
  const brandSub = tenantBrand ? '' : brand.nameAr;
  const otherLocale = locale === 'en' ? 'ar' : 'en';
  return `<!doctype html>
<html lang="${locale}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${esc(brandName)}</title>
${tenantBrand
  ? tenantIcon({ logoUrl: tenantBrand.logo_url, name: brandName, color: tenantBrand.color_primary })
  : `<link rel="icon" href="/brand/favicon-32.png" sizes="32x32" type="image/png">
<link rel="icon" href="/brand/icon-192.png" sizes="192x192" type="image/png">
<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png">
<link rel="manifest" href="/brand/manifest.webmanifest">
<link rel="preload" href="/fonts/zeno-word.ttf" as="font" type="font/ttf" crossorigin>
<link rel="preload" href="/fonts/zeno-arabic.ttf" as="font" type="font/ttf" crossorigin>`}
<meta name="theme-color" content="${attr(hexOr(tenantBrand && tenantBrand.color_primary, '#0B1B2C'))}">
<link rel="stylesheet" href="/assets/base.css">
<link rel="stylesheet" href="/theme.css${tenantBrand && tenantBrand.tenant_id ? `?t=${encodeURIComponent(tenantBrand.tenant_id)}` : ''}">
${extraCss.map((href) => `<link rel="stylesheet" href="${attr(href)}">`).join('\n')}
</head>
<body class="shell ${tenantBrand ? 'is-tenant' : 'is-platform'} surface-${surface}">
${impersonating
  ? `<div class="impersonation-bar">
  <span>${esc('أنت داخل كحساب العميل — أي تصرف هنا بيتحسب على حسابه.')}</span>
  <form method="post" action="/app/stop-impersonation" class="inline-form">
    ${csrfInput(csrf)}
    <button class="btn btn-sm btn-secondary" type="submit">${esc('اخرج وارجع للوحة التحكم')}</button>
  </form>
</div>`
  : ''}
<div class="shell-wrap">
  <aside class="sidebar">
    <div class="sidebar-brand">
      ${tenantBrand && tenantBrand.logo_url
        ? `<img src="${attr(tenantBrand.logo_url)}" alt="" class="tenant-logo">`
        : tenantBrand
          ? `<span class="tenant-initial">${esc((tenantBrand.display_name || 'Z').trim().charAt(0))}</span>`
          : logo({ size: 34 })}
      ${tenantBrand ? `<div class="sidebar-brand-text">
        <strong>${esc(brandName)}</strong>
        ${brandSub ? `<span>${esc(brandSub)}</span>` : ''}
      </div>` : ''}
    </div>
    <nav class="nav">
      ${nav
        .map((item, index) => {
          const label = item.group && item.group !== (nav[index - 1] || {}).group
            ? `<span class="nav-group">${esc(item.group)}</span>`
            : '';
          return label + navItem({ ...item, active: item.key === active });
        })
        .join('')}
    </nav>
    <div class="sidebar-foot">
      <div class="sidebar-user">
        <span class="avatar">${esc((user && user.fullName ? user.fullName : '?').trim().charAt(0))}</span>
        <div>
          <strong>${esc(user ? user.fullName : '')}</strong>
          <span>${esc(user ? user.email : '')}</span>
        </div>
      </div>
      <form method="post" action="/${surface === 'control' ? 'control' : 'app'}/logout">
        <button class="btn btn-ghost btn-sm" type="submit">${esc(t(locale, 'nav.logout'))}</button>
      </form>
    </div>
  </aside>
  <div class="nav-backdrop" data-nav-backdrop></div>
  <main class="main">
    <header class="topbar">
      <div>
        <h1>${esc(title)}</h1>
        ${subtitle ? `<p class="muted">${subtitle}</p>` : ''}
      </div>
      <div class="topbar-actions">
        <button class="nav-toggle" type="button" data-nav-toggle aria-label="${attr(locale === 'en' ? 'Sections' : 'الأقسام')}">${ICONS.menu}</button>
        ${actions}
        <a class="chip" href="?lang=${otherLocale}">${locale === 'en' ? 'العربية' : 'English'}</a>
      </div>
    </header>
    ${flashHtml(flash)}
    ${body}
  </main>
</div>
<script src="/assets/role-tiles.js" defer></script>
<script src="/assets/app.js" defer></script>
<script src="/assets/motion.js" defer></script>
</body>
</html>`;
}

/**
 * Auth / public page frame.
 *
 * `chrome` decides whose page this is:
 *   'platform' - the founder's own site: his mark, his footer, his links;
 *   'tenant'   - a customer's page: their name, their mark, their colours, and
 *                nothing of the platform's anywhere on it;
 *   'none'     - a plain page with no brand of its own (the platform's front
 *                door for merchants): no mark, no name, no footer.
 */
function publicPage({ locale = 'ar', title, brand, body, bodyClass = '', description = '', extraCss = [], chrome = 'platform', tenant = null, footer = true }) {
  const dir = locale === 'en' ? 'ltr' : 'rtl';
  const otherLocale = locale === 'en' ? 'ar' : 'en';
  const tenantMode = chrome === 'tenant' && !!tenant;
  const plain = chrome === 'none';
  const tenantName = tenantMode ? String(tenant.name || '') : '';
  const pageTitle = tenantMode
    ? (tenantName ? `${title} \u00b7 ${tenantName}` : String(title))
    : plain
      ? String(title)
      : `${title} \u00b7 ${brand.name}`;
  const icons = tenantMode
    ? tenantIcon({ logoUrl: tenant.logo_url, name: tenantName, color: tenant.color })
    : plain
      ? tenantIcon({})
      : `<link rel="icon" href="/brand/favicon-32.png" sizes="32x32" type="image/png">
<link rel="icon" href="/brand/icon-192.png" sizes="192x192" type="image/png">
<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png">
<link rel="manifest" href="/brand/manifest.webmanifest">`;
  const themeColor = tenantMode ? attr(hexOr(tenant.color, '#0F2A47')) : '#0B1B2C';
  // Where the platform's footer used to be, a customer's page shows the
  // customer's own contact details, or nothing at all when they have none.
  const tenantContact = tenantMode
    ? [tenant.phone, tenant.email, tenant.address].filter((v) => v && String(v).trim()).join(' \u00b7 ')
    : '';
  const foot = footer === false
    ? ''
    : tenantMode
    ? (tenantContact
      ? `<footer class="site-foot"><div class="wrap foot-inner"><div class="muted" dir="ltr">${esc(tenantContact)}</div></div></footer>`
      : '')
    : plain
      ? ''
      : `<footer class="site-foot">
  <div class="wrap foot-inner">
    <div class="foot-brand">${lockupStack({ size: 'foot' })}</div>
    <div class="muted">${esc(founderLine(locale))}</div>
    <div class="foot-links">
      <a href="${attr(merchantUrl(`/pricing?lang=${locale}`))}">${esc(bi(locale, 'الباقات', 'Pricing'))}</a>
      <a href="${attr(merchantUrl(`/register?lang=${locale}`))}">${esc(bi(locale, 'اطلب حساب', 'Request access'))}</a>
      <a href="${attr(merchantUrl(`/control/login?lang=${locale}`))}">${esc(bi(locale, 'دخول الإدارة', 'Control'))}</a>
      <a href="?lang=${otherLocale}">${locale === 'en' ? 'العربية' : 'English'}</a>
    </div>
  </div>
</footer>`;
  return `<!doctype html>
<html lang="${locale}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(pageTitle)}</title>
<meta name="description" content="${attr(description || (tenantMode ? tenantName : brand.tagline))}">
${icons}
<meta name="theme-color" content="${themeColor}">
${tenantMode || plain ? '' : `<link rel="preload" href="/fonts/zeno-word.ttf" as="font" type="font/ttf" crossorigin>
<link rel="preload" href="/fonts/zeno-arabic.ttf" as="font" type="font/ttf" crossorigin>`}
<link rel="stylesheet" href="/fonts/ui/fonts.css">
<link rel="stylesheet" href="/assets/base.css">
<link rel="stylesheet" href="/theme.css">
${bodyClass.split(/\s+/).includes('page-auth') ? '<link rel="stylesheet" href="/assets/auth.css">' : ''}
${extraCss.map((href) => `<link rel="stylesheet" href="${attr(href)}">`).join('\n')}
</head>
<body class="public ${bodyClass}">
${body}
${foot}
<script src="/assets/app.js" defer></script>
<script src="/assets/motion.js" defer></script>
</body>
</html>`;
}

function statCard({ label, value, hint, tone = '' }) {
  return `<div class="stat ${tone ? `stat-${tone}` : ''}">
    <span class="stat-label">${esc(label)}</span>
    <strong class="stat-value">${esc(value)}</strong>
    ${hint ? `<span class="stat-hint">${esc(hint)}</span>` : ''}
  </div>`;
}

function table({ columns, rows, empty }) {
  if (!rows || rows.length === 0) return `<div class="empty">${esc(empty || '—')}</div>`;
  // A table with many columns gets a minimum width and scrolls sideways on a
  // phone instead of crushing every cell into a three-line word.
  const wide = columns.length >= 5 ? ' table-wide' : '';
  return `<div class="table-wrap"><table class="table${wide}">
    <thead><tr>${columns.map((c) => `<th${c.align ? ` class="ta-${c.align}"` : ''}>${esc(c.label)}</th>`).join('')}</tr></thead>
    <tbody>${rows
      .map(
        (row) =>
          `<tr>${row
            .map((cell, i) => {
              const column = columns[i] || {};
              // data-label lets a phone show the column name above each value
              // once the table is stacked instead of scrolled.
              const label = column.label ? ` data-label="${attr(column.label)}"` : '';
              return `<td${column.align ? ` class="ta-${column.align}"` : ''}${label}>${cell}</td>`;
            })
            .join('')}</tr>`
      )
      .join('')}</tbody>
  </table></div>`;
}

function field({ name, label, type = 'text', value = '', error, required, hint, hintHtml: rawHint, placeholder, locale = 'ar', options, rows }) {
  const err = error ? `<span class="field-error">${esc(error)}</span>` : '';
  // A hint that contains a URL, a domain or a path has to mark that token as
  // left-to-right, or Arabic bidi renders "https://" as "//:https". `hintHtml`
  // is pre-escaped by the caller and only used for those.
  const hintHtml = rawHint ? `<span class="field-hint">${rawHint}</span>` : hint ? `<span class="field-hint">${esc(hint)}</span>` : '';
  const req = required ? ' required' : '';
  if (type === 'select') {
    return `<label class="field">
      <span class="field-label">${esc(label)}${required ? ' *' : ''}</span>
      <select name="${attr(name)}"${req}>
        ${(options || [])
          .map((o) => `<option value="${attr(o.value)}"${String(o.value) === String(value) ? ' selected' : ''}>${esc(o.label)}</option>`)
          .join('')}
      </select>
      ${err}${hintHtml}
    </label>`;
  }
  if (type === 'textarea') {
    return `<label class="field">
      <span class="field-label">${esc(label)}${required ? ' *' : ''}</span>
      <textarea name="${attr(name)}" rows="${rows || 3}" placeholder="${attr(placeholder || '')}"${req}>${esc(value)}</textarea>
      ${err}${hintHtml}
    </label>`;
  }
  return `<label class="field">
    <span class="field-label">${esc(label)}${required ? ' *' : ''}</span>
    <input type="${attr(type)}" name="${attr(name)}" value="${attr(value)}" placeholder="${attr(placeholder || '')}"${req} />
    ${err}${hintHtml}
  </label>`;
}

/**
 * Where a merchant-side page lives, seen from the page being rendered.
 *
 * Empty MERCHANT_BASE_URL means "this host", which is every deployment today, so
 * this returns the path untouched and nothing renders differently. Set it and the
 * company platform, on its own address, points at the merchant platform instead
 * of at a page it does not serve.
 */
function merchantUrl(path) {
  const base = require('../config').merchantBaseUrl || '';
  return base ? `${base}${path}` : String(path);
}

function csrfInput(token) {
  return `<input type="hidden" name="_csrf" value="${attr(token)}">`;
}

module.exports = { swatch, lockupStack,
  founderLine, tenantIcon, hexOr,
  statCard,
  esc,
  attr,
  money,
  cycleLabel,
  date,
  dateTime,
  badge,
  logo,
  lockup,
  shell,
  publicPage,
  statCard,
  table,
  field,
  merchantUrl,
  csrfInput,
  flashHtml,
  ICONS
};

/**
 * Filter bar for any list: search, selects, date range, and saved named filters.
 * fields: [{name, type: 'search'|'select'|'date', label, value, options}]
 */
function filterBar({ locale, action, resource, csrf, filters = {}, saved = [], fields = [] }) {
  const inputs = fields
    .map((f) => {
      if (f.type === 'select') {
        return `<select name="${attr(f.name)}" aria-label="${attr(f.label)}">
          ${(f.options || [])
            .map((o) => `<option value="${attr(o.value)}"${String(o.value) === String(f.value || '') ? ' selected' : ''}>${esc(o.label)}</option>`)
            .join('')}
        </select>`;
      }
      if (f.type === 'date') {
        return `<label class="filter-date"><span>${esc(f.label)}</span><input type="date" name="${attr(f.name)}" value="${attr(f.value || '')}" lang="ar-EG" dir="rtl" aria-label="${attr(f.label)}"></label>`;
      }
      return `<input type="search" name="${attr(f.name)}" value="${attr(f.value || '')}" placeholder="${attr(f.label)}" aria-label="${attr(f.label)}">`;
    })
    .join('');

  const activeQuery = {};
  for (const [key, value] of Object.entries(filters)) {
    if (value) activeQuery[key] = value;
  }

  const savedChips = saved.length
    ? `<div class="saved-filters">
        <span class="muted">${esc(bi(locale, 'فلاتر محفوظة:', 'Saved filters:'))}</span>
        ${saved
          .map((item) => {
            const qs = Object.entries(item.query || {})
              .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
              .join('&');
            return `<span class="saved-chip">
              <a href="${attr(action)}?${qs}">${esc(item.name)}</a>
              <form method="post" action="/control/filters/${attr(item.id)}/delete" class="inline-form">
                <input type="hidden" name="_csrf" value="${attr(csrf)}">
                <button class="chip-x" type="submit" title="${esc(bi(locale, 'حذف', 'Delete'))}">×</button>
              </form>
            </span>`;
          })
          .join('')}
      </div>`
    : '';

  const saveForm = `<details class="save-filter">
    <summary>${esc(bi(locale, 'حفظ الفلتر الحالي', 'Save this filter'))}</summary>
    <form method="post" action="/control/filters" class="save-filter-form">
      <input type="hidden" name="_csrf" value="${attr(csrf)}">
      <input type="hidden" name="resource" value="${attr(resource)}">
      ${Object.entries(activeQuery)
        .map(([k, v]) => `<input type="hidden" name="q_${attr(k)}" value="${attr(v)}">`)
        .join('')}
      <input type="text" name="name" placeholder="${attr(bi(locale, 'اسم الفلتر', 'Filter name'))}" required maxlength="60">
      <button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'حفظ', 'Save'))}</button>
    </form>
  </details>`;

  const hasFilters = Object.keys(activeQuery).length > 0;
  return `<div class="filter-bar">
    <form method="get" action="${attr(action)}" class="filter-form">
      ${inputs}
      <button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'تصفية', 'Filter'))}</button>
      ${hasFilters ? `<a class="btn btn-ghost btn-sm" href="${attr(action)}">${esc(bi(locale, 'مسح', 'Clear'))}</a>` : ''}
    </form>
    ${savedChips}
    ${saveForm}
  </div>`;
}

module.exports.filterBar = filterBar;
