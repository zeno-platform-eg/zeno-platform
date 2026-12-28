'use strict';
/** Couriers: who is carrying what, and what he owes back at the end of it. */
const { esc, attr, money } = require('./layout');
const { bi } = require('../core/i18n');

function stat(label, value, hint = '') {
  return `<div class="stat"><span class="stat-label">${esc(label)}</span><strong class="stat-value">${esc(String(value))}</strong>${hint ? `<span class="stat-hint">${esc(hint)}</span>` : ''}</div>`;
}

function couriersPage(ctx, { couriers = [], rounds = [], unassigned = [] }) {
  const locale = ctx.locale;
  const csrf = ctx.csrf;

  const form = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'مندوب جديد', 'New courier'))}</h2>
      <span class="muted">${esc(bi(locale, 'العمولة لكل شحنة مسلّمة، والرصيد الافتتاحي هو اللي عليه من قبل.', 'Commission per delivered shipment; the opening balance is what he already owed.'))}</span></div>
    <form method="post" action="/ship/couriers" class="form-grid">
      <input type="hidden" name="_csrf" value="${attr(csrf)}">
      <label class="field"><span class="field-label">${esc(bi(locale, 'الاسم', 'Name'))}</span><input type="text" name="name" required maxlength="80"></label>
      <label class="field"><span class="field-label">${esc(bi(locale, 'الموبايل', 'Phone'))}</span><input type="tel" name="phone" inputmode="tel"></label>
      <label class="field"><span class="field-label">${esc(bi(locale, 'عمولة الشحنة', 'Commission per shipment'))}</span><input type="number" name="commission_per_order" min="0" step="0.01" value="0"></label>
      <label class="field"><span class="field-label">${esc(bi(locale, 'رصيد افتتاحي', 'Opening balance'))}</span><input type="number" name="opening_balance" step="0.01" value="0"></label>
      <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'أضف المندوب', 'Add courier'))}</button></div>
    </form>
  </div>`;

  const cards = couriers.length
    ? couriers
        .map((courier, i) => {
          const round = rounds[i] || { counts: {}, money: {} };
          const picker = unassigned.length
            ? `<form method="post" action="/ship/couriers/${attr(courier.id)}/assign" class="inline-form">
                 <input type="hidden" name="_csrf" value="${attr(csrf)}">
                 <select name="shipment_id" required>
                   <option value="">${esc(bi(locale, 'اختار شحنة', 'Pick a shipment'))}</option>
                   ${unassigned.map((s) => `<option value="${attr(s.id)}">${esc(`${s.tracking_number || s.id} · ${s.customer_name || ''}`)}</option>`).join('')}
                 </select>
                 <button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'سلّمها له', 'Assign'))}</button>
               </form>`
            : `<p class="muted">${esc(bi(locale, 'مفيش شحنات من غير مندوب.', 'No unassigned shipments.'))}</p>`;
          const login = `<form method="post" action="/ship/couriers/${attr(courier.id)}/login" class="courier-login">
            <input type="hidden" name="_csrf" value="${attr(csrf)}">
            <div class="courier-login-head">
              <strong>${esc(bi(locale, 'دخول بوابة المندوب', 'Courier portal sign-in'))}</strong>
              <span class="muted">${courier.has_login ? esc(bi(locale, 'مفعّل', 'Enabled')) : esc(bi(locale, 'مش مفعّل', 'Not set'))}</span>
            </div>
            <div class="courier-login-fields">
              <label class="field"><span class="field-label">${esc(bi(locale, 'رقم الدخول', 'Sign-in phone'))}</span>
                <input type="tel" name="phone" value="${attr(courier.phone || '')}" placeholder="01xxxxxxxxx" required></label>
              <label class="field"><span class="field-label">${esc(bi(locale, 'رمز الدخول (4-8 أرقام)', 'PIN (4-8 digits)'))}</span>
                <input type="password" name="pin" inputmode="numeric" maxlength="8" pattern="[0-9]{4,8}" placeholder="${courier.has_login ? '••••' : ''}"></label>
            </div>
            <p class="muted">${esc(bi(locale, 'لو الرمز متسجل، سيبه فاضي وهيفضل زي ما هو. المندوب بيدخل من صفحة دخول المناديب بالرقم والرمز.', 'If a PIN is already saved, leave it empty to keep it. The courier signs in at /courier with the phone and PIN.'))}</p>
            <div class="form-actions">
              <button class="btn btn-secondary btn-sm" type="submit" name="status" value="active">${esc(bi(locale, 'حفظ الدخول', 'Save sign-in'))}</button>
              ${courier.has_login ? `<button class="btn btn-secondary btn-sm" type="submit" name="status" value="disabled">${esc(bi(locale, 'إيقاف الدخول', 'Disable sign-in'))}</button>` : ''}
              <a class="btn btn-secondary btn-sm" href="/courier" target="_blank" rel="noopener">${esc(bi(locale, 'افتح بوابة المندوب', 'Open courier portal'))}</a>
            </div>
          </form>`;
          return `<div class="panel">
            <div class="panel-head"><h3>${esc(courier.name)}</h3>
              <span class="muted">${esc(courier.phone || '—')} · ${esc(bi(locale, 'عمولة', 'Commission'))} ${esc(money(courier.commission_per_order))}</span></div>
            <div class="stats stats-4">
              ${stat(bi(locale, 'معه دلوقتي', 'With him now'), round.counts.open || 0)}
              ${stat(bi(locale, 'سلّم', 'Delivered'), round.counts.delivered || 0)}
              ${stat(bi(locale, 'حصّل', 'Collected'), money(round.money.collected || 0))}
              ${stat(bi(locale, 'المطلوب منه', 'He owes back'), money(round.money.required || 0), `${bi(locale, 'عمولة', 'Commission')} ${money(round.money.commission || 0)}`)}
            </div>
            ${picker}
            ${login}
          </div>`;
        })
        .join('')
    : `<div class="panel"><div class="empty">${esc(bi(locale, 'مفيش مناديب مسجلين. أضف أول مندوب من الفورم فوق.', 'No couriers yet. Add the first one above.'))}</div></div>`;

  return `${form}${cards}`;
}

module.exports = { couriersPage };
