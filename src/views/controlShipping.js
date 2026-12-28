'use strict';
/** The Founder's shipping centre: read-only across every merchant. */
const { esc, attr, table, money, badge, dateTime } = require('./layout');
const { t, bi } = require('../core/i18n');

function shippingCentre(ctx, { stats, reports }) {
  const locale = ctx.locale;
  const card = (label, value, hint, tone = '') =>
    `<div class="stat${tone ? ` stat-${tone}` : ''}"><span class="stat-label">${esc(label)}</span><strong class="stat-value">${esc(String(value))}</strong>${hint ? `<span class="stat-hint">${esc(hint)}</span>` : ''}</div>`;

  const connectionRows = stats.carriers.map((row) => [
    esc(row.carrier),
    `<a href="/control/tenants/${attr(row.tenant_id)}">${esc(row.tenant_name)}</a>`,
    badge(locale, row.status === 'connected' ? 'active' : 'pending', row.status === 'connected' ? bi(locale, 'متصلة', 'Connected') : bi(locale, 'مش متصلة', 'Not connected')),
    esc(row.environment === 'staging' ? bi(locale, 'بيئة الاختبار', 'Staging') : row.environment === 'production' ? bi(locale, 'الإنتاج', 'Production') : row.environment),
    row.last_tested_at ? `<span dir="ltr">${esc(dateTime(row.last_tested_at, locale))}</span>` : '—',
    row.webhook_status === 'active'
      ? badge(locale, 'active', bi(locale, 'شغال', 'Active'))
      : row.webhook_status === 'failing'
        ? badge(locale, 'danger', bi(locale, 'فاشل', 'Failing'))
        : esc(bi(locale, 'مفيش', 'none')),
    row.webhook_last_event ? `<span dir="ltr">${esc(dateTime(row.webhook_last_event, locale))}</span>` : '—'
  ]);

  const volumeRows = stats.volumes.map((row) => [
    esc(row.carrier),
    esc(row.status),
    esc(String(row.shipments)),
    esc(money(row.cod))
  ]);

  const performanceRows = stats.performance.map((row) => [
    esc(row.carrier),
    esc(String(row.shipments)),
    esc(String(row.delivered)),
    esc(String(row.refused)),
    row.success_rate === null ? '—' : esc(`${row.success_rate}%`),
    row.failure_rate === null ? '—' : esc(`${row.failure_rate}%`),
    row.avg_delivery_hours === null ? '—' : esc(bi(locale, `${row.avg_delivery_hours} ساعة`, `${row.avg_delivery_hours} h`)),
    row.failure_reasons.length ? esc(row.failure_reasons.map((reason) => `${locale === 'en' ? reason.label_en : reason.label} (${reason.count})`).join(' · ')) : '—'
  ]);

  const stuckRows = stats.stuck.map((row) => [
    `<a href="/control/tenants/${attr(row.tenant_id || '')}">${esc(row.tenant_name)}</a>`,
    esc(row.carrier_code),
    `<span class="mono" dir="ltr">${esc(row.tracking_number || '—')}</span>`,
    esc(row.order_number || ''),
    esc(row.status),
    esc(String(row.attempt_count || 0)),
    `<span dir="ltr">${esc(dateTime(row.created_at, locale))}</span>`
  ]);

  const settlementRows = stats.settlements.rows.map((row) => [
    esc(row.tenant_name),
    esc(row.carrier),
    `<span class="mono">${esc(row.number)}</span>`,
    esc(row.status),
    esc(money(row.net_due)),
    row.transferred_amount === null ? '—' : esc(money(row.transferred_amount)),
    `<span class="${Number(row.difference) === 0 ? 'muted' : 'field-error'}">${esc(money(row.difference))}</span>`
  ]);

  const zoneRows = stats.costByZone.map((row) => [esc(row.city), esc(row.carrier), esc(String(row.shipments)), esc(money(row.avg_cost)), esc(money(row.total_cost))]);

  const reportLinks = Object.entries(reports)
    .map(([key, report]) => `<a class="btn btn-ghost btn-sm" href="/control/shipping/report.csv?report=${attr(key)}">${esc(report.title)}</a>`)
    .join(' ');

  return `<div class="stack">
    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'مركز الشحن', 'Shipping centre'))}</h2>
        <span class="muted">${esc(bi(locale, 'قراءة فقط لكل المتاجر — مفيش تعديل على بيانات حد.', 'Read-only across every merchant — nothing here edits their records.'))}</span></div>
      <div class="stats">
        ${card(bi(locale, 'شركات متصلة', 'Connected carriers'), stats.carriers.filter((row) => row.status === 'connected').length, bi(locale, `${stats.carriers.length} صف اتصال`, `${stats.carriers.length} connection rows`))}
        ${card(bi(locale, 'شحنات متعثرة', 'Stuck shipments'), stats.stuck.length, bi(locale, 'أكتر من ٧ أيام من غير تسليم', 'open for more than 7 days'), stats.stuck.length ? 'warn' : '')}
        ${card(bi(locale, 'تسويات مفتوحة', 'Open statements'), stats.settlements.open_count, bi(locale, `مستحق ${money(stats.settlements.outstanding)}`, `${money(stats.settlements.outstanding)} outstanding`))}
        ${card(bi(locale, 'فروق التسويات', 'Settlement differences'), money(stats.settlements.differences), bi(locale, 'الفرق بين المستحق واللي وصل', 'due versus what arrived'), Number(stats.settlements.differences) ? 'warn' : '')}
        ${card(bi(locale, 'تحصيل متوقع', 'COD expected'), money(stats.cod.expected), bi(locale, `اتحصّل ${money(stats.cod.collected)}`, `${money(stats.cod.collected)} collected`))}
        ${card(bi(locale, 'مرتجعات', 'Returns'), stats.returns.count, bi(locale, `${stats.returns.open} مفتوح، اتردّ ${money(stats.returns.refunded)}`, `${stats.returns.open} open, ${money(stats.returns.refunded)} refunded`))}
      </div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'صحة الشركات', 'Carrier health'))}</h2></div>
      ${table({
        columns: [
          { label: bi(locale, 'الشركة', 'Carrier') },
          { label: bi(locale, 'المتجر', 'Merchant') },
          { label: t(locale, 'label.status') },
          { label: bi(locale, 'البيئة', 'Environment') },
          { label: bi(locale, 'آخر اختبار', 'Last test') },
          { label: bi(locale, 'التحديثات التلقائية', 'Webhook') },
          { label: bi(locale, 'آخر حدث', 'Last event') }
        ],
        rows: connectionRows,
        empty: bi(locale, 'مفيش شركة متصلة بأي متجر لسه.', 'No merchant has connected a carrier yet.')
      })}
    </div>

    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'أداء الشركات', 'Carrier performance'))}</h2></div>
      ${table({
        columns: [
          { label: bi(locale, 'الشركة', 'Carrier') },
          { label: bi(locale, 'شحنات', 'Shipments') },
          { label: bi(locale, 'اتسلّمت', 'Delivered') },
          { label: bi(locale, 'مرفوضة', 'Refused') },
          { label: bi(locale, 'نسبة النجاح', 'Success') },
          { label: bi(locale, 'نسبة الفشل', 'Failure') },
          { label: bi(locale, 'متوسط وقت التسليم', 'Avg delivery') },
          { label: bi(locale, 'أسباب الفشل', 'Failure reasons') }
        ],
        rows: performanceRows,
        empty: bi(locale, 'مفيش بيانات كفاية لسه.', 'Not enough data yet.')
      })}
    </div>

    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'الشحنات المتعثرة', 'Stuck shipments'))}</h2></div>
      ${table({
        columns: [
          { label: bi(locale, 'المتجر', 'Merchant') },
          { label: bi(locale, 'الشركة', 'Carrier') },
          { label: bi(locale, 'التتبع', 'Tracking') },
          { label: bi(locale, 'الطلب', 'Order') },
          { label: t(locale, 'label.status') },
          { label: bi(locale, 'محاولات', 'Attempts') },
          { label: bi(locale, 'اتعملت', 'Created') }
        ],
        rows: stuckRows,
        empty: bi(locale, 'مفيش شحنة متعثرة أكتر من ٧ أيام.', 'No shipment has been open longer than 7 days.')
      })}
    </div>

    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'التسويات', 'Settlements'))}</h2></div>
      ${table({
        columns: [
          { label: bi(locale, 'المتجر', 'Merchant') },
          { label: bi(locale, 'الشركة', 'Carrier') },
          { label: bi(locale, 'التسوية', 'Statement') },
          { label: t(locale, 'label.status') },
          { label: bi(locale, 'المستحق', 'Due') },
          { label: bi(locale, 'اللي وصل', 'Transferred') },
          { label: bi(locale, 'الفرق', 'Difference') }
        ],
        rows: settlementRows,
        empty: bi(locale, 'مفيش تسويات لسه.', 'No statements yet.')
      })}
    </div>

    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'التكلفة حسب المنطقة', 'Cost by zone'))}</h2></div>
      ${table({
        columns: [
          { label: bi(locale, 'المدينة', 'City') },
          { label: bi(locale, 'الشركة', 'Carrier') },
          { label: bi(locale, 'شحنات', 'Shipments') },
          { label: bi(locale, 'متوسط التكلفة', 'Average cost') },
          { label: bi(locale, 'الإجمالي', 'Total') }
        ],
        rows: zoneRows,
        empty: bi(locale, 'مفيش تكاليف مسجلة لسه.', 'No costs recorded yet.')
      })}
    </div>

    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'التقارير', 'Reports'))}</h2>
        <span class="muted">${esc(bi(locale, 'كل تقرير ملف CSV يتنزّل زي ما هو.', 'Every report downloads as a CSV.'))}</span></div>
      <div class="form-actions">${reportLinks}</div>
    </div>
  </div>`;
}

module.exports = { shippingCentre };
