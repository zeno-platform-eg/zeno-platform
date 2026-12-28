'use strict';
/**
 * Courier screens: sign in, my day, my parcels, my money.
 *
 * Everything shown here comes from the courier endpoints, read from the
 * shipments he actually carries. No number is typed into this file.
 */
const { esc, attr, money } = require('./layout');
const { bi } = require('../core/i18n');

const STATUS_LABEL = {
  pending: ['مستنية الاستلام', 'Not collected'],
  out_for_delivery: ['في الطريق', 'Out for delivery'],
  delivered: ['اتسلّمت', 'Delivered'],
  refused: ['العميل رفض', 'Refused'],
  postponed: ['مؤجلة', 'Postponed'],
  cancelled: ['ملغاة', 'Cancelled'],
  returned: ['رجعت للمخزن', 'Returned']
};

function statusLabel(locale, status) {
  const pair = STATUS_LABEL[status] || [status, status];
  return bi(locale, pair[0], pair[1]);
}

function loginPage({ locale, error = '', phone = '', csrf }) {
  const dir = locale === 'en' ? 'ltr' : 'rtl';
  return `<!doctype html>
<html lang="${locale}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#071022">
<title>${esc(bi(locale, 'دخول المناديب', 'Courier sign-in'))}</title>
<link rel="stylesheet" href="/assets/styles.css">
<link rel="stylesheet" href="/assets/courier.css">
<link rel="stylesheet" href="/assets/brand.css">
<link rel="stylesheet" href="/assets/ui.css">
</head>
<body class="courier cour-login-body">
<main class="cour-login">
  <div class="cour-login-card">
    <h1>${esc(bi(locale, 'دخول المناديب', 'Courier sign-in'))}</h1>
    <p class="cour-login-sub">${esc(bi(locale, 'الرقم ورمز الدخول اللي المتجر أعطاهم لك.', 'The phone number and PIN your store gave you.'))}</p>
    ${error ? `<div class="cour-flash cour-flash-error">${esc(error)}</div>` : ''}
    <form method="post" action="/courier/login" class="cour-form">
      <input type="hidden" name="_csrf" value="${attr(csrf)}">
      <label class="cour-field">
        <span>${esc(bi(locale, 'رقم الموبايل', 'Phone number'))}</span>
        <input type="tel" name="phone" inputmode="tel" autocomplete="tel" required value="${attr(phone)}" placeholder="01xxxxxxxxx">
      </label>
      <label class="cour-field">
        <span>${esc(bi(locale, 'رمز الدخول', 'PIN'))}</span>
        <input type="password" name="pin" inputmode="numeric" autocomplete="current-password" required maxlength="8" pattern="[0-9]*">
      </label>
      <button class="cour-btn cour-btn-primary" type="submit">${esc(bi(locale, 'دخول', 'Sign in'))}</button>
    </form>
    <p class="cour-login-foot">${esc(bi(locale, 'نسيت رمز الدخول؟ اطلبه من المتجر.', 'Forgot the PIN? Ask your store.'))}</p>
  </div>
</main>
</body>
</html>`;
}

function stat(label, value, hint = '') {
  return `<div class="cour-stat"><span class="cour-stat-label">${esc(label)}</span><strong class="cour-stat-value">${esc(String(value))}</strong>${hint ? `<span class="cour-stat-hint">${esc(hint)}</span>` : ''}</div>`;
}

function parcelCard(locale, shipment, { actions = false, csrf = '' } = {}) {
  const phone = shipment.customer_phone ? String(shipment.customer_phone) : '';
  const call = phone
    ? `<a class="cour-call" href="tel:${attr(phone.replace(/[^\d+]/g, ''))}">${esc(bi(locale, 'اتصل', 'Call'))} ${esc(phone)}</a>`
    : '';
  const address = [shipment.customer_address, shipment.customer_city].filter(Boolean).join('، ');
  const buttons = actions
    ? `<form method="post" action="/courier/orders/${attr(shipment.id)}/status" class="cour-actions">
         <input type="hidden" name="_csrf" value="${attr(csrf)}">
         <button class="cour-btn cour-btn-ok" type="submit" name="status" value="delivered">${esc(bi(locale, 'اتسلّمت', 'Delivered'))}</button>
         <button class="cour-btn cour-btn-no" type="submit" name="status" value="refused">${esc(bi(locale, 'رفض', 'Refused'))}</button>
         <button class="cour-btn cour-btn-later" type="submit" name="status" value="postponed">${esc(bi(locale, 'تأجيل', 'Later'))}</button>
         <label class="cour-note"><span>${esc(bi(locale, 'ملاحظة (اختياري)', 'Note (optional)'))}</span>
           <input type="text" name="note" maxlength="200" placeholder="${attr(bi(locale, 'مثال: مش بيرد', 'e.g. not answering'))}"></label>
       </form>`
    : '';
  return `<article class="cour-card">
    <div class="cour-card-top">
      <strong class="cour-order">${esc(shipment.order_number || shipment.tracking_number || '—')}</strong>
      <span class="cour-badge cour-badge-${esc(shipment.status)}">${esc(statusLabel(locale, shipment.status))}</span>
    </div>
    <div class="cour-customer">${esc(shipment.customer_name || bi(locale, 'عميل', 'Customer'))}</div>
    ${address ? `<div class="cour-address">${esc(address)}</div>` : ''}
    <div class="cour-cod">${esc(bi(locale, 'المطلوب تحصيله', 'Cash to collect'))}: <strong>${esc(money(shipment.cod_amount || 0))}</strong></div>
    ${call}
    ${buttons}
  </article>`;
}

function todayPage({ locale, courier, today, open, carried }) {
  const stats = `<div class="cour-stats">
    ${stat(bi(locale, 'معاك دلوقتي', 'With you now'), (carried && carried.open) || 0)}
    ${stat(bi(locale, 'سلّمت النهاردة', 'Delivered today'), today.counts.delivered || 0)}
    ${stat(bi(locale, 'حصّلت النهاردة', 'Collected today'), money(today.money.collected || 0))}
    ${stat(bi(locale, 'المطلوب تسليمه', 'To hand back'), money(today.money.required || 0), `${bi(locale, 'بعد عمولتك', 'after your commission')} ${money(today.money.commission || 0)}`)}
  </div>`;
  const list = open.length
    ? open.map((shipment) => parcelCard(locale, shipment, { actions: true })).join('')
    : `<div class="cour-empty">${esc(bi(locale, 'مفيش شحنات معاك دلوقتي. أول ما المتجر يسلّمك شحنة هتلاقيها هنا.', 'No parcels with you right now. They show up here as soon as the store assigns one.'))}</div>`;
  return `${stats}
  <h2 class="cour-section">${esc(bi(locale, 'شحنات معاك', 'Parcels with you'))}</h2>
  ${list}`;
}

function ordersPage({ locale, shipments }) {
  const list = shipments.length
    ? shipments.map((shipment) => parcelCard(locale, shipment)).join('')
    : `<div class="cour-empty">${esc(bi(locale, 'مفيش شحنات لسه.', 'No parcels yet.'))}</div>`;
  return list;
}

function moneyPage({ locale, money: totals, delivered }) {
  const rows = delivered.length
    ? delivered
        .map(
          (shipment) => `<tr>
            <td>${esc(shipment.order_number || '—')}</td>
            <td>${esc(shipment.customer_name || '')}</td>
            <td>${esc(money(shipment.cod_collected || shipment.cod_amount || 0))}</td>
          </tr>`
        )
        .join('')
    : '';
  const table = delivered.length
    ? `<div class="cour-table-wrap"><table class="cour-table">
         <thead><tr>
           <th>${esc(bi(locale, 'الطلب', 'Order'))}</th>
           <th>${esc(bi(locale, 'العميل', 'Customer'))}</th>
           <th>${esc(bi(locale, 'حصّلت', 'Collected'))}</th>
         </tr></thead>
         <tbody>${rows}</tbody>
       </table></div>`
    : `<div class="cour-empty">${esc(bi(locale, 'لسه ما سلّمتش شحنات، فأول ما تسلّم هيتحسب هنا.', 'Nothing delivered yet, so nothing is counted here.'))}</div>`;
  const stats = `<div class="cour-stats">
    ${stat(bi(locale, 'إجمالي اللي حصّلته', 'Total collected'), money(totals.collected || 0))}
    ${stat(bi(locale, 'عمولتك', 'Your commission'), money(totals.commission || 0))}
    ${stat(bi(locale, 'المطلوب تسليمه', 'To hand back'), money(totals.required || 0))}
    ${stat(bi(locale, 'رصيد قبل كده', 'Opening balance'), money(totals.opening_balance || 0))}
  </div>`;
  return `${stats}
  <h2 class="cour-section">${esc(bi(locale, 'شحنات سلّمتها', 'Parcels you delivered'))}</h2>
  ${table}`;
}

module.exports = { loginPage, todayPage, ordersPage, moneyPage, statusLabel };
