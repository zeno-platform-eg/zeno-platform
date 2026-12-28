'use strict';
/** Shipping screens inside the merchant workspace: delivery zones first. */
const { esc, attr, table, field, badge, money, csrfInput, dateTime } = require('./layout');
const { t, bi } = require('../core/i18n');

function zonesPage(ctx, { zones, shipments = [], editing = null, carriers = [], carrierLogs = [], webhooks = [], coverage = [], attemptRows = [], openReturns = [], reasons = {}, canConnect = false }) {
  const locale = ctx.locale;
  const list = table({
    columns: [
      { label: bi(locale, 'المنطقة', 'Zone') },
      { label: bi(locale, 'المدن', 'Cities') },
      { label: bi(locale, 'سعر الشحن', 'Fee') },
      { label: bi(locale, 'شحن مجاني فوق', 'Free over') },
      { label: bi(locale, 'مين يدفع', 'Who pays') },
      { label: bi(locale, 'رسوم COD', 'COD fee') },
      { label: bi(locale, 'مدة التوصيل', 'Delivery time') },
      { label: t(locale, 'label.status') },
      { label: '', align: 'end' }
    ],
    rows: zones.map((zone) => [
      `<strong>${esc(zone.name)}</strong>`,
      esc(zone.cities || '—'),
      esc(money(zone.fee)),
      zone.free_over === null || zone.free_over === undefined ? '—' : esc(money(zone.free_over)),
      esc(zone.who_pays === 'merchant' ? bi(locale, 'المتجر', 'Merchant') : bi(locale, 'العميل', 'Customer')),
      esc(money(zone.cod_fee || 0)),
      zone.eta_days_min || zone.eta_days_max
        ? esc(`${zone.eta_days_min ?? 0}–${zone.eta_days_max ?? zone.eta_days_min ?? 0} ${bi(locale, 'يوم', 'day(s)')}`)
        : '—',
      zone.is_active ? badge(locale, 'active', bi(locale, 'مفعّلة', 'Active')) : badge(locale, 'pending', bi(locale, 'مقفولة', 'Off')),
      `<div class="row-actions">
        <a class="btn btn-secondary btn-sm" href="/ship?zone=${attr(zone.id)}">${esc(bi(locale, 'تعديل', 'Edit'))}</a>
        <form method="post" action="/ship/zones/${attr(zone.id)}/delete" class="inline-form" data-confirm="${attr(bi(locale, 'تأكيد حذف المنطقة؟', 'Delete this zone?'))}">
          ${csrfInput(ctx.csrf)}
          <button class="btn btn-ghost btn-sm" type="submit">${esc(bi(locale, 'حذف', 'Delete'))}</button>
        </form>
      </div>`
    ]),
    empty: bi(locale, 'مفيش مناطق توصيل. أضف أول منطقة عشان الشحن يتحسب تلقائي.', 'No delivery zones yet. Add the first one so shipping is priced automatically.')
  });

  const z = editing || {};
  const form = `<form method="post" action="${editing ? `/ship/zones/${attr(editing.id)}` : '/ship/zones'}" class="panel">
    ${csrfInput(ctx.csrf)}
    <div class="panel-head"><h2>${esc(editing ? bi(locale, 'تعديل منطقة', 'Edit zone') : bi(locale, 'منطقة جديدة', 'New zone'))}</h2></div>
    <div class="form-grid">
      ${field({ name: 'name', label: bi(locale, 'اسم المنطقة', 'Zone name'), value: z.name || '', required: true, locale })}
      ${field({ name: 'fee', label: bi(locale, 'سعر الشحن', 'Shipping fee'), type: 'number', value: z.fee ?? '', required: true, locale })}
      ${field({ name: 'free_over', label: bi(locale, 'شحن مجاني فوق (اختياري)', 'Free shipping over (optional)'), type: 'number', value: z.free_over ?? '', locale })}
      ${field({ name: 'eta_days_min', label: bi(locale, 'أقل مدة (أيام)', 'Fastest (days)'), type: 'number', value: z.eta_days_min ?? '', locale })}
      ${field({ name: 'eta_days_max', label: bi(locale, 'أطول مدة (أيام)', 'Slowest (days)'), type: 'number', value: z.eta_days_max ?? '', locale })}
      ${field({ name: 'governorate', label: bi(locale, 'المحافظة', 'Governorate'), value: z.governorate || '', hint: bi(locale, 'من محافظات الشركة نفسها، زي: القليوبية', "From the carrier's own list, e.g. Qalyubia"), locale })}
      ${field({
        name: 'who_pays',
        label: bi(locale, 'مين يدفع الشحن', 'Who pays the delivery'),
        type: 'select',
        value: z.who_pays || 'customer',
        options: [
          { value: 'customer', label: bi(locale, 'العميل', 'The customer') },
          { value: 'merchant', label: bi(locale, 'المتجر (على حسابه)', 'The merchant absorbs it') }
        ],
        locale
      })}
      ${field({ name: 'cod_fee', label: bi(locale, 'رسوم الدفع عند الاستلام', 'COD fee'), type: 'number', value: z.cod_fee ?? 0, hint: bi(locale, 'بتتضاف بس لو العميل اختار الدفع عند الاستلام.', 'Charged only when the shopper pays on delivery.'), locale })}
      ${field({ name: 'remote_fee', label: bi(locale, 'رسوم المناطق البعيدة', 'Remote-area fee'), type: 'number', value: z.remote_fee ?? 0, locale })}
      ${field({
        name: 'is_remote',
        label: bi(locale, 'منطقة بعيدة', 'Remote area'),
        type: 'select',
        value: String(z.is_remote || 0),
        options: [
          { value: '0', label: bi(locale, 'لأ', 'No') },
          { value: '1', label: bi(locale, 'أيوه', 'Yes') }
        ],
        locale
      })}
      ${field({ name: 'base_weight_g', label: bi(locale, 'الوزن المشمول (جرام)', 'Weight included (g)'), type: 'number', value: z.base_weight_g ?? 1000, hint: bi(locale, 'أول كيلو داخل في السعر.', 'The first kilo is inside the price.'), locale })}
      ${field({ name: 'fee_per_kg', label: bi(locale, 'سعر كل كيلو زيادة', 'Price per extra kg'), type: 'number', value: z.fee_per_kg ?? 0, locale })}
      ${field({ name: 'free_items', label: bi(locale, 'عدد القطع المشمولة', 'Items included'), type: 'number', value: z.free_items ?? 0, locale })}
      ${field({ name: 'extra_item_fee', label: bi(locale, 'سعر كل قطعة زيادة', 'Fee per extra item'), type: 'number', value: z.extra_item_fee ?? 0, locale })}
      ${field({
        name: 'is_active',
        label: t(locale, 'label.status'),
        type: 'select',
        value: String(z.is_active === undefined ? 1 : z.is_active),
        options: [
          { value: '1', label: bi(locale, 'مفعّلة', 'Active') },
          { value: '0', label: bi(locale, 'مقفولة', 'Off') }
        ],
        locale
      })}
      <div class="span-2">${field({
        name: 'cities',
        label: bi(locale, 'المدن في المنطقة', 'Cities in this zone'),
        type: 'textarea',
        value: z.cities || '',
        rows: 2,
        hint: bi(locale, 'اكتب المدن مفصولة بفاصلة، زي: القاهرة، الجيزة، بنها', 'Separate cities with a comma: Cairo, Giza, Banha'),
        locale
      })}</div>
    </div>
    <div class="form-actions">
      <button class="btn btn-primary" type="submit">${esc(t(locale, 'btn.save'))}</button>
      ${editing ? `<a class="btn btn-secondary" href="/ship">${esc(t(locale, 'btn.cancel'))}</a>` : ''}
    </div>
  </form>`;

  const statusLabel = (status) => ({
    pending: bi(locale, 'جديد', 'New'),
    out_for_delivery: bi(locale, 'قيد التوصيل', 'Out for delivery'),
    delivered: bi(locale, 'تم التسليم', 'Delivered'),
    refused: bi(locale, 'تم الرفض', 'Refused'),
    postponed: bi(locale, 'مؤجل', 'Postponed')
  })[status] || status;

  const shipmentRows = table({
    columns: [
      { label: bi(locale, 'الطلب', 'Order') },
      { label: bi(locale, 'العميل', 'Customer') },
      { label: bi(locale, 'شركة الشحن', 'Carrier') },
      { label: bi(locale, 'رقم التتبع', 'Tracking') },
      { label: bi(locale, 'الحالة', 'Status') },
      { label: bi(locale, 'تكلفة الشحن', 'Cost') },
      { label: bi(locale, 'تحصيل عند الاستلام', 'COD') },
      { label: '', align: 'end' }
    ],
    rows: shipments.map((row) => [
      `<a href="/app/store/orders/${attr(row.order_id)}">${esc(row.order_number)}</a>`,
      esc(row.customer_name),
      esc(row.carrier_name || '—'),
      row.tracking_number ? `<span class="mono">${esc(row.tracking_number)}</span>` : '—',
      `<span class="badge badge-${row.status === 'delivered' ? 'ok' : row.status === 'refused' ? 'danger' : 'info'}">${esc(row.lifecycle_status ? require('../services/shipLifecycle').label(row.lifecycle_status, locale) : statusLabel(row.status))}</span>`,
      esc(money(row.cost)),
      esc(money(row.cod_amount)),
      `<span class="pos-hold-actions">
        <a class="btn btn-secondary btn-sm" href="/app/store/orders/${attr(row.order_id)}">${esc(bi(locale, 'افتح الطلب', 'Open order'))}</a>
        ${row.tracking_number ? `<a class="btn btn-ghost btn-sm" href="/ship/waybills/${attr(row.id)}">${esc(bi(locale, 'البوليصة', 'Waybill'))}</a>` : ''}
        ${row.carrier_code ? `<form method="post" action="/ship/shipments/${attr(row.id)}/sync" class="inline-form"><input type="hidden" name="_csrf" value="${attr(ctx.csrf)}"><button class="btn btn-ghost btn-sm" type="submit">${esc(bi(locale, 'حدّث الحالة', 'Sync status'))}</button></form>` : ''}
        ${row.label_url ? `<a class="btn btn-secondary btn-sm" href="${attr(row.label_url)}" target="_blank" rel="noopener">${esc(bi(locale, 'بوليصة الشركة', "Carrier's label"))}</a>` : (row.carrier_code && row.tracking_number && canConnect ? `<form method="post" action="/ship/shipments/${attr(row.id)}/label" class="inline-form"><input type="hidden" name="_csrf" value="${attr(ctx.csrf)}"><button class="btn btn-ghost btn-sm" type="submit">${esc(bi(locale, 'نزّل بوليصة الشركة', "Get the carrier's label"))}</button></form>` : '')}
      </span>`
    ]),
    empty: bi(locale, 'مفيش شحنات لسه. الشحنة بتتعمل من صفحة الطلب بعد التجهيز.', 'No shipments yet. A shipment is created from the order page once it is prepared.')
  });

  const shipmentsPanel = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الشحنات', 'Shipments'))}</h2>
      <a class="btn btn-secondary btn-sm" href="/ship/settlements">${esc(bi(locale, 'التسويات والتحصيل', 'Settlements and COD'))}</a>
      <span class="muted">${esc(bi(locale, 'حالة الشحنة هي نفس حالة الطلب: التسليم بيسلّم الطلب، والرفض بيلغيه ويرجّع المخزون.', 'A shipment carries the order status: delivering it delivers the order, refusing it cancels the order and restores stock.'))}</span></div>
    ${shipmentRows}
  </div>`;

  const carrierCards = carriers
    .map((carrier) => {
      const badge = carrier.status === 'connected'
        ? `<span class="badge badge-ok">${esc(bi(locale, 'متصلة', 'connected'))}</span>`
        : carrier.status === 'error'
          ? `<span class="badge badge-danger">${esc(bi(locale, 'فشل الاتصال', 'connection failed'))}</span>`
          : `<span class="badge badge-muted">${esc(bi(locale, 'غير متصلة', 'not connected'))}</span>`;
      const lastError = carrier.last_error
        ? `<p class="field-error">${esc(bi(locale, 'آخر خطأ', 'Last error'))}: <span class="mono" dir="ltr">${esc(carrier.last_error)}</span></p>`
        : '';
      const form = canConnect
        ? `<form method="post" action="/ship/carriers/${attr(carrier.carrier)}" class="pos-form">
            ${csrfInput(ctx.csrf)}
            ${field({ name: 'api_key', label: bi(locale, 'مفتاح الـAPI', 'API key'), value: '', hint: carrier.has_key ? bi(locale, `محفوظ: ${carrier.key_hint} — سيبه فاضي لو مش عايز تغيّره`, `Saved: ${carrier.key_hint} — leave empty to keep it`) : bi(locale, 'المفتاح بيتخزن مشفّر ومش بيظهر تاني.', 'The key is stored encrypted and never shown again.') })}
            ${(carrier.environments || []).length > 1
              ? field({ name: 'environment', label: bi(locale, 'البيئة', 'Environment'), type: 'select', value: carrier.environment, options: (carrier.environments || []).map((env) => ({ value: env, label: env === 'staging' ? bi(locale, 'تجريبية (Sandbox)', 'Staging (sandbox)') : bi(locale, 'الإنتاج', 'Production') })) })
              : `<p class="muted">${esc(bi(locale, 'البيئة: الإنتاج (الشركة دي مش بتوفر بيئة تجريبية)', 'Environment: production (this carrier documents no sandbox)'))}</p>`}
            ${carrier.carrier === 'shipblu' ? field({ name: 'zone_id', label: bi(locale, 'معرّف المنطقة عند الشركة', 'Carrier zone id'), value: carrier.zone_id || '', hint: bi(locale, 'من قائمة مناطق الشركة، مش من عندنا.', "From the carrier's own zone list, not ours.") }) : ''}
            ${field({ name: 'package_size', label: bi(locale, 'حجم الباكدج (1-4)', 'Package size (1-4)'), type: 'number', value: String(carrier.package_size || 1) })}
            <div class="pos-hold-actions">
              <button class="btn btn-secondary" type="submit">${esc(bi(locale, 'احفظ المفتاح', 'Save the key'))}</button>
              <button class="btn btn-primary" type="submit" formaction="/ship/carriers/${attr(carrier.carrier)}/test">${esc(bi(locale, 'اختبر الاتصال', 'Test the connection'))}</button>
            </div>
          </form>`
        : '';
      return `<div class="carrier-card">
        <div class="panel-head"><h3>${esc(carrier.name_ar || carrier.name)}</h3>${badge}</div>
        <p class="muted">${esc(carrier.name)} · ${esc(carrier.environment === 'staging' ? bi(locale, 'بيئة الاختبار', 'Staging') : bi(locale, 'الإنتاج', 'Production'))}${carrier.last_tested_at ? ` · ${esc(bi(locale, 'آخر اختبار', 'last tested'))} ${esc(dateTime(carrier.last_tested_at, locale))}` : ''}</p>
        ${lastError}
        ${form}
        ${carrier.status === 'connected' ? (() => {
          const hook = webhooks.find((entry) => entry.carrier === carrier.carrier) || { status: 'not_registered' };
          // A registration that points at an address this deployment no longer
          // serves is not "active": the merchant must not be told updates work.
          const label = hook.status === 'stale' ? bi(locale, 'غير متصل — محتاج يتسجّل من جديد على الدومين الحقيقي', 'Not connected — needs re-registering on the real domain')
            : hook.status === 'active' ? bi(locale, 'مسجّل ويستقبل التحديثات', 'Registered and receiving updates')
            : hook.status === 'failing' ? bi(locale, 'التسجيل فشل', 'Registration failed')
            : bi(locale, 'مش مسجّل', 'Not registered');
          return `<div class="carrier-webhook">
            <p class="muted">${esc(bi(locale, 'تحديثات الحالة من الشركة (webhook)', 'Status updates from the carrier (webhook)'))}: <strong>${esc(label)}</strong>
            ${hook.endpoint_url ? `<br><span class="muted">${esc(bi(locale, 'العنوان المسجّل عند الشركة', 'The address registered at the carrier'))}: <span class="mono" dir="ltr">${esc(hook.endpoint_url)}</span></span>` : ''}
            ${hook.last_event_at ? ` · ${esc(bi(locale, 'آخر حدث', 'last event'))} ${esc(dateTime(hook.last_event_at, locale))}` : ''}</p>
            <form method="post" action="/ship/carriers/${attr(carrier.carrier)}/webhook" class="inline-form">
              ${csrfInput(ctx.csrf)}
              <button class="btn btn-secondary btn-sm" type="submit">${esc(hook.status === 'not_registered' ? bi(locale, 'سجّل الـwebhook عند الشركة', 'Register the webhook with the carrier') : bi(locale, 'حدّث التسجيل', 'Update the registration'))}</button>
            </form>
            <div class="carrier-coverage">
              <p class="muted">${esc(bi(locale, 'تغطية الشركة الحقيقية', "The carrier's own coverage"))}: ${coverage.length
                ? esc(bi(locale, `${coverage.reduce((n, c) => n + c.cities, 0)} مدينة و${coverage.reduce((n, c) => n + c.zones, 0)} منطقة في ${coverage.length} محافظة`, `${coverage.reduce((n, c) => n + c.cities, 0)} cities and ${coverage.reduce((n, c) => n + c.zones, 0)} zones across ${coverage.length} governorates`))
                : esc(bi(locale, 'لسه ما اتقرأتش', 'not read yet'))}</p>
              <form method="post" action="/ship/carriers/${attr(carrier.carrier)}/coverage" class="inline-form">
                ${csrfInput(ctx.csrf)}
                <button class="btn btn-ghost btn-sm" type="submit">${esc(bi(locale, 'اقرأ التغطية من الشركة', "Read the coverage from the carrier"))}</button>
              </form>
              ${coverage.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>${esc(bi(locale, 'المحافظة', 'Governorate'))}</th><th>${esc(bi(locale, 'مدن', 'Cities'))}</th><th>${esc(bi(locale, 'مناطق', 'Zones'))}</th></tr></thead><tbody>${coverage
                .map((row) => `<tr><td>${esc(row.governorate)}</td><td>${row.cities}</td><td>${row.zones}</td></tr>`)
                .join('')}</tbody></table></div>` : ''}
            </div>
          </div>`;
        })() : ''}
        ${carrier.status === 'connected'
          ? `<form method="post" action="/ship/shipments/from-order" class="pos-form">
              ${csrfInput(ctx.csrf)}
              <input type="hidden" name="carrier" value="${attr(carrier.carrier)}">
              ${field({ name: 'order_number', label: bi(locale, 'اعمل شحنة من طلب برقمه', 'Create a shipment from an order number'), required: true, placeholder: 'S-123456-ABC' })}
              <button class="btn btn-primary" type="submit">${esc(bi(locale, 'أنشئ الشحنة عند الشركة', 'Create it at the carrier'))}</button>
            </form>`
          : `<p class="muted">${esc(bi(locale, 'الشحنة مش هتتبعت للشركة غير لما الاتصال ينجح. لحد ساعتها البوليصة ورقم التتبع بيتسجلوا يدوي من صفحة الطلب.', 'Nothing is sent to the carrier until the connection succeeds. Until then the waybill and tracking number are recorded by hand on the order.'))}</p>`}
      </div>`;
    })
    .join('');

  const logRows = carrierLogs.map((log) => [
    `<span dir="ltr">${esc(dateTime(log.created_at, locale))}</span>`,
    esc(log.carrier),
    `<span class="mono" dir="ltr">${esc(log.method)} ${esc(log.endpoint)}</span>`,
    log.status_code ? `<span class="mono">${esc(String(log.status_code))}</span>` : '—',
    log.error ? `<span class="pos-diff">${esc(log.error)}</span>` : `<span class="muted">${esc(bi(locale, 'تم', 'ok'))}</span>`
  ]);

  const carriersPanel = `<div class="panel" id="carriers">
    <div class="panel-head"><h2>${esc(bi(locale, 'شركات الشحن', 'Carriers'))}</h2>
      <span class="muted">${esc(bi(locale, 'الحالة بتتغير بس لما نداء حقيقي للشركة ينجح.', 'The status changes only when a real call to the carrier succeeds.'))}</span></div>
    ${carrierCards || `<p class="muted">${esc(bi(locale, 'مفيش شركة متاحة للربط.', 'No carrier is available to connect.'))}</p>`}
    ${carrierLogs.length
      ? `<h3 class="pos-sub">${esc(bi(locale, 'سجل النداءات', 'Call log'))}</h3>
         ${table({ columns: [
           { label: bi(locale, 'الوقت', 'Time') },
           { label: bi(locale, 'الشركة', 'Carrier') },
           { label: bi(locale, 'النداء', 'Call') },
           { label: bi(locale, 'الكود', 'Code') },
           { label: bi(locale, 'النتيجة', 'Result') }
         ], rows: logRows })}`
      : ''}
  </div>`;

  return `<div class="two-col">
    <div>
      <div class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'مناطق التوصيل', 'Delivery zones'))}</h2>
          <span class="muted">${esc(bi(locale, 'الشحن بيتحسب من مدينة العميل.', 'Shipping is priced from the customer city.'))}</span></div>
        ${list}
      </div>
      ${carriersPanel}
    </div>
    <div>${form}</div>
  </div>
  <div class="u-3">${shipmentsPanel}</div>
  <div class="u-3">${require('./returns').attemptsPanel(ctx, { attemptRows, openReturns, reasons })}</div>`;
}


/** Statements: what the carrier should have collected and sent, and what did. */
function settlementsPage(ctx, { list = [], open = null }) {
  const locale = ctx.locale;
  const rows = list.map((row) => [
    `<a href="/ship/settlements?settlement=${attr(row.id)}"><span class="mono">${esc(row.number)}</span></a>`,
    esc(row.carrier),
    `<span dir="ltr">${esc(dateTime(row.period_from, locale))} — ${esc(dateTime(row.period_to, locale))}</span>`,
    String(row.shipments_count),
    esc(money(row.cod_expected)),
    esc(money(row.cod_collected)),
    esc(money(row.shipping_cost)),
    esc(money(row.cod_fee)),
    `<strong>${esc(money(row.net_due))}</strong>`,
    row.status === 'closed'
      ? badge(locale, 'active', bi(locale, 'مقفولة', 'Closed'))
      : row.status === 'transferred'
        ? badge(locale, 'pending', bi(locale, 'اتحوّلت', 'Transferred'))
        : badge(locale, 'pending', bi(locale, 'مفتوحة', 'Open')),
    row.status === 'transferred' || row.status === 'closed'
      ? `<span class="${row.difference === 0 ? 'muted' : 'field-error'}">${esc(money(row.difference))}</span>`
      : '—'
  ]);

  const tableHtml = table({
    columns: [
      { label: bi(locale, 'رقم التسوية', 'Statement') },
      { label: bi(locale, 'الشركة', 'Carrier') },
      { label: bi(locale, 'الفترة', 'Period') },
      { label: bi(locale, 'شحنات', 'Shipments') },
      { label: bi(locale, 'المتوقع تحصيله', 'COD expected') },
      { label: bi(locale, 'المحصّل فعلًا', 'COD collected') },
      { label: bi(locale, 'تكلفة الشحن', 'Shipping cost') },
      { label: bi(locale, 'رسوم التحصيل', 'COD fee') },
      { label: bi(locale, 'صافي المستحق', 'Net due') },
      { label: t(locale, 'label.status') },
      { label: bi(locale, 'الفرق', 'Difference') }
    ],
    rows,
    empty: bi(locale, 'مفيش تسويات لسه. اعمل تسوية لشحنات اتسلّمت في فترة معينة.', 'No statements yet. Build one for the shipments delivered in a period.')
  });

  const form = `<form method="post" action="/ship/settlements" class="panel">
    ${csrfInput(ctx.csrf)}
    <div class="panel-head"><h2>${esc(bi(locale, 'تسوية جديدة', 'New statement'))}</h2>
      <span class="muted">${esc(bi(locale, 'بتضم الشحنات المسلّمة اللي لسه ما دخلتش تسوية، مرة واحدة لكل شحنة.', 'It takes delivered shipments that are not in a statement yet, once per shipment.'))}</span></div>
    <div class="form-grid">
      ${field({ name: 'carrier', label: bi(locale, 'الشركة', 'Carrier'), type: 'select', value: 'shipblu', options: [{ value: 'shipblu', label: 'ShipBlu' }], locale })}
      ${field({ name: 'from', label: bi(locale, 'من تاريخ', 'From date'), type: 'date', value: '', locale })}
      ${field({ name: 'to', label: bi(locale, 'إلى تاريخ', 'To date'), type: 'date', value: '', locale })}
      ${field({ name: 'expected_date', label: bi(locale, 'تاريخ التحويل المتوقع', 'Expected transfer date'), type: 'date', value: '', locale })}
    </div>
    <div class="form-actions"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'اعمل التسوية', 'Build the statement'))}</button></div>
  </form>`;

  let detailHtml = '';
  if (open) {
    const lines = open.lines.map((line) => [
      line.order_number ? `<a href="/app/store/orders/${attr(line.order_id)}">${esc(line.order_number)}</a>` : '—',
      line.tracking ? `<span class="mono" dir="ltr">${esc(line.tracking)}</span>` : '—',
      esc(money(line.order_value)),
      esc(money(line.cod_expected)),
      esc(money(line.cod_collected)),
      esc(money(line.shipping_cost)),
      esc(money(line.cod_fee)),
      `<strong>${esc(money(line.net_due))}</strong>`,
      `<span dir="ltr">${esc(dateTime(line.delivered_at, locale))}</span>`
    ]);
    detailHtml = `<div class="panel">
      <div class="panel-head"><h2>${esc(open.number)} · ${esc(open.carrier)}</h2>
        <a class="btn btn-secondary btn-sm" href="/ship/settlements/${attr(open.id)}/export">${esc(bi(locale, 'نزّل كشف CSV', 'Export CSV'))}</a></div>
      ${table({
        columns: [
          { label: bi(locale, 'الطلب', 'Order') },
          { label: bi(locale, 'رقم التتبع', 'Tracking') },
          { label: bi(locale, 'قيمة الطلب', 'Order value') },
          { label: bi(locale, 'المتوقع تحصيله', 'COD expected') },
          { label: bi(locale, 'المحصّل', 'Collected') },
          { label: bi(locale, 'تكلفة الشحن', 'Shipping') },
          { label: bi(locale, 'رسوم التحصيل', 'COD fee') },
          { label: bi(locale, 'صافي المستحق', 'Net due') },
          { label: bi(locale, 'تاريخ التسليم', 'Delivered') }
        ],
        rows: lines,
        empty: bi(locale, 'مفيش سطور.', 'No lines.')
      })}
      <div class="kv"><span>${esc(bi(locale, 'صافي المستحق من الشركة', 'Net due from the carrier'))}</span><strong>${esc(money(open.net_due))}</strong></div>
      ${open.status === 'open' ? `<form method="post" action="/ship/settlements/${attr(open.id)}/transfer" class="pos-form">
        ${csrfInput(ctx.csrf)}
        ${field({ name: 'amount', label: bi(locale, 'المبلغ اللي وصل فعلًا', 'The amount that actually arrived'), type: 'number', value: String(open.net_due), required: true, locale })}
        ${field({ name: 'reference', label: bi(locale, 'مرجع التحويل', 'Transfer reference'), value: '', locale })}
        ${field({ name: 'transferred_at', label: bi(locale, 'تاريخ التحويل', 'Transfer date'), type: 'date', value: '', locale })}
        <button class="btn btn-primary" type="submit">${esc(bi(locale, 'سجّل التحويل', 'Record the transfer'))}</button>
      </form>` : `<p class="muted">${esc(bi(locale, `التحويل المسجّل: ${money(open.transferred_amount || 0)} · الفرق: ${money(open.difference)}`, `Recorded transfer: ${money(open.transferred_amount || 0)} · difference: ${money(open.difference)}`))}</p>`}
    </div>`;
  }

  return `<div class="stack">
    ${form}
    <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'التسويات', 'Statements'))}</h2></div>${tableHtml}</div>
    ${detailHtml}
  </div>`;
}

module.exports = {
  settlementsPage, zonesPage };

/**
 * The transition log of one shipment, as it is stored.
 *
 * Every row shows who moved it, when, from which state to which, and why. The
 * chain check is printed at the top: if a row were edited or removed, the page
 * would say so instead of showing a clean history.
 */
function historyPage(ctx, { shipment, rows = [], chain = { ok: true, count: 0 } }) {
  const locale = ctx.locale;
  const lifecycle = require('../services/shipLifecycle');
  const chainLine = chain.ok
    ? bi(locale, `السجل سليم — ${chain.count} حركة متسلسلة ومتحقق منها`, `Log intact — ${chain.count} chained transitions verified`)
    : bi(locale, 'السجل متلاعب فيه: سطر اتعدّل أو اتشال', 'The log has been tampered with: a row was edited or removed');
  const table = rows.length
    ? `<div class="table-wrap"><table class="table table-wide log-table">
        <thead><tr>
          <th>${esc(bi(locale, 'الوقت', 'When'))}</th>
          <th>${esc(bi(locale, 'من', 'From'))}</th>
          <th>${esc(bi(locale, 'إلى', 'To'))}</th>
          <th>${esc(bi(locale, 'السبب', 'Reason'))}</th>
          <th>${esc(bi(locale, 'بواسطة', 'By'))}</th>
          <th>${esc(bi(locale, 'المصدر', 'Source'))}</th>
        </tr></thead>
        <tbody>${rows
          .map(
            (row) => `<tr>
              <td data-label="${attr(bi(locale, 'الوقت', 'When'))}">${esc(String(row.created_at || '').slice(0, 16).replace('T', ' ').split(' ').reverse().join(' '))}</td>
              <td data-label="${attr(bi(locale, 'من', 'From'))}">${esc(row.from_status ? lifecycle.label(row.from_status, locale) : '—')}</td>
              <td data-label="${attr(bi(locale, 'إلى', 'To'))}"><strong>${esc(lifecycle.label(row.to_status, locale))}</strong></td>
              <td data-label="${attr(bi(locale, 'السبب', 'Reason'))}">${esc(row.reason || '—')}</td>
              <td data-label="${attr(bi(locale, 'بواسطة', 'By'))}">${esc(row.actor_name || '—')}</td>
              <td data-label="${attr(bi(locale, 'المصدر', 'Source'))}">${esc(lifecycle.sourceLabel(row.source, locale))}</td>
            </tr>`
          )
          .join('')}</tbody>
      </table></div>`
    : `<div class="empty">${esc(bi(locale, 'مفيش حركات مسجلة للشحنة دي.', 'No transitions recorded for this shipment.'))}</div>`;
  return `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'حالة الشحنة الآن', 'The shipment now'))}</h2>
      <span class="muted">${esc(shipment.tracking_number || shipment.id)}</span></div>
    <p><strong>${esc(lifecycle.label(shipment.lifecycle_status || 'new', locale))}</strong> · ${esc(chainLine)}</p>
    <p class="muted">${esc(bi(locale, 'السجل لا يُعدَّل: كل سطر مربوط بالذي قبله ببصمة.', 'The log is append-only: each row is chained to the one before it by a hash.'))}</p>
  </div>
  <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'سجل الحالات', 'Transition log'))}</h2></div>${table}</div>
  <p><a class="btn btn-secondary" href="/ship">${esc(bi(locale, 'رجوع للشحنات', 'Back to shipments'))}</a></p>`;
}

module.exports.historyPage = historyPage;
