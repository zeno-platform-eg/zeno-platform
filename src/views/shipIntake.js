'use strict';
/**
 * الاستلام — the desk's own door.
 *
 * One screen, two ways in: a form a clerk fills for a walk-in parcel, and a
 * spreadsheet for the day's list. Both write the same record, and the page says
 * so instead of pretending they are two different things.
 *
 * The form is the page's first job, so it comes first on the page and it is the
 * only thing above the fold on a phone.
 */
const { esc, attr, table, field, money, dateTime } = require('./layout');
const { bi } = require('../core/i18n');

function errorList(errors) {
  const names = Object.values(errors || {});
  if (!names.length) return '';
  return `<div class="alert alert-danger intake-alert">
    ${names.map((message) => `<div>${esc(message)}</div>`).join('')}
  </div>`;
}

/**
 * The form.
 *
 * Every field the audit asked for is here, in the order a clerk reads a parcel
 * at the counter: who it goes to, where, from which merchant, what is inside,
 * and what the courier collects.
 */
function intakeForm(ctx, { values = {}, errors = {}, merchants = [] }) {
  const locale = ctx.locale;
  const v = values || {};
  return `<form method="post" action="/ship/intake" class="panel intake-form" id="new-shipment">
    ${errorList(errors)}
    <div class="panel-head">
      <h2>${esc(bi(locale, 'شحنة جديدة', 'New shipment'))}</h2>
      <span class="panel-sub">${esc(bi(locale, 'شحنة وصلت المكتب بإيدها — من غير طلب من أي متجر.', 'A parcel that reached the office by hand, with no shop order behind it.'))}</span>
    </div>
    <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
    <div class="form-grid">
      <div class="form-section">${esc(bi(locale, 'المستلم', 'The receiver'))}</div>
      ${field({ name: 'name', label: bi(locale, 'اسم العميل', 'Customer name'), value: v.name || '', error: errors.name, required: true, locale, placeholder: bi(locale, 'زي ما هو مكتوب على الشحنة', 'As written on the parcel') })}
      ${field({ name: 'phone', label: bi(locale, 'الموبايل', 'Phone'), type: 'tel', value: v.phone || '', error: errors.phone, required: true, locale, placeholder: '01012345678', hint: bi(locale, 'الرقم اللي المندوب هيكلمه.', 'The number the courier will call.') })}
      ${field({ name: 'governorate', label: bi(locale, 'المحافظة', 'Governorate'), value: v.governorate || '', error: errors.governorate, required: true, locale, placeholder: bi(locale, 'القليوبية', 'Qalyubia') })}
      ${field({ name: 'area', label: bi(locale, 'المنطقة أو المدينة', 'Area or city'), value: v.area || '', error: errors.area, locale, placeholder: bi(locale, 'بنها', 'Banha') })}
      <div class="span-2">${field({ name: 'address', label: bi(locale, 'العنوان', 'Address'), type: 'textarea', rows: 2, value: v.address || '', error: errors.address, required: true, locale, placeholder: bi(locale, 'الشارع، رقم العمارة، الدور، علامة مميزة', 'Street, building, floor, a landmark') })}</div>

      <div class="form-section">${esc(bi(locale, 'اللي باع', 'Where it came from'))}</div>
      ${field({ name: 'merchant_id', label: bi(locale, 'التاجر من قايمة الشركة', 'Merchant from the company list'), type: 'select', value: v.merchant_id || '', locale, options: [{ value: '', label: bi(locale, 'بدون تاجر', 'No merchant') }].concat(merchants.map((merchant) => ({ value: merchant.id, label: merchant.name }))) })}
      ${field({ name: 'merchant_name', label: bi(locale, 'أو اكتب اسم التاجر', 'Or type the merchant'), value: v.merchant_name || '', locale, hint: bi(locale, 'لو التاجر مش مسجل عندك لسه.', 'When the merchant is not in your list yet.') })}

      <div class="form-section">${esc(bi(locale, 'اللي جوه الشحنة', 'What is inside'))}</div>
      <div class="span-2">${field({ name: 'product', label: bi(locale, 'المنتج أو البيان', 'Product'), value: v.product || '', error: errors.product, required: true, locale, placeholder: bi(locale, 'فستان قطن مقاس M', 'Cotton dress, size M') })}</div>
      ${field({ name: 'quantity', label: bi(locale, 'الكمية', 'Quantity'), type: 'number', value: v.quantity || 1, error: errors.quantity, required: true, locale })}
      ${field({ name: 'weight_g', label: bi(locale, 'الوزن بالجرام (اختياري)', 'Weight in grams (optional)'), type: 'number', value: v.weight_g || '', locale, hint: bi(locale, 'بيطبع على البوليصة.', 'Printed on the waybill.') })}

      <div class="form-section">${esc(bi(locale, 'الفلوس', 'The money'))}</div>
      ${field({ name: 'price', label: bi(locale, 'سعر المنتج', 'Product price'), type: 'number', value: v.price === undefined ? '' : v.price, locale })}
      ${field({ name: 'shipping', label: bi(locale, 'سعر الشحن', 'Shipping price'), type: 'number', value: v.shipping === undefined ? '' : v.shipping, locale })}
      ${field({ name: 'cod', label: bi(locale, 'المطلوب تحصيله (COD)', 'Cash to collect (COD)'), type: 'number', value: v.cod === undefined || v.cod === null ? '' : v.cod, locale, hint: bi(locale, 'سيبها فاضية والمكتب يحسبها: سعر المنتج × الكمية + الشحن.', 'Leave it empty and the office adds it up: price × quantity + shipping.') })}
      <div class="span-2">${field({ name: 'notes', label: bi(locale, 'ملاحظات (اختياري)', 'Notes (optional)'), value: v.notes || '', locale, placeholder: bi(locale, 'اتصل قبل الوصول، العميل مش بيرد بعد الضهر…', 'Call before arriving, the customer does not answer after noon…') })}</div>
    </div>
    <div class="form-actions">
      <button class="btn btn-primary" type="submit">${esc(bi(locale, 'سجّل الشحنة', 'Record the shipment'))}</button>
      <a class="btn btn-ghost" href="/ship">${esc(bi(locale, 'رجوع للشحنات', 'Back to shipments'))}</a>
    </div>
  </form>`;
}

/**
 * The day's list.
 *
 * A file, or the same rows pasted in: a branch that has the list in a message
 * gets to paste it, and one that has it in Excel uploads it. The template is a
 * download, so the columns are never a guess.
 */
function importForm(ctx) {
  const locale = ctx.locale;
  return `<form method="post" action="/ship/intake/import" class="panel intake-import" data-intake-import data-csrf="${attr(ctx.csrf || '')}">
    <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
    <div class="panel-head">
      <h2>${esc(bi(locale, 'استيراد قايمة اليوم', "Import the day's list"))}</h2>
      <span class="panel-sub">${esc(bi(locale, 'ملف Excel أو CSV — كل سطر شحنة.', 'An Excel or CSV file — one parcel per row.'))}</span>
    </div>
    <div class="form-grid">
      <label class="field">
        <span class="field-label">${esc(bi(locale, 'الملف', 'The file'))}</span>
        <input type="file" name="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
        <span class="field-hint">${esc(bi(locale, 'أول سطر هو أسماء الأعمدة. نزّل القالب لو مش متأكد.', 'The first row is the column names. Download the template if you are unsure.'))}</span>
      </label>
      <div class="field">
        <span class="field-label">${esc(bi(locale, 'أو الزق الصفوف', 'Or paste the rows'))}</span>
        <a class="btn btn-ghost btn-sm" href="/ship/intake/template.csv">${esc(bi(locale, 'نزّل القالب', 'Download the template'))}</a>
        <span class="field-hint">${esc(bi(locale, 'نفس أعمدة القالب، مفصولة بفاصلة.', 'The template columns, comma separated.'))}</span>
      </div>
      <div class="span-2">
        <label class="field">
          <span class="field-label">${esc(bi(locale, 'الصفوف', 'The rows'))}</span>
          <textarea name="rows" rows="4" placeholder="${attr('اسم العميل,الموبايل,المحافظة,المنطقة,العنوان,التاجر,المنتج,الكمية,السعر,سعر الشحن,التحصيل')}"></textarea>
          <span class="field-hint">${esc(bi(locale, 'لو رفعت ملف، سيب الخانة دي فاضية.', 'If you upload a file, leave this empty.'))}</span>
        </label>
      </div>
    </div>
    <p class="intake-status" data-import-status></p>
    <div class="form-actions">
      <button class="btn btn-primary" type="submit">${esc(bi(locale, 'اقرا القايمة وسجّل الشحنات', 'Read the list and record the parcels'))}</button>
      <span class="muted">${esc(bi(locale, 'السطر اللي فيه مشكلة بيتقال عليه، وباقي القايمة بتتسجل.', 'A row with a problem is reported, and the rest of the list still lands.'))}</span>
    </div>
  </form>`;
}

/** The parcels the desk wrote itself, newest first. */
function recentPanel(ctx, rows) {
  const locale = ctx.locale;
  const list = table({
    columns: [
      { label: bi(locale, 'البوليصة', 'Waybill') },
      { label: bi(locale, 'العميل', 'Customer') },
      { label: bi(locale, 'المكان', 'Where') },
      { label: bi(locale, 'التاجر', 'Merchant') },
      { label: bi(locale, 'تحصيل', 'COD'), align: 'end' },
      { label: bi(locale, 'الوقت', 'When') },
      { label: '', align: 'end' }
    ],
    rows: rows.map((row) => [
      `<span class="mono" dir="ltr">${esc(row.tracking_number || '—')}</span>`,
      `<strong>${esc(row.customer_name)}</strong><div class="muted mono" dir="ltr">${esc(row.phone || '')}</div>`,
      esc([row.city, row.area].filter(Boolean).join(' — ') || '—'),
      esc(row.merchant_name || '—'),
      esc(money(row.cod_amount)),
      esc(dateTime(row.created_at, locale)),
      `<a class="btn btn-secondary btn-sm" href="/ship/waybills/${attr(row.id)}">${esc(bi(locale, 'البوليصة', 'Waybill'))}</a>`
    ]),
    empty: bi(locale, 'مفيش شحنات اتسجلت في المكتب لسه.', 'No parcel has been recorded at the office yet.')
  });
  return `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'آخر اللي اتسجل في المكتب', 'Last recorded at the office'))}</h2></div>
    ${list}
  </div>`;
}

function intakePage(ctx, { values = {}, errors = {}, merchants = [], recent = [] } = {}) {
  const locale = ctx.locale;
  return `<div class="intake-grid">
    ${intakeForm(ctx, { values, errors, merchants })}
    ${importForm(ctx)}
  </div>
  ${recentPanel(ctx, recent)}`;
}

module.exports = { intakePage, intakeForm, importForm, recentPanel };
