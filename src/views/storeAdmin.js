'use strict';
/** ZENO Store administration inside the tenant workspace. */
const L = require('./layout');
const { esc, attr, table, field, badge, money, date, dateTime, statCard, csrfInput, filterBar } = L;
const { t, bi } = require('../core/i18n');
const storeService = require('../services/store');

const ORDER_TONE = { new: 'warn', confirmed: 'info', preparing: 'info', shipped: 'info', delivered: 'ok', cancelled: 'danger' };
const ORDER_LABEL = {
  ar: { new: 'جديد', confirmed: 'مؤكد', preparing: 'قيد التحضير', shipped: 'تم الشحن', delivered: 'تم التسليم', cancelled: 'ملغي' },
  en: { new: 'New', confirmed: 'Confirmed', preparing: 'Preparing', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled' }
};

function orderBadge(locale, status) {
  return `<span class="badge badge-${ORDER_TONE[status] || 'muted'}">${esc((ORDER_LABEL[locale] || ORDER_LABEL.ar)[status] || status)}</span>`;
}

/**
 * An image field the platform can fill in one action: pick a file, it uploads,
 * the preview swaps and the hidden field carries the stored path into the form.
 * Used for the store logo, the store cover and the product's main picture.
 */
function imageUpload({ locale, action, name, value, label, hint, csrf, reload = false }) {
  return `<div class="upload-field field" data-upload data-action="${attr(action)}"${reload ? ' data-reload="1"' : ''}>
    <span class="field-label">${esc(label)}</span>
    <div class="upload-row">
      ${value
        ? `<img class="upload-preview" data-upload-preview src="${attr(value)}" alt="">`
        : `<img class="upload-preview upload-empty" data-upload-preview data-empty="1" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="">`}
      <div class="upload-actions">
        <input type="hidden" name="${attr(name)}" value="${attr(value || '')}" data-upload-value>
        <input type="hidden" value="${attr(csrf)}" data-upload-csrf>
        <label class="file-btn">
          <input type="file" class="file-native" accept="image/png,image/jpeg,image/webp" data-upload-input>
          <span class="file-btn-text">${esc(bi(locale, 'اختر صورة', 'Choose a picture'))}</span>
        </label>
        <span class="file-name" data-upload-name>${esc(bi(locale, 'مفيش ملف مختار', 'No file chosen'))}</span>
        <span class="upload-status" data-upload-status>${esc(hint || '')}</span>
      </div>
    </div>
  </div>`;
}

function overview(ctx, { settings, stats, categories, storeUrl }) {
  const locale = ctx.locale;
  const statsHtml = `<div class="stats">
    ${statCard({ label: bi(locale, 'طلبات جديدة', 'New orders'), value: stats.newOrders, tone: stats.newOrders ? 'warn' : '' })}
    ${statCard({ label: bi(locale, 'إجمالي الطلبات', 'Orders'), value: stats.orders })}
    ${statCard({ label: bi(locale, 'الإيراد', 'Revenue'), value: money(stats.revenue) })}
    ${statCard({ label: bi(locale, 'منتجات معروضة', 'Live products'), value: stats.activeProducts, hint: `${stats.products} ${bi(locale, 'إجمالي', 'total')}` })}
    ${statCard({ label: bi(locale, 'عملاء', 'Customers'), value: stats.customers })}
    ${statCard({ label: bi(locale, 'مخزون منخفض', 'Low stock'), value: stats.lowStock, tone: stats.lowStock ? 'warn' : '' })}
  </div>`;
  const body = `${statsHtml}
  <div class="two-col">
    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'متجرك', 'Your store'))}</h2>
        <a class="btn btn-primary btn-sm" href="/s/${attr(settings.slug)}" target="_blank">${esc(bi(locale, 'افتح المتجر', 'Open the store'))}</a>
      </div>
      <div class="kv"><span>${esc(bi(locale, 'الاسم', 'Name'))}</span><strong>${esc(settings.store_name)}</strong></div>
      <div class="kv"><span>${esc(bi(locale, 'الرابط', 'Address'))}</span><strong class="mono">/s/${esc(settings.slug)}</strong></div>
      <div class="kv"><span>${esc(bi(locale, 'الحالة', 'Status'))}</span><strong>${settings.is_published ? badge(locale, 'active', bi(locale, 'منشور', 'Published')) : badge(locale, 'pending', bi(locale, 'مخفي', 'Hidden'))}</strong></div>
      <div class="kv"><span>${esc(bi(locale, 'الشحن', 'Shipping'))}</span><strong>${esc(money(settings.shipping_fee))}</strong></div>
      <div class="form-actions"><a class="btn btn-secondary btn-sm" href="/app/store/settings">${esc(bi(locale, 'إعدادات المتجر', 'Store settings'))}</a>
        <a class="btn btn-secondary btn-sm" href="/app/store/products/new">${esc(bi(locale, 'منتج جديد', 'New product'))}</a></div>
    </div>
    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'التصنيفات', 'Categories'))}</h2></div>
      ${categories.length ? `<div class="swatch-row">${categories.map((c) => `<span class="swatch">${esc(c.name)}</span>`).join('')}</div>` : `<div class="empty">${esc(bi(locale, 'مفيش تصنيفات.', 'No categories.'))}</div>`}
      <form method="post" action="/app/store/categories" class="save-filter-form u-2">
        ${csrfInput(ctx.csrf)}
        <input type="text" name="name" placeholder="${attr(bi(locale, 'اسم تصنيف جديد', 'New category name'))}" required>
        <button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'إضافة', 'Add'))}</button>
      </form>
    </div>
  </div>`;
  return body;
}

function productsPage(ctx, { rows, meta, categories, filters, saved }) {
  const locale = ctx.locale;
  // The plan's ceiling on this screen, printed where the merchant adds products
  // and pictures. No plan row, no number.
  const quota = require('../services/entitlements');
  const quotaLines = [
    quota.quotaLine(ctx.tenantId, 'products', 'منتج', 'products'),
    quota.quotaLine(ctx.tenantId, 'store_images', 'صورة', 'images')
  ]
    .filter(Boolean)
    .map((line) => (locale === 'en' ? line.en : line.ar));
  const list = table({
    columns: [
      { label: bi(locale, 'المنتج', 'Product') },
      { label: bi(locale, 'التصنيف', 'Category') },
      { label: bi(locale, 'السعر', 'Price') },
      { label: bi(locale, 'المخزون', 'Stock') },
      { label: t(locale, 'label.status') },
      { label: '', align: 'end' }
    ],
    rows: rows.map((p) => [
      `<strong>${esc(p.name)}</strong><br><span class="muted mono">${esc(p.sku || '—')}</span>`,
      esc(p.category_name || '—'),
      esc(money(p.price)),
      p.track_stock ? String(p.stock) : bi(locale, 'غير محدود', 'Unlimited'),
      p.is_active ? badge(locale, 'active') : badge(locale, 'cancelled', bi(locale, 'مخفي', 'Hidden')),
      `<a class="btn btn-secondary btn-sm" href="/app/store/products/${attr(p.id)}">${esc(bi(locale, 'تعديل', 'Edit'))}</a>`
    ]),
    empty: bi(locale, 'مفيش منتجات. ابدأ بإضافة منتج.', 'No products yet. Add the first one.')
  });
  return `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'المنتجات', 'Products'))}</h2><a class="btn btn-primary btn-sm" href="/app/store/products/new">${esc(bi(locale, 'منتج جديد', 'New product'))}</a></div>
    ${quotaLines.length ? `<p class="muted" data-plan-quota>${esc(quotaLines.join(' \u00b7 '))}</p>` : ''}
    ${filterBar({
      locale,
      action: '/app/store/products',
      resource: 'store_products',
      csrf: ctx.csrf,
      filters: { q: filters.q, category: filters.category, status: filters.status },
      saved,
      fields: [
        { name: 'q', type: 'search', label: bi(locale, 'ابحث بالاسم أو الكود', 'Search name or SKU'), value: filters.q },
        {
          name: 'category',
          type: 'select',
          label: bi(locale, 'التصنيف', 'Category'),
          value: filters.category,
          options: [{ value: '', label: bi(locale, 'كل التصنيفات', 'All categories') }, ...categories.map((c) => ({ value: c.id, label: c.name }))]
        },
        {
          name: 'status',
          type: 'select',
          label: t(locale, 'label.status'),
          value: filters.status,
          options: [
            { value: 'all', label: bi(locale, 'الكل', 'All') },
            { value: 'active', label: bi(locale, 'معروض', 'Live') },
            { value: 'inactive', label: bi(locale, 'مخفي', 'Hidden') },
            { value: 'low', label: bi(locale, 'مخزون منخفض', 'Low stock') }
          ]
        }
      ]
    })}
    <span class="muted">${meta.total} ${esc(bi(locale, 'منتج', 'product(s)'))}</span>
    ${list}
  </div>`;
}

/**
 * Returns against the shop's orders.
 *
 * The receiving and the refund happen where the parcel is, on the shipping
 * screen; this page is the shop owner's view of the same documents, so nothing
 * is duplicated and no number is computed twice.
 */
function reportsPage(ctx, { sales, stock, range, summary = '', summaryError = '' }) {
  const locale = ctx.locale;
  const top = table({
    columns: [
      { label: bi(locale, 'المنتج', 'Product') },
      { label: bi(locale, 'اتبيع منه', 'Units sold') },
      { label: bi(locale, 'إيراده', 'Revenue') },
      { label: bi(locale, 'ربحه', 'Profit') }
    ],
    rows: sales.top.map((row) => [esc(row.name), String(row.units), esc(money(row.revenue)), esc(money(row.profit))]),
    empty: bi(locale, 'مفيش مبيعات في الفترة دي.', 'No sales in this period.')
  });
  const low = stock.low.length
    ? `<ul class="list-plain">${stock.low.map((row) => `<li><strong>${esc(row.name)}</strong> — ${row.stock}</li>`).join('')}</ul>`
    : `<p class="muted">${esc(bi(locale, 'مفيش منتج قرب يخلص.', 'Nothing is close to running out.'))}</p>`;
  const rangeQs = `from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`;
  return `<form method="get" action="/app/reports" class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الفترة', 'Period'))}</h2></div>
    <div class="form-grid">
      ${field({ name: 'from', label: bi(locale, 'من', 'From'), type: 'date', value: range.from, locale })}
      ${field({ name: 'to', label: bi(locale, 'إلى', 'To'), type: 'date', value: range.to, locale })}
    </div>
    <div class="form-actions">
      <button class="btn btn-primary" type="submit">${esc(bi(locale, 'اعرض الفترة', 'Show the period'))}</button>
      <a class="btn btn-secondary" href="/app/reports/export.xlsx?${rangeQs}">${esc(bi(locale, 'تنزيل Excel', 'Download Excel'))}</a>
      <a class="btn btn-secondary" href="/app/reports/export.pdf?${rangeQs}">${esc(bi(locale, 'تنزيل PDF', 'Download PDF'))}</a>
      <a class="btn btn-ghost" href="/app/reports/export.csv?${rangeQs}">${esc(bi(locale, 'CSV', 'CSV'))}</a>
    </div>
  </form>
  <div class="stats">
    ${statCard({ label: bi(locale, 'طلبات', 'Orders'), value: sales.orders, tone: 'info' })}
    ${statCard({ label: bi(locale, 'إجمالي المبيعات', 'Sales'), value: money(sales.revenue), tone: 'ok' })}
    ${statCard({ label: bi(locale, 'متوسط الطلب', 'Average order'), value: money(sales.average) })}
    ${statCard({ label: bi(locale, 'الربح', 'Profit'), value: money(sales.profit), tone: sales.profit >= 0 ? 'ok' : 'warn' })}
  </div>
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'المبيعات والربح', 'Sales and profit'))}</h2></div>
    <div class="kv"><span>${esc(bi(locale, 'قيمة البضاعة المبيعة', 'Goods sold'))}</span><strong>${esc(money(sales.goods))}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'تكلفة البضاعة المبيعة', 'Cost of the goods sold'))}</span><strong>${esc(money(sales.cost))}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'الشحن المحصّل', 'Shipping collected'))}</span><strong>${esc(money(sales.shipping))}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'الخصومات', 'Discounts'))}</span><strong>${esc(money(sales.discount))}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'طلبات ملغاة', 'Cancelled orders'))}</span><strong>${sales.cancelled}</strong></div>
    <p class="muted">${esc(bi(locale, 'المبيعات = إجمالي الطلبات غير الملغاة. التكلفة = تكلفة كل سطر مبيع، ولو السطر مالوش تكلفة بناخد تكلفة المنتج. الربح = قيمة البضاعة ناقص التكلفة، والشحن مش منه لأنه مش فلوس المتجر.', 'Sales are the totals of orders that are not cancelled. Cost is the cost recorded on each sold line, or the product cost when the line has none. Profit is goods minus cost; shipping is not in it because it is not the shop\'s money.'))}</p>
    ${top}
  </div>
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'المخزون', 'Stock'))}</h2></div>
    <div class="kv"><span>${esc(bi(locale, 'منتجات معروضة', 'Live products'))}</span><strong>${stock.products}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'وحدات في المخزن', 'Units on the shelf'))}</span><strong>${stock.units}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'قيمة المخزون بالتكلفة', 'Stock value at cost'))}</span><strong>${esc(money(stock.value))}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'حركات مخزون في الفترة', 'Stock movements in the period'))}</span><strong>${stock.movements}</strong></div>
    <h3>${esc(bi(locale, 'قرب يخلص', 'Running out'))}</h3>
    ${low}
  </div>
  <section class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'ملخص مكتوب للفترة', 'A written summary of the period'))}</h2>
      <form method="post" action="/app/reports/summary" class="inline-form">
        <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
        <input type="hidden" name="from" value="${attr(range && range.from ? range.from : '')}">
        <input type="hidden" name="to" value="${attr(range && range.to ? range.to : '')}">
        <button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'اكتب ملخص بالأرقام دي', 'Write a summary of these figures'))}</button>
      </form>
    </div>
    ${summary ? `<div class="code-box" dir="auto">${esc(summary)}</div>` : `<p class="muted">${esc(bi(locale, 'الملخص بيتكتب من أرقام الفترة اللي فوق، مش من أرقام مخترعة.', 'The summary is written from the figures above, never invented ones.'))}</p>`}
    ${summaryError ? `<div class="alert alert-danger">${esc(summaryError)}</div>` : ''}
  </section>`;
}

function returnsPage(ctx, { rows }) {
  const locale = ctx.locale;
  const STATUS = {
    requested: bi(locale, 'اتطلب', 'Requested'),
    in_transit: bi(locale, 'راجع في الطريق', 'On its way back'),
    received: bi(locale, 'اتستلم', 'Received'),
    inspected: bi(locale, 'اتفحص', 'Inspected'),
    refunded: bi(locale, 'اتردّ', 'Refunded'),
    closed: bi(locale, 'مقفول', 'Closed')
  };
  const list = table({
    columns: [
      { label: bi(locale, 'المرتجع', 'Return') },
      { label: bi(locale, 'الطلب', 'Order') },
      { label: bi(locale, 'العميل', 'Customer') },
      { label: t(locale, 'label.status') },
      { label: bi(locale, 'المبلغ المردود', 'Refunded') },
      { label: bi(locale, 'التاريخ', 'Date') },
      { label: '', align: 'end' }
    ],
    rows: rows.map((r) => [
      `<span class="mono" dir="ltr">${esc(r.number)}</span>`,
      `<a href="/app/store/orders/${attr(r.order_id)}">${esc(r.order_number || '—')}</a>`,
      esc(r.customer_name || '—'),
      `<span class="badge badge-${r.status === 'refunded' ? 'ok' : 'info'}">${esc(STATUS[r.status] || r.status)}</span>`,
      r.refund_amount ? esc(money(r.refund_amount)) : esc(bi(locale, 'لسه', 'Not yet')),
      esc(dateTime(r.created_at, locale)),
      `<a class="btn btn-secondary btn-sm" href="/ship/returns?return=${encodeURIComponent(r.id)}">${esc(bi(locale, 'افتح المرتجع', 'Open the return'))}</a>`
    ]),
    empty: bi(locale, 'مفيش مرتجعات. أي مرتجع بيتفتح من صفحة الشحنة اللي رجعت.', 'No returns yet. A return is opened from the shipment that comes back.')
  });
  return `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'المرتجعات', 'Returns'))}</h2><span class="muted">${rows.length}</span></div>
    <p class="muted">${esc(bi(locale, 'الاستلام والرد بيحصلوا على صفحة الشحنة، والمخزون والدرج بيتحركوا من هناك. الصفحة دي بتوريك كل مرتجع على طلبات متجرك وحالته.', 'Receiving and refunding happen on the shipment screen, and stock and cash move from there. This page shows every return on your shop orders and where it stands.'))}</p>
    ${list}
  </div>`;
}

function categoriesPage(ctx, { rows, canManage }) {
  const locale = ctx.locale;
  const categoriesQuota = require('../services/entitlements').quotaLine(ctx.tenantId, 'categories', 'قسم', 'categories');
  const categoriesLine = categoriesQuota ? (locale === 'en' ? categoriesQuota.en : categoriesQuota.ar) : '';
  const list = table({
    columns: [
      { label: bi(locale, 'التصنيف', 'Category') },
      { label: bi(locale, 'المنتجات', 'Products') },
      { label: '', align: 'end' }
    ],
    rows: rows.map((c) => [
      `<strong>${esc(c.name)}</strong>`,
      String(Number(c.product_count) || 0),
      canManage
        ? Number(c.product_count) > 0
          ? `<a class="btn btn-secondary btn-sm" href="/app/store/products?category=${encodeURIComponent(c.id)}">${esc(bi(locale, 'منتجاته', 'Its products'))}</a>`
          : `<form method="post" action="/app/store/categories/${attr(c.id)}/delete" class="inline-form" data-confirm="${attr(bi(locale, 'تحذف التصنيف ده؟', 'Delete this category?'))}">${csrfInput(ctx.csrf)}<button class="btn btn-danger-soft btn-sm" type="submit">${esc(bi(locale, 'حذف', 'Delete'))}</button></form>`
        : ''
    ]),
    empty: bi(locale, 'مفيش تصنيفات لسه. ضيف أول تصنيف من الصندوق اللي فوق.', 'No categories yet. Add the first one above.')
  });
  const form = canManage
    ? `<form method="post" action="/app/categories" class="panel">
        ${csrfInput(ctx.csrf)}
        <div class="panel-head"><h2>${esc(bi(locale, 'تصنيف جديد', 'New category'))}</h2></div>
        <div class="form-grid">
          ${field({ name: 'name', label: bi(locale, 'اسم التصنيف', 'Category name'), value: '', required: true, locale })}
        </div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'أضف التصنيف', 'Add the category'))}</button></div>
      </form>`
    : '';
  return `${form}
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'التصنيفات', 'Categories'))}</h2><span class="muted">${rows.length}</span></div>
    ${categoriesLine ? `<p class="muted" data-plan-quota>${esc(categoriesLine)}</p>` : ''}
    <p class="muted">${esc(bi(locale, 'التصنيف اللي فيه منتجات مش بيتحذف: انقل منتجاته الأول، عشان مفيش منتج يفضل من غير تصنيف من غير ما تعرف.', 'A category that holds products cannot be deleted: move its products first, so nothing loses its category without you knowing.'))}</p>
    ${list}
  </div>`;
}

function customersPage(ctx, { rows, summary, filters }) {
  const locale = ctx.locale;
  const list = table({
    columns: [
      { label: bi(locale, 'العميل', 'Customer') },
      { label: bi(locale, 'الموبايل', 'Phone') },
      { label: bi(locale, 'الطلبات', 'Orders') },
      { label: bi(locale, 'اشترى بقيمة', 'Spent') },
      { label: bi(locale, 'آخر طلب', 'Last order') },
      { label: '', align: 'end' }
    ],
    rows: rows.map((c) => [
      `<strong>${esc(c.full_name || '—')}</strong>${Number(c.live_orders) > 1 ? ` <span class="badge badge-ok">${esc(bi(locale, 'متكرر', 'Repeat'))}</span>` : ''}`,
      `<span dir="ltr" class="mono">${esc(c.phone || '—')}</span>`,
      String(Number(c.live_orders) || 0),
      esc(money(Number(c.live_spent) || 0)),
      c.last_order_at ? esc(dateTime(c.last_order_at, locale)) : esc(bi(locale, 'لسه مطلبش', 'No order yet')),
      c.phone
        ? `<a class="btn btn-secondary btn-sm" href="/app/store/orders?q=${encodeURIComponent(c.phone)}">${esc(bi(locale, 'طلباته', 'His orders'))}</a>`
        : ''
    ]),
    empty: bi(locale, 'مفيش عملاء لسه. أول طلب من المتجر بيعمل ملف لصاحبه.', 'No customers yet. The first store order creates one.')
  });
  return `<div class="stats">
    ${statCard({ label: bi(locale, 'عملاء', 'Customers'), value: summary.total, tone: 'info' })}
    ${statCard({ label: bi(locale, 'عملاء متكررين', 'Repeat customers'), value: summary.repeat, tone: 'ok' })}
    ${statCard({ label: bi(locale, 'إجمالي مشترياتهم', 'Bought in total'), value: money(summary.spent) })}
  </div>
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'العملاء', 'Customers'))}</h2></div>
    ${filterBar({
      locale,
      action: '/app/customers',
      resource: 'store_customers',
      csrf: ctx.csrf,
      filters: { q: filters.q },
      fields: [{ name: 'q', type: 'search', label: bi(locale, 'ابحث بالاسم أو الموبايل', 'Search name or phone'), value: filters.q }]
    })}
    ${list}
  </div>`;
}

function productForm(ctx, { product, categories, error , notice = "" }) {
  const locale = ctx.locale;
  const p = product || {};
  const isEdit = !!product;
  return `<form method="post" action="${isEdit ? `/app/store/products/${attr(p.id)}` : '/app/store/products'}" class="panel">
    ${csrfInput(ctx.csrf)}
    <div class="panel-head"><h2>${esc(isEdit ? bi(locale, 'تعديل منتج', 'Edit product') : bi(locale, 'منتج جديد', 'New product'))}</h2></div>
    ${error ? `<div class="alert alert-danger">${esc(error)}</div>` : ''}
    <div class="form-grid">
      ${notice ? `<div class="alert alert-info">${esc(notice)}</div>` : ''}
      ${field({ name: 'name', label: bi(locale, 'اسم المنتج', 'Product name'), value: p.name || '', required: true, locale })}
      ${field({
        name: 'category_id',
        label: bi(locale, 'التصنيف', 'Category'),
        type: 'select',
        value: p.category_id || '',
        options: [{ value: '', label: bi(locale, 'بدون تصنيف', 'No category') }, ...categories.map((c) => ({ value: c.id, label: c.name }))],
        locale
      })}
      ${field({ name: 'price', label: bi(locale, 'سعر البيع', 'Price'), type: 'number', value: p.price ?? '', required: true, locale })}
      ${field({ name: 'compare_price', label: bi(locale, 'السعر قبل الخصم (اختياري)', 'Compare-at price (optional)'), type: 'number', value: p.compare_price ?? '', locale })}
      ${field({ name: 'cost', label: bi(locale, 'سعر التكلفة', 'Cost price'), type: 'number', value: p.cost ?? '', required: true, hint: bi(locale, 'إجباري — من غيره مفيش ربح صادق.', 'Required — without it the profit figure is not honest.'), locale })}
      ${field({ name: 'stock', label: bi(locale, 'المخزون', 'Stock'), type: 'number', value: p.stock ?? 0, locale })}
      ${field({ name: 'sku', label: 'SKU', value: p.sku || '', locale })}
      ${field({ name: 'barcode', label: bi(locale, 'الباركود', 'Barcode'), value: p.barcode || '', locale })}
      ${field({ name: 'weight_g', label: bi(locale, 'الوزن (جرام)', 'Weight (g)'), type: 'number', value: p.weight_g ?? '', locale })}
      ${imageUpload({
        locale,
        action: '/app/store/upload?kind=product',
        name: 'image_url',
        value: p.image_url || '',
        label: bi(locale, 'الصورة الأساسية', 'Main picture'),
        hint: bi(locale, 'PNG أو JPG حتى 6 ميجا.', 'PNG or JPG up to 6 MB.'),
        csrf: ctx.csrf
      })}
      ${field({
        name: 'is_active',
        label: t(locale, 'label.status'),
        type: 'select',
        value: String(p.is_active === undefined ? 1 : p.is_active),
        options: [
          { value: '1', label: bi(locale, 'معروض', 'Live') },
          { value: '0', label: bi(locale, 'مخفي', 'Hidden') }
        ],
        locale
      })}
      ${field({
        name: 'track_stock',
        label: bi(locale, 'تتبع المخزون', 'Track stock'),
        type: 'select',
        value: String(p.track_stock === undefined ? 1 : p.track_stock),
        options: [
          { value: '1', label: bi(locale, 'نعم', 'Yes') },
          { value: '0', label: bi(locale, 'لا (غير محدود)', 'No (unlimited)') }
        ],
        locale
      })}
      <div class="span-2">${field({ name: 'description', label: bi(locale, 'الوصف', 'Description'), type: 'textarea', value: p.description || '', rows: 4, locale })}</div>
      <div class="span-2 form-actions">
        <button class="btn btn-secondary btn-sm" type="submit" formaction="/app/store/products/ai-description" formmethod="post" formnovalidate>${esc(bi(locale, 'اكتب الوصف بالذكاء الاصطناعي', 'Write the description with AI'))}</button>
        <span class="muted">${esc(bi(locale, 'بيستخدم اسم المنتج اللي كتبته فوق. راجع الناتج قبل الحفظ.', 'It uses the product name above. Read what it writes before saving.'))}</span>
      </div>
      ${isEdit ? `<div class="span-2">
        <span class="field-label">${esc(bi(locale, 'صور إضافية', 'More pictures'))}</span>
        <div class="gallery-grid">
          ${(p.images || []).length
            ? p.images.map((img) => `<div class="gallery-item">
                <img src="${attr(img.url)}" alt="">
                <button class="btn btn-ghost btn-sm" type="submit" formmethod="post" formaction="/app/store/products/${attr(p.id)}/images/${attr(img.id)}/delete" formnovalidate data-confirm="${attr(bi(locale, 'تشيل الصورة دي؟', 'Remove this picture?'))}">${esc(bi(locale, 'حذف', 'Remove'))}</button>
              </div>`).join('')
            : `<span class="muted">${esc(bi(locale, 'مفيش صور إضافية.', 'No extra pictures yet.'))}</span>`}
        </div>
        <div class="upload-field field u-3" data-upload data-action="/app/store/products/${attr(p.id)}/images" data-reload="1">
          <div class="upload-actions">
            <input type="hidden" value="${attr(ctx.csrf)}" data-upload-csrf>
            <label class="file-btn">
              <input type="file" class="file-native" accept="image/png,image/jpeg,image/webp" data-upload-input>
              <span class="file-btn-text">${esc(bi(locale, 'أضف صورة', 'Add a picture'))}</span>
            </label>
            <span class="file-name" data-upload-name>${esc(bi(locale, 'مفيش ملف مختار', 'No file chosen'))}</span>
            <span class="upload-status" data-upload-status>${esc(bi(locale, 'الصورة بتتحفظ على المنتج على طول.', 'The picture is saved to the product straight away.'))}</span>
          </div>
        </div>
      </div>` : ''}
      ${field({ name: 'seo_title', label: bi(locale, 'عنوان SEO', 'SEO title'), value: p.seo_title || '', locale })}
      ${field({ name: 'seo_description', label: bi(locale, 'وصف SEO', 'SEO description'), value: p.seo_description || '', locale })}
    </div>
    <div class="form-actions">
      <button class="btn btn-primary" type="submit">${esc(t(locale, 'btn.save'))}</button>
      <a class="btn btn-ghost" href="/app/store/products">${esc(t(locale, 'btn.cancel'))}</a>
      ${isEdit ? `<button class="btn btn-danger-soft btn-sm" type="submit" formmethod="post" formaction="/app/store/products/${attr(p.id)}/delete" formnovalidate data-confirm="${attr(bi(locale, 'حذف المنتج نهائياً؟', 'Delete this product?'))}">${esc(bi(locale, 'حذف', 'Delete'))}</button>` : ''}
    </div>
  </form>`;
}

function ordersPage(ctx, { rows, meta, filters, saved }) {
  const locale = ctx.locale;
  // One compact line per order: the number, the status chip and what was
  // ordered. Everything else opens in place under it, because a list of orders
  // is scanned for two things and read for the rest only once.
  const whatWasOrdered = (order) => {
    const items = Array.isArray(order.items) ? order.items : [];
    if (!items.length) return esc(bi(locale, 'بدون منتجات', 'No products'));
    const first = items[0];
    const firstLine = `${esc(first.name)}${Number(first.quantity) > 1 ? ` × ${Number(first.quantity)}` : ''}`;
    const rest = items.length - 1;
    return rest > 0 ? `${firstLine} <span class="muted">+ ${rest} ${esc(bi(locale, 'منتج كمان', 'more'))}</span>` : firstLine;
  };
  const list = rows.length
    ? `<div class="order-list">${rows
        .map(
          (o) => `<details class="order-item">
        <summary>
          <span class="mono order-num">${esc(o.number)}</span>
          ${orderBadge(locale, o.status)}
          ${o.channel === 'counter' ? `<span class="badge badge-info">${esc(bi(locale, 'كاشير', 'Counter'))}</span>` : ''}
          <span class="order-what">${whatWasOrdered(o)}</span>
          <span class="order-toggle"><span class="when-closed">${esc(bi(locale, 'عرض مزيد', 'Show more'))}</span><span class="when-open">${esc(bi(locale, 'عرض أقل', 'Show less'))}</span></span>
        </summary>
        <div class="order-more">
          <div class="detail"><span>${esc(bi(locale, 'العميل', 'Customer'))}</span><strong>${esc(o.customer_name)}</strong><br><span class="muted mono">${esc(o.phone)}</span></div>
          ${o.address ? `<div class="detail"><span>${esc(bi(locale, 'العنوان', 'Address'))}</span><strong>${esc(o.address)}</strong></div>` : ''}
          <div class="detail"><span>${esc(bi(locale, 'الإجمالي', 'Total'))}</span><strong>${esc(money(o.total))}</strong>${o.discount ? `<br><span class="muted">${esc(bi(locale, 'خصم', 'Discount'))} -${esc(money(o.discount))}</span>` : ''}</div>
          <div class="detail"><span>${esc(bi(locale, 'الدفع', 'Payment'))}</span><strong>${esc(o.payment_method === 'manual_transfer' ? bi(locale, 'تحويل بنكي', 'Bank transfer') : bi(locale, 'عند الاستلام', 'Cash on delivery'))}</strong></div>
          <div class="detail"><span>${esc(bi(locale, 'التاريخ', 'Date'))}</span><strong>${esc(dateTime(o.created_at, locale))}</strong></div>
          <ul class="order-lines">${(o.items || []).map((i) => `<li>${esc(i.name)} × ${Number(i.quantity)}</li>`).join('')}</ul>
          <a class="btn btn-secondary btn-sm" href="/app/store/orders/${attr(o.id)}">${esc(t(locale, 'btn.view'))}</a>
        </div>
      </details>`
        )
        .join('')}</div>`
    : `<div class="empty">${esc(bi(locale, 'مفيش طلبات لسه.', 'No orders yet.'))}</div>`;
  return `<div class="panel">
    ${filterBar({
      locale,
      action: '/app/store/orders',
      resource: 'store_orders',
      csrf: ctx.csrf,
      filters: { status: filters.status, q: filters.q, from: filters.from, to: filters.to },
      saved,
      fields: [
        { name: 'q', type: 'search', label: bi(locale, 'رقم الطلب أو العميل', 'Order number or customer'), value: filters.q },
        {
          name: 'status',
          type: 'select',
          label: t(locale, 'label.status'),
          value: filters.status,
          options: [
            { value: 'all', label: bi(locale, 'الكل', 'All') },
            ...['new', 'confirmed', 'preparing', 'shipped', 'delivered', 'cancelled'].map((s) => ({ value: s, label: (ORDER_LABEL[locale] || ORDER_LABEL.ar)[s] }))
          ]
        },
        { name: 'from', type: 'date', label: bi(locale, 'من', 'From'), value: filters.from },
        { name: 'to', type: 'date', label: bi(locale, 'إلى', 'To'), value: filters.to }
      ]
    })}
    <span class="muted">${meta.total} ${esc(bi(locale, 'طلب', 'order(s)'))}</span>
    ${list}
  </div>`;
}

function orderDetail(ctx, { order, shipments = [], carriers = [], handoffs = [], shipCompanies = [] }) {
  const locale = ctx.locale;
  const items = table({
    columns: [{ label: bi(locale, 'المنتج', 'Product') }, { label: bi(locale, 'السعر', 'Price') }, { label: bi(locale, 'الكمية', 'Qty') }, { label: bi(locale, 'الإجمالي', 'Total') }],
    rows: order.items.map((i) => [esc(i.name), esc(money(i.unit_price)), String(i.quantity), esc(money(i.line_total))]),
    empty: '—'
  });

  // Only the moves the lifecycle allows are offered: a button that the server
  // would refuse is not a button worth showing.
  const next = Array.isArray(order.next_statuses) ? order.next_statuses : [];
  const actions = next.length
    ? `<form method="post" action="/app/store/orders/${attr(order.id)}/status" class="panel">
        ${csrfInput(ctx.csrf)}
        <div class="panel-head"><h2>${esc(bi(locale, 'الخطوة التالية', 'Next step'))}</h2>
          <span class="muted">${esc(bi(locale, 'كل نقلة بتتسجل باسم اللي عملها ووقتها.', 'Every move records who made it and when.'))}</span></div>
        <div class="field"><span class="field-label">${esc(t(locale, 'label.note'))}</span>
          <input type="text" name="note" placeholder="${attr(bi(locale, 'ملاحظة اختيارية', 'Optional note'))}"></div>
        <div class="form-actions">
          ${next.map((status) => `<button class="btn ${status === 'cancelled' ? 'btn-danger' : 'btn-primary'}" type="submit" name="status" value="${attr(status)}">${esc((ORDER_LABEL[locale] || ORDER_LABEL.ar)[status] || status)}</button>`).join('')}
        </div>
        <p class="muted">${esc(bi(locale, 'إلغاء الطلب بيرجّع الكميات للمخزون تلقائيًا.', 'Cancelling an order returns its quantities to stock automatically.'))}</p>
      </form>`
    : `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'الخطوة التالية', 'Next step'))}</h2></div>
        <p class="muted">${esc(bi(locale, 'الطلب وصل لآخر حالة. لو اترفض عند التسليم بيتعمل مرتجع مستقل.', 'This order is at its final state. A refusal at delivery becomes its own return document.'))}</p></div>`;

  const history = order.history && order.history.length
    ? `<ul class="timeline timeline-log">${order.history
        .map(
          (h) => `<li>
            <strong>${esc((ORDER_LABEL[locale] || ORDER_LABEL.ar)[h.to_status] || h.to_status)}</strong>
            <span class="muted">${esc(bi(locale, 'من', 'from'))} ${esc((ORDER_LABEL[locale] || ORDER_LABEL.ar)[h.from_status] || h.from_status)}</span>
            ${h.note ? `<br><span class="muted">${esc(h.note)}</span>` : ''}
            <time>${esc(dateTime(h.created_at, locale))}${h.actor_name ? ` · ${esc(h.actor_name)}` : ''}</time>
          </li>`
        )
        .join('')}</ul>`
    : `<div class="empty">${esc(bi(locale, 'مفيش حركة على الطلب لسه.', 'No moves on this order yet.'))}</div>`;

  const connectedCarriers = (carriers || []).filter((c) => c && c.status === 'connected' && c.has_key && !c.last_error);
  const carriersNeedingAttention = (carriers || []).filter((c) => c && c.has_key && (c.status === 'error' || c.last_error || c.status !== 'connected'));
  const SHIP_LABEL = {
    ar: { pending: 'لم يبدأ التوصيل', out_for_delivery: 'قيد التوصيل', delivered: 'تم التسليم', refused: 'تم الرفض', postponed: 'مؤجل' },
    en: { pending: 'Delivery not started', out_for_delivery: 'Out for delivery', delivered: 'Delivered', refused: 'Refused', postponed: 'Postponed' }
  };
  const shipLabel = (status) => (SHIP_LABEL[locale] || SHIP_LABEL.ar)[status] || status;
  const openShipment = shipments.find((row) => row.status === 'pending' || row.status === 'out_for_delivery');
  const canCreate = !openShipment && (order.status === 'preparing' || order.status === 'shipped');

  // ── شركة الشحن: handing the parcel to a company that runs its own system ──
  // The parcel is the merchant's, and it stays his until the company takes it.
  // The screen says exactly which of the two is true at this moment.
  const openHandoff = handoffs.find((row) => row.status === 'sent' || row.status === 'receiving' || row.status === 'received');
  const handoffLines = handoffs
    .map((row) => {
      const tone = row.status === 'received' ? 'ok' : row.status === 'rejected' ? 'danger' : 'info';
      return `<li>
        <span class="badge badge-${tone}">${esc(require('../services/shipHandoff').label(row.status, locale))}</span>
        <strong>${esc(row.ship_tenant_name || '')}</strong>
        <span class="muted"> · ${esc(dateTime(row.sent_at, locale))}</span>
        ${row.received_tracking ? `<br><span class="mono muted" dir="ltr">${esc(row.received_tracking)}</span>` : ''}
        ${row.reason ? `<br><span class="field-error">${esc(row.reason)}</span>` : ''}
      </li>`;
    })
    .join('');
  const canHandOff = !openHandoff && (order.status === 'preparing' || order.status === 'shipped');
  const handoffPanel = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'شركة شحن', 'A shipping company'))}</h2>
      <span class="muted">${esc(bi(locale, 'سلّم الشحنة لشركة شحن عندها ZENO، وهتظهر عندها في الوارد.', 'Hand the parcel to a shipping company on ZENO and it lands in their incoming list.'))}</span></div>
    ${handoffs.length ? `<ul class="timeline timeline-log">${handoffLines}</ul>` : ''}
    ${!shipCompanies.length
      ? `<p class="muted">${esc(bi(locale, 'مفيش شركة شحن على المنصة لسه.', 'No shipping company is on the platform yet.'))}</p>`
      : canHandOff
        ? `<form method="post" action="/app/store/orders/${attr(order.id)}/handoff" class="form-grid">
            ${csrfInput(ctx.csrf)}
            ${field({
              name: 'ship_tenant_id',
              label: bi(locale, 'شركة الشحن', 'Shipping company'),
              type: 'select',
              value: openHandoff ? openHandoff.ship_tenant_id : shipCompanies[0].id,
              options: shipCompanies.map((company) => ({ value: company.id, label: company.name })),
              hint: bi(locale, 'الشركة بتستلم الشحنة في نظامها، وبوليصتها هي اللي بتمشي مع المندوب.', "The company receives it in its own system, and its waybill is what the courier carries."),
              locale
            })}
            <div class="span-2"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'سلّمها للشركة', 'Hand it to the company'))}</button></div>
          </form>`
        : openHandoff
          ? `<p class="muted">${esc(bi(locale, 'الشحنة عند شركة الشحن بالفعل.', 'The parcel is already with the shipping company.'))}</p>`
          : `<p class="muted">${esc(bi(locale, 'جهّز الطلب الأول عشان تسلّمه لشركة الشحن.', 'Move the order to preparing before handing it off.'))}</p>`}
  </div>`;

  const shipmentPanel = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الشحنة', 'Shipment'))}</h2>
      <span class="muted">${esc(bi(locale, 'حالة الشحنة هي حالة الطلب — مفيش حقيقتين.', 'The shipment status is the order status — one truth.'))}</span></div>
    ${shipments.length
      ? `<ul class="timeline timeline-log">${shipments
          .map(
            (row) => `<li>
              <strong>${esc(shipLabel(row.status))}</strong>
              ${row.carrier_name ? `<span class="muted"> · ${esc(row.carrier_name)}</span>` : ''}
              ${row.tracking_number ? `<br><span class="mono muted">${esc(row.tracking_number)}</span>` : ''}
              <br><span class="muted">${esc(bi(locale, 'تكلفة', 'Cost'))} ${esc(money(row.cost))} · ${esc(bi(locale, 'تحصيل', 'COD'))} ${esc(money(row.cod_amount))}</span>
              <time>${esc(dateTime(row.updated_at, locale))}</time>
              ${row.status === 'pending' || row.status === 'out_for_delivery'
                ? `<form method="post" action="/ship/shipments/${attr(row.id)}/status" class="form-actions">
                    ${csrfInput(ctx.csrf)}
                    <input type="text" name="note" placeholder="${attr(bi(locale, 'ملاحظة اختيارية', 'Optional note'))}">
                    ${row.status === 'pending' ? `<button class="btn btn-secondary btn-sm" type="submit" name="status" value="out_for_delivery">${esc(bi(locale, 'خرج للتوصيل', 'Out for delivery'))}</button>` : ''}
                    <button class="btn btn-primary btn-sm" type="submit" name="status" value="delivered">${esc(bi(locale, 'تم التسليم', 'Delivered'))}</button>
                    <button class="btn btn-danger btn-sm" type="submit" name="status" value="refused">${esc(bi(locale, 'رفض', 'Refused'))}</button>
                    <button class="btn btn-ghost btn-sm" type="submit" name="status" value="postponed">${esc(bi(locale, 'تأجيل', 'Postpone'))}</button>
                  </form>`
                : ''}
            </li>`
          )
          .join('')}</ul>`
      : `<p class="muted">${esc(bi(locale, 'مفيش شحنة للطلب ده لسه.', 'No shipment for this order yet.'))}</p>`}
    ${canCreate && connectedCarriers.length
      ? `<form method="post" action="/app/store/orders/${attr(order.id)}/shipment" class="form-grid u-3">
          ${csrfInput(ctx.csrf)}
          ${field({
            name: 'carrier',
            label: bi(locale, 'الشحنة تتعمل عند', 'Create the parcel with'),
            type: 'select',
            value: connectedCarriers[0].carrier,
            options: connectedCarriers.map((c) => ({ value: c.carrier, label: c.name || c.carrier })),
            hint: bi(locale, 'الشركة بتديك رقم البوليصة بنفسها، مفيش حاجة تتكتب بإيدك.', 'The carrier issues the waybill itself; nothing is typed by hand.'),
            locale
          })}
          <div class="span-2"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'أنشئ الشحنة عند الشركة', 'Create the parcel at the carrier'))}</button></div>
        </form>
        <p class="muted">${esc(bi(locale, 'أو سجّل شحنة بإيدك من غير شركة:', 'Or record a shipment by hand, without a carrier:'))}</p>`
      : ''}
    ${canCreate && !connectedCarriers.length && carriersNeedingAttention.length
      ? `<p class="alert alert-danger">${esc(
        bi(
          locale,
          `ربط ${carriersNeedingAttention.map((c) => c.name || c.carrier).join(' و ')} محتاج مراجعة الأول — افتح إعدادات المتجر واختبر المفتاح.`,
          `The ${carriersNeedingAttention.map((c) => c.name || c.carrier).join(' and ')} connection needs attention first — open the store settings and test the key.`
        )
      )} <a class="btn btn-secondary btn-sm" href="/app/store/settings#carriers">${esc(bi(locale, 'إعدادات الشحن', 'Carrier settings'))}</a></p>`
      : ''}
    ${canCreate
      ? `<form method="post" action="/ship/shipments" class="form-grid u-3">
          ${csrfInput(ctx.csrf)}
          <input type="hidden" name="order_id" value="${attr(order.id)}">
          ${field({ name: 'carrier_name', label: bi(locale, 'شركة الشحن', 'Carrier'), value: '', locale })}
          ${field({ name: 'tracking_number', label: bi(locale, 'رقم التتبع / البوليصة', 'Tracking / waybill'), value: '', locale })}
          ${field({ name: 'cost', label: bi(locale, 'تكلفة الشحن', 'Shipping cost'), type: 'number', value: order.shipping_fee, locale })}
          ${field({ name: 'cod_amount', label: bi(locale, 'تحصيل عند الاستلام', 'Cash on delivery'), type: 'number', value: order.total, locale })}
          <div class="span-2"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'أنشئ الشحنة', 'Create the shipment'))}</button></div>
        </form>`
      : order.status === 'new' || order.status === 'confirmed'
        ? `<p class="muted">${esc(bi(locale, 'جهّز الطلب الأول عشان تقدر تعمل شحنة.', 'Move the order to preparing before creating a shipment.'))}</p>`
        : ''}
  </div>`;

  return `<div class="two-col">
    <div>
      <div class="panel">
        <div class="panel-head"><h2>${esc(order.number)}</h2>${orderBadge(locale, order.status)}</div>
        <div class="detail-grid">
          <div class="detail"><span>${esc(bi(locale, 'العميل', 'Customer'))}</span><strong>${esc(order.customer_name)}</strong></div>
          <div class="detail"><span>${esc(bi(locale, 'الموبايل', 'Phone'))}</span><strong class="mono">${esc(order.phone)}</strong></div>
          <div class="detail"><span>${esc(bi(locale, 'المدينة', 'City'))}</span><strong>${esc(order.city || '—')}</strong></div>
          <div class="detail"><span>${esc(bi(locale, 'العنوان', 'Address'))}</span><strong>${esc(order.address)}</strong></div>
          <div class="detail"><span>${esc(bi(locale, 'الدفع', 'Payment'))}</span><strong>${esc(bi(locale, 'عند الاستلام', 'Cash on delivery'))}</strong></div>
          <div class="detail"><span>${esc(bi(locale, 'التاريخ', 'Date'))}</span><strong>${esc(dateTime(order.created_at, locale))}</strong></div>
        </div>
        <div class="u-3">${items}</div>
        <div class="kv"><span>${esc(bi(locale, 'الشحن', 'Shipping'))}</span><strong>${esc(money(order.shipping_fee))}</strong></div>
        <div class="kv"><span>${esc(bi(locale, 'الخصم', 'Discount'))}</span><strong>${esc(money(order.discount))}</strong></div>
        <div class="kv"><span>${esc(bi(locale, 'الإجمالي', 'Total'))}</span><strong>${esc(money(order.total))}</strong></div>
        <div class="form-actions">
          <a class="btn btn-secondary btn-sm" href="/app/store/orders/${attr(order.id)}/print" target="_blank">${esc(bi(locale, 'طباعة A4', 'Print A4'))}</a>
          <a class="btn btn-secondary btn-sm" href="/app/store/orders/${attr(order.id)}/receipt" target="_blank">${esc(bi(locale, 'طباعة 80mm', 'Print 80mm'))}</a>
        </div>
      </div>
      ${shipmentPanel}
      ${handoffPanel}
      ${actions}
    </div>
    <div>
      <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'سجل الحالات', 'Status history'))}</h2></div>${history}</div>
    </div>
  </div>`;
}

function couponsPage(ctx, { rows }) {
  const locale = ctx.locale;
  const list = table({
    columns: [
      { label: bi(locale, 'الكود', 'Code') },
      { label: bi(locale, 'القيمة', 'Value') },
      { label: bi(locale, 'الحد الأدنى', 'Min total') },
      { label: bi(locale, 'الاستخدام', 'Used') },
      { label: t(locale, 'label.status') },
      { label: '', align: 'end' }
    ],
    rows: rows.map((c) => [
      `<span class="mono">${esc(c.code)}</span>`,
      c.kind === 'percent' ? `${c.value}%` : money(c.value),
      esc(money(c.min_total)),
      `${c.used_count}${c.usage_limit ? ` / ${c.usage_limit}` : ''}`,
      c.is_active ? badge(locale, 'active') : badge(locale, 'cancelled', bi(locale, 'موقوف', 'Off')),
      `<form method="post" action="/app/store/coupons/${attr(c.id)}/toggle" class="inline-form">${csrfInput(ctx.csrf)}<input type="hidden" name="is_active" value="${c.is_active ? 'false' : 'true'}"><button class="btn btn-ghost btn-sm" type="submit">${esc(c.is_active ? bi(locale, 'إيقاف', 'Disable') : bi(locale, 'تفعيل', 'Enable'))}</button></form>`
    ]),
    empty: bi(locale, 'مفيش كوبونات.', 'No coupons.')
  });
  return `<div class="two-col">
    <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'الكوبونات', 'Coupons'))}</h2></div>${list}</div>
    <form method="post" action="/app/store/coupons" class="panel">
      ${csrfInput(ctx.csrf)}
      <div class="panel-head"><h2>${esc(bi(locale, 'كوبون جديد', 'New coupon'))}</h2></div>
      ${field({ name: 'code', label: bi(locale, 'الكود', 'Code'), required: true, locale })}
      ${field({
        name: 'kind',
        label: bi(locale, 'النوع', 'Type'),
        type: 'select',
        value: 'percent',
        options: [
          { value: 'percent', label: bi(locale, 'نسبة %', 'Percentage') },
          { value: 'fixed', label: bi(locale, 'مبلغ ثابت', 'Fixed amount') }
        ],
        locale
      })}
      ${field({ name: 'value', label: bi(locale, 'القيمة', 'Value'), type: 'number', required: true, locale })}
      ${field({ name: 'min_total', label: bi(locale, 'أقل قيمة للطلب', 'Minimum order'), type: 'number', value: 0, locale })}
      ${field({ name: 'usage_limit', label: bi(locale, 'حد الاستخدام', 'Usage limit'), type: 'number', locale })}
      ${field({ name: 'expires_at', label: bi(locale, 'ينتهي في', 'Expires'), type: 'date', locale })}
      <button class="btn btn-primary" type="submit">${esc(t(locale, 'btn.save'))}</button>
    </form>
  </div>`;
}

function settingsPage(ctx, { settings, identity, featuredRows = [], search = [], pq = '', error, previewProduct = null, carriers = [] }) {
  const locale = ctx.locale;
  const s = settings;
  const id = identity || storeService.identityOf(settings, {});
  const head = (ar, en, noteAr, noteEn) =>
    `<div class="form-section">${esc(bi(locale, ar, en))}<span>${esc(bi(locale, noteAr, noteEn))}</span></div>`;
  return `<form method="post" action="/app/store/settings" class="panel">
    ${csrfInput(ctx.csrf)}
    <div class="panel-head"><h2>${esc(bi(locale, 'إعدادات المتجر', 'Store settings'))}</h2><a class="btn btn-secondary btn-sm" href="/s/${attr(s.slug)}" target="_blank">${esc(bi(locale, 'معاينة', 'Preview'))}</a></div>
    ${error ? `<div class="alert alert-danger">${esc(error)}</div>` : ''}
    <div class="form-grid">
      ${head('هوية المتجر', 'Store identity', 'الاسم والرابط والجملة القصيرة اللي العميل يشوفها.', 'The name, address and short line a customer sees.')}
      ${field({ name: 'store_name', label: bi(locale, 'اسم المتجر', 'Store name'), value: s.store_name, required: true, locale })}
      ${field({ name: 'slug', label: bi(locale, 'رابط المتجر', 'Store address'), value: s.slug, hintHtml: ltr('/s/' + s.slug), locale })}
      ${field({ name: 'tagline', label: bi(locale, 'جملة قصيرة', 'Tagline'), value: s.tagline || '', locale })}
      <div class="span-2">${field({
        name: 'about',
        label: bi(locale, 'عن المتجر', 'About'),
        type: 'textarea',
        value: s.about || '',
        hint: bi(locale, 'بيظهر في قسم «عن المتجر» في الصفحة الرئيسية. لو القسم مقفول، شغّله من «أقسام الصفحة الرئيسية» تحت.', 'Shown in the About block on your home page. If that block is off, switch it on in “Home page blocks” below.'),
        locale
      })}</div>

      ${head('الشعار والغلاف', 'Logo and cover', 'صورتك أنت، مش صور جاهزة.', 'Your own artwork, not stock images.')}
      ${imageUpload({
        locale,
        action: '/app/store/upload?kind=logo',
        name: 'logo_url',
        value: s.logo_url || '',
        label: bi(locale, 'شعار المتجر', 'Store logo'),
        hint: bi(locale, 'PNG أو JPG. يظهر في هيدر المتجر فورًا.', 'PNG or JPG. Appears in the store header at once.'),
        csrf: ctx.csrf
      })}
      ${imageUpload({
        locale,
        action: '/app/store/upload?kind=cover',
        name: 'cover_url',
        value: s.cover_url || '',
        label: bi(locale, 'صورة غلاف المتجر', 'Store cover'),
        hint: bi(locale, 'تظهر خلف عنوان المتجر في أعلى الصفحة.', 'Shown behind the store title at the top of the page.'),
        csrf: ctx.csrf
      })}

      ${head('ألوان المتجر', 'Store colours', 'اللونين دول بيلوّنوا متجرك عند العميل ولوحة تحكمك إنت كمان.', 'These two repaint your shop for customers and your own dashboard too.')}
      <div class="span-2">
        <div class="colour-preview" role="img" aria-label="${attr(bi(locale, 'معاينة ألوان المتجر', 'Store colour preview'))}">
          <span class="cp-head">${esc(bi(locale, 'هيدر المتجر', 'Store header'))}</span>
          <span class="cp-btn">${esc(bi(locale, 'أزرار المتجر', 'Store buttons'))}</span>
          <span class="cp-body">${esc(bi(locale, 'صفحة المتجر', 'Store page'))}</span>
        </div>
      </div>
      ${field({ name: 'theme_primary', label: bi(locale, 'لون المتجر الأساسي', 'Store primary colour'), value: s.theme_primary, type: 'color', locale })}
      ${field({ name: 'theme_accent', label: bi(locale, 'لون التمييز', 'Accent colour'), value: s.theme_accent, type: 'color', locale })}

      ${head('التواصل', 'Contact', 'الأرقام والبيانات اللي بتظهر للعميل.', 'The details shown to your customers.')}
      ${field({ name: 'contact_phone', label: bi(locale, 'تليفون', 'Phone'), value: s.contact_phone || '', locale })}
      ${field({ name: 'contact_email', label: bi(locale, 'بريد', 'Email'), value: s.contact_email || '', locale })}
      ${field({ name: 'address', label: bi(locale, 'العنوان', 'Address'), value: s.address || '', locale })}

      ${head('الشحن والدفع والحالة', 'Shipping, payment and status', 'الشحن هنا بيشتغل لما مفيش مناطق شحن مخصصة.', 'This shipping fee applies when no delivery zones are set.')}
      <p class="span-2 muted">${esc(bi(locale, `القواعد الفعلية دلوقتي: ${shippingTruth(ctx)}`, `The rules in force now: ${shippingTruth(ctx)}`))}</p>
      ${field({ name: 'shipping_fee', label: bi(locale, 'مصاريف الشحن', 'Shipping fee'), type: 'number', value: s.shipping_fee, locale })}
      ${field({ name: 'free_shipping_over', label: bi(locale, 'شحن مجاني فوق', 'Free shipping over'), type: 'number', value: s.free_shipping_over ?? '', locale })}
      ${field({
        name: 'cod_enabled',
        label: bi(locale, 'الدفع عند الاستلام', 'Cash on delivery'),
        type: 'select',
        value: String(s.cod_enabled),
        options: [
          { value: '1', label: bi(locale, 'مفعّل', 'Enabled') },
          { value: '0', label: bi(locale, 'مقفول', 'Disabled') }
        ],
        locale
      })}
      ${field({
        name: 'is_published',
        label: t(locale, 'label.status'),
        type: 'select',
        value: String(s.is_published),
        options: [
          { value: '1', label: bi(locale, 'منشور', 'Published') },
          { value: '0', label: bi(locale, 'مخفي', 'Hidden') }
        ],
        locale
      })}

      ${head('السياسات', 'Policies', 'بتظهر في صفحات المتجر.', 'Shown on your store pages.')}
      <div class="span-2">${field({ name: 'return_policy', label: bi(locale, 'سياسة الاسترجاع', 'Return policy'), type: 'textarea', value: s.return_policy || '', locale })}</div>
      <div class="span-2">${field({ name: 'privacy_policy', label: bi(locale, 'سياسة الخصوصية', 'Privacy policy'), type: 'textarea', value: s.privacy_policy || '', locale })}</div>

      ${head('الظهور في البحث', 'Search appearance', 'عنوان ووصف المتجر في نتايج جوجل.', 'Your store title and description in Google results.')}
      ${field({ name: 'seo_title', label: bi(locale, 'عنوان SEO', 'SEO title'), value: s.seo_title || '', locale })}
      ${field({ name: 'seo_description', label: bi(locale, 'وصف SEO', 'SEO description'), value: s.seo_description || '', locale })}
    </div>
    <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(t(locale, 'btn.save'))}</button></div>
  </form>
  ${carriersPanel(ctx, carriers)}
  ${fontPanel(ctx, id, previewProduct)}
  ${sectionsPanel(ctx, id)}
  ${featuredPanel(ctx, id, { featuredRows, search, pq })}
  ${announcePanel(ctx, id)}
  ${domainPanel(ctx, id)}
  <script src="/assets/identity.js" defer></script>`;
}

/**
 * The merchant's own carrier account.
 *
 * Each store ships on its own ShipBlu (or Bosta) account, never on a platform
 * account that bills the founder for every client's parcels. The key is written
 * once, stored encrypted, and never comes back to the browser: this panel can
 * only say whether a key is set and what the carrier answered the last time we
 * called it with that key.
 */
function carriersPanel(ctx, carriers = []) {
  const locale = ctx.locale;
  if (!carriers.length) return '';
  // Three states, and the badge never contradicts the strip under it: a key the
  // carrier rejected is never green, even if an older test once passed.
  const stateWord = (carrier) => {
    if (carrier.status === 'error' || carrier.last_error) return `<span class="badge badge-danger">${esc(bi(locale, 'المفتاح مرفوض', 'Key rejected'))}</span>`;
    if (carrier.status === 'connected') return `<span class="badge badge-ok">${esc(bi(locale, 'متصل', 'Connected'))}</span>`;
    if (carrier.has_key) return `<span class="badge badge-warn">${esc(bi(locale, 'مفتاح محفوظ، مش متأكد', 'Key saved, unconfirmed'))}</span>`;
    return `<span class="badge badge-muted">${esc(bi(locale, 'مش متصل', 'Not connected'))}</span>`;
  };
  // Which carrier the key is talking to. Next to the badge, in his language, so
  // a refusal reads as "wrong environment" and not as "bad key".
  const envWord = (carrier) => (carrier.environment === 'staging'
    ? `<span class="badge badge-muted">${esc(bi(locale, 'بيئة الاختبار', 'Sandbox'))}</span>`
    : `<span class="badge badge-muted">${esc(bi(locale, 'الإنتاج', 'Production'))}</span>`);
  // One sentence, in his language, with the carrier's own words after it when
  // the carrier sent any. Never two statuses glued together.
  const failureLine = (carrier) => {
    const raw = String(carrier.last_error || '').trim();
    const code = raw.match(/^HTTP (\d{3})$/i);
    const name = carrier.name || carrier.carrier;
    if (!raw) return bi(locale, `${name} رفضت المفتاح.`, `${name} rejected the key.`);
    if (code) return bi(locale, `${name} رفضت المفتاح (${code[1]}).`, `${name} rejected the key (${code[1]}).`);
    return bi(locale, `${name} رفضت المفتاح: ${raw}`, `${name} rejected the key: ${raw}`);
  };
  return `<div class="panel" id="carriers">
    <div class="panel-head"><h2>${esc(bi(locale, 'شركات الشحن', 'Carriers'))}</h2>
      <span class="muted">${esc(bi(locale, 'كل متجر بيشحن على حسابه هو عند الشركة. المفتاح بيتخزن مشفر ومش بيرجع للصفحة تاني.', "Each store ships on its own account at the carrier. The key is stored encrypted and never comes back to the page."))}</span></div>
    ${carriers
      .map(
        (c) => `<div class="carrier-card">
      <div class="carrier-head">
        <strong>${esc(c.name || c.carrier)}</strong>
        ${stateWord(c)}
        ${envWord(c)}
      </div>
      <p class="muted">${esc(
        bi(
          locale,
          `الحساب ده بتاع متجرك إنت، مش حساب ZENO: الشحن بيتحسب على حسابك عند ${c.name || c.carrier}.`,
          `This is your own account, not ZENO's: parcels are billed to your ${c.name || c.carrier} account.`
        )
      )}</p>
      ${c.last_tested_at ? `<p class="muted">${esc(bi(locale, 'آخر اختبار:', 'Last tested:'))} ${esc(dateTime(c.last_tested_at, locale))}</p>` : ''}
      ${c.last_error ? `<p class="alert alert-danger">${esc(failureLine(c))}</p>` : ''}
      <form method="post" action="/app/store/carriers/${attr(c.carrier)}" class="form-grid">
        ${csrfInput(ctx.csrf)}
        ${(c.environments || []).length > 1
          ? field({
            name: 'environment',
            label: bi(locale, 'البيئة', 'Environment'),
            type: 'select',
            value: c.environment,
            options: (c.environments || []).map((env) => ({ value: env, label: env === 'staging' ? bi(locale, 'تجريبية (Sandbox)', 'Sandbox') : bi(locale, 'الإنتاج', 'Production') })),
            hint: bi(locale, 'الإنتاج هو الأساسي لأنه حسابك الحقيقي. اختار التجريبية بس لو المفتاح بتاعك تجريبي.', 'Production is the default because this is your real account. Choose sandbox only when the key itself is a test key.'),
            locale
          })
          : `<p class="muted span-2">${esc(bi(locale, 'البيئة: الإنتاج — الشركة دي مش بتوفر بيئة تجريبية.', 'Environment: production — this carrier documents no sandbox.'))}</p>`}
        ${field({ name: 'api_key', label: bi(locale, 'مفتاح الربط من الشركة', 'The key from the carrier'), value: '', hint: c.has_key ? bi(locale, 'سيب الخانة فاضية عشان تسيب المفتاح المحفوظ زي ما هو.', 'Leave it empty to keep the saved key.') : '', locale })}
        ${field({ name: 'zone_id', label: bi(locale, 'منطقة الشحن عند الشركة', 'Carrier zone'), value: c.zone_id || '', locale })}
        <div class="form-actions span-2">
          <button class="btn btn-primary btn-sm" type="submit">${esc(bi(locale, 'احفظ', 'Save'))}</button>
          <button class="btn btn-secondary btn-sm" type="submit" formaction="/app/store/carriers/${attr(c.carrier)}/test"${c.has_key ? '' : ' disabled'}>${esc(bi(locale, 'اختبر الربط', 'Test the connection'))}</button>
        </div>
        ${c.has_key && c.status !== 'connected' ? `<p class="muted span-2">${esc(bi(locale, 'المفتاح المحفوظ لازم يتختبر على البيئة المختارة قبل ما نقول إن الربط شغال.', 'The saved key has to be tested on the chosen environment before this counts as connected.'))}</p>` : ''}
      </form>
    </div>`
      )
      .join('')}
  </div>`;
}

/** Font picker for the storefront only, with a live preview of a product card. */
function fontPanel(ctx, id, previewProduct) {
  const locale = ctx.locale;
  const fonts = storeService.SHOP_FONTS;
  return `<form method="post" action="/app/store/settings/identity" class="panel" id="font">
    ${csrfInput(ctx.csrf)}
    <div class="panel-head"><h2>${esc(bi(locale, 'خط المتجر', 'Store font'))}</h2>
      <span class="muted">${esc(bi(locale, 'بيتطبق على واجهة المتجر عند العميل بس. لوحة تحكمك بتفضل بخط المنصة.', 'Applies to the customer storefront only. Your dashboard keeps the platform font.'))}</span></div>
    <div class="font-grid">
      ${fonts
        .map(
          (f) => `<label class="font-option${id.font === f.key ? ' is-on' : ''}">
        <input type="radio" name="theme_font" value="${attr(f.key)}"${id.font === f.key ? ' checked' : ''}>
        <span class="font-option-name" data-font-sample="${attr(f.key)}">${esc(locale === 'en' ? f.nameEn : f.nameAr)}</span>
        <span class="font-option-sample" data-font-sample="${attr(f.key)}">${esc(bi(locale, 'متجر النور · 249 ج.م', 'Nour Store · 249 EGP'))}</span>
      </label>`
        )
        .join('')}
    </div>
    <div class="font-preview" data-font-preview data-font="${attr(id.font)}">
      <span class="font-preview-label">${esc(bi(locale, 'معاينة حية', 'Live preview'))}</span>
      <article class="shop-card">
        <div class="shop-card-media">${
          previewProduct && previewProduct.image_url
            ? `<img src="${attr(previewProduct.image_url)}" alt="${attr(previewProduct.name)}">`
            : `<span class="font-preview-ph">${esc(bi(locale, 'صورة المنتج', 'Product picture'))}</span>`
        }</div>
        <div class="shop-card-body">
          <span class="shop-card-title">${esc(previewProduct ? previewProduct.name : bi(locale, 'اسم المنتج', 'Product name'))}</span>
          <span class="shop-card-cat">${esc((previewProduct && previewProduct.category_name) || bi(locale, 'التصنيف', 'Category'))}</span>
          <div class="shop-card-foot">
            <div class="shop-price">${esc(money(previewProduct ? previewProduct.price : 0))}</div>
            <span class="btn btn-primary btn-sm">${esc(bi(locale, 'أضف', 'Add'))}</span>
          </div>
        </div>
      </article>
      <div class="font-preview-heading">${esc(bi(locale, 'عنوان رئيسي في المتجر', 'A heading in the store'))}</div>
    </div>
    <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'احفظ الخط', 'Save font'))}</button></div>
  </form>`;
}

/** Homepage sections: order and visibility, each control a plain form. */
function sectionsPanel(ctx, id) {
  const locale = ctx.locale;
  const meta = (key) => storeService.HOME_SECTIONS.find((x) => x.key === key) || { nameAr: key, nameEn: key };
  const rows = id.sections.map(
    (section, index) => [
      `<strong>${esc(locale === 'en' ? meta(section.key).nameEn : meta(section.key).nameAr)}</strong>`,
      `
        <form method="post" action="/app/store/settings/sections" class="inline-form">
          ${csrfInput(ctx.csrf)}
          <input type="hidden" name="key" value="${attr(section.key)}">
          <input type="hidden" name="op" value="toggle">
          <button class="btn btn-sm ${section.visible ? 'btn-primary' : 'btn-ghost'}" type="submit">${esc(section.visible ? bi(locale, 'ظاهر', 'Shown') : bi(locale, 'مخفي', 'Hidden'))}</button>
        </form>`,
      `<div class="sections-move">
        <form method="post" action="/app/store/settings/sections" class="inline-form">
          ${csrfInput(ctx.csrf)}
          <input type="hidden" name="key" value="${attr(section.key)}">
          <input type="hidden" name="op" value="up">
          <button class="btn btn-ghost btn-sm" type="submit"${index === 0 ? ' disabled' : ''} aria-label="${attr(bi(locale, 'لأعلى', 'Move up'))}">▲</button>
        </form>
        <form method="post" action="/app/store/settings/sections" class="inline-form">
          ${csrfInput(ctx.csrf)}
          <input type="hidden" name="key" value="${attr(section.key)}">
          <input type="hidden" name="op" value="down">
          <button class="btn btn-ghost btn-sm" type="submit"${index === id.sections.length - 1 ? ' disabled' : ''} aria-label="${attr(bi(locale, 'لأسفل', 'Move down'))}">▼</button>
        </form></div>`
    ]
  );
  return `<div class="panel" id="sections">
    <div class="panel-head"><h2>${esc(bi(locale, 'أقسام الصفحة الرئيسية', 'Homepage sections'))}</h2>
      <span class="muted">${esc(bi(locale, 'الترتيب هنا هو الترتيب اللي العميل يشوفه. القسم المخفي مش بيتحمّل خالص.', 'This order is exactly what a customer sees. A hidden section is not rendered at all.'))}</span></div>
    ${table({
      columns: [
        { label: bi(locale, 'القسم', 'Section') },
        { label: bi(locale, 'الحالة', 'Visibility') },
        { label: bi(locale, 'الترتيب', 'Order') }
      ],
      rows,
      empty: bi(locale, 'مفيش أقسام.', 'No sections.')
    })}
  </div>`;
}

/** Featured products: search his own catalogue, add, remove, reorder. */
function featuredPanel(ctx, id, { featuredRows = [], search = [], pq = '' }) {
  const locale = ctx.locale;
  const picked = new Set(featuredRows.map((p) => p.id));
  const current = featuredRows.length
    ? `<ul class="pick-list">${featuredRows
        .map(
          (p, index) => `<li>
        <span class="pick-name">${esc(p.name)}</span>
        <span class="muted">${esc(money(p.price))}</span>
        <span class="pick-actions">
          <form method="post" action="/app/store/settings/featured" class="inline-form">${csrfInput(ctx.csrf)}<input type="hidden" name="op" value="up"><input type="hidden" name="product_id" value="${attr(p.id)}"><button class="btn btn-ghost btn-sm" type="submit" aria-label="تحريك لأعلى"${index === 0 ? ' disabled' : ''}><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg></button></form>
          <form method="post" action="/app/store/settings/featured" class="inline-form">${csrfInput(ctx.csrf)}<input type="hidden" name="op" value="down"><input type="hidden" name="product_id" value="${attr(p.id)}"><button class="btn btn-ghost btn-sm" type="submit" aria-label="تحريك لأسفل"${index === featuredRows.length - 1 ? ' disabled' : ''}><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></button></form>
          <form method="post" action="/app/store/settings/featured" class="inline-form">${csrfInput(ctx.csrf)}<input type="hidden" name="op" value="remove"><input type="hidden" name="product_id" value="${attr(p.id)}"><button class="btn btn-ghost btn-sm" type="submit" aria-label="إزالة"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button></form>
        </span>
      </li>`
        )
        .join('')}</ul>`
    : `<div class="empty">${esc(bi(locale, 'مفيش منتجات مختارة. الصفحة الرئيسية بتعرض أحدث المنتجات تلقائيًا.', 'Nothing picked. The homepage shows your newest products automatically.'))}</div>`;

  const results = search.length
    ? `<ul class="pick-list pick-results">${search
        .map(
          (p) => `<li>
        <span class="pick-name">${esc(p.name)}</span>
        <span class="muted">${esc(money(p.price))}</span>
        <span class="pick-actions">
          ${picked.has(p.id)
            ? `<span class="badge badge-ok">${esc(bi(locale, 'مضاف', 'Added'))}</span>`
            : `<form method="post" action="/app/store/settings/featured" class="inline-form">${csrfInput(ctx.csrf)}<input type="hidden" name="op" value="add"><input type="hidden" name="product_id" value="${attr(p.id)}"><button class="btn btn-primary btn-sm" type="submit">${esc(bi(locale, 'أضف', 'Add'))}</button></form>`}
        </span>
      </li>`
        )
        .join('')}</ul>`
    : pq
      ? `<div class="empty">${esc(bi(locale, 'مفيش نتايج بالاسم ده.', 'No products match that name.'))}</div>`
      : '';

  return `<div class="panel" id="featured">
    <div class="panel-head"><h2>${esc(bi(locale, 'منتجات مميزة', 'Featured products'))}</h2>
      <span class="muted">${esc(bi(locale, 'اللي تختاره هنا بيظهر في بلوك "منتجات مميزة" بالترتيب ده.', 'What you pick here fills the featured block, in this order.'))}</span></div>
    <form method="get" action="/app/store/settings#featured" class="pick-search">
      <input type="search" name="pq" value="${attr(pq)}" placeholder="${attr(bi(locale, 'ابحث في منتجاتك', 'Search your products'))}">
      <button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'بحث', 'Search'))}</button>
    </form>
    ${results}
    ${current}
    ${featuredRows.length
      ? `<form method="post" action="/app/store/settings/featured" class="form-actions">${csrfInput(ctx.csrf)}<input type="hidden" name="op" value="clear"><button class="btn btn-ghost btn-sm" type="submit">${esc(bi(locale, 'شيل الكل', 'Clear all'))}</button></form>`
      : ''}
  </div>`;
}

/** Announcement bar above the shop header. */

/**
 * The delivery rules that are actually in force, in words a merchant can compare
 * with whatever he writes in the announcement bar. The bar itself stays his own
 * text: ZENO never rewrites his words, it shows him the numbers they must agree
 * with.
 */
function shippingTruth(ctx) {
  try {
    const shipping = require('../services/shipping');
    const zones = shipping.listZones(ctx.tenant.id).filter((zone) => zone.is_active);
    if (!zones.length) {
      return bi(ctx.locale, 'مفيش مناطق توصيل، فسعر الشحن الثابت في إعدادات المتجر هو اللي بيتحسب', 'no delivery zones, so the store shipping fee applies');
    }
    const fees = [...new Set(zones.map((zone) => zone.fee))].sort((a, b) => a - b);
    const thresholds = [...new Set(zones.map((zone) => zone.free_over).filter((value) => value !== null && value !== undefined))].sort((a, b) => a - b);
    return bi(
      ctx.locale,
      `${zones.length} منطقة، أسعارها ${fees.join(' / ')} ج.م${thresholds.length ? `، وشحن مجاني فوق ${thresholds.join(' / ')} ج.م` : ''}`,
      `${zones.length} zones at ${fees.join(' / ')} EGP${thresholds.length ? `, free above ${thresholds.join(' / ')} EGP` : ''}`
    );
  } catch (_) {
    return bi(ctx.locale, 'مش قادر أقرأ قواعد الشحن', 'the delivery rules could not be read');
  }
}

function announcePanel(ctx, id) {
  const locale = ctx.locale;
  const a = id.announcement;
  return `<form method="post" action="/app/store/settings/identity" class="panel" id="announce">
    ${csrfInput(ctx.csrf)}
    <div class="panel-head"><h2>${esc(bi(locale, 'شريط إعلان', 'Announcement bar'))}</h2>
      <span class="muted">${esc(bi(locale, 'سطر واحد فوق هيدر المتجر، بلون التمييز بتاعك.', 'One line above the shop header, in your accent colour.'))}</span></div>
    <div class="form-grid">
      <div class="span-2">${field({ name: 'announce_text', label: bi(locale, 'نص الشريط (120 حرف كحد أقصى)', 'Bar text (120 characters max)'), value: a.text, hint: `${String(a.text || '').length}/120`, locale })}
        <p class="muted">${esc(bi(locale, `الكلام ده بتكتبه بنفسك، فلو فيه رقم شحن لازم يطابق قواعد التوصيل: ${shippingTruth(ctx)}`, `This is your own wording, so any shipping number in it has to match the delivery rules: ${shippingTruth(ctx)}`))}</p></div>
      <div class="span-2">${field({ name: 'announce_link', label: bi(locale, 'رابط اختياري', 'Optional link'), value: a.link, hintHtml: bi(locale, `رابط كامل يبدأ بـ ${ltr('https://')} أو مسار داخل المتجر يبدأ بـ ${ltr('/')}`, `A full ${ltr('https://')} address, or a path inside the store starting with ${ltr('/')}`), locale })}</div>
      ${field({
        name: 'announce_enabled',
        label: bi(locale, 'الشريط', 'The bar'),
        type: 'select',
        value: a.enabled ? '1' : '0',
        options: [
          { value: '1', label: bi(locale, 'ظاهر', 'Shown') },
          { value: '0', label: bi(locale, 'مخفي', 'Hidden') }
        ],
        locale
      })}
    </div>
    ${a.enabled && a.text ? `<div class="announce-preview">${esc(a.text)}${a.link ? ` <span class="muted" aria-hidden="true"><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-8 8M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></span>` : ''}</div>` : ''}
    <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'احفظ الشريط', 'Save bar'))}</button></div>
  </form>`;
}

/** A URL, a domain or a path: never let Arabic bidi reverse it. */
function ltr(token) {
  return `<span class="ltr" dir="ltr">${esc(token)}</span>`;
}

/** A verification result is a code in storage; the screen shows words. */
function domainErrorText(locale, code) {
  if (!code) return '';
  if (code === 'no_txt_record') return bi(locale, 'مفيش سجل TXT بالاسم ده لسه', 'No TXT record at that name yet');
  if (code === 'txt_mismatch') return bi(locale, 'السجل موجود بس القيمة مش مطابقة', 'The record exists but the value does not match');
  if (String(code).startsWith('dns_error:')) {
    return bi(locale, `فحص الـ DNS فشل (${String(code).slice(10)})`, `The DNS lookup failed (${String(code).slice(10)})`);
  }
  return String(code);
}

/**
 * One DNS record value with its own copy button. The value never wraps: it has
 * to be copied exactly, so it scrolls on a narrow screen instead of breaking.
 */
function dnsRow(locale, type, what, value) {
  return `<div class="dns-row">
    <span class="dns-tag">${esc(type)}</span>
    <span class="dns-what">${esc(what)}</span>
    <code class="dns-value" dir="ltr">${esc(value).replace(/([=._\-])/g, '$1<wbr>')}</code>
    <button class="btn btn-ghost btn-sm dns-copy" type="button" data-copy="${attr(value)}">${esc(bi(locale, 'نسخ', 'Copy'))}</button>
  </div>`;
}

/** Custom domain: the field, the DNS records, an honest verification state. */
function domainPanel(ctx, id) {
  const locale = ctx.locale;
  const d = id.domain;
  const TONE = { unverified: 'muted', pending: 'warn', verified: 'ok', failed: 'danger' };
  const LABEL = {
    ar: { unverified: 'مش متحقق', pending: 'مستني الـ DNS', verified: 'متأكد', failed: 'الفحص فشل' },
    en: { unverified: 'Unverified', pending: 'Waiting for DNS', verified: 'Verified', failed: 'Check failed' }
  };
  const label = (LABEL[locale] || LABEL.ar)[d.status] || d.status;
  return `<form method="post" action="/app/store/settings/identity" class="panel" id="domain">
    ${csrfInput(ctx.csrf)}
    <div class="panel-head"><h2>${esc(bi(locale, 'دومين المتجر', 'Store domain'))}</h2>
      <span class="badge badge-${TONE[d.status] || 'muted'}">${esc(label)}</span></div>
    <div class="form-grid">
      ${field({ name: 'custom_domain', label: bi(locale, 'الدومين بتاعك', 'Your domain'), value: d.name, hintHtml: bi(locale, `مثال: ${ltr('shop.yourbrand.com')} — من غير ${ltr('https://')}`, `For example ${ltr('shop.yourbrand.com')} — without ${ltr('https://')}`), locale })}
    </div>
    <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'احفظ الدومين', 'Save domain'))}</button></div>
    ${d.name
      ? `<div class="dns-box">
      <h3>${esc(bi(locale, 'السجلات المطلوبة', 'Records to create'))}</h3>
      ${dnsRow(locale, 'TXT', bi(locale, 'الاسم', 'Name'), d.records.challenge.name)}
      ${dnsRow(locale, 'TXT', bi(locale, 'القيمة', 'Value'), d.records.challenge.value)}
      ${dnsRow(locale, 'CNAME', bi(locale, 'الاسم', 'Name'), d.records.target.name)}
      ${dnsRow(locale, 'CNAME', bi(locale, 'القيمة', 'Value'), d.records.target.value)}
      <p class="muted">${esc(bi(locale, 'حط السجلات دي عند مزوّد الدومين، استنى انتشار الـ DNS، وبعدين اضغط "افحص الدومين".', 'Add these records at your domain provider, wait for DNS to spread, then run the check.'))}</p>
      ${d.checked_at ? `<p class="muted">${esc(bi(locale, 'آخر فحص', 'Last checked'))}: ${esc(dateTime(d.checked_at, locale))}${d.error ? ` · ${esc(domainErrorText(locale, d.error))}` : ''}</p>` : ''}
    </div>
    <div class="form-actions">
      <button class="btn btn-secondary" type="submit" formaction="/app/store/settings/domain/verify" formmethod="post">${esc(bi(locale, 'افحص الدومين', 'Check the domain'))}</button>
    </div>`
      : ''}
    <div class="alert alert-${d.serving ? 'ok' : 'warn'}">
      ${d.serving
        ? esc(bi(locale, 'استضافة المتجر على الدومين ده مفعّلة.', 'Serving the store on this domain is on.'))
        : esc(bi(locale, 'مهم: استضافة المتجر على الدومين ده لسه مش مفعّلة. الحقول والسجلات والفحص شغالين، لكن الزوار مش هيوصلوا للمتجر من الدومين لحد ما الاستضافة تتفتح.', 'Important: serving a store on its own domain is not live yet. The field, the records and the check all work, but visitors cannot reach the store on that domain until serving is switched on.'))}
    </div>
  </form>`;
}

/**
 * The merchant's books. Every figure on this screen is a sum over the posted
 * journals, so the statements and the entries behind them cannot disagree.
 */
function walletPage(ctx, { summary, income, sheet, flow, range, trial }) {
  const locale = ctx.locale;
  const line = (label, value, strong = false) =>
    `<div class="kv"><span>${esc(label)}</span>${strong ? `<strong>${esc(money(value))}</strong>` : `<strong>${esc(money(value))}</strong>`}</div>`;
  const rangeQs = `from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`;

  const incomeRows = [
    ...income.revenue.map((row) => [esc(bi(locale, row.label_ar, row.label_en)), esc(money(row.amount))]),
    ...income.expenses.map((row) => [esc(bi(locale, row.label_ar, row.label_en)), esc(money(-row.amount))])
  ];

  const sheetTable = table({
    columns: [
      { label: bi(locale, 'البند', 'Line') },
      { label: bi(locale, 'الرصيد', 'Balance'), align: 'end' }
    ],
    rows: [
      ...sheet.assets.map((row) => [esc(bi(locale, row.label_ar, row.label_en)), esc(money(row.amount))]),
      ['<strong>' + esc(bi(locale, 'إجمالي الأصول', 'Total assets')) + '</strong>', '<strong>' + esc(money(sheet.assetTotal)) + '</strong>'],
      ...sheet.liabilities.map((row) => [esc(bi(locale, row.label_ar, row.label_en)), esc(money(row.amount))]),
      ...sheet.equity.map((row) => [esc(bi(locale, row.label_ar, row.label_en)), esc(money(row.amount))]),
      ['<strong>' + esc(bi(locale, 'إجمالي الالتزامات وحقوق الملكية', 'Total liabilities and equity')) + '</strong>', '<strong>' + esc(money(sheet.liabilityTotal + sheet.equityTotal)) + '</strong>']
    ],
    empty: bi(locale, 'مفيش أرصدة بعد.', 'No balances yet.')
  });

  const flowTable = table({
    columns: [
      { label: bi(locale, 'القيد', 'Entry') },
      { label: bi(locale, 'التاريخ', 'Date') },
      { label: bi(locale, 'البيان', 'Description') },
      { label: bi(locale, 'داخل', 'In'), align: 'end' },
      { label: bi(locale, 'خارج', 'Out'), align: 'end' }
    ],
    rows: flow.movements.map((row) => [
      esc(row.number),
      esc(row.date),
      esc([row.memo, bi(locale, row.against_ar, row.against_en)].filter(Boolean).join(' — ')),
      row.in ? esc(money(row.in)) : '—',
      row.out ? esc(money(row.out)) : '—'
    ]),
    empty: bi(locale, 'مفيش حركة كاش في الفترة دي.', 'No cash movement in this period.')
  });

  const balanced = sheet.difference === 0;
  return `<form method="get" action="/app/wallet" class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الفترة', 'Period'))}</h2></div>
    <div class="form-grid">
      ${field({ name: 'from', label: bi(locale, 'من', 'From'), type: 'date', value: range.from, locale })}
      ${field({ name: 'to', label: bi(locale, 'إلى', 'To'), type: 'date', value: range.to, locale })}
    </div>
    <div class="form-actions">
      <button class="btn btn-primary" type="submit">${esc(bi(locale, 'اعرض الفترة', 'Show the period'))}</button>
      <a class="btn btn-ghost" href="/app/wallet">${esc(bi(locale, 'كل الفترة', 'All time'))}</a>
    </div>
  </form>
  <div class="stats">
    ${statCard({ label: bi(locale, 'كاش في الصندوق', 'Cash in hand'), value: money(summary.cash), tone: 'ok' })}
    ${statCard({ label: bi(locale, 'رصيد البنك', 'Bank balance'), value: money(summary.bank) })}
    ${statCard({ label: bi(locale, 'مستحق من شركات الشحن', 'Due from carriers'), value: money(summary.carriers), tone: summary.carriers > 0 ? 'warn' : '' })}
    ${statCard({ label: bi(locale, 'قيمة المخزون', 'Stock value'), value: money(summary.stock) })}
    ${statCard({ label: bi(locale, 'ربح الفترة', 'Period profit'), value: money(income.netProfit), tone: income.netProfit >= 0 ? 'ok' : 'danger' })}
  </div>
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'قائمة الدخل', 'Income statement'))}</h2></div>
    ${table({
      columns: [
        { label: bi(locale, 'البند', 'Line') },
        { label: bi(locale, 'المبلغ', 'Amount'), align: 'end' }
      ],
      rows: incomeRows,
      empty: bi(locale, 'مفيش حركة في الفترة دي.', 'No movement in this period.')
    })}
    <div class="kv"><span>${esc(bi(locale, 'إجمالي الإيراد', 'Total revenue'))}</span><strong>${esc(money(income.revenueTotal))}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'إجمالي المصروف والتكلفة', 'Total cost and expense'))}</span><strong>${esc(money(income.expenseTotal))}</strong></div>
    <div class="kv"><span><strong>${esc(bi(locale, 'صافي الربح', 'Net profit'))}</strong></span><strong>${esc(money(income.netProfit))}</strong></div>
  </div>
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الميزانية العمومية', 'Balance sheet'))}</h2></div>
    ${sheetTable}
    <p class="muted">${balanced
      ? esc(bi(locale, 'الأصول تساوي الالتزامات وحقوق الملكية بالقرش.', 'Assets equal liabilities plus equity to the piastre.'))
      : esc(bi(locale, 'في فرق بين الأصول والالتزامات وحقوق الملكية: ' + money(sheet.difference), 'Assets and liabilities plus equity differ by ' + money(sheet.difference)))}</p>
  </div>
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'حركة الكاش', 'Cash flow'))}</h2></div>
    <div class="kv"><span>${esc(bi(locale, 'رصيد بداية الفترة', 'Opening balance'))}</span><strong>${esc(money(flow.opening))}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'داخل', 'In'))}</span><strong>${esc(money(flow.inTotal))}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'خارج', 'Out'))}</span><strong>${esc(money(flow.outTotal))}</strong></div>
    <div class="kv"><span><strong>${esc(bi(locale, 'رصيد آخر الفترة', 'Closing balance'))}</strong></span><strong>${esc(money(flow.closing))}</strong></div>
    ${flowTable}
  </div>
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'ميزان المراجعة', 'Trial balance'))}</h2></div>
    ${table({
      columns: [
        { label: bi(locale, 'الكود', 'Code') },
        { label: bi(locale, 'الحساب', 'Account') },
        { label: bi(locale, 'مدين', 'Debit'), align: 'end' },
        { label: bi(locale, 'دائن', 'Credit'), align: 'end' },
        { label: bi(locale, 'الرصيد', 'Balance'), align: 'end' }
      ],
      rows: trial.lines.map((row) => [
        esc(row.code),
        esc(bi(locale, row.name_ar, row.name_en)),
        esc(money(row.debit)),
        esc(money(row.credit)),
        esc(money(row.balance))
      ]),
      empty: bi(locale, 'مفيش قيود بعد.', 'No entries yet.')
    })}
    <div class="kv"><span>${esc(bi(locale, 'إجمالي المدين', 'Total debit'))}</span><strong>${esc(money(trial.totalDebit))}</strong></div>
    <div class="kv"><span>${esc(bi(locale, 'إجمالي الدائن', 'Total credit'))}</span><strong>${esc(money(trial.totalCredit))}</strong></div>
    <p class="muted">${esc(bi(locale, 'كل قيد بيتكتب مرة واحدة وميتقفلش غير وهو متوازن، وقيد مقفول مبياخدش سطر جديد. الأرقام فوق كلها مجموع سطور القيود، مفيش رقم محفوظ لوحده.', 'Every entry is written once and only seals when it balances; a sealed entry takes no new line. Every figure above is a sum over those lines; nothing is stored as a separate total.'))}</p>
  </div>`;
}


/** A reply the merchant can send to a customer, written from the order's own facts. */
function replyPanel(ctx, { order, replyText = '', replyError = '', message = '' }) {
  const locale = ctx.locale;
  return `<section class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'رد مقترح للعميل', 'A suggested reply to the customer'))}</h2></div>
    <form method="post" action="/app/store/orders/${attr(order.id)}/suggest-reply" class="form-grid">
      <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
      <div class="span-2">${field({
        name: 'message',
        label: bi(locale, 'رسالة العميل', "The customer's message"),
        type: 'textarea',
        value: message,
        rows: 3,
        locale
      })}</div>
      <div class="form-actions span-2">
        <button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'اقترح رد', 'Suggest a reply'))}</button>
        <span class="muted">${esc(bi(locale, 'الرد بيتبني على بيانات الطلب ده، ومش بيوعد بحاجة مش موجودة فيه.', 'The reply is built from this order and promises nothing the order does not show.'))}</span>
      </div>
    </form>
    ${replyText ? `<div class="code-box" dir="auto">${esc(replyText)}</div>` : ''}
    ${replyError ? `<div class="alert alert-danger">${esc(replyError)}</div>` : ''}
  </section>`;
}

module.exports = { replyPanel, overview, walletPage, categoriesPage, returnsPage, reportsPage, customersPage, productsPage, productForm, ordersPage, orderDetail, couponsPage, settingsPage, carriersPanel, orderBadge, ORDER_LABEL };
