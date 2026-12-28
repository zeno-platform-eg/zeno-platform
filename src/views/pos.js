'use strict';
/**
 * The cashier screen.
 *
 * Arabic-first, built for a phone held in one hand and a tablet on a counter:
 * every control is at least 44px tall, nothing depends on hover, and nothing
 * scrolls sideways at 390px. The keyboard is the primary input: the scan field
 * has focus on load, a scanner's Enter adds the line and clears itself, and the
 * payment step is reachable without the mouse.
 *
 * The numbers on the screen come from the database through /api/v1/tenant/pos;
 * this module renders, it never invents a price.
 */
const L = require('./layout');
const { esc, attr, money, dateTime, table, field, csrfInput, badge } = L;
const { t, bi } = require('../core/i18n');

function page(ctx, opts) {
  return require('./app').page(ctx, opts);
}

const METHOD_LABELS = { cash: 'كاش', card: 'فيزا / كارت', wallet: 'محفظة' };

function shiftBanner(locale, { shift, totals }) {
  if (!shift) {
    return `<div class="pos-shift pos-shift-closed">
      <div><strong>${esc(bi(locale, 'مفيش وردية مفتوحة', 'No shift is open'))}</strong>
      <span class="muted">${esc(bi(locale, 'افتح وردية بالفلوس اللي في الدرج الأول، عشان كل بيعة تتحسب عليها.', 'Open a shift with the cash in the drawer first, so every sale is counted against it.'))}</span></div>
      <a class="btn btn-primary" href="/app/pos/shift">${esc(bi(locale, 'افتح وردية', 'Open a shift'))}</a>
    </div>`;
  }
  return `<div class="pos-shift pos-shift-open">
    <div class="pos-shift-main">
      <strong>${esc(bi(locale, 'وردية مفتوحة', 'Shift open'))}</strong>
      <span class="muted">${esc(bi(locale, 'من', 'since'))} ${esc(dateTime(shift.opened_at, locale))} · ${esc(shift.opened_by_name || '')}</span>
    </div>
    <div class="pos-shift-stats">
      <div><span>${esc(bi(locale, 'مبيعات الوردية', 'Shift sales'))}</span><strong>${esc(money(totals.sales_total))}</strong></div>
      <div><span>${esc(bi(locale, 'عدد الفواتير', 'Invoices'))}</span><strong>${esc(String(totals.sales_count))}</strong></div>
      <div><span>${esc(bi(locale, 'المتوقع في الدرج', 'Expected in drawer'))}</span><strong>${esc(money(totals.expected_cash))}</strong></div>
    </div>
    <a class="btn btn-secondary btn-sm" href="/app/pos/shift">${esc(bi(locale, 'الوردية والدرج', 'Shift and drawer'))}</a>
  </div>`;
}

function productCard(product) {
  const stockLine = product.track_stock
    ? `<span class="pos-prod-stock${product.stock <= 0 ? ' is-out' : ''}">${esc(product.stock > 0 ? `متاح ${product.stock}` : 'خلص')}</span>`
    : '<span class="pos-prod-stock">خدمة</span>';
  return `<button class="pos-prod" type="button" data-add="${attr(product.id)}"
    data-name="${attr(product.name)}" data-price="${attr(product.price)}"
    data-stock="${attr(product.stock)}" data-track="${product.track_stock ? 1 : 0}"${product.stock <= 0 && product.track_stock ? ' disabled' : ''}>
    ${product.image_url ? `<img class="pos-prod-img" src="${attr(product.image_url)}" alt="" loading="lazy">` : '<span class="pos-prod-img pos-prod-blank" aria-hidden="true"></span>'}
    <span class="pos-prod-name">${esc(product.name)}</span>
    <span class="pos-prod-price">${esc(money(product.price))}</span>
    ${stockLine}
  </button>`;
}

function cashier(ctx, { shift, totals, products, holds, next_invoice: nextInvoice, methods, settings, canDiscount }) {
  const locale = ctx.locale;
  const holdList = holds.length
    ? `<ul class="pos-holds" data-holds>${holds
        .map(
          (hold) => `<li class="pos-hold" data-hold="${attr(hold.id)}">
            <div><strong>${esc(hold.label || bi(locale, 'فاتورة معلّقة', 'Parked sale'))}</strong>
              <span class="muted">${esc(money(hold.total))} · ${esc(String(hold.lines.length))} ${esc(bi(locale, 'منتج', 'items'))}${hold.phone ? ` · ${esc(hold.phone)}` : ''}</span></div>
            <div class="pos-hold-actions">
              <button class="btn btn-secondary btn-sm" type="button" data-resume="${attr(hold.id)}">${esc(bi(locale, 'استكمال', 'Resume'))}</button>
              <button class="btn btn-ghost btn-sm" type="button" data-discard="${attr(hold.id)}">${esc(bi(locale, 'حذف', 'Discard'))}</button>
            </div>
          </li>`
        )
        .join('')}</ul>`
    : `<p class="muted pos-empty-line">${esc(bi(locale, 'مفيش فواتير معلّقة.', 'No parked sales.'))}</p>`;

  const body = `
  ${shiftBanner(locale, { shift, totals })}
  <div class="pos" data-pos data-csrf="${attr(ctx.csrf)}" data-currency="ج.م">
    <section class="pos-main">
      <form class="pos-scan" data-scan-form autocomplete="off">
        <label class="pos-scan-label" for="pos-scan">${esc(bi(locale, 'امسح الباركود أو دوّر باسم المنتج', 'Scan a barcode or search by name'))}</label>
        <div class="pos-scan-row">
          <input id="pos-scan" class="pos-scan-input" name="code" type="text" inputmode="search" enterkeyhint="done"
                 placeholder="${attr(bi(locale, 'باركود / اسم المنتج', 'Barcode / product name'))}" autocomplete="off" autofocus data-scan>
          <button class="btn btn-primary pos-scan-btn" type="submit">${esc(bi(locale, 'إضافة', 'Add'))}</button>
        </div>
        <p class="pos-hint" data-scan-status role="status">${esc(bi(locale, 'مثال: شاحن سريع 25 وات — الماسح يكتب هنا لوحده، و F2 يرجّعك للخانة في أي وقت.', 'Example: a 25W fast charger. A scanner types here by itself, and F2 brings you back any time.'))}</p>
      </form>

      <div class="pos-results" data-results aria-live="polite">
        ${products.length ? products.map(productCard).join('') : `<p class="muted">${esc(bi(locale, 'مفيش منتجات في المتجر لسه. ضيف منتجات من قسم المنتجات.', 'No products yet. Add products first.'))}</p>`}
      </div>

      <div class="pos-cart" data-cart-wrap>
        <div class="pos-cart-head">
          <h2>${esc(bi(locale, 'الفاتورة', 'Sale'))}</h2>
          <span class="pos-cart-count" data-cart-count>0</span>
        </div>
        <div class="pos-cart-body" data-cart>
          <p class="pos-cart-empty" data-cart-empty>${esc(bi(locale, 'الفاتورة فاضية. امسح منتج أو دوس عليه.', 'The sale is empty. Scan a product or tap one.'))}</p>
        </div>
      </div>

      <details class="pos-holds-wrap" ${holds.length ? 'open' : ''}>
        <summary>${esc(bi(locale, 'فواتير معلّقة', 'Parked sales'))} (${holds.length})</summary>
        ${holdList}
      </details>
    </section>

    <aside class="pos-side">
      <div class="pos-panel">
        <h2 class="pos-panel-title">${esc(bi(locale, 'الدفع', 'Payment'))}</h2>
        <div class="pos-total-row">
          <span>${esc(bi(locale, 'الإجمالي', 'Total'))}</span>
          <strong class="pos-total" data-total>${esc(money(0))}</strong>
        </div>
        <div class="pos-discount-row" data-discount-row hidden>
          <span>${esc(bi(locale, 'خصم', 'Discount'))} <span data-discount-label></span></span>
          <strong data-discount-amount>-${esc(money(0))}</strong>
        </div>
        ${canDiscount
          ? `<details class="pos-discount" data-discount>
              <summary>${esc(bi(locale, `خصم على الفاتورة (أقصى ${settings.max_discount_percent}%)`, `Discount the invoice (max ${settings.max_discount_percent}%)`))}</summary>
              <div class="pos-discount-body">
                <div class="pos-discount-kind" data-discount-kind>
                  <button type="button" class="pos-method is-active" data-dkind="percent" aria-pressed="true">${esc(bi(locale, 'نسبة %', 'Percent'))}</button>
                  <button type="button" class="pos-method" data-dkind="amount" aria-pressed="false">${esc(bi(locale, 'مبلغ ج.م', 'Amount'))}</button>
                </div>
                <label class="field pos-field">
                  <span class="field-label">${esc(bi(locale, 'قيمة الخصم', 'Discount value'))}</span>
                  <input type="number" inputmode="decimal" min="0" step="1" data-dvalue placeholder="0" autocomplete="off">
                  <span class="field-hint">${esc(bi(locale, `أقصى خصم مسموح ${settings.max_discount_percent}% من الفاتورة.`, `The most you may take off is ${settings.max_discount_percent}% of the invoice.`))}</span>
                </label>
                <button class="btn btn-ghost btn-sm" type="button" data-dclear>${esc(bi(locale, 'شيل الخصم', 'Remove the discount'))}</button>
              </div>
            </details>`
          : `<p class="pos-hint pos-discount-none">${esc(bi(locale, 'خصم الفاتورة مش مسموح لدورك.', 'Your role cannot discount an invoice.'))}</p>`}
        <div class="pos-methods" data-methods>
          ${methods
            .map(
              (method, index) => `<button class="pos-method${index === 0 ? ' is-active' : ''}" type="button" data-method="${attr(method.key)}" aria-pressed="${index === 0 ? 'true' : 'false'}">${esc(METHOD_LABELS[method.key] || method.label)}</button>`
            )
            .join('')}
        </div>
        <label class="field pos-field">
          <span class="field-label">${esc(bi(locale, 'المبلغ المستلم', 'Amount tendered'))}</span>
          <input type="number" inputmode="decimal" min="0" step="1" data-tendered placeholder="0" autocomplete="off">
        </label>
        <div class="pos-change-row" data-change-row>
          <span>${esc(bi(locale, 'الباقي للعميل', 'Change'))}</span>
          <strong data-change>0</strong>
        </div>
        <label class="field pos-field">
          <span class="field-label">${esc(bi(locale, 'موبايل العميل (اختياري)', 'Customer phone (optional)'))}</span>
          <input type="tel" inputmode="tel" data-phone placeholder="01xxxxxxxxx" autocomplete="off" maxlength="20">
          <span class="field-hint">${esc(bi(locale, 'الرقم بيربط البيعة بالعميل للمرتجعات.', 'The number ties the sale to the customer for returns.'))}</span>
        </label>
        <button class="btn btn-primary pos-complete" type="button" data-complete${shift ? '' : ' disabled'}>${esc(bi(locale, 'إتمام البيع', 'Complete sale'))}</button>
        <button class="btn btn-secondary pos-hold" type="button" data-hold>${esc(bi(locale, 'تعليق الفاتورة', 'Park the sale'))}</button>
        <p class="pos-error" data-error role="alert" hidden></p>
      </div>

      <div class="pos-panel pos-receipt" data-receipt hidden>
        <h2 class="pos-panel-title">${esc(bi(locale, 'تم البيع', 'Sale complete'))}</h2>
        <p class="pos-receipt-number" data-receipt-number></p>
        <div class="pos-receipt-lines" data-receipt-lines></div>
        <a class="btn btn-secondary btn-block" data-receipt-link href="#" target="_blank" rel="noopener">${esc(bi(locale, 'طباعة الإيصال 80مم', 'Print the 80mm receipt'))}</a>
        <button class="btn btn-primary btn-block" type="button" data-new-sale>${esc(bi(locale, 'بيع جديد', 'New sale'))}</button>
      </div>

      <div class="pos-panel pos-side-links">
        <a class="btn btn-ghost btn-sm" href="/app/pos/returns">${esc(bi(locale, 'مرتجع من فاتورة', 'Return against an invoice'))}</a>
        <a class="btn btn-ghost btn-sm" href="/app/pos/shift">${esc(bi(locale, 'الوردية والدرج', 'Shift and drawer'))}</a>
      </div>
      <p class="pos-next muted">${esc(bi(locale, 'رقم الفاتورة الجاي', 'Next invoice'))}: <span dir="ltr">${esc(nextInvoice)}</span></p>
    </aside>
  </div>
  <script src="/assets/pos.js" defer></script>`;

  return page(ctx, {
    title: bi(locale, 'الكاشير', 'Counter'),
    active: 'pos',
    subtitle: esc(bi(locale, 'بيع من الفرع: فاتورة مرقّمة، مخزون واحد مع المتجر، ودرج نقدية.', 'Counter sales: a numbered invoice, one stock with the shop, and a cash drawer.')),
    body
  });
}

function shiftPage(ctx, { shift, totals, history, methods, settings, canManage }) {
  const locale = ctx.locale;
  const openForm = `
    <form method="post" action="/app/pos/shift/open" class="pos-form">
      ${csrfInput(ctx.csrf)}
      ${field({ name: 'opening_float', label: bi(locale, 'النقدية اللي في الدرج دلوقتي', 'Opening float'), type: 'number', value: '0', required: true, hint: bi(locale, 'اعدّ الفلوس قبل ما تفتح، الرقم ده أساس حساب الدرج.', 'Count the cash before you open: this number is the drawer\'s starting point.') })}
      <button class="btn btn-primary" type="submit">${esc(bi(locale, 'افتح الوردية', 'Open the shift'))}</button>
    </form>`;

  const openDetails = shift
    ? `
    <div class="stats">
      ${L.statCard({ label: bi(locale, 'النقدية المتوقعة', 'Expected cash'), value: money(totals.expected_cash).replace(/\u2066|\u2069/g, '') })}
      ${L.statCard({ label: bi(locale, 'مبيعات كاش', 'Cash sales'), value: money(totals.cash_sales).replace(/\u2066|\u2069/g, '') })}
      ${L.statCard({ label: bi(locale, 'كارت + محفظة', 'Card + wallet'), value: money(totals.card_sales + totals.wallet_sales).replace(/\u2066|\u2069/g, '') })}
      ${L.statCard({ label: bi(locale, 'مرتجعات كاش', 'Cash refunds'), value: money(totals.cash_refunds).replace(/\u2066|\u2069/g, '') })}
      ${L.statCard({ label: bi(locale, 'خصومات الوردية', 'Shift discounts'), value: money(totals.discount_total || 0).replace(/\u2066|\u2069/g, '') })}
    </div>
    <div class="grid-2">
      <div class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'حركة نقدية', 'Cash movement'))}</h2></div>
        <form method="post" action="/app/pos/shift/movement" class="pos-form">
          ${csrfInput(ctx.csrf)}
          ${field({ name: 'kind', label: bi(locale, 'النوع', 'Type'), type: 'select', value: 'in', options: [{ value: 'in', label: bi(locale, 'داخل (إضافة)', 'Cash in') }, { value: 'out', label: bi(locale, 'خارج (سحب/مصروف)', 'Cash out') }] })}
          ${field({ name: 'amount', label: bi(locale, 'المبلغ', 'Amount'), type: 'number', required: true })}
          ${field({ name: 'reason', label: bi(locale, 'السبب', 'Reason'), required: true, hint: bi(locale, 'السبب مطلوب، ده اللي بيفسّر الفرق آخر اليوم.', 'A reason is required: it is what explains the difference at the end of the day.') })}
          <button class="btn btn-secondary" type="submit">${esc(bi(locale, 'سجّل الحركة', 'Record the movement'))}</button>
        </form>
      </div>
      <div class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'إقفال الوردية', 'Close the shift'))}</h2></div>
        <p class="muted">${esc(bi(locale, 'المتوقع في الدرج', 'Expected in the drawer'))}: <strong>${esc(money(totals.expected_cash))}</strong></p>
        <form method="post" action="/app/pos/shift/close" class="pos-form">
          ${csrfInput(ctx.csrf)}
          ${field({ name: 'counted_cash', label: bi(locale, 'النقدية اللي عدّيتها', 'Counted cash'), type: 'number', required: true, hint: bi(locale, 'اكتب اللي لقيته فعلًا. الفرق بيتسجل، مش بيتظبط.', 'Type what you actually counted. The difference is recorded, not adjusted away.') })}
          ${field({ name: 'note', label: bi(locale, 'ملاحظة (اختياري)', 'Note (optional)') })}
          <button class="btn btn-primary" type="submit">${esc(bi(locale, 'اقفل الوردية', 'Close the shift'))}</button>
        </form>
      </div>
    </div>`
    : `<div class="panel"><div class="panel-head"><h2>${esc(bi(locale, 'افتح وردية', 'Open a shift'))}</h2></div>${openForm}</div>`;

  const historyRows = (history || []).map((entry) => {
    const row = entry.shift;
    return [
      `<span dir="ltr">${esc(dateTime(row.opened_at, locale))}</span>`,
      row.closed_at ? `<span dir="ltr">${esc(dateTime(row.closed_at, locale))}</span>` : `<span class="badge badge-ok">${esc(bi(locale, 'مفتوحة', 'open'))}</span>`,
      esc(row.opened_by_name || '—'),
      esc(money(row.opening_float)),
      esc(money(entry.sales_total)),
      esc(money(entry.expected_cash)),
      row.closed_at ? esc(money(row.counted_cash)) : '—',
      row.closed_at
        ? `<span class="${row.difference === 0 ? '' : 'pos-diff'}">${esc(money(row.difference))}</span>`
        : '—'
    ];
  });

  const settingsPanel = canManage
    ? `<div class="panel">
        <div class="panel-head"><h2>${esc(bi(locale, 'إعدادات الكاشير', 'Counter settings'))}</h2></div>
        <form method="post" action="/app/pos/settings" class="pos-form">
          ${csrfInput(ctx.csrf)}
          ${field({ name: 'max_discount_percent', label: bi(locale, 'أقصى نسبة خصم على الفاتورة %', 'Maximum discount per invoice (%)'), type: 'number', value: String(settings.max_discount_percent), required: true, hint: bi(locale, 'الكاشير يقدر يخصم لحد النسبة دي، وأي خصم أكبر من كده السيرفر بيرفضه.', 'The cashier may discount up to this percentage; anything above it is refused by the server.') })}
          <button class="btn btn-secondary" type="submit">${esc(bi(locale, 'احفظ الحد', 'Save the ceiling'))}</button>
        </form>
      </div>`
    : '';

  const body = `
    ${openDetails}
    ${settingsPanel}
    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'سجل الورديات', 'Shift history'))}</h2></div>
      <div class="pos-shift-table">${table({
        columns: [
          { label: bi(locale, 'فتحت', 'Opened') },
          { label: bi(locale, 'قفلت', 'Closed') },
          { label: bi(locale, 'المستخدم', 'User') },
          { label: bi(locale, 'البداية', 'Float'), align: 'end' },
          { label: bi(locale, 'المبيعات', 'Sales'), align: 'end' },
          { label: bi(locale, 'المتوقع', 'Expected'), align: 'end' },
          { label: bi(locale, 'المعدود', 'Counted'), align: 'end' },
          { label: bi(locale, 'الفرق', 'Difference'), align: 'end' }
        ],
        rows: historyRows,
        empty: bi(locale, 'مفيش ورديات لسه.', 'No shifts yet.')
      })}</div>
    </div>`;

  return page(ctx, {
    title: bi(locale, 'الوردية والدرج', 'Shift and drawer'),
    active: 'pos',
    subtitle: esc(bi(locale, 'النقدية من أول ما تفتح لحد ما تقفل، بالفرق مكتوب.', 'The cash from opening to closing, with the difference written down.')),
    body,
    actions: `<a class="btn btn-secondary btn-sm" href="/app/pos">${esc(bi(locale, 'رجوع للكاشير', 'Back to the counter'))}</a>`
  });
}

function returnsPage(ctx, { invoice, returns, error, done }) {
  const locale = ctx.locale;
  const lookup = `
    <form method="get" action="/app/pos/returns" class="pos-form pos-lookup">
      <label class="field">
        <span class="field-label">${esc(bi(locale, 'رقم الفاتورة', 'Invoice number'))}</span>
        <input type="text" name="number" value="${attr(invoice ? invoice.number : '')}" placeholder="INV-000001" dir="ltr" autocomplete="off" required>
        <span class="field-hint">${esc(bi(locale, 'الرقم مطبوع على إيصال العميل.', 'The number is printed on the customer\'s receipt.'))}</span>
      </label>
      <button class="btn btn-primary" type="submit">${esc(bi(locale, 'هات الفاتورة', 'Find the invoice'))}</button>
    </form>`;

  let invoiceBlock = '';
  if (invoice) {
    const rows = invoice.items
      .map(
        (item) => `<tr>
          <td>${esc(item.name)}</td>
          <td class="ta-end">${esc(money(item.unit_price))}</td>
          <td class="ta-end">${esc(String(item.quantity))}</td>
          <td class="ta-end">${esc(String(item.returned_quantity))}</td>
          <td class="ta-end">${esc(String(item.returnable_quantity))}</td>
          <td class="ta-end">
            <input class="pos-return-qty" type="number" name="qty_${attr(item.id)}" min="0" max="${attr(item.returnable_quantity)}" step="1" value="0"
              ${item.returnable_quantity === 0 ? 'disabled' : ''} inputmode="numeric" aria-label="${attr(bi(locale, 'الكمية المرتجعة', 'Quantity to return'))}">
          </td>
        </tr>`
      )
      .join('');
    invoiceBlock = `
      <div class="panel">
        <div class="panel-head">
          <h2>${esc(bi(locale, 'فاتورة', 'Invoice'))} <span dir="ltr">${esc(invoice.number)}</span></h2>
          ${badge(locale, invoice.fully_returned ? 'cancelled' : 'active', invoice.fully_returned ? bi(locale, 'مرتجعة بالكامل', 'fully returned') : bi(locale, 'قابلة للإرجاع', 'returnable'))}
        </div>
        <p class="muted">${esc(invoice.customer_name)} ${invoice.phone ? `· <span dir="ltr">${esc(invoice.phone)}</span>` : ''} · ${esc(dateTime(invoice.created_at, locale))} · ${esc(money(invoice.total))}</p>
        <form method="post" action="/app/pos/returns" class="pos-form">
          ${csrfInput(ctx.csrf)}
          <input type="hidden" name="number" value="${attr(invoice.number)}">
          <div class="table-wrap"><table class="table">
            <thead><tr>
              <th>${esc(bi(locale, 'المنتج', 'Product'))}</th>
              <th class="ta-end">${esc(bi(locale, 'السعر', 'Price'))}</th>
              <th class="ta-end">${esc(bi(locale, 'اتباع', 'Sold'))}</th>
              <th class="ta-end">${esc(bi(locale, 'رجع', 'Returned'))}</th>
              <th class="ta-end">${esc(bi(locale, 'المتاح', 'Available'))}</th>
              <th class="ta-end">${esc(bi(locale, 'ترجّع كام', 'Return'))}</th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table></div>
          ${field({ name: 'reason', label: bi(locale, 'سبب الإرجاع', 'Reason'), hint: bi(locale, 'بيتكتب على مستند المرتجع.', 'It is written on the return document.') })}
          ${field({ name: 'method', label: bi(locale, 'طريقة رد المبلغ', 'Refund method'), type: 'select', value: invoice.pos ? invoice.pos.method : 'cash', options: [{ value: 'cash', label: bi(locale, 'كاش من الدرج', 'Cash from the drawer') }, { value: 'card', label: bi(locale, 'على الكارت', 'Back to the card') }, { value: 'wallet', label: bi(locale, 'محفظة', 'Wallet') }] })}
          <button class="btn btn-primary" type="submit"${invoice.fully_returned ? ' disabled' : ''}>${esc(bi(locale, 'اعمل المرتجع', 'Create the return'))}</button>
        </form>
        ${invoice.returns.length
          ? `<h3 class="pos-sub">${esc(bi(locale, 'مرتجعات الفاتورة دي', 'Returns on this invoice'))}</h3>
             <ul class="pos-return-list">${invoice.returns
               .map(
                 (row) => `<li><span dir="ltr">${esc(row.number)}</span> · ${esc(money(row.total))} · ${esc(dateTime(row.created_at, locale))} · ${esc(row.created_by_name || '')}</li>`
               )
               .join('')}</ul>`
          : ''}
      </div>`;
  }

  const historyRows = (returns || []).map((row) => [
    `<span dir="ltr">${esc(row.number)}</span>`,
    `<span dir="ltr">${esc(row.invoice_number || '—')}</span>`,
    esc(dateTime(row.created_at, locale)),
    esc(row.created_by_name || '—'),
    esc(row.items.map((item) => `${item.name} ×${item.quantity}`).join('، ')),
    esc(money(row.total)),
    esc(row.method === 'cash' ? bi(locale, 'كاش', 'cash') : row.method === 'card' ? bi(locale, 'كارت', 'card') : bi(locale, 'محفظة', 'wallet'))
  ]);

  const body = `
    ${done ? `<div class="alert alert-ok" role="status">${esc(bi(locale, `تم إصدار مستند المرتجع ${done}`, `Return document ${done} issued`))}</div>` : ''}
    ${error ? `<div class="alert alert-danger" role="alert">${esc(error)}</div>` : ''}
    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'مرتجع من فاتورة', 'Return against an invoice'))}</h2></div>
      ${lookup}
    </div>
    ${invoiceBlock}
    <div class="panel">
      <div class="panel-head"><h2>${esc(bi(locale, 'مستندات المرتجع', 'Return documents'))}</h2></div>
      ${table({
        columns: [
          { label: bi(locale, 'المستند', 'Document') },
          { label: bi(locale, 'الفاتورة', 'Invoice') },
          { label: bi(locale, 'التاريخ', 'Date') },
          { label: bi(locale, 'المستخدم', 'User') },
          { label: bi(locale, 'الأصناف', 'Items') },
          { label: bi(locale, 'المبلغ', 'Amount') },
          { label: bi(locale, 'الرد', 'Refund') }
        ],
        rows: historyRows,
        empty: bi(locale, 'مفيش مرتجعات لسه.', 'No returns yet.')
      })}
    </div>`;

  return page(ctx, {
    title: bi(locale, 'المرتجعات', 'Returns'),
    active: 'pos',
    subtitle: esc(bi(locale, 'من رقم الفاتورة: بيرجّع المخزون، ويخصم من الدرج، ومش بيرجّع أكتر من اللي اتباع.', 'From the invoice number: restores stock, comes out of the drawer, and never refunds more than was sold.')),
    body,
    actions: `<a class="btn btn-secondary btn-sm" href="/app/pos">${esc(bi(locale, 'رجوع للكاشير', 'Back to the counter'))}</a>`
  });
}

module.exports = { cashier, shiftPage, returnsPage };
