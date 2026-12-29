'use strict';
/** The merchant's shipping dashboard: real counts, no sample numbers. */
const { esc, attr, table, money, badge, dateTime } = require('./layout');
const { t, bi } = require('../core/i18n');

function dashboardPage(ctx, { stats }) {
  const locale = ctx.locale;
  const card = (label, value, hint, tone = '') =>
    `<div class="stat${tone ? ` stat-${tone}` : ''}"><span class="stat-label">${esc(label)}</span><strong class="stat-value">${esc(String(value))}</strong>${hint ? `<span class="stat-hint">${esc(hint)}</span>` : ''}</div>`;

  const statusLabel = (status) => ({
    pending: bi(locale, 'لم يبدأ التوصيل', 'Delivery not started'),
    out_for_delivery: bi(locale, 'قيد التوصيل', 'Out for delivery'),
    delivered: bi(locale, 'اتسلّمت', 'Delivered'),
    postponed: bi(locale, 'مؤجلة', 'Postponed'),
    refused: bi(locale, 'مرفوضة', 'Refused')
  }[status] || status);

  const statusRows = ['pending', 'out_for_delivery', 'postponed', 'delivered', 'refused']
    .filter((status) => stats.byStatus[status])
    .map((status) => [esc(statusLabel(status)), esc(String(stats.byStatus[status]))]);

  const codOutstanding = stats.cod.expected - stats.cod.collected;
  const carrierRows = stats.carriers.map((carrier) => {
    const hook = stats.webhooks.find((row) => row.carrier === carrier.carrier);
    return [
      esc(carrier.carrier),
      badge(locale, carrier.status === 'connected' ? 'active' : 'pending', carrier.status === 'connected' ? bi(locale, 'متصلة', 'Connected') : bi(locale, 'مش متصلة', 'Not connected')),
      esc(carrier.environment === 'staging' ? bi(locale, 'بيئة الاختبار', 'Staging') : bi(locale, 'الإنتاج', 'Production')),
      hook
        ? badge(
            locale,
            hook.status === 'active' ? 'active' : 'pending',
            hook.status === 'active'
              ? bi(locale, 'التحديثات شغالة', 'Updates active')
              : hook.status === 'stale'
                ? bi(locale, 'محتاج إعادة تسجيل', 'Needs re-registering')
                : bi(locale, 'التحديثات واقفة', 'Updates not active')
          )
        : esc(bi(locale, 'مفيش تسجيل', 'Not registered')),
      hook && hook.last_event_at ? `<span dir="ltr">${esc(dateTime(hook.last_event_at, locale))}</span>` : '—'
    ];
  });

  return `<div class="stack">
    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'لوحة الشحن', 'Shipping dashboard'))}</h2>
        <span class="muted">${esc(bi(locale, 'أرقام محسوبة من قاعدة البيانات، مفيش تقديرات.', 'Counted from the database, nothing estimated.'))}</span></div>
      <div class="stats">
        ${card(bi(locale, 'شحنات', 'Shipments'), stats.totalShipments, bi(locale, `${stats.openShipments} لسه في الطريق`, `${stats.openShipments} still on the way`))}
        ${card(bi(locale, 'اتسلّمت', 'Delivered'), stats.delivered, stats.deliveredRate === null ? bi(locale, 'مفيش شحنات لسه', 'no shipments yet') : bi(locale, `${stats.deliveredRate}% من الشحنات`, `${stats.deliveredRate}% of shipments`))}
        ${card(bi(locale, 'مرفوضة', 'Refused'), stats.refused, bi(locale, 'العميل رفض أو المنطقة مش متاحة', 'refused by the customer or unreachable'), stats.refused ? 'warn' : '')}
        ${card(bi(locale, 'محاولات توصيل', 'Delivery attempts'), stats.attempts, bi(locale, `${stats.attemptsPerShipment} محاولة لكل شحنة متعثرة`, `${stats.attemptsPerShipment} per troubled shipment`))}
        ${card(bi(locale, 'تحصيل متوقع', 'COD expected'), money(stats.cod.expected), bi(locale, `اتحصّل ${money(stats.cod.collected)}`, `${money(stats.cod.collected)} collected`))}
        ${card(bi(locale, 'فرق التحصيل', 'COD gap'), money(codOutstanding), bi(locale, 'متوقع لسه ما اتحصّلش', 'expected but not collected'), codOutstanding ? 'warn' : '')}
        ${card(bi(locale, 'مدفوع جزئيًا', 'Part-paid'), stats.partial.count, bi(locale, `اتحصّل ${money(stats.partial.paid)}، فاضل ${money(stats.partial.remaining)}`, `${money(stats.partial.paid)} in, ${money(stats.partial.remaining)} left`), stats.partial.count ? 'warn' : '')}
        ${card(bi(locale, 'مستحق من الشركة', 'Due from the carrier'), money(stats.statements.outstanding), bi(locale, `${stats.statements.count} تسوية، فروق ${money(stats.statements.difference)}`, `${stats.statements.count} statements, ${money(stats.statements.difference)} in differences`))}
        ${card(bi(locale, 'مرتجعات', 'Returns'), stats.returns.count, bi(locale, `${stats.returns.open} مفتوح، اتردّ ${money(stats.returns.refundedAmount)}`, `${stats.returns.open} open, ${money(stats.returns.refundedAmount)} refunded`))}
      </div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'الشحنات بالحالة', 'Shipments by status'))}</h2></div>
      ${table({
        columns: [{ label: t(locale, 'label.status') }, { label: bi(locale, 'العدد', 'Count') }],
        rows: statusRows,
        empty: bi(locale, 'مفيش شحنات لسه.', 'No shipments yet.')
      })}
    </div>

    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'حالة الشركات', 'Carrier connections'))}</h2></div>
      ${table({
        columns: [
          { label: bi(locale, 'الشركة', 'Carrier') },
          { label: t(locale, 'label.status') },
          { label: bi(locale, 'البيئة', 'Environment') },
          { label: bi(locale, 'التحديثات', 'Updates') },
          { label: bi(locale, 'آخر حدث', 'Last event') }
        ],
        rows: carrierRows,
        empty: bi(locale, 'مفيش شركة متاحة.', 'No carrier available.')
      })}
    </div>
  </div>`;
}

module.exports = { dashboardPage };
