'use strict';
/** Failed attempts and returns: two panels added to the shipping page. */

const { esc, attr, table, field, badge, money, csrfInput, dateTime } = require('./layout');
const { t, bi } = require('../core/i18n');

/**
 * Every attempt on a shipment, with the reason and the courier's note, plus the
 * one control that matters next: try again, or open the return.
 */
function attemptsPanel(ctx, { attemptRows = [], reasons = {}, openReturns = [] } = {}) {
  const locale = ctx.locale;
  const reasonOptions = Object.entries(reasons).map(([key, value]) => ({ value: key, label: locale === 'en' ? value.en : value.ar }));

  const rows = attemptRows.map((shipment) => {
    const last = shipment.attempts[shipment.attempts.length - 1];
    const attemptsText = shipment.attempts.length
      ? shipment.attempts
          .map((attempt) => `${attempt.attempt_no}. ${locale === 'en' ? (reasons[attempt.reason_code] ? reasons[attempt.reason_code].en : attempt.reason_text) : attempt.reason_text}${attempt.courier_note ? ` — ${attempt.courier_note}` : ''}`)
          .join(' · ')
      : bi(locale, 'مفيش محاولات', 'no attempts');
    const canReturn = shipment.status !== 'delivered' || shipment.attempt_count > 0;
    return [
      `<span class="mono" dir="ltr">${esc(shipment.tracking_number || '—')}</span>`,
      `<a href="/app/store/orders/${attr(shipment.order_id)}">${esc(shipment.order_number || '')}</a>`,
      esc(String(shipment.attempt_count || 0)),
      `<span class="muted">${esc(attemptsText)}</span>`,
      shipment.next_attempt_at ? `<span dir="ltr">${esc(dateTime(shipment.next_attempt_at, locale))}</span>` : '—',
      `<div class="row-actions">
        <form method="post" action="/ship/shipments/${attr(shipment.id)}/attempt" class="inline-form">
          ${csrfInput(ctx.csrf)}
          <select name="reason_code" aria-label="${attr(bi(locale, 'سبب فشل التوصيل', 'Failure reason'))}">${reasonOptions.map((option) => `<option value="${attr(option.value)}">${esc(option.label)}</option>`).join('')}</select>
          <input type="text" name="note" placeholder="${attr(bi(locale, 'ملاحظة المندوب', "courier's note"))}" aria-label="${attr(bi(locale, 'ملاحظة المندوب', "courier's note"))}">
          <input type="date" name="next_attempt_at" aria-label="${attr(bi(locale, 'المحاولة الجاية', 'Next attempt'))}">
          <button class="btn btn-ghost btn-sm" type="submit">${esc(bi(locale, 'محاولة فاشلة', 'Failed attempt'))}</button>
        </form>
        ${shipment.status === 'postponed' || shipment.status === 'refused'
          ? `<form method="post" action="/ship/shipments/${attr(shipment.id)}/retry" class="inline-form">${csrfInput(ctx.csrf)}<button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'إعادة محاولة', 'Try again'))}</button></form>`
          : ''}
        ${canReturn && !openReturns.some((row) => row.shipment_id === shipment.id)
          ? `<form method="post" action="/ship/shipments/${attr(shipment.id)}/return" class="inline-form">${csrfInput(ctx.csrf)}<button class="btn btn-ghost btn-sm" type="submit">${esc(bi(locale, 'افتح مرتجع', 'Open a return'))}</button></form>`
          : ''}
      </div>`
    ];
  });

  return `<div class="panel" id="attempts">
    <div class="panel-head"><h2>${esc(bi(locale, 'محاولات التوصيل والمرتجعات', 'Delivery attempts and returns'))}</h2>
      <a class="btn btn-secondary btn-sm" href="/ship/returns">${esc(bi(locale, 'المرتجعات', 'Returns'))}</a></div>
    ${table({
      columns: [
        { label: bi(locale, 'رقم التتبع', 'Tracking') },
        { label: bi(locale, 'الطلب', 'Order') },
        { label: bi(locale, 'محاولات', 'Attempts') },
        { label: bi(locale, 'آخر المحاولات وأسبابها', 'The attempts and their reasons') },
        { label: bi(locale, 'المحاولة الجاية', 'Next attempt') },
        { label: '', align: 'end' }
      ],
      rows,
      empty: bi(locale, 'مفيش شحنات مربوطة بشركة لسه.', 'No carrier-linked shipments yet.')
    })}
  </div>`;
}

/** The returns page: one document per return, with receiving and refunding. */
function returnsPage(ctx, { list = [], open = null, reasons = {} } = {}) {
  const locale = ctx.locale;
  const statusLabel = (status) => ({
    requested: bi(locale, 'اتطلب', 'Requested'),
    in_transit: bi(locale, 'راجع في الطريق', 'On its way back'),
    received: bi(locale, 'اتستلم', 'Received'),
    inspected: bi(locale, 'اتفحص', 'Inspected'),
    refunded: bi(locale, 'اتردّ', 'Refunded'),
    closed: bi(locale, 'مقفول', 'Closed')
  }[status] || status);

  const rows = list.map((row) => [
    `<a href="/ship/returns?return=${attr(row.id)}"><span class="mono">${esc(row.number)}</span></a>`,
    row.order_number ? `<a href="/app/store/orders/${attr(row.order_id)}">${esc(row.order_number)}</a>` : '—',
    esc(row.customer_name || ''),
    row.tracking_number ? `<span class="mono" dir="ltr">${esc(row.tracking_number)}</span>` : '—',
    esc(row.reason || '—'),
    `<span class="badge badge-${row.status === 'refunded' ? 'ok' : 'info'}">${esc(statusLabel(row.status))}</span>`,
    esc(money(row.refund_amount || 0))
  ]);

  let detailHtml = '';
  if (open) {
    const itemRows = open.items.map((item) => [
      esc(item.name || ''),
      esc(String(item.quantity)),
      esc(money(item.unit_price)),
      item.condition ? esc(item.condition === 'damaged' ? bi(locale, 'تالف', 'Damaged') : bi(locale, 'سليم', 'Good')) : '—',
      item.restocked ? esc(String(item.restocked)) : '0'
    ]);

    const canReceive = ['requested', 'in_transit'].includes(open.status);
    const receiveForm = canReceive
      ? `<form method="post" action="/ship/returns/${attr(open.id)}/receive" class="pos-form">
          ${csrfInput(ctx.csrf)}
          ${open.items
            .map(
              (item) => `<div class="form-grid">
                <p class="span-2"><strong>${esc(item.name || '')}</strong> · ${esc(bi(locale, `اتطلب ${item.quantity}`, `ordered ${item.quantity}`))}</p>
                ${field({ name: `qty_${item.id}`, label: bi(locale, 'الكمية الراجعة', 'Quantity back'), type: 'number', value: String(item.quantity), locale })}
                ${field({
                  name: `condition_${item.id}`,
                  label: bi(locale, 'الحالة', 'Condition'),
                  type: 'select',
                  value: 'good',
                  options: [
                    { value: 'good', label: bi(locale, 'سليم — يرجع للمخزون', 'Good — back to stock') },
                    { value: 'damaged', label: bi(locale, 'تالف — يتسجل ومش يرجع', 'Damaged — recorded, not restocked') }
                  ],
                  locale
                })}
              </div>`
            )
            .join('')}
          ${field({ name: 'notes', label: bi(locale, 'ملاحظات الفحص', 'Inspection notes'), value: '', locale })}
          <button class="btn btn-primary" type="submit">${esc(bi(locale, 'استلم وافحص', 'Receive and inspect'))}</button>
        </form>`
      : '';

    const refundForm = ['received', 'inspected'].includes(open.status)
      ? `<form method="post" action="/ship/returns/${attr(open.id)}/refund" class="pos-form">
          ${csrfInput(ctx.csrf)}
          ${field({ name: 'amount', label: bi(locale, 'المبلغ اللي هيترد', 'Amount to refund'), type: 'number', value: String(open.refund_amount || 0), locale })}
          ${field({
            name: 'method',
            label: bi(locale, 'طريقة الاسترداد', 'Refund method'),
            type: 'select',
            value: 'cash',
            options: [
              { value: 'cash', label: bi(locale, 'كاش', 'Cash') },
              { value: 'transfer', label: bi(locale, 'تحويل', 'Transfer') }
            ],
            locale
          })}
          <button class="btn btn-primary" type="submit">${esc(bi(locale, 'سجّل الاسترداد', 'Record the refund'))}</button>
        </form>`
      : '';

    detailHtml = `<div class="panel">
      <div class="panel-head"><h2>${esc(open.number)} · ${esc(open.order ? open.order.number : '')}</h2>
        <span class="badge badge-info">${esc(statusLabel(open.status))}</span></div>
      ${table({
        columns: [
          { label: bi(locale, 'المنتج', 'Product') },
          { label: bi(locale, 'الكمية', 'Qty') },
          { label: bi(locale, 'سعر البيع وقت الطلب', 'Price paid') },
          { label: bi(locale, 'الحالة', 'Condition') },
          { label: bi(locale, 'رجع للمخزون', 'Restocked') }
        ],
        rows: itemRows,
        empty: bi(locale, 'مفيش سطور.', 'No lines.')
      })}
      <div class="kv"><span>${esc(bi(locale, 'قيمة الاسترداد', 'Refund'))}</span><strong>${esc(money(open.refund_amount || 0))}</strong></div>
      ${receiveForm}
      ${refundForm}
      ${open.status === 'refunded' ? `<p class="muted">${esc(bi(locale, `اتردّ ${money(open.refund_amount)} بتاريخ ${dateTime(open.refunded_at, locale)}.`, `Refunded ${money(open.refund_amount)} on ${dateTime(open.refunded_at, locale)}.`))}</p>` : ''}
    </div>`;
  }

  return `<div class="stack">
    <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'المرتجعات', 'Returns'))}</h2>
      <span class="muted">${esc(bi(locale, 'المرتجع مستند برقمه: استلام، فحص، مخزون، واسترداد.', 'A return is its own numbered document: receive, inspect, restock, refund.'))}</span></div>
      ${table({
        columns: [
          { label: bi(locale, 'رقم المرتجع', 'Return') },
          { label: bi(locale, 'الطلب', 'Order') },
          { label: bi(locale, 'العميل', 'Customer') },
          { label: bi(locale, 'رقم التتبع', 'Tracking') },
          { label: bi(locale, 'السبب', 'Reason') },
          { label: t(locale, 'label.status') },
          { label: bi(locale, 'الاسترداد', 'Refund') }
        ],
        rows,
        empty: bi(locale, 'مفيش مرتجعات لسه. المرتجع بيتفتح من لوحة محاولات التوصيل.', 'No returns yet. A return is opened from the delivery attempts panel.')
      })}
    </div>
    ${detailHtml}
  </div>`;
}

module.exports = { attemptsPanel, returnsPage };
