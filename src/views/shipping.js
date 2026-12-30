'use strict';
/** Shipping screens inside the merchant workspace: delivery zones first. */
const { esc, attr, table, field, badge, money, csrfInput, date, dateTime, statCard } = require('./layout');
const { t, bi } = require('../core/i18n');

function zonesPage(ctx, { zones, shipments = [], editing = null, carriers = [], carrierLogs = [], webhooks = [], coverage = [], coverageByCarrier = {}, coverageRowsByCarrier = {}, coverageCity = null, attemptRows = [], openReturns = [], reasons = {}, canConnect = false }) {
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
    pending: bi(locale, 'لم يبدأ التوصيل', 'Delivery not started'),
    out_for_delivery: bi(locale, 'قيد التوصيل', 'Out for delivery'),
    delivered: bi(locale, 'تم التسليم', 'Delivered'),
    refused: bi(locale, 'تم الرفض', 'Refused'),
    postponed: bi(locale, 'مؤجل', 'Postponed')
  })[status] || status;

  const shipmentRows = table({
    columns: [
      { label: '' },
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
      // The box belongs to the print form outside the table: a form inside a
      // table row would swallow the row's own buttons.
      `<input type="checkbox" name="ids" value="${attr(row.id)}" form="print-picked" aria-label="${attr(bi(locale, 'اختار للطبع', 'Select to print'))}">`,
      `<a href="/app/store/orders/${attr(row.order_id)}">${esc(row.order_number)}</a>`,
      `<strong>${esc(row.customer_name)}</strong>${row.phone ? `<div class="muted mono" dir="ltr">${esc(row.phone)}</div>` : ''}`,
      esc(row.carrier_name || (row.merchant_name ? row.merchant_name : '—')),
      row.tracking_number ? `<span class="mono" dir="ltr">${esc(row.tracking_number)}</span>` : '—',
      `<span class="badge badge-${row.status === 'delivered' ? 'ok' : row.status === 'refused' ? 'danger' : 'info'}">${esc(row.lifecycle_status ? require('../services/shipLifecycle').label(row.lifecycle_status, locale) : statusLabel(row.status))}</span>`,
      esc(money(row.cost)),
      esc(money(row.cod_amount)),
      `<span class="pos-hold-actions">
        <a class="btn btn-secondary btn-sm" href="/app/store/orders/${attr(row.order_id)}">${esc(bi(locale, 'افتح الطلب', 'Open order'))}</a>
        <a class="btn btn-ghost btn-sm" href="/ship/waybills/${attr(row.id)}">${esc(bi(locale, 'البوليصة', 'Waybill'))}</a>
        <a class="btn btn-ghost btn-sm" href="/ship/waybills/${attr(row.id)}?size=label">${esc(bi(locale, 'ليبل', 'Label'))}</a>
        ${row.carrier_code ? `<form method="post" action="/ship/shipments/${attr(row.id)}/sync" class="inline-form"><input type="hidden" name="_csrf" value="${attr(ctx.csrf)}"><button class="btn btn-ghost btn-sm" type="submit">${esc(bi(locale, 'حدّث الحالة', 'Sync status'))}</button></form>` : ''}
        ${row.label_url ? `<a class="btn btn-secondary btn-sm" href="${attr(row.label_url)}" target="_blank" rel="noopener">${esc(bi(locale, 'بوليصة الشركة', "Carrier's label"))}</a>` : (row.carrier_code && row.tracking_number && canConnect ? `<form method="post" action="/ship/shipments/${attr(row.id)}/label" class="inline-form"><input type="hidden" name="_csrf" value="${attr(ctx.csrf)}"><button class="btn btn-ghost btn-sm" type="submit">${esc(bi(locale, 'نزّل بوليصة الشركة', "Get the carrier's label"))}</button></form>` : '')}
      </span>`
    ]),
    empty: bi(locale, 'مفيش شحنات لسه. سجّل شحنة من «شحنة جديدة»، أو اربط متجرك واقرا طلباته الواردة.', 'No shipments yet. Record one from “New shipment”, or connect a shop and read its incoming orders.')
  });

  const shipmentsPanel = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الشحنات', 'Shipments'))}</h2>
      <a class="btn btn-primary btn-sm" href="/ship/intake">${esc(bi(locale, '+ شحنة جديدة', '+ New shipment'))}</a>
      <form id="print-picked" method="get" action="/ship/waybills" class="inline-form"></form>
      <button class="btn btn-secondary btn-sm" type="submit" form="print-picked">${esc(bi(locale, 'اطبع المختار', 'Print selected'))}</button>
      <a class="btn btn-secondary btn-sm" href="/ship/settlements">${esc(bi(locale, 'التسويات والتحصيل', 'Settlements and COD'))}</a>
      <span class="muted">${esc(bi(locale, 'حالة الشحنة هي نفس حالة الطلب: التسليم بيسلّم الطلب، والرفض بيلغيه ويرجّع المخزون.', 'A shipment carries the order status: delivering it delivers the order, refusing it cancels the order and restores stock.'))}</span></div>
    ${shipmentRows}
  </div>`;

  const carrierCards = carriers
    .map((carrier) => {
      // Each card shows its own carrier's coverage: ShipBlu's zones say nothing
      // about Bosta's districts.
      const coverage = coverageByCarrier[carrier.carrier] || [];
      const coverageRows = coverageRowsByCarrier[carrier.carrier] || [];
      const coverageCities = [];
      const citySeen = new Set();
      for (const row of coverageRows) {
        const id = row.governorate_id || row.governorate;
        if (!id || citySeen.has(id)) continue;
        citySeen.add(id);
        coverageCities.push({ id, name: row.governorate || id });
      }
      const selectedDistrict = coverageRows.find((row) => String(row.zone_id) === String(carrier.zone_id || '')) || null;
      // The picker opens on the city the saved district belongs to, so the city
      // control and the chosen-district line can never disagree: a merchant
      // reading "El Kalioubia - Benha" must not see another city selected above.
      const askedCity = coverageCity && coverageCities.some((city) => String(city.id) === String(coverageCity)) ? String(coverageCity) : null;
      const cardCity = askedCity || (selectedDistrict && selectedDistrict.governorate_id ? String(selectedDistrict.governorate_id) : null);
      const cardCityName = (coverageCities.find((city) => String(city.id) === String(cardCity)) || {}).name || null;
      const districts = cardCity ? coverageRows.filter((row) => String(row.governorate_id) === String(cardCity)) : [];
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
            ${field({ name: 'api_key', label: bi(locale, 'مفتاح الـAPI', 'API key'), value: '', placeholder: carrier.has_key ? carrier.key_hint : '', hint: carrier.has_key ? bi(locale, `محفوظ: ${carrier.key_hint} — سيبه فاضي لو مش عايز تغيّره`, `Saved: ${carrier.key_hint} — leave empty to keep it`) : bi(locale, 'المفتاح بيتخزن مشفّر ومش بيظهر تاني.', 'The key is stored encrypted and never shown again.') })}
            ${(carrier.environments || []).length > 1
              ? field({ name: 'environment', label: bi(locale, 'البيئة', 'Environment'), type: 'select', value: carrier.environment, options: (carrier.environments || []).map((env) => ({ value: env, label: env === 'staging' ? bi(locale, 'تجريبية (Sandbox)', 'Staging (sandbox)') : bi(locale, 'الإنتاج', 'Production') })) })
              : `<p class="muted">${esc(bi(locale, 'البيئة: الإنتاج (الشركة دي مش بتوفر بيئة تجريبية)', 'Environment: production (this carrier documents no sandbox)'))}</p>`}
            ${carrier.carrier === 'shipblu' ? field({ name: 'zone_id', label: bi(locale, 'معرّف المنطقة عند الشركة', 'Carrier zone id'), value: carrier.zone_id || '', hint: bi(locale, 'من قائمة مناطق الشركة، مش من عندنا.', "From the carrier's own zone list, not ours.") }) : ''}
            ${carrier.address_kind === 'district' ? (coverageCities.length
              ? `<label class="field"><span class="field-label">${esc(bi(locale, 'المنطقة اللي بتتبعت مع كل عنوان', 'District sent with every address'))}</span>
                  ${cardCity
                    ? `<select name="zone_id">${districts.map((row) => `<option value="${attr(row.zone_id)}"${selectedDistrict && selectedDistrict.zone_id === row.zone_id ? ' selected' : ''}>${esc(row.city || '')} — ${esc(row.zone_name || '')}</option>`).join('')}</select>
                       <span class="field-hint">${esc(bi(locale, 'بتتحط على عنوان العميل في كل شحنة للشركة دي.', "It goes on the customer's address on every shipment with this carrier."))}</span>`
                    : `<span class="field-hint">${esc(bi(locale, 'اختار المدينة الأول من فوق، وبعدين المنطقة هتظهر هنا.', 'Choose the city above first; its districts appear here.'))}</span>`}
                 </label>`
              : `<p class="muted">${esc(bi(locale, 'اقرأ تغطية الشركة الأول عشان تختار المنطقة.', "Read the carrier's coverage first, then pick the district."))}</p>`) : ''}

            ${field({ name: 'package_size', label: bi(locale, 'حجم الباكدج (1-4)', 'Package size (1-4)'), type: 'number', value: String(carrier.package_size || 1) })}
            <div class="pos-hold-actions">
              <button class="btn btn-secondary" type="submit">${esc(bi(locale, 'احفظ المفتاح', 'Save the key'))}</button>
              <button class="btn btn-primary" type="submit" formaction="/ship/carriers/${attr(carrier.carrier)}/test">${esc(bi(locale, 'اختبر الاتصال', 'Test the connection'))}</button>
            </div>
          </form>`
        : '';
      // A GET form of its own: the city chooses which districts the save form
      // below offers, and nesting it inside that POST form would break both.
      const districtChooser = carrier.address_kind === 'district' && coverageCities.length && canConnect
        ? `<form method="get" action="/ship#carriers" class="inline-form carrier-district-city">
            <label class="field"><span class="field-label">${esc(bi(locale, 'مدينة الشركة', 'Carrier city'))}</span>
              <select name="coverage_city">${coverageCities.map((city) => `<option value="${attr(city.id)}"${String(cardCity) === String(city.id) ? ' selected' : ''}>${esc(city.name)}</option>`).join('')}</select>
            </label>
            <button class="btn btn-ghost btn-sm" type="submit">${esc(bi(locale, 'اعرض المناطق', 'Show districts'))}</button>
            ${selectedDistrict ? `<span class="muted">${esc(bi(locale, 'المختار', 'selected'))}: <strong>${esc(selectedDistrict.governorate)} — ${esc(selectedDistrict.zone_name || '')}</strong></span>` : ''}
          </form>`
        : '';
      return `<div class="carrier-card">
        <div class="panel-head"><h3>${esc(carrier.name_ar || carrier.name)}</h3>${badge}<span class="badge badge-muted">${esc(carrier.environment === 'staging' ? bi(locale, 'بيئة الاختبار', 'Sandbox') : bi(locale, 'الإنتاج', 'Production'))}</span></div>
        <p class="muted">${esc(carrier.name)} · ${esc(carrier.environment === 'staging' ? bi(locale, 'بيئة الاختبار', 'Staging') : bi(locale, 'الإنتاج', 'Production'))}${carrier.last_tested_at ? ` · ${esc(bi(locale, 'آخر اختبار', 'last tested'))} ${esc(dateTime(carrier.last_tested_at, locale))}` : ''}</p>
        ${lastError}
        ${districtChooser}
        ${form}
        ${carrier.status === 'connected' ? (() => {
          const hook = webhooks.find((entry) => entry.carrier === carrier.carrier) || { status: 'not_registered' };
          // A registration that points at an address this deployment no longer
          // serves is not "active": the merchant must not be told updates work.
          const manual = carrier.webhook_setup === 'manual';
          const label = hook.status === 'stale' ? bi(locale, 'غير متصل — محتاج يتسجّل من جديد على الدومين الحقيقي', 'Not connected — needs re-registering on the real domain')
            : hook.status === 'active' ? bi(locale, 'مسجّل ويستقبل التحديثات', 'Registered and receiving updates')
            : hook.status === 'awaiting_setup' ? bi(locale, 'السر اتولد — انسخه عند الشركة عشان يبدأ', 'Secret generated — paste it at the carrier to start')
            : hook.status === 'failing' ? bi(locale, 'التسجيل فشل', 'Registration failed')
            : bi(locale, 'مش مسجّل', 'Not registered');
          return `<div class="carrier-webhook">
            <p class="muted">${esc(bi(locale, 'تحديثات الحالة من الشركة (webhook)', 'Status updates from the carrier (webhook)'))}: <strong>${esc(label)}</strong>
            ${hook.endpoint_url ? `<br><span class="muted">${esc(bi(locale, 'العنوان المسجّل عند الشركة', 'The address registered at the carrier'))}: <span class="mono" dir="ltr">${esc(hook.endpoint_url)}</span></span>` : ''}
            ${hook.last_event_at ? ` · ${esc(bi(locale, 'آخر حدث', 'last event'))} ${esc(dateTime(hook.last_event_at, locale))}` : ''}</p>
            <form method="post" action="/ship/carriers/${attr(carrier.carrier)}/webhook${manual ? '/prepare' : ''}" class="inline-form">
              ${csrfInput(ctx.csrf)}
              <button class="btn btn-secondary btn-sm" type="submit">${esc(manual
                ? (hook.has_secret ? bi(locale, 'اعرض السر أو جدّده', 'Show the secret again, or rotate it') : bi(locale, 'جهّز العنوان والسر', 'Get the address and the secret'))
                : (hook.status === 'not_registered' ? bi(locale, 'سجّل الـwebhook عند الشركة', 'Register the webhook with the carrier') : bi(locale, 'حدّث التسجيل', 'Update the registration')))}</button>
            </form>
            <div class="carrier-coverage">
              <p class="muted">${esc(bi(locale, 'تغطية الشركة الحقيقية', "The carrier's own coverage"))}: ${coverage.length
                ? esc(bi(locale, `${coverage.reduce((n, c) => n + c.cities, 0)} مدينة و${coverage.reduce((n, c) => n + c.zones, 0)} منطقة في ${coverage.length} محافظة`, `${coverage.reduce((n, c) => n + c.cities, 0)} cities and ${coverage.reduce((n, c) => n + c.zones, 0)} zones across ${coverage.length} governorates`))
                : esc(bi(locale, 'لسه ما اتقرأتش', 'not read yet'))}</p>
              <form method="post" action="/ship/carriers/${attr(carrier.carrier)}/coverage" class="inline-form">
                ${csrfInput(ctx.csrf)}
                <button class="btn btn-ghost btn-sm" type="submit">${esc(bi(locale, 'اقرأ التغطية من الشركة', "Read the coverage from the carrier"))}</button>
              </form>
              ${coverage.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>${esc(bi(locale, 'المحافظة', 'Governorate'))}</th><th>${esc(bi(locale, 'مدن', 'Cities'))}</th><th>${esc(bi(locale, 'مناطق', 'Zones'))}</th></tr></thead><tbody>${(cardCityName ? coverage.filter((row) => String(row.governorate) === String(cardCityName)) : coverage)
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


/** The shipping company's inbox: merchant orders waiting for a shipment. */
function incomingPage(ctx, { rows = [], carriers = [], handoffs = [] }) {
  const locale = ctx.locale;
  const list = table({
    columns: [
      { label: bi(locale, 'الطلب', 'Order') },
      { label: bi(locale, 'العميل', 'Customer') },
      { label: bi(locale, 'المدينة', 'City') },
      { label: bi(locale, 'التحصيل', 'Collection') },
      { label: bi(locale, 'التاريخ', 'Date') },
      { label: '', align: 'end' }
    ],
    rows: rows.map((row) => [
      `<strong>${esc(row.number)}</strong><br><span class="muted">${esc(({ pending: bi(locale, 'قيد الانتظار', 'Pending'), confirmed: bi(locale, 'مؤكد', 'Confirmed'), shipped: bi(locale, 'تم الشحن', 'Shipped'), delivered: bi(locale, 'اتسلّم', 'Delivered'), cancelled: bi(locale, 'ملغي', 'Cancelled') })[row.status] || bi(locale, 'طلب', 'Order'))}</span>`,
      `${esc(row.customer_name || '—')}<br><span class="muted" dir="ltr">${esc(row.phone || '')}</span>`,
      esc(row.city || '—'),
      esc(money(row.total)),
      esc(date(row.created_at, locale)),
      `<form method="post" action="/ship/shipments/from-order" class="incoming-form">
        <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
        <input type="hidden" name="order_number" value="${attr(row.number)}">
        <select name="carrier" class="incoming-carrier">${(carriers.length ? carriers : ['shipblu']).map((code) => `<option value="${attr(code)}">${esc(code === 'shipblu' ? 'ShipBlu' : code === 'bosta' ? 'Bosta' : code)}</option>`).join('')}</select>
        <button class="btn btn-primary btn-sm" type="submit">${esc(bi(locale, 'اعمل شحنة', 'Create shipment'))}</button>
      </form>`
    ]),
    empty: bi(locale, 'مفيش طلبات مستنية شحنة.', 'No orders are waiting for a shipment.')
  });
  // ── parcels a merchant handed over ───────────────────────────────────────
  // The merchant's own shipment stays his; what arrives here is the offer to
  // carry it. Accepting writes the parcel in this company's own database, and a
  // refusal is kept with its reason so the merchant can read it on his order.
  const handoffService = require('../services/shipHandoff');
  const waiting = handoffs.filter((row) => row.status === 'sent' || row.status === 'receiving');
  const answered = handoffs.filter((row) => row.status === 'received' || row.status === 'rejected').slice(0, 8);
  const handoffTable = table({
    columns: [
      { label: bi(locale, 'التاجر', 'Merchant') },
      { label: bi(locale, 'الطلب', 'Order') },
      { label: bi(locale, 'المستلم', 'Receiver') },
      { label: bi(locale, 'المكان', 'Where') },
      { label: bi(locale, 'تحصيل', 'COD'), align: 'end' },
      { label: bi(locale, 'وقت التسليم', 'Handed over') },
      { label: '', align: 'end' }
    ],
    rows: handoffs.map((row) => {
      const pending = row.status === 'sent' || row.status === 'receiving';
      return [
        `<strong>${esc(row.merchant_tenant_name || '—')}</strong>`,
        `<span class="mono" dir="ltr">${esc(row.order_number || '—')}</span>`,
        `${esc(row.customer_name || '—')}<br><span class="muted mono" dir="ltr">${esc(row.phone || '')}</span>`,
        esc([row.governorate, row.area].filter(Boolean).join(' — ') || '—'),
        esc(money(row.cod_amount || 0)),
        esc(dateTime(row.sent_at, locale)),
        pending
          ? `<span class="pos-hold-actions">
              <form method="post" action="/ship/incoming/${attr(row.id)}/accept" class="inline-form">
                <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
                <button class="btn btn-primary btn-sm" type="submit">${esc(bi(locale, 'استلمها', 'Take it in'))}</button>
              </form>
              <form method="post" action="/ship/incoming/${attr(row.id)}/reject" class="inline-form">
                <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
                <input type="text" name="reason" placeholder="${attr(bi(locale, 'سبب الرفض', 'Why refuse'))}" required>
                <button class="btn btn-ghost btn-sm" type="submit">${esc(bi(locale, 'ارفض', 'Refuse'))}</button>
              </form>
            </span>`
          : `<span class="badge badge-${row.status === 'received' ? 'ok' : 'danger'}">${esc(handoffService.label(row.status, locale))}</span>`
      ];
    }),
    empty: bi(locale, 'مفيش شحنة جاية من تاجر دلوقتي.', 'No parcel has been handed over by a merchant yet.')
  });
  const handoffPanel = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'شحنات جاية من التجار', 'Parcels handed over by merchants'))}</h2>
      <span class="panel-sub">${esc(bi(locale, `في انتظارك ${waiting.length}`, `${waiting.length} waiting`))}</span></div>
    <p class="muted">${esc(bi(locale, 'التاجر بيسلّم الشحنة من عنده، وهي بتبان هنا. لما تستلمها بتتكتب في شحنات شركتك ببوليصة جديدة، ولو رفضتها بسبب التاجر بيشوفه على طلبه.', 'The merchant hands the parcel over on his side and it shows up here. Taking it in writes it into your own shipments with a new waybill; refusing keeps your reason where the merchant can read it on his order.'))}</p>
    ${handoffTable}
  </div>`;

  return `${handoffPanel}<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الطلبات الواردة', 'Incoming orders'))}</h2></div>
    <p class="muted">${esc(bi(locale, 'كل طلب متجر لسه ملهوش شحنة. أول ما تعمل شحنة بيختفي من هنا وبيظهر في الشحنات.', 'Every store order that has no shipment yet. Once a shipment is created it leaves this list and appears under Shipments.'))}</p>
    ${list}
  </div>`;
}


/** Shipping reports: delivery, returns and collection, counted from the rows. */
function reportsPage(ctx, report) {
  const locale = ctx.locale;
  const t = report.totals;
  const STATUS_AR = {
    pending: bi(locale, 'قيد الانتظار', 'Pending'),
    out_for_delivery: bi(locale, 'خرج للتسليم', 'Out for delivery'),
    delivered: bi(locale, 'اتسلّمت', 'Delivered'),
    refused: bi(locale, 'مرفوضة', 'Refused'),
    postponed: bi(locale, 'مؤجلة', 'Postponed')
  };
  const statusRows = table({
    columns: [{ label: bi(locale, 'الحالة', 'Status') }, { label: bi(locale, 'العدد', 'Count'), align: 'end' }],
    rows: report.byStatus.map((row) => [esc(STATUS_AR[row.status] || bi(locale, 'أخرى', 'Other')), esc(String(row.n))]),
    empty: bi(locale, 'مفيش شحنات لسه.', 'No shipments yet.')
  });
  const cityRows = table({
    columns: [{ label: bi(locale, 'المدينة', 'City') }, { label: bi(locale, 'شحنات', 'Shipments'), align: 'end' }],
    rows: report.byCity.map((row) => [esc(row.city), esc(String(row.n))]),
    empty: bi(locale, 'مفيش مدن مسجلة.', 'No cities recorded.')
  });
  const reasonRows = table({
    columns: [{ label: bi(locale, 'سبب الإرجاع', 'Reason') }, { label: bi(locale, 'العدد', 'Count'), align: 'end' }],
    rows: report.reasons.map((row) => [esc(row.reason), esc(String(row.n))]),
    empty: bi(locale, 'مفيش مرتجعات.', 'No returns.')
  });
  return `<div class="stats">
    ${statCard({ label: bi(locale, 'شحنات', 'Shipments'), value: t.shipments })}
    ${statCard({ label: bi(locale, 'اتسلّمت', 'Delivered'), value: t.delivered, tone: 'ok' })}
    ${statCard({ label: bi(locale, 'نسبة التسليم', 'Delivery rate'), value: `${t.deliveryRate}%` })}
    ${statCard({ label: bi(locale, 'مرتجعات', 'Returns'), value: t.returned, tone: t.returned ? 'warn' : '' })}
    ${statCard({ label: bi(locale, 'تكلفة الشحن', 'Shipping cost'), value: money(t.cost) })}
    ${statCard({ label: bi(locale, 'تحصيل COD', 'COD collected'), value: money(t.collected) })}
  </div>
  <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'الشحنات بالحالة', 'Shipments by status'))}</h2></div>${statusRows}</div>
  <div class="two-col">
    <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'أعلى المدن', 'Top cities'))}</h2></div>${cityRows}</div>
    <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'أسباب الإرجاع', 'Return reasons'))}</h2></div>${reasonRows}</div>
  </div>`;
}


/** Cash on delivery: expected, collected, and what each courier still holds. */
/**
 * المدفوع جزئيًا: every parcel the customer has part-paid, with what came in
 * and what is still owed, and the box that takes the rest of the money.
 */
function partialPage(ctx, report) {
  const locale = ctx.locale;
  const t = report.totals;
  const rows = table({
    columns: [
      { label: bi(locale, 'الشحنة', 'Shipment') },
      { label: bi(locale, 'العميل', 'Customer') },
      { label: bi(locale, 'المندوب', 'Courier') },
      { label: bi(locale, 'الإجمالي', 'Total'), align: 'end' },
      { label: bi(locale, 'المدفوع', 'Paid'), align: 'end' },
      { label: bi(locale, 'المتبقي', 'Remaining'), align: 'end' },
      { label: bi(locale, 'تسجيل دفعة', 'Record a payment') }
    ],
    rows: report.rows.map((row) => [
      `<strong>${esc(row.tracking_number || row.order_number || '—')}</strong><br><span class="muted">${esc(row.city || '')}</span>`,
      `${esc(row.customer_name || '—')}<br><span class="muted mono" dir="ltr">${esc(row.customer_phone || '')}</span>`,
      esc(row.courier_name || '—'),
      esc(money(row.cod_amount)),
      esc(money(row.paid_amount)),
      `<strong>${esc(money(row.remaining))}</strong>`,
      `<form method="post" action="/ship/partial/${attr(row.id)}/pay" class="inline-form">
        ${csrfInput(ctx.csrf)}
        <input class="input" type="number" name="amount" min="1" max="${attr(String(row.remaining))}" value="${attr(String(row.remaining))}" aria-label="${attr(bi(locale, 'المبلغ', 'Amount'))}">
        <input class="input" type="text" name="note" placeholder="${attr(bi(locale, 'ملاحظة', 'Note'))}" aria-label="${attr(bi(locale, 'ملاحظة', 'Note'))}">
        <button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'سجّل', 'Record'))}</button>
      </form>`
    ]),
    empty: bi(locale, 'مفيش شحنات مدفوعة جزئيًا.', 'No part-paid shipments.')
  });
  return `<div class="stats">
      ${statCard({ label: bi(locale, 'شحنات مدفوعة جزئيًا', 'Part-paid parcels'), value: t.parcels })}
      ${statCard({ label: bi(locale, 'اتحصّل منها', 'Paid so far'), value: money(t.paid) })}
      ${statCard({ label: bi(locale, 'الباقي على العملاء', 'Still owed'), value: money(t.remaining), tone: t.remaining ? 'warn' : '' })}
    </div>
    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'المدفوع جزئيًا', 'Part-paid'))}</h2><span class="muted">${esc(bi(locale, 'كل شحنة دفع العميل جزء منها، ومعاها المتبقي عليه.', 'Every parcel the customer has part-paid, with what is left on it.'))}</span></div>
      ${rows}
    </div>`;
}

/**
 * الاسكان والإسناد: pick the courier, scan the parcels, hand the run over.
 *
 * The screen is built for a scanner in one hand: the barcode field takes focus
 * on load, every scan posts and comes back to the same page with the run one
 * row longer, and the hand-over is a single button that names the count.
 */
/**
 * إعدادات السياسة: three numbers, one list of earning statuses, and the office's
 * own statuses underneath.
 *
 * The numbers are what an order assumes when nobody decided: a shipping price, a
 * courier's commission, a product price. The list says when a courier has earned
 * — delivering, by default. A custom status declares how its money is collected
 * and whether it finishes an order, because those answers decide the courier's
 * day and the order's completion.
 */
function policyPage(ctx, { policy, statuses = [] }) {
  const locale = ctx.locale;
  const methodLabel = (method) =>
    method === 'prepaid'
      ? bi(locale, 'مدفوع مقدماً', 'prepaid')
      : method === 'cash'
        ? bi(locale, 'تحصيل كاش', 'cash on delivery')
        : bi(locale, 'مفيش تحصيل', 'no collection');
  const earning = statuses
    .map(
      (row) => `<label class="perm-row">
        <input type="checkbox" name="commission_statuses" value="${attr(row.key)}" ${row.earns ? 'checked' : ''}>
        <span><strong>${esc(locale === 'en' ? row.nameEn : row.nameAr)}</strong>${row.countsCompleted ? ` <span class="badge badge-ok">${esc(bi(locale, 'منتهية', 'finishes'))}</span>` : ''}</span>
      </label>`
    )
    .join('');
  // A list of statuses, not a grid of boxes: on this surface a bordered block
  // reads as a field to fill in.
  const list = statuses
    .map(
      (row) => `<p class="day-figures"><span><strong>${esc(locale === 'en' ? row.nameEn : row.nameAr)}</strong> ${esc(
        `${methodLabel(row.collection)} · ${row.countsCompleted ? bi(locale, 'بتخلص الطلب', 'finishes the order') : bi(locale, 'مش بتخلصه', 'does not finish it')}${row.own ? ` · ${bi(locale, 'من عندك', 'yours')}` : ''}`
      )}</span></p>`
    )
    .join('');

  return `<div class="panel" id="policy">
    <div class="panel-head"><h2>${esc(bi(locale, 'الأرقام الافتراضية', 'The default numbers'))}</h2></div>
    <p class="muted">${esc(bi(locale, 'الأرقام دي بتحكم الطلب لما محدش يحدد حاجة بنفسه.', 'These decide an order when nobody set anything themselves.'))}</p>
    <form method="post" action="/ship/policy" class="form-grid">
      ${csrfInput(ctx.csrf)}
      ${field({ name: 'default_shipping_price', label: bi(locale, 'سعر الشحن الافتراضي (ج.م)', 'Default shipping price (EGP)'), type: 'number', value: String(policy.defaultShippingPrice), locale })}
      ${field({ name: 'default_courier_commission', label: bi(locale, 'عمولة المندوب الافتراضية (ج.م)', "Default courier commission (EGP)"), type: 'number', value: String(policy.defaultCourierCommission), locale })}
      ${field({ name: 'default_product_price', label: bi(locale, 'سعر المنتج الافتراضي (ج.م)', 'Default product price (EGP)'), type: 'number', value: String(policy.defaultProductPrice), locale })}
      <div class="span-2"><span class="field-label">${esc(bi(locale, 'المندوب بيستحق عمولته لما الحالة تبقى', 'The courier earns at'))}</span>${earning}</div>
      <div class="form-actions span-2"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'احفظ الإعدادات', 'Save the policy'))}</button></div>
    </form>
  </div>

  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'حالة من عندك', 'A status of your own'))}</h2></div>
    <p class="muted">${esc(bi(locale, 'كل حالة بتقول فلوسها بتتحصّل إزاي، وهل بتخلص الطلب ولا لأ.', 'Each status says how its money is collected, and whether it finishes the order.'))}</p>
    <form method="post" action="/ship/policy/status" class="form-grid">
      ${csrfInput(ctx.csrf)}
      ${field({ name: 'name', label: bi(locale, 'اسم الحالة', 'Status name'), value: '', required: true, locale })}
      ${field({ name: 'collection', label: bi(locale, 'التحصيل', 'Collection'), type: 'select', value: 'cash', options: [{ value: 'cash', label: bi(locale, 'كاش عند التسليم', 'cash on delivery') }, { value: 'prepaid', label: bi(locale, 'مدفوع مقدماً', 'prepaid') }, { value: 'none', label: bi(locale, 'مفيش تحصيل', 'no collection') }], locale })}
      ${field({ name: 'counts_completed', label: bi(locale, 'بتخلّص الطلب؟', 'Does it finish the order?'), type: 'select', value: '0', options: [{ value: '0', label: bi(locale, 'لأ', 'no') }, { value: '1', label: bi(locale, 'أيوه', 'yes') }], locale })}
      <div class="form-actions span-2"><button class="btn btn-secondary" type="submit">${esc(bi(locale, 'ضيف الحالة', 'Add it'))}</button></div>
    </form>
  </div>

  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الحالات', 'The statuses'))}</h2><span class="muted">${esc(String(statuses.length))}</span></div>
    ${list}
  </div>`;
}

/**
 * الإدارة المالية: what the office actually holds, and what it is asked for.
 *
 * Balances are the books' own sum, so a figure here is the same figure the trial
 * balance would give. The three forms are the three things an office does with
 * money: it takes some in or pays some out, it moves some between its own
 * accounts, and it is asked to hand some over. A request is not a movement —
 * nothing leaves until it is approved.
 */
function moneyPage(ctx, { accounts = [], requests = [], reasons = {} }) {
  const locale = ctx.locale;
  const figure = (label, value) => `<span>${esc(label)} <strong>${esc(value)}</strong></span>`;
  const kindLabel = (kind) => (kind === 'bank' ? bi(locale, 'بنك', 'Bank') : bi(locale, 'خزنة', 'Cash box'));
  const total = accounts.reduce((sum, row) => sum + Number(row.balance || 0), 0);
  const accountOptions = accounts
    .map((row) => `<option value="${attr(row.id)}">${esc(`${row.name_ar} — ${money(row.balance, 'EGP')}`)}</option>`)
    .join('');
  const reasonOptions = Object.entries(reasons)
    .map(([key, rule]) => `<option value="${attr(key)}">${esc(locale === 'en' ? rule.en : rule.ar)}</option>`)
    .join('');

  // «إجمالي الرصيد» is the sum of the accounts listed under it, cash and bank
  // together — never a total that reads as one account's own balance.
  const balances = accounts.length
    ? `<p class="day-figures"><span>${esc(bi(locale, 'إجمالي الرصيد', 'Total balance'))} <strong>${esc(money(total, 'EGP'))}</strong></span></p>
      <p class="muted">${esc(bi(locale, 'مجموع الحسابات اللي تحت، خزنة وبنك مع بعض:', 'The sum of the accounts below, cash boxes and banks together:'))}</p>
      <p class="day-figures">
        ${accounts.map((row) => figure(`${row.name_ar} (${kindLabel(row.money_kind)})`, money(row.balance, 'EGP'))).join('')}
      </p>`
    : `<p class="muted">${esc(bi(locale, 'مفيش حسابات فلوس لسه.', 'No money accounts yet.'))}</p>`;

  const pending = requests.filter((row) => row.status === 'pending');
  const queue = pending.length
    ? pending
        .map(
          (row) => `<div class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'طلب سحب', 'Withdrawal request'))}</h2><span class="badge badge-warn">${esc(bi(locale, 'مستني قرار', 'Waiting'))}</span></div>
        <p class="day-figures">
          <span>${esc(bi(locale, 'طلبه', 'Asked by'))} <strong>${esc(row.requested_by_name || row.requested_by_email || bi(locale, 'مش معروف', 'unknown'))}</strong></span>
          <span>${esc(bi(locale, 'وقت الطلب', 'Asked at'))} <strong>${esc(dateTime(row.created_at, locale))}</strong></span>
          <span>${esc(bi(locale, 'من', 'From'))} <strong>${esc(row.account_name || row.account_id)}</strong></span>
        </p>
        <p class="day-figures">
          <span>${esc(bi(locale, 'المبلغ', 'Amount'))} <strong>${esc(money(row.amount, 'EGP'))}</strong></span>
          ${row.reason ? `<span>${esc(bi(locale, 'السبب', 'For'))} <strong>${esc(row.reason)}</strong></span>` : ''}
        </p>
        <form method="post" action="/ship/money/request/${attr(row.id)}/decide" class="form-grid">
          ${csrfInput(ctx.csrf)}
          ${field({ name: 'note', label: bi(locale, 'ملاحظة القرار', 'Decision note'), value: '', locale })}
          <div class="form-actions span-2">
            <button class="btn btn-primary" type="submit" name="decision" value="approve">${esc(bi(locale, 'اعتمد السحب', 'Approve'))}</button>
            <button class="btn btn-ghost" type="submit" name="decision" value="refuse">${esc(bi(locale, 'ارفض', 'Refuse'))}</button>
          </div>
        </form>
      </div>`
        )
        .join('')
    : `<div class="panel"><p class="muted">${esc(bi(locale, 'مفيش طلبات سحب مستنية.', 'No withdrawals waiting.'))}</p></div>`;

  const decided = requests.filter((row) => row.status !== 'pending').slice(0, 8);
  const history = decided.length
    ? `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'قرارات سابقة', 'Decided'))}</h2></div>
      <p class="day-figures">${decided
        .map((row) =>
          figure(
            `${row.account_name || row.account_id} — ${row.status === 'approved' ? bi(locale, 'اتعمد', 'approved') : bi(locale, 'مرفوض', 'refused')}`,
            money(row.amount, 'EGP')
          )
        )
        .join('')}</p></div>`
    : '';

  return `<div class="panel" id="money">
    <div class="panel-head"><h2>${esc(bi(locale, 'الفلوس في الإيد', 'What the office holds'))}</h2></div>
    ${balances}
    <form method="post" action="/ship/money/accounts" class="form-grid">
      ${csrfInput(ctx.csrf)}
      ${field({ name: 'name', label: bi(locale, 'خزنة أو حساب جديد', 'A new cash box or account'), value: '', required: true, locale })}
      ${field({ name: 'kind', label: bi(locale, 'النوع', 'Kind'), type: 'select', value: 'cash', options: [{ value: 'cash', label: bi(locale, 'خزنة', 'Cash box') }, { value: 'bank', label: bi(locale, 'بنك', 'Bank') }], locale })}
      <div class="form-actions span-2"><button class="btn btn-secondary" type="submit">${esc(bi(locale, 'افتح الحساب', 'Open it'))}</button></div>
    </form>
  </div>

  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'حركة فلوس', 'Money in or out'))}</h2></div>
    <form method="post" action="/ship/money/move" class="form-grid">
      ${csrfInput(ctx.csrf)}
      <label class="field"><span class="field-label">${esc(bi(locale, 'الحساب', 'Account'))}</span>
        <select class="input" name="account_id">${accountOptions}</select>
      </label>
      ${field({ name: 'direction', label: bi(locale, 'الاتجاه', 'Direction'), type: 'select', value: 'in', options: [{ value: 'in', label: bi(locale, 'داخل', 'In') }, { value: 'out', label: bi(locale, 'خارج', 'Out') }], locale })}
      ${field({ name: 'amount', label: bi(locale, 'المبلغ (ج.م)', 'Amount (EGP)'), type: 'number', value: '', required: true, locale })}
      <label class="field"><span class="field-label">${esc(bi(locale, 'السبب', 'What for'))}</span>
        <select class="input" name="reason">${reasonOptions}</select>
      </label>
      ${field({ name: 'note', label: bi(locale, 'ملاحظة', 'Note'), value: '', locale })}
      <div class="form-actions span-2"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'سجّل الحركة', 'Record it'))}</button></div>
    </form>
  </div>

  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'تحويل بين حسابين', 'Transfer between two accounts'))}</h2></div>
    <form method="post" action="/ship/money/transfer" class="form-grid">
      ${csrfInput(ctx.csrf)}
      <label class="field"><span class="field-label">${esc(bi(locale, 'من', 'From'))}</span>
        <select class="input" name="from_id">${accountOptions}</select>
      </label>
      <label class="field"><span class="field-label">${esc(bi(locale, 'إلى', 'To'))}</span>
        <select class="input" name="to_id">${accountOptions}</select>
      </label>
      ${field({ name: 'amount', label: bi(locale, 'المبلغ (ج.م)', 'Amount (EGP)'), type: 'number', value: '', required: true, locale })}
      ${field({ name: 'note', label: bi(locale, 'ملاحظة', 'Note'), value: '', locale })}
      <div class="form-actions span-2"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'حوّل', 'Transfer'))}</button></div>
    </form>
  </div>

  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'طلب سحب', 'Ask for a withdrawal'))}</h2></div>
    <p class="muted">${esc(bi(locale, 'الطلب مابيطلعش فلوس. الفلوس بتتحرك لما تعتمده.', 'A request does not move money. The money moves when you approve it.'))}</p>
    <form method="post" action="/ship/money/request" class="form-grid">
      ${csrfInput(ctx.csrf)}
      <label class="field"><span class="field-label">${esc(bi(locale, 'الحساب', 'Account'))}</span>
        <select class="input" name="account_id">${accountOptions}</select>
      </label>
      ${field({ name: 'amount', label: bi(locale, 'المبلغ (ج.م)', 'Amount (EGP)'), type: 'number', value: '', required: true, locale })}
      ${field({ name: 'reason', label: bi(locale, 'السبب', 'Reason'), value: '', locale })}
      <div class="form-actions span-2"><button class="btn btn-secondary" type="submit">${esc(bi(locale, 'اطلب السحب', 'Request it'))}</button></div>
    </form>
  </div>

  <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'طلبات مستنية', 'Waiting for you'))}</h2><span class="badge ${pending.length ? 'badge-warn' : 'badge-muted'}">${esc(String(pending.length))}</span></div></div>
  ${queue}
  ${history}`;
}

/**
 * يومية المندوب: one card per courier, because at 360 a seven-column table is a
 * wall.
 *
 * The computed numbers are a summary line, not fields: on the shipping surface a
 * bordered block reads as something to type in, and only two things on this card
 * are the office's to type — the cash he handed over, and a note. The difference
 * is the number that matters at hand-over, so it is the one that stands out.
 */
function dailyPage(ctx, sheet) {
  const locale = ctx.locale;
  // The native control is drawn in whatever order the browser gives it, so the
  // day is stated in words on the button that opens it: the one place a reader
  // looks before acting, and no second date competing with the field.
  const [year, month, dayOfMonth] = String(sheet.day || '').split('-');
  const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const monthIndex = Math.max(0, Number(month) - 1);
  const dayInWords =
    locale === 'en'
      ? `${Number(dayOfMonth)} ${MONTHS_EN[monthIndex] || ''} ${year}`
      : `${Number(dayOfMonth)} ${MONTHS_AR[monthIndex] || ''} ${year}`;
  const figure = (label, value) => `<span>${esc(label)} <strong>${esc(value)}</strong></span>`;
  const statusMeta = {
    open: { tone: 'badge-muted', ar: 'لسه متسجلش', en: 'Not recorded yet' },
    matches: { tone: 'badge-ok', ar: 'مطابق', en: 'Matches' },
    short: { tone: 'badge-warn', ar: 'ناقص', en: 'Short' },
    over: { tone: 'badge-warn', ar: 'زيادة', en: 'Over' }
  };

  const difference = (row) => {
    if (row.handed === null) {
      return `<p class="day-difference"><span class="badge badge-muted">${esc(bi(locale, 'لسه متسجلش', 'Not recorded yet'))}</span></p>`;
    }
    if (row.short > 0) {
      return `<p class="day-difference"><span class="badge badge-warn">${esc(bi(locale, 'ناقص', 'Short'))} ${esc(money(row.short, 'EGP'))}</span></p>`;
    }
    if (row.over > 0) {
      return `<p class="day-difference"><span class="badge badge-warn">${esc(bi(locale, 'زيادة', 'Over'))} ${esc(money(row.over, 'EGP'))}</span></p>`;
    }
    return `<p class="day-difference"><span class="badge badge-ok">${esc(bi(locale, 'مطابق', 'Matches'))}</span></p>`;
  };

  const cards = sheet.rows.length
    ? sheet.rows
        .map((row) => {
          const meta = statusMeta[row.status] || statusMeta.open;
          return `<div class="panel">
        <div class="panel-head"><h2>${esc(row.name)}</h2><span class="badge ${meta.tone}">${esc(locale === 'en' ? meta.en : meta.ar)}</span></div>
        <p class="day-figures">
          ${figure(bi(locale, 'شحنات', 'Parcels'), String(row.orders))}
          ${figure(bi(locale, 'اتسلّم', 'Delivered'), String(row.delivered))}
          ${figure(bi(locale, 'مرفوض', 'Refused'), String(row.refused))}
          ${figure(bi(locale, 'حصّل', 'Collected'), money(row.collected, 'EGP'))}
          ${figure(bi(locale, 'عمولته', 'Commission'), money(row.commission, 'EGP'))}
          ${figure(bi(locale, 'مطلوب منه', 'He owes'), money(row.required, 'EGP'))}
          ${figure(bi(locale, 'سلّم', 'Handed over'), row.handed === null ? bi(locale, 'مش مسجل', 'not recorded') : money(row.handed, 'EGP'))}
        </p>
        ${difference(row)}
        <form method="post" action="/ship/daily/${attr(row.courierId)}" class="form-grid">
          ${csrfInput(ctx.csrf)}
          <input type="hidden" name="day" value="${attr(sheet.day)}">
          ${field({ name: 'handed_over', label: bi(locale, 'اللي سلّمه (ج.م)', 'Handed over (EGP)'), type: 'number', value: row.handed === null ? '' : String(row.handed), required: true, locale })}
          ${field({ name: 'note', label: bi(locale, 'ملاحظة', 'Note'), value: row.note, locale })}
          <div class="form-actions span-2">
            <button class="btn btn-primary" type="submit">${esc(bi(locale, 'سجّل التسليم', 'Record the hand-over'))}</button>
          </div>
        </form>
      </div>`;
        })
        .join('')
    : `<div class="panel"><p class="muted">${esc(bi(locale, 'مفيش مناديب شغالين على الحساب ده.', 'No active couriers on this account.'))}</p></div>`;

  const totals = `<p class="day-figures">
    ${figure(bi(locale, 'شحنات اليوم', "Today's parcels"), String(sheet.totals.orders))}
    ${figure(bi(locale, 'اتسلّم', 'Delivered'), String(sheet.totals.delivered))}
    ${figure(bi(locale, 'محصّل', 'Collected'), money(sheet.totals.collected, 'EGP'))}
    ${figure(bi(locale, 'عمولات', 'Commission'), money(sheet.totals.commission, 'EGP'))}
    ${figure(bi(locale, 'مطلوب من المناديب', 'Owed by the couriers'), money(sheet.totals.required, 'EGP'))}
    ${figure(bi(locale, 'اتسلّم فعلاً', 'Actually handed over'), money(sheet.totals.handed, 'EGP'))}
    ${figure(bi(locale, 'ناقص', 'Short'), money(sheet.totals.short, 'EGP'))}
    ${figure(bi(locale, 'زيادة', 'Over'), money(sheet.totals.over, 'EGP'))}
  </p>`;

  return `<div class="panel" id="daily">
    <div class="panel-head"><h2>${esc(bi(locale, 'اليوم', 'The day'))}</h2></div>
    <form method="get" action="/ship/daily" class="form-grid">
      ${field({ name: 'day', label: bi(locale, 'التاريخ', 'Date'), type: 'date', value: sheet.day, locale })}
      <div class="form-actions"><button class="btn btn-secondary" type="submit">${esc(bi(locale, `اعرض يوم ${dayInWords}`, `Show ${dayInWords}`))}</button></div>
    </form>
    ${totals}
  </div>
  ${cards}`;
}

function assignPage(ctx, desk) {
  const locale = ctx.locale;
  const chosen = desk.couriers.find((row) => row.id === desk.chosen) || null;
  const courierOptions = desk.couriers
    .map((row) => `<option value="${attr(row.id)}"${row.id === desk.chosen ? ' selected' : ''}>${esc(`${row.name} — ${row.load} ${bi(locale, 'شحنة معاه', 'on him')}`)}</option>`)
    .join('');

  const scanLog = table({
    columns: [
      { label: bi(locale, 'الباركود', 'Barcode') },
      { label: bi(locale, 'الطلب', 'Order') },
      { label: bi(locale, 'العميل', 'Customer') },
      { label: bi(locale, 'التحصيل', 'COD'), align: 'end' },
      { label: '' }
    ],
    rows: desk.scans.map((row) => [
      `<strong class="mono" dir="ltr">${esc(row.barcode || row.tracking_number || '—')}</strong>`,
      esc(row.order_number || '—'),
      `${esc(row.customer_name || '—')}<br><span class="muted">${esc(row.city || '')}</span>`,
      esc(money(row.cod_amount || 0)),
      `<form method="post" action="/ship/assign/remove" class="inline-form">
        ${csrfInput(ctx.csrf)}
        <input type="hidden" name="scan_id" value="${attr(row.id)}">
        <button class="btn btn-ghost btn-sm" type="submit">${esc(bi(locale, 'شيل', 'Remove'))}</button>
      </form>`
    ]),
    empty: bi(locale, 'مفيش شحنة ممسوحة لسه.', 'Nothing scanned yet.')
  });

  const queueTable = table({
    columns: [
      { label: bi(locale, 'الشحنة', 'Shipment') },
      { label: bi(locale, 'الطلب', 'Order') },
      { label: bi(locale, 'العميل', 'Customer') },
      { label: bi(locale, 'التحصيل', 'COD'), align: 'end' }
    ],
    rows: desk.queue.map((row) => [
      `<strong class="mono" dir="ltr">${esc(row.tracking_number || '—')}</strong>`,
      esc(row.order_number || '—'),
      `${esc(row.customer_name || '—')}<br><span class="muted">${esc(row.city || '')}</span>`,
      esc(money(row.cod_amount || 0))
    ]),
    empty: bi(locale, 'مفيش شحنات مستنية مندوب.', 'No parcels waiting for a courier.')
  });

  return `<div class="stats">
      ${statCard({ label: bi(locale, 'اتمسح', 'Scanned'), value: desk.counters.scanned, hint: bi(locale, 'في القايمة دي', 'in this run') })}
      ${statCard({ label: bi(locale, 'لسه مستنية مندوب', 'Still waiting'), value: desk.counters.waiting, hint: bi(locale, 'في طابور الاسناد', 'in the assignment queue'), tone: desk.counters.waiting ? 'warn' : '' })}
      ${statCard({ label: bi(locale, 'المندوب', 'Courier'), value: chosen ? chosen.name : '—', hint: chosen ? `${chosen.load} ${bi(locale, 'شحنة معاه', 'on him')}` : bi(locale, 'اختار مندوب', 'pick a courier') })}
    </div>

    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'المندوب والمسح', 'Courier and scanning'))}</h2><span class="muted">${esc(bi(locale, 'اختار المندوب، وبعدين امسح باركود كل شحنة.', 'Pick the courier, then scan each parcel.'))}</span></div>
      <form method="get" action="/ship/assign" class="form-grid">
        ${field({ name: 'courier', label: bi(locale, 'المندوب', 'Courier'), type: 'select', value: desk.chosen || '', options: desk.couriers.map((row) => ({ value: row.id, label: `${row.name} — ${row.load} ${bi(locale, 'شحنة معاه', 'on him')}` })), locale })}
        <div class="form-actions span-2">
          <button class="btn btn-secondary" type="submit">${esc(bi(locale, 'اختار', 'Choose'))}</button>
        </div>
      </form>
      ${desk.couriers.length === 0 ? `<div class="empty">${esc(bi(locale, 'مفيش مناديب شغالين. ضيف مندوب من صفحة المناديب الأول.', 'No active couriers. Add one from the couriers page first.'))}</div>` : `<form method="post" action="/ship/assign/scan" class="form-grid" data-scan-form>
        ${csrfInput(ctx.csrf)}
        <input type="hidden" name="courier" value="${attr(desk.chosen || '')}">
        ${field({ name: 'barcode', label: bi(locale, 'باركود الشحنة', 'Parcel barcode'), value: '', placeholder: bi(locale, 'امسح هنا', 'Scan here'), locale })}
        <div class="form-actions span-2">
          <button class="btn btn-primary" type="submit">${esc(bi(locale, 'سجّل المسح', 'Add the scan'))}</button>
        </div>
      </form>`}
    </div>

    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'القايمة اللي هتتسلّم', 'The run'))}</h2><span class="muted">${esc(bi(locale, `${desk.counters.scanned} شحنة`, `${desk.counters.scanned} parcel(s)`))}</span></div>
      ${scanLog}
      ${desk.counters.scanned
        ? `<form method="post" action="/ship/assign/commit" class="form-actions">
            ${csrfInput(ctx.csrf)}
            <input type="hidden" name="courier" value="${attr(desk.chosen || '')}">
            <button class="btn btn-primary" type="submit">${esc(bi(locale, `سلّم ${desk.counters.scanned} شحنة للمندوب`, `Hand ${desk.counters.scanned} parcel(s) to the courier`))}</button>
          </form>`
        : ''}
    </div>

    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'مستنية مندوب', 'Waiting for a courier'))}</h2><span class="muted">${esc(bi(locale, `${desk.counters.waiting} شحنة`, `${desk.counters.waiting} parcel(s)`))}</span></div>
      ${queueTable}
    </div>`;
}

function codPage(ctx, report) {
  const locale = ctx.locale;
  const t = report.totals;
  const STATUS = {
    pending: bi(locale, 'قيد الانتظار', 'Pending'),
    out_for_delivery: bi(locale, 'خرج للتسليم', 'Out for delivery'),
    delivered: bi(locale, 'اتسلّمت', 'Delivered'),
    refused: bi(locale, 'مرفوضة', 'Refused'),
    postponed: bi(locale, 'مؤجلة', 'Postponed')
  };
  const rows = table({
    columns: [
      { label: bi(locale, 'الشحنة', 'Shipment') },
      { label: bi(locale, 'العميل', 'Customer') },
      { label: bi(locale, 'المندوب', 'Courier') },
      { label: bi(locale, 'المبلغ', 'Amount'), align: 'end' },
      { label: bi(locale, 'الحالة', 'State') }
    ],
    rows: report.rows.map((row) => [
      `<strong>${esc(row.tracking_number || row.order_number || '—')}</strong><br><span class="muted">${esc(row.city || '')}</span>`,
      esc(row.customer_name || '—'),
      esc(row.courier_name || '—'),
      esc(money(row.cod_amount)),
      row.cod_collected ? `<span class="badge badge-ok">${esc(bi(locale, 'محصّل', 'Collected'))}</span>` : `<span class="badge badge-warn">${esc(STATUS[row.status] || bi(locale, 'مع المندوب', 'With the courier'))}</span>`
    ]),
    empty: bi(locale, 'مفيش شحنات بتحصيل.', 'No COD shipments.')
  });
  const couriers = table({
    columns: [
      { label: bi(locale, 'المندوب', 'Courier') },
      { label: bi(locale, 'معاه دلوقتي', 'Holding now'), align: 'end' },
      { label: bi(locale, 'اتسلّم', 'Settled'), align: 'end' }
    ],
    rows: report.byCourier.map((row) => [esc(row.courier), esc(money(row.with_courier)), esc(money(row.settled))]),
    empty: bi(locale, 'مفيش مناديب عليهم تحصيل.', 'No courier is holding cash.')
  });
  return `<div class="stats">
    ${statCard({ label: bi(locale, 'المتوقع تحصيله', 'Expected'), value: money(t.expected), hint: `${t.parcels} ${bi(locale, 'شحنة', 'parcels')}` })}
    ${statCard({ label: bi(locale, 'اتحصّل', 'Collected'), value: money(t.collected), tone: 'ok' })}
    ${statCard({ label: bi(locale, 'مع المناديب', 'With couriers'), value: money(t.inField), tone: t.inField ? 'warn' : '' })}
  </div>
  <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'شحنات بتحصيل', 'COD shipments'))}</h2></div>${rows}</div>
  <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'التحصيل عند كل مندوب', 'Cash by courier'))}</h2></div>${couriers}</div>`;
}


/** Branches: where parcels are handed over, and what each one covers. */
function branchesPage(ctx, { branches = [] }) {
  const locale = ctx.locale;
  const list = table({
    columns: [
      { label: bi(locale, 'الفرع', 'Branch') },
      { label: bi(locale, 'الهاتف', 'Phone') },
      { label: bi(locale, 'المحافظات', 'Governorates') }
    ],
    rows: branches.map((branch) => [
      `<strong>${esc(branch.name)}</strong>`,
      `<span dir="ltr">${esc(branch.phone || '—')}</span>`,
      esc(branch.governorates || '—')
    ]),
    empty: bi(locale, 'مفيش فروع مسجلة.', 'No branches yet.')
  });
  return `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الفروع والمخازن', 'Branches and stores'))}</h2></div>
    ${list}
  </div>
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'إضافة فرع', 'Add a branch'))}</h2></div>
    <form method="post" action="/ship/branches" class="form-grid">
      <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
      ${field({ name: 'name', label: bi(locale, 'اسم الفرع', 'Branch name'), value: '', locale })}
      ${field({ name: 'phone', label: bi(locale, 'الهاتف', 'Phone'), value: '', locale })}
      <div class="span-2">${field({ name: 'governorates', label: bi(locale, 'المحافظات اللي يغطيها', 'Governorates it covers'), value: '', hint: bi(locale, 'اكتبها مفصولة بفاصلة', 'Separate them with commas'), locale })}</div>
      <div class="form-actions span-2"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'حفظ الفرع', 'Save the branch'))}</button></div>
    </form>
  </div>`;
}


/** Shipping alerts: the parcels that need a decision today. */
function alertsPage(ctx, data, ai = null) {
  const locale = ctx.locale;
  const aiNotice = ai && ai.notice ? `<div class="alert alert-warn">${esc(ai.notice)}</div>` : '';
  const aiNote = ai && ai.text
    ? `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'ملخص القرارات النهاردة', 'Today\'s decisions'))}</h2><span class="badge badge-ok">${esc(bi(locale, 'من الذكاء الاصطناعي', 'From AI'))}</span></div><p>${esc(ai.text)}</p></div>`
    : '';
  const aiPanel = `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'مساعد الشحن', 'Shipping assistant'))}</h2></div>
    <p class="muted">${esc(bi(locale, 'ملخص يومي من أرقام المكتب: الشحنات المتأخرة، المرتجعات، والتحصيل الناقص.', 'A daily note from the desk\'s own numbers: late parcels, returns, and cash still uncollected.'))}</p>
    ${aiNotice}
    <form method="post" action="/ship/alerts/ai-summary">
      <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
      <button class="btn btn-primary" type="submit">${esc(bi(locale, 'اكتب ملخص النهاردة', 'Write today\'s summary'))}</button>
    </form>
  </div>`;
  data = data || {};
  const block = (title, rows, empty, columns, mapper) => `<div class="panel">
    <div class="panel-head"><h2>${esc(title)}</h2><span class="badge ${rows.length ? 'badge-warn' : 'badge-muted'}">${esc(String(rows.length))}</span></div>
    ${table({ columns, rows: rows.map(mapper), empty })}
  </div>`;
  return `${aiPanel}${aiNote}<div class="stats">
    ${statCard({ label: bi(locale, 'شحنات متأخرة', 'Late parcels'), value: data.late.length, tone: data.late.length ? 'warn' : '' })}
    ${statCard({ label: bi(locale, 'مرتجعات جديدة', 'New returns'), value: data.refused.length, tone: data.refused.length ? 'warn' : '' })}
    ${statCard({ label: bi(locale, 'محاولات متكررة', 'Repeated attempts'), value: data.repeated.length, tone: data.repeated.length ? 'danger' : '' })}
    ${statCard({ label: bi(locale, 'تسويات مفتوحة', 'Open settlements'), value: data.openSettlements.length })}
  </div>
  ${block(bi(locale, 'شحنات متأخرة أكتر من 3 أيام', 'Parcels out more than 3 days'), data.late, bi(locale, 'مفيش شحنات متأخرة.', 'Nothing is late.'),
    [{ label: bi(locale, 'الشحنة', 'Shipment') }, { label: bi(locale, 'العميل', 'Customer') }, { label: bi(locale, 'المندوب', 'Courier') }, { label: bi(locale, 'من', 'Since') }],
    (row) => [esc(row.tracking_number || '—'), `${esc(row.customer_name || '—')}<br><span class="muted">${esc(row.city || '')}</span>`, esc(row.courier_name || '—'), esc(date(row.created_at, locale))])}
  ${block(bi(locale, 'مرتجعات الأسبوع', 'Returns this week'), data.refused, bi(locale, 'مفيش مرتجعات الأسبوع ده.', 'No returns this week.'),
    [{ label: bi(locale, 'الشحنة', 'Shipment') }, { label: bi(locale, 'العميل', 'Customer') }, { label: bi(locale, 'السبب', 'Reason') }],
    (row) => [esc(row.tracking_number || '—'), `${esc(row.customer_name || '—')}<br><span class="muted">${esc(row.city || '')}</span>`, esc(row.failure_reason || '—')])}
  ${block(bi(locale, 'شحنات فشلت 3 مرات أو أكتر', 'Three failed attempts or more'), data.repeated, bi(locale, 'مفيش شحنات بتكرار فشل.', 'No repeated failures.'),
    [{ label: bi(locale, 'الشحنة', 'Shipment') }, { label: bi(locale, 'العميل', 'Customer') }, { label: bi(locale, 'المحاولات', 'Attempts') }],
    (row) => [esc(row.tracking_number || '—'), `${esc(row.customer_name || '—')}<br><span class="muted">${esc(row.city || '')}</span>`, esc(String(row.attempt_count))])}`;
}


/** Pickup scheduling: what the desk is collecting, and when. */
function pickupsPage(ctx, { pickups = [], couriers = [] }) {
  const locale = ctx.locale;
  const STATUS = {
    scheduled: bi(locale, 'مجدول', 'Scheduled'),
    collected: bi(locale, 'اتجمع', 'Collected'),
    cancelled: bi(locale, 'ملغي', 'Cancelled')
  };
  const list = table({
    columns: [
      { label: bi(locale, 'التاجر', 'Merchant') },
      { label: bi(locale, 'اليوم', 'Date') },
      { label: bi(locale, 'الميعاد', 'Window') },
      { label: bi(locale, 'شحنات', 'Parcels'), align: 'end' },
      { label: bi(locale, 'المندوب', 'Courier') },
      { label: bi(locale, 'الحالة', 'State') },
      { label: '', align: 'end' }
    ],
    rows: pickups.map((row) => [
      `<strong>${esc(row.merchant_name)}</strong>`,
      esc(date(row.pickup_date, locale)),
      esc([row.window_from, row.window_to].filter(Boolean).join(' - ') || '—'),
      esc(String(row.parcels)),
      esc(row.courier_name || '—'),
      `<span class="badge ${row.status === 'collected' ? 'badge-ok' : row.status === 'cancelled' ? 'badge-muted' : 'badge-warn'}">${esc(STATUS[row.status] || row.status)}</span>`,
      row.status === 'scheduled'
        ? `<form method="post" action="/ship/pickups/${attr(row.id)}/status" class="incoming-form"><input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}"><input type="hidden" name="status" value="collected"><button class="btn btn-secondary btn-sm" type="submit">${esc(bi(locale, 'اتجمع', 'Collected'))}</button></form>`
        : '—'
    ]),
    empty: bi(locale, 'مفيش طلبات استلام.', 'No pickups scheduled.')
  });
  return `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'جدولة الاستلام', 'Pickup scheduling'))}</h2></div>
    ${list}
  </div>
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'طلب استلام جديد', 'A new pickup'))}</h2></div>
    <form method="post" action="/ship/pickups" class="form-grid">
      <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
      ${field({ name: 'merchant_name', label: bi(locale, 'التاجر', 'Merchant'), value: '', locale })}
      ${field({ name: 'pickup_date', label: bi(locale, 'اليوم', 'Date'), type: 'date', value: '', locale })}
      ${field({ name: 'window_from', label: bi(locale, 'من الساعة', 'From'), type: 'time', value: '', locale })}
      ${field({ name: 'window_to', label: bi(locale, 'لحد الساعة', 'To'), type: 'time', value: '', locale })}
      ${field({ name: 'parcels', label: bi(locale, 'عدد الشحنات', 'Parcels'), type: 'number', value: '1', locale })}
      ${field({ name: 'courier_id', label: bi(locale, 'المندوب', 'Courier'), type: 'select', value: '', options: [{ value: '', label: bi(locale, 'بدون تحديد', 'Unassigned') }].concat(couriers.map((c) => ({ value: c.id, label: c.name }))), locale })}
      <div class="span-2">${field({ name: 'notes', label: bi(locale, 'ملاحظات', 'Notes'), value: '', locale })}</div>
      <div class="form-actions span-2"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'احفظ الطلب', 'Save the pickup'))}</button></div>
    </form>
  </div>`;
}


/** Shipping invoices: one line per merchant for the month. */
function invoicesPage(ctx, { month, rows, totals }) {
  const locale = ctx.locale;
  const list = table({
    columns: [
      { label: bi(locale, 'التاجر', 'Merchant') },
      { label: bi(locale, 'شحنات', 'Parcels'), align: 'end' },
      { label: bi(locale, 'تكلفة الشحن', 'Shipping'), align: 'end' },
      { label: bi(locale, 'تحصيل محصّل', 'COD collected'), align: 'end' },
      { label: bi(locale, 'تحصيل معلّق', 'COD pending'), align: 'end' }
    ],
    rows: rows.map((row) => [
      `<strong>${esc(row.name)}</strong>`,
      esc(String(row.parcels)),
      esc(money(row.shipping_cost)),
      esc(money(row.cod_collected)),
      esc(money(row.cod_pending))
    ]),
    empty: bi(locale, 'مفيش تجار على الشركة لسه.', 'No merchants yet.')
  });
  return `<div class="stats">
    ${statCard({ label: bi(locale, 'الشهر', 'Month'), value: month })}
    ${statCard({ label: bi(locale, 'شحنات', 'Parcels'), value: totals.parcels })}
    ${statCard({ label: bi(locale, 'إجمالي تكلفة الشحن', 'Shipping total'), value: money(totals.shipping), tone: 'ok' })}
    ${statCard({ label: bi(locale, 'تحصيل محصّل', 'Collected'), value: money(totals.collected) })}
    ${statCard({ label: bi(locale, 'تحصيل معلّق', 'Pending COD'), value: money(totals.pending), tone: totals.pending ? 'warn' : '' })}
  </div>
  <div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'فواتير الشهر', "This month's invoices"))}</h2></div>${list}</div>`;
}

/** Who works at the company, and with what role. */
function usersPage(ctx, { staff = [], roles = [] }) {
  const locale = ctx.locale;
  const ROLE = {
    owner: bi(locale, 'مالك', 'Owner'),
    admin: bi(locale, 'مدير', 'Manager'),
    operator: bi(locale, 'مشغّل', 'Operator'),
    accountant: bi(locale, 'محاسب', 'Accountant'),
    courier: bi(locale, 'مندوب', 'Courier')
  };
  const list = table({
    columns: [
      { label: bi(locale, 'الاسم', 'Name') },
      { label: bi(locale, 'البريد', 'Email') },
      { label: bi(locale, 'الدور', 'Role') },
      { label: bi(locale, 'الحالة', 'State') }
    ],
    rows: staff.map((row) => [
      `<strong>${esc(row.full_name || '—')}</strong>`,
      `<span dir="ltr">${esc(row.email || '')}</span>`,
      esc(ROLE[row.role_key] || bi(locale, 'موظف', 'Staff')),
      `<span class="badge ${row.status === 'active' ? 'badge-ok' : 'badge-muted'}">${esc(row.status === 'active' ? bi(locale, 'نشط', 'Active') : bi(locale, 'موقوف', 'Suspended'))}</span>`
    ]),
    empty: bi(locale, 'مفيش موظفين مسجلين.', 'No staff recorded.')
  });
  return `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'المستخدمون والصلاحيات', 'Users and permissions'))}</h2></div>
    ${list}
  </div>
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'إضافة موظف', 'Add a staff member'))}</h2></div>
    <form method="post" action="/ship/users" class="form-grid">
      <input type="hidden" name="_csrf" value="${attr(ctx.csrf || '')}">
      ${field({ name: 'full_name', label: bi(locale, 'الاسم', 'Name'), value: '', locale })}
      ${field({ name: 'email', label: bi(locale, 'البريد', 'Email'), value: '', locale })}
      ${field({ name: 'role', label: bi(locale, 'الدور', 'Role'), type: 'select', value: 'shipping_staff', options: [
        { value: 'shipping_manager', label: bi(locale, 'مدير شحن', 'Shipping manager') },
        { value: 'shipping_staff', label: bi(locale, 'موظف شحن', 'Shipping staff') },
        { value: 'delivery_agent', label: bi(locale, 'مندوب توصيل', 'Delivery agent') }
      ], locale })}
      ${field({ name: 'password', label: bi(locale, 'كلمة مرور مبدئية', 'A starting password'), value: '', hint: bi(locale, '٨ حروف على الأقل — يتغيّر بعد أول دخول.', 'At least 8 characters — changed after first sign-in.'), locale })}
      <div class="form-actions span-2"><button class="btn btn-primary" type="submit">${esc(bi(locale, 'أضف الموظف', 'Add the staff member'))}</button></div>
    </form>
  </div>
  <div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, 'الأدوار', 'Roles'))}</h2></div>
    <ul class="soon-list">
      <li>${esc(bi(locale, 'مدير: كل الشاشات ما عدا إعدادات الشركة.', 'Manager: every screen except company settings.'))}</li>
      <li>${esc(bi(locale, 'مشغّل: الطلبات الواردة والشحنات والتتبع والاستلام.', 'Operator: incoming orders, shipments, tracking and pickups.'))}</li>
      <li>${esc(bi(locale, 'محاسب: التحصيل والتسويات والفواتير والتقارير.', 'Accountant: COD, settlements, invoices and reports.'))}</li>
      <li>${esc(bi(locale, 'مندوب: يومه وشحناته والفلوس اللي معاه بس.', 'Courier: their day, their parcels, and the cash they hold.'))}</li>
    </ul>
  </div>`;
}

module.exports = {
  policyPage,
  moneyPage,
  dailyPage,
  invoicesPage,
  usersPage,
  pickupsPage,
  alertsPage,
  branchesPage,
  codPage,
  partialPage,
  assignPage,
  reportsPage,
  incomingPage,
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

/**
 * The one page that ever shows a webhook secret.
 *
 * A carrier configured in its own dashboard needs two values the merchant has
 * to paste there, and the secret has to exist in clear text for that one
 * moment. It is generated on this request, stored encrypted, and never shown
 * again: the page says so, and the only other way to get one is to rotate.
 */
function webhookSecretPage(ctx, { carrier, carrierName, endpoint, headerName, secret, rotated }) {
  const locale = ctx.locale;
  return `<div class="panel">
    <div class="panel-head"><h2>${esc(bi(locale, `الـwebhook بتاع ${carrierName}`, `${carrierName}'s webhook`))}</h2>
      <span class="badge badge-info">${esc(bi(locale, rotated ? 'سر جديد' : 'يتعرض مرة واحدة', rotated ? 'New secret' : 'Shown once'))}</span></div>
    <p class="muted">${esc(bi(locale, 'السر ده مش هيتعرض تاني. انسخه دلوقتي وحطه عند الشركة؛ لو ضاع، استخدم «اعرض السر أو جدّده» وتولد واحد جديد وتمسح القديم.', 'This secret is never shown again. Copy it now and put it at the carrier; if it is lost, use “Show the secret again, or rotate it” and the old one stops working.'))}</p>
    <div class="carrier-card">
      <p><strong>${esc(bi(locale, 'العنوان', 'Address'))}</strong><br><span class="mono" dir="ltr">${esc(endpoint)}</span></p>
      <p><strong>${esc(bi(locale, 'اسم الهيدر', 'Header name'))}</strong><br><span class="mono" dir="ltr">${esc(headerName)}</span></p>
      <p><strong>${esc(bi(locale, 'قيمة الهيدر (السر)', 'Header value (the secret)'))}</strong><br><span class="mono" dir="ltr">${esc(secret)}</span></p>
    </div>
    <ol class="muted">
      <li>${esc(bi(locale, 'افتح لوحة الشركة: الإعدادات ← API Integration ← Set Up Your Webhook.', "Open the carrier's dashboard: Settings → API Integration → Set Up Your Webhook."))}</li>
      <li>${esc(bi(locale, 'حط العنوان فوق في خانة الـWebhook URL.', 'Put the address above in the Webhook URL field.'))}</li>
      <li>${esc(bi(locale, 'أضف هيدر بالاسم والقيمة اللي فوق، الاتنين مع بعض.', 'Add a header with the name and value above; both fields together.'))}</li>
    </ol>
    <p><a class="btn btn-primary" href="/ship#carriers">${esc(bi(locale, 'نسخته — رجوع للشحن', 'Copied it — back to shipping'))}</a></p>
  </div>`;
}

module.exports.webhookSecretPage = webhookSecretPage;
