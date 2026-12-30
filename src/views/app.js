'use strict';
/**
 * Tenant workspace pages (§5, §21).
 *
 * The chrome uses only the tenant's own name, logo and colours. ZENO is not the
 * dominant identity inside a customer's private workspace.
 */
const L = require('./layout');
const { esc, attr, shell, table, field, badge, money, cycleLabel, date, dateTime, statCard, csrfInput, ICONS } = L;
const { t, bi, systemLabel, modulesLabel } = require('../core/i18n');

/**
 * The third gate: what this person may open, on top of the system the tenant
 * bought and the sections its plan includes. A section with no entry here is
 * open to anyone who reached the menu, so the map only names the gated ones.
 */
const SECTION_PERMISSION = {
  users: 'app.users.manage',
  roles: 'app.users.manage',
  billing: 'app.billing.view',
  reports: 'app.reports.view',
  'store-settings': 'app.store.settings',
  products: 'app.store.products',
  orders: 'app.store.orders',
  inventory: 'app.inventory.view',
  pos: 'app.pos.view',
  coupons: 'app.store.products',
  categories: 'app.store.products',
  returns: 'app.store.orders',
  customers: 'app.store.orders',
  inbox: 'app.store.orders',
  wallet: 'app.billing.view',
  company: 'app.company.manage',
  subscription: 'app.subscription.view',
  support: 'app.support.request',
  shipping: 'app.shipping.carriers',
  activity: 'app.reports.view'
};

/** A section the map does not name is open; a named one needs its permission. */
function allowedByRole(key, permissions) {
  if (!permissions) return true;
  const needed = SECTION_PERMISSION[key];
  if (!needed) return true;
  return permissions.includes(needed);
}

/** Whether the person reading the page holds one permission. */
function mayOpen(ctx, permission) {
  const list = ctx && ctx.me && Array.isArray(ctx.me.permissions) ? ctx.me.permissions : null;
  if (!list) return true;
  return list.includes(permission);
}

function nav(locale, modules = ['store', 'seller', 'ship'], tenantId = null, only = null, permissions = null) {
  const account = bi(locale, 'الحساب', 'Account');
  // The merchant's sixteen sections, in his own order. Every entry opens a real
  // page: the ones that exist open their screen, and the ones that do not open a
  // page that says what they will hold and that it is not built yet.
  const all = [
    { key: 'account', href: '/app/account', label: bi(locale, 'حسابي', 'My account'), icon: ICONS.users },
    { key: 'dashboard', href: '/app', label: t(locale, 'nav.home'), icon: ICONS.grid },
    { key: 'pos', href: '/app/pos', label: t(locale, 'nav.pos'), icon: ICONS.card },
    { key: 'orders', href: '/app/store/orders', label: t(locale, 'nav.orders'), icon: ICONS.inbox },
    { key: 'products', href: '/app/store/products', label: t(locale, 'nav.products'), icon: ICONS.box },
    { key: 'categories', href: '/app/categories', label: t(locale, 'nav.categories'), icon: ICONS.folder },
    { key: 'inventory', href: '/app/inventory', label: t(locale, 'nav.inventory'), icon: ICONS.chart },
    { key: 'shipping', href: '/ship', label: t(locale, 'nav.shipping2'), icon: ICONS.truck },
    { key: 'customers', href: '/app/customers', label: t(locale, 'nav.customers'), icon: ICONS.users },
    { key: 'inbox', href: '/app/inbox', label: bi(locale, 'صندوق الرسائل', 'Inbox'), icon: ICONS.inbox },
    { key: 'coupons', href: '/app/store/coupons', label: t(locale, 'nav.coupons'), icon: ICONS.tag },
    { key: 'billing', href: '/app/billing', label: t(locale, 'nav.invoices'), icon: ICONS.card },
    { key: 'wallet', href: '/app/wallet', label: t(locale, 'nav.wallet'), icon: ICONS.wallet },
    { key: 'reports', href: '/app/reports', label: t(locale, 'nav.reports'), icon: ICONS.chart },
    { key: 'users', href: '/app/users', label: t(locale, 'nav.staff'), icon: ICONS.user },
    { key: 'returns', href: '/app/returns', label: t(locale, 'nav.returns'), icon: ICONS.rotate },
    { key: 'store-settings', href: '/app/store/settings', label: t(locale, 'nav.storeSettings'), icon: ICONS.settings },
    { key: 'activity', href: '/app/activity', label: t(locale, 'nav.activity'), icon: ICONS.history },
    { key: 'notifications', href: '/app/notifications', label: t(locale, 'nav.notifications'), icon: ICONS.bell },
    { key: 'support', href: '/app/support', label: bi(locale, 'الدعم', 'Support'), icon: ICONS.bell },
    { key: 'subscription', href: '/app/subscription', label: t(locale, 'nav.subscription'), icon: ICONS.card, group: account },
    { key: 'company', href: '/app/company', label: t(locale, 'nav.company'), icon: ICONS.shield, group: account }
  ];
  // Only the sections this tenant's modules cover: no dead entries, and no
  // greyed-out upsell for a module it did not buy.
  const modulesService = require('../services/modules');
  const planSections = require('../services/plan-sections');
  // Two gates: the system the tenant bought, then the sections its plan opens.
  // The plan gate is answered once for the whole menu: every section it holds
  // back is one question, and asking them one at a time read the same plan
  // again and again for a single render.
  const planGate = planSections.gate(tenantId);
  let held = all.filter(
    (item) =>
      modulesService.sectionAllowed(modules, item.key) &&
      planGate.section(item.key) &&
      allowedByRole(item.key, permissions)
  );
  // A page that is only about the account (the platform front door) asks for
  // the account sections and nothing else.
  if (Array.isArray(only) && only.length) held = held.filter((item) => only.includes(item.key));
  // The store plans run the simple panel: four sections and the account pair.
  if (planGate.simplePanel()) {
    return held.filter((item) => planGate.simplePanelAllows(item.key));
  }
  return held;
}

function page(ctx, { title, active, body, subtitle = '', actions = '', extraCss = [] }) {
  return shell({
    locale: ctx.locale,
    title,
    brand: ctx.brand,
    user: ctx.user,
    nav: nav(
      ctx.locale,
      ctx.modules,
      ctx.tenantId || (ctx.me && ctx.me.tenant && ctx.me.tenant.id) || null,
      ctx.navOnly || null,
      (ctx.me && Array.isArray(ctx.me.permissions) && ctx.me.permissions) || null
    ),
    active,
    csrf: ctx.csrf,
    flash: ctx.flash,
    body,
    subtitle,
    actions,
    tenantBrand: ctx.branding,
    impersonating: Boolean(ctx.impersonating),
    extraCss,
    surface: 'app'
  });
}

function subscriptionCard(ctx, { subscription, entitlements }) {
  const locale = ctx.locale;
  if (!subscription) {
    return `<div class="panel"><div class="empty">${esc(bi(locale, 'مفيش اشتراك مرتبط بالحساب.', 'No subscription on this account.'))}</div></div>`;
  }
  const limits = Object.entries(entitlements.features || {})
    .filter(([, f]) => f.enabled)
    .slice(0, 6)
    .map(
      ([key, f]) =>
        `<div class="kv"><span>${esc(bi(locale, 'حد الباقة', 'Plan limit'))}: ${esc(locale === 'en' ? f.nameEn : f.nameAr)}</span><strong>${esc(limitValue(locale, f))}</strong></div>`
    )
    .join('');
  return `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'اشتراكك', 'Your subscription'))}</h2>${badge(locale, subscription.status)}</div>
    <div class="kv"><span>${esc(t(locale, 'label.plan'))}</span><strong>${esc(locale === 'en' ? subscription.plan_name_en : subscription.plan_name_ar)}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'النظام', 'System'))}</span><strong>${esc(systemLabel(locale, subscription.plan_system))}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'السعر', 'Price'))}</span><strong>${esc(money(subscription.price_amount, subscription.currency))}${cycleLabel(locale, subscription.billing_cycle) ? ` · ${esc(cycleLabel(locale, subscription.billing_cycle))}` : ''}</strong></div>
    ${subscription.status === 'trial' ? `<div class="kv"><span>${esc(bi(locale, 'التجربة تنتهي', 'Trial ends'))}</span><strong>${esc(dateTime(subscription.trial_ends_at, locale))}</strong></div>` : ''}
    ${entitlements.daysLeft !== null && entitlements.daysLeft !== undefined ? `<div class="kv"><span>${esc(bi(locale, 'أيام متبقية', 'Days left'))}</span><strong>${entitlements.daysLeft}</strong></div>` : ''}
    ${limits}
  </div>`;
}


/**
 * The merchant figures. Every number here is computed from this tenant's rows;
 * the definition of sales and profit is printed under the cards so the merchant
 * never has to guess what a number means.
 */
function merchantStats(locale, stats) {
  if (!stats) return '';
  const money0 = (value) => money(Number(value || 0));
  const card = (label, value, hint) =>
    `<div class="stat"><span class="stat-label">${esc(label)}</span><strong class="stat-value">${esc(String(value))}</strong>${hint ? `<span class="stat-hint">${esc(hint)}</span>` : ''}</div>`;
  const status = stats.byStatus || {};
  const missing = Number(stats.linesMissingCost || 0);
  const revenue = Number(stats.revenue || 0);
  const profit = Math.min(Number(stats.profit || 0), revenue);
  const stockAlerts = Number(stats.lowStock || 0) + Number(stats.outOfStock || 0);

  const profitCard = `<div class="stat">
      <span class="stat-label">${esc(bi(locale, 'صافي الربح', 'Net profit'))}</span>
      <strong class="stat-value">${esc(money0(profit))}</strong>
      <span class="stat-hint">${esc(
        missing
          ? bi(locale, `${missing} بند من غير تكلفة مسجلة — الرقم محسوب من البنود اللي ليها تكلفة بس`,
              `${missing} line(s) have no recorded cost — this figure counts costed lines only`)
          : bi(locale, 'المبيعات ناقص تكلفة البضاعة المبيعة', 'sales minus the cost of the goods sold')
      )}</span>
      ${missing ? `<a class="stat-link" href="/app/store/products">${esc(bi(locale, 'سجّل التكلفة الناقصة', 'Record the missing costs'))}</a>` : ''}
    </div>`;

  const cards = [
    card(bi(locale, 'إجمالي الطلبات', 'Total orders'), stats.orders, ''),
    card(bi(locale, 'طلبات جديدة', 'New orders'), status.new || 0, ''),
    card(bi(locale, 'قيد التجهيز', 'Preparing'), status.preparing || 0, ''),
    card(bi(locale, 'تم الشحن', 'Shipped'), status.shipped || 0, ''),
    card(bi(locale, 'تم التسليم', 'Delivered'), status.delivered || 0, ''),
    card(bi(locale, 'ملغاة', 'Cancelled'), status.cancelled || 0, ''),
    card(bi(locale, 'إجمالي المبيعات', 'Total sales'), money0(revenue), ''),
    profitCard,
    card(bi(locale, 'العملاء', 'Customers'), stats.customers, ''),
    card(bi(locale, 'منتجات منشورة', 'Published products'), stats.activeProducts, ''),
    card(
      bi(locale, 'تنبيهات المخزون', 'Stock alerts'),
      stockAlerts,
      bi(locale, `منخفض ${stats.lowStock || 0} · غير متوفر ${stats.outOfStock || 0}`,
        `${stats.lowStock || 0} low · ${stats.outOfStock || 0} out`)
    ),
    card(bi(locale, 'المرتجعات', 'Returns'), stats.returns, '')
  ].join('');

  const raw = Array.isArray(stats.series) ? stats.series : [];
  const byDay = new Map(raw.map((d) => [String(d.day), d]));
  const series = [];
  for (let back = 13; back >= 0; back -= 1) {
    const day = new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
    const hit = byDay.get(day);
    series.push({ day, total: hit ? Number(hit.total) : 0, orders: hit ? Number(hit.orders) : 0 });
  }
  const windowTotal = series.reduce((sum, d) => sum + d.total, 0);
  const windowOrders = series.reduce((sum, d) => sum + d.orders, 0);
  const best = series.reduce((a, b) => (b.total > a.total ? b : a), series[0]);
  const dayLabel = (day) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
  const peak = Math.max(1, ...series.map((d) => d.total));
  const step = 34;
  const width = series.length * step + 12;
  const bars = series
    .map((d, index) => {
      const height = d.total > 0 ? Math.max(8, Math.round((d.total / peak) * 88)) : 3;
      const x = index * step + 6;
      const fill = d.total > 0 ? 'url(#barFill)' : '#e3ebf6';
      const radius = d.total > 0 ? 5 : 1.5;
      const showLabel = index % 2 === 0 || index === series.length - 1;
      const label = showLabel
        ? `<text x="${x + 11}" y="128" text-anchor="middle" font-size="10" fill="#8fa3b8">${esc(dayLabel(d.day))}</text>`
        : '';
      return `<g><rect x="${x}" y="${106 - height}" width="22" height="${height}" rx="${radius}" fill="${fill}"><title>${esc(dayLabel(d.day))}: ${esc(money0(d.total))} · ${esc(String(d.orders))}</title></rect>${label}</g>`;
    })
    .join('');

  const chart = windowTotal > 0
    ? `<div class="chart-row">
        <svg class="chart" viewBox="0 0 ${width} 136" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${attr(bi(locale, 'المبيعات آخر 14 يوم', 'Sales, last 14 days'))}">
          <defs><linearGradient id="barFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#3EA8FF"></stop><stop offset="100%" stop-color="#1B6BFF"></stop></linearGradient></defs>
          <line x1="0" y1="106.5" x2="${width}" y2="106.5" stroke="#e3ebf6" stroke-width="1"></line>
          ${bars}
        </svg>
        <div class="chart-side">
          <div class="chart-kpi"><span>${esc(bi(locale, 'مبيعات 14 يوم', 'Sales, 14 days'))}</span><strong>${esc(money0(windowTotal))}</strong></div>
          <div class="chart-kpi"><span>${esc(bi(locale, 'طلبات 14 يوم', 'Orders, 14 days'))}</span><strong>${esc(String(windowOrders))}</strong></div>
          <div class="chart-kpi"><span>${esc(bi(locale, 'أفضل يوم', 'Best day'))}</span><strong>${esc(`${dayLabel(best.day)} · ${money0(best.total)}`)}</strong></div>
        </div>
      </div>`
    : `<div class="chart-empty">${esc(bi(locale, 'مفيش مبيعات في آخر 14 يوم. أول طلب يتحفظ هنا هيظهر على الرسم فورًا.', 'No sales in the last 14 days. The first saved order shows up on this chart straight away.'))}</div>`;

  return `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'أرقام متجرك', 'Your store numbers'))}</h2>
      <details class="hint-q">
        <summary aria-label="${esc(bi(locale, 'إزاي بنحسب الأرقام دي', 'How these numbers are worked out'))}" title="${esc(bi(locale, 'إزاي بنحسب الأرقام دي', 'How these numbers are worked out'))}">?</summary>
        <div class="hint-q-body">
          <p>${esc(bi(locale, 'المبيعات = مجموع الطلبات غير الملغاة.', 'Sales = the total of orders that are not cancelled.'))}</p>
          <p>${esc(bi(locale, 'صافي الربح = مبيعات البنود اللي ليها تكلفة ناقص تكلفة البضاعة المبيعة، فمش بيجيب رقم أكبر من المبيعات أبدًا.', 'Net profit = the sales of costed lines minus the cost of those goods, so it can never read higher than sales.'))}</p>
        </div>
      </details></div>
    <div class="stats stats-4">${cards}</div>
    <div class="panel-head u-3"><h3 class="chart-title">${esc(bi(locale, 'المبيعات آخر 14 يوم', 'Sales, last 14 days'))}</h3></div>
    ${chart}
  </div>`;
}

/**
 * A section that is on the merchant's map but not built yet. It says so, and it
 * says what will live there: no invented numbers, no greyed-out buttons that
 * pretend to work.
 */
function soonPage(ctx, { title, intro, planned }) {
  const locale = ctx.locale;
  return `<div class="panel">
    <div class="panel-head"><h2>${esc(title)}</h2>${badge(locale, 'pending', bi(locale, 'مش مبني لسه', 'Not built yet'))}</div>
    <p class="muted">${esc(intro)}</p>
    <h3 class="chart-title u-3">${esc(bi(locale, 'اللي هيبقى هنا', 'What will live here'))}</h3>
    <ul class="soon-list">${planned.map((line) => `<li>${esc(line)}</li>`).join('')}</ul>
    <p class="muted u-3">${esc(bi(locale, 'القسم ده متسجل في خطة البناء وباقي له شاشة. مفيش أرقام وهمية هنا لحد ما يتبني.', 'This section is on the build plan and still needs its screen. Nothing on this page is invented while it waits.'))}</p>
  </div>`;
}

/**
 * The store plan's own panel: the shop link, the product count, the plan and the
 * three actions that run the shop. Nothing else, on purpose — this is what a
 * Store Basic merchant buys, and the workspace is a higher plan's product.
 */
const SHOP_ORDERS_PATH = '/app/store/orders';
const SHOP_PRODUCTS_NEW_PATH = '/app/store/products/new';
const SHOP_SETTINGS_PATH = '/app/store/settings';

/**
 * What a merchant sees when his subscription has ended. Not an error page: it
 * says what happened, what is still safe, and how to renew — and the workspace
 * stays closed until the owner adds days.
 */
/** Support: the merchant's own tickets and the thread with the reply. */
function supportPage(ctx, { tickets = [], thread = null }) {
  const locale = ctx.locale;
  if (thread) {
    const { ticket, messages } = thread;
    const bubbles = messages.map((m) => `<div class="panel"><div class="panel-head"><h2>${esc(m.author === 'owner' ? bi(locale, 'فريق الدعم', 'Support team') : bi(locale, 'أنت', 'You'))}</h2><span class="muted">${esc(dateTime(m.created_at, locale))}</span></div><p>${esc(m.body)}</p></div>`).join('');
    return page(ctx, {
      title: ticket.subject,
      active: 'support',
      body: `${bubbles}
      <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'رد', 'Reply'))}</h2></div>
        <form method="post" action="/app/support/${attr(ticket.id)}">
          <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
          <textarea class="input" name="body" rows="3" required></textarea>
          <button class="btn btn-primary" type="submit">${esc(bi(locale, 'ابعت', 'Send'))}</button>
        </form>
      </div>
      <p><a class="btn btn-secondary" href="/app/support">${esc(bi(locale, 'رجوع للتذاكر', 'Back to tickets'))}</a></p>`
    });
  }
  const rows = tickets.length
    ? `<div class="table-wrap"><table class="table"><thead><tr>
        <th>${esc(bi(locale, 'الموضوع', 'Subject'))}</th><th>${esc(bi(locale, 'الحالة', 'State'))}</th><th>${esc(bi(locale, 'آخر تحديث', 'Updated'))}</th>
      </tr></thead><tbody>${tickets.map((t) => `<tr>
        <td><a href="/app/support/${attr(t.id)}">${esc(t.subject)}</a></td>
        <td>${esc(t.status === 'answered' ? bi(locale, 'اترد عليها', 'Answered') : bi(locale, 'مفتوحة', 'Open'))}</td>
        <td>${esc(dateTime(t.updated_at, locale))}</td></tr>`).join('')}</tbody></table></div>`
    : `<div class="empty">${esc(bi(locale, 'مفيش تذاكر لسه.', 'No tickets yet.'))}</div>`;
  return page(ctx, {
    title: bi(locale, 'الدعم', 'Support'),
    active: 'support',
    body: `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'افتح تذكرة', 'Open a ticket'))}</h2></div>
      <form method="post" action="/app/support">
        <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
        <label>${esc(bi(locale, 'الموضوع', 'Subject'))}<input class="input" name="subject" required></label>
        <label>${esc(bi(locale, 'التفاصيل', 'Details'))}<textarea class="input" name="body" rows="3" required></textarea></label>
        <button class="btn btn-primary" type="submit">${esc(bi(locale, 'ابعت التذكرة', 'Send the ticket'))}</button>
      </form></div>
      <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'تذاكرك', 'Your tickets'))}</h2></div>${rows}</div>`
  });
}

function subscriptionEndedPage(ctx, { tenant, subscription }) {
  const locale = ctx.locale;
  const ended = subscription && (subscription.trial_ends_at || subscription.current_period_end);
  const body = `
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الاشتراك انتهى', 'Your subscription has ended'))}</h2></div>
    <p>${esc(bi(locale, 'فترة الاشتراك بتاعتك خلصت' + (ended ? ` في ${date(ended, locale)}` : '') + '. بياناتك ومتجرك وطلباتك كلها محفوظة زي ما هي، ومفيش حاجة اتمسحت.', `Your subscription period ended${ended ? ` on ${date(ended, locale)}` : ''}. Your data, shop and orders are all kept as they are; nothing was deleted.`))}</p>
    <p class="muted">${esc(bi(locale, 'عشان تفتح مساحة العمل تاني، اطلب تجديد وفريق الدعم هيتواصل معاك ويحدد المدة.', 'To reopen the workspace, request a renewal and the support team will get in touch and set the period.'))}</p>
    <div class="copy-row">
      <form method="post" action="/app/subscription/renew">
        <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
        <button class="btn btn-primary" type="submit">${esc(bi(locale, 'اطلب تجديد', 'Request a renewal'))}</button>
      </form>
      <a class="btn btn-secondary" href="/app/subscription">${esc(bi(locale, 'شوف الباقات', 'See the plans'))}</a>
    </div>
  </div>`;
  return page(ctx, {
    title: bi(locale, 'الاشتراك انتهى', 'Subscription ended'),
    active: 'dashboard',
    subtitle: esc(tenant ? tenant.name : ''),
    body
  });
}

/**
 * The workspace of a tenant that holds no system at all.
 *
 * Not a broken sidebar and not an error: a page that says why there is nothing
 * here and the two ways out. It shows for every role in the tenant, because a
 * staff member whose shop stopped paying needs to know that is the reason.
 */
function noSystemsPage(ctx, { tenant }) {
  const locale = ctx.locale;
  const body = `
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'حسابك مش مفعّل على أي نظام', "Your account isn't active on any system"))}</h2></div>
    <p>${esc(bi(locale, 'الاشتراك بتاعك مش شغال، عشان كده مفيش حاجة ظاهرة. راجع الاشتراك أو راسل الدعم وهنرجّعهالك.', "Your subscription isn't running, which is why nothing is showing. Check the subscription or message support and we'll bring it back for you."))}</p>
    <div class="copy-row">
      <a class="btn btn-primary" href="/app/subscription">${esc(bi(locale, 'راجع الاشتراك', 'Check the subscription'))}</a>
      <a class="btn btn-secondary" href="/app/support">${esc(bi(locale, 'راسل الدعم', 'Message support'))}</a>
    </div>
  </div>`;
  return page(ctx, {
    title: bi(locale, 'حسابك مش مفعّل على أي نظام', "Your account isn't active on any system"),
    active: 'dashboard',
    subtitle: esc(tenant ? tenant.name : ''),
    body
  });
}

function storeSimplePanel(ctx, { tenant, branding, subscription, store, ai = null, notifications = [] }) {
  const locale = ctx.locale;
  const stats = (store && store.stats) || {};
  const settings = (store && store.settings) || {};
  const slug = settings.slug || '';
  const base = String(require('../config').publicBaseUrl || '').replace(/\/+$/, '');
  const shopUrl = slug ? `${base}/s/${slug}` : '';
  const products = Number(stats.activeProducts || 0);

  const link = shopUrl
    ? `<div class="copy-row"><input class="input" id="shop-url" value="${attr(shopUrl)}" readonly dir="ltr"><a class="btn btn-primary" href="${attr(shopUrl)}" target="_blank" rel="noopener">${esc(bi(locale, 'افتح المتجر', 'Open the shop'))}</a></div>`
    : `<div class="empty">${esc(bi(locale, 'المتجر لسه مش منشور. انشره من إعدادات المتجر.', 'The shop is not published yet. Publish it from the store settings.'))}</div>`;

  let body = `
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'رابط متجرك', 'Your shop link'))}</h2><span class="badge badge-ok">${esc(bi(locale, 'منشور', 'Live'))}</span></div>
    <p class="muted">${esc(bi(locale, 'ده الرابط اللي تبعته لعملائك. أي حد يفتحه يقدر يشتري من غير ما يعمل حساب.', 'This is the link you send to customers. Anyone who opens it can buy without an account.'))}</p>
    ${link}
  </div>
  <div class="stats stats-4">
    ${statCard({ label: bi(locale, 'المنتجات', 'Products'), value: products })}
    ${statCard({ label: bi(locale, 'الطلبات', 'Orders'), value: Number(stats.orders || 0) })}
    ${statCard({ label: bi(locale, 'المبيعات', 'Sales'), value: money(Number(stats.revenue || 0)) })}
  </div>
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'ثلاث خطوات تشغّل المتجر', 'Three steps that run the shop'))}</h2></div>
    <div class="copy-row">
      <a class="btn btn-primary" href="${attr(SHOP_PRODUCTS_NEW_PATH)}">${esc(bi(locale, 'أضف منتج', 'Add a product'))}</a>
      <a class="btn btn-secondary" href="${attr(SHOP_ORDERS_PATH)}">${esc(bi(locale, 'الطلبات', 'Orders'))}</a>
      <a class="btn btn-secondary" href="${attr(SHOP_SETTINGS_PATH)}">${esc(bi(locale, 'إعدادات المتجر', 'Store settings'))}</a>
    </div>
    <p class="muted">${esc(bi(locale, `عندك ${products} منتج في المتجر.`, `You have ${products} products in the shop.`))}</p>
  </div>`;

  const aiResult = ai && ai.description
    ? `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'الوصف المقترح', 'Suggested description'))}</h2><span class="badge badge-ok">${esc(bi(locale, 'من الذكاء الاصطناعي', 'From AI'))}</span></div>
        <p>${esc(ai.description)}</p>
        ${ai.prices && ai.prices.length ? `<div class="copy-row">${ai.prices.map((n) => `<span class="badge badge-info">${esc(String(n))} ${esc(bi(locale, 'ج.م', 'EGP'))}</span>`).join('')}</div><p class="muted">${esc(ai.note || bi(locale, 'أسعار بيع مقترحة بتسيب هامش فوق التكلفة.', 'Suggested selling prices that leave a margin over the cost.'))}</p>` : ''}
      </div>`
    : '';
  const aiNotice = ai && ai.notice ? `<div class="alert alert-warn">${esc(ai.notice)}</div>` : '';
  const aiPanel = `
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'مساعد المنتجات', 'Product assistant'))}</h2></div>
    <p class="muted">${esc(bi(locale, 'اكتب اسم المنتج وتكلفته، والمساعد يكتب الوصف ويقترح سعر بيع.', 'Type the product name and its cost; the assistant writes the description and suggests a selling price.'))}</p>
    ${aiNotice}
    <form method="post" action="/app/store/ai-wizard" class="form-grid">
      <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
      <label>${esc(bi(locale, 'اسم المنتج', 'Product name'))}<input class="input" name="name" required value="${attr((ai && ai.name) || '')}"></label>
      <label>${esc(bi(locale, 'التكلفة (ج.م)', 'Cost (EGP)'))}<input class="input" name="cost" inputmode="decimal" value="${attr((ai && ai.cost) || '')}"></label>
      <label>${esc(bi(locale, 'التصنيف', 'Category'))}<input class="input" name="category" value="${attr((ai && ai.category) || '')}"></label>
      <div class="form-actions span-2"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'اكتب الوصف واقترح سعر', 'Write it and suggest a price'))}</button></div>
    </form>
    ${aiResult}
  </div>`;
  body += aiPanel;

  return page(ctx, {
    title: t(locale, 'nav.home'),
    active: 'dashboard',
    subtitle: esc(branding && branding.display_name ? branding.display_name : tenant.name),
    body
  });
}

function dashboard(ctx, { tenant, branding, subscription, entitlements, members, notifications, store }) {
  const locale = ctx.locale;
  // The dashboard is the shop's own numbers. Subscription, trial days and plan
  // limits live on their own page: a merchant opening the dashboard wants to
  // know how the shop is doing, not what they owe us.
  const holdsStore = !Array.isArray(ctx.modules) || ctx.modules.includes('store');
  const merchant = holdsStore ? merchantStats(locale, store && store.stats) : '';
  const team = table({
    columns: [
      { label: bi(locale, 'المستخدم', 'User') },
      { label: t(locale, 'label.role') },
      { label: t(locale, 'label.status') }
    ],
    rows: members.slice(0, 5).map((m) => [
      `<strong>${esc(m.full_name)}</strong><br><span class="muted">${esc(m.email)}</span>`,
      esc(locale === 'en' ? m.role_name_en : m.role_name_ar),
      badge(locale, m.status === 'active' ? 'active' : 'suspended', m.status)
    ]),
    empty: bi(locale, 'مفيش مستخدمين.', 'No users.')
  });
  // Subscription and trial notices live in «الاشتراك» and the notifications
  // section, never on the home screen.
  const homeNotices = (notifications || []).filter((n) => !/^(trial|subscription|renewal)\./.test(String(n.template_key || '')));
  const notif = homeNotices.length
    ? `<ul class="timeline">${homeNotices
        .slice(0, 5)
        .map((n) => `<li><strong>${esc(n.title)}</strong><br><span class="muted">${esc(n.body)}</span><time>${esc(dateTime(n.created_at, locale))}</time></li>`)
        .join('')}</ul>`
    : `<div class="empty">${esc(t(locale, 'empty.notifications'))}</div>`;

  const holdsStoreModule = !Array.isArray(ctx.modules) || ctx.modules.includes('store');
  const sellerPanel = !holdsStoreModule
    ? (() => {
        const stats = (store && store.stats) || {};
        const status = stats.byStatus || {};
        const recent = (store && store.recentOrders) || [];
        return `<div class="panel">
          <div class="panel-head"><h2>${esc(bi(locale, 'شغل النهاردة', 'Today at work'))}</h2></div>
          <div class="stats stats-4">
            ${statCard({ label: bi(locale, 'طلبات جديدة', 'New orders'), value: status.new || 0, tone: status.new ? 'warn' : '' })}
            ${statCard({ label: bi(locale, 'قيد التحضير', 'Preparing'), value: status.preparing || 0 })}
            ${statCard({ label: bi(locale, 'تم الشحن', 'Shipped'), value: status.shipped || 0 })}
            ${statCard({ label: bi(locale, 'مخزون منخفض', 'Low stock'), value: stats.lowStock || 0, tone: stats.lowStock ? 'warn' : '' })}
          </div>
          ${recent.length
            ? table({
                columns: [
                  { label: bi(locale, 'الطلب', 'Order') },
                  { label: bi(locale, 'العميل', 'Customer') },
                  { label: bi(locale, 'الإجمالي', 'Total') },
                  { label: t(locale, 'label.status') },
                  { label: bi(locale, 'التاريخ', 'Date') }
                ],
                rows: recent.map((order) => [
                  `<a href="/app/store/orders/${attr(order.id)}"><strong>${esc(order.number)}</strong></a>`,
                  esc(order.customer_name || '—'),
                  esc(money(order.total)),
                  `<span class="badge badge-${order.status === 'delivered' ? 'ok' : order.status === 'cancelled' ? 'danger' : 'info'}">${esc(
                    { new: bi(locale, 'جديد', 'New'), confirmed: bi(locale, 'مؤكد', 'Confirmed'), preparing: bi(locale, 'قيد التحضير', 'Preparing'),
                      shipped: bi(locale, 'تم الشحن', 'Shipped'), delivered: bi(locale, 'تم التسليم', 'Delivered'), cancelled: bi(locale, 'ملغي', 'Cancelled') }[order.status] || order.status
                  )}</span>`,
                  esc(dateTime(order.created_at, locale))
                ]),
                empty: bi(locale, 'مفيش طلبات لسه.', 'No orders yet.')
              })
            : `<div class="empty">${esc(bi(locale, 'مفيش طلبات لسه.', 'No orders yet.'))}</div>`}
        </div>`;
      })()
    : '';
  // Nothing about the subscription belongs on the home screen: it lives in «الاشتراك».
  const body = `
  ${merchant}${sellerPanel}
  <div class="two-col">
    <div>
      <div class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'مرحباً', 'Welcome'))}, ${esc(branding && branding.display_name ? branding.display_name : (ctx.tenantName || ctx.brand && ctx.brand.name || ''))}</h2><a class="btn btn-secondary btn-sm" href="/app/company">${esc(bi(locale, 'تعديل الهوية', 'Edit identity'))}</a></div>
        <p class="muted">${esc(bi(locale, 'ده حساب شركتك — باسمك وشعارك وألوانك. كل بياناتك معزولة عن أي عميل تاني.', 'This is your company workspace — your name, logo and colours. Your data is isolated from every other customer.'))}</p>
        <div class="swatch-row">
          <span class="swatch">${L.swatch(branding.color_primary)}${esc(branding.color_primary)}</span>
          <span class="swatch">${L.swatch(branding.color_secondary)}${esc(branding.color_secondary)}</span>
          <span class="swatch">${L.swatch(branding.color_accent)}${esc(branding.color_accent)}</span>
        </div>
      </div>
      <div class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'الفريق', 'Team'))}</h2>${mayOpen(ctx, 'app.users.manage') ? `<a class="btn btn-secondary btn-sm" href="/app/users">${esc(t(locale, 'nav.users'))}</a>` : ''}</div>
        ${team}
      </div>
    </div>
    <div>
      <div class="panel">
        <div class="panel-head"><h2>${esc(t(locale, 'nav.notifications'))}</h2><a class="btn btn-ghost btn-sm" href="/app/notifications">${esc(bi(locale, 'الكل', 'All'))}</a></div>
        ${notif}
      </div>
    </div>
  </div>`;
  return page(ctx, {
    title: t(locale, 'nav.dashboard'),
    active: 'dashboard',
    body,
    // The header names the merchant's own company. What he bought is his
    // business, not a label on his own dashboard, and nothing of the platform's
    // belongs on his screens.
    subtitle: esc((branding && branding.display_name) || (ctx.branding && ctx.branding.display_name) || '')
  });
}

/**
 * The owner's own password. This is the only place a person changes his own
 * password inside the workspace; there is no self-serve reset anywhere, by his
 * decision, so a forgotten password goes through the platform owner.
 */
function passwordPage(ctx, { errors = {} }) {
  const locale = ctx.locale;
  const body = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'كلمة المرور', 'Password'))}</h2></div>
    <p class="muted">${esc(bi(locale, 'لو نسيت كلمة المرور، تواصل مع مزوّد النظام. مفيش إعادة تعيين ذاتية.', 'If you forget it, contact your system provider. There is no self-serve reset.'))}</p>
    ${errors.form ? `<div class="alert alert-danger">${esc(errors.form)}</div>` : ''}
    <form method="post" action="/app/password" class="form-grid">
      ${csrfInput(ctx.csrf)}
      ${field({ name: 'current_password', label: bi(locale, 'كلمة المرور الحالية', 'Current password'), type: 'password', required: true, locale })}
      ${field({ name: 'new_password', label: bi(locale, 'كلمة المرور الجديدة', 'New password'), type: 'password', required: true, hint: bi(locale, '١٠ حروف على الأقل', 'At least 10 characters'), locale })}
      <div class="form-actions span-2">
        <button class="btn btn-primary" type="submit">${esc(bi(locale, 'تغيير كلمة المرور', 'Change the password'))}</button>
      </div>
    </form>
  </div>`;
  return page(ctx, { title: bi(locale, 'كلمة المرور', 'Password'), active: 'password', body });
}

/**
 * «عن النظام» — who supplies the system, for the owner only.
 *
 * Staff sign in on the same pages and have no business knowing the provider, so
 * this is a page in the owner's own settings, not a footer note and not a card
 * that anyone can open.
 */
function aboutSystem(ctx) {
  const locale = ctx.locale;
  const settings = require('../services/settings');
  const config = require('../config');
  const version = (() => { try { return String(require('../../package.json').version || ''); } catch (err) { return ''; } })();
  // A placeholder address is not a contact: .example and empty are dropped
  // rather than shown as if they were real.
  const stored = String(settings.get('brand.support_email', '') || '').trim();
  const supportEmail = stored && !/\.example$/i.test(stored) ? stored : '';
  // This page is the owner's alone (the route sends staff back to the dashboard),
  // so it can name who supplies the system. It names him and stops there: his
  // phone number appears on the public /about page and nowhere else, and a
  // tenant's workspace is not that page. Anything about the account goes through
  // Support, which is the route that actually reaches whoever runs it.
  const providerName = String(config.brand.founderName || '').trim();
  const body = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'معلومات النظام', 'System information'))}</h2></div>
    <p class="muted">${esc(bi(locale, 'أي مشكلة في الدخول أو كلمة المرور، افتح تذكرة من قسم الدعم وهيترد عليك هناك. الصفحة دي للمالك بس.', 'For anything about signing in or a password, open a ticket in Support and you will get a reply there. This page is for the owner only.'))}</p>
    <div class="detail-grid">
      <div class="detail"><span>${esc(bi(locale, 'اسم النظام', 'System name'))}</span><strong>${esc((ctx.branding && ctx.branding.display_name) || (ctx.tenant && ctx.tenant.name) || '')}</strong></div>
      <div class="detail"><span>${esc(bi(locale, 'إصدار النظام', 'Version'))}</span><strong class="mono" dir="ltr">${esc(version ? `v${version}` : '—')}</strong></div>
      <div class="detail"><span>${esc(bi(locale, 'مزوّد النظام', 'System provider'))}</span><strong dir="ltr">${esc(providerName || '—')}</strong></div>
      <div class="detail"><span>${esc(bi(locale, 'الدعم', 'Support'))}</span><strong><a href="/app/support">${esc(bi(locale, 'تذاكر الدعم', 'Support tickets'))}</a></strong></div>
      ${supportEmail ? `<div class="detail"><span>${esc(bi(locale, 'البريد', 'Email'))}</span><strong class="mono" dir="ltr">${esc(supportEmail)}</strong></div>` : ''}
    </div>
  </div>`;
  return page(ctx, { title: bi(locale, 'عن النظام', 'About the system'), active: 'about', body });
}

function company(ctx, { tenant, branding, canManage }) {
  const locale = ctx.locale;
  const disabled = canManage ? '' : 'disabled';
  const form = `<form method="post" action="/app/company" class="panel">
    ${csrfInput(ctx.csrf)}
    <div class="panel-head"><h2>${esc(bi(locale, 'هوية شركتك', 'Your company identity'))}</h2><span class="muted">${esc(bi(locale, 'دي الهوية اللي بتظهر جوه حسابك وفواتيرك.', 'This identity appears inside your workspace and on your invoices.'))}</span></div>
    <div class="form-grid">
      ${field({ name: 'display_name', label: t(locale, 'label.display_name'), value: branding.display_name, required: true, locale })}
      ${field({ name: 'logo_url', label: t(locale, 'label.logo_url'), value: branding.logo_url || '', hint: bi(locale, 'رابط صورة شعارك (PNG/SVG)', 'URL of your logo image (PNG/SVG)'), locale })}
      ${field({ name: 'color_primary', label: t(locale, 'label.color_primary'), type: 'color', value: branding.color_primary, locale })}
      ${field({ name: 'color_secondary', label: t(locale, 'label.color_secondary'), type: 'color', value: branding.color_secondary, locale })}
      ${field({ name: 'color_accent', label: t(locale, 'label.color_accent'), type: 'color', value: branding.color_accent, locale })}
      ${field({ name: 'invoice_header', label: t(locale, 'label.invoice_header'), value: branding.invoice_header || '', locale })}
      ${field({ name: 'contact_email', label: t(locale, 'label.contact_email'), type: 'email', value: branding.contact_email || '', locale })}
      ${field({ name: 'contact_phone', label: t(locale, 'label.contact_phone'), value: branding.contact_phone || '', locale })}
      <div class="span-2">${field({ name: 'address', label: t(locale, 'label.address'), value: branding.address || '', locale })}</div>
    </div>
    <div class="form-actions"><button class="btn btn-primary" type="submit" ${disabled}>${esc(t(locale, 'btn.save'))}</button></div>
  </form>`;
  const preview = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'معاينة', 'Preview'))}</h2></div>
    <div class="brand-preview">
      <strong>${esc(branding.display_name)}</strong>
      <div class="brand-preview-line">${esc(branding.contact_phone || '')} ${branding.contact_email ? `· ${esc(branding.contact_email)}` : ''}</div>
      <div class="brand-preview-line">${esc(branding.address || '')}</div>
    </div>
    <div class="swatch-row">
      <span class="swatch">${L.swatch(branding.color_primary)}${esc(bi(locale, 'أساسي', 'Primary'))}</span>
      <span class="swatch">${L.swatch(branding.color_secondary)}${esc(bi(locale, 'ثانوي', 'Secondary'))}</span>
      <span class="swatch">${L.swatch(branding.color_accent)}${esc(bi(locale, 'تمييز', 'Accent'))}</span>
    </div>
    <div class="kv u-2"><span>${esc(bi(locale, 'آخر تحديث', 'Last updated'))}</span><strong>${esc(dateTime(branding.updated_at, locale))}</strong></div>
    <p class="muted u-2">${esc(bi(locale, 'الهوية دي ملكك: بتظهر جوه حسابك وعلى فواتيرك وأوراق الشحن.', 'This identity is yours: it appears inside your workspace, on your invoices and on your shipping papers.'))}</p>
  </div>`;
  const body = `<div class="two-col">${form}<div>${preview}</div></div>`;
  return page(ctx, { title: t(locale, 'nav.company'), active: 'company', body, subtitle: esc(tenant.name) });
}

function users(ctx, { members, roles, canManage }) {
  const locale = ctx.locale;
  const usersQuota = require('../services/entitlements').quotaLine(ctx.tenantId, 'users', 'مستخدم', 'users');
  const usersLine = usersQuota ? (locale === 'en' ? usersQuota.en : usersQuota.ar) : '';
  const list = table({
    columns: [
      { label: bi(locale, 'المستخدم', 'User') },
      { label: t(locale, 'label.role') },
      { label: t(locale, 'label.status') },
      { label: bi(locale, 'آخر دخول', 'Last sign-in') },
      { label: '', align: 'end' }
    ],
    rows: members.map((m) => [
      `<strong>${esc(m.full_name)}</strong><br><span class="muted">${esc(m.email)}</span>`,
      esc(locale === 'en' ? m.role_name_en : m.role_name_ar),
      badge(locale, m.status === 'active' ? 'active' : 'suspended', m.status),
      esc(m.last_login_at ? dateTime(m.last_login_at, locale) : '—'),
      canManage && m.role_key !== 'owner'
        ? `<form method="post" action="/app/users/${attr(m.id)}/status" class="inline-form">${csrfInput(ctx.csrf)}
             <input type="hidden" name="status" value="${m.status === 'active' ? 'disabled' : 'active'}">
             <button class="btn btn-ghost btn-sm" type="submit">${esc(m.status === 'active' ? bi(locale, 'إيقاف', 'Disable') : bi(locale, 'تفعيل', 'Enable'))}</button>
           </form>`
        : ''
    ]),
    empty: bi(locale, 'مفيش مستخدمين.', 'No users.')
  });
  const invite = canManage
    ? `<form method="post" action="/app/users" class="panel">
        ${csrfInput(ctx.csrf)}
        <div class="panel-head"><h2>${esc(bi(locale, 'إضافة مستخدم', 'Add a user'))}</h2></div>
        <div class="form-grid">
          ${field({ name: 'full_name', label: t(locale, 'label.full_name'), required: true, locale })}
          ${field({ name: 'email', label: t(locale, 'label.email'), type: 'email', required: true, locale })}
          ${field({ name: 'phone', label: t(locale, 'label.phone'), type: 'tel', locale })}
          ${field({
            name: 'role_key',
            label: t(locale, 'label.role'),
            type: 'select',
            value: 'admin',
            options: roles.map((r) => ({ value: r.key, label: locale === 'en' ? r.name_en : r.name_ar })),
            locale
          })}
        </div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'إضافة وإرسال رابط تفعيل', 'Add and create setup link'))}</button></div>
        <p class="muted">${esc(bi(locale, 'المستخدم بياخد رابط تفعيل لمرة واحدة بدل كلمة مرور مبدئية.', 'The user gets a single-use setup link instead of an initial password.'))}</p>
      </form>`
    : '';
  const body = `${invite}<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'المستخدمون والأدوار', 'Users and roles'))}</h2></div>${usersLine ? `<p class="muted" data-plan-quota>${esc(usersLine)}</p>` : ''}${list}</div>`;
  return page(ctx, { title: t(locale, 'nav.users'), active: 'users', body });
}

/**
 * The packages page: the one place a tenant renews, upgrades or downgrades.
 * Every row states the modules the package grants, taken from the same mapping
 * the entitlement engine and the route guards use.
 */
/**
 * A plan limit, as a person reads it. Numeric limits print as numbers, a boolean
 * as a tick, and an English enum ("standard", "priority") as its Arabic label —
 * a merchant should never meet an English enum inside an Arabic screen.
 */
const LIMIT_WORDS = {
  standard: { ar: 'عادي', en: 'Standard' },
  priority: { ar: 'أولوية', en: 'Priority' },
  dedicated: { ar: 'مخصص', en: 'Dedicated' },
  none: { ar: 'بدون', en: 'None' },
  basic: { ar: 'أساسي', en: 'Basic' }
};

function limitValue(locale, feature, enabled = true) {
  if (!enabled) return '—';
  if (feature.unit === 'bool') return '✓';
  if (feature.limit === null || feature.limit === undefined) return '✓';
  const raw = String(feature.limit);
  const word = LIMIT_WORDS[raw.toLowerCase()];
  if (word) return word[locale] || word.ar;
  return raw;
}

/** Subscription event keys are storage values, never UI words. */
const SUB_EVENTS = {
  'trial.started': ['بدأت التجربة', 'Trial started'],
  'trial.extended': ['تمديد التجربة', 'Trial extended'],
  'trial.expired': ['انتهت التجربة', 'Trial ended'],
  'trial.expiry_behavior': ['سلوك انتهاء التجربة', 'Trial expiry behaviour'],
  'subscription.created': ['تم إنشاء الاشتراك', 'Subscription created'],
  'subscription.awaiting_payment': ['بانتظار أول دفعة', 'Awaiting first payment'],
  'subscription.renewed': ['تم التجديد', 'Renewed'],
  'subscription.upgraded': ['ترقية الباقة', 'Package upgraded'],
  'subscription.downgrade_scheduled': ['تخفيض مجدول لآخر الفترة', 'Downgrade scheduled for period end'],
  'subscription.downgraded': ['تم التخفيض', 'Package downgraded'],
  'subscription.expired': ['انتهى الاشتراك', 'Subscription expired'],
  'subscription.grace_days': ['أيام سماح', 'Grace days'],
  'plan_change.applied': ['تم تطبيق تغيير الباقة', 'Package change applied']
};
const SUB_STATUS = {
  trial: ['تجربة', 'Trial'],
  active: ['نشط', 'Active'],
  past_due: ['متأخر', 'Past due'],
  suspended: ['موقوف', 'Suspended'],
  canceled: ['ملغي', 'Canceled'],
  expired: ['منتهي', 'Expired'],
  awaiting_payment: ['بانتظار الدفع', 'Awaiting payment']
};
function eventLabel(locale, key) {
  const pair = SUB_EVENTS[key];
  if (pair) return bi(locale, pair[0], pair[1]);
  // Unknown key: show it as words, never as a dotted storage key.
  return String(key || '').replace(/[._]/g, ' ');
}
function statusLabel(locale, key) {
  const pair = SUB_STATUS[key];
  return pair ? bi(locale, pair[0], pair[1]) : String(key || '').replace(/_/g, ' ');
}

function packagesPanel(ctx, { subscription, plans }) {
  const locale = ctx.locale;
  const subscriptionsService = require('../services/subscriptions');
  const currentPlan = plans.find((p) => p.id === (subscription && subscription.plan_id));
  const currentPrice = currentPlan ? Number(currentPlan.price_monthly) : 0;
  const pending = subscription && subscription.pending_plan_id
    ? plans.find((p) => p.id === subscription.pending_plan_id)
    : null;

  const moduleWords = { store: bi(locale, 'متجر', 'Store'), seller: bi(locale, 'بيع', 'Seller'), ship: bi(locale, 'شحن', 'Ship') };

  const rows = plans.map((plan) => {
    const granted = subscriptionsService.modulesForPlan(plan);
    const isCurrent = currentPlan && plan.id === currentPlan.id;
    const isPending = pending && plan.id === pending.id;
    const isUpgrade = Number(plan.price_monthly) > currentPrice;
    const action = isCurrent
      ? `<span class="badge badge-ok">${esc(bi(locale, 'باقتك الحالية', 'Your plan'))}</span>`
      : isPending
        ? `<span class="badge badge-warn">${esc(bi(locale, 'هيتطبق في آخر الفترة', 'Applies at period end'))}</span>`
        : `<a class="btn ${isUpgrade ? 'btn-primary' : 'btn-secondary'} btn-sm" href="/app/account#ask-upgrade">${esc(
            bi(locale, 'اطلب الباقة دي', 'Ask for this plan')
          )}</a>`;
    return [
      `<strong>${esc(locale === 'en' ? plan.name_en : plan.name_ar)}</strong>${locale === 'en' ? `<br><span class="muted mono">${esc(plan.code)}</span>` : ''}`,
      granted.length ? granted.map((m) => moduleWords[m]).join(' + ') : '—',
      esc(money(plan.price_monthly, plan.currency)),
      action
    ];
  });

  return `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الباقات', 'Packages'))}</h2>
      <span class="muted">${esc(bi(locale, 'الباقة بتتغير بالطلب: تبعت الطلب من صفحة حسابك، وفريق ZENO بيراجعه ويرد عليك. بياناتك بتفضل زي ما هي.', 'A plan moves by request: you send it from your account page and the ZENO team reviews it. Your data stays as it is.'))}</span></div>
    ${table({
      columns: [
        { label: bi(locale, 'الباقة', 'Package') },
        { label: bi(locale, 'الأنظمة', 'Systems') },
        { label: bi(locale, 'السعر الشهري', 'Monthly price') },
        { label: '' }
      ],
      rows,
      empty: bi(locale, 'مفيش باقات معروضة.', 'No packages listed.')
    })}
  </div>`;
}

const planCompareRows = require('./planCompare');

function subscription(ctx, { subscription, entitlements, events, billing = null, plans }) {
  const locale = ctx.locale;
  // What the next package would give him, in the same numbers the Founder sees
  // when he approves a client: a merchant should be able to read the difference
  // between his package and the one above it on his own page. Only the
  // allowances the two packages differ on are drawn.
  const nextPackage = (() => {
    if (!subscription || !subscription.plan_code) return '';
    const current = plans.find((p) => p.code === subscription.plan_code);
    if (!current) return '';
    const siblings = plans
      .filter((p) => planCompareRows.familyOf(p.system) === planCompareRows.familyOf(current.system))
      .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
    const index = siblings.findIndex((p) => p.code === current.code);
    const next = index >= 0 ? siblings[index + 1] : null;
    if (!next) return '';
    const rows = planCompareRows.rowsFor(current, next, locale);
    if (!rows.length) return '';
    const table = rows
      .map((row) => `<tr><td><span>${esc(row.label)}</span></td><td><strong>${esc(row.first.text)}</strong></td><td><strong>${esc(row.second.text)}</strong></td></tr>`)
      .join('');
    const currentName = locale === 'en' ? current.name_en : current.name_ar;
    const nextName = locale === 'en' ? next.name_en : next.name_ar;
    const compact = rows
      .map(
        (row) => `<li>
          <span class="plan-compare-label">${esc(row.label)}</span>
          <span class="plan-compare-pair"><em>${esc(currentName)}</em> ${esc(row.first.text)}</span>
          <span class="plan-compare-pair"><em>${esc(nextName)}</em> ${esc(row.second.text)}</span>
        </li>`
      )
      .join('');
    return `<div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'الفرق بين باقتك والباقة الأعلى', 'Your package and the one above it'))}</h2></div>
      <div class="plan-compare">
        <div class="table-wrap"><table class="table plan-compare-table">
          <thead><tr>
            <th>${esc(bi(locale, 'اللي بتاخده', 'What you get'))}</th>
            <th>${esc(currentName)}</th>
            <th>${esc(nextName)}</th>
          </tr></thead>
          <tbody>${table}</tbody>
        </table></div>
        <ul class="plan-compare-list">${compact}</ul>
      </div>
    </div>`;
  })();
  const ent = Object.entries(entitlements.features || {})
    .map(
      ([key, f]) =>
        `<div class="kv"><span>${esc(bi(locale, 'حد الباقة', 'Plan limit'))}: ${esc(locale === 'en' ? f.nameEn : f.nameAr)}</span><strong>${esc(limitValue(locale, f, !!f.enabled))}</strong></div>`
    )
    .join('');
  // Everything about the subscription lives here: plan, start, expiry, days left,
  // and the renew path. The home screen shows the business, not the contract.
  const startAt = subscription ? subscription.started_at || subscription.trial_started_at || subscription.created_at : null;
  const endAt = subscription ? subscription.trial_ends_at || subscription.current_period_end : null;
  const daysLeft = endAt ? Math.ceil((new Date(endAt).getTime() - Date.now()) / 86400000) : null;
  const terms = subscription
    ? `<div class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'مدة الاشتراك', 'Subscription term'))}</h2>${badge(locale, subscription.status)}</div>
        <div class="kv"><span>${esc(bi(locale, 'نوع الاشتراك', 'Kind of term'))}</span><strong>${esc(
          subscription.status === 'trial'
            ? bi(locale, 'تجربة مجانية', 'Free trial')
            : subscription.status === 'active'
              ? bi(locale, 'إيجار مدفوع', 'Paid rental')
              : bi(locale, 'مش شغال', 'Not running')
        )}</strong></div>
        <div class="kv"><span>${esc(bi(locale, 'الباقة', 'Plan'))}</span><strong>${esc(locale === 'en' ? subscription.plan_name_en : subscription.plan_name_ar)}</strong></div>
        <div class="kv"><span>${esc(bi(locale, 'البداية', 'Start'))}</span><strong>${esc(startAt ? date(startAt, locale) : '—')}</strong></div>
        <div class="kv"><span>${esc(bi(locale, 'الانتهاء', 'Expiry'))}</span><strong>${esc(endAt ? date(endAt, locale) : '—')}</strong></div>
        <div class="kv"><span>${esc(bi(locale, 'الأيام المتبقية', 'Days remaining'))}</span><strong>${esc(daysLeft === null ? '—' : String(Math.max(0, daysLeft)))}</strong></div>
        <div class="kv"><span>${esc(bi(locale, 'المدفوع', 'Paid'))}</span><strong>${esc(money(billing ? billing.paid : subscription.price_amount, subscription.currency))}</strong></div>
        <div class="kv"><span>${esc(bi(locale, 'المتبقي عليك', 'Still owed'))}</span><strong>${esc(money(billing ? billing.owed : 0, subscription.currency))}</strong></div>
        <form method="post" action="/app/subscription/renew"><input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
          <button class="btn btn-primary" type="submit">${esc(bi(locale, 'اطلب تجديد', 'Request a renewal'))}</button>
        </form>
      </div>`
    : '';
  const history = events.length
    ? `<ul class="timeline">${events
        .map((e) => `<li><strong>${esc(eventLabel(locale, e.event))}</strong><time>${esc(dateTime(e.created_at, locale))}${e.to_status ? ` · ${esc(statusLabel(locale, e.to_status))}` : ''}</time></li>`)
        .join('')}</ul>`
    : `<div class="empty">${esc(bi(locale, 'مفيش أحداث.', 'No events.'))}</div>`;
  // The packages table is the only path for the standard plans. A custom or
  // enterprise arrangement is the one case a person has to talk to us about,
  // and the box says exactly that.
  const requestForm = `<form method="post" action="/app/subscription/request" class="panel">
      ${csrfInput(ctx.csrf)}
      <div class="panel-head"><h2>${esc(bi(locale, 'باقة مخصصة أو اتفاق خاص', 'A custom package or a special arrangement'))}</h2></div>
      <p class="muted">${esc(bi(locale, 'الباقات القياسية بتتغير من جدول الباقات فوق على طول. الصندوق ده لحالة واحدة بس: اتفاق مخصص (سعر خاص أو شروط مختلفة) محتاج ترتيب مع مزوّد النظام.', 'The standard packages change straight from the table above. This box is for one case only: a custom arrangement (a special price or different terms) that needs your system provider.'))}</p>
      ${field({
        name: 'requested_plan',
        label: t(locale, 'label.plan'),
        type: 'select',
        value: '',
        options: plans.map((p) => ({ value: p.code, label: `${locale === 'en' ? p.name_en : p.name_ar} — ${money(p.price_monthly, p.currency)}` })),
        locale
      })}
      ${field({ name: 'note', label: t(locale, 'label.note'), type: 'textarea', locale })}
      <div class="form-actions"><button class="btn btn-secondary" type="submit">${esc(bi(locale, 'اطلب اتفاق مخصص', 'Ask for a custom arrangement'))}</button></div>
    </form>`;
  const body = `${terms}${nextPackage}<div class="two-col">
    <div>${subscriptionCard(ctx, { subscription, entitlements })}
      ${packagesPanel(ctx, { subscription, plans })}
      <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'المزايا والحدود', 'Features and limits'))}</h2></div>${ent || `<div class="empty">—</div>`}</div>
    </div>
    <div><div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'تاريخ الاشتراك', 'Subscription history'))}</h2></div>${history}</div>${requestForm}</div>
  </div>`;
  return page(ctx, { title: t(locale, 'nav.subscription'), active: 'subscription', body });
}

function notifications(ctx, { rows, notices = [] }) {
  const locale = ctx.locale;
  // The row says where the notice arrived and whether it has been read, in the
  // merchant's own words. No machine values on an Arabic screen.
  const channelLabel = (channel) =>
    bi(locale, channel === 'email' ? 'بريد إلكتروني' : 'داخل النظام', channel === 'email' ? 'Email' : 'In the app');
  const statusLabel = (status) => {
    if (status === 'read') return bi(locale, 'مقروء', 'Read');
    if (status === 'failed') return bi(locale, 'فشل الإرسال', 'Failed');
    return bi(locale, 'جديد', 'New');
  };
  const list = rows.length
    ? `<ul class="timeline">${rows
        .map(
          (n) =>
            `<li><strong>${esc(n.title)}</strong><br><span class="muted">${esc(n.body)}</span><time>${esc(dateTime(n.created_at, locale))} · ${esc(channelLabel(n.channel))} · ${esc(statusLabel(n.status))}</time></li>`
        )
        .join('')}</ul>`
    : `<div class="empty">${esc(t(locale, 'empty.notifications'))}</div>`;
  // What the ZENO team wrote to this customer, above his own notifications: it
  // is the only part of this page a person sent to him by hand.
  const noticeList = (notices || [])
    .map(
      (notice) => `<li class="notice-item">
        <span class="notice-mark" aria-hidden="true">✉</span>
        <div>
          <strong>${esc(bi(locale, 'من فريق الدعم', 'From the support team'))}</strong>
          <p>${esc(notice.body)}</p>
          <time>${esc(dateTime(notice.created_at, locale))} · ${esc(notice.read_at ? bi(locale, 'اتقري', 'Read') : bi(locale, 'جديد', 'New'))}</time>
        </div>
      </li>`
    )
    .join('');
  const noticesSection = notices && notices.length
    ? `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'رسائل من فريق الدعم', 'Messages from support'))}</h2>
        <span class="badge badge-ok">${esc(String(notices.length))}</span></div>
        <ul class="notice-list">${noticeList}</ul></div>`
    : '';
  const body = `${noticesSection}<div class="panel"><div class="panel-head"><h2>${esc(t(locale, 'nav.notifications'))}</h2></div>${list}</div>`;
  return page(ctx, { title: t(locale, 'nav.notifications'), active: 'notifications', body });
}


/** The shop's customer conversations: who wrote, when, and how many are unread. */
function inboxPage(ctx, { threads = [], unread = 0 }) {
  const locale = ctx.locale;
  const rows = threads.map((thread) => `<a class="inbox-row${thread.unread ? ' is-unread' : ''}" href="/app/inbox/${attr(thread.id)}">
    <span class="inbox-who"><strong>${esc(thread.customer_name)}</strong><span class="muted">${esc(thread.customer_phone || '')}</span></span>
    <span class="inbox-last">${esc(thread.last_message_preview || '')}</span>
    <span class="inbox-meta">${thread.unread ? `<span class="badge badge-warn">${esc(String(thread.unread))}</span>` : ''}<time>${esc(thread.last_message_at ? dateTime(thread.last_message_at, locale) : '')}</time></span>
  </a>`).join('');
  return `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'صندوق الرسائل', 'Inbox'))}</h2>
      <span class="badge ${unread ? 'badge-warn' : 'badge-muted'}">${esc(unread ? `${unread} ${bi(locale, 'غير مقروء', 'unread')}` : bi(locale, 'كله مقروء', 'All read'))}</span>
    </div>
    ${threads.length ? `<div class="inbox-list">${rows}</div>` : `<div class="empty">${esc(bi(locale, 'مفيش رسائل من العملاء لسه. أول ما عميل يكتب، المحادثة هتظهر هنا.', 'No customer messages yet. The first one that arrives shows up here.'))}</div>`}
  </div>`;
}

/** One conversation, with the reply box and the AI button inside it. */
function threadPage(ctx, { thread, draft = '', error = '' }) {
  const locale = ctx.locale;
  const messages = (thread.messages || []).map((message) => `<div class="bubble ${message.direction === 'out' ? 'bubble-out' : 'bubble-in'}">
    <p>${esc(message.body)}</p>
    <time>${esc(dateTime(message.created_at, locale))}${message.author_name ? ` · ${esc(message.author_name)}` : ''}</time>
  </div>`).join('');
  return `<div class="panel">
    <div class="panel-head"><h2>${esc(thread.customer_name)}</h2>
      <a class="btn btn-ghost btn-sm" href="/app/inbox">${esc(bi(locale, 'كل الرسائل', 'All messages'))}</a>
    </div>
    ${thread.customer_phone ? `<p class="muted" dir="ltr">${esc(thread.customer_phone)}</p>` : ''}
    <div class="thread">${messages || `<div class="empty">${esc(bi(locale, 'مفيش رسائل في المحادثة دي.', 'This conversation has no messages.'))}</div>`}</div>
    <form method="post" action="/app/inbox/${attr(thread.id)}/reply" class="form-grid u-4">
      <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
      <div class="span-2">${field({ name: 'body', label: bi(locale, 'ردك', 'Your reply'), type: 'textarea', value: draft, rows: 3, locale })}</div>
      <div class="form-actions span-2">
        <button class="btn btn-primary" type="submit">${esc(bi(locale, 'ابعت الرد', 'Send the reply'))}</button>
        <button class="btn btn-secondary" type="submit" formaction="/app/inbox/${attr(thread.id)}/ai-reply" formnovalidate>${esc(bi(locale, 'اكتب رد بالذكاء الاصطناعي', 'Write a reply with AI'))}</button>
      </div>
    </form>
    ${error ? `<div class="alert alert-danger">${esc(error)}</div>` : ''}
  </div>`;
}

const accountView = require('./account');


/**
 * The permission categories, in the owner's language.
 *
 * These are the `category` values the permissions table itself carries — the same
 * rows the server checks against — so a group shown here is a group that exists,
 * and a category with no label still renders under its own key rather than
 * vanishing. Adding a category to the seed adds a group to this editor.
 */
/**
 * The systems a role belongs to, in the owner's language. The values are the
 * `system` column on roles: store, seller, ship, or null for a role that
 * belongs to no single system (the owner, and the custom roles an owner builds).
 */
const SYSTEM_LABELS = {
  store: { ar: 'نظام المتجر', en: 'Store' },
  seller: { ar: 'نظام البيع', en: 'Selling' },
  ship: { ar: 'نظام الشحن', en: 'Shipping' },
  business: { ar: 'بزنس', en: 'Business' },
  platform: { ar: 'المنصة', en: 'Platform' }
};

const PERMISSION_GROUPS = {
  store: { ar: 'المتجر', en: 'Store' },
  seller: { ar: 'البيع', en: 'Selling' },
  inventory: { ar: 'المخزون', en: 'Inventory' },
  shipping: { ar: 'الشحن والتوصيل', en: 'Shipping' },
  billing: { ar: 'الفواتير والاشتراك', en: 'Billing' },
  workspace: { ar: 'مساحة العمل', en: 'Workspace' },
  control: { ar: 'إدارة المنصة', en: 'Platform control' },
  tenants: { ar: 'الشركات', en: 'Tenants' }
};

function memberPermissions(ctx, { detail, groups, roles, canManage }) {
  const locale = ctx.locale;
  const { member, roleSet, effective, overrides } = detail;
  const isOwner = member.role_key === 'owner';
  const blocks = [];
  for (const [category, rows] of groups) {
    const label = PERMISSION_GROUPS[category] ? (locale === 'en' ? PERMISSION_GROUPS[category].en : PERMISSION_GROUPS[category].ar) : category;
    const items = rows.map((row) => {
      const granted = effective.has(row.key);
      const fromRole = roleSet.has(row.key);
      const changed = overrides.has(row.key) && overrides.get(row.key) !== fromRole;
      const mark = changed ? `<span class="badge ${granted ? 'badge-ok' : 'badge-warn'}">${esc(granted ? bi(locale, 'زيادة شخصية', 'Personal grant') : bi(locale, 'ممنوع شخصياً', 'Personally denied'))}</span>` : '';
      return `<label class="perm-row">
        <input type="checkbox" name="permissions" value="${attr(row.key)}" ${granted ? 'checked' : ''} ${isOwner || !canManage ? 'disabled' : ''}>
        <span><strong>${esc(locale === 'en' ? row.name_en : row.name_ar)}</strong></span>
        ${mark}
      </label>`;
    }).join('');
    blocks.push(`<div class="panel"><div class="panel-head"><h2>${esc(label)}</h2></div>${items}</div>`);
  }

  const roleForm = canManage && !isOwner
    ? `<form method="post" action="/app/users/${attr(member.id)}/role" class="panel">
        ${csrfInput(ctx.csrf)}
        <div class="panel-head"><h2>${esc(bi(locale, 'الدور', 'Role'))}</h2></div>
        <div class="form-grid">
          <label class="field"><span class="field-label">${esc(bi(locale, 'الدور الجديد', 'New role'))}</span>
            <select class="input" name="role_key">
              ${roles.map((r) => `<option value="${attr(r.key)}"${r.key === member.role_key ? ' selected' : ''}>${esc(locale === 'en' ? r.name_en : r.name_ar)}</option>`).join('')}
            </select>
          </label>
        </div>
        <p class="muted">${esc(bi(locale, 'تغيير الدور بيصفّر أي تعديل شخصي على الصلاحيات.', 'Changing the role clears any personal adjustments.'))}</p>
        <div class="form-actions"><button class="btn btn-secondary" type="submit">${esc(bi(locale, 'غيّر الدور', 'Change the role'))}</button></div>
      </form>`
    : '';

  const removeForm = canManage && !isOwner
    ? `<form method="post" action="/app/users/${attr(member.id)}/remove" class="panel">
        ${csrfInput(ctx.csrf)}
        <div class="panel-head"><h2>${esc(bi(locale, 'شيله من الحساب', 'Remove from the account'))}</h2></div>
        <p class="muted">${esc(bi(locale, 'بيتشال وصوله بالكامل. مينفعش تشيل المالك الوحيد.', 'Removes his access completely. The only owner cannot be removed.'))}</p>
        <div class="form-actions"><button class="btn btn-ghost" type="submit">${esc(bi(locale, 'شيل العضو', 'Remove the member'))}</button></div>
      </form>`
    : '';

  const body = `
  <div class="panel">
    <div class="panel-head"><h2>${esc(member.full_name)}</h2>${badge(locale, member.status === 'active' ? 'active' : 'suspended', member.status)}</div>
    <p class="muted">${esc(member.email)} · ${esc(bi(locale, 'الدور', 'Role'))}: ${esc(locale === 'en' ? member.role_name_en : member.role_name_ar)}</p>
    ${isOwner ? `<p class="muted">${esc(bi(locale, 'المالك بيملك كل الصلاحيات دايماً، ومينفعش تتقفل.', 'The owner always holds every permission and cannot be locked out.'))}</p>` : ''}
  </div>
  <form method="post" action="/app/users/${attr(member.id)}/permissions">
    ${csrfInput(ctx.csrf)}
    <div class="two-col"><div>${blocks.slice(0, 3).join('')}</div><div>${blocks.slice(3).join('')}</div></div>
    ${canManage && !isOwner ? `<div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'احفظ الصلاحيات', 'Save permissions'))}</button></div>` : ''}
  </form>
  ${roleForm}${removeForm}
  <p><a class="btn btn-secondary" href="/app/users">${esc(bi(locale, 'رجوع للفريق', 'Back to the team'))}</a></p>`;
  return page(ctx, { title: bi(locale, 'صلاحيات العضو', 'Member permissions'), active: 'users', body });
}


/**
 * Roles: the platform's own, then the ones this owner built. A custom role is a
 * row he owns, so he can rename it, re-cut its permissions or drop it without us.
 */
function rolesPage(ctx, { roles, custom, groups, canManage }) {
  const locale = ctx.locale;
  const groupLabel = (category) => (PERMISSION_GROUPS[category] ? (locale === 'en' ? PERMISSION_GROUPS[category].en : PERMISSION_GROUPS[category].ar) : category);
  const boxes = Array.from(groups.entries())
    .map(([category, rows]) => `<fieldset class="perm-group"><legend>${esc(groupLabel(category))}</legend>${rows
      .map((row) => `<label class="perm-row"><input type="checkbox" name="permissions" value="${attr(row.key)}"><span><strong>${esc(locale === 'en' ? row.name_en : row.name_ar)}</strong></span></label>`)
      .join('')}</fieldset>`)
    .join('');

  const rows = roles.map((role) => {
    const isCustom = !!role.tenant_id;
    const count = require('../services/roles').permissionsOf(role.key).length;
    return `<tr>
      <td><strong>${esc(locale === 'en' ? role.name_en : role.name_ar)}</strong>${role.system ? `<br><span class="muted">${esc(SYSTEM_LABELS[role.system] ? (locale === 'en' ? SYSTEM_LABELS[role.system].en : SYSTEM_LABELS[role.system].ar) : role.system)}</span>` : ''}</td>
      <td>${isCustom ? esc(bi(locale, 'من عندك', 'Yours')) : esc(bi(locale, 'من المنصة', 'From ZENO'))}</td>
      <td>${esc(String(count))}</td>
      <td><a class="btn btn-secondary btn-sm" href="/app/roles/${attr(role.key)}">${esc(isCustom && canManage ? bi(locale, 'عدّل', 'Edit') : bi(locale, 'شوف', 'View'))}</a></td>
    </tr>`;
  }).join('');

  const creator = canManage
    ? `<form method="post" action="/app/roles" class="panel">
        ${csrfInput(ctx.csrf)}
        <div class="panel-head"><h2>${esc(bi(locale, 'دور جديد', 'A new role'))}</h2></div>
        <div class="form-grid">
          ${field({ name: 'name_ar', label: bi(locale, 'اسم الدور', 'Role name'), required: true, locale })}
        </div>
        ${boxes}
        <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'اعمل الدور', 'Create the role'))}</button></div>
      </form>`
    : '';

  const body = `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'الأدوار', 'Roles'))}</h2><span class="muted">${esc(`${custom.length} ${bi(locale, 'دور من عندك', 'of your own')}`)}</span></div>
    <div class="table-wrap"><table class="table"><thead><tr>
      <th>${esc(bi(locale, 'الدور', 'Role'))}</th><th>${esc(bi(locale, 'المصدر', 'Source'))}</th>
      <th>${esc(bi(locale, 'الصلاحيات', 'Permissions'))}</th><th></th>
    </tr></thead><tbody>${rows}</tbody></table></div></div>${creator}`;
  return page(ctx, { title: bi(locale, 'الأدوار والصلاحيات', 'Roles and permissions'), active: 'roles', body });
}


function roleEditor(ctx, { detail, groups, canManage }) {
  const locale = ctx.locale;
  const { role, permissions, system } = detail;
  const granted = new Set(permissions);
  const groupLabel = (category) => (PERMISSION_GROUPS[category] ? (locale === 'en' ? PERMISSION_GROUPS[category].en : PERMISSION_GROUPS[category].ar) : category);
  const editable = canManage && !system;
  const boxes = Array.from(groups.entries())
    .map(([category, rows]) => `<fieldset class="perm-group"><legend>${esc(groupLabel(category))}</legend>${rows
      .map((row) => `<label class="perm-row"><input type="checkbox" name="permissions" value="${attr(row.key)}" ${granted.has(row.key) ? 'checked' : ''} ${editable ? '' : 'disabled'}><span><strong>${esc(locale === 'en' ? row.name_en : row.name_ar)}</strong></span></label>`)
      .join('')}</fieldset>`)
    .join('');

  const body = `<div class="panel"><div class="panel-head"><h2>${esc(locale === 'en' ? role.name_en : role.name_ar)}</h2>${system ? `<span class="badge badge-muted">${esc(bi(locale, 'دور من المنصة', 'Built-in role'))}</span>` : ''}</div>
    ${system ? `<p class="muted">${esc(bi(locale, 'ده دور جاهز من المنصة ومش بيتعدل. لو عايز نسخة تظبطها، اعمل دور جديد بنفس الصلاحيات.', 'This is a built-in role and is not edited. To change it, create your own role with the permissions you want.'))}</p>` : ''}
  </div>
  <form method="post" action="/app/roles/${attr(role.key)}">
    ${csrfInput(ctx.csrf)}
    ${editable ? `<div class="form-grid">${field({ name: 'name_ar', label: bi(locale, 'اسم الدور', 'Role name'), value: role.name_ar, locale })}</div>` : ''}
    <div class="two-col"><div>${boxes}</div></div>
    ${editable ? `<div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'احفظ الدور', 'Save the role'))}</button></div>` : ''}
  </form>
  ${editable ? `<form method="post" action="/app/roles/${attr(role.key)}/remove" class="panel">${csrfInput(ctx.csrf)}
      <div class="panel-head"><h2>${esc(bi(locale, 'امسح الدور', 'Delete the role'))}</h2></div>
      <p class="muted">${esc(bi(locale, 'بيتمسح بس لو مفيش حد عليه.', 'Only removed when nobody holds it.'))}</p>
      <div class="form-actions"><button class="btn btn-ghost" type="submit">${esc(bi(locale, 'امسح', 'Delete'))}</button></div>
    </form>` : ''}
  <p><a class="btn btn-secondary" href="/app/roles">${esc(bi(locale, 'رجوع للأدوار', 'Back to roles'))}</a></p>`;
  return page(ctx, { title: bi(locale, 'الدور', 'Role'), active: 'roles', body });
}

module.exports = {
  rolesPage,
  roleEditor,
  memberPermissions,
  accountHome: (ctx, data) => accountView.accountHome(page, ctx, data),
  clientAccount: (ctx, data) => accountView.clientAccount(page, ctx, data),
  supportPage,
  subscriptionEndedPage,
  noSystemsPage,
  paymentLockPage,
  storeSimplePanel,
  inboxPage,
  threadPage,
  soonPage, nav, page, dashboard, merchantStats, company, aboutSystem, passwordPage, users, subscription, notifications, subscriptionCard };

/**
 * The workspace behind a payment lock: closed until a date, with the reason and
 * the way to settle. Nothing is deleted and nothing is hidden — the merchant
 * sees exactly what happened and until when.
 */
function paymentLockPage(ctx, { tenant, until }) {
  const locale = ctx.locale;
  const body = `
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'مساحة العمل مقفولة مؤقتاً', 'The workspace is locked for now'))}</h2>
      <span class="badge badge-warn">${esc(date(until, locale))}</span></div>
    <p>${esc(bi(locale, `مساحة عمل ${tenant.name} مقفولة لحد ${date(until, locale)}، لوجود مستحقات على الحساب. بياناتك ومتجرك وطلباتك محفوظة زي ما هي، ومفيش حاجة اتمسحت.`, `The ${tenant.name} workspace is closed until ${date(until, locale)} because of an outstanding balance. Your data, shop and orders are kept as they are; nothing was deleted.`))}</p>
    <p class="muted">${esc(bi(locale, 'القفل بيرفع لوحده في التاريخ اللي فوق. لو عايز تسدد قبل كده، ابعت طلب وهنرد عليك.', 'The lock lifts by itself on the date above. If you want to settle sooner, send a request and we will answer.'))}</p>
    <div class="copy-row">
      <form method="post" action="/app/subscription/renew">
        <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
        <button class="btn btn-primary" type="submit">${esc(bi(locale, 'اطلب تسوية الحساب', 'Ask to settle'))}</button>
      </form>
      <a class="btn btn-secondary" href="/app/subscription">${esc(bi(locale, 'شوف الاشتراك', 'See the subscription'))}</a>
    </div>
  </div>`;
  return page(ctx, { title: bi(locale, 'مساحة العمل مقفولة', 'Workspace locked'), active: 'dashboard', body });
}
