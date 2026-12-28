'use strict';
const barcode = require('../services/barcode');
/**
 * Printable documents: an A4 invoice and an 80 mm till receipt.
 *
 * They are plain documents, not workspace pages: no sidebar, no navigation, no
 * scripts. The browser's own print dialog does the rest, and the paper sizes
 * come from the stylesheet so the receipt is 80 mm wide rather than a shrunken
 * A4 page.
 */
const { esc, attr, money, dateTime } = require('./layout');
const { bi } = require('../core/i18n');

/** The tenant's own identity, one record, with the shop settings as the fallback. */
function identity(store, branding) {
  const b = branding || {};
  const ownLogo = (b.logo_url && !String(b.logo_url).startsWith('/brand/') ? b.logo_url : null) || store.logo_url || null;
  return {
    name: b.display_name || store.store_name || '',
    logo: ownLogo,
    address: store.address || b.address || '',
    phone: store.contact_phone || b.contact_phone || ''
  };
}

function shell({ locale, store, branding, tenantId, title, size, body, showHead = true }) {
  const dir = locale === 'en' ? 'ltr' : 'rtl';
  const id = identity(store, branding);
  // The paper carries the customer's identity and their colours, from the same
  // record their screens read. No platform mark, no platform favicon.
  const theme = tenantId ? `<link rel="stylesheet" href="/theme.css?t=${encodeURIComponent(tenantId)}">` : '';
  return `<!doctype html>
<html lang="${locale}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<link rel="stylesheet" href="/assets/print.css">
${theme}
<script src="/assets/print.js" defer></script>
</head>
<body class="${size === 'receipt' ? 'receipt' : 'print'}">
<div class="print-actions">
  <button type="button" data-print>${esc(bi(locale, 'طباعة', 'Print'))}</button>
</div>
<div class="print-sheet">
  ${showHead ? `<div class="print-head">
    <div>
      <div class="print-store">${esc(id.name)}</div>
      ${id.address ? `<div class="print-small">${esc(id.address)}</div>` : ''}
      ${id.phone ? `<div class="print-small" dir="ltr">${esc(id.phone)}</div>` : ''}
    </div>
    ${id.logo ? `<img class="print-logo" src="${attr(id.logo)}" alt="">` : ''}
  </div>` : ''}
  ${body}
</div>
</body></html>`;
}

function invoiceA4({ locale, store, branding, tenantId, order }) {
  const rows = order.items
    .map(
      (item) => `<tr>
        <td>${esc(item.name)}</td>
        <td>${esc(money(item.unit_price))}</td>
        <td>${item.quantity}</td>
        <td>${esc(money(item.line_total))}</td>
      </tr>`
    )
    .join('');
  const body = `
  <h1 class="print-title">${esc(bi(locale, 'فاتورة', 'Invoice'))} ${esc(order.number)}</h1>
  <div class="print-meta">
    <div><span>${esc(bi(locale, 'التاريخ', 'Date'))}</span><strong>${esc(dateTime(order.created_at, locale))}</strong></div>
    <div><span>${esc(bi(locale, 'العميل', 'Customer'))}</span><strong>${esc(order.customer_name)}</strong></div>
    <div><span>${esc(bi(locale, 'الموبايل', 'Phone'))}</span><strong dir="ltr">${esc(order.phone)}</strong></div>
    <div><span>${esc(bi(locale, 'العنوان', 'Address'))}</span><strong>${esc([order.city, order.address].filter(Boolean).join(' — '))}</strong></div>
  </div>
  <table class="print-table">
    <thead><tr>
      <th>${esc(bi(locale, 'المنتج', 'Product'))}</th>
      <th>${esc(bi(locale, 'السعر', 'Price'))}</th>
      <th>${esc(bi(locale, 'الكمية', 'Qty'))}</th>
      <th>${esc(bi(locale, 'الإجمالي', 'Total'))}</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="print-totals">
    <div><span>${esc(bi(locale, 'المجموع', 'Subtotal'))}</span><strong>${esc(money(order.subtotal))}</strong></div>
    <div><span>${esc(bi(locale, 'الشحن', 'Shipping'))}</span><strong>${esc(money(order.shipping_fee))}</strong></div>
    ${order.discount ? `<div><span>${esc(bi(locale, 'الخصم', 'Discount'))}${order.discount_kind === 'percent' ? ` (${order.discount_value}%)` : ''}</span><strong>-${esc(money(order.discount))}</strong></div>` : ''}
    ${order.tax ? `<div><span>${esc(bi(locale, 'الضريبة', 'Tax'))}${order.tax_rate ? ` (${order.tax_rate}%)` : ''}</span><strong>${esc(money(order.tax))}</strong></div>` : ''}
    <div class="print-grand"><span>${esc(bi(locale, 'الإجمالي', 'Total'))}</span><strong>${esc(money(order.total))}</strong></div>
  </div>
  <p class="print-small print-foot">${esc(bi(locale, 'الدفع عند الاستلام. الأسعار بالجنيه المصري.', 'Cash on delivery. Prices in Egyptian pounds.'))}</p>`;
  return shell({ locale, store, branding, tenantId, title: `${order.number}`, size: 'a4', body });
}

const RECEIPT_METHOD = { cash: 'كاش', card: 'كارت', wallet: 'محفظة', cod: 'عند الاستلام', manual_transfer: 'تحويل بنكي' };

/**
 * An 80 mm till receipt.
 *
 * A counter sale carries three things an online order does not: the payment
 * method, what the customer handed over, and the change they got back. They are
 * printed from the recorded sale, never recomputed here, so the paper and the
 * drawer always say the same number.
 */
function receipt80({ locale, store, branding, tenantId, order }) {
  const pos = order.pos || null;
  const rows = order.items
    .map(
      (item) => `<tr>
        <td>${esc(item.name)}</td>
        <td>${item.quantity}</td>
        <td>${esc(money(item.line_total))}</td>
      </tr>`
    )
    .join('');
  const label = pos ? bi(locale, 'فاتورة', 'Invoice') : bi(locale, 'طلب', 'Order');
  const paymentLine = pos
    ? `<div><span>${esc(bi(locale, 'الدفع', 'Payment'))}</span><strong>${esc(RECEIPT_METHOD[pos.method] || pos.method)}</strong></div>
       ${pos.method === 'cash' ? `<div><span>${esc(bi(locale, 'المستلم', 'Tendered'))}</span><strong>${esc(money(pos.tendered))}</strong></div>
       <div><span>${esc(bi(locale, 'الباقي', 'Change'))}</span><strong>${esc(money(pos.change_due))}</strong></div>` : ''}`
    : '';
  const id = identity(store, branding);
  const body = `
  <div class="print-receipt-head">
    <div class="print-store">${esc(id.name)}</div>
    ${id.phone ? `<div class="print-small" dir="ltr">${esc(id.phone)}</div>` : ''}
  </div>
  <div class="print-receipt-meta">
    <div>${esc(label)} <strong dir="ltr">${esc(order.number)}</strong></div>
    <div>${esc(dateTime(order.created_at, locale))}</div>
  </div>
  ${pos ? `<div class="print-receipt-meta"><div>${esc(bi(locale, 'الكاشير', 'Cashier'))}: ${esc(pos.cashier_name || '')}</div>${order.phone ? `<div dir="ltr">${esc(order.phone)}</div>` : ''}</div>` : ''}
  <table class="print-table print-receipt-table">
    <tbody>${rows}</tbody>
  </table>
  <div class="print-totals">
    ${pos ? '' : `<div><span>${esc(bi(locale, 'الشحن', 'Shipping'))}</span><strong>${esc(money(order.shipping_fee))}</strong></div>`}
    ${order.discount
      ? `<div><span>${esc(bi(locale, 'المجموع قبل الخصم', 'Subtotal'))}</span><strong>${esc(money(order.subtotal))}</strong></div>
         <div><span>${esc(bi(locale, 'الخصم', 'Discount'))}${order.discount_kind === 'percent' ? ` (${order.discount_value}%)` : ''}</span><strong>-${esc(money(order.discount))}</strong></div>`
      : ''}
    <div class="print-grand"><span>${esc(bi(locale, 'الإجمالي', 'Total'))}</span><strong>${esc(money(order.total))}</strong></div>
    ${paymentLine}
  </div>
  <p class="print-small print-foot">${esc(pos
    ? bi(locale, 'الاستبدال أو الإرجاع برقم الفاتورة دي. شكرًا.', 'Returns or exchanges with this invoice number. Thank you.')
    : bi(locale, 'شكرًا لطلبك.', 'Thank you.'))}</p>`;
  return shell({ locale, store, branding, tenantId, title: `${order.number}`, size: 'receipt', body, showHead: false });
}

/**
 * A waybill: the paper the courier takes away.
 *
 * It prints the carrier's own tracking number, the shop, the customer and the
 * cash the courier must collect. Nothing on it is a placeholder: an empty field
 * means the merchant has not recorded that value yet, and it stays empty.
 */
function waybill({ locale, store, branding, tenantId, order, shipment }) {
  const id = identity(store, branding);
  const body = `
  <div class="print-receipt-head">
    <div class="print-store">${esc(id.name)}</div>
    ${id.phone ? `<div class="print-small" dir="ltr">${esc(id.phone)}</div>` : ''}
  </div>
  <h1 class="print-title">${esc(bi(locale, 'بوليصة شحن', 'Waybill'))}</h1>
  <div class="print-meta">
    <div><span>${esc(bi(locale, 'الشركة', 'Carrier'))}</span><strong>${esc(shipment.carrier_name || shipment.carrier_code || '—')}</strong></div>
    <div><span>${esc(bi(locale, 'رقم البوليصة', 'Waybill'))}</span><strong dir="ltr">${esc(shipment.tracking_number || '—')}</strong>${shipment.tracking_number ? `<div class="print-barcode">${barcode.svg(shipment.tracking_number, { height: 10, scale: 2, includetext: false })}</div>` : ''}</div>
    <div><span>${esc(bi(locale, 'الطلب', 'Order'))}</span><strong dir="ltr">${esc(order ? order.number : '—')}</strong></div>
    <div><span>${esc(bi(locale, 'التاريخ', 'Date'))}</span><strong>${esc(dateTime(shipment.created_at, locale))}</strong></div>
  </div>
  <div class="print-meta">
    <div><span>${esc(bi(locale, 'العميل', 'Customer'))}</span><strong>${esc(order ? order.customer_name : '—')}</strong></div>
    <div><span>${esc(bi(locale, 'الموبايل', 'Phone'))}</span><strong dir="ltr">${esc(order ? order.phone : '—')}</strong></div>
    <div><span>${esc(bi(locale, 'العنوان', 'Address'))}</span><strong>${esc(order ? [order.city, order.address].filter(Boolean).join(' — ') : '—')}</strong></div>
  </div>
  <table class="print-table">
    <thead><tr>
      <th>${esc(bi(locale, 'المنتج', 'Product'))}</th>
      <th>${esc(bi(locale, 'الكمية', 'Qty'))}</th>
    </tr></thead>
    <tbody>${(order ? order.items : []).map((item) => `<tr><td>${esc(item.name)}</td><td>${item.quantity}</td></tr>`).join('')}</tbody>
  </table>
  <div class="print-totals">
    <div class="print-grand"><span>${esc(bi(locale, 'المطلوب تحصيله', 'Cash to collect'))}</span><strong>${esc(money(shipment.cod_amount || 0))}</strong></div>
  </div>
  <p class="print-small print-foot">${esc(bi(locale, 'البوليصة دي مربوطة برقم الشحنة عند الشركة. الحالة آخر مرة اتعرفت عليها محفوظة على الشحنة.', 'This waybill is tied to the carrier tracking number. The last known status is stored on the shipment.'))}</p>`;
  return shell({ locale, store, branding, tenantId, title: `${shipment.tracking_number || 'waybill'}`, size: 'a4', body, showHead: false });
}

/**
 * The documents the platform itself issues to a tenant: a subscription invoice
 * and a payment receipt.
 *
 * These are the only printed documents that carry the provider's block, because
 * these are the only ones addressed to the tenant rather than to his customer.
 * Nothing of ours ever appears on an invoice, a receipt or a waybill that a
 * shopper, a cashier or a courier holds.
 */
const PROVIDER = { name: 'ZENO', person: 'Programmer Mohamed Fathy', phone: '01215397276', tel: '+201215397276' };

function providerBlock(locale) {
  return `<div class="print-provider">
    <div class="print-provider-name" dir="ltr">${esc(PROVIDER.name)}</div>
    <div class="print-small">${esc(PROVIDER.person)}</div>
    <div class="print-small"><a href="tel:${attr(PROVIDER.tel)}" dir="ltr">${esc(PROVIDER.phone)}</a></div>
    <div class="print-small">${esc(bi(locale, 'للتواصل بشأن هذه الفاتورة', 'For anything about this document'))}</div>
  </div>`;
}

function platformShell({ locale, title, body }) {
  const dir = locale === 'en' ? 'ltr' : 'rtl';
  return `<!doctype html>
<html lang="${locale}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<link rel="stylesheet" href="/assets/print.css">
<script src="/assets/print.js" defer></script>
</head>
<body class="print">
<div class="print-actions">
  <button type="button" data-print>${esc(bi(locale, 'طباعة', 'Print'))}</button>
</div>
<div class="print-sheet">${body}</div>
</body></html>`;
}

function platformInvoice({ locale, invoice }) {
  const rows = (invoice.items || [])
    .map(
      (item) => `<tr>
        <td>${esc(item.description)}</td>
        <td>${item.quantity}</td>
        <td>${esc(money(item.amount, invoice.currency))}</td>
      </tr>`
    )
    .join('');
  const body = `
  <div class="print-head print-head-provider">
    <div>
      <div class="print-store">${esc(bi(locale, 'فاتورة اشتراك', 'Subscription invoice'))}</div>
      <div class="print-small">${esc(bi(locale, 'إلى', 'To'))}: ${esc(invoice.tenant_name || '—')}</div>
    </div>
    ${providerBlock(locale)}
  </div>
  <h1 class="print-title">${esc(invoice.number)}</h1>
  <div class="print-meta">
    <div><span>${esc(bi(locale, 'العميل', 'Tenant'))}</span><strong>${esc(invoice.tenant_name || '—')}</strong></div>
    <div><span>${esc(bi(locale, 'الباقة', 'Plan'))}</span><strong>${esc(locale === 'en' ? invoice.plan_name_en || '—' : invoice.plan_name_ar || '—')}</strong></div>
    <div><span>${esc(bi(locale, 'الإصدار', 'Issued'))}</span><strong>${esc(dateTime(invoice.issued_at, locale))}</strong></div>
    <div><span>${esc(bi(locale, 'الاستحقاق', 'Due'))}</span><strong>${esc(dateTime(invoice.due_at, locale))}</strong></div>
  </div>
  <table class="print-table">
    <thead><tr>
      <th>${esc(bi(locale, 'البيان', 'Description'))}</th>
      <th>${esc(bi(locale, 'الكمية', 'Qty'))}</th>
      <th>${esc(bi(locale, 'الإجمالي', 'Amount'))}</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="print-totals">
    <div><span>${esc(bi(locale, 'قبل الخصم', 'Subtotal'))}</span><strong>${esc(money(invoice.subtotal, invoice.currency))}</strong></div>
    ${invoice.discount ? `<div><span>${esc(bi(locale, 'الخصم', 'Discount'))}</span><strong>-${esc(money(invoice.discount, invoice.currency))}</strong></div>` : ''}
    <div class="print-grand"><span>${esc(bi(locale, 'الإجمالي', 'Total'))}</span><strong>${esc(money(invoice.total, invoice.currency))}</strong></div>
  </div>
  ${invoice.notes ? `<p class="print-small">${esc(invoice.notes)}</p>` : ''}
  <p class="print-small print-foot">${esc(bi(locale, 'الدفع بتحويل بنكي أو نقدي، ويُأكَّد يدوياً. الأسعار بالجنيه المصري.', 'Paid by bank transfer or cash, confirmed by hand. Prices in Egyptian pounds.'))}</p>`;
  return platformShell({ locale, title: `${PROVIDER.name} · ${invoice.number}`, body });
}

function platformReceipt({ locale, invoice, payment }) {
  const body = `
  <div class="print-head print-head-provider">
    <div>
      <div class="print-store">${esc(bi(locale, 'إيصال استلام دفعة', 'Payment receipt'))}</div>
      <div class="print-small">${esc(bi(locale, 'من', 'From'))}: ${esc(invoice.tenant_name || '—')}</div>
    </div>
    ${providerBlock(locale)}
  </div>
  <h1 class="print-title">${esc(payment.reference || invoice.number)}</h1>
  <div class="print-meta">
    <div><span>${esc(bi(locale, 'العميل', 'Tenant'))}</span><strong>${esc(invoice.tenant_name || '—')}</strong></div>
    <div><span>${esc(bi(locale, 'الفاتورة', 'Invoice'))}</span><strong dir="ltr">${esc(invoice.number)}</strong></div>
    <div><span>${esc(bi(locale, 'الطريقة', 'Method'))}</span><strong>${esc(payment.method === 'cash' ? bi(locale, 'نقدي', 'Cash') : bi(locale, 'تحويل بنكي', 'Bank transfer'))}</strong></div>
    <div><span>${esc(bi(locale, 'التاريخ', 'Date'))}</span><strong>${esc(dateTime(payment.created_at, locale))}</strong></div>
  </div>
  <div class="print-totals">
    <div class="print-grand"><span>${esc(bi(locale, 'المبلغ المستلم', 'Amount received'))}</span><strong>${esc(money(payment.amount, payment.currency || invoice.currency))}</strong></div>
  </div>
  <p class="print-small print-foot">${esc(bi(locale, 'الإيصال ده للمبلغ المستلم بس، والفترة المدفوعة موضّحة على الفاتورة.', 'This receipt covers the amount received; the period it pays for is on the invoice.'))}</p>`;
  return platformShell({ locale, title: `${PROVIDER.name} · ${payment.reference || invoice.number}`, body });
}

module.exports = { invoiceA4, receipt80, waybill, platformInvoice, platformReceipt };
