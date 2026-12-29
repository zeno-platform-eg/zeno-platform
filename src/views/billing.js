'use strict';
/** Billing screens: platform invoices/payments (Control) and tenant billing. */
const L = require('./layout');
const { esc, attr, table, field, badge, money, cycleLabel, date, dateTime, statCard, csrfInput, filterBar } = L;
const { t, bi } = require('../core/i18n');

const INVOICE_TONE = { paid: 'ok', open: 'warn', draft: 'muted', void: 'muted', refunded: 'info' };
const PAYMENT_TONE = { confirmed: 'ok', pending: 'warn', rejected: 'danger', refunded: 'info' };

function invoiceBadge(locale, status) {
  return `<span class="badge badge-${INVOICE_TONE[status] || 'muted'}">${esc(
    bi(locale, { paid: 'مدفوعة', open: 'مستحقة', draft: 'مسودة', void: 'ملغاة', refunded: 'مرتجعة' }[status] || status,
      { paid: 'Paid', open: 'Open', draft: 'Draft', void: 'Void', refunded: 'Refunded' }[status] || status)
  )}</span>`;
}

function paymentBadge(locale, status) {
  return `<span class="badge badge-${PAYMENT_TONE[status] || 'muted'}">${esc(
    bi(locale, { confirmed: 'مؤكدة', pending: 'بانتظار التأكيد', rejected: 'مرفوضة', refunded: 'مرتجعة' }[status] || status,
      { confirmed: 'Confirmed', pending: 'Awaiting confirmation', rejected: 'Rejected', refunded: 'Refunded' }[status] || status)
  )}</span>`;
}

function controlBilling(ctx, { invoices, payments, meta, filters, saved, tab, requests = [] }) {
  const locale = ctx.locale;
  const stats = `<div class="stats">
    ${statCard({ label: bi(locale, 'فواتير مستحقة', 'Open invoices'), value: invoices.filter((i) => i.status === 'open').length, tone: 'warn' })}
    ${statCard({ label: bi(locale, 'مدفوعة', 'Paid'), value: invoices.filter((i) => i.status === 'paid').length, tone: 'ok' })}
    ${statCard({ label: bi(locale, 'دفعات بانتظار التأكيد', 'Payments awaiting confirmation'), value: payments.filter((p) => p.status === 'pending').length, tone: 'warn' })}
    ${statCard({
      label: bi(locale, 'محصل هذا الشهر', 'Collected this month'),
      value: money(payments.filter((p) => p.status === 'confirmed').reduce((sum, p) => sum + p.amount, 0))
    })}
  </div>`;

  // A request is a merchant asking, not a charge. The Founder answers it here;
  // applying it uses the same plan_changes row the rest of billing uses.
  const requestPanel = requests.length
    ? `<div class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'طلبات تغيير الباقة', 'Plan change requests'))}</h2></div>
        ${table({
          columns: [
            { label: bi(locale, 'العميل', 'Tenant') },
            { label: bi(locale, 'من', 'From') },
            { label: bi(locale, 'إلى', 'To') },
            { label: bi(locale, 'ملاحظة', 'Note') },
            { label: bi(locale, 'التاريخ', 'Date') },
            { label: '', align: 'end' }
          ],
          rows: requests.map((r) => [
            esc(r.tenant_name || r.tenant_id),
            esc(r.from_name_ar || r.from_code || '—'),
            esc(r.to_name_ar || r.to_code || '—'),
            esc(r.note || '—'),
            esc(dateTime(r.created_at, locale)),
            `<div class="split-actions">
               <form method="post" action="/control/billing/plan-changes/${attr(r.id)}/apply">
                 ${csrfInput(ctx.csrf)}
                 <button class="btn btn-primary btn-sm" type="submit">${esc(bi(locale, 'تطبيق', 'Apply'))}</button>
               </form>
               <form method="post" action="/control/billing/plan-changes/${attr(r.id)}/reject" class="split-actions">
                 ${csrfInput(ctx.csrf)}
                 <input type="text" name="note" placeholder="${attr(bi(locale, 'سبب الرفض', 'Reason'))}" class="u-6">
                 <button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'رفض', 'Reject'))}</button>
               </form>
             </div>`
          ]),
          empty: ''
        })}
      </div>`
    : '';

  const invoiceTable = table({
    columns: [
      { label: bi(locale, 'الفاتورة', 'Invoice') },
      { label: bi(locale, 'العميل', 'Tenant') },
      { label: bi(locale, 'النوع', 'Kind') },
      { label: bi(locale, 'الإجمالي', 'Total') },
      { label: t(locale, 'label.status') },
      { label: bi(locale, 'الإصدار', 'Issued') },
      { label: '', align: 'end' }
    ],
    rows: invoices.map((i) => [
      `<span class="mono">${esc(i.number)}</span>`,
      esc(i.tenant_name || '—'),
      esc(bi(locale, { subscription: 'اشتراك', renewal: 'تجديد', upgrade: 'ترقية', manual: 'يدوية' }[i.kind] || i.kind,
        { subscription: 'Subscription', renewal: 'Renewal', upgrade: 'Upgrade', manual: 'Manual' }[i.kind] || i.kind)),
      esc(money(i.total, i.currency)),
      invoiceBadge(locale, i.status),
      esc(date(i.issued_at, locale)),
      `<a class="btn btn-secondary btn-sm" href="/control/billing/${attr(i.id)}">${esc(t(locale, 'btn.view'))}</a>`
    ]),
    empty: bi(locale, 'مفيش فواتير.', 'No invoices.')
  });

  const paymentTable = table({
    columns: [
      { label: bi(locale, 'الفاتورة', 'Invoice') },
      { label: bi(locale, 'العميل', 'Tenant') },
      { label: bi(locale, 'الطريقة', 'Method') },
      { label: bi(locale, 'المرجع', 'Reference') },
      { label: bi(locale, 'المبلغ', 'Amount') },
      { label: t(locale, 'label.status') },
      { label: '', align: 'end' }
    ],
    rows: payments.map((p) => [
      `<span class="mono">${esc(p.invoice_number || '')}</span>`,
      esc(p.tenant_name || '—'),
      esc(p.method === 'cash' ? bi(locale, 'نقدي', 'Cash') : bi(locale, 'تحويل بنكي', 'Bank transfer')),
      `<span class="mono">${esc(p.reference || '—')}</span>`,
      esc(money(p.amount, p.currency)),
      paymentBadge(locale, p.status),
      `<a class="btn btn-secondary btn-sm" href="/control/billing/${attr(p.invoice_id)}">${esc(bi(locale, 'مراجعة', 'Review'))}</a>`
    ]),
    empty: bi(locale, 'مفيش دفعات.', 'No payments.')
  });

  const tabs = `<div class="tabs">
    <a class="${tab !== 'payments' ? 'is-active' : ''}" href="/control/billing">${esc(bi(locale, 'الفواتير', 'Invoices'))}</a>
    <a class="${tab === 'payments' ? 'is-active' : ''}" href="/control/billing?tab=payments">${esc(bi(locale, 'المدفوعات', 'Payments'))}</a>
  </div>`;

  return `${requestPanel}<div class="panel">
    ${tabs}
    ${filterBar({
      locale,
      action: '/control/billing',
      resource: 'billing',
      csrf: ctx.csrf,
      filters: { q: filters.q, from: filters.from, to: filters.to },
      saved,
      fields: [
        { name: 'q', type: 'search', label: bi(locale, 'رقم الفاتورة أو العميل', 'Invoice number or tenant'), value: filters.q },
        { name: 'from', type: 'date', label: bi(locale, 'من', 'From'), value: filters.from },
        { name: 'to', type: 'date', label: bi(locale, 'إلى', 'To'), value: filters.to }
      ]
    })}
    <span class="muted">${meta.total} ${esc(bi(locale, 'سجل', 'record(s)'))}</span>
    ${tab === 'payments' ? paymentTable : invoiceTable}
  </div>`;
}

function controlInvoice(ctx, { invoice, canManage }) {
  const locale = ctx.locale;
  const items = table({
    columns: [{ label: bi(locale, 'البيان', 'Description') }, { label: bi(locale, 'الكمية', 'Qty') }, { label: bi(locale, 'الإجمالي', 'Amount') }],
    rows: invoice.items.map((item) => [esc(item.description), String(item.quantity), esc(money(item.amount, invoice.currency))]),
    empty: '—'
  });
  const payments = table({
    columns: [
      { label: bi(locale, 'الطريقة', 'Method') },
      { label: bi(locale, 'المرجع', 'Reference') },
      { label: bi(locale, 'المبلغ', 'Amount') },
      { label: t(locale, 'label.status') },
      { label: bi(locale, 'التاريخ', 'Date') },
      { label: '' },
      { label: '', align: 'end' }
    ],
    rows: invoice.payments.map((p) => [
      esc(p.method === 'cash' ? bi(locale, 'نقدي', 'Cash') : bi(locale, 'تحويل بنكي', 'Bank transfer')),
      `<span class="mono">${esc(p.reference || '—')}</span>`,
      esc(money(p.amount, p.currency)),
      paymentBadge(locale, p.status),
      esc(dateTime(p.created_at, locale)),
      `<a class="btn btn-ghost btn-sm" href="/control/billing/${attr(invoice.id)}/payments/${attr(p.id)}/print" target="_blank" rel="noopener">${esc(bi(locale, 'إيصال', 'Receipt'))}</a>`,
      canManage && p.status === 'pending'
        ? `<div class="split-actions">
             <form method="post" action="/control/billing/payments/${attr(p.id)}/confirm" class="inline-form">${csrfInput(ctx.csrf)}<button class="btn btn-primary btn-sm" type="submit">${esc(bi(locale, 'تأكيد', 'Confirm'))}</button></form>
             <form method="post" action="/control/billing/payments/${attr(p.id)}/reject" class="inline-form" data-confirm="${attr(bi(locale, 'رفض الدفعة؟', 'Reject this payment?'))}">${csrfInput(ctx.csrf)}<button class="btn btn-danger-soft btn-sm" type="submit">${esc(bi(locale, 'رفض', 'Reject'))}</button></form>
           </div>`
        : ''
    ]),
    empty: bi(locale, 'مفيش دفعات مسجلة.', 'No payments recorded.')
  });

  const recordForm = canManage && invoice.status === 'open'
    ? `<form method="post" action="/control/billing/${attr(invoice.id)}/payments" class="panel">
        ${csrfInput(ctx.csrf)}
        <div class="panel-head"><h2>${esc(bi(locale, 'تسجيل دفعة مستلمة', 'Record a received payment'))}</h2></div>
        <p class="muted">${esc(bi(locale, 'سجّل الدفعة بعد ما تشوف التحويل في الحساب البنكي، وبعدها أكّدها. التأكيد هو اللي بيفعّل الاشتراك.', 'Record the payment once you can see the transfer in the bank account, then confirm it. Confirmation is what activates the subscription.'))}</p>
        <div class="form-grid">
          ${field({
            name: 'method',
            label: bi(locale, 'الطريقة', 'Method'),
            type: 'select',
            value: 'manual_bank_transfer',
            options: [
              { value: 'manual_bank_transfer', label: bi(locale, 'تحويل بنكي', 'Bank transfer') },
              { value: 'cash', label: bi(locale, 'نقدي', 'Cash') }
            ],
            locale
          })}
          ${field({ name: 'reference', label: bi(locale, 'مرجع التحويل', 'Transfer reference'), required: true, locale })}
          ${field({ name: 'amount', label: bi(locale, 'المبلغ', 'Amount'), type: 'number', value: invoice.total, locale })}
        </div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'تسجيل الدفعة', 'Record payment'))}</button></div>
      </form>`
    : '';

  return `<div class="two-col">
    <div>
      <div class="panel">
        <div class="panel-head"><h2>${esc(invoice.number)}</h2>${invoiceBadge(locale, invoice.status)}</div>
        <div class="detail-grid">
          <div class="detail"><span>${esc(bi(locale, 'العميل', 'Tenant'))}</span><strong>${esc(invoice.tenant_name || '—')}</strong></div>
          <div class="detail"><span>${esc(bi(locale, 'الباقة', 'Plan'))}</span><strong>${esc(locale === 'en' ? invoice.plan_name_en || '—' : invoice.plan_name_ar || '—')}</strong></div>
          <div class="detail"><span>${esc(bi(locale, 'الدورة', 'Cycle'))}</span><strong>${esc(cycleLabel(locale, invoice.billing_cycle) || bi(locale, 'دفعة واحدة', 'one-off'))}</strong></div>
          <div class="detail"><span>${esc(bi(locale, 'الإصدار', 'Issued'))}</span><strong>${esc(dateTime(invoice.issued_at, locale))}</strong></div>
          <div class="detail"><span>${esc(bi(locale, 'الاستحقاق', 'Due'))}</span><strong>${esc(dateTime(invoice.due_at, locale))}</strong></div>
          <div class="detail"><span>${esc(bi(locale, 'الإجمالي', 'Total'))}</span><strong>${esc(money(invoice.total, invoice.currency))}</strong></div>
        </div>
        <div class="u-3">${items}</div>
      </div>
      <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'المدفوعات', 'Payments'))}</h2></div>${payments}</div>
      ${recordForm}
    </div>
    <div>
      <div class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'ملخص', 'Summary'))}</h2></div>
        <div class="kv"><span>${esc(bi(locale, 'قبل الخصم', 'Subtotal'))}</span><strong>${esc(money(invoice.subtotal, invoice.currency))}</strong></div>
        <div class="kv"><span>${esc(bi(locale, 'الخصم', 'Discount'))}</span><strong>${esc(money(invoice.discount, invoice.currency))}</strong></div>
        <div class="kv"><span>${esc(bi(locale, 'الإجمالي', 'Total'))}</span><strong>${esc(money(invoice.total, invoice.currency))}</strong></div>
        ${invoice.notes ? `<p class="muted u-4">${esc(invoice.notes)}</p>` : ''}
        <p class="muted u-4">${esc(bi(locale, 'مفيش بوابة دفع أونلاين متصلة. التحويل البنكي أو النقدي بيتأكد يدوياً من المخوّل فقط.', 'No online payment provider is connected. Bank transfer or cash is confirmed manually by an authorised user only.'))}</p>
      </div>
      <div class="split-actions">
        <a class="btn btn-primary" href="/control/billing/${attr(invoice.id)}/print" target="_blank" rel="noopener">${esc(bi(locale, 'طباعة الفاتورة', 'Print the invoice'))}</a>
        <a class="btn btn-ghost" href="/control/billing">${esc(bi(locale, 'رجوع للفواتير', 'Back to invoices'))}</a>
      </div>
    </div>
  </div>`;
}

function tenantBilling(ctx, { invoices, payments, planChanges, subscription, plans, canDeclare }) {
  const locale = ctx.locale;
  const invoiceRows = table({
    columns: [
      { label: bi(locale, 'الفاتورة', 'Invoice') },
      { label: bi(locale, 'الإجمالي', 'Total') },
      { label: t(locale, 'label.status') },
      { label: bi(locale, 'الإصدار', 'Issued') },
      { label: '', align: 'end' }
    ],
    rows: invoices.map((i) => [
      `<span class="mono">${esc(i.number)}</span>`,
      esc(money(i.total, i.currency)),
      invoiceBadge(locale, i.status),
      esc(date(i.issued_at, locale)),
      i.status === 'open' && canDeclare
        ? `<form method="post" action="/app/billing/payments" class="split-actions">
             ${csrfInput(ctx.csrf)}
             <input type="hidden" name="invoice_id" value="${attr(i.id)}">
             <input type="text" name="reference" placeholder="${attr(bi(locale, 'مرجع التحويل', 'Transfer reference'))}" required class="u-5">
             <input type="number" name="amount" value="${i.total}" class="u-6">
             <button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'أعلن الدفع', 'Declare payment'))}</button>
           </form>`
        : ''
    ]),
    empty: bi(locale, 'مفيش فواتير.', 'No invoices.')
  });

  const paymentRows = table({
    columns: [
      { label: bi(locale, 'الفاتورة', 'Invoice') },
      { label: bi(locale, 'المبلغ', 'Amount') },
      { label: t(locale, 'label.status') },
      { label: bi(locale, 'التاريخ', 'Date') }
    ],
    rows: payments.map((p) => [
      `<span class="mono">${esc(p.invoice_number || '')}</span>`,
      esc(money(p.amount, p.currency)),
      paymentBadge(locale, p.status),
      esc(dateTime(p.created_at, locale))
    ]),
    empty: bi(locale, 'مفيش دفعات.', 'No payments.')
  });

  const changeRows = planChanges.length
    ? `<ul class="timeline">${planChanges
        .map(
          (c) =>
            `<li><strong>${esc(bi(locale, c.kind === 'downgrade' ? 'تخفيض إلى' : 'ترقية إلى', c.kind === 'downgrade' ? 'Downgrade to' : 'Upgrade to'))} ${esc(c.to_name_ar || c.to_code)}</strong>
              <br><span class="muted">${esc(bi(locale, { requested: 'مطلوب', awaiting_payment: 'بانتظار الدفع', scheduled: 'مجدول', applied: 'تم', rejected: 'مرفوض', cancelled: 'ملغي' }[c.status] || c.status,
                { requested: 'Requested', awaiting_payment: 'Awaiting payment', scheduled: 'Scheduled', applied: 'Applied', rejected: 'Rejected', cancelled: 'Cancelled' }[c.status] || c.status))}${c.amount_due ? ` · ${esc(money(c.amount_due))}` : ''}</span>
              <time>${esc(dateTime(c.created_at, locale))}</time></li>`
        )
        .join('')}</ul>`
    : `<div class="empty">${esc(bi(locale, 'مفيش تغييرات باقة.', 'No plan changes.'))}</div>`;

  // The form that raises a request lives on the account page, inside the
  // account. This page only shows what he has asked for and where it stands.
  return `<div class="two-col">
    <div>
      <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'فواتيرك', 'Your invoices'))}</h2></div>${invoiceRows}</div>
      <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'دفعاتك', 'Your payments'))}</h2></div>${paymentRows}</div>
    </div>
    <div>
      <div class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'الاشتراك الحالي', 'Current subscription'))}</h2></div>
        <div class="kv"><span>${esc(t(locale, 'label.status'))}</span><strong>${badge(locale, subscription ? subscription.status : 'none')}</strong></div>
        <div class="kv"><span>${esc(bi(locale, 'السعر', 'Price'))}</span><strong>${esc(subscription ? money(subscription.price_amount, subscription.currency) : '—')}</strong></div>
        <div class="kv"><span>${esc(bi(locale, 'نهاية الفترة', 'Period end'))}</span><strong>${esc(subscription && subscription.current_period_end ? date(subscription.current_period_end, locale) : '—')}</strong></div>
      </div>
      <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'تغييرات الباقة', 'Plan changes'))}</h2></div>${changeRows}</div>
    </div>
  </div>`;
}

module.exports = { controlBilling, controlInvoice, tenantBilling, invoiceBadge, paymentBadge };
