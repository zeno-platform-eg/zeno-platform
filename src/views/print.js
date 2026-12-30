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
const { esc, attr, money, date, dateTime } = require('./layout');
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
 * It is the shipping company's own document, not the shop's: its brand at the
 * top, its number, and the barcode that number scans to. A courier reads four
 * things at a door — who, where, how much cash, and who signs for it — so those
 * four are large and everything else is small.
 *
 * Two shapes come out of the same data: A4 for the office printer, and a
 * 100 × 150 mm thermal label that a courier can stick on the parcel. Neither
 * invents a value: a field the desk has not recorded prints as an em dash.
 */
function piecesLabel(count, locale) {
  if (!count) return '—';
  return `${count} ${bi(locale, 'قطعة', 'pcs')}`;
}

function weightLabel(grams, locale) {
  const value = Number(grams || 0);
  if (!value) return '—';
  if (value >= 1000) return `${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)} ${bi(locale, 'كجم', 'kg')}`;
  return `${value} ${bi(locale, 'جم', 'g')}`;
}

/** The receiver: the block a courier reads at a door, so it is the biggest. */
function receiverBlock(locale, receiver) {
  return `<section class="wb-block wb-receiver">
    <span class="wb-label">${esc(bi(locale, 'المُرسل إليه', 'Deliver to'))}</span>
    <strong class="wb-name">${esc(receiver.name || '—')}</strong>
    ${receiver.phone ? `<div class="wb-phone" dir="ltr">${esc(receiver.phone)}</div>` : ''}
    ${receiver.area ? `<div class="wb-area">${esc(receiver.area)}</div>` : ''}
    ${receiver.address ? `<div class="wb-address">${esc(receiver.address)}</div>` : ''}
  </section>`;
}

/** The cash, in a band across the sheet: the one figure read at a door. */
function codBand(locale, amount, { label = null } = {}) {
  return `<section class="wb-block wb-cod">
    <span class="wb-label">${esc(label || bi(locale, 'المطلوب تحصيله', 'Cash to collect'))}</span>
    <strong>${esc(money(amount || 0))}</strong>
  </section>`;
}

function factsRow(locale, doc) {
  const { shipment, order, merchant } = doc;
  const items = doc.items || [];
  const pieces = items.reduce((total, item) => total + Number(item.quantity || 0), 0);
  const receiverArea = order ? [order.city, order.area].filter(Boolean).join(' — ') : '';
  const facts = [
    [bi(locale, 'عدد القطع', 'Pieces'), piecesLabel(pieces, locale)],
    [bi(locale, 'الوزن', 'Weight'), weightLabel(shipment.weight_g, locale)],
    [bi(locale, 'المنطقة', 'Zone'), doc.zone || receiverArea || '—'],
    [bi(locale, 'رقم الطلب', 'Order'), order ? order.number : '—'],
    [bi(locale, 'التاريخ', 'Date'), date(shipment.created_at, locale)],
    [bi(locale, 'التاجر', 'Merchant'), (merchant && merchant.name) || shipment.merchant_name || '—']
  ];
  return `<section class="wb-facts">
    ${facts
      .map(([label, value]) => `<div class="wb-fact"><span class="wb-label">${esc(label)}</span><strong${/^\d/.test(String(value)) || /^[A-Z]{0,3}-?\d/.test(String(value)) ? ' dir="ltr"' : ''}>${esc(value)}</strong></div>`)
      .join('')}
  </section>`;
}

/** One waybill, A4: brand and barcode on top, then the parcel from the door back. */
function waybillBodyA4(locale, doc) {
  const { shipment, order, merchant, branding } = doc;
  const tracking = shipment.tracking_number || '';
  const items = doc.items || [];
  const receiver = {
    name: order ? order.customer_name : '',
    phone: order ? order.phone : '',
    area: order ? [order.city, order.area].filter(Boolean).join(' — ') : '',
    address: order ? order.address : ''
  };
  const senderName = (merchant && merchant.name) || shipment.merchant_name || (branding && branding.display_name) || '';
  const senderPhone = (merchant && merchant.phone) || (branding && branding.contact_phone) || '';
  const senderAddress = (merchant && [merchant.area, merchant.address].filter(Boolean).join(' — ')) || (branding && branding.address) || '';
  return `<article class="wb">
    <header class="wb-head">
      <div class="wb-brand">
        ${branding && branding.logo_url ? `<img class="wb-logo" src="${attr(branding.logo_url)}" alt="">` : ''}
        <div>
          <div class="wb-company">${esc((branding && branding.display_name) || senderName || '')}</div>
          ${branding && branding.contact_phone ? `<div class="wb-small" dir="ltr">${esc(branding.contact_phone)}</div>` : ''}
        </div>
      </div>
      <div class="wb-code">
        <div class="wb-title">${esc(bi(locale, 'بوليصة شحن', 'Waybill'))}</div>
        <div class="wb-number" dir="ltr">${esc(tracking || '—')}</div>
        ${tracking ? `<div class="wb-barcode">${barcode.svg(tracking, { height: 16, scale: 3, includetext: false })}</div>` : ''}
      </div>
    </header>

    ${receiverBlock(locale, receiver)}
    ${codBand(locale, shipment.cod_amount)}
    <section class="wb-block wb-sender">
      <span class="wb-label">${esc(bi(locale, 'المُرسل', 'From'))}</span>
      <strong>${esc(senderName || '—')}</strong>
      ${senderPhone ? `<span class="wb-inline" dir="ltr">${esc(senderPhone)}</span>` : ''}
      ${senderAddress ? `<span class="wb-inline">${esc(senderAddress)}</span>` : ''}
    </section>
    ${factsRow(locale, doc)}
    <section class="wb-line">
      <span class="wb-label">${esc(bi(locale, 'البيان', 'Contents'))}</span>
      <div>${esc(items.map((item) => `${item.name} × ${item.quantity}`).join(' · ') || '—')}</div>
    </section>
    <section class="wb-sign">
      <div><span class="wb-label">${esc(bi(locale, 'توقيع المستلم', 'Receiver signature'))}</span><i></i></div>
      <div><span class="wb-label">${esc(bi(locale, 'توقيع المندوب', 'Courier signature'))}</span><i></i></div>
    </section>
    <footer class="wb-foot">
      <span>${esc(bi(locale, 'لو الشحنة اتأخرت، كلّم المكتب وقول الرقم ده.', 'If the parcel is late, call the office and quote this number.'))}</span>
      <strong dir="ltr">${esc(tracking || '')}</strong>
    </footer>
  </article>`;
}

/**
 * The same parcel as a 100 × 150 mm thermal label.
 *
 * Only the receiver grows: on a label there is no room to be generous, so the
 * one block that absorbs the slack is the address the courier has to read.
 */
function waybillBodyLabel(locale, doc) {
  const { shipment, order, branding, merchant } = doc;
  const tracking = shipment.tracking_number || '';
  const items = doc.items || [];
  const pieces = items.reduce((total, item) => total + Number(item.quantity || 0), 0);
  const receiver = {
    name: order ? order.customer_name : '',
    phone: order ? order.phone : '',
    area: order ? [order.city, order.area].filter(Boolean).join(' — ') : '',
    address: order ? order.address : ''
  };
  return `<article class="wb wb-label-sheet">
    <header class="wb-label-head">
      <div class="wb-company">${esc((branding && branding.display_name) || '')}</div>
      <div class="wb-number" dir="ltr">${esc(tracking || '—')}</div>
    </header>
    ${tracking ? `<div class="wb-barcode wb-barcode-label">${barcode.svg(tracking, { height: 20, scale: 3, includetext: false })}</div>` : ''}
    ${receiverBlock(locale, receiver)}
    ${codBand(locale, shipment.cod_amount, { label: bi(locale, 'تحصيل', 'COD') })}
    <section class="wb-label-foot">
      <span>${esc(piecesLabel(pieces, locale))}</span>
      <span>${esc(weightLabel(shipment.weight_g, locale))}</span>
      <span>${esc((merchant && merchant.name) || shipment.merchant_name || '')}</span>
    </section>
    <div class="wb-label-sign"><span class="wb-label">${esc(bi(locale, 'توقيع المستلم', 'Signature'))}</span><i></i></div>
  </article>`;
}

function waybillPages({ locale, tenantId, title, size = 'a4', branding = null, docs = [] }) {
  const dir = locale === 'en' ? 'ltr' : 'rtl';
  const theme = tenantId ? `<link rel="stylesheet" href="/theme.css?t=${encodeURIComponent(tenantId)}">` : '';
  // The company's identity belongs to the document, not to each parcel: one
  // brand on the sheet, however many parcels the run carries.
  const pages = docs
    .map((doc) => {
      const sheet = { ...doc, branding: doc.branding || branding };
      return `<div class="print-sheet wb-page wb-page-${size}">${size === 'label' ? waybillBodyLabel(locale, sheet) : waybillBodyA4(locale, sheet)}</div>`;
    })
    .join('');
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
<body class="${size === 'label' ? 'label' : 'print'}">
<div class="print-actions">
  <span class="print-count">${esc(docs.length > 1 ? bi(locale, `${docs.length} بوليصات`, `${docs.length} waybills`) : '')}</span>
  <button type="button" data-print>${esc(bi(locale, 'طباعة', 'Print'))}</button>
</div>
${pages}
</body></html>`;
}

function waybill({ locale, tenantId, branding = null, docs = [], size = 'a4', title = '' }) {
  return waybillPages({ locale, tenantId, branding, title: title || (docs[0] && docs[0].shipment.tracking_number) || 'waybill', size, docs });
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

module.exports = { invoiceA4, receipt80, waybill, waybillPages, platformInvoice, platformReceipt };
