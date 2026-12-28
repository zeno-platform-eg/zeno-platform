'use strict';
/**
 * Merchants inside Ship: the parties who hand the shipping company parcels.
 *
 * Each one has his own price per parcel, his own opening balance and his own
 * statement, computed from the shipments that carry his id.
 */
const { esc, attr, money } = require('./layout');
const { bi } = require('../core/i18n');

function stat(label, value, hint = '') {
  return `<div class="stat"><span class="stat-label">${esc(label)}</span><strong class="stat-value">${esc(String(value))}</strong>${hint ? `<span class="stat-hint">${esc(hint)}</span>` : ''}</div>`;
}

function merchantsPage(ctx, { merchants = [], rows = [] }) {
  const locale = ctx.locale;
  const csrf = ctx.csrf;
  const form = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'تاجر جديد', 'New merchant'))}</h2>
      <span class="muted">${esc(bi(locale, 'سعر الشحنة والرصيد الافتتاحي لكل تاجر على حدة', 'A parcel price and an opening balance per merchant'))}</span></div>
    <form method="post" action="/ship/merchants" class="form-grid">
      <input type="hidden" name="_csrf" value="${attr(csrf)}">
      <label class="field"><span class="field-label">${esc(bi(locale, 'اسم التاجر', 'Merchant name'))}</span><input type="text" name="name" required maxlength="80"></label>
      <label class="field"><span class="field-label">${esc(bi(locale, 'الموبايل', 'Phone'))}</span><input type="tel" name="phone" inputmode="tel"></label>
      <label class="field"><span class="field-label">${esc(bi(locale, 'سعر الشحنة', 'Price per parcel'))}</span><input type="number" name="shipping_rate" min="0" step="1" value="0"></label>
      <label class="field"><span class="field-label">${esc(bi(locale, 'رصيد افتتاحي', 'Opening balance'))}</span><input type="number" name="opening_balance" step="1" value="0"></label>
      <label class="field"><span class="field-label">${esc(bi(locale, 'المنطقة', 'Area'))}</span><input type="text" name="area" maxlength="80"></label>
      <label class="field"><span class="field-label">${esc(bi(locale, 'ملاحظات', 'Notes'))}</span><input type="text" name="notes" maxlength="300"></label>
      <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'أضف التاجر', 'Add merchant'))}</button></div>
    </form>
  </div>`;

  const table = merchants.length
    ? `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'التجار', 'Merchants'))}</h2>
        <span class="muted">${esc(bi(locale, 'الرصيد محسوب من شحناته', 'The balance is computed from his shipments'))}</span></div>
      <div class="table-wrap"><table class="table table-wide">
        <thead><tr>
          <th>${esc(bi(locale, 'التاجر', 'Merchant'))}</th>
          <th>${esc(bi(locale, 'الموبايل', 'Phone'))}</th>
          <th>${esc(bi(locale, 'سعر الشحنة', 'Per parcel'))}</th>
          <th>${esc(bi(locale, 'شحنات', 'Parcels'))}</th>
          <th>${esc(bi(locale, 'محصّل', 'Collected'))}</th>
          <th>${esc(bi(locale, 'شحن مستحق', 'Shipping due'))}</th>
          <th>${esc(bi(locale, 'الحساب', 'Balance'))}</th>
        </tr></thead>
        <tbody>${rows
          .map(
            (row) => `<tr>
              <td><a href="/ship/merchants/${attr(row.merchant.id)}">${esc(row.merchant.name)}</a></td>
              <td>${esc(row.merchant.phone || '—')}</td>
              <td>${esc(money(row.merchant.shipping_rate))}</td>
              <td>${row.counts.total}</td>
              <td>${esc(money(row.money.collected))}</td>
              <td>${esc(money(row.money.shipping))}</td>
              <td><strong>${esc(row.money.owed_to_merchant >= 0 ? `${bi(locale, 'له', 'due')} ${money(row.money.owed_to_merchant)}` : `${bi(locale, 'عليه', 'owes')} ${money(Math.abs(row.money.owed_to_merchant))}`)}</strong></td>
            </tr>`
          )
          .join('')}</tbody>
      </table></div></div>`
    : `<div class="panel"><div class="empty">${esc(bi(locale, 'مفيش تجار مسجلين. أضف أول تاجر من الفورم فوق.', 'No merchants yet. Add the first one above.'))}</div></div>`;

  return `${form}${table}`;
}

function merchantPage(ctx, { statement, unassigned = [], draft = null, enquiry = '' }) {
  const locale = ctx.locale;
  const csrf = ctx.csrf;
  const m = statement.merchant;
  const stats = `<div class="stats stats-4">
    ${stat(bi(locale, 'شحنات', 'Parcels'), statement.counts.total, `${statement.counts.delivered} ${bi(locale, 'اتسلّمت', 'delivered')}`)}
    ${stat(bi(locale, 'محصّل لحسابه', 'Collected'), money(statement.money.collected))}
    ${stat(bi(locale, 'شحن مستحق عليه', 'Shipping due'), money(statement.money.shipping))}
    ${stat(
      statement.money.owed_to_merchant >= 0 ? bi(locale, 'مستحق له', 'Owed to him') : bi(locale, 'مستحق عليه', 'He owes'),
      money(Math.abs(statement.money.owed_to_merchant)),
      `${bi(locale, 'رصيد افتتاحي', 'Opening')} ${money(statement.money.opening_balance)}`
    )}
  </div>`;

  const assign = unassigned.length
    ? `<form method="post" action="/ship/merchants/${attr(m.id)}/assign" class="inline-form">
        <input type="hidden" name="_csrf" value="${attr(csrf)}">
        <select name="shipment_id" required>
          <option value="">${esc(bi(locale, 'اختار شحنة', 'Pick a parcel'))}</option>
          ${unassigned.map((s) => `<option value="${attr(s.id)}">${esc(`${s.tracking_number || s.id} · ${s.customer_name || ''}`)}</option>`).join('')}
        </select>
        <button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'اربطها بالتاجر', 'Attach to merchant'))}</button>
      </form>`
    : `<p class="muted">${esc(bi(locale, 'مفيش شحنات من غير تاجر.', 'No unassigned parcels.'))}</p>`;

  const rows = statement.shipments.length
    ? statement.shipments
        .map(
          (s) => `<tr>
            <td>${esc(s.tracking_number || s.id)}</td>
            <td>${esc(s.customer_name || '—')}</td>
            <td>${esc(money(s.cod_amount || 0))}</td>
            <td>${esc(money(s.cod_collected || 0))}</td>
            <td>${esc(money(s.cost || m.shipping_rate || 0))}</td>
            <td>${esc(String(s.created_at || '').slice(0, 10))}</td>
          </tr>`
        )
        .join('')
    : '';

  const table = statement.shipments.length
    ? `<div class="table-wrap"><table class="table table-wide">
        <thead><tr>
          <th>${esc(bi(locale, 'التتبع', 'Tracking'))}</th>
          <th>${esc(bi(locale, 'المستلم', 'Recipient'))}</th>
          <th>${esc(bi(locale, 'تحصيل', 'COD'))}</th>
          <th>${esc(bi(locale, 'محصّل', 'Collected'))}</th>
          <th>${esc(bi(locale, 'شحن', 'Shipping'))}</th>
          <th>${esc(bi(locale, 'التاريخ', 'Date'))}</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`
    : `<div class="empty">${esc(bi(locale, 'مفيش شحنات مربوطة بالتاجر ده.', 'No parcels attached to this merchant yet.'))}</div>`;

  return `<div class="panel">
    <div class="panel-head"><h2>${esc(m.name)}</h2>
      <span class="muted">${esc(m.phone || '—')} · ${esc(bi(locale, 'سعر الشحنة', 'Per parcel'))} ${esc(money(m.shipping_rate))}</span></div>
    ${stats}
    <h3>${esc(bi(locale, 'اربط شحنة', 'Attach a parcel'))}</h3>
    ${assign}
  </div>
  <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'كشف حساب التاجر', 'Merchant statement'))}</h2></div>${table}</div>
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'رد على استفسار التاجر', 'Reply to his enquiry'))}</h2></div>
    <p class="muted">${esc(bi(locale, 'الصق استفساره، والمساعد يكتب رد من أرقام كشفه.', 'Paste his enquiry and the assistant drafts a reply from his own statement.'))}</p>
    ${draft && draft.notice ? `<div class="alert ${draft.text ? 'alert-ok' : 'alert-warn'}">${esc(draft.notice)}</div>` : ''}
    <form method="post" action="/ship/merchants/${attr(m.id)}/ai-reply">
      <input type="hidden" name="_csrf" value="${attr(csrf)}">
      <label>${esc(bi(locale, 'استفسار التاجر', 'His enquiry'))}<textarea class="input" name="enquiry" rows="3" required>${esc(enquiry || '')}</textarea></label>
      <button class="btn btn-primary" type="submit">${esc(bi(locale, 'اكتب الرد', 'Draft the reply'))}</button>
    </form>
    ${draft && draft.text ? `<h3>${esc(bi(locale, 'الرد المقترح', 'Suggested reply'))}</h3><p>${esc(draft.text)}</p>` : ''}
  </div>
  <p><a class="btn btn-secondary" href="/ship/merchants">${esc(bi(locale, 'رجوع للتجار', 'Back to merchants'))}</a></p>`;
}

module.exports = { merchantsPage, merchantPage };
